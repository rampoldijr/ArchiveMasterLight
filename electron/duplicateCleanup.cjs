// Duplicate Cleanup — SAFE EXECUTION ENGINE (MEGA BATCH 31 / FD2.08 SAFETY HARDENED).
// Executes a validated CleanupActionPreview using the existing Recycle Bin
// operation (fileOperations.deleteItems → shell.trashItem). Reversible, keeper-
// protected, stale-data-safe. Only EXACT groups are executable; Near/Possible/
// Visual and keeper-less groups are strictly blocked.
const path = require('path');
const fs = require('fs/promises');
const { existsSync, statSync } = require('fs');
const fileOperations = require('./fileOperations.cjs');
const { hashFileStream } = require('./duplicateEngine.cjs');

const OPERATION = 'MOVE_TO_RECYCLE_BIN';
const STATUS = { COMPLETED: 'completed', PARTIAL: 'partial', BLOCKED: 'blocked', FAILED: 'failed', CANCELLED: 'cancelled' };

// Global in-flight cleanup lock set to prevent concurrent operations on the same path
const activeCleanupPaths = new Set();

// Recycle Bin metadata capture (MEGA BATCH 34). Best-effort by design: the
// cleanup itself never depends on it. main.cjs injects the real capture
// (`recycleBin.captureAfterTrash`); tests inject stubs or leave the default,
// which performs no OS inspection.
function defaultCapture() {
  return Promise.resolve({
    status: 'not_available', iPath: null, rPath: null, deletedAt: null, volume: null, size: null,
    reason: 'Recycle Bin metadata capture is not configured in this context.',
  });
}

async function safeCapture(captureFn, arg) {
  try {
    const r = await captureFn(arg);
    if (r && r.status) return r;
    return { status: 'unresolved', iPath: null, rPath: null, deletedAt: null, volume: null, size: null, reason: 'Metadata capture returned no result.' };
  } catch (err) {
    return {
      status: 'unresolved', iPath: null, rPath: null, deletedAt: null, volume: null, size: null,
      reason: err instanceof Error ? `Metadata capture failed: ${err.message}` : 'Metadata capture failed.',
    };
  }
}

function normalizeRoots(roots) {
  return (Array.isArray(roots) ? roots : [])
    .filter((r) => typeof r === 'string' && r.trim().length > 0)
    .map((r) => path.normalize(r).toLowerCase());
}

function insideAllowedRoot(p, roots) {
  if (!p || typeof p !== 'string' || !Array.isArray(roots) || roots.length === 0) return false;
  try {
    const pn = path.normalize(p).toLowerCase();
    return roots.some((r) => pn === r || pn.startsWith(r.endsWith(path.sep.toLowerCase()) ? r : r + path.sep.toLowerCase()));
  } catch {
    return false;
  }
}

function samePath(a, b) {
  if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return false;
  try {
    return path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();
  } catch {
    return false;
  }
}

// Streaming SHA-256 (reuses the validated engine helper). Null on cancellation.
async function sha256Of(filePath) {
  return hashFileStream(filePath, null);
}

