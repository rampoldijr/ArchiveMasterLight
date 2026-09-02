// Duplicate & Similarity Engine — Local, offline, deterministic
// Exact duplicates: SHA-256 with size pre-filter
// Image similarity: perceptual hash (aHash/dHash/pHash) via Windows WIC pixels

const fs = require('fs/promises');
const { existsSync, statSync, createReadStream } = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { app } = require('electron');

// Root normalization / pruning (MEGA BATCH 39). Pure and additive.
//   - normalizes each root (path.normalize)
//   - removes exact duplicates (case-insensitive on Windows)
//   - drops roots nested inside another selected root so the same filesystem
//     tree is never traversed twice (results are identical to scanning the
//     ancestor). Root order never affects results: groups are path-sorted.
// Drive roots (e.g. C:\) are handled correctly via path.relative.
function isInsidePath(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function pruneRoots(roots) {
  const normalized = (Array.isArray(roots) ? roots : [])
    .filter((r) => typeof r === 'string' && r.length > 0)
    .map((r) => path.normalize(r));
  const win = process.platform === 'win32';
  const seen = new Set();
  const unique = [];
  for (const r of normalized) {
    const key = win ? r.toLowerCase() : r;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(r);
  }
  // Ancestors first (shortest depth), then path, so an ancestor is always kept
  // and its descendants pruned.
  const sorted = unique.slice().sort((a, b) => {
    const la = win ? a.toLowerCase() : a;
    const lb = win ? b.toLowerCase() : b;
    return la.length - lb.length || la.localeCompare(lb);
  });
  const pruned = [];
  for (const r of sorted) {
    if (!pruned.some((keep) => isInsidePath(r, keep))) pruned.push(r);
  }
  return pruned;
}

// Streaming SHA-256. Never buffers the whole file into memory; safe for very
// large files. Resolves with the hex digest, or null when the analysis was
// cancelled mid-stream (the read stream is destroyed and released).
const HASH_STREAM_HWM = 1024 * 1024;
function hashFileStream(filePath, isCancelled) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let cancelled = false;
    let settled = false;
    const stream = createReadStream(filePath, { highWaterMark: HASH_STREAM_HWM });
    stream.on('data', (chunk) => {
      if (isCancelled && isCancelled()) {
        cancelled = true;
        stream.destroy();
        return;
      }
      hash.update(chunk);
    });
    stream.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(cancelled ? null : hash.digest('hex'));
    });
    stream.on('close', () => {
      if (settled) return;
      settled = true;
      resolve(null); // destroyed early (cancel) => treat as cancelled
    });
    stream.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

// Build the result envelope shared by every analysis outcome, so the caller can
// distinguish SUCCESS / PARTIAL / CANCELLED without breaking existing consumers
// (which still read `ok`, `groups`, `errors`, `totalFiles`). Metrics are additive.
function buildResult({ groups, totalFiles, errors, cancelled, metrics }) {
  const errs = Array.isArray(errors) ? errors : [];
  const m = metrics || {};
  return {
    ok: true,
    status: cancelled ? 'cancelled' : errs.length > 0 ? 'partial' : 'success',
    cancelled: !!cancelled,
    hasErrors: errs.length > 0,
    groups,
    totalFiles,
    errors: errs,
    cacheHits: m.cacheHits || 0,
    cacheMisses: m.cacheMisses || 0,
    hashOperations: m.hashOperations || 0,
  };
}

// Bounded worker pool. At most `limit` workers run concurrently; cancellation is
// cooperative (checked before each task and inside hashFileStream). Every started
// worker always settles, so Promise.all never hangs. Returns { results, cancelled }.
const HASH_CONCURRENCY = 4; // deliberate, documented limit (streaming, bounded memory)
async function mapLimit(items, limit, worker, isCancelled) {
  const results = new Array(items.length);
  let next = 0;
  let cancelled = false;
  const run = async () => {
    while (next < items.length) {
      if (isCancelled && isCancelled()) { cancelled = true; return; }
      const idx = next++;
      results[idx] = await worker(items[idx], idx);
      if (isCancelled && isCancelled()) { cancelled = true; return; }
    }
  };
  const n = Math.max(1, Math.min(limit || 1, items.length));
  await Promise.all(Array.from({ length: n }, run));
  return { results, cancelled };
}

