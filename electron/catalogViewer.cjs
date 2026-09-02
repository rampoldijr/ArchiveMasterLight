const path = require('path');
const fs = require('fs/promises');
const { safeResolve, isProtectedCatalogPath } = require('./catalogSecurity.cjs');
const extensions = require('./extensions.cjs');
const fileProviders = require('./fileProviders.cjs');
const wicImageProvider = require('./wicImageProvider.cjs');

// Viewer capability classification: catalogability != previewability
// Every archive file is catalogable when All Files mode is active.
// Preview/thumbnail/viewer are separate capabilities.

const VIEWABLE_IMAGE_EXTS = new Set(['jpg','jpeg','png','gif','webp','svg','bmp','heic','heif','tif','tiff']);
const VIEWABLE_PDF_EXTS = new Set(['pdf']);
const VIEWABLE_VIDEO_EXTS = new Set(['mp4','webm','ogg','mov']);
const VIEWABLE_TEXT_EXTS = new Set(['txt','md','csv','json','html','htm','xml','yaml','yml','ini','log','js','ts','css','py','java','c','cpp','h']);
const VIEWABLE_AUDIO_EXTS = new Set(['mp3','wav','flac','aac','ogg','m4a']);

function normalizeExt(p) {
  const s = String(p || '').trim().toLowerCase().replace(/^\./,'');
  if (!s) return '';
  if (s.includes('.')) return s.split('.').pop();
  return s;
}

function getViewerCapabilities(file) {
  const ext = normalizeExt(file.extension || path.extname(file.name||''));
  const type = file.type || extensions.getFileType(ext);
  const lowerExt = ext.toLowerCase();
  const isImage = type === 'image' || VIEWABLE_IMAGE_EXTS.has(lowerExt);
  const isPdf = VIEWABLE_PDF_EXTS.has(lowerExt);
  const isVideo = VIEWABLE_VIDEO_EXTS.has(lowerExt) || type === 'video';
  const isText = VIEWABLE_TEXT_EXTS.has(lowerExt) || type === 'text' || type === 'document';
  const isAudio = VIEWABLE_AUDIO_EXTS.has(lowerExt) || type === 'audio';
  const detectedFormat = file.detectedFormat || lowerExt;

  // Use existing provider gates for preview/thumbnail
  const previewFile = { type: 'image', extension: lowerExt, detectedFormat, capabilities: { imagePreview: fileProviders.canSharpImagePreview({ extension: lowerExt, detectedFormat }) } };
  const canPreviewImage = fileProviders.shouldUseNativeCatalogThumbnail(previewFile) || fileProviders.shouldGenerateCatalogThumbnail(previewFile) || VIEWABLE_IMAGE_EXTS.has(lowerExt);
  const canThumb = fileProviders.shouldUseNativeCatalogThumbnail(previewFile) || fileProviders.shouldGenerateCatalogThumbnail(previewFile);

  return {
    catalogable: true,
    // Preview available inside viewer (not browser-native)
    previewable: isImage ? canPreviewImage : (isPdf || isVideo || isText || isAudio),
    thumbnailable: canThumb,
    // HEIC needs WIC in-memory decode
    heicPreview: lowerExt === 'heic' || lowerExt === 'heif' || detectedFormat === 'heif',
    openable: true,
    type,
    extension: lowerExt,
  };
}

function resolveRelative(archiveRoot, relPath) {
  if (typeof relPath !== 'string' || !relPath) return null;
  return safeResolve(archiveRoot, relPath);
}

async function listCatalogs(archiveRoot) {
  try {
    const st = await fs.stat(archiveRoot);
    if (!st.isDirectory()) return [];
  } catch { return []; }
  const entries = await fs.readdir(archiveRoot);
  const discs = [];
  for (const entry of entries) {
    if (!entry.includes('DISC_')) continue;
    const full = path.join(archiveRoot, entry);
    try {
      const s = await fs.stat(full);
      if (s.isDirectory() && /DISC_\d{3}/.test(entry)) discs.push(entry);
    } catch {}
  }
  discs.sort();
  // Also detect master catalog
  let master = null;
  for (const e of entries) {
    if (e.toLowerCase().endsWith('.html') && e.toLowerCase().includes('catalog')) {
      master = e;
      break;
    }
  }
  return { discs, master };
}

