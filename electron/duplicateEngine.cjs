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

// ─── FD2.06: Persistent Visual Signature Cache Subsystem ─────────────────────
// Thread-safe in-memory cache backed by resilient JSON persistence.
// Key format: filePath (canonicalized) | size | mtime
const visualSignatureCache = new Map();
let cacheLoaded = false;
let cacheDirty = false;

function getCacheFilePath() {
  try {
    const baseDir = process.env.ARCHIVEMASTER_USER_DATA ||
      ((app && typeof app.getPath === 'function') ? app.getPath('userData') : path.join(os.homedir(), '.archivemaster'));
    return path.join(baseDir, 'archivemaster_visual_signatures.json');
  } catch {
    return path.join(os.tmpdir(), 'archivemaster_visual_signatures.json');
  }
}

function makeCacheKey(filePath, size, mtime, tag = 'visual_v2') {
  const normPath = path.normalize(filePath || '').toLowerCase();
  const s = size != null ? Number(size) : 0;
  const m = mtime instanceof Date ? mtime.getTime() : (typeof mtime === 'number' ? mtime : 0);
  return `${tag}|${normPath}|${s}|${m}`;
}

async function loadVisualSignatureCache() {
  if (cacheLoaded) return visualSignatureCache;
  cacheLoaded = true;
  try {
    const cacheFile = getCacheFilePath();
    if (existsSync(cacheFile)) {
      const raw = await fs.readFile(cacheFile, 'utf8');
      const data = JSON.parse(raw);
      if (data && typeof data === 'object' && data.signatures && typeof data.signatures === 'object') {
        for (const [k, v] of Object.entries(data.signatures)) {
          if (v && v.phash && Array.isArray(v.rotHashes)) {
            visualSignatureCache.set(k, v);
          }
        }
      }
    }
  } catch {
    visualSignatureCache.clear();
  }
  return visualSignatureCache;
}

async function saveVisualSignatureCache() {
  if (!cacheDirty) return;
  try {
    const cacheFile = getCacheFilePath();
    const dir = path.dirname(cacheFile);
    await fs.mkdir(dir, { recursive: true });

    if (visualSignatureCache.size > 50000) {
      const keys = Array.from(visualSignatureCache.keys());
      for (let i = 0; i < keys.length - 35000; i++) {
        visualSignatureCache.delete(keys[i]);
      }
    }

    const obj = {
      version: 'visual-v2',
      updatedAt: Date.now(),
      signatures: Object.fromEntries(visualSignatureCache),
    };
    const tmpFile = `${cacheFile}.tmp.${Date.now()}`;
    await fs.writeFile(tmpFile, JSON.stringify(obj), 'utf8');
    await fs.rename(tmpFile, cacheFile);
    cacheDirty = false;
  } catch {
    // Non-fatal if cache save fails
  }
}

function getCachedVisualSignature(filePath, size, mtime, tag = 'visual_v2') {
  const key = makeCacheKey(filePath, size, mtime, tag);
  return visualSignatureCache.get(key) || null;
}

function setCachedVisualSignature(filePath, size, mtime, tag = 'visual_v2', signature) {
  if (!signature || !signature.phash) return;
  const key = makeCacheKey(filePath, size, mtime, tag);
  visualSignatureCache.set(key, signature);
  cacheDirty = true;
}

// Backward-compatible aliases
function getCachedHash(filePath, size, mtime, tag = 'visual_v2') {
  return getCachedVisualSignature(filePath, size, mtime, tag);
}

function setCachedHash(filePath, size, mtime, tag = 'visual_v2', val) {
  setCachedVisualSignature(filePath, size, mtime, tag, val);
}

function clearVisualSignatureCache(deleteFile = true) {
  visualSignatureCache.clear();
  cacheDirty = false;
  cacheLoaded = false;
  if (deleteFile) {
    try {
      const cacheFile = getCacheFilePath();
      if (existsSync(cacheFile)) {
        const fsSync = require('fs');
        fsSync.unlinkSync(cacheFile);
      }
    } catch {}
  }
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
function computeRootPairSummary(groups) {
  const pairCounts = new Map();
  for (const g of groups || []) {
    const files = g.files || [];
    if (files.length < 2) continue;
    const roots = files.map((f) => f.root || (f.path ? path.dirname(f.path) : 'Root')).filter(Boolean);
    const uniqueRoots = Array.from(new Set(roots));
    if (uniqueRoots.length === 1) {
      const key = `${uniqueRoots[0]} (Internal)`;
      const cur = pairCounts.get(key) || { pair: key, rootA: uniqueRoots[0], rootB: uniqueRoots[0], count: 0, fileCount: 0, crossRoot: false };
      cur.count += 1;
      cur.fileCount += files.length;
      pairCounts.set(key, cur);
    } else {
      for (let i = 0; i < uniqueRoots.length; i++) {
        for (let j = i + 1; j < uniqueRoots.length; j++) {
          const rA = uniqueRoots[i];
          const rB = uniqueRoots[j];
          const pairKey = [rA, rB].sort().join(' ↔ ');
          const cur = pairCounts.get(pairKey) || { pair: pairKey, rootA: rA, rootB: rB, count: 0, fileCount: 0, crossRoot: true };
          cur.count += 1;
          cur.fileCount += files.length;
          pairCounts.set(pairKey, cur);
        }
      }
    }
  }
  return Array.from(pairCounts.values());
}

function buildResult({ groups, totalFiles, errors, cancelled, metrics }) {
  const errs = Array.isArray(errors) ? errors : [];
  const m = metrics || {};
  const totalOps = (m.cacheHits || 0) + (m.cacheMisses || 0);
  const cacheHitRatePercent = totalOps > 0 ? Math.round(((m.cacheHits || 0) / totalOps) * 100) : 0;
  const rootPairSummary = m.rootPairSummary || computeRootPairSummary(groups);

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
    cacheHitRatePercent,
    hashOperations: m.hashOperations || 0,
    rootPairSummary,
    metrics: {
      ...m,
      cacheHitRatePercent,
      rootPairSummary,
    },
  };
}

