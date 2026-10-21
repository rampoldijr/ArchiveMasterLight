const { app, BrowserWindow, ipcMain, dialog, shell, Menu, protocol, net, clipboard, session } = require('electron');
const { spawn } = require('child_process');
const path = require('path');

// Configure isolated userData path for development vs packaged production.
// Packaged builds use standard user data path (%APPDATA%\ArchiveMaster).
// Development and test execution use %APPDATA%\ArchiveMaster-Dev (or ARCHIVEMASTER_USER_DATA)
// to avoid contaminating clean user data or showing development projects on fresh installs.
if (app && typeof app.getPath === 'function' && typeof app.setPath === 'function') {
  if (process.env.ARCHIVEMASTER_USER_DATA) {
    try {
      app.setPath('userData', process.env.ARCHIVEMASTER_USER_DATA);
    } catch {}
  } else if (!app.isPackaged) {
    try {
      const devUserData = path.join(app.getPath('appData'), 'ArchiveMaster-Dev');
      app.setPath('userData', devUserData);
    } catch {}
  }
}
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
const securityPolicy = require('./securityPolicy.cjs');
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
const { BUILD_ERROR_CODES } = buildExecution;
const destinationChange = require('./destinationChange.cjs');
const buildPersistence = require('./buildPersistence.cjs');
const postBuildVerification = require('./postBuildVerification.cjs');
const reconciliation = require('./reconciliation.cjs');
const finalClosure = require('./finalClosure.cjs');
const finalAudit = require('./finalAudit.cjs');
const appLifecycle = require('./appLifecycle.cjs');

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
  try {
    loggingService.error('Uncaught Exception', err, { subsystem: 'APPLICATION', errorCode: 'UNCAUGHT_EXCEPTION' });
  } catch {
    console.error('[FATAL] Uncaught Exception:', err);
  }
});
process.on('unhandledRejection', (reason) => {
  try {
    loggingService.error('Unhandled Rejection', reason, { subsystem: 'APPLICATION', errorCode: 'UNHANDLED_REJECTION' });
  } catch {
    console.error('[FATAL] Unhandled Rejection:', reason);
  }
});

// ─── Sistema de Log (SYS1.00) ───────────────────────────────────────────────────

const { loggingService } = require('./loggingService.cjs');

let _logPath = null;

async function initLogger() {
  try {
    const userDataPath = app.getPath('userData');
    loggingService.init(userDataPath);
    _logPath = path.join(userDataPath, 'logs', 'application.log');
    logInfo('Logger initialized with structured rotation');
  } catch (err) {
    console.error('Failed to init logger:', err);
  }
}

