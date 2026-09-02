// File Actions authority helpers (MEGA BATCH 43).
//
// This module is NOT a new filesystem layer — it ORCHESTRATES the existing
// authorities (fileOperations.moveItems/copyItems) behind main-side validation
// and honest per-item results. The renderer only sends selected paths and a
// destination; everything is revalidated here:
//   - sources: absolute, existing, files, never inside/equal the destination
//   - destination: absolute, existing, directory
//   - no overwrite, no auto-rename: an existing destination => per-item CONFLICT
//
// Every function takes an injectable `deps` so unit tests can run with
// synthetic fixtures (no real filesystem). Defaults use the real modules.

const path = require('path');
const fsReal = require('fs/promises');
const fileOperations = require('./fileOperations.cjs');

const DEFAULT_DEPS = {
  fs: fsReal,
  fileOps: fileOperations,
};

// ─── Shell open-path validation (shared with the shell:openPath IPC) ────────
// Renderer may only open paths that exist on disk and are absolute (files AND
// directories; existing callers open reports/logs/folders). Relative paths,
// non-existent targets and non-file/dir entries are rejected.
async function validateOpenTarget(targetPath, deps) {
  const { fs } = deps || DEFAULT_DEPS;
  if (typeof targetPath !== 'string' || targetPath.length === 0) return 'Invalid path.';
  if (!path.isAbsolute(targetPath)) return 'Path must be absolute.';
  let st = null;
  try {
    st = await fs.stat(targetPath);
  } catch {
    return 'Path does not exist.';
  }
  if (!st.isFile() && !st.isDirectory()) return 'Not a file or directory.';
  return null;
}

// ─── Rename planning (single file; DI-friendly) ─────────────────────────────
// Mirrors fileOperations.renameItem exactly (name validation, absolute source,
// NOT_FOUND, no-overwrite CONFLICT) so unit tests can exercise every branch
// with an injected stat/exists without touching a real filesystem.
async function planRename(sourcePath, newName, deps) {
  const { fs } = deps || DEFAULT_DEPS;
  const nameError = fileOperations.validateFileName(newName);
  if (nameError) return { ok: false, error: nameError };
  if (typeof sourcePath !== 'string' || !path.isAbsolute(sourcePath)) {
    return { ok: false, error: 'Source path must be absolute.' };
  }
  let st = null;
  try {
    st = await fs.stat(sourcePath);
  } catch {
    return { ok: false, error: 'Source file does not exist.', code: 'NOT_FOUND' };
  }
  if (!st.isFile()) return { ok: false, error: 'Source is not a file.' };
  const newPath = path.join(path.dirname(sourcePath), newName);
  let exists = false;
  try {
    await fs.stat(newPath);
    exists = true;
  } catch {
    exists = false;
  }
  if (exists) return { ok: false, error: `"${newName}" already exists.`, code: 'CONFLICT' };
  return { ok: true, newPath };
}

// ─── Shared move/copy request validation ────────────────────────────────────

function validateRequest(sources, destDir) {
  if (!Array.isArray(sources) || sources.length === 0) return { error: 'No sources provided.' };
  if (typeof destDir !== 'string' || destDir.length === 0) return { error: 'No destination provided.' };
  if (!path.isAbsolute(destDir)) return { error: 'Destination must be an absolute path.' };
  return null;
}

// Per-source preflight: absolute, existing file, never the destination itself,
// never already inside the destination, never inside a source subtree.
async function preflightSources(sources, destDir, deps) {
  const { fs } = deps || DEFAULT_DEPS;
  const blocked = [];
  const destNorm = path.normalize(destDir).toLowerCase();
  for (const src of sources) {
    if (typeof src !== 'string' || !path.isAbsolute(src)) {
      blocked.push({ path: src, status: 'BLOCKED', reason: 'Source must be absolute.' });
      continue;
    }
    const srcNorm = path.normalize(src).toLowerCase();
    if (srcNorm === destNorm) {
      blocked.push({ path: src, status: 'BLOCKED', reason: 'Source is the destination folder.' });
      continue;
    }
    if (path.dirname(srcNorm) === destNorm) {
      blocked.push({ path: src, status: 'BLOCKED', reason: 'Source already lives in the destination folder.' });
      continue;
    }
    if (destNorm.startsWith(srcNorm + path.sep)) {
      blocked.push({ path: src, status: 'BLOCKED', reason: 'Destination is inside the source.' });
      continue;
    }
    let st = null;
    try {
      st = await fs.stat(src);
    } catch {
      blocked.push({ path: src, status: 'NOT_FOUND', reason: 'Source does not exist.' });
      continue;
    }
    if (!st.isFile()) {
      blocked.push({ path: src, status: 'BLOCKED', reason: 'Source is not a file.' });
    }
  }
  return blocked;
}

async function validateDestination(destDir, deps) {
  const { fs } = deps || DEFAULT_DEPS;
  let st = null;
  try {
    st = await fs.stat(destDir);
  } catch {
    return 'Destination does not exist.';
  }
  if (!st.isDirectory()) return 'Destination is not a directory.';
  return null;
}

// ─── Move / Copy (no overwrite, honest per-item results) ────────────────────

async function moveTo(sources, destDir, deps) {
  const d = deps || DEFAULT_DEPS;
  const reqError = validateRequest(sources, destDir);
  if (reqError) return { ok: false, results: [], error: reqError.error };
  const destError = await validateDestination(destDir, d);
  if (destError) return { ok: false, results: [], error: destError };
  const blocked = await preflightSources(sources, destDir, d);
  const valid = sources.filter((s) => !blocked.some((b) => b.path === s));
  const results = blocked.slice();
  if (valid.length > 0) {
    const res = await d.fileOps.moveItems(valid, destDir, { noOverwrite: true });
    for (const item of res.results || []) results.push(item);
  }
  return summarize('move', results, destDir);
}

async function copyTo(sources, destDir, deps) {
  const d = deps || DEFAULT_DEPS;
  const reqError = validateRequest(sources, destDir);
  if (reqError) return { ok: false, results: [], error: reqError.error };
  const destError = await validateDestination(destDir, d);
  if (destError) return { ok: false, results: [], error: destError };
  const blocked = await preflightSources(sources, destDir, d);
  const valid = sources.filter((s) => !blocked.some((b) => b.path === s));
  const results = blocked.slice();
  if (valid.length > 0) {
    const res = await d.fileOps.copyItems(valid, destDir, { noOverwrite: true });
    for (const item of res.results || []) results.push(item);
  }
  return summarize('copy', results, destDir);
}

function summarize(kind, results, destDir) {
  const succeeded = results.filter((r) => r.status === 'SUCCESS').length;
  const conflicts = results.filter((r) => r.status === 'CONFLICT').length;
  const failed = results.filter((r) => ['FAILED', 'BLOCKED', 'NOT_FOUND'].includes(r.status)).length;
  return {
    ok: succeeded > 0 || conflicts > 0,
    results,
    summary: { succeeded, conflicts, failed },
    destDir,
    kind,
  };
}

module.exports = {
  validateOpenTarget,
  planRename,
  validateRequest,
  validateDestination,
  preflightSources,
  moveTo,
  copyTo,
};