// Bounded worker pool. At most `limit` workers run concurrently; cancellation is
// cooperative (checked before each task and inside hashFileStream). Every started
// worker always settles, so Promise.all never hangs. Returns { results, cancelled }.
const HASH_CONCURRENCY = 4; // deliberate, documented limit (streaming, bounded memory)
const VISUAL_CONCURRENCY = 4; // bounded visual signature concurrency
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
      confidence: 'high',
      similarity: 100,
      matchReason: 'Exact duplicate (SHA-256 bitwise identical content)',
      signals: {
        sha256Match: true,
        combinedSimilarity: 100,
        dctSimilarity: 100,
        dHashSimilarity: 100,
        aspectRatioMatch: true,
        aspectRatioScore: 100,
        bestOrientation: 0,
        bestOrientationLabel: '0° (Original)',
      },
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

// Perceptual hash and checksum cache (versioned)
const CACHE_VERSION = 'v2';
let cacheDir = null;
function getCacheDir() {
  if (cacheDir) return cacheDir;
  // Testability/portability override; defaults to the Electron userData hashcache.
  const override = process.env.ARCHIVEMASTER_HASH_CACHE_DIR;
  const base = process.env.ARCHIVEMASTER_USER_DATA ||
    ((app && typeof app.getPath === 'function') ? app.getPath('userData') : path.join(os.homedir(), '.archivemaster'));
  cacheDir = override || path.join(base, 'hashcache');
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
    const content = require('fs').readFileSync(fp, 'utf8').trim();
    if (type === 'visual_v2') {
      try {
        const parsed = JSON.parse(content);
        if (parsed && parsed.version === 'visual-v2' && typeof parsed.phash === 'string' && Array.isArray(parsed.rotHashes)) {
          return parsed;
        }
        return null;
      } catch { return null; }
    }
    return content;
  } catch { return null; }
}
function setCachedHash(filePath, size, mtimeMs, type, payload) {
  try {
    const key = cacheKeyFor(filePath, size, mtimeMs, type);
    const dir = getCacheDir();
    const fp = path.join(dir, key + '.txt');
    const tmp = fp + '.tmp';
    const content = typeof payload === 'object' && payload !== null ? JSON.stringify(payload) : String(payload);
    require('fs').writeFileSync(tmp, content, 'utf8');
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
  const stack = roots.map((r, i) => ({ dir: r, rootPath: r, rootId: i }));
  const seenPaths = new Set();
  // MB46 P6: report REAL per-file discovery during the scan (throttled by the
  // main-process 100ms window; never a fake percentage). `scanned` counts every
  // file entry observed, before and after cheap filters — honest work performed.
  let scanned = 0;
  const reportScanned = () => {
    _report(onProgress, { phase: 'scanning', scanned, current: scanned, total: 0 });
  };
  while (stack.length > 0) {
    if (isCancelled && isCancelled()) return buildResult({ groups: [], totalFiles: files.length, errors, cancelled: true });
    const current = stack.pop();
    const dir = current.dir;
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
            if (opts.recursive !== false) stack.push({ dir: fp, rootPath: current.rootPath, rootId: current.rootId });
            continue;
          }
          if (entry.isSymbolicLink && entry.isSymbolicLink()) {
            // Reparse points/symlinks: follow and classify so a symlinked
            // directory is traversed and a symlinked file is hashed correctly.
            const st = await fs.stat(fp);
            if (st.isDirectory()) {
              if (opts.recursive !== false) stack.push({ dir: fp, rootPath: current.rootPath, rootId: current.rootId });
            } else if (await passes({ path: fp, size: st.size, mtime: st.mtime.getTime() })) {
              const normPath = path.normalize(fp);
              const normKey = process.platform === 'win32' ? normPath.toLowerCase() : normPath;
              if (!seenPaths.has(normKey)) {
                seenPaths.add(normKey);
                const relPath = path.relative(current.rootPath, normPath);
                files.push({
                  path: normPath,
                  name: entry.name,
                  size: st.size,
                  mtime: st.mtime.getTime(),
                  ...(st.birthtime ? { birthtime: st.birthtime.getTime() } : {}),
                  root: current.rootPath,
                  relativePath: relPath,
                  rootId: current.rootId,
                });
              }
            }
            continue;
          }
          const st = await fs.stat(fp);
          if (await passes({ path: fp, size: st.size, mtime: st.mtime.getTime() })) {
            const normPath = path.normalize(fp);
            const normKey = process.platform === 'win32' ? normPath.toLowerCase() : normPath;
            if (!seenPaths.has(normKey)) {
              seenPaths.add(normKey);
              const relPath = path.relative(current.rootPath, normPath);
              files.push({
                path: normPath,
                name: entry.name,
                size: st.size,
                mtime: st.mtime.getTime(),
                ...(st.birthtime ? { birthtime: st.birthtime.getTime() } : {}),
                root: current.rootPath,
                relativePath: relPath,
                rootId: current.rootId,
              });
            }
          }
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

// ─── FD2.00 Visual Perceptual Hashing & Multi-Signal Engine ──────────────────

const DCT_SIZE = 32;
const DCT_LOW_FREQ = 8;
const COS_TABLE = new Float64Array(DCT_LOW_FREQ * DCT_SIZE);
for (let u = 0; u < DCT_LOW_FREQ; u++) {
  for (let x = 0; x < DCT_SIZE; x++) {
    COS_TABLE[u * DCT_SIZE + x] = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * DCT_SIZE));
  }
}

