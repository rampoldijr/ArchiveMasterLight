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
      updatedAt: now,
      status: 'in-progress',
      lastStatePath: null,
    },
    discs: [],
    files: [],
    media: [],
    log: [],
    sync: { disc1CopyOutOfSync: false, lastSyncAt: null, authority: 'project-root' },
  };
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

/**
 * Load + validate a canonical .archive index from disk.
 * @param {string} filePath
 * @returns {Promise<object>}
 */
async function loadIndex(filePath) {
  const text = await fs.readFile(filePath, 'utf8');
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object') throw new Error('Archive index is not a valid object.');
  if (data.kind !== 'ArchiveMaster Project Index') throw new Error('Not an ArchiveMaster project index.');
  if (data.schemaVersion !== INDEX_SCHEMA_VERSION) throw new Error(`Unsupported index schema version ${data.schemaVersion}.`);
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
  return files.map((file) => {
    const disc = (Array.isArray(index.discs) ? index.discs : []).find((d) => d.label === file.discLabel) || null;
    const media = (Array.isArray(index.media) ? index.media : []).find((m) => m.mediaId === file.mediaId) || null;
    const status = mediaStatus(index, file.mediaId);
    let location = null;
    if (file.destinationPath && file.discLabel && file.archivedRelPath) {
      const base = index.project.projectBaseName || path.basename(file.destinationPath);
      location = path.join(file.destinationPath, `${base} - ${file.discLabel}`, file.archivedRelPath);
    }
    return {
      project: index.project,
      disc,
      media,
      file,
      location,
      accessible: status.status === 'CONNECTED',
      mediaStatus: status.status,
    };
  });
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
  upsertFile,
  writeIndexCopies,
  loadIndex,
  mediaStatus,
  lookupFile,
};