// Validate a single candidate against the preview-derived expectations. Never
// mutates. Returns { status: 'READY' } or { status: 'BLOCKED', reason }.
async function validateCandidate(candidate, group, ctx = {}) {
  const fail = (reason) => ({ status: 'BLOCKED', reason });
  if (!candidate || typeof candidate !== 'object' || !candidate.path || typeof candidate.path !== 'string') {
    return fail('Missing path.');
  }
  if (!path.isAbsolute(candidate.path)) {
    return fail('Candidate path must be absolute.');
  }
  if (!group || typeof group !== 'object') {
    return fail('Invalid group.');
  }
  if (!group.keeper || typeof group.keeper !== 'object' || !group.keeper.path || typeof group.keeper.path !== 'string') {
    return fail('Group has no keeper.');
  }
  if (!path.isAbsolute(group.keeper.path)) {
    return fail('Keeper path must be absolute.');
  }
  if (samePath(candidate.path, group.keeper.path)) {
    return fail('Candidate equals the keeper.');
  }
  if (!existsSync(candidate.path)) {
    return fail('File no longer exists (stale).');
  }

  let st;
  try {
    st = statSync(candidate.path);
  } catch {
    return fail('Cannot stat file (stale).');
  }
  if (!st.isFile()) {
    return fail('Path is not a file.');
  }

  const allowedRoots = normalizeRoots(ctx.allowedRoots);
  if (allowedRoots.length > 0 && !insideAllowedRoot(candidate.path, allowedRoots)) {
    return fail('Path is outside the analysed source folders.');
  }

  if (typeof candidate.size === 'number' && st.size !== candidate.size) {
    return fail('Size changed since analysis (stale).');
  }
  if (typeof candidate.mtime === 'number' && Math.abs(st.mtime.getTime() - candidate.mtime) > 1) {
    return fail('Modified since analysis (stale).');
  }

  // Keeper file validation
  if (!existsSync(group.keeper.path)) {
    return fail('Keeper file no longer exists (stale).');
  }
  let kSt;
  try {
    kSt = statSync(group.keeper.path);
  } catch {
    return fail('Cannot stat keeper file (stale).');
  }
  if (!kSt.isFile()) {
    return fail('Keeper path is not a file.');
  }
  if (allowedRoots.length > 0 && !insideAllowedRoot(group.keeper.path, allowedRoots)) {
    return fail('Keeper path is outside analysed source folders.');
  }

  // Classification Gate: ONLY exact bitwise duplicates are eligible for cleanup
  if (group.classification !== 'exact') {
    return fail(`${group.classification || 'unknown'} duplicates are not executable under the default safety policy.`);
  }

  // Exact duplicate authority: independent server-side verification of SHA-256
  if (!candidate.sha256) {
    return fail('Missing SHA-256 — exact cleanup cannot be confirmed.');
  }
  const liveCandidateHash = await sha256Of(candidate.path).catch(() => null);
  if (!liveCandidateHash) {
    return fail('SHA-256 could not be computed for candidate file.');
  }
  if (liveCandidateHash !== candidate.sha256) {
    return fail('SHA-256 mismatch — file changed since analysis (stale).');
  }

  const liveKeeperHash = await sha256Of(group.keeper.path).catch(() => null);
  if (!liveKeeperHash) {
    return fail('Keeper SHA-256 could not be computed.');
  }
  if (liveCandidateHash !== liveKeeperHash) {
    return fail('Candidate content does not match keeper content (not exact duplicate).');
  }
  if (group.keeper.sha256 && liveKeeperHash !== group.keeper.sha256) {
    return fail('Keeper SHA-256 mismatch — keeper changed since analysis (stale).');
  }
  group.keeper.sha256 = liveKeeperHash;

  // Check active in-flight locks
  const normCandidate = path.normalize(candidate.path).toLowerCase();
  if (activeCleanupPaths.has(normCandidate)) {
    return fail('Concurrent cleanup in progress for this path.');
  }

  return { status: 'READY' };
}

// Read-only pre-flight validation for the confirmation UI. Returns per-candidate
// results WITHOUT executing anything.
async function validateCleanup(request) {
  if (!request || typeof request !== 'object') {
    return { ok: false, results: [], error: 'Invalid cleanup request payload.' };
  }
  const ctx = { allowedRoots: normalizeRoots(request.roots) };
  const results = [];
  for (const group of request.groups || []) {
    for (const candidate of (group && group.candidates) || []) {
      const v = await validateCandidate(candidate, group, ctx);
      results.push({ path: candidate.path, groupId: group.groupId, status: v.status, reason: v.reason || null });
    }
  }
  return { ok: true, results };
}

