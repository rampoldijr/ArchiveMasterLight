// Source Discovery (MB50.03) — observational source validation and per-source
// attribution for the ArchiveMaster scan.
//
// This module is OBSERVATIONAL ONLY: it reads, validates, enumerates and counts.
// It NEVER moves, copies, deletes or modifies source data. Filesystem authority
// remains in the main process (this module is only ever invoked from main).
//
// It extends the existing scan (which already enumerates files, resolves dates,
// computes SHA-256 and detects duplicates) by adding per-source identity,
// classified validation errors and per-source statistics — it does NOT duplicate
// the existing scan's file enumeration or the frozen date/hash/duplicate engines.
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

// Classified source errors (MB50.03 §26).
const SOURCE_ERROR_CODES = {
  INVALID_PATH: 'INVALID_PATH',
  SOURCE_NOT_FOUND: 'SOURCE_NOT_FOUND',
  SOURCE_INACCESSIBLE: 'SOURCE_INACCESSIBLE',
  NOT_A_DIRECTORY: 'NOT_A_DIRECTORY',
};

function normalizeRoot(root) {
  if (!root || typeof root !== 'string') return '';
  return root.trim().replace(/[\\/]+$/, '');
}

function sourceIdFor(root) {
  const clean = normalizeRoot(root);
  if (!clean) return null;
  const digest = crypto.createHash('sha256').update(clean.toLowerCase().replace(/\\/g, '/')).digest('hex').slice(0, 12);
  return `src_${digest}`;
}

function displayNameFor(root) {
  const clean = normalizeRoot(root);
  if (!clean) return '';
  const base = path.basename(clean);
  return base || clean;
}

/**
 * Validate a single source folder (existence → accessibility → directory).
 * @param {string} root
 * @returns {Promise<{ok:boolean, root:string, code?:string, error?:string, isDirectory?:boolean}>}
 */
async function validateSource(root) {
  const clean = normalizeRoot(root);
  if (!clean) return { ok: false, root: '', code: SOURCE_ERROR_CODES.INVALID_PATH, error: 'Invalid source path.' };
  let stat;
  try {
    stat = await fs.stat(clean);
  } catch (err) {
    const code = err && err.code === 'EACCES'
      ? SOURCE_ERROR_CODES.SOURCE_INACCESSIBLE
      : SOURCE_ERROR_CODES.SOURCE_NOT_FOUND;
    return { ok: false, root: clean, code, error: code === SOURCE_ERROR_CODES.SOURCE_INACCESSIBLE ? 'Source folder is not accessible.' : 'Source folder does not exist.' };
  }
  if (!stat.isDirectory()) {
    return { ok: false, root: clean, code: SOURCE_ERROR_CODES.NOT_A_DIRECTORY, error: 'Source path is not a directory.' };
  }
  // Accessibility probe: the scan must be able to read the directory entries.
  try {
    await fs.readdir(clean);
  } catch {
    return { ok: false, root: clean, code: SOURCE_ERROR_CODES.SOURCE_INACCESSIBLE, error: 'Source folder is not readable.' };
  }
  return { ok: true, root: clean, isDirectory: true };
}

/**
 * Validate all configured sources. Never throws; every source gets a classified
 * result so no error is masked.
 * @param {Array<string>} roots
 * @returns {Promise<Array<{ok:boolean, root:string, code?:string, error?:string}>>}
 */
async function validateSources(roots) {
  const list = Array.isArray(roots) ? roots : [];
  const results = [];
  for (const root of list) {
    results.push(await validateSource(root));
  }
  return results;
}

/**
 * Attribute enumerated files to their source roots (longest-prefix match on the
 * normalized absolute path). Deterministic. Directories are never treated as
 * files; symlinks/special entries follow the existing scan policy (the scan only
 * pushes regular files).
 * @param {Array<string>} roots
 * @param {Array<{path:string,sizeBytes?:number}>} files
 * @returns {Map<string, {fileCount:number,totalBytes:number}>} keyed by normalized root (lowercase)
 */
function attributeFilesToSources(roots, files) {
  const rootsNorm = (Array.isArray(roots) ? roots : [])
    .map((r) => normalizeRoot(r))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length); // longest first for prefix matching
  const map = new Map();
  const ensure = (root) => {
    const key = root.toLowerCase();
    if (!map.has(key)) map.set(key, { root, fileCount: 0, totalBytes: 0 });
    return map.get(key);
  };
  for (const f of Array.isArray(files) ? files : []) {
    const p = f && typeof f.path === 'string' ? f.path : '';
    if (!p) continue;
    let matched = null;
    for (const r of rootsNorm) {
      if (p.toLowerCase().startsWith(r.toLowerCase() + path.sep) || p.toLowerCase() === r.toLowerCase()) {
        matched = r;
        break;
      }
    }
    const rec = ensure(matched || (rootsNorm[0] || p));
    rec.fileCount += 1;
    rec.totalBytes += Number.isFinite(f.sizeBytes) ? f.sizeBytes : 0;
  }
  return map;
}

/**
 * Build the MB50.03 Source records: identity + validation status + per-source
 * statistics (fileCount, totalBytes) + errors.
 * @param {Array<string>} roots configured source folders
 * @param {Array<{path:string,sizeBytes?:number}>} files enumerated files
 * @param {Array<{ok:boolean,root:string,code?:string,error?:string}>} [validations] pre-computed; validated lazily when omitted
 * @returns {Promise<Array<object>>}
 */
async function buildSourceRecords(roots, files, validations) {
  const list = (Array.isArray(roots) ? roots : []).filter((r) => normalizeRoot(r));
  const checks = validations || (await validateSources(list));
  const byRoot = new Map(checks.map((c) => [normalizeRoot(c.root).toLowerCase(), c]));
  const attribution = attributeFilesToSources(list, files);

  return list.map((rawRoot) => {
    const root = normalizeRoot(rawRoot);
    const key = root.toLowerCase();
    const check = byRoot.get(key) || { ok: false, root, code: SOURCE_ERROR_CODES.SOURCE_NOT_FOUND, error: 'Source folder does not exist.' };
    const att = attribution.get(key) || { root, fileCount: 0, totalBytes: 0 };
    const errors = check.ok ? [] : [check.error || 'Source validation failed.'];
    return {
      sourceId: sourceIdFor(root),
      rootPath: root,
      displayName: displayNameFor(root),
      status: check.ok ? 'valid' : 'error',
      errorCode: check.ok ? null : (check.code || null),
      error: check.ok ? null : (check.error || null),
      errors,
      fileCount: att.fileCount,
      totalBytes: att.totalBytes,
      scanStatus: check.ok ? 'complete' : 'error',
    };
  });
}

module.exports = {
  SOURCE_ERROR_CODES,
  normalizeRoot,
  sourceIdFor,
  displayNameFor,
  validateSource,
  validateSources,
  attributeFilesToSources,
  buildSourceRecords,
};