// MB52/53 — archive index search + filtering (main process, pure functions).
//
// Search operates ONLY on the project `.archive` index data (the authoritative
// MB51 index) — never a full filesystem rescan, never SHA-256, never thumbnail
// generation. Reuses the existing extension taxonomy (`electron/extensions.json`)
// so there is no second file-type system. All functions are deterministic and
// unit-testable without booting Electron.
const path = require('path');
const extensionsData = require('./extensions.json');

// Reuse the SAME taxonomy as src/engine/extensions.ts (category map from the
// shared extensions.json) — no second extension taxonomy.
const CATEGORY_MAP = {};
for (const [key, cat] of Object.entries(extensionsData.categories)) {
  for (const ext of cat.extensions) CATEGORY_MAP[ext] = key;
}
const CATEGORY_LABELS = {
  text: 'Documents',
  sheets: 'Sheets',
  presentations: 'Presentations',
  images: 'Photos',
  raw: 'RAW',
  videos: 'Videos',
  audio: 'Audio',
  archives: 'Archives',
  executables: 'Executables',
  other: 'Other',
};

function normalizeExtension(ext) {
  if (ext == null) return '';
  return String(ext).trim().toLowerCase().replace(/^\./, '');
}

function getCategoryKey(ext) {
  return CATEGORY_MAP[normalizeExtension(ext)] || 'other';
}

function getCategoryLabel(ext) {
  return CATEGORY_LABELS[getCategoryKey(ext)] || 'Other';
}

// Filter "type" groups mapped onto the existing taxonomy. "RAW" is distinguished
// by extension category (raw extensions are also type=image in the index).
function matchesTypeFilter(typeFilter, record) {
  if (!typeFilter || typeFilter === 'all') return true;
  const t = String(record.type || '').toLowerCase();
  const catKey = getCategoryKey(record.ext || record.name);
  switch (String(typeFilter).toLowerCase()) {
    case 'images':
      return (t === 'image') && catKey !== 'raw';
    case 'videos':
      return t === 'video';
    case 'audio':
      return t === 'audio';
    case 'documents':
      return t === 'document' || t === 'pdf' || t === 'doc' || t === 'sheet' || catKey === 'text' || catKey === 'sheets' || catKey === 'presentations';
    case 'raw':
      return catKey === 'raw';
    case 'archives':
      return t === 'archive';
    case 'executables':
    case 'system':
      return t === 'executable';
    case 'other':
      return !['image', 'video', 'audio', 'document', 'pdf', 'doc', 'sheet', 'archive', 'executable'].includes(t) && catKey !== 'raw';
    default:
      return true;
  }
}

function inDateRange(value, from, to) {
  if (from == null && to == null) return true;
  if (!value || typeof value !== 'string') return false;
  const v = value.slice(0, 10); // YYYY-MM-DD
  if (from && v < from) return false;
  if (to && v > to) return false;
  return true;
}

/**
 * Apply search + filters to a project index's file records.
 * @param {object} args
 * @param {Array<object>} args.records file records from a `.archive`
 * @param {string} [args.query] filename / partial / full / path substring
 * @param {string} [args.folder] folder substring (part of the archived relative path)
 * @param {string} [args.extension] exact extension (".jpg" or "jpg")
 * @param {string} [args.type] group: all|images|videos|audio|documents|raw|archives|executables|system|other
 * @param {string} [args.discLabel] exact DISC_ label
 * @param {string} [args.mediaId] exact media id
 * @param {string} [args.destinationPath] exact destination path
 * @param {string} [args.createdFrom] YYYY-MM-DD
 * @param {string} [args.createdTo]
 * @param {string} [args.modifiedFrom]
 * @param {string} [args.modifiedTo]
 * @returns {Array<object>} matching records (reference copies)
 */
