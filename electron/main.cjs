const { app, BrowserWindow, ipcMain, dialog, shell, Menu, protocol, net, clipboard } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const { pathToFileURL } = require('url');
const fs = require('fs/promises');
const { createReadStream, createWriteStream, existsSync, readdirSync, statfsSync } = require('fs');
const { constants: FS_CONSTANTS } = require('fs');
const http = require('http');
const crypto = require('crypto');
const exifr = require('exifr');
const PDFDocument = require('pdfkit');
const extensions = require('./extensions.cjs');
const planEngine = require('./plan.cjs');
const dateResolution = require('./dateResolution.cjs');
const { classifyDate, toIsoDate, extractEmbeddedExifBlob } = dateResolution;
const fileProviders = require('./fileProviders.cjs');
const reconcile = require('./reconcile.cjs');
const { restoreFileTimestamps } = require('./fileMetadata.cjs');
const { safeResolve, isProtectedCatalogPath } = require('./catalogSecurity.cjs');
const { createWindowsNativeThumbnail } = require('./nativeThumbnail.cjs');
const wicImageProvider = require('./wicImageProvider.cjs');
const { buildScanCompletionPayload } = require('./scanPayload.cjs');
const { serializeBuildState, persistBuildState } = require('./buildState.cjs');
const { decideCopyOutcome } = require('./verifyCopy.cjs');
const { finalizeBuild } = require('./buildFinalization.cjs');
const { computeSourceFingerprint, computePlanFingerprint, evaluateResume, diffSourceFiles } = require('./buildIdentity.cjs');
const destinationCapacity = require('./destinationCapacity.cjs');
const destinationManager = require('./destinationManager.cjs');
const sourceDiscovery = require('./sourceDiscovery.cjs');
const scanResult = require('./scanResult.cjs');
const capacityAnalysis = require('./capacityAnalysis.cjs');
const preBuildValidation = require('./preBuildValidation.cjs');
const buildExecution = require('./buildExecution.cjs');
const destinationChange = require('./destinationChange.cjs');
const buildPersistence = require('./buildPersistence.cjs');
const postBuildVerification = require('./postBuildVerification.cjs');
const reconciliation = require('./reconciliation.cjs');
const finalClosure = require('./finalClosure.cjs');
const finalAudit = require('./finalAudit.cjs');

// MB50.03 — inspect all configured destinations with live capacity through the
// Destination Manager authority (physical identity + capacity + Custom Size +
// Safety Margin → usable). Observational; never a write authorization. Errors are
// classified (DESTINATION_UNAVAILABLE / CAPACITY_READ_ERROR) without masking.
async function inspectScanDestinations(destinationsConfig, safetyMarginPercent) {
  const config = Array.isArray(destinationsConfig) ? destinationsConfig : [];
  const out = [];
  for (const d of config) {
    const order = typeof d.order === 'number' ? d.order : out.length;
    try {
      // MB50.02-C — single source of truth: the Safety Margin is supplied by the
      // SYSTEM (Archive Configuration), never a per-destination configuration.
      const insp = await destinationManager.inspectDestinationRegistration({
        path: d.path,
        safetyMarginPercent,
      });
      if (!insp.ok || !insp.registration) {
        out.push({ destinationId: d.id, rootPath: d.path, order, status: 'unavailable', errorCode: 'DESTINATION_UNAVAILABLE', error: insp.error || 'Destination unavailable.', usableCapacity: 0 });
        continue;
      }
      const r = insp.registration;
      out.push({
        destinationId: d.id,
        mediaId: r.mediaId,
        rootPath: r.path,
        status: 'validated',
        capacity: r.totalBytes,
        freeSpace: r.freeBytes,
        safetyMargin: r.safetyMarginPercent,
        usableCapacity: r.usableBytes,
        order,
      });
    } catch {
      out.push({ destinationId: d.id, rootPath: d.path, order, status: 'unavailable', errorCode: 'CAPACITY_READ_ERROR', error: 'Capacity inspection failed.', usableCapacity: 0 });
    }
  }
  return out;
}

// MB50.03 §24 — optional additive scan record in the canonical .archive, written
// ONLY when the project home archive already exists (a later scan of a built
// project). A fresh project's archive is created by the build with the normal
// contract; the canonical format (schema v1) is never altered.
async function recordScanToArchive(scanAggregate, options) {
  if (!scanAggregate || !options || typeof options.indexRootPath !== 'string' || !options.indexRootPath) return;
  const projectName = typeof options.projectName === 'string' && options.projectName ? options.projectName : path.basename(options.indexRootPath);
  const archivePath = path.join(options.indexRootPath, archiveIndex.archiveFileName(projectName));
  let index = null;
  try {
    index = await archiveIndex.loadIndex(archivePath);
  } catch {
    return; // no prior build in this project home → the build creates the archive
  }
  archiveIndex.upsertScan(index, {
    sources: scanAggregate.sources,
    statistics: scanAggregate.statistics,
    dates: scanAggregate.dates,
    capacityPreview: scanAggregate.capacityPreview,
    reconciliation: scanAggregate.reconciliation,
  });
  await archiveIndex.writeIndexCopies({ index, rootPath: options.indexRootPath, disc1Path: null, projectName });
}
const mediaIdentity = require('./mediaIdentity.cjs');
const archiveIndex = require('./archiveIndex.cjs');
const { toIsoTimestamp } = require('./timestamp.cjs');
const fileSystem = require('./fileSystem.cjs');
const projectDiscovery = require('./projectDiscovery.cjs');
const fileOperations = require('./fileOperations.cjs');
const thumbnailProvider = require('./thumbnailProvider.cjs');
const { createThumbnailCache } = require('./thumbnailCache.cjs');
const metadataProvider = require('./metadataProvider.cjs');
const duplicateEngine = require('./duplicateEngine.cjs');
const ignoreList = require('./ignoreList.cjs');
const fileActions = require('./fileActions.cjs');
const { createRegistry } = require('./analysisJobs.cjs');
const { createProjectRegistry } = require('./projectRegistry.cjs');
const { createScanHistory } = require('./scanHistory.cjs');
const { createJobState } = require('./jobState.cjs');
const { createCleanupHistory } = require('./cleanupHistory.cjs');
const { createRecoveryFacade } = require('./recoveryFacade.cjs');
const ollamaDetection = require('./ollamaDetection.cjs');
const ollamaModels = require('./ollamaModels.cjs');
const ollamaInference = require('./ollamaInference.cjs');
const catalogViewer = require('./catalogViewer.cjs');
const { getBuildReportFilename } = require('./buildReportName.cjs');
const archiveVerifier = require('./archiveVerifier.cjs');
const buildHistory = require('./buildHistory.cjs');
const catalogThumbnailCache = createThumbnailCache();

// Global error handlers registered early
process.on('uncaughtException', (err) => {
  try { console.error('[FATAL] Uncaught Exception:', err); } catch {}
});
process.on('unhandledRejection', (reason) => {
  try { console.error('[FATAL] Unhandled Rejection:', reason); } catch {}
});

// ─── Sistema de Log ───────────────────────────────────────────────────────────

const LOG_LEVELS = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };

let _logStream = null;
let _logPath = null;

async function initLogger() {
  try {
    const userDataPath = app.getPath('userData');
    await fs.mkdir(userDataPath, { recursive: true });
    _logPath = path.join(userDataPath, 'archivemaster.log');
    _logStream = createWriteStream(_logPath, { flags: 'a' });
    _logStream.on('error', (err) => { console.error('Log stream error:', err); });
    logInfo('Logger initialized');
  } catch (err) {
    console.error('Failed to init logger:', err);
  }
}

function formatLogTimestamp() {
  return new Date().toISOString();
}

function writeLogToFile(level, message, extra) {
  const ts = formatLogTimestamp();
  const pid = process.pid;
  let line = `${ts} [${level}] [pid:${pid}] ${message}`;
  if (extra) {
    if (typeof extra === 'string') line += ` | ${extra}`;
    else if (extra instanceof Error) line += ` | ${extra.message}\n${extra.stack || ''}`;
    else line += ` | ${JSON.stringify(extra)}`;
  }
  line += '\n';

  // Always write to stdout
  if (level === 'ERROR') console.error(line.trim());
  else console.log(line.trim());

  // Write to file
  if (_logStream) {
    try { _logStream.write(line); } catch { /* ignore */ }
  }
}

function logDebug(msg, extra) { writeLogToFile('DEBUG', msg, extra); }
function logInfo(msg, extra) { writeLogToFile('INFO', msg, extra); }
function logWarn(msg, extra) { writeLogToFile('WARN', msg, extra); }
function logError(msg, extra) { writeLogToFile('ERROR', msg, extra); }

const isDev = !app.isPackaged;
const devServerUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
console.log('ARCHIVEMASTER devServerUrl', devServerUrl, 'isDev', isDev, 'isPackaged', app.isPackaged, 'VITE_DEV_SERVER_URL env', process.env.VITE_DEV_SERVER_URL);

// Custom privileged scheme used to stream local media (video/audio) to the
// sandboxed renderer for native <video> playback. Avoids file:// (blocked by
// sandbox/CSP) and avoids buffering whole files into renderer memory.
protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { stream: true, supportFetchAPI: true, secure: true } },
]);

const activeScans = new Map();
const scanDatabases = new Map();
const activeBuilds = new Map();
const planDatabases = new Map();
const catalogServers = new Map();
const activeInferences = new Map();
let activeDuplicateAnalysis = null;
const MAX_MEMORY_FILES = 1000;

async function computeImageHash(filePath, method) {
  try {
    const size = method === 'pHash' ? 32 : 8;
    const buffer = (await wicImageProvider.getGrayPixels(filePath, size, size)).pixels;

    if (method === 'aHash') {
      const pixels = Array.from(buffer);
      const avg = pixels.reduce((a, b) => a + b, 0) / pixels.length;
      return pixels.map((p) => (p >= avg ? '1' : '0')).join('');
    }

    if (method === 'dHash') {
      const pixels = [];
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 7; x++) {
          const left = buffer[y * 8 + x];
          const right = buffer[y * 8 + x + 1];
          pixels.push(left > right ? '1' : '0');
        }
      }
      return pixels.join('');
    }

    if (method === 'pHash') {
      const size = 32;
      const pixels = Array.from(buffer);
      const lowFreq = [];
      for (let v = 0; v < 8; v++) {
        for (let u = 0; u < 8; u++) {
          if (u === 0 && v === 0) continue;
          let sum = 0;
          for (let y = 0; y < size; y++) {
            const cosY = Math.cos(((2 * y + 1) * v * Math.PI) / (2 * size));
            for (let x = 0; x < size; x++) {
              const px = pixels[y * size + x] - 128;
              sum += px * Math.cos(((2 * x + 1) * u * Math.PI) / (2 * size)) * cosY;
            }
          }
          lowFreq.push(sum);
        }
      }
      const avg = lowFreq.reduce((a, b) => a + b, 0) / lowFreq.length;
      return lowFreq.map((value) => (value >= avg ? '1' : '0')).join('');
    }
  } catch (err) {
    logError(`Image hash failed for ${filePath}`, err);
    return null;
  }
  return null;
}

function hammingDistance(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) d++;
  }
  return d;
}

function toFileType(ext) {
  return extensions.getFileType(ext);
}