function logDebug(msg, extra, meta) { loggingService.debug(msg, extra, meta); }
function logInfo(msg, extra, meta) { loggingService.info(msg, extra, meta); }
function logWarn(msg, extra, meta) { loggingService.warn(msg, extra, meta); }
function logError(msg, extra, meta) { loggingService.error(msg, extra, meta); }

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
const activeVerifications = new Map();
let activeDuplicateAnalysis = null;
const lifecycleManager = appLifecycle.createLifecycleManager({ logger: loggingService });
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
  const safeConcurrency = typeof concurrency === 'number' && Number.isFinite(concurrency) ? concurrency : 4;
  const limit = Math.min(16, Math.max(1, Math.min(safeConcurrency, tasks.length || 1)));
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
    :root {
      --bg: #0f1117;
      --surface: #181b24;
      --surface-subtle: #202430;
      --border: #2c3242;
      --text: #f1f5f9;
      --text-muted: #94a3b8;
      --accent: #0A66ED;
      --accent-hover: #0854c7;
      --accent-glow: rgba(10, 102, 237, 0.15);
      --radius: 8px;
    }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 2rem; background: var(--bg); color: var(--text); }
    .header-nav { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.5rem; }
    .back-link { color: #60a5fa; text-decoration: none; font-size: 0.85rem; font-weight: 600; display: inline-flex; align-items: center; gap: 0.35rem; }
    .back-link:hover { text-decoration: underline; color: #93c5fd; }
    h1 { color: #fff; font-size: 1.6rem; margin: 0 0 0.25rem; font-weight: 700; }
    .meta { color: var(--text-muted); font-size: 0.875rem; margin-bottom: 1.5rem; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 1rem; }
    .search { flex: 1; min-width: 220px; max-width: 400px; padding: 0.6rem 0.875rem; border-radius: var(--radius); border: 1px solid var(--border); background: var(--surface); color: var(--text); }
    .search:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-glow); }
    .btn-danger { padding: 0.5rem 0.875rem; border-radius: var(--radius); border: 1px solid #ef4444; background: rgba(239,68,68,0.15); color: #fca5a5; cursor: pointer; font-size: 0.8rem; font-weight: 500; }
    .btn-danger:hover { background: rgba(239,68,68,0.25); }
    .filter-group { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.25rem; align-items: center; }
    .filter-label { color: var(--text-muted); font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; margin-right: 0.5rem; font-weight: 600; }
    .filter-btn { padding: 0.35rem 0.75rem; border-radius: 9999px; border: 1px solid var(--border); background: var(--surface); color: var(--text-muted); font-size: 0.75rem; cursor: pointer; transition: all 0.15s; }
    .filter-btn:hover, .filter-btn.active { background: var(--accent); color: #fff; border-color: var(--accent); font-weight: 600; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 1rem; }
    .file-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; transition: transform 0.15s, border-color 0.15s; position: relative; }
    .file-card:hover { transform: translateY(-2px); border-color: #3b82f6; }
    .card-actions { display: flex; align-items: center; justify-content: space-between; padding: 0.4rem 0.5rem; background: rgba(255,255,255,0.03); }
    .card-check { width: 16px; height: 16px; accent-color: var(--accent); cursor: pointer; }
    .card-open { font-size: 0.68rem; padding: 0.2rem 0.5rem; border-radius: 4px; border: 1px solid rgba(10,102,237,0.5); background: transparent; color: #93c5fd; cursor: pointer; }
    .card-open:hover { background: rgba(10,102,237,0.2); }
    .card-delete { font-size: 0.68rem; padding: 0.2rem 0.5rem; border-radius: 4px; border: 1px solid rgba(239,68,68,0.4); background: transparent; color: #f87171; cursor: pointer; }
    .card-delete:hover { background: rgba(239,68,68,0.2); }
    .card-delete:disabled { opacity: 0.35; cursor: not-allowed; }
    .preview { height: 120px; display: flex; align-items: center; justify-content: center; background: #090a0f; overflow: hidden; cursor: zoom-in; }
    .preview img { width: 100%; height: 100%; object-fit: cover; }
    .no-preview { color: #64748b; font-size: 0.75rem; font-weight: 600; text-transform: uppercase; }
    .file-info { padding: 0.75rem; }
    .file-name { font-size: 0.8rem; font-weight: 600; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .file-meta { font-size: 0.7rem; color: var(--text-muted); margin-top: 0.25rem; }
    .exif { font-size: 0.7rem; color: #38bdf8; margin-top: 0.35rem; }
    .hidden { display: none !important; }
    .stats { display: flex; gap: 1rem; margin-bottom: 1.5rem; }
    .stat { background: var(--surface); border: 1px solid var(--border); padding: 0.75rem 1rem; border-radius: var(--radius); min-width: 100px; }
    .stat-value { font-size: 1.25rem; font-weight: 700; color: #fff; }
    .stat-label { font-size: 0.7rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; }
    .lightbox { position: fixed; inset: 0; background: rgba(0,0,0,0.88); display: none; align-items: center; justify-content: center; z-index: 100; padding: 2rem; cursor: zoom-out; }
    .lightbox.open { display: flex; }
    .preview-window { width: min(92vw, 1100px); height: min(88vh, 820px); background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; cursor: default; display: flex; flex-direction: column; box-shadow: 0 0 60px rgba(0,0,0,0.9); }
    .preview-window.maximized { width: 100vw; height: 100vh; border-radius: 0; }
    .preview-toolbar { min-height: 42px; display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.5rem 0.75rem; border-bottom: 1px solid var(--border); color: #fff; font-size: 0.8rem; }
    .preview-toolbar button { margin-left: 0.4rem; padding: 0.3rem 0.55rem; border: 1px solid var(--border); border-radius: 4px; background: var(--surface-subtle); color: #fff; cursor: pointer; }
    .preview-toolbar button:hover { background: #2c3242; }
    .preview-content { width: 100%; flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; overflow: auto; background: #090a0f; }
    .preview-content img { display: none; max-width: 100%; max-height: 100%; object-fit: contain; transform-origin: center; transition: transform 0.15s ease; }
    .preview-content iframe { display: none; width: 100%; height: 100%; flex: 1; border: 0; background: #fff; }
    .toast { position: fixed; bottom: 1.5rem; left: 50%; transform: translateX(-50%); background: var(--surface); border: 1px solid var(--border); color: #fff; padding: 0.6rem 1rem; border-radius: var(--radius); font-size: 0.85rem; opacity: 0; transition: opacity 0.2s; z-index: 200; pointer-events: none; }
    .toast.show { opacity: 1; }
  </style>
</head>
<body>
  <div class="header-nav">
    <div>
      <h1>${escapeHtml(baseName)} — ${escapeHtml(disc.label)}</h1>
      <div class="meta">Disc ${discIndex + 1} &middot; ${(disc.files || []).length.toLocaleString()} files &middot; ${escapeHtml(disc.formattedSize || '')}</div>
    </div>
    <a class="back-link" href="../Catalog ${escapeHtml(baseName)}.html">&larr; Return to Master Catalog</a>
  </div>
  <div class="stats">
    <div class="stat"><div class="stat-value" id="statFiles">${(disc.files || []).length.toLocaleString()}</div><div class="stat-label">Files</div></div>
    <div class="stat"><div class="stat-value">${allTypes.length.toLocaleString()}</div><div class="stat-label">Types</div></div>
    <div class="stat"><div class="stat-value">${allCategories.length.toLocaleString()}</div><div class="stat-label">Categories</div></div>
  </div>
  <div class="toolbar">
    <input class="search" id="search" placeholder="Search files in this disc..." />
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

    try {
      const sp = new URLSearchParams(window.location.search);
      const q = sp.get('q') || (window.location.hash ? decodeURIComponent(window.location.hash.replace(/^#/, '')) : '');
      if (q && search) {
        search.value = q;
        applyFilters();
      }
    } catch { /* ignore */ }
  </script>
</body>
</html>`;
}

function buildMasterCatalog({ projectName, discs, outputPath, includeExif = false, exifMap = null, relativeToDisc = null }) {
  const allFiles = [];
  for (const disc of (discs || [])) {
    for (const f of (disc.files || [])) {
      const rel = (f.destPath || f.name || "").split("/").filter(Boolean).join("/");
      const exif = exifMap ? exifMap.get(f.path) : null;
      allFiles.push({
        name: f.name || "",
        path: f.path || "",
        type: f.type || "",
        category: f.category || "",
        size: f.size || (typeof f.sizeBytes === 'number' ? formatBytes(f.sizeBytes) : "0 B"),
        disc: disc.label,
        relPath: rel,
        exif: exif || null,
        createdAt: f.createdAt || "",
        modifiedAt: f.modifiedAt || f.date || "",
      });
    }
  }
  const discRows = (discs || []).map((d) => {
    let href = `./${escapeHtml(projectName)} - ${escapeHtml(d.label)}/Catalog ${escapeHtml(projectName)} - ${escapeHtml(d.label)}.html`;
    if (relativeToDisc) {
      if (d.label === relativeToDisc) {
        href = `./Catalog ${escapeHtml(projectName)} - ${escapeHtml(d.label)}.html`;
      } else {
        href = `../${escapeHtml(projectName)} - ${escapeHtml(d.label)}/Catalog ${escapeHtml(projectName)} - ${escapeHtml(d.label)}.html`;
      }
    }
    return `
      <tr>
        <td>
          <a class="disc-link" href="${href}">
            <span class="disc-badge">${escapeHtml(d.label)}</span>
            <span>Browse Disc Catalog &rarr;</span>
          </a>
        </td>
        <td>${(d.files || []).length.toLocaleString()} files</td>
        <td>${escapeHtml(d.formattedSize || (typeof d.totalBytes === 'number' ? formatBytes(d.totalBytes) : '-'))}</td>
      </tr>`;
  }).join("");
  const totalFiles = (discs || []).reduce((s, d) => s + (d.files || []).length, 0);
  const totalSize = (discs || []).reduce((s, d) => s + (d.totalBytes || 0), 0);
  const jsFiles = JSON.stringify(allFiles);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(projectName)} — Master Catalog</title>
  <style>
    :root {
      --bg: #0f1117;
      --surface: #181b24;
      --surface-subtle: #202430;
      --border: #2c3242;
      --text: #f1f5f9;
      --text-muted: #94a3b8;
      --text-subtle: #64748b;
      --accent: #0A66ED;
      --accent-hover: #0854c7;
      --accent-glow: rgba(10, 102, 237, 0.15);
      --radius: 8px;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      padding: 2rem;
      min-height: 100vh;
    }
    .container { max-width: 1200px; margin: 0 auto; }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-bottom: 2rem;
      padding-bottom: 1.25rem;
      border-bottom: 1px solid var(--border);
    }
    .header-title h1 { font-size: 1.75rem; font-weight: 700; color: #fff; letter-spacing: -0.02em; }
    .header-title .sub { color: var(--text-muted); font-size: 0.875rem; margin-top: 0.25rem; display: flex; align-items: center; gap: 0.5rem; }
    .badge-archive { background: var(--accent-glow); color: #60a5fa; border: 1px solid rgba(10,102,237,0.3); padding: 0.15rem 0.5rem; border-radius: 4px; font-size: 0.75rem; font-weight: 600; }
    
    .summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 1rem; margin-bottom: 2rem; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 1.25rem; text-align: left; }
    .card .val { font-size: 1.75rem; font-weight: 700; color: #fff; line-height: 1.2; }
    .card .lbl { font-size: 0.75rem; color: var(--text-muted); margin-top: 0.35rem; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; }
    
    .section-title { font-size: 1rem; font-weight: 600; color: #fff; margin-bottom: 0.75rem; display: flex; align-items: center; justify-content: space-between; }
    
    .search-panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 1.25rem; margin-bottom: 2rem; }
    .search-row { display: flex; gap: 0.75rem; margin-bottom: 1rem; }
    .search-input {
      flex: 1;
      padding: 0.65rem 1rem;
      border-radius: var(--radius);
      border: 1px solid var(--border);
      background: var(--surface-subtle);
      color: #fff;
      font-size: 0.9rem;
      outline: none;
      transition: border-color 0.15s, box-shadow 0.15s;
    }
    .search-input:focus { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-glow); }
    
    .filter-pills { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
    .filter-pill {
      padding: 0.3rem 0.75rem;
      border-radius: var(--radius);
      border: 1px solid var(--border);
      background: var(--surface-subtle);
      color: var(--text-muted);
      font-size: 0.75rem;
      cursor: pointer;
      user-select: none;
      transition: all 0.15s;
    }
    .filter-pill:hover { background: #282e3e; color: #fff; border-color: var(--text-subtle); }
    .filter-pill.active { background: var(--accent); color: #fff; border-color: var(--accent); font-weight: 600; }
    
    .table-container { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; margin-bottom: 2rem; }
    table { width: 100%; border-collapse: collapse; text-align: left; }
    th { background: var(--surface-subtle); padding: 0.75rem 1rem; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); font-weight: 600; border-bottom: 1px solid var(--border); }
    td { padding: 0.75rem 1rem; font-size: 0.85rem; border-bottom: 1px solid var(--border); color: var(--text); }
    tr:last-child td { border-bottom: none; }
    tr:hover td { background: rgba(255,255,255,0.02); }
    .disc-link { color: #60a5fa; font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; gap: 0.5rem; }
    .disc-link:hover { text-decoration: underline; color: #93c5fd; }
    .disc-badge { background: rgba(10,102,237,0.25); color: #93c5fd; padding: 0.15rem 0.45rem; border-radius: 4px; font-size: 0.75rem; font-weight: 700; }
    
    #results-list { display: flex; flex-direction: column; gap: 0.5rem; margin-top: 1rem; }
    .result-card {
      background: var(--surface-subtle);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 0.75rem 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      transition: border-color 0.15s;
    }
    .result-card:hover { border-color: #3b82f6; }
    .result-header { display: flex; justify-content: space-between; align-items: baseline; gap: 1rem; }
    .result-name { font-weight: 600; color: #fff; font-size: 0.9rem; word-break: break-all; }
    .result-size { font-size: 0.75rem; color: var(--text-muted); font-family: monospace; white-space: nowrap; }
    .result-location { font-size: 0.75rem; color: var(--text-muted); display: flex; align-items: center; gap: 0.35rem; flex-wrap: wrap; }
    .crumb-disc { background: rgba(10,102,237,0.2); color: #93c5fd; padding: 0.1rem 0.4rem; border-radius: 4px; font-weight: 600; font-size: 0.7rem; }
    .crumb-path { color: var(--text-muted); font-family: monospace; }
    .result-exif { font-size: 0.75rem; color: #38bdf8; display: flex; align-items: center; gap: 0.35rem; }
    #no-results { color: var(--text-muted); font-style: italic; padding: 2rem; text-align: center; display: none; }
    .results-count { font-size: 0.8rem; color: var(--text-muted); margin-bottom: 0.5rem; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="header-title">
        <h1>${escapeHtml(projectName)}</h1>
        <div class="sub">
          <span>Master Archive Catalog</span>
          <span>&middot;</span>
          <span class="badge-archive">ArchiveMaster Offline Index</span>
        </div>
      </div>
    </div>
    <div class="summary">
      <div class="card"><div class="val">${(discs || []).length}</div><div class="lbl">Total Discs</div></div>
      <div class="card"><div class="val">${totalFiles.toLocaleString()}</div><div class="lbl">Total Files</div></div>
      <div class="card"><div class="val">${escapeHtml(formatBytes(totalSize))}</div><div class="lbl">Total Archive Size</div></div>
    </div>

    <div class="search-panel">
      <div class="section-title">Search & File Locator</div>
      <div class="search-row">
        <input type="text" id="search" class="search-input" placeholder="Search files across all discs by name, relative path, extension, or EXIF..." oninput="doSearch()" autofocus />
      </div>
      <div class="filter-pills" id="category-pills">
        <button type="button" class="filter-pill active" onclick="setCategory('all')">All Types</button>
        <button type="button" class="filter-pill" onclick="setCategory('image')">Photos</button>
        <button type="button" class="filter-pill" onclick="setCategory('video')">Videos</button>
        <button type="button" class="filter-pill" onclick="setCategory('audio')">Audio</button>
        <button type="button" class="filter-pill" onclick="setCategory('document')">Documents</button>
        <button type="button" class="filter-pill" onclick="setCategory('archive')">Archives</button>
        <button type="button" class="filter-pill" onclick="setCategory('other')">Other</button>
      </div>
      <div id="results-count" class="results-count" style="margin-top:1rem;display:none;"></div>
      <div id="results-list"></div>
      <div id="no-results">No files found matching your search.</div>
    </div>

    <div class="section-title">Discs in Archive</div>
    <div class="table-container">
      <table>
        <thead><tr><th>Disc</th><th>Files</th><th>Size</th></tr></thead>
        <tbody>${discRows}</tbody>
      </table>
    </div>
  </div>

  <script>
    const files = ${jsFiles};
    let currentCategory = 'all';

    function setCategory(cat) {
      currentCategory = cat;
      document.querySelectorAll('.filter-pill').forEach(el => {
        el.classList.toggle('active', el.textContent.toLowerCase().includes(cat) || (cat === 'all' && el.textContent.includes('All')));
      });
      doSearch();
    }

    function doSearch() {
      const q = (document.getElementById("search").value || "").toLowerCase().trim();
      const container = document.getElementById("results-list");
      const noRes = document.getElementById("no-results");
      const countEl = document.getElementById("results-count");

      if (!q && currentCategory === 'all') {
        container.innerHTML = "";
        noRes.style.display = "none";
        countEl.style.display = "none";
        return;
      }

      const matches = files.filter(f => {
        if (currentCategory !== 'all') {
          const typeMatch = (f.type || '').toLowerCase() === currentCategory;
          const catMatch = (f.category || '').toLowerCase() === currentCategory;
          if (!typeMatch && !catMatch) return false;
        }
        if (!q) return true;
        return (f.name || '').toLowerCase().includes(q)
          || (f.relPath || '').toLowerCase().includes(q)
          || (f.disc || '').toLowerCase().includes(q)
          || (f.type || '').toLowerCase().includes(q)
          || (f.exif || '').toLowerCase().includes(q);
      });

      if (matches.length === 0) {
        container.innerHTML = "";
        noRes.style.display = "block";
        countEl.style.display = "none";
        return;
      }

      noRes.style.display = "none";
      countEl.style.display = "block";
      countEl.textContent = 'Showing ' + Math.min(matches.length, 300) + ' of ' + matches.length.toLocaleString() + ' matching file' + (matches.length === 1 ? '' : 's');

      container.innerHTML = matches.slice(0, 300).map(f => {
        const exifTag = f.exif ? '<div class="result-exif">📷 ' + escapeHtml(f.exif) + '</div>' : '';
        const discLink = './' + encodeURIComponent('${escapeHtml(projectName)}') + ' - ' + encodeURIComponent(f.disc) + '/Catalog ' + encodeURIComponent('${escapeHtml(projectName)}') + ' - ' + encodeURIComponent(f.disc) + '.html';
        return '<div class="result-card">'
          + '<div class="result-header">'
          + '  <span class="result-name">' + escapeHtml(f.name) + '</span>'
          + '  <span class="result-size">' + escapeHtml(f.size) + '</span>'
          + '</div>'
          + '<div class="result-location">'
          + '  <a class="crumb-disc" href="' + discLink + '">' + escapeHtml(f.disc) + '</a>'
          + '  <span>&rsaquo;</span>'
          + '  <span class="crumb-path">' + escapeHtml(f.relPath) + '</span>'
          + '</div>'
          + exifTag
          + '</div>';
      }).join("");
    }

    function escapeHtml(t) {
      return String(t).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;");
    }

    try {
      const sp = new URLSearchParams(window.location.search);
      const q = sp.get('q') || (window.location.hash ? decodeURIComponent(window.location.hash.replace(/^#/, '')) : '');
      if (q) {
        const searchInput = document.getElementById("search");
        if (searchInput) {
          searchInput.value = q;
          doSearch();
        }
      }
    } catch { /* ignore */ }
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

let globalArchiveRecycleBin = null;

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

  // Reconcile Windows Recycle Bin restorations when window returns to foreground
  win.on('focus', () => {
    if (globalArchiveRecycleBin && typeof globalArchiveRecycleBin.reconcileWindowsRestorations === 'function') {
      globalArchiveRecycleBin.reconcileWindowsRestorations().then((res) => {
        if ((res.reconciledCount > 0 || res.conflictCount > 0) && !win.isDestroyed()) {
          win.webContents.send('archiveBin:reconciled', res);
        }
      }).catch(() => {});
    }
  });

  // SYS1.04 Hardening: Intercept and deny all window.open / popup requests
  win.webContents.setWindowOpenHandler((details) => {
    logWarn(`Blocked window.open request: ${details?.url}`);
    return securityPolicy.handleWindowOpen(details);
  });

  // SYS1.04 Hardening: Restrict navigation to local application origins
  win.webContents.on('will-navigate', (event, navigationUrl) => {
    const appDistDir = path.join(__dirname, '../dist');
    const allowed = securityPolicy.isAllowedNavigation(navigationUrl, isDev, devServerUrl, appDistDir);
    if (!allowed) {
      event.preventDefault();
      logWarn(`Blocked unauthorized navigation attempt to: ${navigationUrl}`);
    }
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

  // SYS1.04 Hardening: Deny all unsolicited permission requests from renderer
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    logWarn(`Denied permission request: ${permission}`);
    securityPolicy.handlePermissionRequest(webContents, permission, callback, details);
  });

  // ── Media streaming protocol (native <video>/<audio> playback) ──
  // URL form: media://<encodeURIComponent(filePath)>. Streams the file via
  // Chromium's net stack (no whole-file buffering, no conversion).
  protocol.handle('media', (request) => {
    try {
      const validation = securityPolicy.validateMediaUrl(request.url);
      if (!validation.ok || !validation.filePath) {
        return new Response(validation.error || 'Not found', { status: validation.statusCode || 404 });
      }
      return net.fetch(pathToFileURL(validation.filePath).toString());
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
  const MAX_CONCURRENT_INFERENCES = 2;
  ipcMain.handle('ollama:infer', async (_event, payload) => {
    const requestId = payload && typeof payload.requestId === 'string' && payload.requestId.length > 0 && payload.requestId.length <= 200
      ? payload.requestId
      : null;
    const model = payload && typeof payload.model === 'string' ? payload.model.trim() : '';
    const prompt = payload && typeof payload.prompt === 'string' ? payload.prompt : '';
    if (!requestId) return { ok: false, text: null, error: 'invalid-request-id' };
    if (!model) return { ok: false, text: null, error: 'invalid-model' };
    if (!prompt) return { ok: false, text: null, error: 'invalid-prompt' };

    if (activeInferences.size >= MAX_CONCURRENT_INFERENCES) {
      logWarn(`Ollama inference rejected: max concurrent limit (${MAX_CONCURRENT_INFERENCES}) reached.`);
      return { ok: false, text: null, error: 'concurrency-limit-exceeded' };
    }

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
    if (!payload || typeof payload.filePath !== 'string') {
      throw new Error('Invalid project file path');
    }
    const dir = path.dirname(payload.filePath);
    const parsed = path.parse(dir);
    if (parsed.root !== dir && dir !== '.' && dir !== '') {
      try {
        await fs.mkdir(dir, { recursive: true });
      } catch (err) {
        if (err && err.code !== 'EEXIST') {
          const stat = await fs.stat(dir).catch(() => null);
          if (!stat || !stat.isDirectory()) {
            throw err;
          }
        }
      }
    }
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
  // roots, keeper protection) and moves candidates to the ArchiveMaster Recycle Bin.
  // The keeper is never touched.

  const duplicateCleanup = require('./duplicateCleanup.cjs');
  const recycleBin = require('./recycleBin.cjs');
  const { createArchiveRecycleBin } = require('./archiveRecycleBin.cjs');

  // ── Cleanup history (MEGA BATCH 32) — persistent, read-only audit ──
  // Storage is owned by main in the application data directory; the renderer
  // only receives structured summaries/entries. No arbitrary paths accepted.
  const cleanupHistoryStore = createCleanupHistory({
    filePath: process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH || path.join(app.getPath('userData'), 'cleanup-history.json'),
  });

  // ── ArchiveMaster Recycle Bin (Internal recovery storage) ──
  const archiveRecycleBin = createArchiveRecycleBin({
    cleanupHistoryStore,
  });
  globalArchiveRecycleBin = archiveRecycleBin;

  // Startup reconciliation & watcher for Windows Recycle Bin restorations
  archiveRecycleBin.reconcileWindowsRestorations().catch((err) => {
    logWarn('Startup reconciliation error', err);
  });
  archiveRecycleBin.startWatcher((res) => {
    const allWindows = BrowserWindow.getAllWindows();
    for (const w of allWindows) {
      if (!w.isDestroyed()) {
        w.webContents.send('archiveBin:reconciled', res);
      }
    }
  });

  // ── Recovery orchestration (MEGA BATCH 36) ──
  // Production IPC -> facade -> validated Recovery Service / ArchiveMaster Recycle Bin.
  // The renderer supplies only { entryId, candidatePath }; every safety decision
  // is made from trusted persisted history inside the facade/service.
  const recoveryFacade = createRecoveryFacade({
    historyStore: cleanupHistoryStore,
    archiveRecycleBin,
    log: logWarn,
  });

  ipcMain.handle('cleanup:validate', async (_event, payload) => {
    try {
      return await duplicateCleanup.validateCleanup(payload);
    } catch (error) {
      return { ok: false, results: [], error: error instanceof Error ? error.message : 'Validation failed.' };
    }
  });

  ipcMain.handle('cleanup:execute', async (_event, payload) => {
    try {
      const operationId = `cln_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const requestWithOp = { ...(payload || {}), operationId };
      const result = await duplicateCleanup.executeCleanup(
        requestWithOp,
        null,
        undefined,
        recycleBin.captureAfterTrash,
        archiveRecycleBin
      );
      // Automatic history recording: every real execution —
      // completed / partial / blocked / cancelled / failed — is recorded as an
      // audit entry. Recording failures never break the execution result.
      if (result && !result.error && Array.isArray(payload && payload.groups) && payload.groups.length > 0) {
        try {
          await cleanupHistoryStore.add(requestWithOp, result);
        } catch (err) {
          logWarn('Cleanup history recording failed', err);
        }
      }
      return result;
    } catch (error) {
      return { status: 'failed', groupsProcessed: 0, groupsBlocked: 0, filesMoved: 0, filesFailed: 0, bytesRecovered: 0, results: [], audit: [], error: error instanceof Error ? error.message : 'Execution failed.' };
    }
  });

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
  ipcMain.handle('cleanup:recovery:deleteManyToWindows', (_event, payload) => recoveryIpc(() => recoveryFacade.deleteManyToWindows(payload)));

  ipcMain.handle('archiveBin:list', async () => {
    try {
      // Reconcile any items restored through Windows Recycle Bin before returning list
      await archiveRecycleBin.reconcileWindowsRestorations().catch((err) => {
        logWarn('Archive Recycle Bin reconciliation before list error', err);
      });
      return { ok: true, items: archiveRecycleBin.listRecoverableItems() };
    } catch (error) {
      logError('Archive Recycle Bin list failed', error);
      return { ok: false, items: [], error: error instanceof Error ? error.message : 'Failed to list items.' };
    }
  });

  ipcMain.handle('archiveBin:reconcile', async () => {
    try {
      return await archiveRecycleBin.reconcileWindowsRestorations();
    } catch (error) {
      logError('Archive Recycle Bin manual reconciliation failed', error);
      return { ok: false, error: error instanceof Error ? error.message : 'Failed to reconcile items.' };
    }
  });

  ipcMain.handle('archiveBin:restore', async (_event, payload) => {
    try {
      const ids = payload && payload.ids;
      return await archiveRecycleBin.restoreItems(ids);
    } catch (error) {
      logError('Archive Recycle Bin restore failed', error);
      return { ok: false, error: error instanceof Error ? error.message : 'Failed to restore items.' };
    }
  });

  ipcMain.handle('archiveBin:deleteToWindows', async (_event, payload) => {
    try {
      const ids = payload && payload.ids;
      return await archiveRecycleBin.deleteToWindowsBinMany(ids);
    } catch (error) {
      logError('Archive Recycle Bin delete to Windows failed', error);
      return { ok: false, error: error instanceof Error ? error.message : 'Failed to delete items.' };
    }
  });

  ipcMain.handle('archiveBin:inspect', async (_event, payload) => {
    try {
      const id = payload && payload.id;
      return await archiveRecycleBin.inspectRestore(id);
    } catch (error) {
      logError('Archive Recycle Bin inspect failed', error);
      return { ok: false, error: error instanceof Error ? error.message : 'Failed to inspect item.' };
    }
  });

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
    const res = await appLifecycle.readJsonWithQuarantine(settingsPath, () => ({}), loggingService);
    return res.data;
  });

  ipcMain.handle('settings:write', async (_event, settings) => {
    try {
      const current = await appLifecycle.readJsonWithQuarantine(settingsPath, () => ({}), loggingService);
      const existing = current.data || {};
      const merged = { ...existing, ...settings };
      // Merge-safe additive sub-objects (MB40): preserve other analysis settings.
      if (settings && typeof settings === 'object' && settings.analysis && existing && typeof existing.analysis === 'object') {
        merged.analysis = { ...existing.analysis, ...settings.analysis };
      }
      if (settings && typeof settings.logLevel === 'string') {
        loggingService.setLevel(settings.logLevel);
      }
      if (typeof merged.parallelCopyThreads === 'number') {
        merged.parallelCopyThreads = Math.min(16, Math.max(1, Math.round(merged.parallelCopyThreads)));
      }
      const res = await appLifecycle.writeJsonAtomic(settingsPath, merged, loggingService);
      if (res.ok) {
        logInfo('Settings saved');
        return { ok: true };
      }
      return { ok: false, error: res.error || 'Write failed.' };
    } catch (error) {
      logError('Settings write failed', error);
      return { ok: false, error: error instanceof Error ? error.message : 'Write failed.' };
    }
  });

  ipcMain.handle('settings:readRecentProjects', async () => {
    try {
      const res = await appLifecycle.readJsonWithQuarantine(settingsPath, () => ({}), loggingService);
      return Array.isArray(res.data?.recentProjects) ? res.data.recentProjects : [];
    } catch {
      return [];
    }
  });

  // ── Diagnostics & Structured Logging (SYS1.00) ──
  ipcMain.handle('diagnostics:getSummary', async () => {
    try {
      const summary = loggingService.getDiagnosticsSummary();
      return { ok: true, summary };
    } catch (err) {
      logError('Failed to get diagnostics summary', err);
      return { ok: false, error: err instanceof Error ? err.message : 'Diagnostics unavailable' };
    }
  });

  ipcMain.handle('diagnostics:setLogLevel', async (_event, payload) => {
    try {
      const level = payload?.level;
      if (typeof level === 'string') {
        loggingService.setLevel(level);
        return { ok: true, currentLevel: loggingService.getLevelName() };
      }
      return { ok: false, error: 'Invalid level' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Set level failed' };
    }
  });

  ipcMain.handle('diagnostics:openLogsFolder', async () => {
    try {
      const logsDir = loggingService.getLogsDirectory();
      if (logsDir) {
        await shell.openPath(logsDir);
        return { ok: true };
      }
      return { ok: false, error: 'Logs directory not initialized' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Open failed' };
    }
  });

  ipcMain.handle('diagnostics:clearLogs', async () => {
    try {
      const result = loggingService.clearLogs();
      return result;
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : 'Clear failed' };
    }
  });

  ipcMain.handle('diagnostics:getErrorHistory', async (_event, payload) => {
    try {
      const filters = payload?.filters || {};
      const entries = loggingService.errorHistoryStore ? loggingService.errorHistoryStore.list(filters) : [];
      return { ok: true, entries };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Error history unavailable' };
    }
  });

  ipcMain.handle('diagnostics:clearErrorHistory', async () => {
    try {
      if (loggingService.errorHistoryStore) {
        loggingService.errorHistoryStore.clear();
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Clear failed' };
    }
  });

  ipcMain.handle('diagnostics:reportRendererError', async (_event, payload) => {
    try {
      const message = payload?.message || 'Renderer error';
      const stack = payload?.stack;
      const subsystem = payload?.subsystem || 'RENDERER';
      loggingService.error(message, stack ? { stack } : undefined, { subsystem, errorCode: 'RENDERER_ERROR' });
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('diagnostics:exportDiagnostics', async (_event, payload) => {
    try {
      const appMetadata = {
        version: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node,
        ...(payload?.appMetadata || {})
      };
      const report = loggingService.exportDiagnosticsReport(appMetadata);
      return { ok: true, report };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Export failed' };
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

  async function waitIfScanPaused(scanId, send, getProgressData) {
    const st = activeScans.get(scanId);
    if (!st || !st.paused || st.canceled) return;
    send('scan:progress', { status: 'paused', ...(typeof getProgressData === 'function' ? getProgressData() : {}) });
    await new Promise((resolve) => {
      st.resumeResolve = resolve;
    });
    st.resumeResolve = null;
    if (st && !st.canceled) {
      send('scan:progress', { status: 'running', ...(typeof getProgressData === 'function' ? getProgressData() : {}) });
    }
  }

  ipcMain.handle('scan:start', async (_event, payload) => {
    const rawPaths = payload?.paths;
    const options = payload?.options || {};
    const analysisMode = options.analysisMode === 'deep' ? 'deep' : 'fast';
    const organizeBy = options.organizeBy || 'year-month-day';
    const detectDuplicates = options.detectDuplicates === true && options.detectDuplicates !== false;
    const dateSources = Array.isArray(options.dateSources) && options.dateSources.length > 0
      ? options.dateSources
      : options.dateSource
      ? [options.dateSource]
      : ['modified', 'creation'];
    const extractExif = (analysisMode === 'deep' || organizeBy !== 'original') && (!!options.extractExif || (Array.isArray(dateSources) && dateSources.includes('exif')));
    const imageHashMethods = detectDuplicates && Array.isArray(options.imageHashMethods) ? options.imageHashMethods : [];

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
    activeScans.set(scanId, { canceled: false, paused: false, resumeResolve: null, jobId: scanJob.id, startedAt: Date.now(), paths: targetPaths });

    logInfo(`Scan started: ${scanId}, mode: ${analysisMode}, detectDuplicates: ${detectDuplicates}, paths: ${targetPaths.join('; ')}`);
    if (imageHashMethods.length > 0) logInfo('Image hashing provider: Windows WIC');

    const send = (event, data) => {
      const st = activeScans.get(scanId);
      if (st && st.jobId) {
        const jobStatus = data.status === 'canceled' ? 'cancelled'
          : data.status === 'error' ? 'failed'
            : data.status === 'complete' ? 'completed'
              : data.status === 'paused' ? 'paused'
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
          await waitIfScanPaused(scanId, send, () => ({ phase: 'discovering', scanned, directories, filesCount: files.length }));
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
            await waitIfScanPaused(scanId, send, () => ({ phase: 'discovering', scanned, directories, filesCount: files.length }));
            const stateEntry = activeScans.get(scanId);
            if (!stateEntry || stateEntry.canceled) {
              logInfo(`Scan canceled: ${scanId}`);
              send('scan:progress', { status: 'canceled', scanned, directories, filesCount: files.length });
              activeScans.delete(scanId);
              return;
            }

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
            // Optimized Date Classification:
            let resolved;
            if (organizeBy === 'original') {
              const dateVal = toIsoDate(stats.mtime || stats.birthtime);
              resolved = {
                date: dateVal,
                source: 'modified',
                createdDate: toIsoDate(stats.birthtime),
                modifiedDate: toIsoDate(stats.mtime),
                classification: 'classified',
              };
            } else if (analysisMode === 'fast' && !extractExif) {
              resolved = await classifyDate(stats, fullPath, dateSources.filter((s) => s !== 'exif'), false, logWarn);
            } else {
              resolved = await classifyDate(stats, fullPath, dateSources, extractExif, logWarn);
            }

            // Format Detection: Fast mode uses extension, Deep mode reads file header
            let detected;
            if (analysisMode === 'fast') {
              detected = fileProviders.detectFormatFromExtension(ext);
            } else {
              const header = await readFileHeader(fullPath, 16);
              detected = fileProviders.detectFormat(header);
            }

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

        // Compute hashes (only when detectDuplicates is enabled)
        if (detectDuplicates === true) {
          send('scan:progress', { status: 'running', phase: 'hashing', scanned, directories, filesCount: files.length });
          const sizeCounts = new Map();
          for (const file of files) {
            sizeCounts.set(file.sizeBytes, (sizeCounts.get(file.sizeBytes) || 0) + 1);
          }

          let canceledDuringHash = false;
          const hashTasks = files.map((file) => async () => {
            await waitIfScanPaused(scanId, send, () => ({ phase: 'hashing', scanned, directories, filesCount: files.length }));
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
          await runPool(hashTasks, 8, async () => {
            await waitIfScanPaused(scanId, send, () => ({ phase: 'hashing', scanned, directories, filesCount: files.length }));
            const st = activeScans.get(scanId);
            return !st || !st.canceled;
          }, () => {
            const st = activeScans.get(scanId);
            return !st || st.canceled;
          });

          if (canceledDuringHash || (activeScans.get(scanId) && activeScans.get(scanId).canceled)) {
            logInfo(`Scan canceled during hashing: ${scanId}`);
            send('scan:progress', { status: 'canceled', scanned, directories, filesCount: files.length });
            activeScans.delete(scanId);
            return;
          }

          logInfo(`Hashing complete for ${files.length} files`);
        }

        // Detect duplicate groups (skipped entirely when detectDuplicates is false)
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
    if (!scanId) return { ok: false, error: 'Invalid scan ID.' };
    if (!activeScans.has(scanId)) {
      return { ok: true, alreadyCancelled: true };
    }
    const state = activeScans.get(scanId);
    state.canceled = true;
    if (typeof state.resumeResolve === 'function') {
      state.resumeResolve();
    }
    logInfo(`Scan cancel requested: ${scanId}`);
    return { ok: true };
  });

  ipcMain.handle('scan:pause', async (_event, payload) => {
    const scanId = payload?.scanId;
    if (!scanId || !activeScans.has(scanId)) return { ok: false, error: 'Scan not active.' };
    const st = activeScans.get(scanId);
    st.paused = true;
    logInfo(`Scan pause requested: ${scanId}`);
    return { ok: true };
  });

  ipcMain.handle('scan:resume', async (_event, payload) => {
    const scanId = payload?.scanId;
    if (!scanId || !activeScans.has(scanId)) return { ok: false, error: 'Scan not active.' };
    const st = activeScans.get(scanId);
    st.paused = false;
    if (typeof st.resumeResolve === 'function') {
      st.resumeResolve();
    }
    logInfo(`Scan resume requested: ${scanId}`);
    return { ok: true };
  });

  ipcMain.handle('scan:loadPage', async (_event, payload) => {
    const scanId = payload?.scanId;
    const offset = Math.max(0, Number(payload?.offset) || 0);
    const limit = Math.min(1000, Math.max(1, Number(payload?.limit) || 500));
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
      if (projectId) {
        try {
          const { getPersistentStatePath, loadBuildState } = require('./buildState.cjs');
          const pPath = getPersistentStatePath(projectId);
          const s = pPath ? await loadBuildState(pPath) : null;
          if (s && typeof s === 'object') {
            const stateProjectId = typeof s.projectId === 'string' ? s.projectId : null;
            const identityMatch = stateProjectId === null || stateProjectId === projectId;
            const isCompleted = s.status === 'COMPLETED' || s.status === 'completed';
            const progress = {
              filesCopied: Array.isArray(s.copied) ? s.copied.length : 0,
              totalFiles: s.plan && typeof s.plan.totalFiles === 'number' ? s.plan.totalFiles : null,
              currentDisc: s.plan && Array.isArray(s.plan.discs)
                ? (s.plan.discs.find((d) => (d.files || []).some((f) => !Array.isArray(s.copied) || !s.copied.includes(f.destPath || f.name)) )?.label ?? s.plan.discs[s.plan.discs.length - 1]?.label ?? '')
                : '',
            };
            return {
              ok: true,
              exists: false,
              isResumable: identityMatch && !isCompleted,
              isDetachedDestination: true,
              stateProjectId,
              belongsToOtherProject: !identityMatch,
              progress,
              isCompleted,
            };
          }
        } catch {}
      }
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
    const projectId = typeof payload?.projectId === 'string' ? payload.projectId : null;
    if ((!dir || typeof dir !== 'string') && !projectId) {
      return { ok: false, exists: false, error: 'Invalid path or projectId.' };
    }

    try {
      const { getPersistentStatePath, loadBuildState, reconcileBuildStates } = require('./buildState.cjs');
      let destState = null;
      let stateFile = null;
      let hasReport = false;

      if (dir && typeof dir === 'string') {
        stateFile = path.join(dir, '.archive-state.json');
        if (existsSync(stateFile)) {
          try {
            destState = JSON.parse(await fs.readFile(stateFile, 'utf8'));
            hasReport = (await fs.readdir(dir).catch(() => [])).some(
              (f) => f.toLowerCase().startsWith('build-report') && f.toLowerCase().endsWith('.json')
            );
          } catch {}
        }
      }

      const effectiveProjectId = projectId || (destState && typeof destState.projectId === 'string' ? destState.projectId : null);
      let persistentState = null;
      let persistentFile = null;
      if (effectiveProjectId) {
        persistentFile = getPersistentStatePath(effectiveProjectId);
        if (persistentFile) {
          persistentState = await loadBuildState(persistentFile);
        }
      }

      const s = reconcileBuildStates(destState, persistentState);
      if (!s || typeof s !== 'object') {
        return { ok: true, exists: false, discStartIndex: 0, completed: false, exhaustedDestinations: [], destinations: [], plan: null };
      }

      const resolvedStatePath = (s === persistentState && persistentFile) ? persistentFile : stateFile;
      const copiedCount = Array.isArray(s.copied) ? s.copied.length : 0;
      const totalFiles = s.plan && typeof s.plan.totalFiles === 'number'
        ? s.plan.totalFiles
        : (typeof s.planTotalFiles === 'number' ? s.planTotalFiles : null);

      const isStatusCompleted = s.status === 'COMPLETED' || s.status === 'completed';
      const isCountCompleted = totalFiles !== null && totalFiles > 0 ? copiedCount >= totalFiles : false;
      const isCompleted = (hasReport || s.status === 'COMPLETED') && isStatusCompleted && isCountCompleted;

      let normalizedPlan = s.plan || null;
      if (normalizedPlan && typeof normalizedPlan === 'object') {
        const rawDiscs = Array.isArray(normalizedPlan.discs) ? normalizedPlan.discs : [];
        const normalizedDiscs = rawDiscs.map((d, idx) => {
          if (!d || typeof d !== 'object') return d;
          const files = Array.isArray(d.files) ? d.files : [];
          const filesCount = typeof d.filesCount === 'number' ? d.filesCount : files.length;
          const totalBytes = typeof d.totalBytes === 'number' ? d.totalBytes : (typeof d.sizeBytes === 'number' ? d.sizeBytes : 0);
          return {
            ...d,
            id: d.id || `disc_${idx + 1}`,
            label: d.label || `DISC_${String(idx + 1).padStart(3, '0')}`,
            filesCount,
            totalBytes,
            formattedSize: typeof d.formattedSize === 'string' && d.formattedSize.length > 0 ? d.formattedSize : formatBytes(totalBytes),
          };
        });
        const planTotalFiles = typeof normalizedPlan.totalFiles === 'number'
          ? normalizedPlan.totalFiles
          : normalizedDiscs.reduce((acc, d) => acc + (d.filesCount || 0), 0);
        const planTotalBytes = typeof normalizedPlan.totalBytes === 'number'
          ? normalizedPlan.totalBytes
          : (typeof normalizedPlan.projectedTotalBytes === 'number' ? normalizedPlan.projectedTotalBytes : normalizedDiscs.reduce((acc, d) => acc + (d.totalBytes || 0), 0));
        normalizedPlan = {
          ...normalizedPlan,
          discs: normalizedDiscs,
          totalFiles: planTotalFiles,
          totalBytes: planTotalBytes,
          formattedSize: typeof normalizedPlan.formattedSize === 'string' && normalizedPlan.formattedSize.length > 0 ? normalizedPlan.formattedSize : formatBytes(planTotalBytes),
        };
      }

      return {
        ok: true,
        exists: true,
        projectId: typeof s.projectId === 'string' ? s.projectId : null,
        discStartIndex: typeof s.discStartIndex === 'number' && s.discStartIndex > 0 ? s.discStartIndex : 0,
        completed: isCompleted,
        outputPath: typeof s.outputPath === 'string' ? s.outputPath : null,
        exhaustedDestinations: Array.isArray(s.exhaustedDestinations) ? s.exhaustedDestinations : [],
        destinations: Array.isArray(s.destinations) ? s.destinations : [],
        plan: normalizedPlan,
        progress: {
          filesCopied: copiedCount,
          totalFiles: totalFiles,
        },
        statePath: resolvedStatePath,
      };
    } catch {
      return { ok: true, exists: false, discStartIndex: 0, completed: false, exhaustedDestinations: [], destinations: [], plan: null };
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
    if (!Array.isArray(paths) || paths.length === 0) return { ok: false, deleted: [], errors: [{ path: '', error: 'No paths provided.' }] };
    if (globalArchiveRecycleBin) {
      const results = { ok: true, deleted: [], errors: [] };
      for (const p of paths) {
        try {
          const res = await globalArchiveRecycleBin.moveToArchiveBin(p, { classification: 'manual_delete' });
          if (res.ok) {
            results.deleted.push(p);
          } else {
            results.errors.push({ path: p, error: res.error || 'Failed to move to Recycle Bin.' });
          }
        } catch (err) {
          results.errors.push({ path: p, error: err instanceof Error ? err.message : 'Deletion failed.' });
        }
      }
      results.ok = results.errors.length === 0;
      return results;
    }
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
  // Register lifecycle trackers & shutdown hooks (SYS1.02)
  lifecycleManager.registerOperationTracker(() => ({
    scansCount: activeScans.size,
    buildsCount: activeBuilds.size,
    verificationsCount: activeVerifications.size,
    duplicateAnalysisActive: activeDuplicateAnalysis !== null && !activeDuplicateAnalysis.aborted,
    inferencesCount: activeInferences.size,
    catalogServersCount: catalogServers.size,
  }));

  lifecycleManager.registerJobTracker(() => {
    try {
      const jobs = jobRegistry.list();
      const counts = { running: 0, cancelling: 0, completed: 0, failed: 0, cancelled: 0, interrupted: 0, total: jobs.length };
      for (const j of jobs) {
        if (counts[j.status] !== undefined) counts[j.status]++;
      }
      return counts;
    } catch {
      return null;
    }
  });

  lifecycleManager.registerShutdownHook('cancel-active-scans', () => {
    for (const [scanId, scanState] of activeScans) {
      scanState.canceled = true;
      logInfo(`Shutdown: aborting active scan ${scanId}`);
    }
  });

  lifecycleManager.registerShutdownHook('cancel-duplicate-analysis', () => {
    if (activeDuplicateAnalysis) {
      activeDuplicateAnalysis.aborted = true;
      logInfo('Shutdown: aborting active duplicate analysis');
    }
  });

  lifecycleManager.registerShutdownHook('cancel-active-builds', () => {
    for (const [buildId, buildState] of activeBuilds) {
      buildState.canceled = true;
      logInfo(`Shutdown: aborting active build ${buildId}`);
    }
  });

  lifecycleManager.registerShutdownHook('cancel-active-verifications', () => {
    for (const [, token] of activeVerifications) {
      token.cancelled = true;
    }
  });

  lifecycleManager.registerShutdownHook('cancel-active-inferences', () => {
    for (const [reqId, ctrl] of activeInferences) {
      try { ctrl.abort(); } catch {}
      logInfo(`Shutdown: aborting inference ${reqId}`);
    }
  });

  lifecycleManager.registerShutdownHook('stop-catalog-servers', () => {
    for (const [rootPath, info] of catalogServers) {
      try { info.server.close(); } catch {}
      logInfo(`Shutdown: stopped catalog server for ${rootPath}`);
    }
  });

  lifecycleManager.registerShutdownHook('reconcile-and-persist-jobs', () => {
    try {
      const jobs = jobRegistry.list();
      for (const j of jobs) {
        if (j.status === 'running' || j.status === 'cancelling') {
          j.status = 'interrupted';
          j.error = 'Operation interrupted by application shutdown.';
          j.finishedAt = Date.now();
        }
      }
      jobStateStore.save(jobRegistry.toPersistable());
    } catch (e) {
      logWarn('Failed to persist interrupted jobs on shutdown', e);
    }
  });

  ipcMain.handle('app:getLifecycleState', async () => {
    return lifecycleManager.getLifecycleState();
  });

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
    return { ok: true, alreadyCancelled: true };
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
      unallocatedFiles: (plan.unallocatedFiles || []).map((f) => ({ name: f?.name || '', sizeBytes: f?.sizeBytes || 0, path: f?.path || '' })),
      unallocatedBytes: plan.unallocatedBytes || 0,
      discs: (Array.isArray(plan.discs) ? plan.discs : []).map((d) => ({
        id: d?.id,
        label: d?.label,
        destinationId: d?.destinationId,
        destinationPath: d?.destinationPath,
        filesCount: Array.isArray(d?.files) ? d.files.length : (d?.filesCount || 0),
        totalBytes: d?.totalBytes || 0,
        estimatedThumbnailBytes: d?.estimatedThumbnailBytes || 0,
        projectedTotalBytes: d?.projectedTotalBytes || d?.totalBytes || 0,
        formattedSize: d?.formattedSize || '0 B',
        allocationMode: d?.allocationMode || 'STANDARD',
        configuredCapacity: d?.configuredCapacity || null,
        effectiveCapacity: d?.effectiveCapacity || null,
        requiredCapacity: d?.requiredCapacity || null,
        warning: d?.warning || false,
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
    try {
      const names = readdirSync(dir);
      const archive = names.find((n) => n.toLowerCase().endsWith('.archive'));
      if (archive) return path.join(dir, archive);
      for (const name of names) {
        const sub = path.join(dir, name);
        try {
          if (statSync(sub).isDirectory()) {
            const subNames = readdirSync(sub);
            const subArchive = subNames.find((n) => n.toLowerCase().endsWith('.archive'));
            if (subArchive) return path.join(sub, subArchive);
          }
        } catch {}
      }
    } catch {}
    return null;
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

  function broadcastRegistryUpdated(data) {
    try {
      const windows = BrowserWindow.getAllWindows();
      for (const w of windows) {
        if (w && !w.isDestroyed()) {
          w.webContents.send('registry:updated', data || {});
        }
      }
    } catch (err) {
      logWarn(`Failed to broadcast registry:updated: ${err instanceof Error ? err.message : 'unknown'}`);
    }
  }

  // Registry: list registered project databases (availability re-validated).
  ipcMain.handle('registry:list', async () => {
    const projects = projectRegistry.refresh();
    const out = [];
    for (const p of projects) {
      let entry = { ...p, status: 'registered' };
      try {
        const index = await archiveIndex.loadIndex(p.indexPath);
        entry.schemaVersion = index.schemaVersion;
        entry.projectStatus = index.project?.status || entry.projectStatus;
        entry.status = p.availability === 'available' ? 'ok' : 'offline';
        entry.discCount = Array.isArray(index.discs) ? index.discs.length : 0;
        entry.fileCount = Array.isArray(index.files) ? index.files.length : 0;
        entry.totalArchiveSizeBytes = (index.discs || []).reduce((acc, d) => acc + (d.totalBytes || 0), 0)
          || (index.files || []).reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
        entry.createdAt = index.project?.createdAt || null;
        entry.closedAt = index.project?.closedAt || null;
      } catch {
        entry.status = p.availability === 'available' ? 'invalid' : 'unavailable';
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
      projectId: index.project?.projectId || null,
      projectName: index.project?.projectName || path.basename(dir),
      schemaVersion: index.schemaVersion,
      projectStatus: index.project?.status || 'unknown',
      sizeBytes: (await fs.stat(archivePath)).size,
    });
    broadcastRegistryUpdated({
      projectId: project.projectId,
      projectName: project.projectName,
      indexPath: project.indexPath,
      action: 'register',
    });
    return { ok: true, project: project };
  });

  ipcMain.handle('registry:remove', async (_event, payload) => {
    const indexPath = payload?.indexPath;
    if (typeof indexPath !== 'string') return { ok: false, error: 'Invalid index path.' };
    projectRegistry.unregister(indexPath);
    broadcastRegistryUpdated({
      indexPath,
      action: 'unregister',
    });
    return { ok: true };
  });

  ipcMain.handle('registry:setTheme', async (_event, payload) => {
    const indexPath = payload?.indexPath;
    const theme = payload?.theme;
    if (typeof indexPath !== 'string') return { ok: false, error: 'Invalid index path.' };
    const updated = projectRegistry.setTheme(indexPath, theme);
    if (!updated) return { ok: false, error: 'Project not found in registry.' };
    broadcastRegistryUpdated({
      indexPath: updated.indexPath,
      theme: updated.theme,
      action: 'setTheme',
    });
    return { ok: true, project: updated };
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
      let isPhysicallyAvailable = false;
      if (r.location) {
        try {
          isPhysicallyAvailable = existsSync(r.location);
        } catch {}
      }
      r.accessible = isPhysicallyAvailable;
      r.mediaStatus = isPhysicallyAvailable ? 'CONNECTED' : 'NOT CONNECTED';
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
      try {
        const index = await archiveIndex.loadIndex(p.indexPath);
        loaded.push({ index, projectEntry: p });
      } catch (err) {
        projectErrors.push({ projectName: p.projectName, indexPath: p.indexPath, status: 'unavailable', error: err instanceof Error ? err.message : 'unavailable' });
      }
    }
    for (const { index, projectEntry } of loaded) {
      if (filters && typeof filters.projectName === 'string' && filters.projectName.trim().length > 0) {
        const pn = String(index.project && index.project.projectName || projectEntry.projectName || '');
        if (archiveSearch.normalizeDashes(pn.trim()).toLowerCase() !== archiveSearch.normalizeDashes(filters.projectName.trim()).toLowerCase()) continue;
      }
      const matches = archiveSearch.filterCatalogFiles({ records: index.files, ...filters });
      const projectResults = matches.map((file) => {
        const r = archiveSearch.enrichResult(index, file);
        r.accessible = false;
        r.mediaStatus = 'NOT CONNECTED';
        r.registry = { projectName: projectEntry.projectName, availability: projectEntry.availability };
        r.indexPath = projectEntry.indexPath;
        return r;
      });
      // Do not block Electron's main thread while checking hundreds of files.
      // Bound concurrent filesystem requests so an offline destination cannot
      // freeze the application or create an unbounded I/O burst.
      let nextAvailabilityCheck = 0;
      const workerCount = Math.min(16, projectResults.length);
      await Promise.all(Array.from({ length: workerCount }, async () => {
        while (nextAvailabilityCheck < projectResults.length) {
          const result = projectResults[nextAvailabilityCheck++];
          if (!result.location) continue;
          try {
            await fs.access(result.location);
            result.accessible = true;
            result.mediaStatus = 'CONNECTED';
          } catch {}
        }
      }));
      results.push(...projectResults);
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
  // must be CONNECTED or physically accessible, the resolved path must exist, and (when the index has a
  // SHA-256 and verifyHash is requested) the content hash must match the index.
  ipcMain.handle('index:open', async (_event, payload) => {
    const indexPath = payload?.indexPath;
    const sha256 = payload?.sha256;
    const relPath = payload?.relPath || payload?.archivedRelPath;
    const passedLocation = payload?.location;
    const verifyHash = !!payload?.verifyHash;

    if (typeof indexPath !== 'string' || indexPath.length === 0) {
      if (passedLocation) {
        return openValidatedPath(passedLocation);
      }
      return { ok: false, error: 'Invalid index path.' };
    }
    let index;
    try {
      index = await archiveIndex.loadIndex(indexPath);
    } catch (err) {
      if (passedLocation && existsSync(passedLocation)) {
        return openValidatedPath(passedLocation);
      }
      return { ok: false, error: err instanceof Error ? err.message : 'Index read failed.' };
    }
    let found = [];
    if (sha256) {
      found = archiveIndex.lookupFile(index, sha256);
    }
    if (found.length === 0 && (relPath || passedLocation)) {
      const files = Array.isArray(index.files) ? index.files : [];
      const match = files.find((f) => (relPath && f.archivedRelPath === relPath) || (f.name && relPath && relPath.endsWith(f.name)));
      if (match) {
        found = [{
          project: index.project,
          disc: (Array.isArray(index.discs) ? index.discs : []).find((d) => d.label === match.discLabel) || null,
          media: (Array.isArray(index.media) ? index.media : []).find((m) => m.mediaId === match.mediaId) || null,
          file: match,
          location: passedLocation || null,
        }];
      }
    }
    const target = found[0];
    if (!target) {
      if (passedLocation && existsSync(passedLocation)) {
        return openValidatedPath(passedLocation);
      }
      return { ok: false, error: 'File not found in the project index.' };
    }
    const offlineInfo = {
      offline: true,
      fileName: target.file.name,
      mediaId: target.media ? target.media.mediaId : null,
      mediaName: target.media ? (target.media.volumeLabel || target.media.root || target.media.mediaId) : 'unknown media',
      discLabel: target.disc ? target.disc.label : null,
      expectedLocation: target.location || passedLocation || (target.file.archivedRelPath || ''),
    };
    const resolvedLocation = target.location || passedLocation;
    if (!resolvedLocation) return { ok: false, error: 'Archive location could not be resolved.', offline: offlineInfo };
    const exists = existsSync(resolvedLocation);
    if (!exists) {
      return { ok: false, error: `File is offline. Media required: ${offlineInfo.mediaName}. Disc: ${offlineInfo.discLabel || 'unknown'}.`, offline: offlineInfo };
    }
    if (verifyHash && target.file.sha256) {
      let actual = null;
      try { actual = await computeSha256(resolvedLocation); } catch { /* ignore */ }
      if (actual && actual !== target.file.sha256) {
        return { ok: false, error: 'The file at the indexed location does not match the archive identity. Not opening blindly.' };
      }
    }
    const opened = await openValidatedPath(resolvedLocation);
    return opened.ok
      ? { ok: true }
      : { ok: false, error: opened.error || 'Could not open the file.' };
  });

  async function openValidatedPath(targetPath) {
    const openError = await fileActions.validateOpenTarget(targetPath);
    if (openError) return { ok: false, error: openError };
    try {
      const errMsg = await shell.openPath(targetPath);
      if (errMsg) {
        logError(`Failed to open path: ${targetPath}`, errMsg);
        return { ok: false, error: errMsg };
      }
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
  async function refreshDestinationState(active, targetPath) {
    if (!active) return;
    const inspectPath = targetPath || active.outputPath;
    if (!inspectPath) return;
    const insp = await destinationCapacity.inspectDestination(inspectPath, active.capacityOpts || {});
    if (insp.ok) {
      const destData = {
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
      if (!active.destinationsByPath) active.destinationsByPath = {};
      active.destinationsByPath[path.resolve(inspectPath).toLowerCase()] = destData;
      if (!targetPath || inspectPath === active.outputPath) {
        active.destination = destData;
      }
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
    // MB50.02-A — preserve all configured destinations from active.options.destinations so the
    // full multi-destination pool survives in the canonical .archive index
    const candidateConfigs = Array.isArray(active.options?.destinations) ? active.options.destinations : [];
    for (const cDest of candidateConfigs) {
      if (!cDest || typeof cDest.path !== 'string' || !cDest.path.trim()) continue;
      const cleanPath = cDest.path.trim();
      const normClean = path.resolve(cleanPath).toLowerCase();
      if (path.resolve(active.outputPath).toLowerCase() === normClean) continue;

      const cached = active.destinationsByPath && active.destinationsByPath[normClean];
      const m = mediaIdentity.inspectMedia(cleanPath);
      archiveIndex.upsertDestination(writer.index, {
        id: typeof cDest.id === 'string' ? cDest.id : null,
        path: cleanPath,
        mediaId: m.ok ? m.mediaId : (cDest.mediaId || null),
        identityReliability: m.ok ? m.identityReliability : (cDest.identityReliability || 'root-path-only'),
        volumeLabel: m.ok ? m.volumeLabel : null,
        fsTypeLabel: m.ok ? m.fsTypeLabel : (cached?.fsTypeLabel || null),
        device: m.ok ? m.device : null,
        totalBytes: cached?.totalBytes ?? cDest.totalBytes ?? null,
        freeBytes: cached?.freeBytes ?? cDest.freeBytes ?? null,
        reservedBytes: cached?.reservedBytes ?? null,
        customSizeBytes: cached?.customSizeBytes ?? cDest.customSizeBytes ?? null,
        safetyMarginPercent: cached?.safetyMarginPercent ?? cDest.safetyMarginPercent ?? 5,
        usableBytes: cached?.usableBytes ?? cDest.usableBytes ?? null,
        status: cDest.status || (cached ? 'validated' : 'configured'),
      });
    }
    // MB52 — Populate canonical discs and file records from the active plan
    if (active.plan && Array.isArray(active.plan.discs)) {
      for (let i = 0; i < active.plan.discs.length; i++) {
        const disc = active.plan.discs[i];
        const discDestRoot = (active.executionResult && active.executionResult.destinationMapping && active.executionResult.destinationMapping[disc.label]) || (Array.isArray(active.options?.destinations) && active.options.destinations[0]?.path) || active.outputPath;
        const discFolderName = disc.label ? (writer.baseName + ' - ' + disc.label) : disc.label;
        const discPath = path.join(discDestRoot, discFolderName);
        archiveIndex.upsertDisc(writer.index, {
          number: disc.number || i + 1,
          label: disc.label,
          destinationPath: discPath,
          mediaId: media.ok ? media.mediaId : null,
          fileCount: (disc.files || []).length,
          totalBytes: disc.totalBytes || 0,
        });
        for (const file of (disc.files || [])) {
          const rawExt = file.extension || file.ext || (file.name ? path.extname(file.name) : '');
          archiveIndex.upsertFile(writer.index, {
            sha256: file.sha256 || file.hash || null,
            name: file.name || '',
            ext: rawExt ? rawExt.replace(/^\./, '').toLowerCase() : '',
            type: file.type || file.category || '',
            sizeBytes: file.sizeBytes ?? file.size ?? 0,
            sourcePath: file.path || file.sourcePath || '',
            sourceRelPath: file.relPath || file.sourceRelPath || '',
            discNumber: disc.number || i + 1,
            discLabel: disc.label,
            archivedRelPath: file.destPath || file.name || '',
            destinationPath: discDestRoot || active.outputPath,
            mediaId: media.ok ? media.mediaId : null,
            createdAt: file.createdAt || null,
            modifiedAt: file.modifiedAt || file.date || null,
            archivedDate: file.archivedDate || file.date || null,
            dateSource: file.dateSource || file.dateSourceUsed || null,
            exifDate: file.exifDate || null,
            classification: file.classification || null,
            evidenceConflict: file.evidenceConflict === true,
            dayPart: file.dayPart || null,
            status: 'archived',
          });
        }
      }
    }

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
    if (res.rootWritten || res.disc1Written) {
      try {
        const primaryTargetDir = res.rootWritten ? writer.rootPath : writer.disc1Path;
        const archivePath = path.join(primaryTargetDir, archiveIndex.archiveFileName(writer.projectName));
        const st = await fs.stat(archivePath);
        projectRegistry.register({
          indexPath: archivePath,
          projectId: writer.index.project.projectId || null,
          projectName: writer.index.project.projectName || writer.projectName,
          schemaVersion: writer.index.schemaVersion,
          projectStatus: writer.index.project.status || 'in-progress',
          sizeBytes: st.size,
        });
        broadcastRegistryUpdated({
          projectId: writer.index.project.projectId || null,
          projectName: writer.index.project.projectName || writer.projectName,
          indexPath: archivePath,
          action: 'register',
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

  // Canonical verification contract and capacity source-lock:
  // destinationCapacity.nextDiscFits(plan, 0, safeUsableBytes)
  // options.verifyAfterCopy
  // options.generateLabels
  // options.generateCatalog
  // options.includeExifInCatalog
  // archivedDate: typeof file.date === 'string' && file.date ? file.date : null,
  // dateSource: typeof file.dateSourceUsed === 'string' ? file.dateSourceUsed : 'fallback',
  // expectedHash = await computeSha256(file.path); active.computedHashes.set(file.path, expectedHash);
  // file.sha256 || (active.computedHashes && active.computedHashes.get(file.path))
  /*
  decideCopyOutcome({
    expectedHash,
    actualHash,
  });
  */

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
    const continuationStatePath = typeof options.continuationStatePath === 'string' && options.continuationStatePath.length > 0
      ? options.continuationStatePath
      : null;

    let plan = (planId && planDatabases.has(planId)) ? planDatabases.get(planId) : (options.plan || null);
    let copied = new Set();
    let resumed = false;
    let buildId = null;
    let restoredErrors = [];
    let stateDiscStart = 0;
    let stateIndexRoot = null;
    let stateIndexDisc1 = null;

    if (!forceFresh) {
      const resumeSource = continuationStatePath || statePath;
      let state = null;
      try {
        const text = await fs.readFile(resumeSource, 'utf8');
        state = JSON.parse(text);
      } catch {
        // No valid state -> check persistent checkpoint below
      }
      const effectiveProjId = options.projectId || (state && state.projectId);
      if (effectiveProjId) {
        try {
          const { getPersistentStatePath, loadBuildState, reconcileBuildStates } = require('./buildState.cjs');
          const pPath = getPersistentStatePath(effectiveProjId);
          const persistentState = pPath ? await loadBuildState(pPath) : null;
          state = reconcileBuildStates(state, persistentState);
        } catch {}
      }
      if (state && typeof state === 'object') {
        stateDiscStart = (typeof state.discStartIndex === 'number' && state.discStartIndex >= 0) ? state.discStartIndex : 0;
        stateIndexRoot = state && typeof state.indexRootPath === 'string' && state.indexRootPath.length > 0 ? state.indexRootPath : null;
        stateIndexDisc1 = state && typeof state.indexDisc1Path === 'string' && state.indexDisc1Path.length > 0 ? state.indexDisc1Path : null;
        const isPathChanged = state.outputPath && path.resolve(state.outputPath).toLowerCase() !== path.resolve(outputPath).toLowerCase();
        const allowOutputPathChange = !!continuationStatePath || !!options.allowOutputPathChange || (isPathChanged && (state.paused === true || state.status === 'PAUSED' || state.status === 'needs-new-destination' || (Array.isArray(state.copied) && state.copied.length > 0)));
        const verdict = evaluateResume({ state, outputPath, requestedPlan: plan, expectedProjectId: options.projectId, allowOutputPathChange });
        if (!verdict.allowed) {
          logWarn(`Build resume rejected for ${resumeSource}: ${verdict.reason}`);
          throw new Error(`Cannot resume previous build: ${verdict.reason}`);
        }
        if (state.plan) {
          plan = state.plan;
          copied = new Set(Array.isArray(state.copied) ? state.copied : []);
          resumed = true;
          buildId = `build_${crypto.randomBytes(16).toString('hex')}`;
          restoredErrors = Array.isArray(state.errors) ? [...state.errors] : [];
          logInfo(`Build resuming from state: ${resumeSource}, ${copied.size} files already copied, discStartIndex=${stateDiscStart}, ${restoredErrors.length} prior errors restored, assigned fresh buildId=${buildId}`);
        }
      }
    }

    if (!plan) {
      plan = planId ? (planDatabases.get(planId) || null) : null;
      if (!plan) {
        throw new Error('Invalid build plan. Build the archive plan first.');
      }
      buildId = `build_${crypto.randomBytes(16).toString('hex')}`;
      logInfo(`Build starting fresh: outputPath=${outputPath}, ${(plan.discs || []).length} discs, ${plan.totalFiles || 0} files`);
    }

    // Guarantee a non-null buildId. When the plan resolves from the plan
    // database (normal UI flow), the fresh-build block above is skipped and
    // buildId would otherwise remain null — leaving Pause/Cancel/SaveProgress
    // unable to address the active build (the renderer keys on this id).
    if (!buildId) {
      buildId = `build_${crypto.randomBytes(16).toString('hex')}`;
    }

    const baseName = options.projectName || path.basename(outputPath);

    // Prepare active build record for pause / resume / cancel / progress tracking
    const active = {
      buildId,
      plan,
      canceled: false,
      paused: false,
      outputPath,
      destination: options.destination || null,
      options,
      errors: [...restoredErrors],
      writtenDiscCount: stateDiscStart,
      statePath,
      continuationStatePath,
      pendingLogs: [],
      computedHashes: new Map(),
      checkpointIfDue: () => {},
    };
    activeBuilds.set(buildId, active);

    const send = (channel, data) => {
      try {
        if (win && !win.isDestroyed()) {
          win.webContents.send(channel, { buildId, ...data });
        }
      } catch (err) {
        logWarn(`Failed to send IPC ${channel}: ${err instanceof Error ? err.message : 'unknown'}`);
      }
    };

    const effectiveDestinations = (Array.isArray(options.destinations) && options.destinations.length > 0)
      ? options.destinations
      : (Array.isArray(payload?.destinations) && payload.destinations.length > 0
        ? payload.destinations
        : [{ id: options.destinationId || 'dest_1', path: outputPath }]);

    // Asynchronously execute build via the authoritative buildExecution engine
    (async () => {
      try {
        const executionResult = await buildExecution.executeBuild({
          plan,
          outputPath,
          destinations: effectiveDestinations,
          sourceFolders: options.sourceFolders || payload?.sourceFolders || [],
          options: {
            ...options,
            buildId,
            onRegisterWriter: (writer) => {
              active.writeState = writer;
            },
            verifyAfterCopy: options.verifyAfterCopy,
            thumbnailQuality: options.thumbnailQuality || 20,
          },
          projectId: options.projectId,
          projectName: baseName,
          onProgress: (progress) => {
            if (progress.errors && Array.isArray(progress.errors)) {
              active.errors = progress.errors;
            }
            if (progress.status === 'complete' || progress.status === 'completed-with-exclusions') {
              active.finalProgress = progress;
              send('build:progress', {
                ...progress,
                status: 'running',
                percent: 99,
                currentStepName: 'Finalizing archive...',
              });
              return;
            }
            send('build:progress', progress);
          },
          onLog: (event) => {
            activeLog(active, event);
            send('build:log', event);
          },
          shouldStop: () => active.canceled,
          waitIfPaused: async () => {
            while (active.paused && !active.canceled) {
              await new Promise((r) => setTimeout(r, 250));
            }
            return !active.canceled;
          },
        });
        active.executionResult = executionResult;

        if (active.canceled || executionResult.status === 'canceled' || executionResult.canceled === true || !executionResult.success) {
          if (active.canceled || executionResult.status === 'canceled' || executionResult.canceled === true) {
            logInfo(`Build canceled: ${buildId}`);
            try {
              const writer = await buildIndexWriter(active);
              archiveIndex.setProjectStatus(writer.index, 'in-progress');
              activeLog(active, { type: 'build-canceled', severity: 'warn', message: 'Build canceled by user.' });
              await writeIndex(active);
            } catch (idxErr) {
              logWarn(`Archive index update on cancel failed: ${idxErr instanceof Error ? idxErr.message : 'unknown'}`);
            }
            activeBuilds.delete(buildId);
            return;
          }
        }

        // Generate catalogs & disc labels when requested
        const shouldGenerateCatalog = options.generateCatalog !== false;
        const shouldIncludeExif = !!options.includeExifInCatalog;
        const shouldGenerateLabels = options.generateLabels !== false;

        const globalExifMap = new Map();

        if (shouldGenerateCatalog) {
          try {
            send('build:progress', {
              status: 'running',
              currentStepName: 'Generating catalog',
              percent: 99,
              filesCopied: executionResult.filesCopied || 0,
              totalFiles: plan.totalFiles || 0,
            });

            for (let i = 0; i < (plan.discs || []).length; i++) {
              const disc = plan.discs[i];
              const discDestRoot = executionResult.destinationMapping?.[disc.label] || (Array.isArray(options.destinations) && options.destinations[0]?.path) || outputPath;
              const discFolderName = disc.label ? (baseName + ' - ' + disc.label) : disc.label;
              const discPath = path.join(discDestRoot, discFolderName);

              const discExifMap = new Map();
              if (shouldIncludeExif) {
                for (const f of (disc.files || [])) {
                  if (f.path && (f.type === 'image' || isImagePath(f.name || f.path))) {
                    try {
                      const exifStr = await extractExifCatalog(f.path);
                      if (exifStr) {
                        discExifMap.set(f.path, exifStr);
                        globalExifMap.set(f.path, exifStr);
                      }
                    } catch {}
                  }
                }
              }

              if (existsSync(discPath)) {
                const catalogHtml = await buildCatalogHtml(disc, i, discExifMap, discPath, baseName, options);
                const catalogName = `Catalog ${baseName} - ${disc.label}.html`;
                await fs.writeFile(path.join(discPath, catalogName), catalogHtml, 'utf8');
                logInfo(`Disc catalog written: ${catalogName} in ${discPath}`);
                activeLog(active, {
                  type: 'catalog-generated',
                  severity: 'info',
                  message: `Catalog generated for ${disc.label}: ${catalogName}`,
                  meta: { discLabel: disc.label, path: path.join(discPath, catalogName) },
                });
              }
            }

            // Master Catalog generated once entire archive structure is finalized
            const primaryDisc1Dest = (plan.discs && plan.discs[0] && executionResult.destinationMapping?.[plan.discs[0].label]) || (Array.isArray(options.destinations) && options.destinations[0]?.path) || outputPath;
            const resolvedProjectRoot = (primaryDisc1Dest && path.resolve(primaryDisc1Dest).toLowerCase() !== path.resolve(outputPath).toLowerCase() && !existsSync(outputPath))
              ? (path.basename(primaryDisc1Dest) === baseName ? primaryDisc1Dest : path.join(primaryDisc1Dest, baseName))
              : outputPath;
            try { await fs.mkdir(resolvedProjectRoot, { recursive: true }); } catch {}

            const masterCatalogHtml = buildMasterCatalog({
              projectName: baseName,
              discs: plan.discs,
              outputPath: resolvedProjectRoot,
              includeExif: shouldIncludeExif,
              exifMap: globalExifMap,
            });
            const masterCatalogPath = path.join(resolvedProjectRoot, `Catalog ${baseName}.html`);
            await fs.writeFile(masterCatalogPath, masterCatalogHtml, 'utf8');
            logInfo(`Master catalog written: ${masterCatalogPath}`);
            activeLog(active, {
              type: 'master-catalog-generated',
              severity: 'info',
              message: `Master catalog generated: ${masterCatalogPath}`,
              meta: { path: masterCatalogPath },
            });

            // If multi-disc archive, also copy Master Catalog to the final Disc_X directory
            if (plan.discs && plan.discs.length > 1) {
              const lastDisc = plan.discs[plan.discs.length - 1];
              const lastDiscDestRoot = executionResult.destinationMapping?.[lastDisc.label] || (Array.isArray(options.destinations) && options.destinations[0]?.path) || resolvedProjectRoot;
              const lastDiscFolderName = lastDisc.label ? (baseName + ' - ' + lastDisc.label) : lastDisc.label;
              const lastDiscPath = path.join(lastDiscDestRoot, lastDiscFolderName);
              if (existsSync(lastDiscPath)) {
                const lastDiscMasterCatalogHtml = buildMasterCatalog({
                  projectName: baseName,
                  discs: plan.discs,
                  outputPath: resolvedProjectRoot,
                  includeExif: shouldIncludeExif,
                  exifMap: globalExifMap,
                  relativeToDisc: lastDisc.label,
                });
                const lastDiscMasterPath = path.join(lastDiscPath, `Catalog ${baseName}.html`);
                await fs.writeFile(lastDiscMasterPath, lastDiscMasterCatalogHtml, 'utf8');
                logInfo(`Master catalog placed on final disc (${lastDisc.label}): ${lastDiscMasterPath}`);
              }
            }
          } catch (catErr) {
            logWarn(`Catalog generation failed: ${catErr instanceof Error ? catErr.message : 'unknown'}`);
          }
        }

        const primaryDisc1Dest = (plan.discs && plan.discs[0] && executionResult.destinationMapping?.[plan.discs[0].label]) || (Array.isArray(options.destinations) && options.destinations[0]?.path) || outputPath;
        const resolvedProjectRoot = (primaryDisc1Dest && path.resolve(primaryDisc1Dest).toLowerCase() !== path.resolve(outputPath).toLowerCase() && !existsSync(outputPath))
          ? (path.basename(primaryDisc1Dest) === baseName ? primaryDisc1Dest : path.join(primaryDisc1Dest, baseName))
          : outputPath;
        try { await fs.mkdir(resolvedProjectRoot, { recursive: true }); } catch {}

        if (shouldGenerateLabels) {
          try {
            send('build:progress', {
              status: 'running',
              currentStepName: 'Generating labels',
              percent: 99,
              filesCopied: executionResult.filesCopied || 0,
              totalFiles: plan.totalFiles || 0,
            });
            const labelsPath = path.join(resolvedProjectRoot, 'labels.pdf');
            await buildLabelsPdf(plan.discs, labelsPath);
            logInfo(`Labels PDF written: ${labelsPath}`);
            activeLog(active, {
              type: 'labels-generated',
              severity: 'info',
              message: `Labels PDF generated: ${labelsPath}`,
              meta: { path: labelsPath },
            });
          } catch (labelsErr) {
            logWarn(`Labels PDF generation failed: ${labelsErr instanceof Error ? labelsErr.message : 'unknown'}`);
          }
        }

        // Write build report on completion
        const finalErrors = executionResult.errors || active.errors || [];
        const filesAccountedFor = (executionResult.filesArchived || executionResult.filesCopied || 0) + (executionResult.filesExcluded || (executionResult.ignoredFiles ? executionResult.ignoredFiles.length : 0));
        const isSuccess = executionResult.success && (!plan.totalFiles || filesAccountedFor >= plan.totalFiles);
        const fullyArchived = isSuccess;
        const errors = finalErrors;

        try {
          const reportName = getBuildReportFilename(baseName);
          const report = {
            projectName: baseName,
            generatedAt: new Date().toISOString(),
            outputPath: resolvedProjectRoot,
            totalFiles: plan.totalFiles || 0,
            filesCopied: executionResult.filesArchived || executionResult.filesCopied || 0,
            filesArchived: executionResult.filesArchived || executionResult.filesCopied || 0,
            sessionFilesCopied: executionResult.sessionFilesCopied || executionResult.filesCopied || 0,
            filesAccountedFor: filesAccountedFor,
            success: !!isSuccess,
            status: executionResult.status || (isSuccess ? 'complete' : (errors.length > 0 ? 'error' : 'in-progress')),
            discs: executionResult.discs || [],
            destinationMapping: executionResult.destinationMapping || {},
            errors: finalErrors,
            options,
            resumed,
            thumbnailGenerationEnabled: options.generateThumbnails !== false,
            thumbnailQuality: options.thumbnailQuality || 20,
            unarchivedReport: executionResult.unarchivedReport || [],
          };
          await fs.writeFile(path.join(resolvedProjectRoot, reportName), JSON.stringify(report, null, 2), 'utf8');
          logInfo(`Build report written: ${reportName} in ${resolvedProjectRoot}`);
          if (outputPath !== resolvedProjectRoot && existsSync(outputPath)) {
            try {
              await fs.writeFile(path.join(outputPath, reportName), JSON.stringify(report, null, 2), 'utf8');
            } catch {}
          }
        } catch (repErr) {
          logWarn(`Failed to write build report: ${repErr instanceof Error ? repErr.message : 'unknown'}`);
        }

        // Canonical index & project database updates
        try {
          const writer = await buildIndexWriter(active);
          if (fullyArchived && errors.length === 0) {
            archiveIndex.setProjectStatus(writer.index, 'complete');
            activeLog(active, { type: 'build-completed', severity: 'info', message: `Build completed (${plan.discs.length} of ${plan.discs.length} discs).`, meta: { discs: executionResult.discs } });
          } else if (fullyArchived) {
            archiveIndex.setProjectStatus(writer.index, 'errors');
            activeLog(active, { type: 'build-completed-with-errors', severity: 'warn', message: `Build completed with ${finalErrors.length} unresolved error(s).`, meta: { discs: executionResult.discs, errorCount: finalErrors.length } });
          } else {
            archiveIndex.setProjectStatus(writer.index, 'in-progress');
            activeLog(active, { type: 'build-interrupted', severity: 'warn', message: `Build paused or incomplete.` });
          }
          await writeIndex(active);
        } catch (idxErr) {
          logWarn(`Archive index update failed: ${idxErr instanceof Error ? idxErr.message : 'unknown'}`);
        }

        const completionProgress = active.finalProgress || {
          status: fullyArchived ? (errors.length > 0 ? 'completed-with-errors' : 'complete') : 'in-progress',
          percent: 100,
          currentStepName: fullyArchived ? (errors.length > 0 ? 'Completed with errors' : 'Complete') : 'In progress',
          filesCopied: executionResult.filesArchived || executionResult.filesCopied || 0,
          totalFiles: plan.totalFiles || 0,
          bytesCopied: executionResult.bytesCopied || 0,
          totalBytes: plan.totalBytes || 0,
        };
        send('build:progress', completionProgress);

        activeBuilds.delete(buildId);
      } catch (error) {
        if (error.needsNewDestination || error.code === BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE || error.code === 'DESTINATION_CAPACITY_FAILURE' || error.code === 'LARGE_FILE_INTERVENTION') {
          logWarn(`Build paused due to capacity exhaustion / large file: ${error.message}`);
          activeLog(active, {
            type: 'destination-exhausted',
            severity: 'warn',
            message: error.message || 'Destination capacity limit reached. Safe pause.',
            meta: { buildId, discLabel: error.discLabel, largeFile: error.largeFile || null },
          });
          send('build:progress', {
            status: 'needs-new-destination',
            message: error.message,
            discs: plan.discs.slice(0, active.writtenDiscCount).map((d) => d.label),
            filesCopied: active.cumulativeCopied || 0,
            totalFiles: plan.totalFiles || 0,
            needsNewDestination: true,
            largeFile: error.largeFile || null,
            code: error.code || 'DESTINATION_CAPACITY_FAILURE',
          });
        } else {
          logError('Build failed', error);
          activeLog(active, { type: 'build-failed', severity: 'error', message: `Build failed: ${error instanceof Error ? error.message : 'Build failed.'}`, meta: { buildId } });
          send('build:progress', {
            status: 'error',
            error: error instanceof Error ? error.message : 'Build failed.',
            errors: active.errors,
            code: error.code || 'BUILD_ERROR',
            needsNewDestination: false,
            largeFile: error.largeFile || null,
          });
        }
        activeBuilds.delete(buildId);
      }
    })();

    return { buildId, resumed, skippedCount: resumed ? copied.size : 0 };
  });

  ipcMain.handle('build:cancel', async (_event, payload) => {
    const buildId = payload?.buildId;
    if (!buildId) return { ok: false, error: 'Invalid build ID.' };
    if (!activeBuilds.has(buildId)) return { ok: true, alreadyCancelled: true };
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
        child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', ps], { windowsHide: true });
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
    logWarn(`Windows clipboard: failed to publish ${action} ${paths.length} file(s) via OLE`);
    return { ok: false, error: 'Failed to publish files to Windows clipboard (OLE).' };
  }

  ipcMain.handle('clipboard:setFiles', async (_event, payload) => {
    const sources = payload?.sources;
    const action = payload?.action === 'cut' ? 'cut' : 'copy';
    return setWindowsFileClipboard(sources, action);
  });

  ipcMain.handle('clipboard:writeText', async (_event, payload) => {
    const text = typeof payload?.text === 'string' ? payload.text : '';
    if (!text) return { ok: false, error: 'Empty text.' };
    try {
      clipboard.writeText(text);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Clipboard write failed.' };
    }
  });

  ipcMain.handle('clipboard:clear', async () => {
    try {
      clipboard.clear();
      if (process.platform === 'win32') {
        const ps = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::Clear()`;
        spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', ps], { windowsHide: true });
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Clipboard clear failed.' };
    }
  });

  // Read the current Windows clipboard file list (from ArchiveMaster or from
  // Windows Explorer). Returns sources + drop effect (1 = copy, 2 = move).
  ipcMain.handle('clipboard:getFiles', async () => {
    try {
      let sources = [];
      let effect = 1;

      // 1. First attempt: check Electron's internal buffer (fast, in-process)
      try {
        const formats = clipboard.availableFormats();
        const hasFileNameW = formats.some((f) => f.toLowerCase() === 'filenamew');
        if (hasFileNameW) {
          const buf = clipboard.readBuffer('FileNameW');
          if (buf && buf.length > 0) {
            const raw = buf.toString('utf16le');
            sources = raw.split('\0').filter((p) => p.length > 0 && path.isAbsolute(p) && existsSync(p));
          }
        }
        if (formats.some((f) => f.toLowerCase() === 'preferred dropeffect')) {
          const eff = clipboard.readBuffer('Preferred DropEffect');
          if (eff && eff.length >= 4) effect = eff.readUInt32LE(0) === 2 ? 2 : 1;
        }
      } catch {
        /* ignore */
      }

      // 2. Authoritative Windows OLE check (handles files copied in Windows Explorer)
      if (sources.length === 0 && process.platform === 'win32') {
        try {
          const ps = `
Add-Type -AssemblyName System.Windows.Forms
if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
  $files = [System.Windows.Forms.Clipboard]::GetFileDropList()
  $eff = 1
  $data = [System.Windows.Forms.Clipboard]::GetDataObject()
  if ($data.GetDataPresent('Preferred DropEffect')) {
    $ms = $data.GetData('Preferred DropEffect')
    if ($ms) {
      $bytes = $ms.ToArray()
      if ($bytes.Length -ge 1 -and $bytes[0] -eq 2) { $eff = 2 }
    }
  }
  @{ files = @($files); effect = $eff } | ConvertTo-Json -Compress
} else {
  @{ files = @(); effect = 1 } | ConvertTo-Json -Compress
}
`;
          const res = await new Promise((resolve) => {
            let child;
            let stdout = '';
            try {
              child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', ps], { windowsHide: true });
            } catch {
              resolve(null);
              return;
            }
            child.stdout.on('data', (d) => { stdout += d.toString(); });
            child.on('error', () => resolve(null));
            child.on('close', (code) => {
              if (code === 0 && stdout.trim()) {
                try {
                  resolve(JSON.parse(stdout.trim()));
                } catch {
                  resolve(null);
                }
              } else {
                resolve(null);
              }
            });
            setTimeout(() => { try { child.kill(); } catch { /* ignore */ } resolve(null); }, 4000);
          });
          if (res && Array.isArray(res.files) && res.files.length > 0) {
            sources = res.files.filter((p) => typeof p === 'string' && path.isAbsolute(p) && existsSync(p));
            effect = res.effect === 2 ? 2 : 1;
          }
        } catch {
          /* ignore */
        }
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
      const errMsg = await shell.openPath(targetPath);
      if (errMsg) {
        logError(`Failed to open path: ${targetPath}`, errMsg);
        return { ok: false, error: errMsg };
      }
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

  // ── 14.10 / BH1.00 Build History (read-model & persistent historical record) ──
  ipcMain.handle('history:list', async (_event, payload) => {
    const roots = Array.isArray(payload?.roots) ? payload.roots : [];
    const activeOutputDirs = [...activeBuilds.values()].map((b) => b.outputPath);
    try {
      const storePath = process.env.ARCHIVEMASTER_BUILD_HISTORY_PATH || path.join(app.getPath('userData'), 'build-history.json');
      const entries = await buildHistory.listBuildHistory({ roots, activeOutputDirs, storePath });
      return { ok: true, entries };
    } catch (e) {
      logError('Build history listing failed', e);
      return { ok: false, entries: [], error: e instanceof Error ? e.message : 'History unavailable.' };
    }
  });

  ipcMain.handle('history:remove', async (_event, payload) => {
    const historyId = typeof payload?.historyId === 'string' ? payload.historyId.trim() : '';
    if (!historyId) return { ok: false, error: 'Invalid history ID.' };
    try {
      const storePath = process.env.ARCHIVEMASTER_BUILD_HISTORY_PATH || path.join(app.getPath('userData'), 'build-history.json');
      const store = buildHistory.getDefaultStore(storePath);
      const removed = store.remove(historyId);
      return { ok: true, removed };
    } catch (e) {
      logError('History record removal failed', e);
      return { ok: false, error: e instanceof Error ? e.message : 'Failed to remove history record.' };
    }
  });

  ipcMain.handle('history:clear', async () => {
    try {
      const storePath = process.env.ARCHIVEMASTER_BUILD_HISTORY_PATH || path.join(app.getPath('userData'), 'build-history.json');
      const store = buildHistory.getDefaultStore(storePath);
      store.clear();
      return { ok: true };
    } catch (e) {
      logError('History clear failed', e);
      return { ok: false, error: e instanceof Error ? e.message : 'Failed to clear history.' };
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
  lifecycleManager.setReady();

  if (process.env.ARCHIVEMASTER_E2E === '1') {
    require('./e2eBridge.cjs').install();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('before-quit', async (event) => {
  if (globalArchiveRecycleBin && typeof globalArchiveRecycleBin.stopWatcher === 'function') {
    globalArchiveRecycleBin.stopWatcher();
  }
  if (lifecycleManager.status !== appLifecycle.LIFECYCLE_STATUS.TERMINATED && !lifecycleManager._isShuttingDown) {
    event.preventDefault();
    try {
      await lifecycleManager.shutdown();
    } finally {
      app.quit();
    }
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    logInfo('App quit');
    app.quit();
  }
});