// Shared exact-group construction from the `size|hash` map. Deterministic: files
// within a group and groups themselves are ordered by path, so concurrent hashing
// can never change the result.
function groupsFromHashMap(byHash) {
  const groups = [];
  for (const [key, group] of byHash) {
    if (group.length < 2) continue;
    const [size] = key.split('|');
    const files = [...group].sort((a, b) => a.path.localeCompare(b.path));
    groups.push({
      id: 'exact_' + groups.length,
      type: 'exact',
      classification: 'exact',
      confidence: 100,
      similarity: 100,
      files,
      mediaType: groupMediaType(group),
      totalSize: Number(size) * group.length,
      potentialSavings: Number(size) * (group.length - 1),
      recommendedIdx: 0,
    });
  }
  groups.sort((a, b) => a.files[0].path.localeCompare(b.files[0].path));
  return groups;
}

// Perceptual hash cache
const CACHE_VERSION = 'v1';
let cacheDir = null;
function getCacheDir() {
  if (cacheDir) return cacheDir;
  // Testability/portability override; defaults to the Electron userData hashcache.
  const override = process.env.ARCHIVEMASTER_HASH_CACHE_DIR;
  cacheDir = override || path.join(app.getPath('userData'), 'hashcache');
  if (!existsSync(cacheDir)) require('fs').mkdirSync(cacheDir, { recursive: true });
  return cacheDir;
}
function cacheKeyFor(filePath, size, mtimeMs, type) {
  const raw = filePath + '|' + size + '|' + mtimeMs + '|' + type + '|' + CACHE_VERSION;
  return crypto.createHash('sha256').update(raw).digest('hex');
}
function getCachedHash(filePath, size, mtimeMs, type) {
  try {
    const key = cacheKeyFor(filePath, size, mtimeMs, type);
    const fp = path.join(getCacheDir(), key + '.txt');
    if (!existsSync(fp)) return null;
    return require('fs').readFileSync(fp, 'utf8').trim();
  } catch { return null; }
}
function setCachedHash(filePath, size, mtimeMs, type, hash) {
  try {
    const key = cacheKeyFor(filePath, size, mtimeMs, type);
    const dir = getCacheDir();
    const fp = path.join(dir, key + '.txt');
    const tmp = fp + '.tmp';
    require('fs').writeFileSync(tmp, hash, 'utf8');
    require('fs').renameSync(tmp, fp);
  } catch {}
}

const wicImageProvider = require('./wicImageProvider.cjs');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic', '.heif', '.tif', '.tiff', '.raw']);
const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.mov', '.avi', '.wmv', '.webm', '.m4v', '.flv', '.m2v', '.mxf', '.ogv']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.aac', '.ogg', '.wma', '.m4a']);
const PDF_EXTS = new Set(['.pdf']);
const DOCUMENT_EXTS = new Set(['.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv', '.rtf', '.odt', '.htm', '.html']);

function classifyMediaType(file) {
  const ext = String(file.extension || path.extname(file.name || '') || '').toLowerCase();
  if (IMAGE_EXTS.has(ext)) return ext === '.raw' ? 'raw' : 'images';
  if (VIDEO_EXTS.has(ext)) return 'videos';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (PDF_EXTS.has(ext)) return 'pdf';
  if (DOCUMENT_EXTS.has(ext)) return 'documents';
  return 'other';
}

function groupMediaType(files) {
  const kinds = new Set((files || []).map(classifyMediaType));
  if (kinds.size === 1) return kinds.values().next().value;
  return 'mixed';
}