async function loadCatalogFiles(archiveRoot, discLabel) {
  const discPath = safeResolve(archiveRoot, discLabel);
  if (!discPath) throw new Error('Invalid disc path');
  const st = await fs.stat(discPath).catch(()=>null);
  if (!st || !st.isDirectory()) throw new Error('Disc not found');

  const files = [];
  async function walk(dir, baseRel) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name === 'thumbs') continue;
      if (ent.name === 'catalog.html' || ent.name.toLowerCase().startsWith('catalog ')) continue;
      const abs = path.join(dir, ent.name);
      const rel = baseRel ? `${baseRel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        await walk(abs, rel);
      } else {
        const stat = await fs.stat(abs).catch(()=>null);
        if (!stat || !stat.isFile()) continue;
        const fullRel = `${discLabel}/${rel}`;
        if (isProtectedCatalogPath(archiveRoot, fullRel)) continue;
        const ext = path.extname(ent.name).slice(1).toLowerCase();
        const fileType = extensions.getFileType(ext);
        const caps = getViewerCapabilities({ name: ent.name, extension: ext, type: fileType, detectedFormat: ext });
        files.push({
          name: ent.name,
          relPath: `${discLabel}/${rel}`,
          absolutePath: abs,
          size: stat.size,
          sizeFormatted: formatBytes(stat.size),
          modifiedAt: stat.mtime.toISOString(),
          extension: ext,
          fileType,
          capabilities: caps,
        });
      }
    }
  }
  // Walk disc folder, relative to archiveRoot
  const absDisc = path.join(archiveRoot, discLabel);
  const discEntries = await fs.readdir(absDisc, { withFileTypes: true });
  for (const ent of discEntries) {
    if (ent.name === 'thumbs' || ent.name.toLowerCase().startsWith('catalog')) continue;
    const abs = path.join(absDisc, ent.name);
    if (ent.isDirectory()) {
      await walk(abs, ent.name);
    } else {
      const stat = await fs.stat(abs).catch(()=>null);
      if (!stat || !stat.isFile()) continue;
      const fullRel = `${discLabel}/${ent.name}`;
      if (isProtectedCatalogPath(archiveRoot, fullRel)) continue;
      const ext = path.extname(ent.name).slice(1).toLowerCase();
      const fileType = extensions.getFileType(ext);
      const caps = getViewerCapabilities({ name: ent.name, extension: ext, type: fileType, detectedFormat: ext });
      files.push({
        name: ent.name,
        relPath: fullRel,
        absolutePath: abs,
        size: stat.size,
        sizeFormatted: formatBytes(stat.size),
        modifiedAt: stat.mtime.toISOString(),
        extension: ext,
        fileType,
        capabilities: caps,
      });
    }
  }
  files.sort((a,b)=> a.relPath.localeCompare(b.relPath));
  return files;
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes||0} B`;
  const units=['KB','MB','GB','TB'];
  let v=bytes/1024, i=0;
  while(v>=1024 && i<units.length-1){ v/=1024; i++; }
  return `${v.toFixed(v>=10?1:2)} ${units[i]}`;
}

async function getHeicPreviewBuffer(archiveRoot, relPath, width=1600, height=1200, quality=92) {
  const target = resolveRelative(archiveRoot, relPath);
  if (!target) throw new Error('Invalid preview path');
  if (isProtectedCatalogPath(archiveRoot, relPath)) throw new Error('Protected file');
  const ext = path.extname(target).slice(1).toLowerCase();
  if (!['heic','heif'].includes(ext)) throw new Error('Not a HEIC preview');
  // In-memory only, no DISC write
  const buf = await wicImageProvider.getJpegThumbnail(target, width, height, quality);
  return buf;
}

async function getImagePreviewBuffer(archiveRoot, relPath, width=320, height=240, quality=90) {
  const target = resolveRelative(archiveRoot, relPath);
  if (!target) throw new Error('Invalid preview path');
  if (isProtectedCatalogPath(archiveRoot, relPath)) throw new Error('Protected file');
  return wicImageProvider.getJpegThumbnail(target, width, height, quality);
}

module.exports = { getViewerCapabilities, resolveRelative, listCatalogs, loadCatalogFiles, getHeicPreviewBuffer, getImagePreviewBuffer };