function computeDCT8x8(pixels32x32) {
  const rowTransformed = new Float64Array(DCT_SIZE * DCT_LOW_FREQ);
  for (let y = 0; y < DCT_SIZE; y++) {
    const rowOffset = y * DCT_SIZE;
    const outRowOffset = y * DCT_LOW_FREQ;
    for (let u = 0; u < DCT_LOW_FREQ; u++) {
      let sum = 0;
      const cosOffset = u * DCT_SIZE;
      for (let x = 0; x < DCT_SIZE; x++) {
        sum += pixels32x32[rowOffset + x] * COS_TABLE[cosOffset + x];
      }
      rowTransformed[outRowOffset + u] = sum;
    }
  }

  const coeff = new Float64Array(DCT_LOW_FREQ * DCT_LOW_FREQ);
  for (let u = 0; u < DCT_LOW_FREQ; u++) {
    for (let v = 0; v < DCT_LOW_FREQ; v++) {
      let sum = 0;
      const cosOffset = v * DCT_SIZE;
      for (let y = 0; y < DCT_SIZE; y++) {
        sum += rowTransformed[y * DCT_LOW_FREQ + u] * COS_TABLE[cosOffset + y];
      }
      coeff[v * DCT_LOW_FREQ + u] = sum;
    }
  }
  return coeff;
}

function computeDCTpHash64(pixels32x32) {
  const coeff = computeDCT8x8(pixels32x32);
  const ac = new Float64Array(63);
  for (let i = 1; i < 64; i++) ac[i - 1] = coeff[i];
  ac.sort();
  const median = ac[31];
  let hash = '';
  for (let i = 0; i < 64; i++) {
    hash += coeff[i] > median ? '1' : '0';
  }
  return hash;
}

function rotateBuffer90(src) {
  const dst = Buffer.alloc(1024);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      dst[y * 32 + x] = src[(31 - x) * 32 + y];
    }
  }
  return dst;
}

function rotateBuffer180(src) {
  const dst = Buffer.alloc(1024);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      dst[y * 32 + x] = src[(31 - y) * 32 + (31 - x)];
    }
  }
  return dst;
}

function rotateBuffer270(src) {
  const dst = Buffer.alloc(1024);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      dst[y * 32 + x] = src[x * 32 + (31 - y)];
    }
  }
  return dst;
}

function computeRotatedPHashes(pixels32x32) {
  const p0 = computeDCTpHash64(pixels32x32);
  const p90 = computeDCTpHash64(rotateBuffer90(pixels32x32));
  const p180 = computeDCTpHash64(rotateBuffer180(pixels32x32));
  const p270 = computeDCTpHash64(rotateBuffer270(pixels32x32));
  return [p0, p90, p180, p270];
}

function computeDHash64(pixels32x32) {
  let hash = '';
  for (let row = 0; row < 8; row++) {
    const y = Math.min(31, Math.floor(row * 4 + 2));
    const rowOffset = y * 32;
    for (let col = 0; col < 8; col++) {
      const x1 = Math.min(31, Math.floor(col * 3.5 + 1));
      const x2 = Math.min(31, Math.floor((col + 1) * 3.5 + 1));
      const p1 = pixels32x32[rowOffset + x1];
      const p2 = pixels32x32[rowOffset + x2];
      hash += p2 >= p1 ? '1' : '0';
    }
  }
  return hash;
}

function computeRotatedDHashes(pixels32x32) {
  const d0 = computeDHash64(pixels32x32);
  const d90 = computeDHash64(rotateBuffer90(pixels32x32));
  const d180 = computeDHash64(rotateBuffer180(pixels32x32));
  const d270 = computeDHash64(rotateBuffer270(pixels32x32));
  return [d0, d90, d180, d270];
}

function createVisualSignature(decoded) {
  const buf = decoded.pixels;
  let pixels32;
  if (buf.length === 1024) {
    pixels32 = buf;
  } else if (buf.length === 4096) {
    pixels32 = Buffer.alloc(1024);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const srcIdx = (y * 2) * 64 + (x * 2);
        pixels32[y * 32 + x] = Math.round((buf[srcIdx] + buf[srcIdx + 1] + buf[srcIdx + 64] + buf[srcIdx + 65]) / 4);
      }
    }
  } else {
    pixels32 = Buffer.alloc(1024);
    const w = decoded.width || 32;
    const h = decoded.height || 32;
    for (let y = 0; y < 32; y++) {
      const srcY = Math.min(h - 1, Math.floor((y * h) / 32));
      for (let x = 0; x < 32; x++) {
        const srcX = Math.min(w - 1, Math.floor((x * w) / 32));
        pixels32[y * 32 + x] = buf[srcY * w + srcX] || 0;
      }
    }
  }

  const rotHashes = computeRotatedPHashes(pixels32);
  const rotDhashes = computeRotatedDHashes(pixels32);
  const origW = decoded.origWidth || decoded.width || 32;
  const origH = decoded.origHeight || decoded.height || 32;
  const aspectRatio = origH > 0 ? Number((origW / origH).toFixed(4)) : 1.0;

  return {
    version: 'visual-v2',
    phash: rotHashes[0],
    rotHashes,
    dhash: rotDhashes[0],
    rotDhashes,
    width: origW,
    height: origH,
    aspectRatio,
    orientation: 0,
  };
}

