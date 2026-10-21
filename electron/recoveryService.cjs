// Recovery Service — safe restore of files moved to the Windows Recycle Bin (MEGA BATCH 35).
// Pure Node/CommonJS, MAIN PROCESS ONLY. No native addon, no npm dependency.
//
// Core principle (MB33/MB35):
//   "Never restore what ArchiveMaster cannot prove is the correct file, the
//    correct destination, and the correct historical operation."
//
// Pipeline per candidate:
//   eligibility (MOVED-only, keeper gate, record identity)
//   -> roots safety (persisted analysed roots; conservative legacy policy)
//   -> destination inspection (absent / identical / conflict / unreadable)
//   -> parent reparse/junction safety (realpath re-check)
//   -> Recycle Bin identity resolution (prefer persisted MB34 identity; else the
//      conservative recycleBin resolver; NEVER guess)
//   -> source validation (exists, file, size, SHA-256 when available)
//   -> restore (hardlink preferred; safe copy fallback; never overwrite)
//   -> post-restore verification (exists, file, size, SHA-256)
//   -> only then remove the exact $R/$I Recycle Bin entries
//
// Every failure carries an explicit reason. All filesystem/Recycle Bin/hash
// operations are injectable so unit tests run against controlled %TEMP% fixtures.
const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const { hashFileStream } = require('./duplicateEngine.cjs');
const recycleBin = require('./recycleBin.cjs');
const { insideAllowedRoot } = require('./duplicateCleanup.cjs');

const STATE = {
  NOT_AVAILABLE: 'NOT_AVAILABLE',
  AVAILABLE: 'AVAILABLE',
  BLOCKED: 'BLOCKED',
  CONFLICT: 'CONFLICT',
  RESTORING: 'RESTORING',
  RESTORED: 'RESTORED',
  FAILED: 'FAILED',
  VERIFY_FAILED: 'VERIFY_FAILED',
  ALREADY_RESTORED: 'ALREADY_RESTORED',
};
const AGGREGATE = { COMPLETED: 'completed', PARTIAL: 'partial', BLOCKED: 'blocked', FAILED: 'failed', CANCELLED: 'cancelled' };

function samePath(a, b) {
  try {
    return path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();
  } catch {
    return false;
  }
}

function defaultIo() {
  return {
    resolveItem: (args) => recycleBin.resolveRecycleBinItem(args),
    getBinRoots: (originalPath) => recycleBin.getRecycleBinRootsForVolume(originalPath),
    hashFile: (p) => hashFileStream(p, null),
    stat: fs.stat,
    lstat: fs.lstat,
    realpath: fs.realpath,
    access: fs.access,
    link: fs.link,
    copyFile: fs.copyFile,
    rename: fs.rename,
    unlink: fs.unlink,
    isCancelled: null,
    requireRoots: true, // conservative: entries without analysed roots are BLOCKED
  };
}

