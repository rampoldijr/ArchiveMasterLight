// Duplicate Cleanup — PERSISTENT HISTORY & AUDIT (MEGA BATCH 32).
// A small, versioned JSON store in the application data directory. This is an
// AUDIT RECORD ONLY: it never restores, deletes or modifies files. The renderer
// never receives filesystem access — main owns the store path and all mutations.
//
// Design notes (reuses the project's existing patterns):
//  - storage lives OUTSIDE the user's analysed folders (userData), like
//    settings.json / hashcache / thumbcache.
//  - atomic writes (tmp + rename) like the hash cache.
//  - corruption-tolerant: an unreadable file is renamed aside (preserved, never
//    silently destroyed) and reading starts clean; valid entries survive.
//  - versioned JSON ({ schemaVersion, entries }) with a simple cap so the file
//    cannot grow unbounded; the most recent operation is never dropped.
//  - pure Node (no electron import) so unit tests run without the runtime.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SCHEMA_VERSION = 1;
const DEFAULT_LIMIT = 100; // max recorded operations; oldest beyond the cap are trimmed

// Pure builder: converts the executed request + engine result into a faithful,
// versioned history entry. Values come from the real execution only — SHA-256,
// paths and results are never fabricated or recomputed for display. Additive
// (MB34): persists the analysed `roots` and per-candidate `recycleBin` metadata
// when present; old entries without them remain valid.
function normalizeRoots(roots) {
  return (Array.isArray(roots) ? roots : [])
    .filter((r) => typeof r === 'string' && r.length > 0)
    .map((r) => path.normalize(r));
}

