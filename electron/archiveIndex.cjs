// Canonical .archive project index (MB51).
//
// The *.archive file is the authoritative offline-capable index of a project:
// it records where every archived file was stored (project → Disc_ → media →
// relative path) and the media identity required to access it, so the user can
// answer "where is this file?" without the media connected.
//
// Two physical copies represent the SAME canonical index: one in the project
// root and one inside Disc_1. Both carry the same schemaVersion/indexVersion and
// a deterministic indexHash over the canonical payload; divergence (one copy
// stale) is surfaced through `sync.disc1CopyOutOfSync`. Writes are atomic
// (temp + rename).
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { sanitizeProjectNameForFilename } = require('./buildReportName.cjs');
const { inspectMedia } = require('./mediaIdentity.cjs');

const INDEX_SCHEMA_VERSION = 1;

function archiveFileName(projectName) {
  return `${sanitizeProjectNameForFilename(projectName)}.archive`;
}

function createIndex({ projectId, projectName, createdAt, projectBaseName }) {
  const now = new Date().toISOString();
  return {
    kind: 'ArchiveMaster Project Index',
    schemaVersion: INDEX_SCHEMA_VERSION,
    indexVersion: 1,
    indexHash: null,
    project: {
      projectId: typeof projectId === 'string' ? projectId : null,
      projectName: typeof projectName === 'string' ? projectName : '',
      projectBaseName: typeof projectBaseName === 'string' ? projectBaseName : '',
      createdAt: createdAt || now,
      updatedAt: createdAt || now,
      status: 'in-progress',
      lastStatePath: null,
    },
    discs: [],
    files: [],
    media: [],
    destinations: [],
    log: [],
    sync: { disc1CopyOutOfSync: false, lastSyncAt: null, authority: 'project-root' },
  };
}

// MB50.02-A — record a destination in the canonical project database. Additive
// and idempotent (keyed by mediaId when present, else path). Snapshot of the
// verified physical identity + capacity + Custom Size + Safety Margin + usable
// capacity, updated as the destination is used.
function upsertDestination(index, destinationRecord) {
  if (!index || !destinationRecord || typeof destinationRecord.path !== 'string') return index;
  if (!Array.isArray(index.destinations)) index.destinations = [];
  const rec = {
    id: typeof destinationRecord.id === 'string' ? destinationRecord.id : null,
    path: destinationRecord.path,
    mediaId: destinationRecord.mediaId || null,
    identityReliability: destinationRecord.identityReliability || 'root-path-only',
    volumeLabel: destinationRecord.volumeLabel || null,
    fsTypeLabel: destinationRecord.fsTypeLabel || null,
    device: typeof destinationRecord.device === 'number' ? destinationRecord.device : null,
    totalBytes: destinationRecord.totalBytes || null,
    freeBytes: destinationRecord.freeBytes || null,
    reservedBytes: destinationRecord.reservedBytes || null,
    customSizeBytes: destinationRecord.customSizeBytes || null,
    safetyMarginPercent: destinationRecord.safetyMarginPercent ?? 5,
    usableBytes: destinationRecord.usableBytes || null,
    discs: Array.isArray(destinationRecord.discs) ? destinationRecord.discs : [],
    status: destinationRecord.status || 'validated',
    updatedAt: new Date().toISOString(),
  };
  const key = rec.mediaId || rec.path;
  const existing = index.destinations.find((d) => (d.mediaId || d.path) === key);
  if (existing) Object.assign(existing, rec);
  else index.destinations.push(rec);
  return index;
}

// Bounded project operational log (MB54 audit). Stores real events (scan/build/
// plan/continuation/destination/media/errors) with structured metadata. The log
// is part of the canonical .archive and survives save/close/restart/continuation.
const MAX_LOG_ENTRIES = 1000;
let logSeq = 0;

