// Duplicate Cleanup — SAFE EXECUTION ENGINE (MEGA BATCH 31).
// Executes a validated CleanupActionPreview using the existing Recycle Bin
// operation (fileOperations.deleteItems → shell.trashItem). Reversible, keeper-
// protected, stale-data-safe. Only EXACT groups are executable; Near/Possible and
// keeper-less groups are never executed here.
const path = require('path');
const fs = require('fs/promises');
const { existsSync, statSync } = require('fs');
const fileOperations = require('./fileOperations.cjs');
const { hashFileStream } = require('./duplicateEngine.cjs');

const OPERATION = 'MOVE_TO_RECYCLE_BIN';
const STATUS = { COMPLETED: 'completed', PARTIAL: 'partial', BLOCKED: 'blocked', FAILED: 'failed', CANCELLED: 'cancelled' };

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
    .filter((r) => typeof r === 'string' && r.length > 0)
    .map((r) => path.normalize(r).toLowerCase());
}
function insideAllowedRoot(p, roots) {
  if (roots.length === 0) return false;
  const pn = path.normalize(p).toLowerCase();
  return roots.some((r) => pn === r || pn.startsWith(r + path.sep.toLowerCase()));
}

// Streaming SHA-256 (reuses the validated engine helper). Null on cancellation.
async function sha256Of(filePath) {
  return hashFileStream(filePath, null);
}

// Validate a single candidate against the preview-derived expectations. Never
// mutates. Returns { status: 'READY' } or { status: 'BLOCKED', reason }.
async function validateCandidate(candidate, group, ctx) {
  const fail = (reason) => ({ status: 'BLOCKED', reason });
  if (!candidate || !candidate.path) return fail('Missing path.');
  if (!group.keeper || candidate.path === group.keeper.path) return fail('Candidate equals the keeper.');
  if (!existsSync(candidate.path)) return fail('File no longer exists (stale).');
  let st;
  try { st = statSync(candidate.path); } catch { return fail('Cannot stat file (stale).'); }
  if (!st.isFile()) return fail('Path is not a file.');
  if (typeof candidate.size === 'number' && st.size !== candidate.size) return fail('Size changed since analysis (stale).');
  if (typeof candidate.mtime === 'number' && Math.abs(st.mtime.getTime() - candidate.mtime) > 1) return fail('Modified since analysis (stale).');
  if (group.classification === 'exact') {
    if (!candidate.sha256) return fail('Missing SHA-256 — exact cleanup cannot be confirmed.');
    const hash = await sha256Of(candidate.path).catch(() => null);
    if (!hash) return fail('SHA-256 could not be computed.');
    if (hash !== candidate.sha256) return fail('SHA-256 mismatch — file changed since analysis (stale).');
  }
  if (!insideAllowedRoot(candidate.path, ctx.allowedRoots)) return fail('Path is outside the analysed source folders.');
  return { status: 'READY' };
}

// Read-only pre-flight validation for the confirmation UI. Returns per-candidate
// results WITHOUT executing anything.
async function validateCleanup(request) {
  const ctx = { allowedRoots: normalizeRoots(request && request.roots) };
  const results = [];
  for (const group of (request && request.groups) || []) {
    for (const candidate of (group && group.candidates) || []) {
      const v = await validateCandidate(candidate, group, ctx);
      results.push({ path: candidate.path, groupId: group.groupId, status: v.status, reason: v.reason || null });
    }
  }
  return { ok: true, results };
}