const RELATIVE_ORIENTATIONS = [0, 270, 180, 90];

function hammingDistance64(a, b) {
  if (!a || !b || a.length !== 64 || b.length !== 64) return 64;
  let diff = 0;
  for (let i = 0; i < 64; i++) {
    if (a.charCodeAt(i) !== b.charCodeAt(i)) diff++;
  }
  return diff;
}


function analyzeSignalQuality({ phashSim, dhashSim, arSim, minPhashDist, dhashDist, bestOrientation }) {
  const pSim = typeof phashSim === 'number' ? phashSim : 0;
  const dSim = typeof dhashSim === 'number' ? dhashSim : 0;
  const ar = typeof arSim === 'number' ? arSim : 1;
  const pDist = typeof minPhashDist === 'number' ? minPhashDist : 64;
  const dDist = typeof dhashDist === 'number' ? dhashDist : 64;
  const orient = typeof bestOrientation === 'number' ? bestOrientation : 0;

  const delta = Math.abs(pSim - dSim);
  const geometryConsistency = Math.max(0, Math.min(100, Math.round(ar * 100)));

  // Signal agreement
  let signalAgreement = 'weak';
  if (delta <= 8 && geometryConsistency >= 80) {
    signalAgreement = 'strong';
  } else if (delta <= 18 && geometryConsistency >= 60) {
    signalAgreement = 'moderate';
  }

  // Signal conflict detection
  const signalConflict = (delta >= 22) ||
    (pSim >= 88 && dSim < 65) ||
    (dSim >= 88 && pSim < 65) ||
    (geometryConsistency < 40);

  // Bounded quality penalty (0..20)
  let penalty = 0;
  if (signalConflict) {
    const divergencePen = Math.max(0, delta - 15) * 0.40;
    const geomPen = geometryConsistency < 60 ? (60 - geometryConsistency) * 0.20 : 0;
    penalty = Math.min(20, Math.max(0, Math.round(divergencePen + geomPen)));
  }

  // Combined score calculation
  let rawCombined = 0.70 * pSim + 0.30 * dSim;
  if (geometryConsistency < 60) {
    rawCombined = rawCombined * (0.80 + 0.20 * (geometryConsistency / 100));
  }
  const combinedSimilarity = Math.max(0, Math.min(100, Math.round(rawCombined)));
  const qualityScore = Math.max(0, Math.min(100, Math.round(combinedSimilarity - penalty)));

  // Confidence model
  let confidence = 'low';
  if (signalAgreement === 'strong' && !signalConflict && penalty === 0 && qualityScore >= 88 && pDist <= 8 && dDist <= 8) {
    confidence = 'high';
  } else if ((signalAgreement === 'moderate' || qualityScore >= 72) && penalty <= 8 && !signalConflict) {
    confidence = 'medium';
  }

  const confidenceScore = Math.max(0, Math.min(100, Math.round(
    qualityScore * (signalAgreement === 'strong' ? 1.0 : signalAgreement === 'moderate' ? 0.90 : 0.75) - penalty
  )));

  return {
    signalAgreement,
    signalConflict,
    geometryConsistency,
    qualityPenalty: penalty,
    combinedSimilarity,
    qualityScore,
    confidence,
    confidenceScore,
  };
}

function classifyVisualMatch(metrics = {}) {
  const combined = typeof metrics.qualityScore === 'number' ? metrics.qualityScore : (typeof metrics.combinedSimilarity === 'number' ? metrics.combinedSimilarity : (typeof metrics.similarity === 'number' ? metrics.similarity : 0));
  const minPhash = typeof metrics.minPhashDist === 'number' ? metrics.minPhashDist : 64;
  const dhashDist = typeof metrics.dhashDist === 'number' ? metrics.dhashDist : 64;
  const bestOrientation = typeof metrics.bestOrientation === 'number' ? metrics.bestOrientation : 0;
  const arMatch = typeof metrics.aspectRatioMatch === 'boolean' ? metrics.aspectRatioMatch : true;
  const signalConflict = !!metrics.signalConflict;
  const signalAgreement = metrics.signalAgreement || (minPhash <= 1 && dhashDist <= 2 ? 'strong' : 'moderate');
  const qualityPenalty = typeof metrics.qualityPenalty === 'number' ? metrics.qualityPenalty : 0;

  let classification = 'possible';
  let confidence = typeof metrics.confidence === 'string' ? metrics.confidence : 'low';

  // 1. exact_visual: essentially the same photograph/image across formats, resizes, recompressions
  if (bestOrientation === 0 && combined >= 98 && minPhash <= 1 && dhashDist <= 2 && signalAgreement === 'strong' && !signalConflict) {
    classification = 'exact_visual';
    confidence = 'high';
  }
  // 2. near: rotated image with high similarity (>= 80%) OR near-identical straight image (>= 80%) without severe conflict
  else if (bestOrientation !== 0 && combined >= 80 && !signalConflict) {
    classification = 'near';
    if (!metrics.confidence) confidence = combined >= 92 ? 'high' : 'medium';
  } else if (combined >= 80 && qualityPenalty <= 8 && !signalConflict) {
    classification = 'near';
    if (!metrics.confidence) confidence = combined >= 92 ? 'high' : 'medium';
  }
  // 3. possible: visual relationship justifying human review
  else {
    classification = 'possible';
    if (!metrics.confidence) confidence = (combined >= 65 && !signalConflict) ? 'medium' : 'low';
  }

  return { classification, confidence };
}