function appendLog(index, event) {
  if (!index || !Array.isArray(index.log)) index.log = [];
  const now = new Date().toISOString();
  logSeq += 1;
  const entry = {
    id: `log_${Date.now().toString(36)}_${logSeq.toString(36)}`,
    timestamp: now,
    type: typeof event.type === 'string' ? event.type : 'event',
    severity: ['info', 'warn', 'error'].includes(event.severity) ? event.severity : 'info',
    message: typeof event.message === 'string' ? event.message : '',
    ...(event.meta && typeof event.meta === 'object' ? { meta: event.meta } : {}),
  };
  index.log.push(entry);
  if (index.log.length > MAX_LOG_ENTRIES) {
    index.log.splice(0, index.log.length - MAX_LOG_ENTRIES);
  }
  return index;
}

function canonicalPayload(index) {
  return {
    schemaVersion: index.schemaVersion,
    project: index.project,
    discs: index.discs,
    files: index.files,
    media: index.media,
  };
}

function computeIndexHash(index) {
  return crypto.createHash('sha256').update(JSON.stringify(canonicalPayload(index)), 'utf8').digest('hex');
}

function setProjectStatus(index, status) {
  index.project.status = status;
  index.project.updatedAt = new Date().toISOString();
  return index;
}

function setProjectLastStatePath(index, statePath) {
  if (typeof statePath === 'string' && statePath.length > 0) {
    index.project.lastStatePath = statePath;
  }
  return index;
}

function upsertMedia(index, mediaRecord) {
  if (!mediaRecord || typeof mediaRecord.mediaId !== 'string') return index;
  const existing = index.media.find((m) => m.mediaId === mediaRecord.mediaId);
  const rec = {
    mediaId: mediaRecord.mediaId,
    root: mediaRecord.root,
    volumeLabel: mediaRecord.volumeLabel || null,
    fsType: mediaRecord.fsType,
    fsTypeLabel: mediaRecord.fsTypeLabel,
    device: mediaRecord.device,
    identityReliability: mediaRecord.identityReliability || 'root-path-only',
    capacityBytes: mediaRecord.capacityBytes,
    discs: Array.isArray(mediaRecord.discs) ? mediaRecord.discs : [],
    registeredAt: mediaRecord.registeredAt || new Date().toISOString(),
  };
  if (existing) {
    existing.root = rec.root;
    existing.volumeLabel = rec.volumeLabel;
    existing.fsType = rec.fsType;
    existing.fsTypeLabel = rec.fsTypeLabel;
    existing.device = rec.device;
    existing.identityReliability = rec.identityReliability;
    existing.capacityBytes = rec.capacityBytes;
    existing.discs = rec.discs;
  } else {
    index.media.push(rec);
  }
  return index;
}

function upsertDisc(index, discRecord) {
  const rec = {
    number: discRecord.number,
    label: discRecord.label,
    destinationPath: discRecord.destinationPath,
    mediaId: discRecord.mediaId || null,
    fileCount: discRecord.fileCount,
    totalBytes: discRecord.totalBytes,
    updatedAt: new Date().toISOString(),
  };
  const existing = index.discs.find((d) => d.label === rec.label);
  if (existing) Object.assign(existing, rec);
  else index.discs.push(rec);
  return index;
}