// Execute a validated cleanup. Only EXACT groups are processed; Near/Possible are
// BLOCKED. Every candidate is individually revalidated immediately before the
// Recycle Bin operation. Returns structured, per-file results + an audit record.
// `deletes` is injectable for tests (defaults to the real Recycle Bin operation).
// `capture` is the Recycle Bin metadata capture (MB34), injectable for tests;
// it is best-effort and never affects the MOVED outcome.
async function executeCleanup(request, isCancelled, deletes, capture) {
  const deleteFn = typeof deletes === 'function' ? deletes : fileOperations.deleteItems;
  const captureFn = typeof capture === 'function' ? capture : defaultCapture;
  const ctx = { allowedRoots: normalizeRoots(request && request.roots) };
  const groups = Array.isArray(request && request.groups) ? request.groups : [];
  const results = [];
  const audit = [];
  let filesMoved = 0;
  let filesFailed = 0;
  let filesBlocked = 0;
  let bytesRecovered = 0;
  let groupsProcessed = 0;
  let groupsBlocked = 0;

  for (const group of groups) {
    if (isCancelled && isCancelled()) return { status: STATUS.CANCELLED, groupsProcessed, groupsBlocked, filesMoved, filesFailed, bytesRecovered, results, audit };
    const candidates = Array.isArray(group && group.candidates) ? group.candidates : [];
    if (group.classification !== 'exact') {
      groupsBlocked += 1;
      for (const c of candidates) results.push({ path: c.path, status: 'BLOCKED', reason: `${group.classification || 'unknown'} duplicates are not executable under the default safety policy.` });
      continue;
    }
    if (!group.keeper) {
      groupsBlocked += 1;
      for (const c of candidates) results.push({ path: c.path, status: 'BLOCKED', reason: 'Group has no keeper.' });
      continue;
    }
    if (candidates.length === 0) { groupsBlocked += 1; continue; }

    let groupOk = true;
    for (const candidate of candidates) {
      if (isCancelled && isCancelled()) return { status: STATUS.CANCELLED, groupsProcessed, groupsBlocked, filesMoved, filesFailed, bytesRecovered, results, audit };
      const v = await validateCandidate(candidate, group, ctx);
      if (v.status !== 'READY') {
        results.push({ path: candidate.path, status: 'BLOCKED', reason: v.reason });
        filesBlocked += 1;
        groupOk = false;
        audit.push({ timestamp: new Date().toISOString(), operation: OPERATION, classification: group.classification, keeper: group.keeper.path, candidate: candidate.path, size: candidate.size, sha256: candidate.sha256, result: 'BLOCKED', reason: v.reason });
        continue;
      }
      try {
        const del = await deleteFn([candidate.path]);
        if (Array.isArray(del.deleted) && del.deleted.length > 0) {
          const recycleBin = await safeCapture(captureFn, {
            originalPath: candidate.path,
            size: typeof candidate.size === 'number' ? candidate.size : null,
          });
          results.push({ path: candidate.path, status: 'MOVED', recycleBin });
          filesMoved += 1;
          bytesRecovered += typeof candidate.size === 'number' ? candidate.size : 0;
          audit.push({ timestamp: new Date().toISOString(), operation: OPERATION, classification: group.classification, keeper: group.keeper.path, candidate: candidate.path, originalPath: candidate.path, size: candidate.size, sha256: candidate.sha256, result: 'MOVED', recycleBin });
        } else {
          const reason = (del.errors && del.errors[0] && del.errors[0].error) || 'Recycle Bin operation failed.';
          results.push({ path: candidate.path, status: 'FAILED', reason });
          filesFailed += 1;
          groupOk = false;
          audit.push({ timestamp: new Date().toISOString(), operation: OPERATION, classification: group.classification, keeper: group.keeper.path, candidate: candidate.path, size: candidate.size, sha256: candidate.sha256, result: 'FAILED', reason });
        }
      } catch (err) {
        results.push({ path: candidate.path, status: 'FAILED', reason: err instanceof Error ? err.message : 'Recycle Bin operation failed.' });
        filesFailed += 1;
        groupOk = false;
        audit.push({ timestamp: new Date().toISOString(), operation: OPERATION, classification: group.classification, keeper: group.keeper.path, candidate: candidate.path, size: candidate.size, sha256: candidate.sha256, result: 'FAILED', reason: err instanceof Error ? err.message : 'Recycle Bin operation failed.' });
      }
    }
    if (groupOk) groupsProcessed += 1; else groupsBlocked += 1;
  }

  const status = filesMoved > 0 ? (filesFailed > 0 || filesBlocked > 0 ? STATUS.PARTIAL : STATUS.COMPLETED) : STATUS.BLOCKED;
  return { status, groupsProcessed, groupsBlocked, filesMoved, filesFailed, filesBlocked, bytesRecovered, results, audit };
}

module.exports = { OPERATION, validateCandidate, validateCleanup, executeCleanup, insideAllowedRoot };