function buildMatchExplanation(classification, signals = {}, extra = {}) {
  const orientation = typeof signals.bestOrientation === 'number' ? signals.bestOrientation : (typeof extra.bestOrientation === 'number' ? extra.bestOrientation : 0);
  const combined = signals.qualityScore ?? signals.combinedSimilarity ?? extra.combinedSimilarity ?? extra.similarity ?? 0;
  const arMatch = signals.aspectRatioMatch ?? extra.aspectRatioMatch ?? true;
  const hasConflict = signals.signalConflict || extra.signalConflict;

  if (classification === 'exact') {
    return 'Exact duplicate (SHA-256 bitwise identical content)';
  }
  if (classification === 'exact_visual') {
    return 'Exact visual duplicate (same image across formats or resolutions; strong signal agreement)';
  }
  if (classification === 'near') {
    if (hasConflict) {
      return `Likely related photograph (divergent structural/gradient signals; ${combined}% similarity)`;
    }
    if (orientation !== 0) {
      return `Likely same photograph (${orientation}° rotation detected, ${combined}% similarity)`;
    }
    return `Near-identical photograph (${combined}% similarity)`;
  }
  if (classification === 'possible') {
    if (hasConflict) {
      return `Visually related images (divergent structural/gradient signals; human review recommended)`;
    }
    if (orientation !== 0) {
      return `Visually related images (${orientation}° rotation detected, ${combined}% similarity)`;
    }
    return `Visually related images (${combined}% similarity; human review recommended)`;
  }
  return `Visual match (${combined}%)`;
}

function compareVisualSignatures(sigA, sigB) {
  if (!sigA || !sigB || !sigA.phash || !sigB.phash) {
    return {
      similarity: 0,
      combinedSimilarity: 0,
      qualityScore: 0,
      qualityPenalty: 0,
      signalAgreement: 'weak',
      signalConflict: true,
      geometryConsistency: 0,
      confidenceScore: 0,
      phashSimilarity: 0,
      dhashSimilarity: 0,
      aspectRatioMatch: false,
      aspectRatioScore: 0,
      bestOrientation: 0,
      classification: 'possible',
      confidence: 'low',
      matchReason: 'Missing visual signature',
      minPhashDist: 64,
      dhashDist: 64,
      signals: {
        dctSimilarity: 0,
        dHashSimilarity: 0,
        combinedSimilarity: 0,
        qualityScore: 0,
        qualityPenalty: 0,
        signalAgreement: 'weak',
        signalConflict: true,
        geometryConsistency: 0,
        confidenceScore: 0,
        bestOrientation: 0,
        bestOrientationLabel: '0° (Original)',
        aspectRatioMatch: false,
        aspectRatioScore: 0,
        minPhashDist: 64,
        dhashDist: 64,
      },
    };
  }

  const rotHashesB = Array.isArray(sigB.rotHashes) ? sigB.rotHashes : [sigB.phash, sigB.phash, sigB.phash, sigB.phash];
  let minPhashDist = 64;
  let bestRotIdx = 0;

  for (let r = 0; r < rotHashesB.length; r++) {
    const d = hammingDistance64(sigA.phash, rotHashesB[r]);
    if (d < minPhashDist) {
      minPhashDist = d;
      bestRotIdx = r;
    }
  }

  const rotDhashesB = Array.isArray(sigB.rotDhashes) ? sigB.rotDhashes : [sigB.dhash, sigB.dhash, sigB.dhash, sigB.dhash];
  const dhashDist = hammingDistance64(sigA.dhash, rotDhashesB[bestRotIdx] || sigB.dhash);
  const bestOrientation = RELATIVE_ORIENTATIONS[bestRotIdx] || 0;

  const phashSim = Math.max(0, (1 - minPhashDist / 64) * 100);
  const dhashSim = Math.max(0, (1 - dhashDist / 64) * 100);

  const arA = sigA.aspectRatio || 1;
  let arB = sigB.aspectRatio || 1;
  if (bestOrientation === 90 || bestOrientation === 270) {
    arB = 1 / arB;
  }
  const arSim = Math.min(arA, arB) / Math.max(arA, arB);

  const quality = analyzeSignalQuality({
    phashSim,
    dhashSim,
    arSim,
    minPhashDist,
    dhashDist,
    bestOrientation,
  });

  const { classification, confidence } = classifyVisualMatch({
    combinedSimilarity: quality.combinedSimilarity,
    qualityScore: quality.qualityScore,
    minPhashDist,
    dhashDist,
    bestOrientation,
    aspectRatioMatch: arSim >= 0.85,
    signalAgreement: quality.signalAgreement,
    signalConflict: quality.signalConflict,
    qualityPenalty: quality.qualityPenalty,
    confidence: quality.confidence,
  });

  const signals = {
    dctSimilarity: Math.round(phashSim),
    dHashSimilarity: Math.round(dhashSim),
    combinedSimilarity: quality.combinedSimilarity,
    qualityScore: quality.qualityScore,
    qualityPenalty: quality.qualityPenalty,
    signalAgreement: quality.signalAgreement,
    signalConflict: quality.signalConflict,
    geometryConsistency: quality.geometryConsistency,
    confidenceScore: quality.confidenceScore,
    confidence,
    aspectRatioMatch: arSim >= 0.85,
    aspectRatioScore: Math.round(arSim * 100),
    bestOrientation,
    bestOrientationLabel: bestOrientation === 0 ? '0° (Original)' : `${bestOrientation}° Rotation`,
    minPhashDist,
    dhashDist,
  };

  const matchReason = buildMatchExplanation(classification, signals);

  return {
    similarity: quality.qualityScore,
    combinedSimilarity: quality.combinedSimilarity,
    qualityScore: quality.qualityScore,
    qualityPenalty: quality.qualityPenalty,
    signalAgreement: quality.signalAgreement,
    signalConflict: quality.signalConflict,
    geometryConsistency: quality.geometryConsistency,
    confidenceScore: quality.confidenceScore,
    phashSimilarity: Math.round(phashSim),
    dhashSimilarity: Math.round(dhashSim),
    aspectRatioMatch: arSim >= 0.85,
    aspectRatioScore: Math.round(arSim * 100),
    bestOrientation,
    classification,
    confidence,
    matchReason,
    minPhashDist,
    dhashDist,
    signals,
  };
}