function upsertFile(index, fileRecord) {
  const key = `${fileRecord.sha256 || ''}::${fileRecord.discLabel || ''}::${fileRecord.archivedRelPath || ''}`;
  const rec = {
    _key: key,
    sha256: fileRecord.sha256 || null,
    name: fileRecord.name,
    ext: fileRecord.ext,
    type: fileRecord.type,
    sizeBytes: fileRecord.sizeBytes,
    sourcePath: fileRecord.sourcePath,
    sourceRelPath: fileRecord.sourceRelPath,
    discNumber: fileRecord.discNumber,
    discLabel: fileRecord.discLabel,
    archivedRelPath: fileRecord.archivedRelPath,
    destinationPath: fileRecord.destinationPath,
    mediaId: fileRecord.mediaId || null,
    // MB52 — real source metadata (only when the scan actually captured it;
    // never fabricated). ISO date strings (YYYY-MM-DD) or full ISO timestamps.
    createdAt: fileRecord.createdAt || null,
    modifiedAt: fileRecord.modifiedAt || null,
    // Date-resolution audit trail (MB date-resolution correction).
    archivedDate: fileRecord.archivedDate || null,
    dateSource: fileRecord.dateSource || null,
    // MB50.04 — auditable classification evidence for this file (additive).
    // Records which evidence existed and whether it conflicted, and whether the
    // resolved date was UNKNOWN. Never re-interpreted downstream.
    classification: fileRecord.classification || null,
    evidenceConflict: fileRecord.evidenceConflict === true,
    exifDate: fileRecord.exifDate || null,
    filenameDate: fileRecord.filenameDate || null,
    createdDate: fileRecord.createdDate || null,
    modifiedDate: fileRecord.modifiedDate || null,
    // MB50.02-A — day-part (split-day identifier, e.g. "01"/"02") recorded at file
    // level so the archive knows Part01 + Part02 = <YYYY-MM-DD>. Null when the day
    // was not split (whole-day).
    dayPart: fileRecord.dayPart || null,
    archivedAt: fileRecord.archivedAt || new Date().toISOString(),
    status: 'archived',
  };
  const existing = index.files.find((f) => f._key === key);
  if (existing) Object.assign(existing, rec);
  else index.files.push(rec);
  return index;
}