function isImagePath(filePath) {
  return extensions.isImageExtension(path.extname(filePath));
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unitIdx]}`;
}

function computeSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('error', (err) => { logError(`SHA-256 failed for ${filePath}`, err); reject(err); });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => { logDebug(`SHA-256 computed for ${filePath}`); resolve(hash.digest('hex')); });
  });
}

// Reads only the leading bytes of a file (never the whole file) for
// lightweight format detection. Returns an empty buffer on any failure.
async function readFileHeader(filePath, bytes = 16) {
  let handle;
  try {
    handle = await fs.open(filePath, 'r');
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } catch {
    return Buffer.alloc(0);
  } finally {
    if (handle) { try { await handle.close(); } catch { /* ignore */ } }
  }
}

function copyFileWithStreams(source, destination) {
  return new Promise((resolve, reject) => {
    const reader = createReadStream(source);
    const writer = createWriteStream(destination);
    reader.on('error', (err) => { logError(`Copy read failed for ${source}`, err); reject(err); });
    writer.on('error', (err) => { logError(`Copy write failed for ${destination}`, err); reject(err); });
    writer.on('finish', () => { logDebug(`Copied: ${source} -> ${destination}`); resolve(); });
    reader.pipe(writer);
  });
}

async function copyFileAtomically(source, destination) {
  const tmp = `${destination}.part`;
  try {
    await copyFileWithStreams(source, tmp);
    await fs.rename(tmp, destination);
  } catch (err) {
    try { await fs.unlink(tmp); } catch { /* ignore */ }
    throw err;
  }
}

async function runPool(tasks, concurrency) {
  const limit = Math.max(1, concurrency || 4);
  let index = 0;
  const workers = [];
  for (let w = 0; w < limit; w++) {
    workers.push((async () => {
      while (index < tasks.length) {
        const task = tasks[index];
        index += 1;
        await task();
      }
    })());
  }
  await Promise.all(workers);
}

function sanitizeBuildPath(part) {
  return part.replace(/[\\/:*?"<>|]/g, '_');
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

async function extractExifCatalog(filePath) {
  let exif = null;
  try {
    exif = await exifr.parse(filePath, {
      pick: ['Make', 'Model', 'LensModel', 'FNumber', 'ExposureTime', 'ISO', 'FocalLength', 'GPSLatitude', 'GPSLongitude'],
    });
  } catch (err) {
    // exifr rejects some HEIC/HEIF container variants (heix/MiHB/MiHA) although
    // they embed a valid EXIF/TIFF item — recover the embedded blob directly.
    try {
      const blob = await extractEmbeddedExifBlob(filePath);
      if (blob) {
        exif = await exifr.parse(blob, {
          pick: ['Make', 'Model', 'LensModel', 'FNumber', 'ExposureTime', 'ISO', 'FocalLength', 'GPSLatitude', 'GPSLongitude'],
        });
      }
    } catch (blobErr) {
      logDebug(`EXIF catalog extraction failed for ${filePath}`, blobErr);
    }
  }
  if (!exif) return null;
  const parts = [];
  if (exif.Make || exif.Model) parts.push(`${exif.Make || ''} ${exif.Model || ''}`.trim());
  if (exif.LensModel) parts.push(`Lens: ${exif.LensModel}`);
  if (exif.FNumber) parts.push(`f/${exif.FNumber}`);
  if (exif.ExposureTime) parts.push(`1/${Math.round(1 / exif.ExposureTime)}s`);
  if (exif.ISO) parts.push(`ISO ${exif.ISO}`);
  if (exif.FocalLength) parts.push(`${exif.FocalLength}mm`);
  if (exif.GPSLatitude && exif.GPSLongitude) parts.push('GPS');
  return parts.length > 0 ? parts.join(' · ') : null;
}

function relativeCatalogPath(f) {
  // destPath usa separador "/" com partes já sanitizadas. Gera URL relativa segura.
  const base = f.destPath && f.destPath !== f.path ? f.destPath : f.name;
  return base.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

async function buildCatalogHtml(disc, discIndex, exifMap, discPath, baseName, options = {}, metrics = null) {
  const imageTypes = ['image'];
  const browserImgExts = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'];

  // Generate JPEG thumbnails for formats browsers can't display natively — concurrent WIC pipeline
  const thumbMap = new Map();
  const thumbCandidates = disc.files.filter(f => {
    if (options.generateThumbnails === false) return false;
    const useNative = fileProviders.shouldUseNativeCatalogThumbnail(f);
    const useWic = useNative || fileProviders.shouldGenerateCatalogThumbnail(f);
    return useWic;
  });
  if (thumbCandidates.length > 0) {
    await fs.mkdir(path.join(discPath, 'thumbs'), { recursive: true });
    const tasks = thumbCandidates.map(f => async () => {
      try {
        const thumbName = encodeURIComponent(f.name.replace(/\.[^.]+$/, '.jpg'));
        const thumbPath = path.join(discPath, 'thumbs', thumbName);
        let thumb = await catalogThumbnailCache.get(f.path, options.thumbnailQuality || 90);
        if (thumb) {
          if (metrics) metrics.thumbnailCacheHits += 1;
        } else {
          const started = Date.now();
          thumb = await wicImageProvider.getJpegThumbnail(f.path, 320, 240, options.thumbnailQuality || 90);
          if (metrics) {
            metrics.thumbnailGenerationDurationMs += Date.now() - started;
            metrics.thumbnailCount += 1;
          }
          await catalogThumbnailCache.set(f.path, options.thumbnailQuality || 90, thumb);
        }
        if (!thumb) return;
        await fs.writeFile(thumbPath, thumb);
        if (metrics) {
          metrics.actualThumbnailBytes += thumb.length;
          if (metrics.currentDiscLabel) metrics.discActualBytes[metrics.currentDiscLabel] = (metrics.discActualBytes[metrics.currentDiscLabel] || 0) + thumb.length;
        }
        thumbMap.set(f, `thumbs/${thumbName}`);
      } catch (e) {
        logWarn(`Thumbnail conversion failed for ${f.path}: ${e instanceof Error ? e.message : e}`);
      }
    });
    await runPool(tasks, 4);
  }

  const allTypes = Array.from(new Set(disc.files.map((f) => f.type))).sort();
  const allCategories = Array.from(new Set(disc.files.map((f) => f.category))).sort();

  const fileCards = disc.files.map((f, idx) => {
    const isImage = imageTypes.includes(f.type);
    const ext = (f.extension || '').toLowerCase();
    const relPath = relativeCatalogPath(f);
    const hasThumb = thumbMap.has(f);
    const canDisplay = hasThumb || (isImage && browserImgExts.includes(ext));
    const thumbSrc = hasThumb ? thumbMap.get(f) : canDisplay ? relPath : null;
    const typeIcon = f.type === 'video'
      ? 'VIDEO'
      : f.type === 'audio'
      ? 'AUDIO'
      : f.type === 'document'
      ? 'DOC'
      : f.type === 'archive'
      ? 'ZIP'
      : 'FILE';
    // Catalogability != Previewability: every file gets a card. Thumbnail/preview is separate.
    const preview = thumbSrc
      ? `<div class="preview" onclick="openFile('${escapeHtml(relPath)}')" style="cursor:pointer"><img src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(f.name)}" loading="lazy" onerror="this.style.display='none'" /></div>`
      : `<div class="preview no-preview"><span>${escapeHtml(typeIcon)}</span><span style="display:block;font-size:9px;margin-top:4px;opacity:0.7">Preview unavailable</span></div>`;
    const exif = exifMap?.get(f.path);
    const exifHtml = exif ? `<div class="exif">${escapeHtml(exif)}</div>` : '';

    return `
    <div class="file-card" data-id="${idx}" data-type="${escapeHtml(f.type)}" data-category="${escapeHtml(f.category)}" data-name="${escapeHtml(f.name.toLowerCase())}">
      <div class="card-actions">
        <input type="checkbox" class="card-check" data-path="${escapeHtml(relPath)}" title="Select" />
        <button class="card-open" data-path="${escapeHtml(relPath)}" title="Open original file">Open</button>
        <button class="card-delete" data-path="${escapeHtml(relPath)}" data-name="${escapeHtml(f.name)}" title="Delete file">Delete</button>
      </div>
      ${preview}
      <div class="file-info">
        <div class="file-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
        <div class="file-meta">Type: ${escapeHtml(f.type)} · Size: ${escapeHtml(f.size)}</div>
        <div class="file-meta">Original: ${escapeHtml(relPath)}</div>
        <div class="file-meta">Created: ${escapeHtml(f.createdAt || '-')} · Modified: ${escapeHtml(f.modifiedAt || f.date || '-')}</div>
        ${exifHtml}
      </div>
    </div>`;
  }).join('');

  const typeFilters = allTypes.map((t) => `<button class="filter-btn" data-filter="type" data-value="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('');
  const categoryFilters = allCategories.map((c) => `<button class="filter-btn" data-filter="category" data-value="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(baseName)} — ${escapeHtml(disc.label)} Catalog</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 2rem; background: #0f0f11; color: #e4e4e7; }
    h1 { color: #e4e4e7; font-size: 1.5rem; margin: 0 0 0.25rem; }
    .meta { color: #71717a; font-size: 0.875rem; margin-bottom: 1.5rem; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 1rem; }
    .search { flex: 1; min-width: 220px; max-width: 400px; padding: 0.6rem 0.875rem; border-radius: 0.5rem; border: 1px solid #27272a; background: #18181b; color: #e4e4e7; }
    .btn-danger { padding: 0.5rem 0.875rem; border-radius: 0.5rem; border: 1px solid #ef4444; background: rgba(239,68,68,0.15); color: #fca5a5; cursor: pointer; font-size: 0.8rem; }
    .btn-danger:hover { background: rgba(239,68,68,0.25); }
    .filter-group { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.5rem; align-items: center; }
    .filter-label { color: #71717a; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; margin-right: 0.5rem; }
    .filter-btn { padding: 0.35rem 0.75rem; border-radius: 9999px; border: 1px solid #27272a; background: #18181b; color: #a1a1aa; font-size: 0.75rem; cursor: pointer; }
    .filter-btn:hover, .filter-btn.active { background: #3f3f46; color: #fff; border-color: #6366f1; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 1rem; }
    .file-card { background: #18181b; border: 1px solid #27272a; border-radius: 0.75rem; overflow: hidden; transition: transform 0.15s; position: relative; }
    .file-card:hover { transform: translateY(-2px); border-color: #3f3f46; }
    .card-actions { display: flex; align-items: center; justify-content: space-between; padding: 0.4rem 0.5rem; background: rgba(255,255,255,0.03); }
    .card-check { width: 16px; height: 16px; accent-color: #6366f1; cursor: pointer; }
    .card-open { font-size: 0.68rem; padding: 0.2rem 0.5rem; border-radius: 0.3rem; border: 1px solid rgba(59,130,246,0.5); background: transparent; color: #93c5fd; cursor: pointer; }
    .card-open:hover { background: rgba(59,130,246,0.2); }
    .card-delete { font-size: 0.68rem; padding: 0.2rem 0.5rem; border-radius: 0.3rem; border: 1px solid rgba(239,68,68,0.4); background: transparent; color: #f87171; cursor: pointer; }
    .card-delete:hover { background: rgba(239,68,68,0.2); }
    .card-delete:disabled { opacity: 0.35; cursor: not-allowed; }
    .preview { height: 120px; display: flex; align-items: center; justify-content: center; background: #0d0d10; overflow: hidden; cursor: zoom-in; }
    .preview img { width: 100%; height: 100%; object-fit: cover; }
    .no-preview { color: #52525b; font-size: 0.75rem; font-weight: 600; text-transform: uppercase; }
    .file-info { padding: 0.75rem; }
    .file-name { font-size: 0.8rem; font-weight: 500; color: #e4e4e7; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .file-meta { font-size: 0.7rem; color: #71717a; margin-top: 0.25rem; }
    .exif { font-size: 0.7rem; color: #6366f1; margin-top: 0.35rem; }
    .hidden { display: none !important; }
    .stats { display: flex; gap: 1rem; margin-bottom: 1.5rem; }
    .stat { background: #18181b; border: 1px solid #27272a; padding: 0.75rem 1rem; border-radius: 0.5rem; min-width: 100px; }
    .stat-value { font-size: 1.25rem; font-weight: 700; color: #fff; }
    .stat-label { font-size: 0.7rem; color: #71717a; text-transform: uppercase; }
    .lightbox { position: fixed; inset: 0; background: rgba(0,0,0,0.88); display: none; align-items: center; justify-content: center; z-index: 100; padding: 2rem; cursor: zoom-out; }
    .lightbox.open { display: flex; }
    .preview-window { width: min(92vw, 1100px); height: min(88vh, 820px); background: #18181b; border: 1px solid #3f3f46; border-radius: 0.6rem; overflow: hidden; cursor: default; display: flex; flex-direction: column; box-shadow: 0 0 60px rgba(0,0,0,0.9); }
    .preview-window.maximized { width: 100vw; height: 100vh; border-radius: 0; }
    .preview-toolbar { min-height: 42px; display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.5rem 0.75rem; border-bottom: 1px solid #27272a; color: #e4e4e7; font-size: 0.8rem; }
    .preview-toolbar button { margin-left: 0.4rem; padding: 0.3rem 0.55rem; border: 1px solid #3f3f46; border-radius: 0.3rem; background: #27272a; color: #e4e4e7; cursor: pointer; }
    .preview-toolbar button:hover { background: #3f3f46; }
    .preview-content { width: 100%; flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; overflow: auto; background: #0d0d10; }
    .preview-content img { display: none; max-width: 100%; max-height: 100%; object-fit: contain; transform-origin: center; transition: transform 0.15s ease; }
    .preview-content iframe { display: none; width: 100%; height: 100%; flex: 1; border: 0; background: #fff; }
    .toast { position: fixed; bottom: 1.5rem; left: 50%; transform: translateX(-50%); background: #18181b; border: 1px solid #27272a; color: #e4e4e7; padding: 0.6rem 1rem; border-radius: 0.5rem; font-size: 0.85rem; opacity: 0; transition: opacity 0.2s; z-index: 200; pointer-events: none; }
    .toast.show { opacity: 1; }
  </style>
</head>
<body>
  <h1>${escapeHtml(disc.label)}</h1>
  <div class="meta">Disc ${discIndex + 1} · ${disc.files.length.toLocaleString()} files · ${disc.formattedSize}</div>
  <div class="stats">
    <div class="stat"><div class="stat-value" id="statFiles">${disc.files.length.toLocaleString()}</div><div class="stat-label">Files</div></div>
    <div class="stat"><div class="stat-value">${allTypes.length.toLocaleString()}</div><div class="stat-label">Types</div></div>
    <div class="stat"><div class="stat-value">${allCategories.length.toLocaleString()}</div><div class="stat-label">Categories</div></div>
  </div>
  <div class="toolbar">
    <input class="search" id="search" placeholder="Search files..." />
    <button class="btn-danger" id="deleteSelected" disabled>Delete Selected (0)</button>
  </div>
  <div class="filter-group">
    <span class="filter-label">Type</span>
    <button class="filter-btn active" data-filter="type" data-value="">All</button>
    ${typeFilters}
  </div>
  <div class="filter-group">
    <span class="filter-label">Category</span>
    <button class="filter-btn active" data-filter="category" data-value="">All</button>
    ${categoryFilters}
  </div>
  <div class="grid" id="grid">${fileCards}</div>
  <div class="lightbox" id="lightbox">
    <div class="preview-window" role="dialog" aria-modal="true" aria-label="File preview">
      <div class="preview-toolbar"><span id="previewTitle"></span><div><button id="previewMaximize" type="button">Maximize</button><button id="previewClose" type="button">Close</button></div></div>
      <div class="preview-content"><img id="previewImage" alt="File preview" /><iframe id="previewFrame" title="File preview" loading="lazy"></iframe></div>
    </div>
  </div>
  <div class="toast" id="toast"></div>
  <script>
    const search = document.getElementById('search');
    const grid = document.getElementById('grid');
    const cards = Array.from(grid.children);
    const filters = { type: '', category: '' };
    const lightbox = document.getElementById('lightbox');
    const previewFrame = document.getElementById('previewFrame');
    const previewImage = document.getElementById('previewImage');
    const previewTitle = document.getElementById('previewTitle');
    const previewWindow = document.querySelector('.preview-window');
    const previewClose = document.getElementById('previewClose');
    const previewMaximize = document.getElementById('previewMaximize');
    let previewZoom = 1;
    const toast = document.getElementById('toast');
    const deleteSelectedBtn = document.getElementById('deleteSelected');
    const statFiles = document.getElementById('statFiles');

    // API disponível apenas quando o catálogo é aberto pelo ArchiveMaster.
    function apiAvailable() { return location.protocol === 'http:' || location.protocol === 'https:'; }

    function showToast(msg) {
      toast.textContent = msg;
      toast.classList.add('show');
      setTimeout(() => toast.classList.remove('show'), 2600);
    }

    const previewExtensions = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '.heic', '.heif', '.pdf', '.txt', '.md', '.csv', '.json', '.html', '.htm', '.mp4', '.webm', '.ogg', '.mp3', '.wav']);

    function catalogUrl(relPath) {
      // relativeCatalogPath() already URL-encodes each path segment.
      return relPath;
    }

    function closePreview() {
      lightbox.classList.remove('open');
      previewWindow.classList.remove('maximized');
      previewFrame.src = 'about:blank';
      previewImage.src = '';
      previewImage.style.display = 'none';
      previewFrame.style.display = 'none';
      previewZoom = 1;
    }

    function showPreview(relPath) {
      previewTitle.textContent = relPath.split('/').pop() || 'File preview';
      const name = relPath.split('/').pop() || '';
      const ext = name.includes('.') ? '.' + name.split('.').pop().toLowerCase() : '';
      const imageExts = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '.heic', '.heif']);
      previewZoom = 1;
      if (imageExts.has(ext)) {
        previewImage.src = ext === '.heic' || ext === '.heif'
          ? '/api/preview?path=' + encodeURIComponent(decodeURIComponent(relPath))
          : catalogUrl(relPath);
        previewImage.style.transform = 'scale(1)';
        previewImage.style.display = 'block';
        previewFrame.src = 'about:blank';
        previewFrame.style.display = 'none';
      } else {
        previewFrame.src = catalogUrl(relPath);
        previewFrame.style.display = 'block';
        previewImage.src = '';
        previewImage.style.display = 'none';
      }
      lightbox.classList.add('open');
    }

    async function openFile(relPath) {
      const name = relPath.split('/').pop() || '';
      const ext = name.includes('.') ? '.' + name.split('.').pop().toLowerCase() : '';
      if (previewExtensions.has(ext)) {
        showPreview(relPath);
        return;
      }
      if (!window.confirm('This file cannot be displayed in the browser. Do you want to download it?')) return;
      const link = document.createElement('a');
      link.href = catalogUrl(relPath);
      link.download = name || 'download';
      document.body.appendChild(link);
      link.click();
      link.remove();
    }

    previewClose.addEventListener('click', closePreview);
    previewMaximize.addEventListener('click', () => previewWindow.classList.toggle('maximized'));
    const zoomOut = document.createElement('button');
    zoomOut.type = 'button';
    zoomOut.textContent = '−';
    zoomOut.title = 'Zoom out';
    const zoomIn = document.createElement('button');
    zoomIn.type = 'button';
    zoomIn.textContent = '+';
    zoomIn.title = 'Zoom in';
    previewMaximize.before(zoomOut, zoomIn);
    function applyZoom(delta) {
      previewZoom = Math.min(4, Math.max(0.25, previewZoom + delta));
      previewImage.style.transform = 'scale(' + previewZoom + ')';
    }
    zoomOut.addEventListener('click', () => applyZoom(-0.25));
    zoomIn.addEventListener('click', () => applyZoom(0.25));
    lightbox.addEventListener('click', (ev) => { if (ev.target === lightbox) closePreview(); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') closePreview(); });

    document.querySelectorAll('.filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const group = btn.dataset.filter;
        filters[group] = btn.dataset.value;
        document.querySelectorAll(\`.filter-btn[data-filter="\${group}"]\`).forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        applyFilters();
      });
    });

    search.addEventListener('input', applyFilters);

    function applyFilters() {
      const term = search.value.toLowerCase();
      cards.forEach(card => {
        const matchType = !filters.type || card.dataset.type === filters.type;
        const matchCategory = !filters.category || card.dataset.category === filters.category;
        const matchSearch = !term || card.dataset.name.includes(term);
        card.classList.toggle('hidden', !(matchType && matchCategory && matchSearch));
      });
    }

    document.querySelectorAll('.card-open').forEach(btn => {
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const rel = btn.dataset.path;
        if (rel) await openFile(rel);
      });
    });

    function updateDeleteSelected() {
      const checked = document.querySelectorAll('.card-check:checked').length;
      deleteSelectedBtn.textContent = 'Delete Selected (' + checked + ')';
      deleteSelectedBtn.disabled = checked === 0;
    }

    document.querySelectorAll('.card-check').forEach(cb => cb.addEventListener('change', updateDeleteSelected));

    async function deleteFiles(paths, names) {
      if (!apiAvailable()) {
        showToast('Open this catalog through ArchiveMaster to delete files.');
        return false;
      }
      for (const p of paths) {
        const res = await fetch('/api/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: p })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          showToast('Failed to delete: ' + p);
          return false;
        }
      }
      return true;
    }

    function removeCards(paths) {
      document.querySelectorAll('.card-check').forEach(cb => {
        if (paths.includes(cb.dataset.path)) {
          const card = cb.closest('.file-card');
          if (card) card.remove();
        }
      });
      cards.splice(0, cards.length, ...Array.from(grid.children));
      if (statFiles) statFiles.textContent = cards.length.toLocaleString();
      updateDeleteSelected();
    }

    document.querySelectorAll('.card-delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        const path = btn.dataset.path;
        const name = btn.dataset.name;
        if (!window.confirm('Are you sure you want to delete this file? It will be moved to the Recycle Bin.\\\\n' + name)) return;
        btn.disabled = true;
        const ok = await deleteFiles([path], [name]);
        if (ok) {
          removeCards([path]);
          showToast('Moved to Recycle Bin: ' + name);
        } else {
          btn.disabled = false;
        }
      });
    });

    deleteSelectedBtn.addEventListener('click', async () => {
      const checked = Array.from(document.querySelectorAll('.card-check:checked'));
      if (checked.length === 0) return;
      const paths = checked.map(cb => cb.dataset.path);
      const names = checked.map(cb => cb.closest('.file-card').querySelector('.file-name').textContent);
      if (!window.confirm('Are you sure you want to delete the selected files? They will be moved to the Recycle Bin.')) return;
      deleteSelectedBtn.disabled = true;
      const ok = await deleteFiles(paths, names);
      if (ok) {
        removeCards(paths);
        showToast('Moved ' + names.length + ' file(s) to Recycle Bin.');
      } else {
        deleteSelectedBtn.disabled = false;
        updateDeleteSelected();
      }
    });
  </script>
</body>
</html>`;
}

function buildMasterCatalog({ projectName, discs, outputPath }) {
  const allFiles = [];
  for (const disc of discs) {
    for (const f of disc.files) {
      const rel = (f.destPath || f.name || "").split("/").filter(Boolean).join("/");
      allFiles.push({ name: f.name || "", path: f.path || "", type: f.type || "", size: f.size || "0", disc: disc.label, relPath: rel });
    }
  }
  const discRows = discs.map((d) => `
      <tr>
        <td class="disc-link" onclick="window.location='./${escapeHtml(projectName)} - ${escapeHtml(d.label)}/Catalog ${escapeHtml(projectName)} - ${escapeHtml(d.label)}.html'">${escapeHtml(d.label)}</td>
        <td>${d.files.length}</td>
        <td>${escapeHtml(d.formattedSize)}</td>
      </tr>`).join("");
  const totalFiles = discs.reduce((s, d) => s + d.files.length, 0);
  const totalSize = discs.reduce((s, d) => s + d.totalBytes, 0);
  const jsFiles = JSON.stringify(allFiles);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(projectName)} — Master Catalog</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 2rem; background: #0f0f11; color: #e4e4e7; }
    .header { margin-bottom: 2rem; }
    .header h1 { font-size: 1.5rem; margin: 0 0 0.25rem; }
    .header .sub { color: #777; font-size: 0.85rem; }
    .summary { display: grid; grid-template-columns: repeat(3,1fr); gap: 1rem; margin-bottom: 2rem; }
    .summary .card { background: #1a1a22; border: 1px solid #2a2a35; border-radius: 0.5rem; padding: 1rem; text-align: center; }
    .summary .card .val { font-size: 1.5rem; font-weight: 600; color: #818cf8; }
    .summary .card .lbl { font-size: 0.7rem; color: #777; margin-top: 0.25rem; text-transform: uppercase; letter-spacing: 0.05em; }
    .search-box { margin-bottom: 1.5rem; }
    .search-box input { width: 100%; padding: 0.6rem 1rem; border-radius: 0.4rem; border: 1px solid #2a2a35; background: #1a1a22; color: #e4e4e7; font-size: 0.9rem; outline: none; }
    .search-box input:focus { border-color: #818cf8; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 2rem; }
    th, td { text-align: left; padding: 0.5rem 0.75rem; border-bottom: 1px solid #1a1a22; font-size: 0.85rem; }
    th { color: #777; font-weight: 500; text-transform: uppercase; font-size: 0.7rem; letter-spacing: 0.05em; }
    .disc-link { color: #818cf8; cursor: pointer; }
    .disc-link:hover { text-decoration: underline; }
    #results .result-row { display: grid; grid-template-columns: 1fr 120px 180px 80px; gap: 0.5rem; padding: 0.4rem 0.75rem; border-bottom: 1px solid #1a1a22; font-size: 0.82rem; align-items: center; }
    #results .result-row:hover { background: #1a1a22; }
    #results .result-name { color: #818cf8; cursor: pointer; }
    #results .result-name:hover { text-decoration: underline; }
    #no-results { color: #777; font-style: italic; padding: 1rem; text-align: center; display: none; }
  </style>
</head>
<body>
  <div class="header">
    <h1>${escapeHtml(projectName)}</h1>
    <div class="sub">Master Catalog — ArchiveMaster</div>
  </div>
  <div class="summary">
    <div class="card"><div class="val">${discs.length}</div><div class="lbl">Discs</div></div>
    <div class="card"><div class="val">${totalFiles.toLocaleString()}</div><div class="lbl">Total Files</div></div>
    <div class="card"><div class="val">${escapeHtml(formatBytes(totalSize))}</div><div class="lbl">Total Size</div></div>
  </div>
  <div class="search-box">
    <input type="text" id="search" placeholder="Search all files across all discs..." oninput="search(this.value)" autofocus />
    <div id="no-results">No files found.</div>
  </div>
  <div id="results"></div>
  <h3 style="margin-top:2rem;color:#777;font-size:0.8rem;text-transform:uppercase;letter-spacing:0.05em;">Discs</h3>
  <table>
    <thead><tr><th>Disc</th><th>Files</th><th>Size</th></tr></thead>
    <tbody>${discRows}</tbody>
  </table>
  <script>
    const files = ${jsFiles};
    function search(q) {
      const term = q.toLowerCase().trim();
      const container = document.getElementById("results");
      const noRes = document.getElementById("no-results");
      if (!term) { container.innerHTML = ""; noRes.style.display = "none"; return; }
      const matches = files.filter((f) => f.name.toLowerCase().includes(term) || f.relPath.toLowerCase().includes(term) || f.type.toLowerCase().includes(term));
      if (matches.length === 0) { container.innerHTML = ""; noRes.style.display = "block"; return; }
      noRes.style.display = "none";
      container.innerHTML = matches.slice(0, 200).map((f) => '<div class="result-row"><span class="result-name" title="' + escapeHtml(f.path) + '">' + escapeHtml(f.name) + '</span><span>' + escapeHtml(f.disc) + '</span><span style="color:#999;font-size:0.7rem">' + escapeHtml(f.relPath) + '</span><span>' + escapeHtml(f.size) + '</span></div>').join("");
    }
    function escapeHtml(t) { return String(t).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;"); }
  </script>
</body>
</html>`;
}

async function buildLabelsPdf(discs, outputPath) {
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const stream = createWriteStream(outputPath);
  doc.pipe(stream);

  doc.fontSize(22).text('ArchiveMaster Disc Labels', 40, 40);
  doc.fontSize(10).fillColor('#666').text(`Generated on ${new Date().toLocaleString()}`, 40, 70);
  doc.moveDown(2);

  for (let i = 0; i < discs.length; i++) {
    const d = discs[i];
    const y = doc.y;

    if (y > 700) {
      doc.addPage();
    }

    doc.roundedRect(40, doc.y, 515, 100, 8).stroke('#333');
    doc.fontSize(28).fillColor('#111').text(d.label, 55, doc.y + 15);
    doc.fontSize(11).fillColor('#555').text(`${d.files.length.toLocaleString()} files · ${d.formattedSize}`, 55, doc.y + 5);

    const categories = Array.from(new Set(d.files.map((f) => f.category))).join(', ');
    const types = Array.from(new Set(d.files.map((f) => f.type))).join(', ');
    doc.fontSize(9).fillColor('#777').text(`Categories: ${categories}`, 55, doc.y + 8);
    doc.fontSize(9).fillColor('#777').text(`Types: ${types}`, 55, doc.y + 5);

    doc.moveDown(6);
  }

  doc.end();
  return new Promise((resolve, reject) => {
    stream.on('finish', () => { logInfo(`Labels PDF generated: ${outputPath}`); resolve(); });
    stream.on('error', (err) => { logError(`Labels PDF failed`, err); reject(err); });
  });
}

// ─── Servidor local de catálogo ────────────────────────────────────────────────

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.tsx': 'text/plain; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.less': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.py': 'text/x-python; charset=utf-8',
  '.go': 'text/x-go; charset=utf-8',
  '.rs': 'text/plain; charset=utf-8',
  '.java': 'text/plain; charset=utf-8',
  '.c': 'text/plain; charset=utf-8',
  '.cpp': 'text/plain; charset=utf-8',
  '.h': 'text/plain; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.toml': 'text/plain; charset=utf-8',
  '.ini': 'text/plain; charset=utf-8',
  '.cfg': 'text/plain; charset=utf-8',
  '.conf': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.sh': 'text/x-shellscript; charset=utf-8',
  '.bat': 'text/plain; charset=utf-8',
  '.sql': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.avi': 'video/x-msvideo',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
};

function mimeForPath(filePath) {
  return MIME_MAP[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function startCatalogServer(rootPath) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const parsedUrl = new URL(req.url, 'http://localhost');
        const pathname = decodeURIComponent(parsedUrl.pathname);

        if (req.method === 'POST' && pathname === '/api/delete') {
          let body = '';
          for await (const chunk of req) body += chunk;
          let parsed = {};
          try { parsed = JSON.parse(body); } catch { /* ignore */ }
          const rel = parsed.path;
          if (typeof rel !== 'string' || !rel) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Invalid path.' }));
            return;
          }
          const target = safeResolve(rootPath, rel);
          if (!target) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Path outside catalog.' }));
            return;
          }
          if (isProtectedCatalogPath(rootPath, rel)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Protected file.' }));
            return;
          }
          try {
            const st = await fs.stat(target);
            if (!st.isFile()) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: 'Not a file.' }));
              return;
            }
            await shell.trashItem(target);
            logInfo(`Catalog delete (trash): ${target}`);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Delete failed.' }));
          }
          return;
        }

        if (req.method === 'POST' && pathname === '/api/open') {
          let body = '';
          for await (const chunk of req) body += chunk;
          let parsed = {};
          try { parsed = JSON.parse(body); } catch { /* ignore */ }
          const rel = parsed.path;
          if (typeof rel !== 'string' || !rel) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Invalid path.' }));
            return;
          }
          const target = safeResolve(rootPath, rel);
          if (!target) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Path outside catalog.' }));
            return;
          }
          try {
            await shell.openPath(target);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Open failed.' }));
          }
          return;
        }

        if (req.method === 'GET' && pathname === '/api/preview') {
          const rel = parsedUrl.searchParams.get('path');
          const target = typeof rel === 'string' ? safeResolve(rootPath, rel) : null;
          if (!target || !/\.(heic|heif)$/i.test(target)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Invalid preview path.' }));
            return;
          }
          try {
            const jpeg = await wicImageProvider.getJpegThumbnail(target, 1600, 1200, 92);
            res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
            res.end(jpeg);
          } catch (err) {
            res.writeHead(415, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'HEIC preview failed.' }));
          }
          return;
        }

        const rel = pathname === '/' || pathname === '' ? '/' : pathname.replace(/^\/+/, '');
        const filePath = safeResolve(rootPath, rel);
        if (!filePath) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        const stat = await fs.stat(filePath).catch(() => null);
        if (!stat || stat.isDirectory()) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': mimeForPath(filePath), 'Cache-Control': 'no-store' });
        createReadStream(filePath).pipe(res);
      } catch (err) {
        logError('Catalog server error', err);
        if (!res.headersSent) res.writeHead(500);
        res.end('Internal error');
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      logInfo(`Catalog server started for ${rootPath} at http://127.0.0.1:${port}`);
      resolve({ server, rootPath, port, url: `http://127.0.0.1:${port}` });
    });
  });
}

async function getOrStartCatalogServer(rootPath) {
  if (catalogServers.has(rootPath)) return catalogServers.get(rootPath);
  const info = await startCatalogServer(rootPath);
  catalogServers.set(rootPath, info);
  return info;
}

async function checkAccess(targetPath, mode) {
  try {
    await fs.access(targetPath, mode);
    return true;
  } catch {
    return false;
  }
}

function createMainWindow() {
  logInfo('Creating main window');
  const win = new BrowserWindow({
    title: 'ArchiveMaster',
    autoHideMenuBar: true,
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 760,
    show: false,
    backgroundColor: '#121214',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
    logInfo('Main window shown (maximized)');
  });

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    logError(`Failed to load: ${errorCode} ${errorDescription}`);
  });

  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    const label = { 0: 'verbose', 1: 'info', 2: 'warn', 3: 'error' }[level] || level;
    logDebug(`[renderer:${label}] ${message}${sourceId ? ` (${sourceId}:${line})` : ''}`);
  });

  if (isDev) {
    win.loadURL(devServerUrl);
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  if (isDev) {
    win.webContents.openDevTools({ mode: 'detach' });
  }
}

// ─── IPC Handlers ─────────────────────────────────────────────────────────────

app.whenReady().then(async () => {
  await initLogger();
  logInfo('ArchiveMaster main process started');

  Menu.setApplicationMenu(null);

  // ── Media streaming protocol (native <video>/<audio> playback) ──
  // URL form: media://<encodeURIComponent(filePath)>. Streams the file via
  // Chromium's net stack (no whole-file buffering, no conversion).
  protocol.handle('media', (request) => {
    try {
      const encoded = request.url.slice('media://'.length);
      const filePath = decodeURIComponent(encoded);
      if (!filePath || typeof filePath !== 'string') return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(filePath).toString());
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });

  ipcMain.handle('app:ping', () => ({ ok: true, timestamp: Date.now() }));
  ipcMain.handle('app:getVersion', () => app.getVersion());

  // ── Local model runtime detection (non-invasive, no install/download/infer) ──
  ipcMain.handle('ollama:detect', async () => {
    try {
      return await ollamaDetection.detectOllama();
    } catch (err) {
      logError('Ollama detection failed', err);
      return {
        checkedAt: new Date().toISOString(),
        available: false,
        installed: null,
        version: null,
        endpoint: null,
        endpointsProbed: ollamaDetection.DEFAULT_ENDPOINTS,
        httpStatus: null,
        latencyMs: null,
        models: [],
        modelCount: 0,
        modelsAvailable: false,
        health: 'unavailable',
        message: 'Ollama detection failed.',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  // ── Local model discovery (metadata + capability mapping; no inference) ──
  ipcMain.handle('ollama:model-discovery', async () => {
    try {
      return await ollamaModels.discoverOllamaModels();
    } catch (err) {
      logError('Ollama model discovery failed', err);
      return {
        ok: false,
        available: false,
        installed: null,
        version: null,
        endpoint: null,
        models: [],
        modelCount: 0,
        metadataComplete: false,
        health: 'unavailable',
        message: 'Ollama model discovery failed.',
        error: err instanceof Error ? err.message : String(err),
        checkedAt: new Date().toISOString(),
      };
    }
  });

  // ── Local model inference (narrow, application-controlled endpoint) ──
  ipcMain.handle('ollama:infer', async (_event, payload) => {
    const requestId = payload && typeof payload.requestId === 'string' && payload.requestId.length > 0 && payload.requestId.length <= 200
      ? payload.requestId
      : null;
    const model = payload && typeof payload.model === 'string' ? payload.model.trim() : '';
    const prompt = payload && typeof payload.prompt === 'string' ? payload.prompt : '';
    if (!requestId) return { ok: false, text: null, error: 'invalid-request-id' };
    if (!model) return { ok: false, text: null, error: 'invalid-model' };
    if (!prompt) return { ok: false, text: null, error: 'invalid-prompt' };

    const controller = new AbortController();
    activeInferences.set(requestId, controller);
    try {
      return await ollamaInference.inferOllama({ model, prompt, signal: controller.signal });
    } finally {
      activeInferences.delete(requestId);
    }
  });

  ipcMain.handle('ollama:infer:cancel', (_event, payload) => {
    const requestId = payload && typeof payload.requestId === 'string' ? payload.requestId : null;
    const controller = requestId ? activeInferences.get(requestId) : undefined;
    if (controller) controller.abort();
    return { ok: true };
  });

  // ── Dialogs ──

  ipcMain.handle('dialog:openDirectory', async () => {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
      title: 'Select Folder',
    });
    return {
      canceled: result.canceled,
      path: result.filePaths[0] || null,
    };
  });

  ipcMain.handle('dialog:openDirectories', async () => {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'multiSelections'],
      title: 'Select Folders',
    });
    return {
      canceled: result.canceled,
      paths: result.filePaths || [],
    };
  });

  ipcMain.handle('project:openDialog', async () => {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [{ name: 'ArchiveMaster Project', extensions: ['archive'] }],
      title: 'Open Project',
    });
    return {
      canceled: result.canceled,
      filePath: result.filePaths[0] || null,
    };
  });

  ipcMain.handle('project:saveDialog', async (_event, payload) => {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const requestedName = typeof payload?.defaultFileName === 'string' ? payload.defaultFileName.trim() : '';
    const defaultFileName = requestedName || 'project.archive';
    const result = await dialog.showSaveDialog(win, {
      title: 'Save Project',
      filters: [{ name: 'ArchiveMaster Project', extensions: ['archive'] }],
      defaultPath: defaultFileName.toLowerCase().endsWith('.archive') ? defaultFileName : `${defaultFileName}.archive`,
    });
    return {
      canceled: result.canceled,
      filePath: result.filePath || null,
    };
  });

  ipcMain.handle('project:readFile', async (_event, filePath) => {
    const text = await fs.readFile(filePath, 'utf8');
    return { text };
  });

  ipcMain.handle('project:writeFile', async (_event, payload) => {
    const dir = path.dirname(payload.filePath);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(payload.filePath, payload.text, 'utf8');
    return { ok: true };
  });

  // ── Duplicate Analysis report export (non-destructive) ──
  // Mirror of the project save pattern: the renderer only requests a destination
  // through the native dialog and writes through this endpoint; it never gains
  // arbitrary filesystem access.

  ipcMain.handle('dialog:saveReport', async (_event, payload) => {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const kind = payload?.kind === 'csv' ? 'csv' : 'json';
    const requestedName = typeof payload?.defaultFileName === 'string' && payload.defaultFileName.trim()
      ? payload.defaultFileName.trim()
      : `duplicate-analysis-report.${kind}`;
    const defaultFileName = requestedName.toLowerCase().endsWith(`.${kind}`) ? requestedName : `${requestedName}.${kind}`;
    const filters = kind === 'csv'
      ? [{ name: 'CSV Report', extensions: ['csv'] }]
      : [{ name: 'JSON Report', extensions: ['json'] }];
    const result = await dialog.showSaveDialog(win, {
      title: kind === 'csv' ? 'Export CSV Report' : 'Export JSON Report',
      filters,
      defaultPath: defaultFileName,
    });
    return { canceled: result.canceled, filePath: result.filePath || null };
  });

  ipcMain.handle('report:writeFile', async (_event, payload) => {
    if (!payload?.filePath || typeof payload.filePath !== 'string') return { ok: false, error: 'Invalid path.' };
    if (typeof payload.text !== 'string') return { ok: false, error: 'Invalid content.' };
    try {
      const dir = path.dirname(payload.filePath);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(payload.filePath, payload.text, 'utf8');
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Write failed.' };
    }
  });

  // ── Duplicate cleanup execution (MEGA BATCH 31) ──
  // Safety-critical: only reads the preview-derived request, revalidates every
  // candidate (existence, type, size, mtime, SHA-256 for exact, inside analysed
  // roots, keeper protection) and moves candidates to the Windows Recycle Bin via
  // the existing fileOperations.deleteItems. The keeper is never touched.

  const duplicateCleanup = require('./duplicateCleanup.cjs');
  const recycleBin = require('./recycleBin.cjs');

  ipcMain.handle('cleanup:validate', async (_event, payload) => {
    try {
      return await duplicateCleanup.validateCleanup(payload);
    } catch (error) {
      return { ok: false, results: [], error: error instanceof Error ? error.message : 'Validation failed.' };
    }
  });

  ipcMain.handle('cleanup:execute', async (_event, payload) => {
    try {
      // Recycle Bin identity capture (MB34) is best-effort: main injects the real
      // capture; it can never turn a successful Recycle Bin move into a failure.
      const result = await duplicateCleanup.executeCleanup(payload, null, undefined, recycleBin.captureAfterTrash);
      // Automatic history recording (MEGA BATCH 32): every real execution —
      // completed / partial / blocked / cancelled / failed — is recorded as an
      // audit entry. Recording failures never break the execution result.
      if (result && !result.error && Array.isArray(payload && payload.groups) && payload.groups.length > 0) {
        try {
          await cleanupHistoryStore.add(payload, result);
        } catch (err) {
          logWarn('Cleanup history recording failed', err);
        }
      }
      return result;
    } catch (error) {
      return { status: 'failed', groupsProcessed: 0, groupsBlocked: 0, filesMoved: 0, filesFailed: 0, bytesRecovered: 0, results: [], audit: [], error: error instanceof Error ? error.message : 'Execution failed.' };
    }
  });

  // ── Cleanup history (MEGA BATCH 32) — persistent, read-only audit ──
  // Storage is owned by main in the application data directory; the renderer
  // only receives structured summaries/entries. No arbitrary paths accepted.
  const cleanupHistoryStore = createCleanupHistory({
    filePath: process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH || path.join(app.getPath('userData'), 'cleanup-history.json'),
  });

  // ── Recovery orchestration (MEGA BATCH 36) ──
  // Production IPC -> facade -> validated Recovery Service -> Recycle Bin.
  // The renderer supplies only { entryId, candidatePath }; every safety decision
  // is made from trusted persisted history inside the facade/service.
  const recoveryFacade = createRecoveryFacade({ historyStore: cleanupHistoryStore, log: logWarn });

  const recoveryIpc = async (handler) => {
    try {
      const result = await handler();
      return { ok: true, ...result };
    } catch (error) {
      logError('Recovery IPC failed', error);
      return { ok: false, error: error instanceof Error ? error.message : 'Recovery operation failed.' };
    }
  };

  ipcMain.handle('cleanup:recovery:status', (_event, payload) => recoveryIpc(() => recoveryFacade.status(payload)));
  ipcMain.handle('cleanup:recovery:validate', (_event, payload) => recoveryIpc(() => recoveryFacade.validate(payload)));
  ipcMain.handle('cleanup:recovery:restore', (_event, payload) => recoveryIpc(() => recoveryFacade.restore(payload)));
  ipcMain.handle('cleanup:recovery:restoreMany', (_event, payload) => recoveryIpc(() => recoveryFacade.restoreMany(payload)));

  ipcMain.handle('cleanup:history:list', async () => {
    try {
      return { ok: true, entries: cleanupHistoryStore.list() };
    } catch (error) {
      logError('Cleanup history list failed', error);
      return { ok: false, entries: [], error: error instanceof Error ? error.message : 'Failed to read history.' };
    }
  });

  ipcMain.handle('cleanup:history:get', async (_event, payload) => {
    const id = payload && payload.id;
    if (typeof id !== 'string' || id.length === 0) return { ok: false, error: 'Invalid id.' };
    try {
      const entry = cleanupHistoryStore.get(id);
      return { ok: true, entry };
    } catch (error) {
      logError('Cleanup history get failed', error);
      return { ok: false, entry: null, error: error instanceof Error ? error.message : 'Failed to read history entry.' };
    }
  });

  ipcMain.handle('cleanup:history:clear', async () => {
    try {
      return cleanupHistoryStore.clear();
    } catch (error) {
      logError('Cleanup history clear failed', error);
      return { ok: false, error: error instanceof Error ? error.message : 'Failed to clear history.' };
    }
  });

  // ── Settings ──

  const settingsPath = process.env.ARCHIVEMASTER_SETTINGS_PATH || path.join(app.getPath('userData'), 'settings.json');

  ipcMain.handle('settings:read', async () => {
    try {
      const text = await fs.readFile(settingsPath, 'utf8');
      return JSON.parse(text);
    } catch {
      return null;
    }
  });

  ipcMain.handle('settings:write', async (_event, settings) => {
    try {
      await fs.mkdir(path.dirname(settingsPath), { recursive: true });
      let existing = {};
      try {
        existing = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
      } catch {
        // ignore
      }
      const merged = { ...existing, ...settings };
      // Merge-safe additive sub-objects (MB40): preserve other analysis settings.
      if (settings && typeof settings === 'object' && settings.analysis && existing && typeof existing.analysis === 'object') {
        merged.analysis = { ...existing.analysis, ...settings.analysis };
      }
      await fs.writeFile(settingsPath, JSON.stringify(merged, null, 2), 'utf8');
      logInfo('Settings saved');
      return { ok: true };
    } catch (error) {
      logError('Settings write failed', error);
      return { ok: false, error: error instanceof Error ? error.message : 'Write failed.' };
    }
  });

  ipcMain.handle('settings:readRecentProjects', async () => {
    try {
      const text = await fs.readFile(settingsPath, 'utf8');
      const parsed = JSON.parse(text);
      return Array.isArray(parsed.recentProjects) ? parsed.recentProjects : [];
    } catch {
      return [];
    }
  });

  // ── Ignore List (MEGA BATCH 43) ──
  // Persisted inside the EXISTING settings file (merge-safe), never a second
  // database. Main is the only authority: the renderer sends selected paths as
  // intent only; main validates absoluteness, dedupes case-insensitively and
  // writes atomically through the settings file. The list never mutates files.
  ipcMain.handle('ignore:list', async () => {
    try {
      const list = await ignoreList.loadList(settingsPath);
      return { ok: true, list };
    } catch (error) {
      logError('Ignore list read failed', error);
      return { ok: false, list: [], error: error instanceof Error ? error.message : 'Read failed.' };
    }
  });

  ipcMain.handle('ignore:add', async (_event, payload) => {
    const paths = Array.isArray(payload?.paths) ? payload.paths.filter((p) => typeof p === 'string') : [];
    try {
      return await ignoreList.addEntries(settingsPath, paths);
    } catch (error) {
      logError('Ignore list add failed', error);
      return { ok: false, added: [], skipped: [], list: [], changed: false, error: error instanceof Error ? error.message : 'Add failed.' };
    }
  });

  // ── FS Utilities ──

  ipcMain.handle('fs:validateDirectory', async (_event, payload) => {
    const targetPath = payload?.path;
    const mode = payload?.mode || 'read';
    if (!targetPath || typeof targetPath !== 'string') {
      return { ok: false, exists: false, readable: false, writable: false, error: 'Invalid path.' };
    }

    try {
      const stats = await fs.stat(targetPath);
      if (!stats.isDirectory()) {
        return { ok: false, exists: true, readable: false, writable: false, error: 'Path is not a directory.' };
      }
    } catch {
      return { ok: false, exists: false, readable: false, writable: false, error: 'Directory does not exist.' };
    }

    const readable = await checkAccess(targetPath, FS_CONSTANTS.R_OK);
    const writable = await checkAccess(targetPath, FS_CONSTANTS.W_OK);
    const ok = mode === 'write' ? writable : readable;
    return {
      ok,
      exists: true,
      readable,
      writable,
      error: ok ? null : (mode === 'write' ? 'No write permission.' : 'No read permission.'),
    };
  });

  // ── Scan ──

  async function flushScanIndex(scanId, files) {
    const dbPath = path.join(app.getPath('temp'), `archivemaster-scan-${scanId}.json`);
    await fs.writeFile(dbPath, JSON.stringify(files), 'utf8');
    const existing = scanDatabases.get(scanId) || {};
    scanDatabases.set(scanId, { ...existing, dbPath, files });
    logDebug(`Scan index flushed: ${files.length} files to ${dbPath}`);
  }

  ipcMain.handle('scan:start', async (_event, payload) => {
    const rawPaths = payload?.paths;
    const options = payload?.options || {};
    const dateSources = Array.isArray(options.dateSources) && options.dateSources.length > 0
      ? options.dateSources
      : options.dateSource
      ? [options.dateSource]
      : ['modified', 'creation'];
    const extractExif = !!options.extractExif || (Array.isArray(dateSources) && dateSources.includes('exif'));
    const imageHashMethods = Array.isArray(options.imageHashMethods) ? options.imageHashMethods : [];

    const targetPaths = Array.isArray(rawPaths) ? rawPaths.filter((p) => typeof p === 'string' && p.length > 0) : [rawPaths].filter(Boolean);
    if (targetPaths.length === 0) {
      throw new Error('Invalid scan path(s).');
    }

    // F1 (MB47-B): main-process SINGLE-ACTIVE-WORKSPACE-SCAN guard — enforced
    // BEFORE any scanId / jobId / activeScans entry is created. The renderer's
    // disabled button is UX only; main is the final authority. An active entry is
    // present from start until completed/failed/cancelled/closed (activeScans is
    // deleted on every terminal transition), so this can never permanently block.
    if (activeScans.size > 0) {
      throw new Error('A workspace scan is already running. Finish or cancel the current scan before starting another.');
    }

    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    if (!win) throw new Error('Window not available.');

    const scanId = `scan_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    // MB47: Workspace Scan is registered in the SAME application job registry as
    // duplicate-analysis (one coherent job model). The job exposes meta.scanId so
    // the renderer can reconnect to the live index and cancel explicitly.
    const scanJob = jobRegistry.createJob({ type: 'workspace-scan', meta: { scanId, paths: targetPaths } });
    activeScans.set(scanId, { canceled: false, jobId: scanJob.id, startedAt: Date.now(), paths: targetPaths });

    logInfo(`Scan started: ${scanId}, paths: ${targetPaths.join('; ')}`);
    if (imageHashMethods.length > 0) logInfo('Image hashing provider: Windows WIC');

    const send = (event, data) => {
      const st = activeScans.get(scanId);
      if (st && st.jobId) {
        const jobStatus = data.status === 'canceled' ? 'cancelled'
          : data.status === 'error' ? 'failed'
            : data.status === 'complete' ? 'completed'
              : 'running';
        jobRegistry.update(st.jobId, {
          status: jobStatus,
          phase: data.phase || null,
          counters: {
            scanned: typeof data.scanned === 'number' ? data.scanned : undefined,
            directories: typeof data.directories === 'number' ? data.directories : undefined,
            filesCount: typeof data.filesCount === 'number' ? data.filesCount : undefined,
            total: typeof data.total === 'number' ? data.total : undefined,
          },
          ...(data.status === 'error' ? { error: data.error || 'Scan failed.' } : {}),
        });
        if (jobStatus === 'completed') {
          jobRegistry.update(st.jobId, {
            result: {
              scanId,
              scanned: data.scanned,
              directories: data.directories,
              filesCount: data.filesCount,
              duplicateGroups: data.duplicateGroups,
            },
          });
        }
        if (jobStatus === 'completed' || jobStatus === 'cancelled' || jobStatus === 'failed') {
          try {
            scanHistoryStore.add({
              id: st.jobId,
              type: 'workspace-scan',
              status: jobStatus,
              startedAt: st.startedAt || Date.now(),
              finishedAt: Date.now(),
              counters: {
                scanned: typeof data.scanned === 'number' ? data.scanned : undefined,
                directories: typeof data.directories === 'number' ? data.directories : undefined,
                filesCount: typeof data.filesCount === 'number' ? data.filesCount : undefined,
              },
              meta: { scanId, paths: st.paths || targetPaths },
              ...(jobStatus === 'failed' ? { error: data.error || 'Scan failed.' } : {}),
            });
          } catch (e) {
            logWarn('Scan history write failed', e);
          }
          jobRegistry.prune();
        }
      }
      if (!win.isDestroyed()) {
        win.webContents.send(event, { scanId, ...data });
      }
    };

    send('scan:progress', { status: 'started', scanned: 0, files: [] });

    // MB50.03 — source validation BEFORE enumeration (observational). Invalid /
    // inaccessible sources are classified and surfaced; the valid sources are
    // still scanned. If no source is valid the scan fails honestly instead of
    // silently completing with zero files.
    const sourceValidations = await sourceDiscovery.validateSources(targetPaths);
    const validTargets = targetPaths.filter((p, i) => sourceValidations[i] && sourceValidations[i].ok);
    if (validTargets.length === 0) {
      const details = sourceValidations.map((v) => `${v.root || '?'}: ${v.error || 'invalid source'}`).join('; ');
      throw new Error(`No valid source folder to scan: ${details}`);
    }

    (async () => {
      try {
        const files = [];
        const stack = [...validTargets];
        let scanned = 0;
        let directories = 0;
        let lastFlush = 0;

        while (stack.length > 0) {
          const state = activeScans.get(scanId);
          if (!state || state.canceled) {
            logInfo(`Scan canceled: ${scanId}`);
            send('scan:progress', { status: 'canceled', scanned, directories, filesCount: files.length });
            activeScans.delete(scanId);
            return;
          }

          const current = stack.pop();
          if (!current) continue;
          directories += 1;

          let entries;
          try {
            entries = await fs.readdir(current, { withFileTypes: true });
          } catch (err) {
            logWarn(`Cannot read directory: ${current}`, err);
            continue;
          }

          for (const entry of entries) {
            const fullPath = path.join(current, entry.name);
            if (entry.isDirectory()) {
              stack.push(fullPath);
              continue;
            }
            if (!entry.isFile()) continue;

            let stats;
            try {
              stats = await fs.stat(fullPath);
            } catch (err) {
              logWarn(`Cannot stat file: ${fullPath}`, err);
              continue;
            }

            const ext = path.extname(entry.name).toLowerCase();
            // MB50.04 — the SINGLE classification engine exposes the resolved date
            // plus the auditable evidence set (exif/filename/created/modified/
            // conflict/state). `file.date` + `file.dateSourceUsed` remain the
            // downstream authority; the evidence is recorded for auditability.
            const resolved = await classifyDate(stats, fullPath, dateSources, extractExif, logWarn);

            // Universal identity: lightweight magic detection from the header only.
            const header = await readFileHeader(fullPath, 16);
            const detected = fileProviders.detectFormat(header);

            scanned += 1;
            const fileType = toFileType(ext);
            const file = {
              id: scanned,
              name: entry.name,
              type: fileType,
              category: extensions.getCategory(ext),
              extension: ext,
              size: formatBytes(stats.size),
              sizeBytes: stats.size,
              date: resolved.date,
              createdAt: toIsoDate(stats.birthtime),
              modifiedAt: toIsoTimestamp(stats.mtime),
              disc: 'DISC_TBD',
              path: fullPath,
              sha256: null,
              dateSourceUsed: resolved.source,
              // MB50.04 — auditable classification evidence (never re-interpreted
              // downstream; `date`/`dateSourceUsed` remain the authority).
              exifDate: resolved.exifDate || null,
              filenameDate: resolved.filenameDate || null,
              createdDate: resolved.createdDate || null,
              modifiedDate: resolved.modifiedDate || null,
              evidenceConflict: !!resolved.evidenceConflict,
              classification: resolved.classification === 'unknown' ? 'unknown' : 'classified',
              imageHash: {},
              mimeType: detected.mimeType,
              detectedFormat: detected.detectedFormat,
              detectionMethod: detected.detectionMethod,
              capabilities: fileProviders.getFileCapabilities({ extension: ext, detectedFormat: detected.detectedFormat }),
              sourceTimestamps: {
                birthtimeMs: stats.birthtimeMs,
                mtimeMs: stats.mtimeMs,
                atimeMs: stats.atimeMs,
              },
            };

            files.push(file);

            if (scanned % 500 === 0) {
              send('scan:progress', { status: 'running', phase: 'discovering', scanned, directories, filesCount: files.length });
            }

            if (files.length - lastFlush >= 2000) {
              await flushScanIndex(scanId, files);
              lastFlush = files.length;
            }
          }
        }

        logInfo(`Scan discovery complete: ${scanned} files found in ${directories} directories`);

        // Compute hashes (bounded concurrency, cancellation-aware)
        send('scan:progress', { status: 'running', phase: 'hashing', scanned, directories, filesCount: files.length });
        const sizeCounts = new Map();
        for (const file of files) {
          sizeCounts.set(file.sizeBytes, (sizeCounts.get(file.sizeBytes) || 0) + 1);
        }

        let canceledDuringHash = false;
        const hashTasks = files.map((file) => async () => {
          const st = activeScans.get(scanId);
          if (!st || st.canceled) { canceledDuringHash = true; return; }
          if (sizeCounts.get(file.sizeBytes) > 1) {
            try {
              file.sha256 = await computeSha256(file.path);
            } catch (err) {
              logWarn(`SHA-256 failed for ${file.path}`, err);
            }
          }
          if (imageHashMethods.length > 0 && ['image'].includes(file.type)) {
            if (file.capabilities && file.capabilities.imageHash) {
              for (const method of imageHashMethods) {
                const st2 = activeScans.get(scanId);
                if (!st2 || st2.canceled) { canceledDuringHash = true; return; }
                try {
                  const hash = await computeImageHash(file.path, method);
                  if (hash) file.imageHash[method] = hash;
                } catch (err) {
                  logWarn(`Image hash failed for ${file.path}`, err);
                }
              }
            } else {
              logWarn(`Image provider skipped unsupported format: ${file.path} | format=${file.detectedFormat || 'unknown'} provider=WindowsWicImageProvider reason=unsupported-format`);
            }
          }
        });
        await runPool(hashTasks, 8);

        if (canceledDuringHash) {
          logInfo(`Scan canceled during hashing: ${scanId}`);
          send('scan:progress', { status: 'canceled', scanned, directories, filesCount: files.length });
          activeScans.delete(scanId);
          return;
        }

        logInfo(`Hashing complete for ${files.length} files`);

        // 14.9: Detect Duplicates OFF means NO duplicate detection at all.
        const detectDuplicates = options.detectDuplicates !== false;
        // Detect duplicate groups
        const duplicateGroups = [];
        if (detectDuplicates && imageHashMethods.length > 0) {
          const imageFiles = files
            .filter((f) => f.type === 'image' && Object.keys(f.imageHash).length > 0)
            .sort((a, b) => a.path.localeCompare(b.path));
          const visited = new Set();
          for (let i = 0; i < imageFiles.length; i++) {
            // Cancellation-aware + periodic yield: the O(n²) similarity loop must not
            // block the event loop (otherwise scan:cancel IPC cannot be processed).
            if ((i & 255) === 0) {
              const dupState = activeScans.get(scanId);
              if (!dupState || dupState.canceled) {
                logInfo(`Scan canceled during duplicate detection: ${scanId}`);
                send('scan:progress', { status: 'canceled', scanned, directories, filesCount: files.length });
                activeScans.delete(scanId);
                return;
              }
              await new Promise((resolve) => setImmediate(resolve));
            }
            const a = imageFiles[i];
            if (visited.has(a.path)) continue;
            const cluster = [a];
            visited.add(a.path);
            let best = 0;
            for (let j = i + 1; j < imageFiles.length; j++) {
              const b = imageFiles[j];
              if (visited.has(b.path)) continue;
              let pairBest = 0;
              for (const method of imageHashMethods) {
                const ha = a.imageHash[method];
                const hb = b.imageHash[method];
                if (ha && hb) {
                  const dist = hammingDistance(ha, hb);
                  const pct = ha.length > 0 ? 100 - (dist / ha.length) * 100 : 0;
                  if (pct > pairBest) pairBest = pct;
                }
              }
              if (pairBest >= 95) {
                cluster.push(b);
                visited.add(b.path);
                if (pairBest > best) best = pairBest;
              }
            }
            if (cluster.length >= 2) {
              const kept = cluster[0];
              duplicateGroups.push({
                id: `similar-${kept.path}`,
                files: cluster,
                kept,
                removed: cluster.slice(1),
                reason: 'similar',
                similarity: Math.round(best),
              });
            }
          }
        }

        // Exact duplicates by hash (skipped entirely when detection is OFF)
        const hashMap = new Map();
        if (detectDuplicates) {
          for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
            if (!file.sha256) continue;
            const key = `${file.sizeBytes}|${file.sha256}`;
            if (!hashMap.has(key)) hashMap.set(key, []);
            hashMap.get(key).push(file);
          }
          for (const candidates of hashMap.values()) {
            if (candidates.length < 2) continue;
            const kept = candidates[0];
            duplicateGroups.push({
              id: `exact-${kept.sha256}`,
              files: candidates,
              kept,
              removed: candidates.slice(1),
              reason: 'exact',
              similarity: 100,
            });
          }
        }

        logInfo(`Duplicate detection: ${duplicateGroups.length} groups found${detectDuplicates ? '' : ' (detection disabled by project rules)'}`);

        await flushScanIndex(scanId, files);
        const cached = scanDatabases.get(scanId) || {};
        scanDatabases.set(scanId, { ...cached, dbPath: cached.dbPath, files, duplicateGroups });
        // MB50.03 — Source Discovery & Scan result: per-source records, date
        // groups, statistics, reconciliation, destination inspection and a
        // capacity preview. Observational aggregation over the existing scan.
        let scanAggregate = null;
        try {
          const sources = await sourceDiscovery.buildSourceRecords(targetPaths, files, sourceValidations);
          const inspectedDestinations = await inspectScanDestinations(options.destinations, options.safetyMargin);
          const { removedPaths } = scanResult.duplicateStatusByPath(duplicateGroups);
          const stats = scanResult.buildStatistics(files, removedPaths);
          const capacityPreview = scanResult.buildCapacityPreview({ totalBytes: stats.totalBytes, eligibleBytes: stats.eligibleBytes, destinations: inspectedDestinations });
          scanAggregate = scanResult.buildScanResult({ sources, files, duplicateGroups, destinations: inspectedDestinations, capacityPreview });
          // MB50.06 — deterministic, auditable capacity analysis: per-destination
          // capacity + status, aggregate capacity preview (distinguishing
          // "aggregate sufficient" from "distribution feasible" — the latter is
          // MB50.07), and large-file condition classification (CASE A/B/C). It
          // reuses destinationCapacity (Safety Margin applied ONCE) and is NOT a
          // write authorization. Excluded duplicates do not inflate planned bytes.
          const analysis = await capacityAnalysis.analyzeDestinations(options.destinations, {
            safetyMarginPercent: options.safetyMargin,
            customSizeBytes: options.archiveProfile === 'custom' ? destinationManager.customSizeToBytes(options.customSize, options.customSizeUnit) : null,
          });
          const largestFileBytes = files.reduce((m, f) => Math.max(m, Number(f.sizeBytes) || 0), 0);
          const primary = analysis.perDestination.find((d) => d.ok) || analysis.perDestination[0] || null;
          scanAggregate.capacityAnalysis = {
            perDestination: analysis.perDestination,
            aggregate: capacityAnalysis.aggregateCapacityPreview({
              totalSourceBytes: stats.totalBytes,
              plannedBytes: stats.eligibleBytes,
              projectBytes: stats.eligibleBytes,
              aggregateUsableCapacity: analysis.aggregateUsableCapacity,
            }),
            largeFileConditions: capacityAnalysis.classifyCapacityCondition({
              fileSizeBytes: largestFileBytes,
              customSizeBytes: options.archiveProfile === 'custom' ? destinationManager.customSizeToBytes(options.customSize, options.customSizeUnit) : null,
              destinationUsableCapacity: primary && primary.ok ? primary.usableCapacity : null,
              plannedBytes: stats.eligibleBytes,
              projectBytes: stats.eligibleBytes,
              aggregateUsableCapacity: analysis.aggregateUsableCapacity,
            }),
            analyzedAt: analysis.analyzedAt,
            authoritative: false,
          };
          if (scanAggregate.sources.some((s) => s.status !== 'valid')) scanAggregate.complete = false;
          await recordScanToArchive(scanAggregate, options);
        } catch (err) {
          logWarn('MB50.03 scan result aggregation failed', err);
        }
        if (scanAggregate) scanAggregate.files = undefined; // renderer already holds files
        send('scan:progress', buildScanCompletionPayload({ scanId, scanned, directories, files, duplicateGroups, scanResult: scanAggregate }));
        activeScans.delete(scanId);
        logInfo(`Scan complete: ${scanId}`);
      } catch (error) {
        logError('Scan failed', error);
        send('scan:progress', { status: 'error', error: error instanceof Error ? error.message : 'Scan failed.' });
        activeScans.delete(scanId);
      }
    })();

    return { scanId, jobId: scanJob.id };
  });

  ipcMain.handle('scan:cancel', async (_event, payload) => {
    const scanId = payload?.scanId;
    if (!scanId || !activeScans.has(scanId)) {
      return { ok: false };
    }
    const state = activeScans.get(scanId);
    state.canceled = true;
    logInfo(`Scan cancel requested: ${scanId}`);
    return { ok: true };
  });

  ipcMain.handle('scan:loadPage', async (_event, payload) => {
    const scanId = payload?.scanId;
    const offset = payload?.offset || 0;
    const limit = payload?.limit || 500;
    const entry = scanDatabases.get(scanId);
    if (!scanId || !entry) {
      return { files: [], total: 0 };
    }
    try {
      let all = entry.files;
      if (!all) {
        const text = await fs.readFile(entry.dbPath, 'utf8');
        all = JSON.parse(text);
        entry.files = all;
      }
      const page = all.slice(offset, offset + limit);
      return { files: page, total: all.length };
    } catch (err) {
      logError(`Failed to load scan page for ${scanId}`, err);
      return { files: [], total: 0 };
    }
  });

  // MB49-D: main-authoritative check that a scan's in-memory index/data is still
  // present (scanDatabases). Used by the renderer when reconnecting to a
  // completed job after an application restart — scanDatabases does NOT survive a
  // restart, so a reconstructed job must not claim a valid scan without data.
  ipcMain.handle('scan:hasData', async (_event, payload) => {
    const scanId = payload?.scanId;
    return { ok: true, available: typeof scanId === 'string' && scanDatabases.has(scanId) };
  });

  ipcMain.handle('scan:close', async (_event, payload) => {
    const scanId = payload?.scanId;
    if (!scanId) return { ok: false };
    activeScans.delete(scanId);
    if (scanDatabases.has(scanId)) {
      const entry = scanDatabases.get(scanId);
      try {
        if (entry && entry.dbPath) {
          await fs.unlink(entry.dbPath);
          logDebug(`Scan temp file deleted: ${entry.dbPath}`);
        }
      } catch (err) {
        logWarn(`Failed to delete scan temp file`, err);
      }
      scanDatabases.delete(scanId);
    }
    return { ok: true };
  });

  ipcMain.handle('fs:listFolders', async (_event, payload) => {
    const dir = payload?.path;
    if (!dir || typeof dir !== 'string') return { ok: false, folders: [], error: 'Invalid path.' };
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      const folders = entries.filter((e) => e.isDirectory()).map((e) => e.name);
      return { ok: true, folders };
    } catch (err) {
      return { ok: false, folders: [], error: err instanceof Error ? err.message : 'List failed.' };
    }
  });

  ipcMain.handle('fs:buildTargetStatus', async (_event, payload) => {
    const dir = payload?.path;
    const projectId = typeof payload?.projectId === 'string' ? payload.projectId : null;
    if (!dir || typeof dir !== 'string') return { ok: false, exists: false, isResumable: false, isCompleted: false, error: 'Invalid path.' };
    try {
      const st = await fs.stat(dir);
      if (!st.isDirectory()) return { ok: true, exists: true, isResumable: false, isCompleted: false };
      const stateFile = path.join(dir, '.archive-state.json');
      const hasState = existsSync(stateFile);
      let stateProjectId = null;
      let progress = null;
      if (hasState) {
        try {
          const s = JSON.parse(await fs.readFile(stateFile, 'utf8'));
          stateProjectId = typeof s.projectId === 'string' ? s.projectId : null;
          progress = {
            filesCopied: Array.isArray(s.copied) ? s.copied.length : 0,
            totalFiles: s.plan && typeof s.plan.totalFiles === 'number' ? s.plan.totalFiles : null,
            currentDisc: s.plan && Array.isArray(s.plan.discs)
              ? (s.plan.discs.find((d) => (d.files || []).some((f) => !Array.isArray(s.copied) || !s.copied.includes(f.destPath || f.name)) )?.label ?? s.plan.discs[s.plan.discs.length - 1]?.label ?? '')
              : '',
          };
        } catch { /* corrupt/partial state → treated as foreign below */ }
      }
      // 14.9: a state belonging to ANOTHER project must never be offered as
      // resumable — the caller will pick a fresh suffixed output folder instead.
      const identityMatch = projectId === null || stateProjectId === null || stateProjectId === projectId;
      const hasReport = (await fs.readdir(dir).catch(()=>[])).some(f=> f.toLowerCase().startsWith('build-report') && f.toLowerCase().endsWith('.json'));
      return {
        ok: true,
        exists: true,
        isResumable: hasState && identityMatch,
        stateProjectId,
        belongsToOtherProject: hasState && !identityMatch,
        progress,
        isCompleted: hasReport && !hasState,
      };
    } catch (err) {
      return { ok: true, exists: false, isResumable: false, isCompleted: false };
    }
  });

  // ── Files Foundation IPC ──

  ipcMain.handle('files:list', async (_event, payload) => {
    const dirPath = payload?.path;
    if (!dirPath || typeof dirPath !== 'string') return { ok: false, error: 'Invalid path.' };
    try {
      const result = await fileSystem.listDirectory(dirPath);
      return { ok: true, ...result };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'List failed.' };
    }
  });

  ipcMain.handle('files:info', async (_event, payload) => {
    const filePath = payload?.path;
    if (!filePath || typeof filePath !== 'string') return { ok: false, error: 'Invalid path.' };
    try {
      const info = await fileSystem.getFileInfo(filePath);
      return { ok: true, entry: info };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Info failed.' };
    }
  });

  ipcMain.handle('files:locations', async () => {
    const locations = fileSystem.getDefaultLocations();
    const volumes = fileSystem.getVolumes();
    return { ok: true, locations, volumes };
  });

  ipcMain.handle('files:breadcrumbs', async (_event, payload) => {
    const dirPath = payload?.path;
    if (!dirPath || typeof dirPath !== 'string') return { ok: false, breadcrumbs: [] };
    try {
      const breadcrumbs = fileSystem.generateBreadcrumbs(dirPath);
      return { ok: true, breadcrumbs };
    } catch {
      return { ok: false, breadcrumbs: [] };
    }
  });

  // MB50 — read-only probe of a prior build state file (continuation detection
  // after a capacity limit or an app restart). Renderer never reads the file.
  ipcMain.handle('fs:buildStateProbe', async (_event, payload) => {
    const dir = payload?.path;
    if (!dir || typeof dir !== 'string') return { ok: false, exists: false, error: 'Invalid path.' };
    const stateFile = path.join(dir, '.archive-state.json');
    try {
      if (!existsSync(stateFile)) {
        return { ok: true, exists: false, discStartIndex: 0, completed: false };
      }
      const s = JSON.parse(await fs.readFile(stateFile, 'utf8'));
      const hasReport = (await fs.readdir(dir).catch(() => [])).some(
        (f) => f.toLowerCase().startsWith('build-report') && f.toLowerCase().endsWith('.json')
      );
      return {
        ok: true,
        exists: true,
        projectId: typeof s.projectId === 'string' ? s.projectId : null,
        discStartIndex: typeof s.discStartIndex === 'number' && s.discStartIndex > 0 ? s.discStartIndex : 0,
        completed: hasReport,
        outputPath: typeof s.outputPath === 'string' ? s.outputPath : null,
        progress: {
          filesCopied: Array.isArray(s.copied) ? s.copied.length : 0,
          totalFiles: s.plan && typeof s.plan.totalFiles === 'number' ? s.plan.totalFiles : null,
        },
      };
    } catch {
      return { ok: true, exists: false, discStartIndex: 0, completed: false };
    }
  });

  ipcMain.handle('files:parent', async (_event, payload) => {
    const dirPath = payload?.path;
    if (!dirPath || typeof dirPath !== 'string') return { ok: false, parentPath: null };
    const parent = fileSystem.getParentPath(dirPath);
    return { ok: true, parentPath: parent };
  });

  ipcMain.handle('projects:discover', async () => {
    const home = os.homedir();
    const desktop = path.join(home, 'Desktop');
    const documents = path.join(home, 'Documents');
    const downloadDir = path.join(home, 'Downloads');
    const searchPaths = [desktop, documents, downloadDir];
    try {
      const projects = await projectDiscovery.discoverProjects(searchPaths);
      return { ok: true, projects };
    } catch (err) {
      return { ok: false, projects: [], error: err instanceof Error ? err.message : 'Discovery failed.' };
    }
  });

  // ── File Operations IPC ──

  ipcMain.handle('files:delete', async (_event, payload) => {
    const paths = payload?.paths;
    if (!Array.isArray(paths) || paths.length === 0) return { ok: false, errors: [{ error: 'No paths provided.' }] };
    const results = await fileOperations.deleteItems(paths);
    return results;
  });

  ipcMain.handle('files:rename', async (_event, payload) => {
    const { path: itemPath, newName } = payload || {};
    if (!itemPath || !newName) return { ok: false, error: 'Invalid rename parameters.' };
    return await fileOperations.renameItem(itemPath, newName);
  });

  ipcMain.handle('files:createFolder', async (_event, payload) => {
    const parentDir = payload?.path;
    if (!parentDir || typeof parentDir !== 'string') return { ok: false, error: 'Invalid path.' };
    return await fileOperations.createFolder(parentDir);
  });

  ipcMain.handle('files:copy', async (_event, payload) => {
    const { sources, destDir } = payload || {};
    if (!Array.isArray(sources) || !destDir) return { ok: false, errors: [{ error: 'Invalid parameters.' }] };
    return await fileOperations.copyItems(sources, destDir);
  });

  ipcMain.handle('files:move', async (_event, payload) => {
    const { sources, destDir } = payload || {};
    if (!Array.isArray(sources) || !destDir) return { ok: false, errors: [{ error: 'Invalid parameters.' }] };
    return await fileOperations.moveItems(sources, destDir);
  });

  // ── Thumbnail IPC ──

  ipcMain.handle('files:thumbnail', async (_event, payload) => {
    const { path: filePath, size } = payload || {};
    if (!filePath || typeof filePath !== 'string') return { ok: false, dataUrl: '' };
    return await thumbnailProvider.getThumbnail(filePath, size || 'medium');
  });

  ipcMain.handle('files:search', async (_event, payload) => {
    const { path: rootPath, query } = payload || {};
    if (!rootPath || !query || typeof rootPath !== 'string' || typeof query !== 'string') return { ok: false, results: [] };
    try {
      const results = await fileSystem.searchDirectory(rootPath, query);
      return { ok: true, results };
    } catch (err) {
      return { ok: false, results: [], error: err instanceof Error ? err.message : 'Search failed.' };
    }
  });

  ipcMain.handle('files:metadata', async (_event, payload) => {
    const filePath = payload?.path;
    if (!filePath || typeof filePath !== 'string') return { ok: false, error: 'Invalid path.' };
    return await metadataProvider.getMetadata(filePath);
  });

  // ── File Actions (MEGA BATCH 43): Move Marked to… / Copy Marked to… ──
  // Renderer sends selected paths + a destination chosen through the trusted
  // native folder dialog. All validation lives in fileActions.cjs (DI-testable):
  // absolute/existing/writable destination, absolute/existing-file sources,
  // no move-into-self, no overwrite and no auto-rename (existing destination =>
  // honest per-item CONFLICT). Partial success is never collapsed into "Success".
  ipcMain.handle('fileActions:moveTo', async (_event, payload) => {
    const sources = Array.isArray(payload?.sources) ? payload.sources.filter((p) => typeof p === 'string') : [];
    return fileActions.moveTo(sources, payload?.destDir);
  });

  ipcMain.handle('fileActions:copyTo', async (_event, payload) => {
    const sources = Array.isArray(payload?.sources) ? payload.sources.filter((p) => typeof p === 'string') : [];
    return fileActions.copyTo(sources, payload?.destDir);
  });

  // ── Duplicate Analysis IPC ──

  // MB46 P14/P5: application-owned job registry + persistent scan history.
  // MB48: job metadata is persisted (bounded, atomic, corruption-aware) so
  // terminal/interrupted jobs survive an application restart. Results stay
  // in-memory; a running-at-close job is reconstructed as `interrupted`.
  const jobStateStore = createJobState({
    filePath: process.env.ARCHIVEMASTER_JOB_STATE_PATH || path.join(app.getPath('userData'), 'job-state.json'),
  });
  let lastJobStateSave = 0;
  const persistJobs = ({ statusChanged, entries }) => {
    const now = Date.now();
    // Persist immediately on status transitions (incl. create); throttle the
    // high-frequency progress updates to at most one write per 2 seconds.
    if (!statusChanged && now - lastJobStateSave < 2000) return;
    try {
      jobStateStore.save(entries);
      lastJobStateSave = now;
    } catch (e) {
      logWarn('Job state write failed', e);
    }
  };
  const jobRegistry = createRegistry({ persist: persistJobs });
  const scanHistoryStore = createScanHistory({
    filePath: process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH || path.join(app.getPath('userData'), 'scan-history.json'),
  });

  // MB52 — Project Database Registry: references `.archive` files (never a
  // second copy of every record). Idempotent, atomic, corruption-aware,
  // restart-safe. Global Search reads through this registry.
  const projectRegistry = createProjectRegistry({
    storePath: process.env.ARCHIVEMASTER_PROJECT_REGISTRY_PATH || path.join(app.getPath('userData'), 'project-registry.json'),
  });

  // MB52/53 — read-only archive search helpers.
  const archiveSearch = require('./archiveSearch.cjs');

  // Reconstruct persisted job metadata at startup. Jobs that were running when
  // the app closed are honestly marked `interrupted` (never completed, never
  // auto-resumed) and recorded into the user-facing scan history.
  {
    const persisted = jobStateStore.load();
    if (persisted.length > 0) {
      const interrupted = jobRegistry.rehydrate(persisted);
      try {
        jobStateStore.save(jobRegistry.toPersistable());
      } catch (e) {
        logWarn('Job state re-save failed', e);
      }
      for (const job of interrupted) {
        try {
          scanHistoryStore.add({
            id: job.id,
            type: job.type,
            status: 'interrupted',
            startedAt: job.createdAt,
            finishedAt: job.interruptedAt || Date.now(),
            counters: { ...job.counters },
            meta: { ...job.meta },
            error: 'Interrupted by application restart. Results were not persisted.',
          });
        } catch (e) {
          logWarn('Interrupted scan-history write failed', e);
        }
      }
    }
  }

  ipcMain.handle('jobs:list', async () => {
    try {
      return { ok: true, jobs: jobRegistry.list() };
    } catch (error) {
      return { ok: false, jobs: [], error: error instanceof Error ? error.message : 'Failed to list jobs.' };
    }
  });

  ipcMain.handle('jobs:get', async (_event, payload) => {
    const id = payload && typeof payload.id === 'string' ? payload.id : '';
    const job = id ? jobRegistry.get(id) : null;
    if (!job) return { ok: false, error: 'Job not found.' };
    return { ok: true, job: { ...job, result: job.result ?? null, resultAvailable: job.result !== null } };
  });

  ipcMain.handle('scanHistory:list', async () => {
    try {
      return { ok: true, entries: scanHistoryStore.list() };
    } catch (error) {
      return { ok: false, entries: [], error: error instanceof Error ? error.message : 'Failed to list scan history.' };
    }
  });

  ipcMain.handle('scanHistory:clear', async () => {
    try {
      return scanHistoryStore.clear();
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Failed to clear scan history.' };
    }
  });

  ipcMain.handle('files:duplicates', async (_event, payload) => {
    const paths = Array.isArray(payload?.paths) && payload.paths.length > 0
      ? payload.paths.filter((p) => typeof p === 'string')
      : (typeof payload?.path === 'string' ? [payload.path] : []);
    const type = payload?.type || 'exact';
    const options = payload?.options || {};
    if (paths.length === 0) return { ok: false, groups: [], errors: [], status: 'failed', cancelled: false, hasErrors: true, error: 'Invalid path.' };
    // MB43: the Ignore List is injected by MAIN as a cheap pre-hash filter —
    // the renderer never supplies it and cannot influence what analysis
    // excludes. An empty list is a no-op (analysis unchanged for those users).
    const ignoreListCopy = await ignoreList.loadList(settingsPath);
    if (ignoreListCopy.length > 0) {
      options.ignorePaths = ignoreList.toLookup(ignoreListCopy);
    }
    // Main-authoritative root safety (MEGA BATCH 39): every analysis root must be
    // an absolute path. The engine additionally prunes exact/nested duplicates so
    // a selected tree is never scanned twice. Unreadable roots surface through the
    // engine's per-root error collection (status partial) as before.
    if (paths.some((p) => !path.isAbsolute(p))) {
      return { ok: false, groups: [], errors: [], status: 'failed', cancelled: false, hasErrors: true, error: 'Analysis roots must be absolute paths.' };
    }
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const ctx = { aborted: false };
    activeDuplicateAnalysis = ctx;
    // MB46 P14: the operation is registered as an application job (stable jobId)
    // so the renderer can reconnect after navigation and the finished operation
    // is persisted to scan history. Concurrency stays single-active-analysis.
    const job = jobRegistry.createJob({ type: 'duplicate-analysis', meta: { roots: paths } });
    // Progress is throttled so thousands of per-file events never flood IPC.
    let lastSent = 0;
    const throttled = (data) => {
      jobRegistry.update(job.id, { phase: data && data.phase, counters: {
        current: typeof data.current === 'number' ? data.current : undefined,
        total: typeof data.total === 'number' ? data.total : undefined,
        scanned: typeof data.scanned === 'number' ? data.scanned : undefined,
        groups: typeof data.groups === 'number' ? data.groups : undefined,
      } });
      const now = Date.now();
      if (now - lastSent < 100 && !['complete'].includes(data.phase)) return;
      lastSent = now;
      if (win && !win.isDestroyed()) win.webContents.send('files:duplicate:progress', data);
    };
    try {
      const result = type === 'similar'
        ? await duplicateEngine.analyzeImageSimilarity(paths, throttled, () => ctx.aborted, options)
        : type === 'all'
        ? await duplicateEngine.analyzeAll(paths, throttled, () => ctx.aborted, options)
        : await duplicateEngine.analyzeDuplicates(paths, throttled, () => ctx.aborted, options);
      const cancelled = !!result && (result.cancelled === true || result.status === 'cancelled');
      const failed = !!result && result.hasErrors === true && !cancelled;
      jobRegistry.update(job.id, {
        status: cancelled ? 'cancelled' : failed ? 'failed' : 'completed',
        result: result || null,
        counters: {
          totalFiles: typeof result.totalFiles === 'number' ? result.totalFiles : undefined,
          groups: Array.isArray(result.groups) ? result.groups.length : undefined,
          errors: Array.isArray(result.errors) ? result.errors.length : undefined,
        },
      });
      scanHistoryStore.add({
        id: job.id,
        type: 'duplicate-analysis',
        status: cancelled ? 'cancelled' : failed ? 'failed' : 'completed',
        startedAt: job.createdAt,
        finishedAt: Date.now(),
        counters: {
          totalFiles: typeof result.totalFiles === 'number' ? result.totalFiles : undefined,
          groups: Array.isArray(result.groups) ? result.groups.length : undefined,
          errors: Array.isArray(result.errors) ? result.errors.length : undefined,
        },
        meta: { roots: paths },
        ...(failed && Array.isArray(result.errors) && result.errors.length > 0 ? { error: `${result.errors.length} file(s) could not be read.` } : {}),
      });
      jobRegistry.prune();
      return { ...result, jobId: job.id };
    } catch (error) {
      jobRegistry.update(job.id, { status: 'failed', error: error instanceof Error ? error.message : 'Execution failed.' });
      scanHistoryStore.add({
        id: job.id,
        type: 'duplicate-analysis',
        status: 'failed',
        startedAt: job.createdAt,
        finishedAt: Date.now(),
        error: error instanceof Error ? error.message : 'Execution failed.',
        meta: { roots: paths },
      });
      jobRegistry.prune();
      throw error;
    } finally {
      if (activeDuplicateAnalysis === ctx) activeDuplicateAnalysis = null;
    }
  });

  ipcMain.handle('files:duplicates:cancel', async () => {
    if (activeDuplicateAnalysis) {
      activeDuplicateAnalysis.aborted = true;
      return { ok: true };
    }
    return { ok: false };
  });

  // ── Comparison workspace ──

  const MAX_COMPARISON_TEXT_BYTES = 512 * 1024; // 512 KB — sufficient for text diff of typical files

  ipcMain.handle('files:readText', async (_event, payload) => {
    const filePath = payload?.path;
    if (!filePath || typeof filePath !== 'string') return { ok: false, error: 'Invalid path.' };
    try {
      const st = await fs.stat(filePath);
      if (!st.isFile()) return { ok: false, error: 'Not a file.' };
      if (st.size > MAX_COMPARISON_TEXT_BYTES) return { ok: false, error: `File exceeds maximum size (${Math.round(MAX_COMPARISON_TEXT_BYTES / 1024)} KB).` };
      const content = await fs.readFile(filePath, 'utf8');
      return { ok: true, content };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Cannot read file.' };
    }
  });

  ipcMain.handle('files:dataUrl', async (_event, payload) => {
    const filePath = payload?.path;
    if (!filePath || typeof filePath !== 'string') return { ok: false, dataUrl: '', error: 'Invalid path.' };
    try {
      const st = await fs.stat(filePath);
      if (!st.isFile()) return { ok: false, dataUrl: '', error: 'Not a file.' };
      const buf = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const mimeMap = {
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
        '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
        '.bmp': 'image/bmp', '.pdf': 'application/pdf',
      };
      const mime = mimeMap[ext] || 'application/octet-stream';
      return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
    } catch (err) {
      return { ok: false, dataUrl: '', error: err instanceof Error ? err.message : 'Cannot read file.' };
    }
  });

  // WIC in-memory preview for ComparisonWorkspace (reuses same helper as Catalog Viewer)
  ipcMain.handle('files:wicPreview', async (_event, payload) => {
    const filePath = payload?.path;
    const width = Math.max(16, Math.min(2000, Number(payload?.width) || 320));
    const height = Math.max(16, Math.min(2000, Number(payload?.height) || 240));
    const quality = Math.max(1, Math.min(100, Number(payload?.quality) || 90));
    if (!filePath || typeof filePath !== 'string') return { ok: false, error: 'Invalid path.' };
    try {
      const st = await fs.stat(filePath);
      if (!st.isFile()) return { ok: false, error: 'Not a file.' };
      const buf = await wicImageProvider.getJpegThumbnail(filePath, width, height, quality);
      return { ok: true, dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}` };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Preview failed.' };
    }
  });

  ipcMain.handle('path:validate', async (_event, payload) => {
    const p = payload?.path;
    if (!p || typeof p !== 'string') return { ok: false, error: 'Invalid path.' };
    try { await fs.stat(p); return { ok: true }; } catch { return { ok: false, error: 'Path does not exist.' }; }
  });

  // ── Plan ──

  ipcMain.handle('plan:build', async (_event, payload) => {
    const scanId = payload?.scanId;
    const options = payload?.options || {};
    if (!scanId || !scanDatabases.has(scanId)) {
      throw new Error('No scan data available. Scan a source folder first.');
    }

    const entry = scanDatabases.get(scanId);
    let files = entry.files;
    if (!files) {
      const text = await fs.readFile(entry.dbPath, 'utf8');
      files = JSON.parse(text);
      entry.files = files;
    }

    const duplicateExclusions = duplicateEngine.collectDuplicateExclusions(entry.duplicateGroups || []);
    const removedPaths = new Set(duplicateExclusions.keys());
    const uniqueFiles = files.filter((f) => !removedPaths.has(f.path));

    const destinations = Array.isArray(payload.destinations)
      ? payload.destinations
      : (Array.isArray(options.destinations) ? options.destinations : (entry.destinations || []));

    const plan = planEngine.buildArchivePlan({
      files: uniqueFiles,
      profileKey: payload.profileKey,
      profileSizeGb: payload.profileSizeGb,
      destinations,
      options: {
        ...options,
        destinations,
        sourceRoots: Array.isArray(payload.sourceFolders) ? payload.sourceFolders : [],
      },
      duplicateCount: removedPaths.size,
    });

    const planId = `plan_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    planDatabases.set(planId, plan);

    return {
      planId,
      profileLabel: plan.profileLabel,
      rawCapacityGb: plan.rawCapacityGb,
      effectiveCapacityGb: plan.effectiveCapacityGb,
      effectiveCapacityBytes: plan.effectiveCapacityBytes,
      totalFiles: plan.totalFiles,
      totalBytes: plan.totalBytes,
      formattedTotalSize: plan.formattedTotalSize,
      generateThumbnails: plan.generateThumbnails,
      thumbnailQuality: plan.thumbnailQuality,
      estimatedThumbnailBytes: plan.estimatedThumbnailBytes,
      projectedTotalBytes: plan.projectedTotalBytes,
      duplicateCount: plan.duplicateCount,
      excludedCount: plan.excludedCount || 0,
      oversizedFiles: plan.oversizedFiles || [],
      destinations: plan.destinations || [],
      distributionFeasible: plan.distributionFeasible ?? true,
      conditions: plan.conditions,
      unallocatedFiles: (plan.unallocatedFiles || []).map((f) => ({ name: f.name, sizeBytes: f.sizeBytes, path: f.path })),
      unallocatedBytes: plan.unallocatedBytes || 0,
      discs: plan.discs.map((d) => ({
        id: d.id,
        label: d.label,
        destinationId: d.destinationId,
        destinationPath: d.destinationPath,
        filesCount: d.files.length,
        totalBytes: d.totalBytes,
        estimatedThumbnailBytes: d.estimatedThumbnailBytes || 0,
        projectedTotalBytes: d.projectedTotalBytes || d.totalBytes,
        formattedSize: d.formattedSize,
        allocationMode: d.allocationMode || 'STANDARD',
        configuredCapacity: d.configuredCapacity || null,
        effectiveCapacity: d.effectiveCapacity || null,
        requiredCapacity: d.requiredCapacity || null,
        warning: d.warning || false,
      })),
      preview: planEngine.previewTree(uniqueFiles, options.organizeBy, options.customExtensions),
    };
  });

  // MB50.08 — Pre-Build Validation & Conflict Resolution
  ipcMain.handle('preBuild:validate', async (_event, payload) => {
    const plan = payload?.plan || (payload?.planId ? planDatabases.get(payload.planId) : null);
    return await preBuildValidation.validatePreBuild({
      plan,
      sourceFolders: payload?.sourceFolders,
      destinations: payload?.destinations,
      projectId: payload?.projectId,
      safetyMarginPercent: payload?.safetyMarginPercent,
      customSizeBytes: payload?.customSizeBytes,
      checkHashes: payload?.checkHashes,
      duplicateGroups: payload?.duplicateGroups,
    });
  });

  // MB50.10 — Dynamic Destination Change Management
  ipcMain.handle('destination:evaluateChange', async (_event, payload) => {
    const destination = payload?.destination || (payload?.path ? { path: payload.path } : payload?.newPath ? { path: payload.newPath } : payload);
    return await destinationChange.evaluateDestinationAvailability(destination, {
      projectId: payload?.projectId,
      safetyMarginPercent: payload?.safetyMarginPercent ?? payload?.options?.safetyMargin,
      customSizeBytes: payload?.customSizeBytes,
      requiredBytes: payload?.requiredBytes ?? payload?.unwrittenBytes,
    });
  });

  ipcMain.handle('destination:detectStateChanges', async (_event, payload) => {
    const destinations = Array.isArray(payload) ? payload : payload?.destinations;
    const previousDestinations = payload?.previousDestinations;
    const options = payload?.options;
    return await destinationChange.detectDestinationStateChanges(
      destinations,
      previousDestinations,
      options
    );
  });

  ipcMain.handle('destination:replanUnwritten', async (_event, payload) => {
    const plan = payload?.plan || payload?.originalPlan || (payload?.planId ? planDatabases.get(payload.planId) : null);
    const completedFiles = payload?.completedFiles || payload?.completedState?.completedFiles;
    const destinations = payload?.destinations || payload?.newDestinations;
    return destinationChange.replanUnwrittenWork({
      plan,
      completedFiles,
      destinations,
      options: payload?.options,
    });
  });

  ipcMain.handle('destination:replace', async (_event, payload) => {
    const plan = payload?.plan || payload?.originalPlan || (payload?.planId ? planDatabases.get(payload.planId) : null);
    const oldDestinationId = payload?.oldDestinationId || payload?.targetDestinationId;
    const newDestination = payload?.newDestination || (payload?.newPath ? { path: payload.newPath } : null);
    const completedFiles = payload?.completedFiles || payload?.completedState?.completedFiles;
    const allDestinations = payload?.allDestinations || payload?.currentDestinations;
    return await destinationChange.replaceDestination({
      plan,
      oldDestinationId,
      newDestination,
      completedFiles,
      allDestinations,
      options: payload?.options,
      projectId: payload?.projectId,
    });
  });

  // ── MB50.11 Build Persistence & Resume ──

  ipcMain.handle('persistence:getState', async (_event, payload) => {
    try {
      const state = await buildPersistence.loadState(payload?.statePath);
      return { ok: true, state };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  ipcMain.handle('persistence:evaluateResume', async (_event, payload) => {
    try {
      const result = await buildPersistence.evaluateResumeEligibility(payload);
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  ipcMain.handle('persistence:listResumable', async (_event, payload) => {
    try {
      const builds = await buildPersistence.listResumableBuilds(payload?.searchRoots);
      return { ok: true, builds };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  ipcMain.handle('persistence:discardState', async (_event, payload) => {
    try {
      await buildPersistence.removeState(payload?.statePath);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  // ── MB50.12 Post-Build Physical Verification ──

  ipcMain.handle('postBuild:verify', async (_event, payload) => {
    try {
      const plan = payload?.plan || (payload?.planId ? planDatabases.get(payload.planId) : null);
      const result = await postBuildVerification.verifyPostBuild({ ...payload, ...(plan ? { plan } : {}) });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  // ── MB50.13 Reconciliation Engine ──

  ipcMain.handle('reconciliation:reconcile', async (_event, payload) => {
    try {
      const plan = payload?.plan || (payload?.planId ? planDatabases.get(payload.planId) : null);
      const result = await reconciliation.reconcileArchiveState({ ...payload, ...(plan ? { plan } : {}) });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  ipcMain.handle('reconciliation:syncPersistence', async (_event, payload) => {
    try {
      const result = await reconciliation.synchronizePersistenceWithPhysicalState(payload);
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  // ── MB50.14 Final .archive Closure ──

  ipcMain.handle('closure:evaluateEligibility', async (_event, payload) => {
    try {
      const plan = payload?.plan || (payload?.planId ? planDatabases.get(payload.planId) : null);
      const result = await finalClosure.evaluateFinalClosureEligibility({ ...payload, ...(plan ? { plan } : {}) });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  ipcMain.handle('closure:closeArchive', async (_event, payload) => {
    try {
      const plan = payload?.plan || (payload?.planId ? planDatabases.get(payload.planId) : null);
      const result = await finalClosure.closeArchive({ ...payload, ...(plan ? { plan } : {}) });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  // ── MB50.16 Final Audit Engine ──

  ipcMain.handle('audit:runFinalAudit', async (_event, payload) => {
    try {
      const result = await finalAudit.runFinalAudit(payload);
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  ipcMain.handle('audit:evaluateFinalAudit', async (_event, payload) => {
    try {
      const result = await finalAudit.evaluateFinalAudit(payload);
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  // ── Disk Check ──

  ipcMain.handle('disk:checkSpace', async (_event, payload) => {
    const targetPath = payload?.path;
    if (!targetPath || typeof targetPath !== 'string') {
      return { ok: false, availableBytes: 0, error: 'Invalid path.' };
    }
    try {
      const stat = await fs.stat(targetPath);
      if (!stat.isDirectory()) {
        return { ok: false, availableBytes: 0, error: 'Path is not a directory.' };
      }
      const s = statfsSync(targetPath);
      const freeSpace = s.bavail * s.bsize;
      logDebug(`Disk space check for ${targetPath}: ${formatBytes(freeSpace)} free`);
      return { ok: true, availableBytes: freeSpace };
    } catch (error) {
      logError(`Disk check failed for ${targetPath}`, error);
      return { ok: false, availableBytes: 0, error: error instanceof Error ? error.message : 'Disk check failed.' };
    }
  });

  // MB50 — destination capacity inspection (main-process authority; renderer
  // never mutates anything here). Applies the mandatory 5% free-space reserve.
  ipcMain.handle('destination:inspect', async (_event, payload) => {
    const dir = payload?.path;
    const result = await destinationCapacity.inspectDestination(dir, {
      customSizeBytes: destinationManager.customSizeToBytes(payload?.customSize, payload?.customSizeUnit),
      safetyMarginPercent: destinationManager.safeMargin(payload?.safetyMarginPercent),
    });
    if (!result.ok) {
      return { ok: false, error: result.error || 'Destination inspection failed.' };
    }
    return {
      ok: true,
      totalBytes: result.totalBytes,
      freeBytes: result.freeBytes,
      reservedBytes: result.reservedBytes,
      safeUsableBytes: result.safeUsableBytes,
      usableBytes: result.usableBytes,
      customSizeBytes: result.customSizeBytes,
      safetyMarginPercent: result.safetyMarginPercent,
      fsType: result.fsType,
      fsTypeLabel: result.fsTypeLabel,
      root: result.root,
    };
  });

  // MB50.02-A — Destination Manager authoritative registration inspection:
  // validates path → physical identity (mediaIdentity) → capacity + Custom Size +
  // Safety Margin → usable capacity, and (when a projectId is supplied) rejects a
  // destination that belongs to ANOTHER ArchiveMaster project.
  ipcMain.handle('destination:manager:inspect', async (_event, payload) => {
    const inspection = await destinationManager.inspectDestinationRegistration({
      path: payload?.path,
      customSize: payload?.customSize,
      customSizeUnit: payload?.customSizeUnit,
      safetyMarginPercent: payload?.safetyMarginPercent,
    });
    if (!inspection.ok) {
      return { ok: false, error: inspection.error, stage: inspection.stage };
    }
    const ownership = await destinationManager.checkDestinationProjectOwnership(
      inspection.registration.path,
      typeof payload?.projectId === 'string' && payload.projectId ? payload.projectId : null,
    );
    if (!ownership.ok) {
      return { ok: false, error: ownership.error, registration: inspection.registration };
    }
    return { ok: true, registration: inspection.registration };
  });

  // MB51 — offline media status (read-only; renderer never mutates anything).
  ipcMain.handle('index:mediaStatus', async (_event, payload) => {
    const indexPath = payload?.indexPath;
    const mediaId = payload?.mediaId;
    if (typeof indexPath !== 'string' || indexPath.length === 0 || typeof mediaId !== 'string') {
      return { ok: false, status: 'UNKNOWN', error: 'Invalid index/media identity.' };
    }
    try {
      const index = await archiveIndex.loadIndex(indexPath);
      const result = archiveIndex.mediaStatus(index, mediaId);
      return {
        ok: true,
        status: result.status,
        media: result.media || null,
        actualMediaId: result.actualMediaId,
      };
    } catch (err) {
      return { ok: false, status: 'UNKNOWN', error: err instanceof Error ? err.message : 'Index read failed.' };
    }
  });

  // MB51 — offline-capable file location lookup foundation (read-only).
  ipcMain.handle('index:lookupFile', async (_event, payload) => {
    const indexPath = payload?.indexPath;
    const sha256 = payload?.sha256;
    if (typeof indexPath !== 'string' || indexPath.length === 0 || typeof sha256 !== 'string') {
      return { ok: false, error: 'Invalid index path or identity.' };
    }
    try {
      const index = await archiveIndex.loadIndex(indexPath);
      const found = archiveIndex.lookupFile(index, sha256);
      return {
        ok: true,
        found: found.map((f) => ({
          projectName: f.project ? f.project.projectName : null,
          discLabel: f.disc ? f.disc.label : null,
          mediaId: f.media ? f.media.mediaId : null,
          volumeLabel: f.media ? f.media.volumeLabel : null,
          fileName: f.file ? f.file.name : null,
          location: f.location,
          accessible: f.accessible,
          mediaStatus: f.mediaStatus,
        })),
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Index read failed.' };
    }
  });

  // ── MB52/53 — Project Database Registry + Global Search (READ-ONLY) ──

  function findArchiveInDirectory(dir) {
    const names = readdirSync(dir);
    const archive = names.find((n) => n.toLowerCase().endsWith('.archive'));
    return archive ? path.join(dir, archive) : null;
  }

  function sanitizeIndexForRenderer(index) {
    const discs = (index.discs || []).map((d) => ({ number: d.number, label: d.label, destinationPath: d.destinationPath, mediaId: d.mediaId, fileCount: d.fileCount, totalBytes: d.totalBytes }));
    const media = (index.media || []).map((m) => ({ mediaId: m.mediaId, root: m.root, volumeLabel: m.volumeLabel, fsTypeLabel: m.fsTypeLabel, identityReliability: m.identityReliability, discs: m.discs || [], capacityBytes: m.capacityBytes }));
    const statuses = new Map();
    for (const m of media) {
      const st = archiveIndex.mediaStatus(index, m.mediaId);
      statuses.set(m.mediaId, st.status);
    }
    return {
      schemaVersion: index.schemaVersion,
      indexVersion: index.indexVersion,
      indexHash: index.indexHash,
      project: index.project,
      discs,
      media,
      log: Array.isArray(index.log) ? index.log : [],
      sync: index.sync || null,
      mediaStatuses: Object.fromEntries(statuses),
    };
  }

  // MB54 audit — append a real project event to a project's .archive log
  // (scan started/completed, plan generated, destination changed, etc.).
  ipcMain.handle('index:log', async (_event, payload) => {
    const indexPath = payload?.indexPath;
    const event = payload?.event;
    if (typeof indexPath !== 'string' || indexPath.length === 0 || !event || typeof event !== 'object') {
      return { ok: false, error: 'Invalid index path or event.' };
    }
    try {
      const index = await archiveIndex.loadIndex(indexPath);
      archiveIndex.appendLog(index, event);
      const rootPath = path.dirname(indexPath);
      const baseName = index.project.projectBaseName || path.basename(rootPath);
      const firstDisc = Array.isArray(index.discs) && index.discs[0] ? index.discs[0].label : null;
      const disc1Path = firstDisc ? path.join(rootPath, `${baseName} - ${firstDisc}`) : null;
      await archiveIndex.writeIndexCopies({
        index,
        rootPath,
        disc1Path,
        projectName: index.project.projectName || baseName,
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Log write failed.' };
    }
  });

  // Registry: list registered project databases (availability re-validated).
  ipcMain.handle('registry:list', async () => {
    const projects = projectRegistry.refresh();
    const out = [];
    for (const p of projects) {
      let entry = { ...p, status: 'registered' };
      if (p.availability === 'available') {
        try {
          const index = await archiveIndex.loadIndex(p.indexPath);
          entry.schemaVersion = index.schemaVersion;
          entry.projectStatus = index.project.status || entry.projectStatus;
          entry.status = 'ok';
        } catch {
          entry.status = 'invalid';
          entry.availability = 'unavailable';
        }
      } else {
        entry.status = 'unavailable';
      }
      out.push(entry);
    }
    // MB54 — database-size warning threshold (main-authoritative; 500 MB default,
    // env override for physical testing only).
    const warningThresholdBytes = Number(process.env.ARCHIVEMASTER_DB_WARNING_THRESHOLD_BYTES) || (500 * 1024 * 1024);
    const totalSizeBytes = out.reduce((s, p) => s + (p.sizeBytes || 0), 0);
    return { ok: true, projects: out, totalSizeBytes, warningThresholdBytes };
  });

  // Registry: explicitly add an existing project database (user action; no
  // automatic recursive drive scanning). Finds the `.archive` in the chosen
  // directory and validates it before registering.
  ipcMain.handle('registry:add', async (_event, payload) => {
    const dir = payload?.path;
    if (typeof dir !== 'string' || dir.length === 0) return { ok: false, error: 'Invalid directory.' };
    let archivePath;
    try {
      const st = await fs.stat(dir);
      if (!st.isDirectory()) return { ok: false, error: 'Not a directory.' };
      archivePath = findArchiveInDirectory(dir);
      if (!archivePath) return { ok: false, error: 'No ArchiveMaster project database (.archive) was found in this folder.' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Cannot read the folder.' };
    }
    let index;
    try {
      index = await archiveIndex.loadIndex(archivePath);
    } catch (err) {
      return { ok: false, error: `The .archive file is not a valid ArchiveMaster project database: ${err instanceof Error ? err.message : 'invalid'}` };
    }
    const project = projectRegistry.register({
      indexPath: archivePath,
      projectId: index.project.projectId || null,
      projectName: index.project.projectName || path.basename(dir),
      schemaVersion: index.schemaVersion,
      projectStatus: index.project.status || 'unknown',
      sizeBytes: (await fs.stat(archivePath)).size,
    });
    return { ok: true, project: project };
  });

  ipcMain.handle('registry:remove', async (_event, payload) => {
    const indexPath = payload?.indexPath;
    if (typeof indexPath !== 'string') return { ok: false, error: 'Invalid index path.' };
    projectRegistry.unregister(indexPath);
    return { ok: true };
  });

  // Single-project search (Catalog Viewer): search/filter a project's `.archive`.
  ipcMain.handle('index:search', async (_event, payload) => {
    const indexPath = payload?.indexPath;
    const filters = payload?.filters || {};
    if (typeof indexPath !== 'string' || indexPath.length === 0) {
      return { ok: false, error: 'Invalid index path.' };
    }
    let index;
    try {
      index = await archiveIndex.loadIndex(indexPath);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Index read failed.' };
    }
    const matches = archiveSearch.filterCatalogFiles({ records: index.files, ...filters });
    const results = matches.map((file) => {
      const r = archiveSearch.enrichResult(index, file);
      const st = archiveIndex.mediaStatus(index, file.mediaId);
      r.mediaStatus = st.status;
      r.accessible = st.status === 'CONNECTED';
      r.indexPath = indexPath;
      return r;
    });
    results.sort((a, b) => String(a.file.name || '').localeCompare(String(b.file.name || '')));
    return { ok: true, meta: sanitizeIndexForRenderer(index), results, count: results.length };
  });

  // Global search across ALL registered project databases (offline-capable).
  ipcMain.handle('search:global', async (_event, payload) => {
    const filters = payload?.filters || {};
    const projects = projectRegistry.refresh();
    const results = [];
    const projectErrors = [];
    const loaded = [];
    for (const p of projects) {
      if (p.availability !== 'available') {
        projectErrors.push({ projectName: p.projectName, indexPath: p.indexPath, status: 'unavailable' });
        continue;
      }
      try {
        const index = await archiveIndex.loadIndex(p.indexPath);
        loaded.push({ index, projectEntry: p });
      } catch (err) {
        projectErrors.push({ projectName: p.projectName, indexPath: p.indexPath, status: 'invalid', error: err instanceof Error ? err.message : 'invalid' });
      }
    }
    for (const { index, projectEntry } of loaded) {
      if (filters && typeof filters.projectName === 'string' && filters.projectName.length > 0) {
        const pn = String(index.project && index.project.projectName || projectEntry.projectName || '');
        if (pn.toLowerCase() !== filters.projectName.trim().toLowerCase()) continue;
      }
      const matches = archiveSearch.filterCatalogFiles({ records: index.files, ...filters });
      for (const file of matches) {
        const r = archiveSearch.enrichResult(index, file);
        const st = archiveIndex.mediaStatus(index, file.mediaId);
        r.mediaStatus = st.status;
        r.accessible = st.status === 'CONNECTED';
        r.registry = { projectName: projectEntry.projectName, availability: 'available' };
        r.indexPath = projectEntry.indexPath;
        results.push(r);
      }
    }
    if (filters && typeof filters.status === 'string' && filters.status.length > 0) {
      const want = filters.status.toLowerCase();
      const keep = results.filter((r) => (want === 'connected' ? r.mediaStatus === 'CONNECTED' : want === 'offline' ? r.mediaStatus !== 'CONNECTED' : true));
      results.length = 0;
      results.push(...keep);
    }
    results.sort((a, b) => String(a.projectName || '').localeCompare(String(b.projectName || '')) || String(a.file.name || '').localeCompare(String(b.file.name || '')));
    return { ok: true, results, projectErrors, count: results.length };
  });

  // Validated open of a search/catalog result. Main-process authority: media
  // must be CONNECTED, the resolved path must exist, and (when the index has a
  // SHA-256 and verifyHash is requested) the content hash must match the index.
  ipcMain.handle('index:open', async (_event, payload) => {
    const indexPath = payload?.indexPath;
    const sha256 = payload?.sha256;
    const verifyHash = !!payload?.verifyHash;
    if (typeof indexPath !== 'string' || indexPath.length === 0) {
      return { ok: false, error: 'Invalid index path.' };
    }
    let index;
    try {
      index = await archiveIndex.loadIndex(indexPath);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Index read failed.' };
    }
    const found = archiveIndex.lookupFile(index, sha256);
    const target = found[0];
    if (!target) return { ok: false, error: 'File not found in the project index.' };
    const st = archiveIndex.mediaStatus(index, target.file.mediaId);
    const offlineInfo = {
      offline: true,
      fileName: target.file.name,
      mediaId: target.media ? target.media.mediaId : null,
      mediaName: target.media ? (target.media.volumeLabel || target.media.root || target.media.mediaId) : 'unknown media',
      discLabel: target.disc ? target.disc.label : null,
      expectedLocation: target.location || (target.file.archivedRelPath || ''),
    };
    if (st.status !== 'CONNECTED') {
      return { ok: false, error: `File is offline. Media required: ${offlineInfo.mediaName}. Disc: ${offlineInfo.discLabel || 'unknown'}.`, offline: offlineInfo };
    }
    if (!target.location) return { ok: false, error: 'Archive location could not be resolved.' };
    const exists = existsSync(target.location);
    if (!exists) {
      return { ok: false, error: 'The archived file is not present at the indexed location (media may be offline or changed).', offline: offlineInfo };
    }
    if (verifyHash && target.file.sha256) {
      let actual = null;
      try { actual = await computeSha256(target.location); } catch { /* ignore */ }
      if (actual && actual !== target.file.sha256) {
        return { ok: false, error: 'The file at the indexed location does not match the archive identity. Not opening blindly.' };
      }
    }
    const opened = await openValidatedPath(target.location);
    return opened.ok
      ? { ok: true }
      : { ok: false, error: opened.error || 'Could not open the file.' };
  });

  async function openValidatedPath(targetPath) {
    const openError = fileActions.validateOpenTarget(targetPath);
    if (openError) return { ok: false, error: openError };
    try {
      await shell.openPath(targetPath);
      return { ok: true };
    } catch (error) {
      logError(`Failed to open path: ${targetPath}`, error);
      return { ok: false, error: error instanceof Error ? error.message : 'Open failed.' };
    }
  }

  // ── Build ──

  // MB50/51 — shared build helpers.

  // Continuation offset: the number of discs already archived. Uses the
  // persisted resume state when present, otherwise the caller-provided value.
  function getStartDiscIndex(active) {
    if (active && active.plan && Array.isArray(active.plan.discs)) {
      const labels = (active.plan.discs || []).map((d) => d.label);
      const fromOptions = typeof active.options?.discStartIndex === 'number' && active.options.discStartIndex >= 0
        ? Math.min(active.options.discStartIndex, labels.length) : 0;
      const fromState = typeof active.stateDiscStart === 'number' && active.stateDiscStart >= 0
        ? Math.min(active.stateDiscStart, labels.length) : 0;
      return Math.max(fromOptions, fromState);
    }
    return 0;
  }

  // Re-inspect the destination's live capacity and update the guard state. The
  // write loop calls this after every disc so the reserve is continuously
  // respected (free space can shrink from external writes too). MB50.02-A: the
  // per-destination Custom Size + Safety Margin (options.destinationCapacity)
  // are applied here — this is the AUTHORITATIVE WRITE CAPACITY, not the plan.
  async function refreshDestinationState(active) {
    if (!active || !active.outputPath) return;
    const insp = await destinationCapacity.inspectDestination(active.outputPath, active.capacityOpts || {});
    if (insp.ok) {
      active.destination = {
        safeUsableBytes: insp.safeUsableBytes,
        usableBytes: insp.usableBytes,
        totalBytes: insp.totalBytes,
        freeBytes: insp.freeBytes,
        reservedBytes: insp.reservedBytes,
        customSizeBytes: insp.customSizeBytes,
        safetyMarginPercent: insp.safetyMarginPercent,
        root: insp.root,
        fsType: insp.fsType,
        fsTypeLabel: insp.fsTypeLabel,
      };
    }
  }

  // MB51 — build/maintain the canonical .archive index for the current build.
  // Reuses the existing SHA-256 authority (file.sha256) and the plan's source
  // metadata. Writes BOTH copies (project root + Disc_1) with an identical body.
  async function buildIndexWriter(active) {
    if (active.indexWriter) return active.indexWriter;
    const projectName = typeof active.options.projectName === 'string' ? active.options.projectName : path.basename(active.outputPath);
    const baseName = path.basename(active.outputPath);
    const rootPath = active.indexRootPath || active.outputPath;
    const firstDiscLabel = active.plan && Array.isArray(active.plan.discs) && active.plan.discs[0] ? active.plan.discs[0].label : null;
    const disc1Path = active.indexDisc1Path || (firstDiscLabel ? path.join(rootPath, `${baseName} - ${firstDiscLabel}`) : null);
    const archiveName = archiveIndex.archiveFileName(projectName);
    // MB50/51 — the canonical index must survive a continuation: load the
    // existing index from the project home (if any) and keep extending it,
    // never rebuilding from scratch (which would lose prior media/disc records).
    let index = null;
    try {
      const existing = await archiveIndex.loadIndex(path.join(rootPath, archiveName));
      if (existing && (!active.options.projectId || existing.project.projectId === active.options.projectId)) {
        index = existing;
        logInfo(`Canonical index loaded for continuation: ${archiveName} (${index.files.length} file records)`);
      }
    } catch { /* no prior index → create fresh */ }
    if (!index) {
      index = archiveIndex.createIndex({
        projectId: typeof active.options.projectId === 'string' ? active.options.projectId : null,
        projectName,
        createdAt: typeof active.options.createdAt === 'string' ? active.options.createdAt : new Date().toISOString(),
        projectBaseName: baseName,
      });
    }
    archiveIndex.setProjectLastStatePath(index, active.statePath);
    const writer = {
      index,
      baseName,
      projectName,
      rootPath,
      disc1Path,
      touched: new Set(),
    };
    active.indexWriter = writer;
    return writer;
  }

  async function writeIndex(active) {
    const writer = await buildIndexWriter(active);
    // MB50.02-A — record the ACTIVE destination snapshot (physical identity +
    // capacity + Custom Size + Safety Margin + usable) in the canonical index so
    // the project database reflects the physical truth, not just UI state.
    const media = mediaIdentity.inspectMedia(active.outputPath);
    const dst = active.destination || {};
    archiveIndex.upsertDestination(writer.index, {
      id: typeof active.options?.destinationId === 'string' ? active.options.destinationId : null,
      path: active.outputPath,
      mediaId: media.ok ? media.mediaId : null,
      identityReliability: media.ok ? media.identityReliability : 'root-path-only',
      volumeLabel: media.ok ? media.volumeLabel : null,
      fsTypeLabel: media.ok ? media.fsTypeLabel : null,
      device: media.ok ? media.device : null,
      totalBytes: dst.totalBytes,
      freeBytes: dst.freeBytes,
      reservedBytes: dst.reservedBytes,
      customSizeBytes: dst.customSizeBytes,
      safetyMarginPercent: dst.safetyMarginPercent,
      usableBytes: dst.usableBytes,
      status: active.needsNewDestination ? 'full' : 'active',
    });
    // MB54 audit — flush any pending project-log events into the canonical index
    // (real events only; never fabricated). Survives save/close/restart.
    if (active.pendingLogs && active.pendingLogs.length > 0) {
      for (const ev of active.pendingLogs) archiveIndex.appendLog(writer.index, ev);
      active.pendingLogs = [];
    }
    const res = await archiveIndex.writeIndexCopies({
      index: writer.index,
      rootPath: writer.rootPath,
      disc1Path: writer.disc1Path,
      projectName: writer.projectName,
    });
    if (res.errors && res.errors.length > 0) {
      logWarn(`Archive index write warnings: ${res.errors.join('; ')}`);
    }
    // MB52 — keep the project database registry in sync whenever the canonical
    // index is written (idempotent). The registry references the root copy.
    if (res.rootWritten) {
      try {
        const archivePath = path.join(writer.rootPath, archiveIndex.archiveFileName(writer.projectName));
        const st = await fs.stat(archivePath);
        projectRegistry.register({
          indexPath: archivePath,
          projectId: writer.index.project.projectId || null,
          projectName: writer.index.project.projectName || writer.projectName,
          schemaVersion: writer.index.schemaVersion,
          projectStatus: writer.index.project.status || 'in-progress',
          sizeBytes: st.size,
        });
      } catch (e) {
        logWarn(`Project registry update failed: ${e instanceof Error ? e.message : 'unknown'}`);
      }
    }
    return res;
  }

  // MB54 audit — queue a real project-log event for the next index flush.
  function activeLog(active, event) {
    if (!active) return;
    if (!Array.isArray(active.pendingLogs)) active.pendingLogs = [];
    active.pendingLogs.push(event);
  }

  ipcMain.handle('build:start', async (_event, payload) => {
    const planId = payload?.planId;
    const options = payload?.options || {};
    const outputPath = options.outputPath;
    const forceFresh = !!options.forceFresh;

    if (!outputPath || typeof outputPath !== 'string') {
      throw new Error('Invalid build output path.');
    }

    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    if (!win) throw new Error('Window not available.');

    const statePath = options.statePath || path.join(outputPath, '.archive-state.json');

    // MB50 — multi-media continuation: the renderer may point at the PRIOR
    // destination's state file so the build resumes (skipping already archived
    // discs) even though the destination/outputPath changed.
    const continuationStatePath = typeof options.continuationStatePath === 'string' && options.continuationStatePath.length > 0
      ? options.continuationStatePath
      : null;

    let plan = null;
    let copied = new Set();
    let resumed = false;
    let buildId = null;
    let restoredErrors = [];
    let stateDiscStart = 0;
    let stateIndexRoot = null;
    let stateIndexDisc1 = null;

    const requestedPlan = planDatabases.get(planId) || null;

    if (!forceFresh) {
      // MB50 — a continuation points at the prior destination's state; the
      // current destination's state file may not exist yet.
      const resumeSource = continuationStatePath || statePath;
      let state = null;
      try {
        const text = await fs.readFile(resumeSource, 'utf8');
        state = JSON.parse(text);
        stateDiscStart = (state && typeof state.discStartIndex === 'number' && state.discStartIndex >= 0) ? state.discStartIndex : 0;
        stateIndexRoot = state && typeof state.indexRootPath === 'string' && state.indexRootPath.length > 0 ? state.indexRootPath : null;
        stateIndexDisc1 = state && typeof state.indexDisc1Path === 'string' && state.indexDisc1Path.length > 0 ? state.indexDisc1Path : null;
      } catch {
        // Sem estado válido → build novo.
      }
      if (state && typeof state === 'object') {
        const verdict = evaluateResume({ state, outputPath, requestedPlan, expectedProjectId: options.projectId, allowOutputPathChange: !!continuationStatePath });
        if (!verdict.allowed) {
          logWarn(`Build resume rejected for ${resumeSource}: ${verdict.reason}`);
          if (requestedPlan && state.plan) {
            // Diagnostic: sample the exact signature differences (size/modifiedAt/sha256)
            // so false "source changed" reports can be traced to their root field.
            try {
              const diff = diffSourceFiles(state.plan, requestedPlan);
              const collect = (plan) => (plan && Array.isArray(plan.discs) ? plan.discs.flatMap((d) => (d && Array.isArray(d.files) ? d.files : [])) : []);
              const toSig = (f) => `${f.path} :: size=${f.sizeBytes ?? 'null'} modifiedAt=${f.modifiedAt ?? 'null'} sha256=${f.sha256 ?? 'null'}`;
              const prev = new Map(collect(state.plan).map((f) => [f.path, f]));
              const nextMap = new Map(collect(requestedPlan).map((f) => [f.path, f]));
              const samples = [];
              for (const [p, pf] of prev) {
                if (nextMap.has(p) && toSig(pf) !== toSig(nextMap.get(p))) {
                  samples.push(`  ${toSig(pf)}\n  -> ${toSig(nextMap.get(p))}`);
                  if (samples.length >= 3) break;
                }
              }
              logWarn(`Resume diff diagnostic @${statePath}: ${JSON.stringify(diff)}; sample:\n${samples.join('\n')}`);
            } catch (e) { /* diagnostic only */ }
          }
          throw new Error(`Cannot resume previous build: ${verdict.reason}`);
        }
        if (state.plan) {
          plan = state.plan;
          copied = new Set(Array.isArray(state.copied) ? state.copied : []);
          resumed = true;
          buildId = state.buildId;
          restoredErrors = Array.isArray(state.errors) ? [...state.errors] : [];
          logInfo(`Build resuming from state: ${resumeSource}, ${copied.size} files already copied, discStartIndex=${stateDiscStart}, ${restoredErrors.length} prior errors restored`);
        }
      }
    }

    if (!plan) {
      plan = requestedPlan;
      if (!plan) {
        throw new Error('Invalid build plan. Build the archive plan first.');
      }
      buildId = `build_${crypto.randomBytes(16).toString('hex')}`;
      logInfo(`Build starting fresh: outputPath=${outputPath}, ${plan.discs.length} discs, ${plan.totalFiles || 0} files`);
    }
    const baseName = path.basename(outputPath);

    const allFiles = plan.discs.flatMap((d) => d.files || []);
    const missingFiles = [];
    for (const file of allFiles) {
      if (!file) continue;
      if (!file.path || !path.isAbsolute(file.path)) {
        missingFiles.push(file.name || 'unknown');
        continue;
      }
      if (!(await checkAccess(file.path, FS_CONSTANTS.R_OK))) {
        missingFiles.push(file.name || file.path);
      }
    }

    if (missingFiles.length > 0) {
      throw new Error(
        `Cannot start build: ${missingFiles.length} file(s) are missing or not scanned from a real source folder. Please scan a folder first. Missing: ${missingFiles.slice(0, 5).join(', ')}${missingFiles.length > 5 ? '...' : ''}`
      );
    }

    // Guard: a single data file larger than the effective DISC capacity can never
    // fit on one disc (unless allocated as an oversized single file disc).
    const effectiveBytes = plan.effectiveCapacityBytes || 0;
    if (effectiveBytes > 0) {
      for (const disc of plan.discs || []) {
        if (disc.allocationMode === 'OVERSIZED_SINGLE_FILE') {
          continue; // Authorized dedicated oversized disc
        }
        if (disc.totalBytes > effectiveBytes && disc.files && disc.files.length > 0) {
          const big = disc.files.find((f) => f && typeof f.sizeBytes === 'number' && f.sizeBytes > effectiveBytes);
          if (big) {
            const capText = formatBytes(effectiveBytes);
            const fileText = `${big.name} (${formatBytes(big.sizeBytes)})`;
            throw new Error(
              `${fileText} is larger than the effective DISC capacity of ${capText}. Increase Custom Size or use a larger DISC capacity.`
            );
          }
        }
      }
    }

    // MB50.08 / MB50.09 — Mandatory Pre-Build Validation Gate
    // Zero physical writes or directory mutations if validation reports canProceed === false
    const fallbackDestPath = options.destFolder || (existsSync(outputPath) ? outputPath : path.dirname(outputPath));
    const effectiveDestinations = (Array.isArray(options.destinations) && options.destinations.length > 0)
      ? options.destinations
      : [{ id: options.destinationId || 'dest_1', path: fallbackDestPath }];

    const validation = await preBuildValidation.validatePreBuild({
      plan,
      sourceFolders: (Array.isArray(options.sourceFolders) && options.sourceFolders.length > 0) ? options.sourceFolders : [],
      destinations: effectiveDestinations,
      projectId: options.projectId,
      safetyMarginPercent: destinationManager.safeMargin(options.destinationCapacity?.safetyMarginPercent ?? options.safetyMargin),
      customSizeBytes: options.customSizeBytes,
      checkHashes: options.verifyAfterCopy,
    });

    if (!validation.canProceed || validation.blockingCount > 0) {
      const blockingConflicts = validation.conflicts.filter((c) => c.severity === 'BLOCKING');
      const msg = blockingConflicts.map((c) => `[${c.category.toUpperCase()}] ${c.message}`).join('; ');
      throw new Error(`Pre-build validation failed (${validation.blockingCount} blocking conflict(s)): ${msg}`);
    }

    // MB50 — destination capacity inspection + pre-write guard. The destination
    // must be able to safely hold the NEXT disc while retaining the mandatory
    // reserve. Inspected once here (main-process authority); re-verified
    // continuously during the write loop (per-disc guard below).
    // MB50.02-A: options.destinationCapacity (per-destination Custom Size +
    // Safety Margin) is applied here — the AUTHORITATIVE WRITE CAPACITY.
    // Capacity is NEVER sufficient when safeUsableBytes <= 0.
    await fs.mkdir(outputPath, { recursive: true });
    // MB50.02-C — single source of truth for the authoritative write capacity:
    // the Safety Margin is supplied by the SYSTEM (Archive Configuration), never
    // a per-destination configuration. No per-destination Custom Size cap exists.
    const capacityOpts = {
      safetyMarginPercent: destinationManager.safeMargin(options.destinationCapacity?.safetyMarginPercent),
    };
    const destinationInspect = await destinationCapacity.inspectDestination(outputPath, capacityOpts);
    let destination = null;
    let needsNewDestination = false;
    if (destinationInspect.ok) {
      destination = {
        safeUsableBytes: destinationInspect.safeUsableBytes,
        usableBytes: destinationInspect.usableBytes,
        totalBytes: destinationInspect.totalBytes,
        freeBytes: destinationInspect.freeBytes,
        reservedBytes: destinationInspect.reservedBytes,
        customSizeBytes: destinationInspect.customSizeBytes,
        safetyMarginPercent: destinationInspect.safetyMarginPercent,
        root: destinationInspect.root,
        fsType: destinationInspect.fsType,
        fsTypeLabel: destinationInspect.fsTypeLabel,
      };
      if (destination.safeUsableBytes <= 0) {
        throw new Error(
          'The destination has no safe capacity remaining (it must retain at least the configured Safety Margin). Select another destination to continue.'
        );
      }
    } else {
      // A destination we cannot inspect must not be written to blindly.
      throw new Error(destinationInspect.error || 'Cannot inspect destination capacity. Select a valid destination folder.');
    }

    const active = { buildId, outputPath, canceled: false, paused: false, errors: restoredErrors, options, plan, statePath, copied, currentDisc: '', currentFile: '', thumbnailMetrics: { thumbnailCount: 0, actualThumbnailBytes: 0, thumbnailGenerationDurationMs: 0, thumbnailCacheHits: 0, discActualBytes: {}, currentDiscLabel: '' }, destination: null, capacityOpts, needsNewDestination: false, destinationLimitReached: false, indexWriter: null, stateDiscStart: 0, writtenDiscCount: 0, indexRootPath: null, indexDisc1Path: null, writtenBytesThisDest: 0, pendingLogs: [] };

    active.destination = destination;
    // MB51 — canonical copies live in the project home (first destination).
    active.indexRootPath = stateIndexRoot || (resumed && options.indexRootPath ? options.indexRootPath : null);
    active.indexDisc1Path = stateIndexDisc1 || (resumed && options.indexDisc1Path ? options.indexDisc1Path : null);
    // Ensure the very next unarchived disc fits; otherwise the project must move
    // to another destination. Writes never start on a destination that cannot
    // hold the next disc safely.
    if (!resumed) {
      const discStart = getStartDiscIndex(active);
      if (!destinationCapacity.nextDiscFits(plan, discStart, destination.safeUsableBytes)) {
        needsNewDestination = true;
      }
    }
    active.needsNewDestination = needsNewDestination;
    active.stateDiscStart = stateDiscStart;
    active.writtenDiscCount = stateDiscStart;
    activeBuilds.set(buildId, active);

    const send = (event, data) => {
      if (!win.isDestroyed()) {
        win.webContents.send(event, { buildId, ...data });
      }
    };

    const totalFiles = plan.totalFiles || 0;
    let cumulativeCopied = resumed ? copied.size : 0;
    const startTime = Date.now();

    const sourceFingerprint = computeSourceFingerprint(plan);
    const planFingerprint = computePlanFingerprint(plan);

    const writeState = async () => {
      await persistBuildState({
        statePath,
        content: JSON.stringify(serializeBuildState({
          buildId,
          outputPath,
          projectId: typeof options.projectId === 'string' ? options.projectId : null,
          projectName: typeof options.projectName === 'string' ? options.projectName : null,
          plan,
          copied,
          errors: active.errors,
          paused: active.paused,
          sourceFingerprint,
          planFingerprint,
          discStartIndex: active.writtenDiscCount > 0 ? active.writtenDiscCount : getStartDiscIndex(active),
          indexRootPath: active.indexRootPath || outputPath,
          indexDisc1Path: active.indexDisc1Path,
        })),
      });
    };
    active.writeState = writeState;

    // 14.9: bounded batch checkpoint — every N completed files the canonical
    // state is flushed (atomic temp+rename). The 3s timer below remains as a
    // safety net; this makes power-loss windows file-bounded instead of
    // time-bounded. Fire-and-forget: persistBuildState serializes writes.
    let filesSinceCheckpoint = 0;
    const checkpointIfDue = () => {
      filesSinceCheckpoint += 1;
      if (filesSinceCheckpoint >= 25) {
        filesSinceCheckpoint = 0;
        void writeState().catch((err) => logWarn('Checkpoint write failed', err));
      }
    };
    active.checkpointIfDue = checkpointIfDue;

    const sendProgress = () => {
      const percent = totalFiles > 0 ? Math.min(99, Math.round((cumulativeCopied / totalFiles) * 100)) : 0;
      const etaSeconds = percent > 0 ? Math.round(((Date.now() - startTime) / percent) * (100 - percent) / 1000) : undefined;
      send('build:progress', {
        status: 'running',
        percent,
        etaSeconds,
        currentStepName: 'Copying files',
        currentDisc: active.currentDisc,
        currentFile: active.currentFile,
        filesCopied: cumulativeCopied,
        totalFiles,
        errors: active.errors,
        task: { stepName: 'Copying files', discLabel: active.currentDisc, fileName: active.currentFile, filesCopied: cumulativeCopied, totalFiles },
      });
    };

    send('build:progress', {
      status: 'started',
      percent: 0,
      currentStepName: resumed ? 'Resuming build' : 'Preparing',
      currentDisc: '',
      filesCopied: resumed ? copied.size : 0,
      totalFiles,
      resumed,
      skippedCount: resumed ? copied.size : 0,
    });

    activeLog(active, {
      type: resumed ? 'build-resumed' : 'build-started',
      severity: 'info',
      message: resumed ? `Build resumed (${copied.size} files already copied).` : `Build started (${plan.discs.length} discs, ${totalFiles} files).`,
      meta: { buildId, resumed, discs: plan.discs.length, totalFiles },
    });

    (async () => {
      try {
        const discLabels = [];
        const errors = active.errors;

        await fs.mkdir(outputPath, { recursive: true });

        const stateTimer = setInterval(() => { void writeState().catch((err) => logWarn('Failed to write build state', err)); }, 3000);
        const progressTimer = setInterval(() => { if (active.currentFile) sendProgress(); }, 500);

        const clearTimers = () => {
          clearInterval(stateTimer);
          clearInterval(progressTimer);
        };

        const shouldStop = () => {
          const st = activeBuilds.get(buildId);
          return !st || st.canceled;
        };

        const waitIfPaused = async () => {
          while (true) {
            const st = activeBuilds.get(buildId);
            if (!st || st.canceled) return false;
            if (!st.paused) return true;
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
        };

        const copyOne = async (file, discPath, discLabel) => {
          if (!(await waitIfPaused())) return { stopped: true };
          const sanitizedRelative = (file.destPath || file.name)
            .split(/[\\/]+/)
            .filter((part) => part && part !== '.' && part !== '..');
          const destFile = path.join(discPath, ...sanitizedRelative);
          const destDir = path.dirname(destFile);
          active.currentDisc = discLabel;
          active.currentFile = file.name;

          const resolvedDestFile = path.resolve(destFile);
          const resolvedDiscPath = path.resolve(discPath);
          if (!resolvedDestFile.startsWith(resolvedDiscPath)) {
            const msg = `Destination path escapes disc root: ${destFile}`;
            logError(msg);
            errors.push({ file: file.path, error: msg, code: 'DESTINATION_WRITE_FAILURE' });
            cumulativeCopied += 1;
            return { skipped: false };
          }

          // Verify source exists and is intact (Read-Only Safety)
          let srcStat;
          try {
            srcStat = await fs.stat(file.path);
          } catch (err) {
            const msg = `Source file missing or inaccessible: ${file.path}`;
            logError(msg);
            errors.push({ file: file.path, error: msg, code: 'SOURCE_READ_FAILURE' });
            send('build:progress', { status: 'running', warning: msg, currentDisc: discLabel });
            cumulativeCopied += 1;
            return { skipped: false };
          }

          if (typeof file.sizeBytes === 'number' && srcStat.size !== file.sizeBytes) {
            const msg = `Source file modified after scan: ${file.path} (size ${srcStat.size} vs ${file.sizeBytes} planned)`;
            logError(msg);
            errors.push({ file: file.path, error: msg, code: 'SOURCE_MODIFIED_AFTER_SCAN' });
            send('build:progress', { status: 'running', warning: msg, currentDisc: discLabel });
            cumulativeCopied += 1;
            return { skipped: false };
          }

          // Safe Collision & Idempotency Evaluation
          if (existsSync(destFile)) {
            try {
              const destStat = await fs.stat(destFile);
              if (destStat.size === file.sizeBytes) {
                let matching = true;
                if (file.sha256) {
                  const destHash = await computeSha256(destFile);
                  if (destHash.toLowerCase() !== file.sha256.toLowerCase()) {
                    matching = false;
                  }
                }
                if (matching) {
                  copied.add(destFile);
                  return { skipped: true };
                }
              }
              // Content differs: BLOCKING collision!
              const msg = `Destination file collision: existing file has different content (${destFile})`;
              logError(msg);
              errors.push({ file: file.path, error: msg, code: 'FILE_COLLISION' });
              send('build:progress', { status: 'running', warning: msg, currentDisc: discLabel });
              cumulativeCopied += 1;
              return { skipped: false };
            } catch (e) {
              const msg = `Failed to inspect existing destination file: ${destFile}`;
              errors.push({ file: file.path, error: msg, code: 'FILE_COLLISION' });
              cumulativeCopied += 1;
              return { skipped: false };
            }
          }

          // Ensure destination directory is valid and exists
          try {
            if (existsSync(destDir)) {
              const st = await fs.stat(destDir);
              if (!st.isDirectory()) {
                const msg = `Destination path is occupied by a non-directory file: ${destDir}`;
                logError(msg);
                errors.push({ file: file.path, error: msg, code: 'DESTINATION_WRITE_FAILURE' });
                send('build:progress', { status: 'running', warning: msg, currentDisc: discLabel });
                cumulativeCopied += 1;
                return { skipped: false };
              }
            }
            await fs.mkdir(destDir, { recursive: true });
          } catch (dirErr) {
            const msg = `Failed to create destination directory ${destDir}: ${dirErr.message}`;
            logError(msg);
            errors.push({ file: file.path, error: msg, code: 'DESTINATION_WRITE_FAILURE' });
            send('build:progress', { status: 'running', warning: msg, currentDisc: discLabel });
            cumulativeCopied += 1;
            return { skipped: false };
          }

          let copyError = null;
          try {
            await copyFileAtomically(file.path, destFile);
          } catch (err) {
            copyError = err;
          }

          let expectedHash = file.sha256;
          let actualHash = null;
          let verifyError = null;
          if (!copyError && options.verifyAfterCopy) {
            if (!expectedHash) {
              try {
                // Compute the source hash locally WITHOUT mutating the shared plan
                // object. Mutating `file.sha256` would diverge the persisted plan
                // from the `sourceFingerprint` it claims to represent and would
                // produce phantom "Changed: N" counts on a later resume. The computed
                // hash is recorded on the ARCHIVE INDEX record instead (via
                // active.computedHashes), not on the plan/state.
                expectedHash = await computeSha256(file.path);
                active.computedHashes = active.computedHashes || new Map();
                active.computedHashes.set(file.path, expectedHash);
              } catch (err) {
                verifyError = err;
              }
            }
            if (!verifyError) {
              try {
                actualHash = await computeSha256(destFile);
              } catch (err) {
                verifyError = err;
              }
            }
          }

          const outcome = decideCopyOutcome({
            copySucceeded: !copyError,
            verifyEnabled: options.verifyAfterCopy,
            // Workspace correction: use the expected hash copyOne actually
            // resolved — the scan-time hash when present, otherwise the freshly
            // computed source hash. The scan only hashes files whose size occurs
            // more than once, so unique-size files carry file.sha256 === null;
            // passing file.sha256 made every such copy report a false
            // "Hash mismatch" even though the archived copy is byte-identical.
            // A genuine content mismatch remains detectable.
            expectedHash,
            actualHash,
            verifyError,
          });

          if (!outcome.verified) {
            if (copyError) {
              const message = copyError instanceof Error ? copyError.message : 'Copy failed';
              logError(`Copy failed: ${file.path} -> ${destFile}`, copyError);
              errors.push({ file: file.path, error: message });
              send('build:progress', { status: 'running', warning: `Failed to copy ${file.name}: ${message}`, currentDisc: discLabel });
            } else if (verifyError) {
              const message = verifyError instanceof Error ? verifyError.message : 'Verify failed';
              logError(`Verify failed for ${destFile}`, verifyError);
              errors.push({ file: file.path, error: message });
              send('build:progress', { status: 'running', warning: `Verify failed for ${file.name}: ${message}`, currentDisc: discLabel });
            } else {
              const msg = `Hash mismatch: ${file.name}`;
              logWarn(msg);
              errors.push({ file: file.path, error: msg });
              send('build:progress', { status: 'running', warning: msg, currentDisc: discLabel });
            }
            cumulativeCopied += 1;
            return { skipped: false };
          }

          try {
            await restoreFileTimestamps(file.path, destFile);
          } catch (metadataError) {
            const message = metadataError instanceof Error ? metadataError.message : 'Metadata restoration failed';
            errors.push({ file: file.path, error: message });
            send('build:progress', { status: 'running', warning: `Metadata restoration failed for ${file.name}: ${message}`, currentDisc: discLabel });
            return { skipped: false };
          }

          copied.add(destFile);
          cumulativeCopied += 1;
          checkpointIfDue();
          return { skipped: false };
        };

        for (let i = 0; i < plan.discs.length; i++) {
          if (shouldStop()) {
            try { await writeState(); } catch { /* best effort on cancel */ }
            clearTimers();
            activeLog(active, { type: 'build-cancelled', severity: 'warn', message: `Build cancelled (${cumulativeCopied} of ${totalFiles} files copied).`, meta: { buildId } });
            logInfo(`Build canceled: ${buildId}`);
            send('build:progress', { status: 'canceled', percent: 0, currentStepName: 'Canceled', currentDisc: '', filesCopied: cumulativeCopied, totalFiles, errors });
            activeBuilds.delete(buildId);
            return;
          }

          const disc = plan.discs[i];

          // MB50 — multi-media continuation: discs already archived on a
          // previous destination are never re-written. Numbering continues
          // (plan labels are stable); only discs at/after the start index run.
          const startIdx = getStartDiscIndex(active);
          if (i < startIdx) {
            discLabels.push(disc.label);
            continue;
          }

          // MB50 — per-disc capacity guard (continuous, not a one-time check).
          // Re-inspect the live destination so the 5% reserve is respected even
          // if free space shrank from external writes since the build started.
          await refreshDestinationState(active);
          const safe = active.destination ? active.destination.safeUsableBytes : 0;
          const discCost = destinationCapacity.discCostBytes(disc, plan, options);
          const writtenThisDest = Number(active.writtenBytesThisDest) || 0;
          if (safe <= 0 || writtenThisDest + discCost > safe) {
            active.destinationLimitReached = true;
            active.needsNewDestination = true;
            // Stop safely BEFORE writing this disc: no partial write, no corrupt
            // project, no false completion. Completed discs remain preserved.
            logInfo(`Destination capacity limit reached before ${disc.label}; pausing project safely for another destination.`);
            activeLog(active, { type: 'build-interrupted', severity: 'warn', message: `Destination capacity limit reached before ${disc.label}. Project safely paused; select another destination to continue.`, meta: { discLabel: disc.label, writtenDiscs: active.writtenDiscCount } });
            try { await writeState(); } catch { /* best effort */ }
            clearTimers();
            send('build:progress', {
              status: 'needs-new-destination',
              currentStepName: 'Destination capacity limit reached',
              currentDisc: disc.label,
              filesCopied: cumulativeCopied,
              totalFiles,
              errors,
              discs: discLabels,
              destination: active.destination || null,
              destinationLimitReached: true,
              message: 'Destination capacity limit reached. The project is safely paused. Connect/select another destination to continue.',
            });
            activeBuilds.delete(buildId);
            return;
          }

          discLabels.push(disc.label);
          let discDestRoot = outputPath;
          if (plan.destinationAllocations && Array.isArray(plan.destinationAllocations)) {
            const alloc = plan.destinationAllocations.find((a) => a.discs && a.discs.includes(disc.label));
            if (alloc && alloc.destinationPath) {
              discDestRoot = alloc.destinationPath;
            }
          }
          const discFolderName = disc.label ? `${baseName} - ${disc.label}` : disc.label;
          const discPath = path.join(discDestRoot, discFolderName);
          await fs.mkdir(discPath, { recursive: true });
          activeLog(active, { type: 'disc-started', severity: 'info', message: `Disc ${disc.label} started (${disc.files.length} files).`, meta: { discLabel: disc.label, files: disc.files.length } });
          logInfo(`Building disc ${i + 1}/${plan.discs.length}: ${disc.label} (${disc.files.length} files)`);

          const tasks = disc.files.map((file) => () => copyOne(file, discPath, disc.label));
          await runPool(tasks, options.parallelCopies || 4);

          // MB50 — a disc is fully archived once its copy set is decided.
          active.writtenDiscCount = Math.max(active.writtenDiscCount, i + 1);
          active.writtenBytesThisDest = (Number(active.writtenBytesThisDest) || 0) + destinationCapacity.discCostBytes(disc, plan, options);
          activeLog(active, { type: 'disc-completed', severity: 'info', message: `Disc ${disc.label} completed.`, meta: { discLabel: disc.label, files: disc.files.length } });

          // MB51 — after the disc's files are copied, update the canonical
          // .archive index (Disc_1 copy lives in the project home's Disc_1).
          try {
            const writer = await buildIndexWriter(active);
            const mediaRec = mediaIdentity.inspectMedia(outputPath);
            const discMediaId = mediaRec.ok ? mediaRec.mediaId : null;
            const discRec = {
              number: i + 1,
              label: disc.label,
              destinationPath: outputPath,
              mediaId: discMediaId,
              fileCount: disc.files.length,
              totalBytes: disc.totalBytes,
            };
            archiveIndex.upsertDisc(writer.index, discRec);
            if (mediaRec.ok) {
              archiveIndex.upsertMedia(writer.index, {
                mediaId: mediaRec.mediaId,
                root: mediaRec.root,
                volumeLabel: mediaRec.volumeLabel,
                fsType: mediaRec.fsType,
                fsTypeLabel: mediaRec.fsTypeLabel,
                device: mediaRec.device,
                identityReliability: mediaRec.identityReliability,
                capacityBytes: mediaRec.capacityBytes,
                discs: writer.index.discs.filter((d) => d.mediaId === mediaRec.mediaId).map((d) => d.number),
              });
            }
            for (const file of disc.files) {
              archiveIndex.upsertFile(writer.index, {
                sha256: file.sha256 || (active.computedHashes ? active.computedHashes.get(file.path) : null) || null,
                name: file.name,
                ext: file.ext,
                type: file.type,
                sizeBytes: file.sizeBytes,
                sourcePath: file.path,
                sourceRelPath: file.destPath || file.name,
                discNumber: i + 1,
                discLabel: disc.label,
                archivedRelPath: file.destPath || file.name,
                destinationPath: outputPath,
                mediaId: discMediaId,
                // MB52 — real source metadata from the scan (never fabricated).
                createdAt: typeof file.createdAt === 'string' && file.createdAt ? file.createdAt : null,
                modifiedAt: typeof file.modifiedAt === 'string' && file.modifiedAt ? file.modifiedAt : null,
                // Date-resolution audit trail: the resolved archival date and the
                // source that produced it (exif / creation / modified / null).
                archivedDate: typeof file.date === 'string' && file.date ? file.date : null,
                dateSource: typeof file.dateSourceUsed === 'string' && file.dateSourceUsed ? file.dateSourceUsed : null,
                // MB50.04 — auditable classification evidence carried from the scan.
                classification: file.classification === 'unknown' ? 'unknown' : 'classified',
                evidenceConflict: file.evidenceConflict === true,
                exifDate: typeof file.exifDate === 'string' && file.exifDate ? file.exifDate : null,
                filenameDate: typeof file.filenameDate === 'string' && file.filenameDate ? file.filenameDate : null,
                createdDate: typeof file.createdDate === 'string' && file.createdDate ? file.createdDate : null,
                modifiedDate: typeof file.modifiedDate === 'string' && file.modifiedDate ? file.modifiedDate : null,
                // MB50.02-A — day-part (split-day identifier) at file level; null
                // for whole (non-split) days. Populated by the day-splitting stage.
                dayPart: typeof file.dayPart === 'string' && file.dayPart ? file.dayPart : null,
                archivedAt: new Date().toISOString(),
              });
            }
            await writeIndex(active);
          } catch (idxErr) {
            logWarn(`Archive index update failed for ${disc.label}: ${idxErr instanceof Error ? idxErr.message : 'unknown'}`);
          }

          // 14.9: phase-boundary checkpoint — DISC copy set fully decided.
          try { await writeState(); } catch (err) { logWarn('Disc boundary checkpoint failed', err); }

          if (shouldStop()) {
            try { await writeState(); } catch { /* best effort on cancel */ }
            clearTimers();
            activeLog(active, { type: 'build-cancelled', severity: 'warn', message: `Build cancelled (${cumulativeCopied} of ${totalFiles} files copied).`, meta: { buildId } });
            logInfo(`Build canceled: ${buildId}`);
            send('build:progress', { status: 'canceled', percent: 0, currentStepName: 'Canceled', currentDisc: '', filesCopied: cumulativeCopied, totalFiles, errors });
            activeBuilds.delete(buildId);
            return;
          }

          if (options.generateCatalog) {
            send('build:progress', { status: 'running', currentStepName: 'Generating catalog', currentDisc: disc.label, filesCopied: cumulativeCopied, totalFiles, errors });
            const exifMap = new Map();
            if (options.includeExifInCatalog) {
              for (const file of disc.files) {
                if (file.type === 'image') {
                  try {
                    const exif = await extractExifCatalog(file.path);
                    if (exif) exifMap.set(file.path, exif);
                  } catch (err) {
                    logDebug(`EXIF catalog error for ${file.path}`, err);
                  }
                }
              }
            }
            const thumbnailMetrics = active.thumbnailMetrics;
            thumbnailMetrics.currentDiscLabel = disc.label;
            const catalog = await buildCatalogHtml(disc, i, exifMap, discPath, baseName, options, thumbnailMetrics);
            const catalogName = `Catalog ${baseName} - ${disc.label}.html`;
            await fs.writeFile(path.join(discPath, catalogName), catalog, 'utf8');
            logInfo(`Catalog generated for ${disc.label}`);
          }
        }

if (shouldStop()) {
            try { await writeState(); } catch { /* best effort on cancel */ }
            clearTimers();
            activeLog(active, { type: 'build-cancelled', severity: 'warn', message: `Build cancelled (${cumulativeCopied} of ${totalFiles} files copied).`, meta: { buildId } });
            logInfo(`Build canceled: ${buildId}`);
            send('build:progress', { status: 'canceled', percent: 0, currentStepName: 'Canceled', currentDisc: '', filesCopied: cumulativeCopied, totalFiles, errors });
            activeBuilds.delete(buildId);
            return;
          }

        if (options.generateCatalog && plan.discs.length > 0) {
          send('build:progress', { status: 'running', currentStepName: 'Generating master catalog', currentDisc: '', filesCopied: cumulativeCopied, totalFiles, errors });
          try { await writeState(); } catch { /* best effort phase checkpoint */ }
          try {
            const masterHtml = buildMasterCatalog({ projectName: baseName, discs: plan.discs, outputPath });
            await fs.writeFile(path.join(outputPath, `Catalog ${baseName}.html`), masterHtml, 'utf8');
            logInfo('Master catalog generated');
          } catch (e) {
            logError('Failed to generate master catalog', e);
            errors.push({ file: 'master-catalog', error: e instanceof Error ? e.message : 'Master catalog generation failed' });
          }
        }

        if (options.generateLabels) {
          send('build:progress', { status: 'running', currentStepName: 'Generating labels', currentDisc: '', filesCopied: cumulativeCopied, totalFiles, errors });
          try {
            await buildLabelsPdf(plan.discs, path.join(outputPath, 'labels.pdf'));
          } catch (labelError) {
            const message = labelError instanceof Error ? labelError.message : 'Labels failed';
            logError('Labels PDF generation failed', labelError);
            errors.push({ file: 'labels.pdf', error: message });
          }
        }

        // Capacity check — after thumbnail generation but before finalization
        for (const disc of plan.discs) {
          if (disc.allocationMode === 'OVERSIZED_SINGLE_FILE') {
            continue;
          }
          const actualThumbs = active.thumbnailMetrics.discActualBytes[disc.label] || 0;
          const overByData = disc.totalBytes > plan.effectiveCapacityBytes;
          if (disc.totalBytes + actualThumbs > plan.effectiveCapacityBytes) {
            const errorMsg = overByData
              ? `Disc ${disc.label} data (${formatBytes(disc.totalBytes)}) exceeds effective capacity (${formatBytes(plan.effectiveCapacityBytes)}). A file in this disc is larger than the DISC capacity. Increase Custom Size or use a larger DISC capacity.`
              : `Thumbnail storage exceeded capacity for ${disc.label}: ${formatBytes(disc.totalBytes + actualThumbs)} > ${formatBytes(plan.effectiveCapacityBytes)}. Adjust Custom Size or reduce thumbnail quality.`;
            logError(errorMsg);
            errors.push({ file: 'capacity-check', error: errorMsg });
            send('build:progress', { status: 'error', error: errorMsg, errors: active.errors });
            clearTimers();
            activeBuilds.delete(buildId);
            return;
          }
        }

        const finalization = await finalizeBuild({
          reconcile: async () => {
            send('build:progress', { status: 'running', currentStepName: 'Reconciling archive', currentDisc: '', filesCopied: cumulativeCopied, totalFiles, errors });
            return reconcile.reconcileArchive(plan, outputPath, baseName, { ...options, discStartIndex: getStartDiscIndex(active) });
          },
          buildReport: (finalErrors) => ({
            projectName: baseName,
            generatedAt: new Date().toISOString(),
            outputPath,
            totalFiles,
            filesCopied: cumulativeCopied,
            discs: discLabels,
            errors: finalErrors,
            options,
            resumed,
            thumbnailGenerationEnabled: options.generateThumbnails !== false,
            thumbnailQuality: options.thumbnailQuality || 20,
            estimatedThumbnailBytes: plan.estimatedThumbnailBytes || 0,
            actualThumbnailBytes: active.thumbnailMetrics.actualThumbnailBytes,
            thumbnailCount: active.thumbnailMetrics.thumbnailCount,
            thumbnailGenerationDurationMs: active.thumbnailMetrics.thumbnailGenerationDurationMs,
            averageThumbnailGenerationTimeMs: active.thumbnailMetrics.thumbnailCount > 0
              ? active.thumbnailMetrics.thumbnailGenerationDurationMs / active.thumbnailMetrics.thumbnailCount : 0,
            thumbnailCacheHits: active.thumbnailMetrics.thumbnailCacheHits,
            persistentWicWorkerUsed: options.generateThumbnails !== false,
            helperProcessesCreated: 1,
          }),
          writeReport: async (report) => {
            const reportName = getBuildReportFilename(baseName);
            await fs.writeFile(path.join(outputPath, reportName), JSON.stringify(report, null, 2), 'utf8');
            logInfo(`Build report written: ${reportName}`);
          },
          removeState: async () => {
            await fs.unlink(statePath);
            logInfo(`Build state removed after completion: ${statePath}`);
          },
          onPhase: (phase) => send('build:progress', { status: 'running', currentStepName: phase, currentDisc: '', filesCopied: cumulativeCopied, totalFiles, errors }),
          errors,
        });
        clearTimers();

        // MB51 / Workspace correction — the canonical index must reflect the
        // FINAL error state (including reconciliation errors added above), so a
        // build with unresolved integrity errors is never marked 'complete'.
        try {
          const writer = await buildIndexWriter(active);
          const fullyArchived = active.writtenDiscCount >= plan.discs.length;
          if (fullyArchived && errors.length === 0) {
            archiveIndex.setProjectStatus(writer.index, 'complete');
            activeLog(active, { type: 'build-completed', severity: 'info', message: `Build completed (${active.writtenDiscCount} of ${plan.discs.length} discs).`, meta: { discs: discLabels } });
          } else if (fullyArchived) {
            archiveIndex.setProjectStatus(writer.index, 'errors');
            activeLog(active, { type: 'build-completed-with-errors', severity: 'warn', message: `Build completed with ${errors.length} unresolved error(s). Project database marked 'errors'.`, meta: { discs: discLabels, errorCount: errors.length } });
          } else {
            archiveIndex.setProjectStatus(writer.index, 'in-progress');
            activeLog(active, { type: 'build-interrupted', severity: 'warn', message: `Build paused with ${active.writtenDiscCount} of ${plan.discs.length} discs archived.` });
          }
          await writeIndex(active);
        } catch (idxErr) {
          logWarn(`Archive index finalize failed: ${idxErr instanceof Error ? idxErr.message : 'unknown'}`);
        }

        logInfo(`Build ${finalization.success ? 'completed successfully' : 'completed with errors'} (${errors.length} errors)`);
        send('build:progress', {
          status: finalization.success ? 'complete' : 'error',
          percent: finalization.success ? 100 : 99,
          currentStepName: finalization.success ? 'Complete' : 'Completed with errors',
          currentDisc: '',
          filesCopied: cumulativeCopied,
          totalFiles,
          discs: discLabels,
          errors,
        });
        activeBuilds.delete(buildId);
      } catch (error) {
        logError('Build failed', error);
        activeLog(active, { type: 'build-failed', severity: 'error', message: `Build failed: ${error instanceof Error ? error.message : 'Build failed.'}`, meta: { buildId, writtenDiscs: active.writtenDiscCount } });
        try { await writeState(); } catch { /* ignore */ }
        try { await writeIndex(active); } catch { /* best effort log flush */ }
        send('build:progress', { status: 'error', error: error instanceof Error ? error.message : 'Build failed.', errors: active.errors });
        activeBuilds.delete(buildId);
      }
    })();

    return { buildId, resumed, skippedCount: resumed ? copied.size : 0 };
  });

  ipcMain.handle('build:cancel', async (_event, payload) => {
    const buildId = payload?.buildId;
    if (!buildId || !activeBuilds.has(buildId)) return { ok: false };
    activeBuilds.get(buildId).canceled = true;
    logInfo(`Build cancel requested: ${buildId}`);
    return { ok: true };
  });

  ipcMain.handle('build:pause', async (_event, payload) => {
    const buildId = payload?.buildId;
    if (!buildId || !activeBuilds.has(buildId)) return { ok: false };
    activeBuilds.get(buildId).paused = true;
    logInfo(`Build paused: ${buildId}`);
    return { ok: true };
  });

  ipcMain.handle('build:resume', async (_event, payload) => {
    const buildId = payload?.buildId;
    if (!buildId || !activeBuilds.has(buildId)) return { ok: false };
    activeBuilds.get(buildId).paused = false;
    logInfo(`Build resumed: ${buildId}`);
    return { ok: true };
  });

  ipcMain.handle('build:saveProgress', async (_event, payload) => {
    const buildId = payload?.buildId;
    if (!buildId || !activeBuilds.has(buildId)) return { ok: false };
    const state = activeBuilds.get(buildId);
    try {
      if (typeof state.writeState !== 'function') {
        logWarn(`No canonical writer available for build: ${buildId}`);
        return { ok: false, error: 'No canonical state writer available.' };
      }
      await state.writeState();
      logInfo(`Build progress saved: ${buildId}`);
      return { ok: true };
    } catch (error) {
      logError('Failed to save build progress', error);
      return { ok: false, error: error instanceof Error ? error.message : 'Save failed.' };
    }
  });

  // MB54 audit — REAL Windows clipboard file transfer (main-process authority).
  //
  // Copy/Cut write the actual Windows OS clipboard so the user can Ctrl+V in
  // File Explorer. The renderer never touches the OS clipboard directly.
  //
  // Primary mechanism: .NET OLE DataObject (SetFileDropList → CF_HDROP, plus
  // "Preferred DropEffect" = 1 copy / 2 move) via a bounded PowerShell call.
  // Fallback: Electron `clipboard.writeBuffer('FileNameW', ...)` (copy only).
  async function setWindowsFileClipboard(sources, action) {
    const paths = Array.isArray(sources) ? sources.filter((p) => typeof p === 'string') : [];
    if (paths.length === 0) return { ok: false, error: 'No files selected.' };
    // Validate every source: absolute + exists (main-process authority).
    for (const p of paths) {
      if (!path.isAbsolute(p)) return { ok: false, error: 'Only absolute paths can be placed on the clipboard.' };
      if (!existsSync(p)) return { ok: false, error: `File no longer exists: ${p}` };
    }
    // PowerShell OLE clipboard (real Explorer-compatible copy/cut).
    const effect = action === 'cut' ? 2 : 1;
    const ps = `
Add-Type -AssemblyName System.Windows.Forms
$paths = @(${paths.map((p) => `'${String(p).replace(/'/g, "''")}'`).join(', ')})
$d = New-Object System.Windows.Forms.DataObject
$files = New-Object System.Collections.Specialized.StringCollection
foreach ($p in $paths) { [void]$files.Add($p) }
$d.SetFileDropList($files)
$effect = [byte[]]@(${effect},0,0,0)
$ms = New-Object System.IO.MemoryStream(,$effect)
$d.SetData('Preferred DropEffect', $ms)
[System.Windows.Forms.Clipboard]::SetDataObject($d, $true)
`;
    const psResult = await new Promise((resolve) => {
      let child;
      try {
        child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true });
      } catch {
        resolve(false);
        return;
      }
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0));
      setTimeout(() => { try { child.kill(); } catch { /* ignore */ } resolve(false); }, 6000);
    });
    if (psResult) {
      logInfo(`Windows clipboard: ${action} ${paths.length} file(s) (OLE)`);
      return { ok: true, action, count: paths.length, mechanism: 'windows-ole' };
    }
    // Fallback: Electron FileNameW (copy semantics only).
    try {
      const buf = Buffer.from(paths.map((p) => `${p}\0`).join('') + '\0', 'utf16le');
      clipboard.writeBuffer('FileNameW', buf);
      logInfo(`Windows clipboard: ${action} ${paths.length} file(s) (electron fallback)`);
      return { ok: true, action, count: paths.length, mechanism: 'electron-fallback' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Clipboard write failed.' };
    }
  }

  ipcMain.handle('clipboard:setFiles', async (_event, payload) => {
    const sources = payload?.sources;
    const action = payload?.action === 'cut' ? 'cut' : 'copy';
    return setWindowsFileClipboard(sources, action);
  });

  // Read the current Windows clipboard file list (from ArchiveMaster or from
  // Windows Explorer). Returns sources + drop effect (1 = copy, 2 = move).
  ipcMain.handle('clipboard:getFiles', async () => {
    try {
      const formats = clipboard.availableFormats();
      const hasFileNameW = formats.some((f) => f.toLowerCase() === 'filenamew');
      let sources = [];
      if (hasFileNameW) {
        const buf = clipboard.readBuffer('FileNameW');
        if (buf && buf.length > 0) {
          const raw = buf.toString('utf16le');
          sources = raw.split('\0').filter((p) => p.length > 0 && path.isAbsolute(p));
        }
      }
      let effect = 1;
      if (formats.some((f) => f.toLowerCase() === 'preferred dropeffect')) {
        const eff = clipboard.readBuffer('Preferred DropEffect');
        if (eff && eff.length >= 4) effect = eff.readUInt32LE(0) === 2 ? 2 : 1;
      }
      return { ok: true, sources, effect };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Clipboard read failed.' };
    }
  });

  // MB43 hardening: shell:openPath must never be a blind pass-through. The
  // renderer may only open paths that exist on disk and are absolute — this
  // blocks relative paths, environment-expansion tricks and non-existent
  // targets. Both files AND directories are allowed (existing callers open
  // reports/logs/files and containing folders). shell is never exposed to the
  // renderer; this IPC is the single validated entry point.
  ipcMain.handle('shell:openPath', async (_event, payload) => {
    const targetPath = payload?.path;
    const openError = await fileActions.validateOpenTarget(targetPath);
    if (openError) return { ok: false, error: openError };
    try {
      await shell.openPath(targetPath);
      return { ok: true };
    } catch (error) {
      logError(`Failed to open path: ${targetPath}`, error);
      return { ok: false, error: error instanceof Error ? error.message : 'Open failed.' };
    }
  });

  ipcMain.handle('server:start', async (_event, payload) => {
    const rootPath = payload?.rootPath;
    if (!rootPath || typeof rootPath !== 'string') {
      return { ok: false, url: null, error: 'Invalid path.' };
    }
    try {
      const info = await getOrStartCatalogServer(rootPath);
      return { ok: true, url: info.url };
    } catch (error) {
      logError('Failed to start catalog server', error);
      return { ok: false, url: null, error: error instanceof Error ? error.message : 'Server start failed.' };
    }
  });

  ipcMain.handle('server:stop', async (_event, payload) => {
    const rootPath = payload?.rootPath;
    const info = catalogServers.get(rootPath);
    if (info) {
      try { info.server.close(); } catch { /* ignore */ }
      catalogServers.delete(rootPath);
      logInfo(`Catalog server stopped for ${rootPath}`);
    }
    return { ok: true };
  });

  ipcMain.handle('shell:openCatalog', async (_event, payload) => {
    const rootPath = payload?.rootPath;
    const rel = payload?.rel;
    if (!rootPath || typeof rootPath !== 'string') return { ok: false, error: 'Invalid path.' };
    try {
      const info = await getOrStartCatalogServer(rootPath);
      const targetUrl = `${info.url}/${String(rel || '').replace(/^\/+/, '')}`;
      await shell.openExternal(targetUrl);
      return { ok: true, url: targetUrl };
    } catch (error) {
      logError('Failed to open catalog', error);
      return { ok: false, error: error instanceof Error ? error.message : 'Open failed.' };
    }
  });

  // ── Integrated Catalog Viewer (14.2.1) ──
  ipcMain.handle('catalog:list', async (_event, payload) => {
    const archiveRoot = payload?.archiveRoot;
    if (!archiveRoot || typeof archiveRoot !== 'string') return { ok: false, discs: [], master: null, error: 'Invalid archive root.' };
    try {
      const result = await catalogViewer.listCatalogs(archiveRoot);
      return { ok: true, discs: result.discs, master: result.master };
    } catch (err) {
      return { ok: false, discs: [], master: null, error: err instanceof Error ? err.message : 'Failed to list catalogs.' };
    }
  });
  ipcMain.handle('catalog:load', async (_event, payload) => {
    const archiveRoot = payload?.archiveRoot;
    const discLabel = payload?.discLabel;
    if (!archiveRoot || typeof archiveRoot !== 'string' || !discLabel || typeof discLabel !== 'string') return { ok: false, files: [], error: 'Invalid parameters.' };
    try {
      const files = await catalogViewer.loadCatalogFiles(archiveRoot, discLabel);
      return { ok: true, files };
    } catch (err) {
      return { ok: false, files: [], error: err instanceof Error ? err.message : 'Failed to load catalog.' };
    }
  });
  ipcMain.handle('catalog:preview', async (_event, payload) => {
    const archiveRoot = payload?.archiveRoot;
    const relPath = payload?.relPath;
    const width = Math.max(16, Math.min(2000, Number(payload?.width) || 1600));
    const height = Math.max(16, Math.min(2000, Number(payload?.height) || 1200));
    const quality = Math.max(1, Math.min(100, Number(payload?.quality) || 90));
    if (!archiveRoot || typeof archiveRoot !== 'string' || !relPath || typeof relPath !== 'string') return { ok: false, error: 'Invalid parameters.' };
    const ext = path.extname(relPath).toLowerCase();
    try {
      // Image preview via WIC (in-memory, no DISC write) — covers HEIC and raster images for viewer thumbnails
      const imageExts = ['.heic','.heif','.jpg','.jpeg','.png','.gif','.webp','.bmp','.tif','.tiff'];
      if (imageExts.includes(ext)) {
        const target = catalogViewer.resolveRelative(archiveRoot, relPath);
        if (!target) return { ok: false, error: 'Invalid path.' };
        if (isProtectedCatalogPath(archiveRoot, relPath)) return { ok: false, error: 'Protected file.' };
        // Use WIC for all images to get correctly sized JPEG (avoids sending full 5MB for grid)
        try {
          const buf = await wicImageProvider.getJpegThumbnail(target, width, height, quality);
          return { ok: true, dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}` };
        } catch (e) {
          // Fallback to original file for formats WIC cannot decode
          const data = await fs.readFile(target);
          const mime = mimeForPath(target);
          if (mime === 'application/octet-stream') return { ok: false, error: 'Preview unavailable.' };
          return { ok: true, dataUrl: `data:${mime};base64,${data.toString('base64')}` };
        }
      }
      // For other files, use dataUrl via main (in-memory, no DISC write)
      const target = catalogViewer.resolveRelative(archiveRoot, relPath);
      if (!target) return { ok: false, error: 'Invalid path.' };
      if (isProtectedCatalogPath(archiveRoot, relPath)) return { ok: false, error: 'Protected file.' };
      const data = await fs.readFile(target);
      const mime = mimeForPath(target);
      // Only allow previewable mime types; otherwise report unavailable
      if (mime === 'application/octet-stream') return { ok: false, error: 'Preview unavailable.' };
      return { ok: true, dataUrl: `data:${mime};base64,${data.toString('base64')}` };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Preview failed.' };
    }
  });
  ipcMain.handle('catalog:open', async (_event, payload) => {
    const archiveRoot = payload?.archiveRoot;
    const relPath = payload?.relPath;
    if (!archiveRoot || typeof archiveRoot !== 'string' || !relPath || typeof relPath !== 'string') return { ok: false, error: 'Invalid parameters.' };
    const target = catalogViewer.resolveRelative(archiveRoot, relPath);
    if (!target) return { ok: false, error: 'Path outside archive.' };
    if (isProtectedCatalogPath(archiveRoot, relPath)) return { ok: false, error: 'Protected file.' };
    try {
      await shell.openPath(target);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Open failed.' };
    }
  });
  ipcMain.handle('catalog:delete', async (_event, payload) => {
    const archiveRoot = payload?.archiveRoot;
    const relPath = payload?.relPath;
    if (!archiveRoot || typeof archiveRoot !== 'string' || !relPath || typeof relPath !== 'string') return { ok: false, error: 'Invalid parameters.' };
    const target = catalogViewer.resolveRelative(archiveRoot, relPath);
    if (!target) return { ok: false, error: 'Path outside archive.' };
    if (isProtectedCatalogPath(archiveRoot, relPath)) return { ok: false, error: 'Protected file.' };
    try {
      const st = await fs.stat(target);
      if (!st.isFile()) return { ok: false, error: 'Not a file.' };
      await shell.trashItem(target);
      logInfo(`Catalog viewer delete (trash): ${target}`);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Delete failed.' };
    }
  });
  ipcMain.handle('catalog:capabilities', async (_event, payload) => {
    const file = payload?.file;
    if (!file || typeof file.name !== 'string') return { ok: false, error: 'Invalid file.' };
    try {
      const caps = catalogViewer.getViewerCapabilities(file);
      return { ok: true, capabilities: caps };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed.' };
    }
  });
  ipcMain.handle('catalog:rename', async (_event, payload) => {
    const archiveRoot = payload?.archiveRoot; const relPath = payload?.relPath; const newName = payload?.newName;
    if (!archiveRoot || typeof archiveRoot !== 'string' || !relPath || typeof relPath !== 'string' || !newName || typeof newName !== 'string') return { ok:false, error:'Invalid parameters.' };
    const target = catalogViewer.resolveRelative(archiveRoot, relPath);
    if (!target) return { ok:false, error:'Path outside archive.' };
    if (isProtectedCatalogPath(archiveRoot, relPath)) return { ok:false, error:'Protected file.' };
    if (/[\\/:*?"<>|]/.test(newName) || newName.includes('..')) return { ok:false, error:'Invalid file name.' };
    try { const res = await fileOperations.renameItem(target, newName); if (!res.ok) return { ok:false, error:res.error }; const newRel = path.posix.join(path.posix.dirname(relPath.replace(/\\/g,'/')), newName); return { ok:true, newRelPath:newRel }; } catch (e){ return { ok:false, error:e instanceof Error?e.message:'Rename failed.'}; }
  });
  ipcMain.handle('catalog:move', async (_event, payload) => {
    const archiveRoot = payload?.archiveRoot; const relPath = payload?.relPath; const destDisc = payload?.destDisc;
    if (!archiveRoot || typeof archiveRoot !== 'string' || !relPath || typeof relPath !== 'string' || !destDisc || typeof destDisc !== 'string') return { ok:false, error:'Invalid parameters.' };
    const target = catalogViewer.resolveRelative(archiveRoot, relPath);
    if (!target) return { ok:false, error:'Path outside archive.' };
    if (isProtectedCatalogPath(archiveRoot, relPath)) return { ok:false, error:'Protected file.' };
    const destDir = catalogViewer.resolveRelative(archiveRoot, destDisc);
    if (!destDir) return { ok:false, error:'Invalid destination.' };
    try { const res = await fileOperations.moveItems([target], destDir); if (!res.ok || res.errors.length>0) return { ok:false, error:res.errors[0]?.error || 'Move failed.' }; const newRel = `${destDisc}/${path.basename(target)}`; return { ok:true, newRelPath:newRel }; } catch (e){ return { ok:false, error:e instanceof Error?e.message:'Move failed.'}; }
  });
  ipcMain.handle('catalog:openFolder', async (_event, payload) => {
    const archiveRoot = payload?.archiveRoot; const relPath = payload?.relPath;
    if (!archiveRoot || typeof archiveRoot !== 'string' || !relPath || typeof relPath !== 'string') return { ok:false, error:'Invalid parameters.' };
    const target = catalogViewer.resolveRelative(archiveRoot, relPath);
    if (!target) return { ok:false, error:'Path outside archive.' };
    try { await shell.openPath(path.dirname(target)); return { ok:true }; } catch (e){ return { ok:false, error:e instanceof Error?e.message:'Open folder failed.'}; }
  });

  // ── 14.8 Verify Archive (read-only health check) ──
  const activeVerifications = new Map();

  ipcMain.handle('archive:verify', async (_event, payload) => {
    const archiveRoot = typeof payload?.archiveRoot === 'string' ? payload.archiveRoot.trim() : '';
    const mode = payload?.mode === 'full' ? 'full' : 'structure';
    if (!archiveRoot) {
      return { ok: false, error: 'Select an archive folder before verifying.' };
    }
    try {
      const st = await fs.stat(archiveRoot);
      if (!st.isDirectory()) return { ok: false, error: 'The selected path is not a directory.' };
    } catch {
      return { ok: false, error: 'Archive folder does not exist.' };
    }
    // reject obviously unsafe roots (outside any drive-relative context is fine;
    // traversal/absolute abuse is neutralised inside the verifier which only
    // enumerates INSIDE archiveRoot and never follows user-supplied subpaths)
    if (activeVerifications.size > 0) {
      return { ok: false, error: 'A verification is already running.' };
    }
    const token = { cancelled: false };
    const id = `verify_${Date.now().toString(36)}`;
    activeVerifications.set(id, token);
    const win2 = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const started = Date.now();
    (async () => {
      try {
        const result = await archiveVerifier.verifyArchive({
          archiveRoot,
          mode,
          signal: token,
          onProgress: (p) => {
            try { win2?.webContents.send('archive:verifyProgress', { id, ...p }); } catch { /* window gone */ }
          },
        });
        let written = null;
        if (!result.cancelled && result.archiveRoot) {
          const reportName = archiveVerifier.verificationReportName(result.projectName);
          const outPath = path.join(archiveRoot, reportName);
          try {
            await fs.writeFile(outPath, JSON.stringify(result, null, 2), 'utf8');
            written = outPath;
            logInfo(`Verification report written: ${reportName}`);
          } catch (e) {
            logError('Verification report write failed', e);
          }
        }
        win2?.webContents.send('archive:verifyProgress', { id, phase: 'done', result: { ...result, reportPath: written } });
      } catch (e) {
        logError('Verify archive failed', e);
        win2?.webContents.send('archive:verifyProgress', { id, phase: 'error', error: e instanceof Error ? e.message : 'Archive could not be verified.' });
      } finally {
        activeVerifications.delete(id);
        logInfo(`Verification finished in ${Date.now() - started}ms`);
      }
    })();
    return { ok: true, id };
  });

  ipcMain.handle('archive:verifyCancel', async () => {
    for (const [, token] of activeVerifications) token.cancelled = true;
    return { ok: true };
  });

  // ── 14.10 Build History (read-model over existing artifacts) ──
  ipcMain.handle('history:list', async (_event, payload) => {
    const roots = Array.isArray(payload?.roots) ? payload.roots : [];
    const activeOutputDirs = [...activeBuilds.values()].map((b) => b.outputPath);
    try {
      const entries = await buildHistory.listBuildHistory({ roots, activeOutputDirs });
      return { ok: true, entries };
    } catch (e) {
      logError('Build history listing failed', e);
      return { ok: false, entries: [], error: e instanceof Error ? e.message : 'History unavailable.' };
    }
  });

  // Log file access
  ipcMain.handle('app:getLogPath', async () => {
    return { path: _logPath || null };
  });

  // Log IPC errors
  ipcMain.on('error', (event, error) => {
    logError('IPC error', error);
  });

  createMainWindow();

  if (process.env.ARCHIVEMASTER_E2E === '1') {
    require('./e2eBridge.cjs').install();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    logInfo('App quit');
    app.quit();
  }
});