function normalizeSensitivity(sensitivity) {
  if (sensitivity === null || sensitivity === undefined) return 85;
  let num = typeof sensitivity === 'number' ? sensitivity : Number(sensitivity);
  if (!Number.isFinite(num)) return 85;
  return Math.max(10, Math.min(100, Math.round(num)));
}

function sensitivityToThreshold(sensitivity) {
  const s = normalizeSensitivity(sensitivity);
  if (s >= 100) return 98;
  if (s <= 10) return 20;
  if (s >= 50) {
    return Math.round(50 + (s - 50) * (48 / 50));
  } else {
    return Math.round(20 + (s - 10) * (30 / 40));
  }
}

function groupVisualDuplicates(signatures, sensitivity = 85, isCancelled) {
  const groups = [];
  const used = new Set();
  const n = (signatures || []).length;
  if (n < 2) return groups;

  const s = normalizeSensitivity(sensitivity);
  const minSimilarity = sensitivityToThreshold(s);

  // Build 4-chunk inverted index for candidate retrieval across all base signatures
  const chunkIndex = [new Map(), new Map(), new Map(), new Map()];
  for (let i = 0; i < n; i++) {
    const phash = signatures[i].phash;
    for (let c = 0; c < 4; c++) {
      const chunk = phash.slice(c * 16, (c + 1) * 16);
      if (!chunkIndex[c].has(chunk)) chunkIndex[c].set(chunk, []);
      chunkIndex[c].get(chunk).push(i);
    }
  }

  for (let i = 0; i < n; i++) {
    if (isCancelled && isCancelled()) return groups;
    if (used.has(i)) continue;

    const group = [signatures[i]];
    used.add(i);
    let bestGroupSimilarity = 100;
    let primaryMatchReason = '';
    let primarySignals = null;

    const candidateSet = new Set();
    if (n <= 500 || s <= 75) {
      for (let j = i + 1; j < n; j++) {
        if (!used.has(j)) candidateSet.add(j);
      }
    } else {
      const sigA = signatures[i];
      const rotList = Array.isArray(sigA.rotHashes) ? sigA.rotHashes : [sigA.phash];
      for (let r = 0; r < rotList.length; r++) {
        const phash = rotList[r];
        for (let c = 0; c < 4; c++) {
          const chunk = phash.slice(c * 16, (c + 1) * 16);
          const matches = chunkIndex[c].get(chunk);
          if (matches) {
            for (const m of matches) {
              if (m > i && !used.has(m)) candidateSet.add(m);
            }
          }
        }
      }
    }

    // Sort candidate indices numerically to maintain deterministic comparison order
    const sortedCandidates = Array.from(candidateSet).sort((a, b) => a - b);

    for (const j of sortedCandidates) {
      if (used.has(j)) continue;
      const cmp = compareVisualSignatures(signatures[i], signatures[j]);
      if (cmp.similarity >= minSimilarity) {
        group.push({ ...signatures[j], ...cmp });
        used.add(j);
        if (cmp.similarity < bestGroupSimilarity) {
          bestGroupSimilarity = cmp.similarity;
          primaryMatchReason = cmp.matchReason;
          primarySignals = cmp.signals;
        }
        if (!primaryMatchReason) {
          primaryMatchReason = cmp.matchReason;
          primarySignals = cmp.signals;
        }
      }
    }

    if (group.length > 1) {
      // Sort group files canonically by path (fallback to phash/empty)
      group.sort((a, b) => (a.path || a.phash || '').localeCompare(b.path || b.phash || ''));

      const similarity = Math.max(0, Math.min(100, Math.round(bestGroupSimilarity)));
      const minPhashInGroup = Math.min(...group.slice(1).map(f => typeof f.minPhashDist === 'number' ? f.minPhashDist : 64));
      const minDhashInGroup = Math.min(...group.slice(1).map(f => typeof f.dhashDist === 'number' ? f.dhashDist : 64));
      const groupOrientation = group[1]?.bestOrientation ?? 0;
      const groupArMatch = group[1]?.aspectRatioMatch ?? true;

      const { classification, confidence } = classifyVisualMatch({
        combinedSimilarity: similarity,
        qualityScore: primarySignals?.qualityScore ?? similarity,
        minPhashDist: minPhashInGroup,
        dhashDist: minDhashInGroup,
        bestOrientation: groupOrientation,
        aspectRatioMatch: groupArMatch,
        signalAgreement: primarySignals?.signalAgreement,
        signalConflict: primarySignals?.signalConflict,
        qualityPenalty: primarySignals?.qualityPenalty,
        confidence: primarySignals?.confidence,
      });

      const signals = {
        ...(primarySignals || {}),
        combinedSimilarity: similarity,
        qualityScore: primarySignals?.qualityScore ?? similarity,
        sensitivity: s,
        threshold: minSimilarity,
        minPhashDist: minPhashInGroup,
        dhashDist: minDhashInGroup,
      };

      const matchReason = primaryMatchReason || buildMatchExplanation(classification, signals);

      groups.push({
        id: 'similar_' + groups.length,
        type: 'similar',
        classification,
        confidence,
        similarity,
        sensitivity: s,
        threshold: minSimilarity,
        matchReason,
        signals,
        files: group,
        mediaType: groupMediaType(group),
        totalSize: group.reduce((s, f) => s + (f.size || 0), 0),
        potentialSavings: group.slice(1).reduce((s, f) => s + (f.size || 0), 0),
        recommendedIdx: 0,
      });
    }
  }

  // Sort groups deterministically by canonical path of the first file in each group
  groups.sort((a, b) => (a.files[0]?.path || a.files[0]?.phash || '').localeCompare(b.files[0]?.path || b.files[0]?.phash || ''));
  for (let idx = 0; idx < groups.length; idx++) {
    groups[idx].id = 'similar_' + idx;
  }

  return groups;
}