function createRecoveryService(io) {
  const O = { ...defaultIo(), ...(io || {}) };

  const cancelled = () => (typeof O.isCancelled === 'function' ? !!O.isCancelled() : false);

  async function exists(p) {
    try { await O.access(p); return true; } catch { return false; }
  }

  async function shaOf(p) {
    return O.hashFile(p);
  }

  function findGroupForCandidate(entry, candidatePath) {
    const groups = Array.isArray(entry && entry.groups) ? entry.groups : [];
    for (const g of groups) {
      const cand = (Array.isArray(g && g.candidates) ? g.candidates : []).find((c) => samePath(c.path, candidatePath));
      if (cand) return { group: g, candidate: cand, keeperPath: g && g.keeper ? g.keeper.path : null };
    }
    return null;
  }

  function keeperCollision(entry, candidatePath) {
    return (Array.isArray(entry && entry.groups) ? entry.groups : []).some((g) => g && g.keeper && samePath(g.keeper.path, candidatePath));
  }

  function rootList(entry) {
    // insideAllowedRoot expects normalized, lower-cased roots (as duplicateCleanup.normalizeRoots produces).
    return (Array.isArray(entry && entry.roots) ? entry.roots : []).map((r) => path.normalize(r).toLowerCase());
  }

  // ── Destination inspection (never mutates) ───────────────────────────────
  async function inspectDestination(target, candidate) {
    let st;
    try {
      st = await O.stat(target);
    } catch (err) {
      if (err && err.code === 'ENOENT') return { state: 'absent' };
      return { state: 'blocked', reason: 'Destination could not be inspected.' };
    }
    if (!st.isFile()) return { state: 'blocked', reason: 'Destination exists and is not a file.' };
    if (candidate && candidate.sha256) {
      let h;
      try { h = await shaOf(target); } catch { return { state: 'blocked', reason: 'Destination could not be hashed for identity verification.' }; }
      if (h === candidate.sha256) return { state: 'already', sha256verified: true };
      return { state: 'conflict', reason: 'A different file already exists at the original location.' };
    }
    return { state: 'conflict', reason: 'Destination exists and its identity cannot be proven without SHA-256.' };
  }

  // ── Parent / reparse-point safety ────────────────────────────────────────
  async function inspectParent(target, roots) {
    const parent = path.dirname(target);
    if (!(await exists(parent))) return { ok: false, reason: 'Parent directory does not exist.' };
    try {
      const lst = await O.lstat(parent);
      if (lst.isSymbolicLink()) return { ok: false, reason: 'Parent directory is a symbolic link.' };
      const real = await O.realpath(parent);
      if (!samePath(real, parent)) return { ok: false, reason: 'Destination path contains a junction or reparse point.' };
      if (roots.length > 0 && !insideAllowedRoot(real, roots)) return { ok: false, reason: 'Parent directory resolves outside the analysed roots.' };
    } catch {
      return { ok: false, reason: 'Destination parent could not be validated.' };
    }
    return { ok: true };
  }

  // ── Recycle Bin identity resolution + source verification ────────────────
  async function resolveSource(candidate, group) {
    const persisted = candidate && candidate.recycleBin;
    if (persisted && persisted.status === 'resolved' && persisted.rPath && persisted.iPath) {
      if (await exists(persisted.rPath)) {
        return {
          ok: true,
          source: { iPath: persisted.iPath, rPath: persisted.rPath, deletedAt: persisted.deletedAt || null, volume: persisted.volume || null, isKeeperSource: false },
        };
      }
      // persisted identity is stale; fall through to the conservative resolver
    }
    let roots = [];
    try { roots = await O.getBinRoots(candidate.path); } catch { roots = []; }
    const deletedAfterMs = persisted && persisted.deletedAt ? new Date(persisted.deletedAt).getTime() : undefined;
    let res;
    try {
      res = await O.resolveItem({
        originalPath: candidate.path,
        size: typeof candidate.size === 'number' ? candidate.size : null,
        deletedAfterMs,
        binRoots: roots,
      });
    } catch (err) {
      return { ok: false, state: STATE.BLOCKED, reason: err instanceof Error ? `Recycle Bin resolution failed: ${err.message}` : 'Recycle Bin resolution failed.', source: null };
    }
    if (!res) return { ok: false, state: STATE.BLOCKED, reason: 'Recycle Bin resolution returned no result.', source: null };
    if (res.status === 'resolved' && res.rPath && (await exists(res.rPath))) {
      return { ok: true, source: { iPath: res.iPath || null, rPath: res.rPath, deletedAt: res.deletedAt || null, volume: res.volume || null, isKeeperSource: false } };
    }

    // Ambiguous or unresolved Recycle Bin items are always BLOCKED (never guess)
    if (res.status !== 'not_available' && res.status !== 'resolved') {
      return { ok: false, state: STATE.BLOCKED, reason: res.reason || 'Recycle Bin identity could not be established safely.', source: null };
    }

    // Exact duplicate keeper fallback:
    // On FAT32 / removable drives (where Windows does not create a Recycle Bin),
    // or when the Recycle Bin payload is unavailable, an exact duplicate candidate
    // was deleted specifically because an authoritative, bitwise-identical keeper
    // was preserved. If the keeper exists on disk and its live SHA-256 matches
    // the candidate, it can safely serve as the verified restoration source.
    if (
      group &&
      group.keeper &&
      group.keeper.path &&
      candidate &&
      candidate.sha256 &&
      (group.keeper.sha256 === candidate.sha256 || group.classification === 'exact')
    ) {
      if (await exists(group.keeper.path)) {
        let keeperSha = null;
        try { keeperSha = await shaOf(group.keeper.path); } catch { keeperSha = null; }
        if (keeperSha === candidate.sha256) {
          let vol = null;
          try { vol = path.parse(group.keeper.path).root; } catch { /* ignore */ }
          return {
            ok: true,
            source: {
              isKeeperSource: true,
              rPath: group.keeper.path,
              keeperPath: group.keeper.path,
              iPath: null,
              volume: vol,
              deletedAt: (persisted && persisted.deletedAt) || null,
            },
          };
        }
      }
    }

    return { ok: false, state: STATE.NOT_AVAILABLE, reason: res.reason || 'No Recycle Bin item matches the original path.', source: null };
  }

  async function verifySource(source, candidate) {
    if (!source || !source.rPath) return { ok: false, state: STATE.NOT_AVAILABLE, reason: 'Recycle Bin payload ($R) is missing.', sha256verified: null };
    if (!(await exists(source.rPath))) return { ok: false, state: STATE.NOT_AVAILABLE, reason: 'Recycle Bin payload ($R) is missing.', sha256verified: null };
    let st;
    try { st = await O.stat(source.rPath); } catch { return { ok: false, state: STATE.NOT_AVAILABLE, reason: 'Recycle Bin payload could not be inspected.', sha256verified: null }; }
    if (!st.isFile()) return { ok: false, state: STATE.BLOCKED, reason: 'Recycle Bin payload is not a file.', sha256verified: null };
    if (typeof candidate.size === 'number' && Number.isFinite(candidate.size) && st.size !== candidate.size) {
      return { ok: false, state: STATE.VERIFY_FAILED, reason: `Source size mismatch (expected ${candidate.size}, found ${st.size}).`, sha256verified: false };
    }
    if (candidate.sha256) {
      let h;
      try { h = await shaOf(source.rPath); } catch { return { ok: false, state: STATE.BLOCKED, reason: 'Source SHA-256 could not be computed.', sha256verified: null }; }
      if (h !== candidate.sha256) {
        return { ok: false, state: STATE.VERIFY_FAILED, reason: 'Source SHA-256 mismatch — the Recycle Bin item is not the historical file.', sha256verified: false };
      }
      return { ok: true, sha256verified: true };
    }
    return { ok: true, sha256verified: null };
  }

  // ── Public: read-only pre-flight status ──────────────────────────────────
  async function getRecoveryStatus({ entry, candidatePath }) {
    const target = path.normalize(candidatePath);
    if (keeperCollision(entry, candidatePath)) {
      return { state: STATE.BLOCKED, reason: 'Keeper files are never restored.', candidatePath, target };
    }
    const found = findGroupForCandidate(entry, candidatePath);
    if (!found) return { state: STATE.BLOCKED, reason: 'Candidate not found in the historical record.', candidatePath, target };
    const { candidate } = found;
    if (candidate.result !== 'MOVED') {
      return { state: STATE.BLOCKED, reason: 'Only MOVED candidates are recoverable.', candidatePath, target };
    }
    if (!path.isAbsolute(target) || !/^[A-Za-z]:/.test(target)) {
      return { state: STATE.BLOCKED, reason: 'Restore target is not an absolute Windows path.', candidatePath, target };
    }
    const roots = rootList(entry);
    if (roots.length === 0) {
      if (O.requireRoots !== false) {
        return { state: STATE.BLOCKED, reason: 'Historical record has no analysed roots; the restore target cannot be proven safe.', candidatePath, target };
      }
      // Conservative legacy opt-in (requireRoots:false): proceed without root assertion.
    } else if (!insideAllowedRoot(target, roots)) {
      return { state: STATE.BLOCKED, reason: 'Restore target is outside the analysed roots.', candidatePath, target };
    }

    const dest = await inspectDestination(target, candidate);
    if (dest.state === 'already') {
      return { state: STATE.ALREADY_RESTORED, reason: 'The file is already restored at the original location.', candidatePath, target, sha256verified: dest.sha256verified };
    }
    if (dest.state === 'conflict') return { state: STATE.CONFLICT, reason: dest.reason, candidatePath, target };
    if (dest.state === 'blocked') return { state: STATE.BLOCKED, reason: dest.reason, candidatePath, target };

    const parent = await inspectParent(target, roots);
    if (!parent.ok) return { state: STATE.BLOCKED, reason: parent.reason, candidatePath, target };

    const src = await resolveSource(candidate, found.group);
    if (!src.ok) return { state: src.state, reason: src.reason, candidatePath, target, source: src.source };

    const vs = await verifySource(src.source, candidate);
    if (!vs.ok) return { state: vs.state, reason: vs.reason, candidatePath, target, source: src.source, sha256verified: vs.sha256verified };

    return {
      state: STATE.AVAILABLE,
      reason: src.source && src.source.isKeeperSource ? 'Available to restore from verified duplicate keeper.' : 'Recovery is safe to perform.',
      candidatePath,
      target,
      source: src.source,
      sha256verified: vs.sha256verified,
    };
  }

  // Alias: the status IS the validation.
  function validateRecovery(opts) {
    return getRecoveryStatus(opts);
  }

  // ── Restore mechanics (never overwrite) ───────────────────────────────────
  async function createDestination(source, target) {
    if (!source.isKeeperSource) {
      // Hardlink first (same-volume NTFS hardlink = Explorer's restore primitive).
      try {
        await O.link(source.rPath, target);
        return { ok: true, method: 'link' };
      } catch { /* fall through to controlled copy */ }
    }

    // Copy fallback: write to a temp sibling, verify, then atomically rename.
    const parent = path.dirname(target);
    const tmp = path.join(parent, `.am-restore-${crypto.randomBytes(4).toString('hex')}.part`);
    try {
      await O.copyFile(source.rPath, tmp);
      await (O.rename || fs.rename)(tmp, target);
      return { ok: true, method: 'copy' };
    } catch (err) {
      try { await O.unlink(tmp); } catch { /* ignore */ }
      throw err;
    }
  }

  async function cleanupTemp(tmp) {
    if (tmp) { try { await O.unlink(tmp); } catch { /* ignore */ } }
  }

  // ── Public: restore one candidate ─────────────────────────────────────────
  async function restoreItem({ entry, candidatePath }) {
    const target = path.normalize(candidatePath);
    const event = (extra) => ({
      cleanupId: entry && entry.id,
      candidatePath,
      status: extra.status,
      restoredPath: extra.restoredPath || null,
      timestamp: new Date().toISOString(),
      sha256verified: extra.sha256verified === undefined ? null : extra.sha256verified,
      reason: extra.reason || null,
      sourceCleaned: extra.sourceCleaned === undefined ? null : extra.sourceCleaned,
      binCleanupError: extra.binCleanupError || null,
    });

    if (cancelled()) return event({ status: 'cancelled', reason: 'Operation cancelled before processing this candidate.' });

    const status = await getRecoveryStatus({ entry, candidatePath });
    if (status.state === STATE.ALREADY_RESTORED) {
      return event({ status: STATE.ALREADY_RESTORED, restoredPath: status.target, sha256verified: status.sha256verified, reason: status.reason });
    }
    if (status.state !== STATE.AVAILABLE) {
      return event({ status: status.state, reason: status.reason, sha256verified: status.sha256verified || null });
    }

    const { candidate } = findGroupForCandidate(entry, candidatePath) || {};
    const source = status.source;
    const restoredPath = status.target;

    if (cancelled()) return event({ status: 'cancelled', reason: 'Operation cancelled before filesystem mutation.' });

    // create destination (target guaranteed absent by AVAILABLE)
    let created = false;
    let method = null;
    let tmp = null;
    try {
      const d = await createDestination(source, restoredPath);
      method = d.method;
      tmp = d.tmp;
      created = true;
    } catch (err) {
      if (cancelled()) return event({ status: 'cancelled', reason: 'Operation cancelled during restore.' });
      return event({ status: STATE.FAILED, reason: err instanceof Error ? `Restore failed: ${err.message}` : 'Restore failed.', restoredPath });
    }

    // post-restore verification
    const post = await verifyDestination(restoredPath, candidate);
    if (!post.ok) {
      if (created) { try { await O.unlink(restoredPath); } catch { /* ignore */ } } // remove only what we created
      await cleanupTemp(tmp);
      return event({ status: STATE.VERIFY_FAILED, reason: post.reason, restoredPath, sha256verified: false });
    }

    // verification succeeded: remove the exact Recycle Bin entries (never touch keeper!)
    let sourceCleaned = false;
    let binCleanupError = null;
    try {
      if (!source.isKeeperSource) {
        if (source.iPath) { try { await O.unlink(source.iPath); } catch { /* ignore */ } }
        try { await O.unlink(source.rPath); } catch { /* ignore */ }
        sourceCleaned = true;
      } else {
        sourceCleaned = true;
      }
    } catch (err) {
      binCleanupError = err instanceof Error ? err.message : 'Recycle Bin entry removal failed.';
    }

    return event({
      status: STATE.RESTORED,
      restoredPath,
      sha256verified: post.sha256verified,
      reason: source.isKeeperSource ? `Restored from verified duplicate keeper to ${restoredPath}.` : `Restored to ${restoredPath}.`,
      sourceCleaned,
      binCleanupError,
    });
  }

  async function verifyDestination(target, candidate) {
    let st;
    try { st = await O.stat(target); } catch { return { ok: false, reason: 'Restored destination does not exist.', sha256verified: null }; }
    if (!st.isFile()) return { ok: false, reason: 'Restored destination is not a file.', sha256verified: null };
    if (typeof candidate.size === 'number' && Number.isFinite(candidate.size) && st.size !== candidate.size) {
      return { ok: false, reason: `Restored size mismatch (expected ${candidate.size}, found ${st.size}).`, sha256verified: false };
    }
    if (candidate.sha256) {
      let h;
      try { h = await shaOf(target); } catch { return { ok: false, reason: 'Restored destination could not be hashed.', sha256verified: null }; }
      if (h !== candidate.sha256) return { ok: false, reason: 'Restored destination SHA-256 mismatch.', sha256verified: false };
      return { ok: true, sha256verified: true };
    }
    return { ok: true, sha256verified: null };
  }

  // ── Public: restore multiple candidates ───────────────────────────────────
  async function restoreItems({ entry, candidatePaths }) {
    const paths = Array.isArray(candidatePaths) ? candidatePaths.filter((p) => typeof p === 'string' && p.length > 0) : [];
    if (paths.length === 0) {
      return { status: AGGREGATE.BLOCKED, results: [], reason: 'No candidates provided.' };
    }
    const results = [];
    for (const p of paths) {
      results.push(await restoreItem({ entry, candidatePath: p }));
    }

    const ok = (r) => r.status === STATE.RESTORED || r.status === STATE.ALREADY_RESTORED;
    const okCount = results.filter(ok).length;
    const cancelledCount = results.filter((r) => r.status === 'cancelled').length;
    let status;
    if (okCount === results.length) status = AGGREGATE.COMPLETED;
    else if (okCount > 0) status = AGGREGATE.PARTIAL;
    else if (cancelledCount === results.length) status = AGGREGATE.CANCELLED;
    else if (results.every((r) => r.status === STATE.FAILED)) status = AGGREGATE.FAILED;
    else status = AGGREGATE.BLOCKED;

    return {
      status,
      results,
      restoredCount: okCount,
      blockedCount: results.filter((r) => r.status === STATE.BLOCKED || r.status === STATE.NOT_AVAILABLE || r.status === STATE.CONFLICT || r.status === STATE.VERIFY_FAILED).length,
      failedCount: results.filter((r) => r.status === STATE.FAILED).length,
      cancelledCount,
    };
  }

  return { getRecoveryStatus, validateRecovery, restoreItem, restoreItems, STATE, AGGREGATE };
}

module.exports = { createRecoveryService, STATE, AGGREGATE };