function buildEntry(request, result) {
  const resultsByPath = new Map((Array.isArray(result && result.results) ? result.results : []).map((r) => [r.path, r]));
  const groups = (Array.isArray(request && request.groups) ? request.groups : []).map((g) => {
    const keeper = g && g.keeper ? { path: g.keeper.path, name: g.keeper.name, size: g.keeper.size, ...(g.keeper.sha256 ? { sha256: g.keeper.sha256 } : {}) } : null;
    const candidates = (Array.isArray(g && g.candidates) ? g.candidates : []).map((c) => {
      const r = resultsByPath.get(c.path) || { status: 'FAILED', reason: 'No result recorded.' };
      return {
        path: c.path,
        name: c.name,
        size: c.size,
        ...(c.sha256 ? { sha256: c.sha256 } : {}),
        result: r.status,
        reason: r.reason || null,
        ...(r.recycleBin ? { recycleBin: r.recycleBin } : {}),
        ...(r.archiveRecycleBin ? { archiveRecycleBin: r.archiveRecycleBin } : {}),
      };
    });
    return { groupId: g && g.groupId, classification: g && g.classification, keeper, candidates };
  });
  const entryId = (request && typeof request.operationId === 'string' && request.operationId.length > 0)
    ? request.operationId
    : `cln_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  return {
    id: entryId,
    schemaVersion: SCHEMA_VERSION,
    timestamp: new Date().toISOString(),
    status: result && result.status,
    classificationPolicy: 'exact', // only EXACT groups are executable under the default policy
    ...(Array.isArray(request && request.roots) && request.roots.length > 0 ? { roots: normalizeRoots(request.roots) } : {}),
    totalCandidates: groups.reduce((s, g) => s + g.candidates.length, 0),
    movedCount: result && result.filesMoved ? result.filesMoved : 0,
    blockedCount: result && result.filesBlocked ? result.filesBlocked : 0,
    failedCount: result && result.filesFailed ? result.filesFailed : 0,
    recoverableBytes: result && result.bytesRecovered ? result.bytesRecovered : 0,
    groups,
    auditRecords: Array.isArray(result && result.audit) ? result.audit : [],
  };
}

// Structural validity check (version-agnostic): unknown schema versions with a
// valid shape are preserved; malformed entries are ignored.
function isValidEntry(e) {
  return !!e
    && typeof e === 'object'
    && typeof e.id === 'string' && e.id.length > 0
    && typeof e.status === 'string'
    && typeof e.timestamp === 'string'
    && Array.isArray(e.groups)
    && Array.isArray(e.auditRecords);
}

// Recovery-history aggregation (MEGA BATCH 37). Pure, derived from PERSISTED data
// only — never mutates history and never touches the filesystem. A candidate is
// "restored" when its latest recovery event is RESTORED/ALREADY_RESTORED; it is
// "sent_to_windows_bin" when SENT_TO_WINDOWS_BIN; it is
// "blocked/failed" when its latest event is a failure state; otherwise it remains
// in the recoverable pool. Candidates without any event stay "remaining".
const RECOVERY_FAILED_STATES = new Set(['BLOCKED', 'FAILED', 'VERIFY_FAILED', 'CONFLICT', 'NOT_AVAILABLE']);
function deriveRecoverySummary(entry) {
  const events = Array.isArray(entry && entry.recoveryEvents) ? entry.recoveryEvents : [];
  const groups = Array.isArray(entry && entry.groups) ? entry.groups : [];
  let movedCount = 0;
  let restoredCount = 0;
  let sentToWindowsBinCount = 0;
  let remainingCount = 0;
  let blockedFailedCount = 0;
  for (const g of groups) {
    for (const c of (Array.isArray(g && g.candidates) ? g.candidates : [])) {
      if (!c || c.result !== 'MOVED') continue;
      movedCount += 1;
      let latest = null;
      for (let i = events.length - 1; i >= 0; i -= 1) {
        const ev = events[i];
        if (ev && ev.candidatePath === c.path) { latest = ev; break; }
      }
      if (latest && (latest.status === 'RESTORED' || latest.status === 'ALREADY_RESTORED')) restoredCount += 1;
      else if (latest && latest.status === 'SENT_TO_WINDOWS_BIN') sentToWindowsBinCount += 1;
      else if (latest && RECOVERY_FAILED_STATES.has(latest.status)) blockedFailedCount += 1;
      else remainingCount += 1;
    }
  }
  return { movedCount, restoredCount, sentToWindowsBinCount, remainingCount, blockedFailedCount, attempts: events.length };
}

function createCleanupHistory(options) {
  const configuredPath = options && typeof options.filePath === 'string' ? options.filePath : null;
  const limit = options && typeof options.limit === 'number' && options.limit > 0 ? options.limit : DEFAULT_LIMIT;

  function storagePath() {
    if (configuredPath) return configuredPath;
    const override = process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH;
    if (override && override.length > 0) return override;
    throw new Error('Cleanup history storage path is not configured.');
  }

  function readStore() {
    try {
      const text = fs.readFileSync(storagePath(), 'utf8');
      const parsed = JSON.parse(text);
      const entries = Array.isArray(parsed && parsed.entries) ? parsed.entries.filter(isValidEntry) : [];
      return { entries };
    } catch (err) {
      if (err && (err.code === 'ENOENT')) return { entries: [] };
      // Corruption / partially-written file: preserve it aside, start clean.
      // We never auto-delete the whole history because of a bad entry/file.
      try { fs.renameSync(storagePath(), `${storagePath()}.corrupt-${Date.now()}`); } catch { /* ignore */ }
      return { entries: [] };
    }
  }

  function writeStore(entries) {
    const target = storagePath();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ schemaVersion: SCHEMA_VERSION, entries }, null, 2), 'utf8');
    fs.renameSync(tmp, target);
  }

  function list() {
    return readStore().entries
      .slice()
      .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))
      .map((e) => ({
        id: e.id,
        timestamp: e.timestamp,
        status: e.status,
        classificationPolicy: e.classificationPolicy,
        totalCandidates: e.totalCandidates,
        movedCount: e.movedCount,
        blockedCount: e.blockedCount,
        failedCount: e.failedCount,
        recoverableBytes: e.recoverableBytes,
        recovery: deriveRecoverySummary(e),
      }));
  }

  function get(id) {
    if (typeof id !== 'string' || id.length === 0) return null;
    return readStore().entries.find((e) => e.id === id) || null;
  }

  function add(request, result) {
    if (!result || typeof result !== 'object') return { ok: false, error: 'Invalid execution result.' };
    const entry = buildEntry(request, result);
    const next = [entry, ...readStore().entries];
    // Simple cap; the just-recorded operation is always kept.
    const trimmed = next.length > limit ? next.slice(0, limit) : next;
    writeStore(trimmed);
    return { ok: true, entry };
  }

  // Removes ArchiveMaster's audit records only. Never touches any file in the
  // Recycle Bin or the analysed folders.
  function clear() {
    writeStore([]);
    return { ok: true };
  }

  // Append a RECOVERY EVENT (MEGA BATCH 36) to an existing cleanup entry.
  // APPEND-ONLY and non-destructive: the original cleanup data, groups, audit
  // records and any prior recovery events are preserved verbatim. The event is
  // sanitized for structure but never fabricated — only the values the caller
  // (the Recovery Service result) actually returned are stored. Failures are
  // preserved too (BLOCKED / CONFLICT / NOT_AVAILABLE / VERIFY_FAILED / ...).
  function sanitizeEvent(event) {
    const src = event && typeof event === 'object' ? event : {};
    const out = {};
    for (const key of ['cleanupId', 'candidatePath', 'status', 'restoredPath', 'timestamp', 'sha256verified', 'reason', 'sourceCleaned', 'binCleanupError']) {
      if (src[key] !== undefined) out[key] = src[key];
    }
    if (typeof out.status !== 'string' || out.status.length === 0) return null;
    return out;
  }

  function appendRecoveryEvent(entryId, event) {
    if (typeof entryId !== 'string' || entryId.length === 0) return { ok: false, error: 'Invalid cleanup operation id.' };
    const ev = sanitizeEvent(event);
    if (!ev) return { ok: false, error: 'Invalid recovery event.' };
    const store = readStore();
    const idx = store.entries.findIndex((e) => e.id === entryId);
    if (idx === -1) return { ok: false, error: 'Unknown cleanup operation.' };
    const entry = store.entries[idx];
    const updated = {
      ...entry,
      recoveryEvents: [...(Array.isArray(entry.recoveryEvents) ? entry.recoveryEvents : []), ev],
    };
    store.entries[idx] = updated;
    writeStore(store.entries);
    return { ok: true, event: ev };
  }

  return { add, list, get, clear, appendRecoveryEvent, buildEntry, SCHEMA_VERSION, limit };
}

module.exports = { createCleanupHistory, buildEntry, isValidEntry, deriveRecoverySummary, SCHEMA_VERSION, DEFAULT_LIMIT };