// Image similarity via perceptual hashes — also excludes thumbs/
async function analyzeImageSimilarity(rootPath, onProgress, isCancelled, options) {
  const t0 = performance.now();
  const roots = pruneRoots(Array.isArray(rootPath) ? rootPath : [rootPath]);
  if (roots.length === 0) return buildResult({ groups: [], totalFiles: 0, errors: [], cancelled: false });
  const opts = options || {};
  const files = [];
  const errors = [];
  const imageExts = ['.jpg','.jpeg','.png','.gif','.webp','.bmp','.heic','.heif','.tif','.tiff'];
  const passes = buildAnalysisFilter(opts, opts.getDirectoryAttributes);
  const stack = roots.map((r, i) => ({ dir: r, rootPath: r, rootId: i }));
  const seenPaths = new Set();

  _report(onProgress, { phase: 'scanning' });
  while (stack.length > 0) {
    if (isCancelled && isCancelled()) return buildResult({ groups: [], totalFiles: files.length, errors, cancelled: true });
    const current = stack.pop();
    const dir = current.dir;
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
            if (opts.recursive !== false) stack.push({ dir: fp, rootPath: current.rootPath, rootId: current.rootId });
            continue;
          }
          if (entry.isSymbolicLink && entry.isSymbolicLink()) {
            const st = await fs.stat(fp);
            if (st.isDirectory()) {
              if (opts.recursive !== false) stack.push({ dir: fp, rootPath: current.rootPath, rootId: current.rootId });
              continue;
            }
          }
          const ext = path.extname(entry.name).toLowerCase();
          if (!imageExts.includes(ext)) continue;
          const st = await fs.stat(fp);
          if (await passes({ path: fp, size: st.size, mtime: st.mtime.getTime() })) {
            const normPath = path.normalize(fp);
            const normKey = process.platform === 'win32' ? normPath.toLowerCase() : normPath;
            if (!seenPaths.has(normKey)) {
              seenPaths.add(normKey);
              const relPath = path.relative(current.rootPath, normPath);
              files.push({
                path: normPath,
                name: entry.name,
                size: st.size,
                mtime: st.mtime.getTime(),
                ...(st.birthtime ? { birthtime: st.birthtime.getTime() } : {}),
                extension: ext,
                root: current.rootPath,
                relativePath: relPath,
                rootId: current.rootId,
              });
            }
          }
        } catch { errors.push({ path: fp, error: 'Cannot stat' }); }
      }
    } catch { errors.push({ path: dir, error: 'Cannot read directory' }); }
  }
  const discoveryMs = performance.now() - t0;
  _report(onProgress, { phase: 'scanned', total: files.length });
  files.sort((a, b) => a.path.localeCompare(b.path));

  const sensitivity = normalizeSensitivity(opts.sensitivity);
  const concurrency = Math.max(1, Math.min(opts.concurrency || VISUAL_CONCURRENCY, 8));

  // Ensure persistent visual signature cache is loaded
  await loadVisualSignatureCache();

  // Generate perceptual visual signatures (with versioned caching & bounded concurrency)
  const tSig0 = performance.now();
  let done = 0;
  let cacheHits = 0;
  let cacheMisses = 0;
  let lastReportTime = 0;

  const { results: rawSignatures, cancelled: sigCancelled } = await mapLimit(
    files,
    concurrency,
    async (f) => {
      try {
        let sig = getCachedVisualSignature(f.path, f.size, f.mtime, 'visual_v2');
        if (sig && typeof sig === 'object' && sig.phash && Array.isArray(sig.rotHashes)) {
          cacheHits++;
          done++;
          const now = Date.now();
          if (now - lastReportTime > 100 || done === files.length) {
            lastReportTime = now;
            _report(onProgress, { phase: 'hashing', current: done, total: files.length });
          }
          return { ...f, ...sig };
        }
        cacheMisses++;
        const decoded = await wicImageProvider.getGrayPixels(f.path, 32, 32);
        sig = createVisualSignature(decoded);
        setCachedVisualSignature(f.path, f.size, f.mtime, 'visual_v2', sig);
        done++;
        const now = Date.now();
        if (now - lastReportTime > 100 || done === files.length) {
          lastReportTime = now;
          _report(onProgress, { phase: 'hashing', current: done, total: files.length });
        }
        return { ...f, ...sig };
      } catch (err) {
        errors.push({ path: f.path, error: err?.message || 'Cannot extract visual signature' });
        done++;
        return null;
      }
    },
    isCancelled
  );

  if (sigCancelled || (isCancelled && isCancelled())) {
    await saveVisualSignatureCache();
    return buildResult({ groups: [], totalFiles: files.length, errors, cancelled: true });
  }

  // Persist any newly computed signatures to disk asynchronously/safely
  await saveVisualSignatureCache();

  const signatures = (rawSignatures || []).filter(Boolean);
  const signatureMs = performance.now() - tSig0;

  const tGroup0 = performance.now();
  const groups = groupVisualDuplicates(signatures, sensitivity, isCancelled);
  const groupMs = performance.now() - tGroup0;

  const totalMs = performance.now() - t0;
  const metrics = {
    cacheHits,
    cacheMisses,
    hashOperations: cacheMisses,
    discoveryMs: Math.round(discoveryMs),
    signatureMs: Math.round(signatureMs),
    comparisonMs: Math.round(groupMs),
    totalMs: Math.round(totalMs),
  };

  _report(onProgress, { phase: 'complete', groups: groups.length, totalFiles: files.length });
  return buildResult({ groups, totalFiles: files.length, errors, cancelled: false, metrics });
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
    const roots = Array.isArray(rootPath) ? rootPath : [rootPath];
    const rootErrors = roots.map(p => ({ path: p, error: similar.error || 'Image similarity unavailable.' }));
    return {
      ok: true,
      status: exact.status === 'success' ? 'partial' : exact.status,
      cancelled: false,
      hasErrors: true,
      groups: exact.groups,
      totalFiles: exact.totalFiles,
      errors: [...(exact.errors || []), ...rootErrors],
    };
  }

  const exactPaths = new Set();
  for (const g of exact.groups || []) {
    for (const f of g.files || []) exactPaths.add(f.path);
  }

  const filteredSimilar = (similar.groups || []).filter((group) => {
    return (group.files || []).some((f) => !exactPaths.has(f.path));
  });

  const sensitivity = typeof options?.sensitivity === 'number' && Number.isFinite(options.sensitivity)
    ? normalizeSensitivity(options.sensitivity)
    : null;
  const thresholdFiltered = applySensitivityFilter(filteredSimilar, sensitivity);

  const mergedGroups = [...exact.groups, ...thresholdFiltered];
  const errors = [...(exact.errors || []), ...(similar.errors || [])];
  const cancelled = !!(exact.cancelled || similar.cancelled);
  const metrics = {
    cacheHits: (exact.cacheHits || 0) + (similar.cacheHits || 0),
    cacheMisses: (exact.cacheMisses || 0) + (similar.cacheMisses || 0),
    hashOperations: (exact.hashOperations || 0) + (similar.hashOperations || 0),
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
  const s = normalizeSensitivity(sensitivity);
  const threshold = sensitivityToThreshold(s);
  return list.filter((g) => (typeof g.similarity === 'number' ? g.similarity : 0) >= threshold);
}

function hammingSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
  return Math.round((1 - diff / a.length) * 100);
}

function _report(cb, data) { if (typeof cb === 'function') cb(data); }

module.exports = {
  analyzeDuplicates,
  analyzeImageSimilarity,
  analyzeAll,
  collectDuplicateExclusions,
  hammingSimilarity,
  hashFileStream,
  buildResult,
  mapLimit,
  groupsFromHashMap,
  HASH_CONCURRENCY,
  VISUAL_CONCURRENCY,
  pruneRoots,
  isInsidePath,
  buildAnalysisFilter,
  normalizeExt,
  startOfDayMs,
  endOfDayMs,
  applySensitivityFilter,
  normalizeSensitivity,
  sensitivityToThreshold,
  computeDCT8x8,
  computeDCTpHash64,
  computeDHash64,
  rotateBuffer90,
  rotateBuffer180,
  rotateBuffer270,
  computeRotatedPHashes,
  computeRotatedDHashes,
  analyzeSignalQuality,
  classifyVisualMatch,
  buildMatchExplanation,
  createVisualSignature,
  compareVisualSignatures,
  groupVisualDuplicates,
  hammingDistance64,
  computeRootPairSummary,
  loadVisualSignatureCache,
  saveVisualSignatureCache,
  clearVisualSignatureCache,
  getCachedVisualSignature,
  setCachedVisualSignature,
  getCachedHash,
  setCachedHash,
};