function filterCatalogFiles(args = {}) {
  const records = Array.isArray(args.records) ? args.records : [];
  const q = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
  const folder = typeof args.folder === 'string' ? args.folder.trim().toLowerCase() : '';
  const ext = normalizeExtension(args.extension);
  const discLabel = typeof args.discLabel === 'string' && args.discLabel.trim() ? args.discLabel.trim().toLowerCase() : '';
  const mediaId = typeof args.mediaId === 'string' && args.mediaId.trim() ? args.mediaId : '';
  const destinationPath = typeof args.destinationPath === 'string' && args.destinationPath.trim()
    ? path.resolve(args.destinationPath).toLowerCase() : '';

  return records.filter((f) => {
    if (!f) return false;
    if (q) {
      const name = String(f.name || '').toLowerCase();
      const rel = String(f.archivedRelPath || f.sourceRelPath || f.path || f.destPath || '').toLowerCase();
      if (!name.includes(q) && !rel.includes(q)) return false;
    }
    if (folder) {
      const rel = String(f.archivedRelPath || f.sourceRelPath || f.path || f.destPath || '').toLowerCase();
      const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
      if (!dir.includes(folder)) return false;
    }
    if (ext) {
      const fext = normalizeExtension(f.ext || f.name);
      if (fext !== ext) return false;
    }
    if (!matchesTypeFilter(args.type, f)) return false;
    if (discLabel && String(f.discLabel || f.disc || '').toLowerCase() !== discLabel) return false;
    if (mediaId && String(f.mediaId || '') !== mediaId) return false;
    if (destinationPath && path.resolve(String(f.destinationPath || '')).toLowerCase() !== destinationPath) return false;
    if (!inDateRange(f.createdAt, args.createdFrom, args.createdTo)) return false;
    if (!inDateRange(f.modifiedAt, args.modifiedFrom, args.modifiedTo)) return false;
    return true;
  });
}

/**
 * Enrich a search result with project/disc/media/location/accessibility.
 * Distinguishes "found in index" from "currently accessible".
 * @param {object} index a loaded `.archive` index
 * @param {object} file a file record
 * @returns {object}
 */
function enrichResult(index, file) {
  const project = index.project || {};
  const disc = (Array.isArray(index.discs) ? index.discs : []).find((d) => d.label === file.discLabel) || null;
  const media = (Array.isArray(index.media) ? index.media : []).find((m) => m.mediaId === file.mediaId) || null;
  const baseName = project.projectBaseName || (file.destinationPath ? path.basename(file.destinationPath) : '');
  let location = null;
  if (file.destinationPath && file.discLabel && file.archivedRelPath) {
    location = path.join(file.destinationPath, `${baseName} - ${file.discLabel}`, file.archivedRelPath);
  }
  return {
    projectId: project.projectId || null,
    projectName: project.projectName || 'Unknown Project',
    projectStatus: project.status || 'unknown',
    discNumber: file.discNumber,
    discLabel: file.discLabel || null,
    disc: disc ? { number: disc.number, label: disc.label, destinationPath: disc.destinationPath } : null,
    media: media ? {
      mediaId: media.mediaId,
      root: media.root,
      volumeLabel: media.volumeLabel,
      fsTypeLabel: media.fsTypeLabel,
      identityReliability: media.identityReliability,
      discs: media.discs,
    } : null,
    file: {
      sha256: file.sha256,
      name: file.name,
      ext: file.ext,
      type: file.type,
      sizeBytes: file.sizeBytes,
      archivedRelPath: file.archivedRelPath,
      sourcePath: file.sourcePath,
      createdAt: file.createdAt,
      modifiedAt: file.modifiedAt,
      archivedAt: file.archivedAt,
    },
    destinationPath: file.destinationPath || null,
    location,
    indexed: true,
    accessible: false,
    mediaStatus: 'UNKNOWN',
  };
}

/**
 * Global search across multiple loaded project indexes.
 * @param {object} args
 * @param {Array<object>} args.indexes loaded `.archive` indexes (with .meta?) — the project registry provides index paths; caller loads each.
 * @param {object} [args.filters] same filter keys as filterCatalogFiles
 * @param {Function} [args.mediaStatusFn] (index, mediaId) => { status } — defaults to index.mediaStatus when attached
 * @returns {Array<object>} enriched results
 */
function searchIndexes(args = {}) {
  const indexes = Array.isArray(args.indexes) ? args.indexes : [];
  const filters = args.filters || {};
  const out = [];
  for (const index of indexes) {
    if (!index || !Array.isArray(index.files)) continue;
    const matches = filterCatalogFiles({ records: index.files, ...filters });
    for (const file of matches) {
      const enriched = enrichResult(index, file);
      let status = 'UNKNOWN';
      if (args.mediaStatusFn) {
        const st = args.mediaStatusFn(index, file.mediaId);
        status = st && st.status ? st.status : 'UNKNOWN';
      } else if (index && typeof index.mediaStatus === 'function') {
        status = index.mediaStatus(file.mediaId);
      }
      enriched.mediaStatus = status;
      enriched.accessible = status === 'CONNECTED';
      out.push(enriched);
    }
  }
  return out;
}

module.exports = {
  normalizeExtension,
  getCategoryKey,
  getCategoryLabel,
  CATEGORY_LABELS,
  matchesTypeFilter,
  inDateRange,
  filterCatalogFiles,
  enrichResult,
  searchIndexes,
};