function isThumbsPath(p) {
  return String(p).replace(/\\/g, '/').toLowerCase().split('/').some(seg => seg === 'thumbs');
}

// ─── MB40 analysis-option filters (additive, pre-hash) ────────────────────────
// Cheap filters run first (extension, size, zero-byte, date) and the Windows
// attribute read (one PowerShell call per scanned directory, only when an
// attribute filter is active) runs last, so filtered files are never hashed.
// Attribute-read failures fail-open: no legitimate file is hidden by uncertainty.
const EXT_RE = /^\./;

function normalizeExt(ext) {
  const e = String(ext || '').trim().toLowerCase().replace(EXT_RE, '');
  return e;
}

function startOfDayMs(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
  return Number.isNaN(dt.getTime()) ? null : dt.getTime();
}
function endOfDayMs(dateStr) {
  const s = startOfDayMs(dateStr);
  return s === null ? null : s + 24 * 3600 * 1000 - 1;
}

let _attributesModule = null;
function defaultDirAttrsProvider(dir) {
  if (!_attributesModule) _attributesModule = require('./attributes.cjs');
  return _attributesModule.readDirectoryAttributes(dir);
}

// Build the combined pre-hash analysis filter for a file-like { path, size, mtime }.
// `getDirAttrs` is injectable for tests; defaults to the real Windows attribute
// helper (main-process only). Returns an async predicate.
//
// MB43: an optional `ignorePaths` (Set of case-insensitive normalized paths, or
// an array) is the FIRST, cheapest check — an O(1) membership test that runs
// before every size/date/attribute filter, so ignored files are never hashed.
// An empty/absent ignore set is a no-op: analysis behaviour is unchanged for
// users with no ignore entries. The ignore set is injected by main (never by
// the renderer) so the renderer cannot influence what analysis excludes.
function buildAnalysisFilter(opts, getDirAttrs) {
  const o = opts || {};
  const min = typeof o.minSize === 'number' && Number.isFinite(o.minSize) ? o.minSize : null;
  const max = typeof o.maxSize === 'number' && Number.isFinite(o.maxSize) && o.maxSize > 0 ? o.maxSize : null;
  const startMs = o.startDate ? startOfDayMs(o.startDate) : null;
  const endMs = o.endDate ? endOfDayMs(o.endDate) : null;
  const ignoreZero = !!o.ignoreZeroByte;
  const needAttrs = !!(o.ignoreReadOnly || o.ignoreHidden || o.ignoreSystem);
  const provider = typeof getDirAttrs === 'function' ? getDirAttrs : defaultDirAttrsProvider;
  const customExts = (o.fileTypes && o.fileTypes.mode === 'custom' && Array.isArray(o.fileTypes.extensions))
    ? new Set(o.fileTypes.extensions.map((e) => normalizeExt(e)).filter(Boolean))
    : null;
  const ignoreLookup = o.ignorePaths instanceof Set || Array.isArray(o.ignorePaths)
    ? new Set(Array.from(o.ignorePaths).map((p) => String(p).toLowerCase()).filter(Boolean))
    : null;
  const attrCache = new Map();
  const attrsOf = async (filePath) => {
    if (!needAttrs) return null;
    const dir = path.dirname(filePath);
    if (!attrCache.has(dir)) {
      let map = {};
      try { map = await provider(dir); } catch { map = {}; }
      attrCache.set(dir, map || {});
    }
    return attrCache.get(dir)[attributesKey(filePath)] || null;
  };
  return async function passes(f) {
    if (ignoreLookup && ignoreLookup.has(String(f.path).toLowerCase())) return false;
    if (customExts && !customExts.has(normalizeExt(path.extname(f.path)))) return false;
    if (min !== null && f.size < min) return false;
    if (max !== null && f.size > max) return false;
    if (ignoreZero && f.size === 0) return false;
    if (startMs !== null && (typeof f.mtime !== 'number' || f.mtime < startMs)) return false;
    if (endMs !== null && (typeof f.mtime !== 'number' || f.mtime > endMs)) return false;
    if (needAttrs) {
      const a = await attrsOf(f.path);
      if (a) {
        if (o.ignoreReadOnly && a.readOnly) return false;
        if (o.ignoreHidden && a.hidden) return false;
        if (o.ignoreSystem && a.system) return false;
      }
    }
    return true;
  };
}

