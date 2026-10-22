// Catalog Generator (BUG-001)
// Authoritative implementation for individual HTML catalogs and Master Catalogs.
// Handles thumbnail naming, deduplication, collision safety, cross-volume link resolution,
// and offline standalone execution.
'use strict';

const path = require('path');
const fs = require('fs/promises');
const { existsSync } = require('fs');
const url = require('url');
const { SUPPORTED_EXTENSIONS } = require('./thumbnailEstimation.cjs');
const fileProviders = require('./fileProviders.cjs');

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx++;
  }
  return `${value.toFixed(1)} ${units[unitIdx]}`;
}

function relativeCatalogPath(f) {
  const base = f.destPath && f.destPath !== f.path ? f.destPath : f.name;
  return String(base || '').split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

/**
 * Builds a deterministic, collision-safe thumbnail filename for a file.
 * Format: BaseName_thumb.jpg (or BaseName_thumb_2.jpg, etc. on collision)
 * Preserves safe filename characters on disk without URL-encoding.
 */
function buildThumbnailFilename(file, existingNames = new Set()) {
  const origName = (file && (file.name || (file.path ? path.basename(file.path) : ''))) || 'file';
  const ext = path.extname(origName);
  const base = path.basename(origName, ext);
  // Sanitize illegal Windows filesystem characters: \ / : * ? " < > |
  const cleanBase = base.replace(/[\\/:*?"<>|]/g, '_').trim() || 'image';

  let candidate = `${cleanBase}_thumb.jpg`;
  let counter = 2;
  while (existingNames.has(candidate.toLowerCase())) {
    candidate = `${cleanBase}_thumb_${counter}.jpg`;
    counter++;
  }
  existingNames.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Filters image files that should generate thumbnails based on options and supported formats.
 */
function filterThumbnailCandidates(files, options = {}) {
  if (options.generateThumbnails === false) return [];
  const list = Array.isArray(files) ? files : [];
  return list.filter((f) => {
    if (!f) return false;
    const ext = (f.extension || path.extname(f.name || f.path || '')).replace(/^\./, '').toLowerCase();
    const isImage = f.type === 'image' || fileProviders.canSharpImagePreview(f) || SUPPORTED_EXTENSIONS.has(ext);
    return isImage && SUPPORTED_EXTENSIONS.has(ext);
  });
}

/**
 * Resolves authoritative per-disc catalog link for Catalog Master.
 * Uses relative links on same volume/drive, and valid file:/// URLs across drive letters.
 */
function resolveDiscCatalogHref(disc, masterDir, destinationMapping = {}, projectName = '', relativeToDisc = null, targetRootOverride = null) {
  const discLabel = disc && disc.label ? disc.label : '';
  const discDestRoot = targetRootOverride
    || (disc && (disc.physicalRoot || disc.destinationPath))
    || (destinationMapping && destinationMapping[discLabel])
    || null;
  const discFolderName = discLabel ? `${projectName} - ${discLabel}` : discLabel;
  const catalogFileName = `Catalog ${projectName} - ${discLabel}.html`;

  let catalogPath = null;
  if (discDestRoot) {
    catalogPath = path.join(discDestRoot, discFolderName, catalogFileName);
  } else if (masterDir) {
    catalogPath = path.join(masterDir, discFolderName, catalogFileName);
  }

  const catalogExists = catalogPath ? existsSync(catalogPath) : false;

  let href = null;
  if (relativeToDisc && discLabel === relativeToDisc) {
    href = `./${encodeURIComponent(catalogFileName)}`;
  } else if (catalogPath && masterDir) {
    const masterNorm = path.resolve(masterDir);
    const targetNorm = path.resolve(catalogPath);
    const masterRoot = path.parse(masterNorm).root.toLowerCase();
    const targetRoot = path.parse(targetNorm).root.toLowerCase();

    if (masterRoot && targetRoot && masterRoot === targetRoot) {
      // Same drive / volume: construct portable relative link
      const rel = path.relative(masterNorm, targetNorm);
      const segments = rel.split(/[\\/]+/).map((seg) => {
        if (seg === '.' || seg === '..') return seg;
        return encodeURIComponent(seg);
      });
      href = segments.join('/');
      if (!href.startsWith('.') && !href.startsWith('/')) {
        href = `./${href}`;
      }
    } else {
      // Cross-drive (e.g. D:\ to E:\): use valid pathToFileURL href
      href = url.pathToFileURL(targetNorm).href;
    }
  } else {
    href = `./${encodeURIComponent(`${projectName} - ${discLabel}`)}/${encodeURIComponent(catalogFileName)}`;
  }

  return {
    href,
    catalogPath,
    exists: catalogExists,
    unavailable: !catalogExists,
  };
}

async function defaultRunPool(tasks, limit = 4) {
  const results = [];
  const executing = new Set();
  for (const task of tasks) {
    const p = Promise.resolve().then(task);
    results.push(p);
    executing.add(p);
    const clean = () => executing.delete(p);
    p.then(clean, clean);
    if (executing.size >= limit) {
      await Promise.race(executing);
    }
  }
  return Promise.all(results);
}

/**
 * Builds individual HTML catalog for a disc with dedicated thumbnails and offline search/filter.
 */
async function buildCatalogHtml(disc, discIndex, exifMap, discPath, baseName, options = {}, metrics = null, deps = {}) {
  const imageTypes = ['image'];
  const browserImgExts = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'];

  const wicProvider = deps.wicImageProvider || require('./wicImageProvider.cjs');
  const thumbCache = deps.catalogThumbnailCache || null;
  const poolRunner = deps.runPool || defaultRunPool;
  const logger = deps.logger || {
    info: (msg) => console.log(`[INFO] ${msg}`),
    warn: (msg) => console.warn(`[WARN] ${msg}`),
  };

  const thumbMap = new Map();
  const thumbCandidates = filterThumbnailCandidates(disc.files || [], options);

  if (thumbCandidates.length > 0) {
    const thumbsDir = path.join(discPath, 'thumbs');
    await fs.mkdir(thumbsDir, { recursive: true });

    const existingNames = new Set();
    const tasks = thumbCandidates.map((f) => async () => {
      try {
        const thumbFilename = buildThumbnailFilename(f, existingNames);
        const thumbPath = path.join(thumbsDir, thumbFilename);
        const quality = options.thumbnailQuality || 20;

        let thumb = null;
        if (thumbCache && typeof thumbCache.get === 'function') {
          thumb = await thumbCache.get(f.path, quality);
        }

        if (thumb) {
          if (metrics) metrics.thumbnailCacheHits = (metrics.thumbnailCacheHits || 0) + 1;
        } else {
          const started = Date.now();
          thumb = await wicProvider.getJpegThumbnail(f.path, 320, 240, quality);
          if (metrics) {
            metrics.thumbnailGenerationDurationMs = (metrics.thumbnailGenerationDurationMs || 0) + (Date.now() - started);
            metrics.thumbnailCount = (metrics.thumbnailCount || 0) + 1;
          }
          if (thumb && thumbCache && typeof thumbCache.set === 'function') {
            await thumbCache.set(f.path, quality, thumb);
          }
        }

        if (!thumb) {
          logger.warn(`Thumbnail generation returned empty for ${f.path}`);
          return;
        }

        await fs.writeFile(thumbPath, thumb);
        if (metrics) {
          metrics.actualThumbnailBytes = (metrics.actualThumbnailBytes || 0) + thumb.length;
          if (metrics.currentDiscLabel) {
            metrics.discActualBytes = metrics.discActualBytes || {};
            metrics.discActualBytes[metrics.currentDiscLabel] = (metrics.discActualBytes[metrics.currentDiscLabel] || 0) + thumb.length;
          }
        }
        thumbMap.set(f, `thumbs/${encodeURIComponent(thumbFilename)}`);
      } catch (e) {
        logger.warn(`Thumbnail conversion failed for ${f.path}: ${e instanceof Error ? e.message : e}`);
      }
    });

    await poolRunner(tasks, 4);
  }

  const allFiles = Array.isArray(disc && disc.files) ? disc.files : [];
  const allTypes = Array.from(new Set(allFiles.map((f) => f.type).filter(Boolean))).sort();
  const allCategories = Array.from(new Set(allFiles.map((f) => f.category).filter(Boolean))).sort();

  const fileCards = allFiles.map((f, idx) => {
    const isImage = imageTypes.includes(f.type);
    const ext = (f.extension || path.extname(f.name || f.path || '')).toLowerCase();
    const relPath = relativeCatalogPath(f);
    const hasThumb = thumbMap.has(f);

    let thumbSrc = null;
    if (hasThumb) {
      thumbSrc = thumbMap.get(f);
    } else if (options.generateThumbnails === false && isImage && browserImgExts.includes(ext)) {
      thumbSrc = relPath;
    }

    const typeIcon = f.type === 'video'
      ? 'VIDEO'
      : f.type === 'audio'
      ? 'AUDIO'
      : f.type === 'document'
      ? 'DOC'
      : f.type === 'archive'
      ? 'ZIP'
      : 'FILE';

    const preview = thumbSrc
      ? `<div class="preview" onclick="openFile('${escapeHtml(relPath)}')" style="cursor:pointer" title="Open original file"><img src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(f.name)}" loading="lazy" onerror="this.style.display='none'" /></div>`
      : `<div class="preview no-preview" onclick="openFile('${escapeHtml(relPath)}')" style="cursor:pointer" title="Open original file"><span>${escapeHtml(typeIcon)}</span><span style="display:block;font-size:9px;margin-top:4px;opacity:0.7">Preview unavailable</span></div>`;
    const exif = exifMap?.get(f.path);
    const exifHtml = exif ? `<div class="exif">${escapeHtml(exif)}</div>` : '';

    return `
    <div class="file-card" data-id="${idx}" data-type="${escapeHtml(f.type)}" data-category="${escapeHtml(f.category)}" data-name="${escapeHtml(String(f.name || '').toLowerCase())}">
      <div class="card-actions">
        <input type="checkbox" class="card-check" data-path="${escapeHtml(relPath)}" title="Select" />
        <button class="card-open" data-path="${escapeHtml(relPath)}" title="Open original file in default application">Open</button>
        <button class="card-preview-btn" data-path="${escapeHtml(relPath)}" title="Preview file in browser">Preview</button>
        <button class="card-delete" data-path="${escapeHtml(relPath)}" data-name="${escapeHtml(f.name)}" title="Delete file">Delete</button>
      </div>
      ${preview}
      <div class="file-info">
        <div class="file-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
        <div class="file-meta">Type: ${escapeHtml(f.type)} · Size: ${escapeHtml(f.size || (typeof f.sizeBytes === 'number' ? formatBytes(f.sizeBytes) : '-'))}</div>
        <div class="file-meta">Original: ${escapeHtml(relPath)}</div>
        <div class="file-meta">Created: ${escapeHtml(f.createdAt || '-')} · Modified: ${escapeHtml(f.modifiedAt || f.date || '-')}</div>
        ${exifHtml}
      </div>
    </div>`;
  }).join('');

  const typeFilters = allTypes.map((t) => `<button class="filter-btn" data-filter="type" data-value="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('');
  const categoryFilters = allCategories.map((c) => `<button class="filter-btn" data-filter="category" data-value="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join('');

  let masterHref = `../Catalog ${escapeHtml(baseName)}.html`;
  if (options && options.masterCatalogPath) {
    const discNorm = path.resolve(discPath);
    const masterNorm = path.resolve(options.masterCatalogPath);
    const discRoot = path.parse(discNorm).root.toLowerCase();
    const masterRoot = path.parse(masterNorm).root.toLowerCase();
    if (discRoot && masterRoot && discRoot === masterRoot) {
      const rel = path.relative(discNorm, masterNorm);
      masterHref = rel.split(/[\\/]+/).map((seg) => {
        if (seg === '.' || seg === '..') return seg;
        return encodeURIComponent(seg);
      }).join('/');
      if (!masterHref.startsWith('.') && !masterHref.startsWith('/')) {
        masterHref = `./${masterHref}`;
      }
    } else {
      masterHref = url.pathToFileURL(masterNorm).href;
    }
  }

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
    .card-preview-btn { font-size: 0.68rem; padding: 0.2rem 0.5rem; border-radius: 4px; border: 1px solid var(--border); background: transparent; color: var(--text-muted); cursor: pointer; }
    .card-preview-btn:hover { background: rgba(255,255,255,0.08); color: #fff; }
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
      <div class="meta">Disc ${discIndex + 1}${disc.isPartition ? ` (Part at ${escapeHtml(path.parse(path.resolve(disc.physicalRoot || discPath)).root || disc.physicalRoot)})` : ''} &middot; ${allFiles.length.toLocaleString()} files &middot; ${escapeHtml(disc.formattedSize || '')}</div>
    </div>
    <a class="back-link" href="${escapeHtml(masterHref)}">&larr; Return to Master Catalog</a>
  </div>
  <div class="stats">
    <div class="stat"><div class="stat-value" id="statFiles">${allFiles.length.toLocaleString()}</div><div class="stat-label">Files</div></div>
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
      <div class="preview-toolbar"><span id="previewTitle"></span><div><button id="previewOpenDefault" type="button" title="Open original in default Windows application">Open in Default App</button><button id="previewMaximize" type="button">Maximize</button><button id="previewClose" type="button">Close</button></div></div>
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

    function apiAvailable() { return location.protocol === 'http:' || location.protocol === 'https:'; }

    function showToast(msg) {
      toast.textContent = msg;
      toast.classList.add('show');
      setTimeout(() => toast.classList.remove('show'), 2600);
    }

    const previewExtensions = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '.heic', '.heif', '.pdf', '.txt', '.md', '.csv', '.json', '.html', '.htm', '.mp4', '.webm', '.ogg', '.mp3', '.wav']);

    function catalogUrl(relPath) {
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

    let currentPreviewRel = null;

    function showPreview(relPath) {
      currentPreviewRel = relPath;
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
      if (!relPath) return;
      const cleanRel = (typeof relPath === 'string' && relPath.includes('%'))
        ? decodeURIComponent(relPath)
        : relPath;

      if (apiAvailable()) {
        try {
          const res = await fetch('/api/open', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: cleanRel })
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.ok) {
            return;
          }
          const errMsg = data.error || ('Server returned HTTP ' + res.status);
          showToast('Could not open file: ' + errMsg);
        } catch (err) {
          showToast('Error requesting file open.');
        }
        return;
      }

      // Standalone browser fallback outside ArchiveMaster (e.g. file:/// protocol in standalone browser).
      // Note: Browsers (Chrome, Edge) strictly forbid JavaScript from launching arbitrary
      // native operating system binaries or shell executions from web pages for security.
      // Therefore, in standalone mode we trigger standard anchor navigation to target the local original file directly:
      const link = document.createElement('a');
      link.href = catalogUrl(relPath);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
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
        document.querySelectorAll('.filter-btn[data-filter="' + group + '"]').forEach(b => b.classList.remove('active'));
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

    document.querySelectorAll('.card-preview-btn').forEach(btn => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const rel = btn.dataset.path;
        if (rel) showPreview(rel);
      });
    });

    const previewOpenBtn = document.getElementById('previewOpenDefault');
    if (previewOpenBtn) {
      previewOpenBtn.addEventListener('click', async () => {
        if (currentPreviewRel) await openFile(currentPreviewRel);
      });
    }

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

/**
 * Builds Master Catalog linking to all discs in the archive.
 * Cross-drive links use valid file:/// URLs via pathToFileURL.
 */
function buildMasterCatalog({ projectName, discs, outputPath, destinationMapping = {}, discPartitions = null, includeExif = false, exifMap = null, relativeToDisc = null }) {
  const allFiles = [];
  for (const disc of (discs || [])) {
    const matchingPartInfo = Array.isArray(discPartitions)
      ? discPartitions.find((p) => p.disc?.label === disc.label || p.disc === disc)
      : null;

    for (const f of (disc.files || [])) {
      const rel = (f.destPath || f.name || '').split('/').filter(Boolean).join('/');
      const exif = exifMap ? exifMap.get(f.path) : null;
      let fileDestRoot = null;
      if (matchingPartInfo && Array.isArray(matchingPartInfo.partitions)) {
        for (const part of matchingPartInfo.partitions) {
          if (part.files && part.files.includes(f)) {
            fileDestRoot = part.root;
            break;
          }
        }
      }
      const fileRes = resolveDiscCatalogHref(disc, outputPath, destinationMapping, projectName, relativeToDisc, fileDestRoot);

      allFiles.push({
        name: f.name || '',
        path: f.path || '',
        type: f.type || '',
        category: f.category || '',
        size: f.size || (typeof f.sizeBytes === 'number' ? formatBytes(f.sizeBytes) : '0 B'),
        disc: disc.label,
        relPath: rel,
        catalogHref: fileRes.href,
        exif: exif || null,
        createdAt: f.createdAt || '',
        modifiedAt: f.modifiedAt || f.date || '',
      });
    }
  }

  const discRows = [];
  for (const d of (discs || [])) {
    const matchingPartInfo = Array.isArray(discPartitions)
      ? discPartitions.find((p) => p.disc?.label === d.label || p.disc === d)
      : null;

    if (matchingPartInfo && matchingPartInfo.partitions && matchingPartInfo.partitions.length > 1) {
      for (let pIdx = 0; pIdx < matchingPartInfo.partitions.length; pIdx++) {
        const part = matchingPartInfo.partitions[pIdx];
        const resolution = resolveDiscCatalogHref(d, outputPath, destinationMapping, projectName, relativeToDisc, part.root);
        const badgeText = resolution.unavailable
          ? '<span class="disc-unavailable" style="color: #f87171; font-size: 0.75rem; margin-left: 0.5rem; font-weight: normal;">(Catalog unavailable)</span>'
          : '';
        const rootLabel = path.parse(path.resolve(part.root)).root || part.root;

        discRows.push(`
          <tr>
            <td>
              <a class="disc-link" href="${escapeHtml(resolution.href || '#')}">
                <span class="disc-badge">${escapeHtml(d.label)}</span>
                <span class="disc-partition-tag" style="background: rgba(255,255,255,0.08); padding: 0.15rem 0.45rem; border-radius: 4px; font-size: 0.75rem; margin-left: 0.35rem; color: #cbd5e1;">Part ${pIdx + 1} (${escapeHtml(rootLabel)})</span>
                <span style="margin-left: 0.5rem;">Browse Disc Catalog &rarr;</span>
              </a>${badgeText}
            </td>
            <td>${(part.files || []).length.toLocaleString()} files</td>
            <td>${escapeHtml(formatBytes(part.totalBytes || 0))}</td>
          </tr>`);
      }
    } else {
      const partRoot = matchingPartInfo?.partitions?.[0]?.root || null;
      const resolution = resolveDiscCatalogHref(d, outputPath, destinationMapping, projectName, relativeToDisc, partRoot);
      const badgeText = resolution.unavailable
        ? '<span class="disc-unavailable" style="color: #f87171; font-size: 0.75rem; margin-left: 0.5rem; font-weight: normal;">(Catalog unavailable)</span>'
        : '';

      discRows.push(`
        <tr>
          <td>
            <a class="disc-link" href="${escapeHtml(resolution.href || '#')}">
              <span class="disc-badge">${escapeHtml(d.label)}</span>
              <span>Browse Disc Catalog &rarr;</span>
            </a>${badgeText}
          </td>
          <td>${(d.files || []).length.toLocaleString()} files</td>
          <td>${escapeHtml(d.formattedSize || (typeof d.totalBytes === 'number' ? formatBytes(d.totalBytes) : '-'))}</td>
        </tr>`);
    }
  }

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
        <tbody>${discRows.join('')}</tbody>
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
        const fallbackDiscLink = './' + encodeURIComponent('${escapeHtml(projectName)}') + ' - ' + encodeURIComponent(f.disc) + '/Catalog ' + encodeURIComponent('${escapeHtml(projectName)}') + ' - ' + encodeURIComponent(f.disc) + '.html';
        const discLink = f.catalogHref || fallbackDiscLink;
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

module.exports = {
  escapeHtml,
  formatBytes,
  relativeCatalogPath,
  buildThumbnailFilename,
  filterThumbnailCandidates,
  resolveDiscCatalogHref,
  buildCatalogHtml,
  buildMasterCatalog,
};
