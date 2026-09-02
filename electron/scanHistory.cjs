// MB46 P5 — persistent SCAN/ANALYSIS HISTORY (main process). A small, versioned,
// atomic JSON store (same pattern as cleanupHistory.cjs) in userData. It records
// finished duplicate-analysis / workspace-scan operations so they survive
// navigation AND application restart. It is a READ-ONLY audit of operations —
// it never re-runs, resumes or mutates anything. This is separate from
// cleanupHistory.cjs and from FilesPage navigation history.
const fs = require('fs');
const path = require('path');

const SCHEMA_VERSION = 1;
const DEFAULT_LIMIT = 100;

function isValidEntry(e) {
  return !!e
    && typeof e === 'object'
    && typeof e.id === 'string' && e.id.length > 0
    && typeof e.type === 'string'
    && typeof e.status === 'string'
    && typeof e.startedAt === 'number';
}

function createScanHistory(options) {
  const configuredPath = options && typeof options.filePath === 'string' ? options.filePath : null;
  const limit = options && typeof options.limit === 'number' && options.limit > 0 ? options.limit : DEFAULT_LIMIT;

  function storagePath() {
    if (configuredPath) return configuredPath;
    const override = process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH;
    if (override && override.length > 0) return override;
    throw new Error('Scan history storage path is not configured.');
  }

  function readStore() {
    try {
      const text = fs.readFileSync(storagePath(), 'utf8');
      const parsed = JSON.parse(text);
      const entries = Array.isArray(parsed && parsed.entries) ? parsed.entries.filter(isValidEntry) : [];
      return { entries };
    } catch (err) {
      if (err && err.code === 'ENOENT') return { entries: [] };
      // Corruption / partially-written file: preserve it aside, start clean.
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

  // Record a finished operation. `record` must carry: type, status, startedAt,
  // and optional { finishedAt, counters, error, meta }. Returns the entry.
  function add(record) {
    const entry = {
      id: record && typeof record.id === 'string' && record.id ? record.id : `scan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      type: record && record.type ? String(record.type) : 'generic',
      status: record && record.status ? String(record.status) : 'completed',
      startedAt: record && typeof record.startedAt === 'number' ? record.startedAt : Date.now(),
      ...(record && typeof record.finishedAt === 'number' ? { finishedAt: record.finishedAt } : {}),
      ...(record && record.counters && typeof record.counters === 'object' ? { counters: record.counters } : {}),
      ...(record && record.error ? { error: String(record.error) } : {}),
      ...(record && record.meta && typeof record.meta === 'object' ? { meta: record.meta } : {}),
    };
    const next = [entry, ...readStore().entries].slice(0, limit);
    writeStore(next);
    return entry;
  }

  function list() {
    return readStore().entries
      .slice()
      .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
  }

  function clear() {
    writeStore([]);
    return { ok: true };
  }

  return { add, list, clear, storagePath };
}

module.exports = { createScanHistory };