// Key used to look up a file's attributes (must match attributes.cjs normalizeKey).
function attributesKey(filePath) {
  return path.normalize(filePath).toLowerCase();
}

async function analyzeDuplicates(rootPath, onProgress, isCancelled, options) {
  const roots = pruneRoots(Array.isArray(rootPath) ? rootPath : [rootPath]);
  if (roots.length === 0) return { ok: false, groups: [], errors: [], status: 'failed', cancelled: false, hasErrors: true, error: 'No path provided.' };
  const opts = options || {};
  const files = [];
  const errors = [];
  const passes = buildAnalysisFilter(opts, opts.getDirectoryAttributes);
  _report(onProgress, { phase: 'scanning', current: 0, total: 0 });

  // Phase 1: Scan all files — exclude thumbs/ infrastructure. Multiple roots are
  // merged into a single file list so duplicate groups can span every selected
  // folder. `recursive:false` limits the scan to each root's top level; minSize /
  // maxSize filter candidates before any hashing.
  const stack = [...roots];
  // MB46 P6: report REAL per-file discovery during the scan (throttled by the
  // main-process 100ms window; never a fake percentage). `scanned` counts every
  // file entry observed, before and after cheap filters — honest work performed.
  let scanned = 0;
  const reportScanned = () => {
    _report(onProgress, { phase: 'scanning', scanned, current: scanned, total: 0 });
  };
  while (stack.length > 0) {
    if (isCancelled && isCancelled()) return buildResult({ groups: [], totalFiles: files.length, errors, cancelled: true });
    const dir = stack.pop();
    if (isThumbsPath(dir)) continue;
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (isCancelled && isCancelled()) return buildResult({ groups: [], totalFiles: files.length, errors, cancelled: true });
        const fp = path.join(dir, entry.name);
        if (isThumbsPath(fp)) continue;
        scanned += 1;
        if (scanned % 25 === 0) reportScanned();
        try {
          if (entry.isDirectory()) {
            if (entry.name.toLowerCase() === 'thumbs') continue;
            if (opts.recursive !== false) stack.push(fp);
            continue;
          }
          if (entry.isSymbolicLink && entry.isSymbolicLink()) {
            // Reparse points/symlinks: follow and classify so a symlinked
            // directory is traversed and a symlinked file is hashed correctly.
            const st = await fs.stat(fp);
            if (st.isDirectory()) { if (opts.recursive !== false) stack.push(fp); }
            else if (await passes({ path: fp, size: st.size, mtime: st.mtime.getTime() })) { files.push({ path: fp, name: entry.name, size: st.size, mtime: st.mtime.getTime(), ...(st.birthtime ? { birthtime: st.birthtime.getTime() } : {}) }); }
            continue;
          }
          const st = await fs.stat(fp);
          if (await passes({ path: fp, size: st.size, mtime: st.mtime.getTime() })) files.push({ path: fp, name: entry.name, size: st.size, mtime: st.mtime.getTime(), ...(st.birthtime ? { birthtime: st.birthtime.getTime() } : {}) });
        } catch { errors.push({ path: fp, error: 'Cannot stat' }); }
      }
    } catch { errors.push({ path: dir, error: 'Cannot read directory' }); }
  }
  _report(onProgress, { phase: 'scanned', total: files.length });
  files.sort((a, b) => a.path.localeCompare(b.path));

  // Phase 2: Group by size (only investigate groups with >1 file of same size)
  const bySize = new Map();
  for (const f of files) {
    const key = f.size;
    if (!bySize.has(key)) bySize.set(key, []);
    bySize.get(key).push(f);
  }
  const candidates = [...bySize.values()].filter(g => g.length > 1).flat();
  _report(onProgress, { phase: 'grouped', candidates: candidates.length, skipped: files.length - candidates.length });

  // Phase 3: SHA-256 for candidate groups — safe hash cache (path+size+mtime key)
  // first, then a bounded worker pool for the remaining misses. Streaming is
  // preserved; the cache only avoids a stream on a valid hit. Deterministic.
  const byHash = new Map();
  let hashed = 0;
  const metrics = { cacheHits: 0, cacheMisses: 0, hashOperations: 0 };
  const reportHashProgress = () => { hashed++; _report(onProgress, { phase: 'hashing', current: hashed, total: candidates.length }); };
  const addHash = (f, hash) => {
    const key = f.size + '|' + hash;
    if (!byHash.has(key)) byHash.set(key, []);
    byHash.get(key).push({ ...f, sha256: hash });
  };
  const misses = [];
  for (const f of candidates) {
    if (isCancelled && isCancelled()) {
      return buildResult({ groups: groupsFromHashMap(byHash), totalFiles: files.length, errors, cancelled: true, metrics });
    }
    const cached = getCachedHash(f.path, f.size, f.mtime, 'sha256');
    if (cached) {
      metrics.cacheHits += 1;
      addHash(f, cached);
      reportHashProgress();
    } else {
      misses.push(f);
    }
  }
  if (misses.length > 0) {
    const { results, cancelled } = await mapLimit(misses, HASH_CONCURRENCY, async (f) => {
      let hash = null;
      let error = null;
      try {
        hash = await hashFileStream(f.path, isCancelled);
      } catch (err) {
        error = err instanceof Error ? err.message : 'Cannot read file';
      }
      reportHashProgress(); // real-time progress; cache hits already advanced it
      return { f, hash, error };
    }, isCancelled);
    let streamCancelled = false;
    for (const r of results) {
      if (!r) continue; // never started (cancelled before dispatch)
      if (r.hash === null && !r.error) { streamCancelled = true; continue; }
      if (r.error) { errors.push({ path: r.f.path, error: r.error }); continue; }
      metrics.cacheMisses += 1;
      metrics.hashOperations += 1;
      setCachedHash(r.f.path, r.f.size, r.f.mtime, 'sha256', r.hash);
      addHash(r.f, r.hash);
    }
    if (cancelled || streamCancelled) {
      return buildResult({ groups: groupsFromHashMap(byHash), totalFiles: files.length, errors, cancelled: true, metrics });
    }
  }

  const groups = groupsFromHashMap(byHash);
  _report(onProgress, { phase: 'complete', groups: groups.length, totalFiles: files.length, errors: errors.length });
  return buildResult({ groups, totalFiles: files.length, errors, cancelled: false, metrics });
}