// Execute a validated cleanup. Only EXACT groups are processed; Near/Possible/Visual
// are BLOCKED. Every candidate is individually revalidated immediately before the
// Recycle Bin operation. Returns structured, per-file results + an audit record.
// `deletes` is injectable for tests (defaults to the real Recycle Bin operation).
// `capture` is the Recycle Bin metadata capture (MB34), injectable for tests;
// it is best-effort and never affects the MOVED outcome.
async function executeCleanup(request, isCancelled, deletes, capture, archiveBin) {
  const deleteFn = typeof deletes === 'function' ? deletes : fileOperations.deleteItems;
  const captureFn = typeof capture === 'function' ? capture : defaultCapture;
  const archiveRecycleBin = archiveBin || null;
  const ctx = { allowedRoots: normalizeRoots(request && request.roots) };
  const groups = Array.isArray(request && request.groups) ? request.groups : [];
  const results = [];
  const audit = [];
  const processedInBatch = new Set();
  let filesMoved = 0;
  let filesFailed = 0;
  let filesBlocked = 0;
  let bytesRecovered = 0;
  let groupsProcessed = 0;
  let groupsBlocked = 0;

  for (const group of groups) {
    if (isCancelled && isCancelled()) {
      return { status: STATUS.CANCELLED, groupsProcessed, groupsBlocked, filesMoved, filesFailed, filesBlocked, bytesRecovered, results, audit };
    }
    const candidates = Array.isArray(group && group.candidates) ? group.candidates : [];
    if (!group || typeof group !== 'object' || group.classification !== 'exact') {
      groupsBlocked += 1;
      for (const c of candidates) {
        if (c && c.path) {
          results.push({ path: c.path, status: 'BLOCKED', reason: `${(group && group.classification) || 'unknown'} duplicates are not executable under the default safety policy.` });
          filesBlocked += 1;
        }
      }
      continue;
    }
    if (!group.keeper || !group.keeper.path) {
      groupsBlocked += 1;
      for (const c of candidates) {
        if (c && c.path) {
          results.push({ path: c.path, status: 'BLOCKED', reason: 'Group has no keeper.' });
          filesBlocked += 1;
        }
      }
      continue;
    }
    if (candidates.length === 0) {
      groupsBlocked += 1;
      continue;
    }

    let groupOk = true;
    for (const candidate of candidates) {
      if (isCancelled && isCancelled()) {
        return { status: STATUS.CANCELLED, groupsProcessed, groupsBlocked, filesMoved, filesFailed, filesBlocked, bytesRecovered, results, audit };
      }
      if (!candidate || !candidate.path) {
        filesBlocked += 1;
        groupOk = false;
        continue;
      }

      const normPath = path.normalize(candidate.path).toLowerCase();
      if (processedInBatch.has(normPath)) {
        results.push({ path: candidate.path, status: 'BLOCKED', reason: 'Candidate already processed in this cleanup batch.' });
        filesBlocked += 1;
        groupOk = false;
        audit.push({ timestamp: new Date().toISOString(), operation: OPERATION, classification: group.classification, keeper: group.keeper.path, candidate: candidate.path, size: candidate.size, sha256: candidate.sha256, result: 'BLOCKED', reason: 'Candidate already processed in this cleanup batch.' });
        continue;
      }

      const v = await validateCandidate(candidate, group, ctx);
      if (v.status !== 'READY') {
        results.push({ path: candidate.path, status: 'BLOCKED', reason: v.reason });
        filesBlocked += 1;
        groupOk = false;
        audit.push({ timestamp: new Date().toISOString(), operation: OPERATION, classification: group.classification, keeper: group.keeper.path, candidate: candidate.path, size: candidate.size, sha256: candidate.sha256, result: 'BLOCKED', reason: v.reason });
        continue;
      }

      activeCleanupPaths.add(normPath);
      try {
        if (isCancelled && isCancelled()) {
          activeCleanupPaths.delete(normPath);
          return { status: STATUS.CANCELLED, groupsProcessed, groupsBlocked, filesMoved, filesFailed, filesBlocked, bytesRecovered, results, audit };
        }

        let moveOk = false;
        let archiveRecycleBinInfo = null;
        let failReason = null;

        if (archiveRecycleBin && typeof archiveRecycleBin.moveToArchiveBin === 'function') {
          const moveRes = await archiveRecycleBin.moveToArchiveBin({
            filePath: candidate.path,
            candidate,
            group,
            operationId: request && request.operationId ? request.operationId : null,
          });
          if (moveRes && moveRes.ok && moveRes.item) {
            moveOk = true;
            archiveRecycleBinInfo = {
              id: moveRes.item.id,
              storagePath: moveRes.item.storagePath,
              status: 'IN_BIN',
            };
          } else {
            failReason = (moveRes && moveRes.error) || 'Failed to move to ArchiveMaster Recycle Bin.';
          }
        } else {
          const del = await deleteFn([candidate.path]);
          if (Array.isArray(del && del.deleted) && del.deleted.length > 0) {
            moveOk = true;
          } else {
            failReason = (del && del.errors && del.errors[0] && del.errors[0].error) || 'Recycle Bin operation failed.';
          }
        }

        if (moveOk) {
          processedInBatch.add(normPath);
          const recycleBin = archiveRecycleBinInfo ? null : await safeCapture(captureFn, {
            originalPath: candidate.path,
            size: typeof candidate.size === 'number' ? candidate.size : null,
          });
          results.push({
            path: candidate.path,
            status: 'MOVED',
            ...(archiveRecycleBinInfo ? { archiveRecycleBin: archiveRecycleBinInfo } : {}),
            ...(recycleBin ? { recycleBin } : {}),
          });
          filesMoved += 1;
          bytesRecovered += typeof candidate.size === 'number' ? candidate.size : 0;
          audit.push({
            timestamp: new Date().toISOString(),
            operation: archiveRecycleBinInfo ? 'MOVE_TO_ARCHIVEMASTER_RECYCLE_BIN' : OPERATION,
            classification: group.classification,
            keeper: group.keeper.path,
            candidate: candidate.path,
            originalPath: candidate.path,
            size: candidate.size,
            sha256: candidate.sha256,
            result: 'MOVED',
            ...(archiveRecycleBinInfo ? { archiveRecycleBinId: archiveRecycleBinInfo.id } : {}),
            ...(recycleBin ? { recycleBin } : {}),
          });
        } else {
          results.push({ path: candidate.path, status: 'FAILED', reason: failReason });
          filesFailed += 1;
          groupOk = false;
          audit.push({
            timestamp: new Date().toISOString(),
            operation: OPERATION,
            classification: group.classification,
            keeper: group.keeper.path,
            candidate: candidate.path,
            size: candidate.size,
            sha256: candidate.sha256,
            result: 'FAILED',
            reason: failReason,
          });
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Operation failed.';
        results.push({ path: candidate.path, status: 'FAILED', reason: errMsg });
        filesFailed += 1;
        groupOk = false;
        audit.push({ timestamp: new Date().toISOString(), operation: OPERATION, classification: group.classification, keeper: group.keeper.path, candidate: candidate.path, size: candidate.size, sha256: candidate.sha256, result: 'FAILED', reason: errMsg });
      } finally {
        activeCleanupPaths.delete(normPath);
      }
    }
    if (groupOk) groupsProcessed += 1; else groupsBlocked += 1;
  }

  const status = filesMoved > 0
    ? (filesFailed > 0 || filesBlocked > 0 ? STATUS.PARTIAL : STATUS.COMPLETED)
    : (filesFailed > 0 ? STATUS.FAILED : STATUS.BLOCKED);
  return { status, groupsProcessed, groupsBlocked, filesMoved, filesFailed, filesBlocked, bytesRecovered, results, audit };
}

module.exports = { OPERATION, validateCandidate, validateCleanup, executeCleanup, insideAllowedRoot, activeCleanupPaths };