async function atomicWrite(target, content) {
  const dir = path.dirname(target);
  const tmp = `${target}.tmp`;
  await fs.mkdir(dir, { recursive: true });
  let handle = null;
  try {
    handle = await fs.open(tmp, 'w');
    await handle.writeFile(content, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(tmp, target);
  } catch (err) {
    if (handle) {
      try { await handle.close(); } catch { /* ignore */ }
    }
    try { await fs.unlink(tmp); } catch { /* ignore */ }
    throw err;
  }
}

/**
 * Write BOTH canonical index copies (project root + Disc_1) atomically.
 * The two copies carry the same body (same indexVersion + indexHash), so they
 * cannot diverge unless one copy is physically stale — surfaced via
 * `sync.disc1CopyOutOfSync` when the Disc_1 copy cannot be updated.
 * @param {object} args
 * @returns {Promise<{ok:boolean,rootWritten:boolean,disc1Written:boolean,errors:string[],rootPath:string,disc1Path:string|null}>}
 */
async function writeIndexCopies({ index, rootPath, disc1Path, projectName }) {
  const name = archiveFileName(projectName);
  index.indexVersion += 1;
  index.indexHash = computeIndexHash(index);
  const body = JSON.stringify(index, null, 2);
  const errors = [];
  let rootWritten = false;
  let disc1Written = false;
  try {
    await atomicWrite(path.join(rootPath, name), body);
    rootWritten = true;
  } catch (err) {
    errors.push(`project-root copy failed: ${err instanceof Error ? err.message : 'write failed'}`);
  }
  if (disc1Path) {
    try {
      await fs.mkdir(disc1Path, { recursive: true });
      await atomicWrite(path.join(disc1Path, name), body);
      disc1Written = true;
    } catch (err) {
      errors.push(`Disc_1 copy failed: ${err instanceof Error ? err.message : 'write failed'}`);
    }
  }
  index.sync.disc1CopyOutOfSync = !!disc1Path && !disc1Written;
  index.sync.lastSyncAt = new Date().toISOString();
  return {
    ok: rootWritten && (!disc1Path || disc1Written),
    rootWritten,
    disc1Written,
    errors,
    rootPath,
    disc1Path: disc1Path || null,
  };
}

function parseSizeToBytes(str) {
  if (typeof str === 'number') return str;
  if (!str || typeof str !== 'string') return 0;
  const match = str.trim().match(/^([\d.]+)\s*([A-Za-z]+)?$/);
  if (!match) return 0;
  const num = parseFloat(match[1]);
  if (isNaN(num)) return 0;
  const unit = (match[2] || 'B').toUpperCase();
  if (unit === 'KB' || unit === 'K') return Math.round(num * 1024);
  if (unit === 'MB' || unit === 'M') return Math.round(num * 1024 * 1024);
  if (unit === 'GB' || unit === 'G') return Math.round(num * 1024 * 1024 * 1024);
  if (unit === 'TB' || unit === 'T') return Math.round(num * 1024 * 1024 * 1024 * 1024);
  return Math.round(num);
}

function getIndexCacheDir() {
  const custom = process.env.ARCHIVEMASTER_INDEX_CACHE_PATH;
  if (custom) return custom;
  let userData = process.env.ARCHIVEMASTER_USER_DATA;
  if (!userData) {
    try {
      const electron = require('electron');
      if (electron?.app?.getPath) {
        userData = electron.app.getPath('userData');
      }
    } catch {}
  }
  if (!userData) {
    userData = process.env.APPDATA ? path.join(process.env.APPDATA, 'ArchiveMaster') : path.join(os.tmpdir(), 'ArchiveMaster');
  }
  return path.join(userData, 'index-cache');
}

function getCacheKeyForPath(filePath, projectId) {
  if (projectId) return `proj_${String(projectId).replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
  const norm = path.resolve(String(filePath || '')).toLowerCase();
  const hash = crypto.createHash('sha256').update(norm).digest('hex').slice(0, 24);
  const base = path.basename(filePath || '', '.archive').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `idx_${base}_${hash}.json`;
}

async function saveIndexToCache(filePath, data) {
  try {
    const cacheDir = getIndexCacheDir();
    await fs.mkdir(cacheDir, { recursive: true });
    const key = getCacheKeyForPath(filePath, data.project?.projectId);
    const target = path.join(cacheDir, key);
    await atomicWrite(target, JSON.stringify(data, null, 2));
    // Also save by path key if projectId was used
    if (data.project?.projectId) {
      const pathKey = getCacheKeyForPath(filePath);
      if (pathKey !== key) {
        await atomicWrite(path.join(cacheDir, pathKey), JSON.stringify(data, null, 2));
      }
    }
  } catch {
    // Non-fatal cache write failure
  }
}

async function loadIndexFromCache(filePath) {
  try {
    const cacheDir = getIndexCacheDir();
    const key = getCacheKeyForPath(filePath);
    const target = path.join(cacheDir, key);
    const text = await fs.readFile(target, 'utf8');
    const data = JSON.parse(text);
    if (data && data.kind === 'ArchiveMaster Project Index') {
      data._loadedFromCache = true;
      return data;
    }
  } catch {}
  return null;
}

/**
 * In-memory index recovery for incomplete / legacy project indexes (e.g. 0 files).
 * Reconstructs file and disc records dynamically from Master / Disc Catalog HTML
 * WITHOUT modifying or mutating the authoritative physical .archive file on disk.
 * The resulting enriched index is cached locally in user cache, preserving strict physical immutability.
 * @param {string} filePath
 * @param {object} data
 * @returns {Promise<object>}
 */
async function recoverIncompleteIndex(filePath, data) {
  if (!data || !Array.isArray(data.files) || data.files.length > 0) return data;
  const projectDir = path.dirname(filePath);
  const baseName = data.project?.projectBaseName || data.project?.projectName || path.basename(projectDir);

  let catalogFiles = [];
  try {
    const entries = await fs.readdir(projectDir, { withFileTypes: true });
    const htmlFiles = entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.html') && e.name.toLowerCase().startsWith('catalog'));
    for (const h of htmlFiles) {
      try {
        const htmlPath = path.join(projectDir, h.name);
        const content = await fs.readFile(htmlPath, 'utf8');
        const match = content.match(/const\s+files\s*=\s*(\[\s*\{[\s\S]*?\}\s*\])\s*;/);
        if (match) {
          const parsed = JSON.parse(match[1]);
          if (Array.isArray(parsed) && parsed.length > 0) {
            catalogFiles = parsed;
            break;
          }
        }
      } catch {}
    }
  } catch {}

  if (catalogFiles.length > 0) {
    const discMap = new Map();
    for (const f of catalogFiles) {
      const discLabel = f.disc || 'DISC_001';
      const discNumMatch = String(discLabel).match(/\d+/);
      const discNumber = discNumMatch ? parseInt(discNumMatch[0], 10) : 1;
      const relPath = f.relPath || f.destPath || f.name || '';
      const ext = f.ext || (f.name ? path.extname(f.name).replace(/^\./, '').toLowerCase() : '');

      let sizeBytes = typeof f.sizeBytes === 'number' ? f.sizeBytes : parseSizeToBytes(f.size);
      const discFolderName = `${baseName} - ${discLabel}`;
      const candidatePhysPath = path.join(projectDir, discFolderName, relPath);
      const candidatePhysPath2 = path.join(path.dirname(projectDir), discFolderName, relPath);
      let discDestinationPath = projectDir;
      try {
        const st = await fs.stat(candidatePhysPath);
        sizeBytes = st.size;
        discDestinationPath = projectDir;
      } catch {
        try {
          const st2 = await fs.stat(candidatePhysPath2);
          sizeBytes = st2.size;
          discDestinationPath = path.dirname(projectDir);
        } catch {}
      }

      upsertFile(data, {
        sha256: f.sha256 || null,
        name: f.name || path.basename(relPath),
        ext,
        type: f.type || f.category || '',
        sizeBytes,
        sourcePath: f.path || f.sourcePath || '',
        sourceRelPath: f.relPath || f.sourceRelPath || '',
        discNumber,
        discLabel,
        archivedRelPath: relPath,
        destinationPath: discDestinationPath,
        createdAt: f.createdAt || null,
        modifiedAt: f.modifiedAt || null,
        exif: f.exif || null,
      });

      if (!discMap.has(discLabel)) {
        discMap.set(discLabel, {
          number: discNumber,
          label: discLabel,
          destinationPath: path.join(discDestinationPath, discFolderName),
          fileCount: 0,
          totalBytes: 0,
        });
      }
      const discRec = discMap.get(discLabel);
      discRec.fileCount += 1;
      discRec.totalBytes += sizeBytes;
    }

    for (const discRec of discMap.values()) {
      upsertDisc(data, discRec);
    }

    data.indexVersion += 1;
    data.indexHash = computeIndexHash(data);

    // CRITICAL SAFETY REQUIREMENT:
    // Physical archives on disk are strictly read-only during Global Search & Index recovery.
    // We intentionally DO NOT write back to filePath.
    // The recovered index will be preserved in user cache (saveIndexToCache) by loadIndex.
  }

  return data;
}

const selfHealIndex = recoverIncompleteIndex;

/**
 * Load + validate a canonical .archive index from disk (with offline cache fallback & safe in-memory recovery).
 * @param {string} filePath
 * @returns {Promise<object>}
 */
async function loadIndex(filePath) {
  let text;
  try {
    text = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    const cached = await loadIndexFromCache(filePath);
    if (cached) return cached;
    throw err;
  }
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object') throw new Error('Archive index is not a valid object.');
  if (data.kind !== 'ArchiveMaster Project Index') throw new Error('Not an ArchiveMaster project index.');
  if (data.schemaVersion !== INDEX_SCHEMA_VERSION) throw new Error(`Unsupported index schema version ${data.schemaVersion}.`);

  if (!Array.isArray(data.files) || data.files.length === 0) {
    await recoverIncompleteIndex(filePath, data);
  }

  await saveIndexToCache(filePath, data);
  return data;
}

/**
 * Media accessibility status for a media record.
 * @param {object} index
 * @param {string} mediaId
 * @returns {{status:'CONNECTED'|'NOT CONNECTED'|'UNKNOWN', media: object|null, actualMediaId: string|null}}
 */
function mediaStatus(index, mediaId) {
  const media = (Array.isArray(index.media) ? index.media : []).find((m) => m.mediaId === mediaId) || null;
  if (!media) return { status: 'UNKNOWN', media: null, actualMediaId: null };
  if (!media.root || typeof media.root !== 'string') return { status: 'NOT CONNECTED', media, actualMediaId: null };
  const probe = inspectMedia(media.root);
  if (!probe.ok) return { status: 'NOT CONNECTED', media, actualMediaId: null };
  if (probe.mediaId === mediaId) return { status: 'CONNECTED', media, actualMediaId: probe.mediaId };
  return { status: 'NOT CONNECTED', media, actualMediaId: probe.mediaId };
}

/**
 * Offline-capable file location lookup (foundation for MB53 global search).
 * Distinguishes "found in index" from "currently accessible".
 * @param {object} index
 * @param {string} sha256
 * @returns {Array<{project:object,disc:object|null,media:object|null,file:object,location:string|null,accessible:boolean,mediaStatus:string}>}
 */
function lookupFile(index, sha256) {
  const files = (Array.isArray(index.files) ? index.files : []).filter((f) => f.sha256 === sha256);
  const { existsSync } = require('fs');
  return files.map((file) => {
    const disc = (Array.isArray(index.discs) ? index.discs : []).find((d) => d.label === file.discLabel) || null;
    const media = (Array.isArray(index.media) ? index.media : []).find((m) => m.mediaId === file.mediaId) || null;
    const base = index.project?.projectBaseName || (file.destinationPath ? path.basename(file.destinationPath) : '');
    let location = null;
    if (file.destinationPath && file.archivedRelPath) {
      const discFolderName = file.discLabel ? `${base} - ${file.discLabel}` : '';
      if (discFolderName && path.basename(file.destinationPath).toLowerCase() === discFolderName.toLowerCase()) {
        location = path.join(file.destinationPath, file.archivedRelPath);
      } else if (discFolderName) {
        location = path.join(file.destinationPath, discFolderName, file.archivedRelPath);
      } else {
        location = path.join(file.destinationPath, file.archivedRelPath);
      }
    }
    const isAccessible = location ? existsSync(location) : false;
    return {
      project: index.project,
      disc,
      media,
      file,
      location,
      accessible: isAccessible,
      mediaStatus: isAccessible ? 'CONNECTED' : 'NOT CONNECTED',
    };
  });
}

// MB50.03 — additive SCAN record for the canonical project database. Records the
// last completed Source Discovery & Scan summary (sources, statistics, date
// groups, capacity preview). Additive to schema v1; does not alter any existing
// section. Written only when the project home archive already exists (i.e. a
// later scan of an already-built project); a fresh project's archive is created
// by the build with the normal contract.
function upsertScan(index, scanSummary) {
  if (!index || !scanSummary || typeof scanSummary !== 'object') return index;
  index.scan = {
    scannedAt: new Date().toISOString(),
    sources: Array.isArray(scanSummary.sources) ? scanSummary.sources.map((s) => ({
      sourceId: s.sourceId,
      rootPath: s.rootPath,
      status: s.status,
      fileCount: s.fileCount,
      totalBytes: s.totalBytes,
    })) : [],
    statistics: scanSummary.statistics || null,
    dates: Array.isArray(scanSummary.dates) ? scanSummary.dates : [],
    capacityPreview: scanSummary.capacityPreview || null,
    reconciliation: scanSummary.reconciliation || null,
  };
  return index;
}

module.exports = {
  INDEX_SCHEMA_VERSION,
  archiveFileName,
  createIndex,
  computeIndexHash,
  setProjectStatus,
  setProjectLastStatePath,
  appendLog,
  upsertMedia,
  upsertDisc,
  upsertDestination,
  upsertScan,
  upsertFile,
  writeIndexCopies,
  loadIndex,
  loadIndexFromCache,
  saveIndexToCache,
  recoverIncompleteIndex,
  selfHealIndex,
  parseSizeToBytes,
  mediaStatus,
  lookupFile,
  getIndexCacheDir,
};