// Image similarity via perceptual hashes — also excludes thumbs/
async function analyzeImageSimilarity(rootPath, onProgress, isCancelled, options) {
  const roots = pruneRoots(Array.isArray(rootPath) ? rootPath : [rootPath]);
  if (roots.length === 0) return buildResult({ groups: [], totalFiles: 0, errors: [], cancelled: false });
  const opts = options || {};
  const files = [];
  const errors = [];
  const imageExts = ['.jpg','.jpeg','.png','.gif','.webp','.bmp','.heic','.heif','.tif','.tiff'];
  const passes = buildAnalysisFilter(opts, opts.getDirectoryAttributes);
  const stack = [...roots];

  _report(onProgress, { phase: 'scanning' });
  while (stack.length > 0) {
    if (isCancelled && isCancelled()) return buildResult({ groups: [], totalFiles: files.length, errors, cancelled: true });
    const dir = stack.pop();
    if (isThumbsPath(dir)) continue;
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (isCancelled && isCancelled()) return buildResult({ groups: [], totalFiles: files.length, errors, cancelled: true });
        const fp = path.join(dir, entry.name);
        if (isThumbsPath(fp)) continue;
        try {
          if (entry.isDirectory()) {
            if (entry.name.toLowerCase() === 'thumbs') continue;
            if (opts.recursive !== false) stack.push(fp);
            continue;
          }
          if (entry.isSymbolicLink && entry.isSymbolicLink()) {
            const st = await fs.stat(fp);
            if (st.isDirectory()) { if (opts.recursive !== false) stack.push(fp); continue; }
          }
          const ext = path.extname(entry.name).toLowerCase();
          if (!imageExts.includes(ext)) continue;
          const st = await fs.stat(fp);
          if (await passes({ path: fp, size: st.size, mtime: st.mtime.getTime() })) {
            files.push({ path: fp, name: entry.name, size: st.size, mtime: st.mtime.getTime(), ...(st.birthtime ? { birthtime: st.birthtime.getTime() } : {}), extension: ext });
          }
        } catch { errors.push({ path: fp }); }
      }
    } catch { errors.push({ path: dir }); }
  }
  _report(onProgress, { phase: 'scanned', total: files.length });
  files.sort((a, b) => a.path.localeCompare(b.path));

  // Generate perceptual hashes (with caching)
  const hashes = [];
  let done = 0;
  for (const f of files) {
    if (isCancelled && isCancelled()) return buildResult({ groups: [], totalFiles: files.length, errors, cancelled: true });
    try {
      // Check cache first
      let hash = getCachedHash(f.path, f.size, f.mtime, 'phash');
      if (hash) { hashes.push({ ...f, phash: hash }); done++; _report(onProgress, { phase: 'hashing', current: done, total: files.length }); continue; }
      // Compute fresh
      const decoded = await wicImageProvider.getGrayPixels(f.path, 64, 64);
      const buf = decoded.pixels;
      const avg = buf.reduce((a,b) => a + b, 0) / buf.length;
      const bits = []; for (let i = 0; i < buf.length; i++) bits.push(buf[i] >= avg ? '1' : '0');
      hash = bits.join('');
      setCachedHash(f.path, f.size, f.mtime, 'phash', hash);
      hashes.push({ ...f, phash: hash });
      done++;
      _report(onProgress, { phase: 'hashing', current: done, total: files.length });
    } catch { errors.push({ path: f.path }); done++; }
  }

  // Group by perceptual similarity
  const groups = [];
  const used = new Set();
  for (let i = 0; i < hashes.length; i++) {
    if (isCancelled && isCancelled()) return buildResult({ groups, totalFiles: files.length, errors, cancelled: true });
    if (used.has(i)) continue;
    const group = [hashes[i]];
    used.add(i);
    let bestSimilarity = 100;
    for (let j = i + 1; j < hashes.length; j++) {
      if (used.has(j)) continue;
      const sim = hammingSimilarity(hashes[i].phash, hashes[j].phash);
      if (sim >= 85) {
        group.push(hashes[j]);
        used.add(j);
        if (sim < bestSimilarity) bestSimilarity = sim;
      }
    }
    if (group.length > 1) {
      const similarity = Math.max(0, Math.min(100, Math.round(bestSimilarity)));
      const classification = similarity >= 95 ? 'near' : 'possible';
      groups.push({
        id: 'similar_' + groups.length,
        type: 'similar',
        classification,
        confidence: similarity,
        similarity,
        files: group,
        mediaType: groupMediaType(group),
        totalSize: group.reduce((s,f) => s + f.size, 0),
        potentialSavings: group.slice(1).reduce((s,f) => s + f.size, 0),
        recommendedIdx: 0,
      });
    }
  }
  _report(onProgress, { phase: 'complete', groups: groups.length, totalFiles: files.length });
  return buildResult({ groups, totalFiles: files.length, errors, cancelled: false });
}

function collectDuplicateExclusions(groups) {
  const exclusions = new Map();
  for (const group of groups || []) {
    for (const file of group.removed || []) {
      if (!file || !file.path) continue;
      const reasons = exclusions.get(file.path) || [];
      if (group.reason && !reasons.includes(group.reason)) reasons.push(group.reason);
      exclusions.set(file.path, reasons);
    }
  }
  return exclusions;
}

async function analyzeAll(rootPath, onProgress, isCancelled, options) {
  const exact = await analyzeDuplicates(rootPath, onProgress, isCancelled, options);
  if (!exact.ok) return exact;
  if (exact.cancelled) return exact;

  const similar = await analyzeImageSimilarity(rootPath, onProgress, isCancelled, options);
  if (!similar.ok) {
    return {
      ok: true,
      status: exact.status === 'success' ? 'partial' : exact.status,
      cancelled: false,
      hasErrors: true,
      groups: exact.groups,
      totalFiles: exact.totalFiles,
      errors: [...(exact.errors || []), { path: rootPath, error: similar.error || 'Image similarity unavailable.' }],
    };
  }

  const exactPaths = new Set();
  for (const g of exact.groups || []) {
    for (const f of g.files || []) exactPaths.add(f.path);
  }

  const filteredSimilar = (similar.groups || []).filter((group) => {
    // Keep perceptual groups separate from exact duplicate groups.
    return (group.files || []).some((f) => !exactPaths.has(f.path));
  });

  // MB46 P4 — Duplicate Sensitivity (additive, discovery/presentation only).
  // `options.sensitivity` (0–100) is an OPTIONAL threshold applied to the
  // evidence-backed image-similarity score. Exact groups (SHA-256 confirmed) are
  // always kept. Similarity groups below the threshold are filtered out; at 100
  // only confirmed duplicates remain. When absent/disabled the existing
  // behaviour is unchanged. This NEVER changes the classification of a kept
  // group (near/possible stay near/possible) and NEVER makes approximate matches
  // cleanable (cleanup stays exact-only per MB44).
  const sensitivity = typeof options.sensitivity === 'number' && Number.isFinite(options.sensitivity)
    ? Math.max(0, Math.min(100, options.sensitivity))
    : null;
  const thresholdFiltered = applySensitivityFilter(filteredSimilar, sensitivity);

  const mergedGroups = [...exact.groups, ...thresholdFiltered];
  const errors = [...(exact.errors || []), ...(similar.errors || [])];
  const cancelled = !!(exact.cancelled || similar.cancelled);
  const metrics = {
    cacheHits: exact.cacheHits || 0,
    cacheMisses: exact.cacheMisses || 0,
    hashOperations: exact.hashOperations || 0,
  };
  return buildResult({ groups: mergedGroups, totalFiles: exact.totalFiles, errors, cancelled, metrics });
}

// Pure MB46 P4 helper (unit-testable): filter image-similarity groups by a
// sensitivity threshold. null/undefined => keep everything (existing behaviour);
// 100 => keep none (exact-only); otherwise keep groups with similarity >= value.
function applySensitivityFilter(similarGroups, sensitivity) {
  const list = Array.isArray(similarGroups) ? similarGroups : [];
  if (sensitivity === null || sensitivity === undefined) return list;
  if (sensitivity >= 100) return [];
  const s = Math.max(0, Math.min(100, sensitivity));
  return list.filter((g) => (typeof g.similarity === 'number' ? g.similarity : 0) >= s);
}

function hammingSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
  return Math.round((1 - diff / a.length) * 100);
}

function _report(cb, data) { if (typeof cb === 'function') cb(data); }

module.exports = { analyzeDuplicates, analyzeImageSimilarity, analyzeAll, collectDuplicateExclusions, hammingSimilarity, hashFileStream, buildResult, mapLimit, groupsFromHashMap, HASH_CONCURRENCY, pruneRoots, isInsidePath, buildAnalysisFilter, normalizeExt, startOfDayMs, endOfDayMs, applySensitivityFilter };
