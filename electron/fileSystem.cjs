// Files Foundation — Cross-platform filesystem service
//
// Provides safe, normalized access to the local filesystem through
// a clean abstraction layer. The renderer never touches Node fs directly.
//
// Architecture: Renderer → IPC → fileSystem.cjs → Node fs / Electron APIs

const os = require('os');
const path = require('path');
const fs = require('fs/promises');
const { existsSync, statSync } = require('fs');

// ─── File type classification (reuses project's extension system) ──

function getExtension(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ext;
}

function getFileType(filePath) {
  const ext = getExtension(filePath);
  const imageExts = ['.jpg','.jpeg','.png','.gif','.webp','.bmp','.svg','.heic','.heif','.tif','.tiff','.raw'];
  const videoExts = ['.mp4','.mkv','.mov','.avi','.wmv','.webm','.m4v'];
  const audioExts = ['.mp3','.wav','.flac','.aac','.ogg','.wma','.m4a'];
  const docExts  = ['.pdf','.doc','.docx','.xls','.xlsx','.ppt','.pptx','.txt','.md','.csv','.rtf','.odt'];
  const codeExts = ['.js','.ts','.jsx','.tsx','.py','.java','.c','.cpp','.h','.css','.html','.json','.xml','.yaml','.yml'];
  const archiveExts = ['.zip','.rar','.7z','.tar','.gz','.bz2'];
  if (imageExts.includes(ext))   return 'image';
  if (videoExts.includes(ext))   return 'video';
  if (audioExts.includes(ext))   return 'audio';
  if (docExts.includes(ext))     return 'document';
  if (codeExts.includes(ext))    return 'code';
  if (archiveExts.includes(ext)) return 'archive';
  return 'file';
}

// ─── Normalized file entry (platform-agnostic) ──

function normalizeFileEntry(entryName, parentPath, st) {
  const fullPath = path.join(parentPath, entryName);
  const isDir = st.isDirectory();
  return {
    name: entryName,
    path: fullPath,
    kind: isDir ? 'folder' : 'file',
    size: isDir ? 0 : Number(st.size),
    sizeFormatted: isDir ? '' : formatSize(st.size),
    modifiedAt: st.mtime.toISOString(),
    createdAt: st.birthtime ? st.birthtime.toISOString() : null,
    extension: isDir ? '' : getExtension(fullPath),
    fileType: isDir ? 'folder' : getFileType(fullPath),
  };
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

// ─── Safe path resolution (prevents traversal) ──

function safeResolve(root, rel) {
  const parts = String(rel).split('/').filter((p) => p && p !== '.' && p !== '..');
  const rootAbs = path.resolve(root);
  const target = path.join(rootAbs, ...parts);
  const relCheck = path.relative(rootAbs, target);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) return null;
  return target;
}

// ─── Location Provider ──

function getDefaultLocations() {
  const home = os.homedir();
  const locations = [
    { id: 'home',     name: 'Home',      path: home,                               icon: 'home' },
    { id: 'desktop',  name: 'Desktop',   path: path.join(home, 'Desktop'),          icon: 'desktop' },
    { id: 'documents',name: 'Documents', path: path.join(home, 'Documents'),         icon: 'documents' },
    { id: 'downloads',name: 'Downloads', path: path.join(home, 'Downloads'),         icon: 'downloads' },
    { id: 'pictures', name: 'Pictures',  path: path.join(home, 'Pictures'),          icon: 'pictures' },
    { id: 'videos',   name: 'Videos',    path: path.join(home, 'Videos'),            icon: 'videos' },
    { id: 'music',    name: 'Music',     path: path.join(home, 'Music'),             icon: 'music' },
  ];

  const available = locations.filter((l) => existsSync(l.path));
  return available;
}

function getVolumes() {
  const volumes = [];
  // Windows: check known drive letters
  if (process.platform === 'win32') {
    const drives = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    for (const letter of drives) {
      const root = `${letter}:\\`;
      try {
        const st = statSync(root);
        if (st) volumes.push({ id: `drive-${letter}`, name: `Local Disk (${letter}:)`, path: root, type: 'drive', freeBytes: null, totalBytes: null });
      } catch { /* drive not available */ }
    }
  } else {
    // macOS/Linux: mount points
    try {
      const entries = require('fs').readdirSync('/Volumes', { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) volumes.push({ id: `volume-${entry.name}`, name: entry.name, path: path.join('/Volumes', entry.name), type: 'volume', freeBytes: null, totalBytes: null });
      }
    } catch { /* no /Volumes */ }
    try {
      const entries = require('fs').readdirSync('/mnt', { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const volPath = path.join('/mnt', entry.name);
          if (!volumes.find((v) => v.path === volPath)) volumes.push({ id: `mnt-${entry.name}`, name: entry.name, path: volPath, type: 'volume', freeBytes: null, totalBytes: null });
        }
      }
    } catch { /* no /mnt */ }
  }
  return volumes;
}

// ─── File listing ──

async function listDirectory(dirPath) {
  const resolved = path.resolve(dirPath);
  try {
    const st = await fs.stat(resolved);
    if (!st.isDirectory()) throw new Error('Not a directory');
  } catch (err) {
    throw err;
  }
  const entries = await fs.readdir(resolved, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    try {
      const fullPath = path.join(resolved, entry.name);
      const fileStat = await fs.stat(fullPath);
      results.push(normalizeFileEntry(entry.name, resolved, fileStat));
    } catch { /* skip unreadable entries */ }
  }
  // Sort: folders first, then alphabetically
  results.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const parent = path.dirname(resolved);
  return { path: resolved, parent: parent !== resolved ? parent : null, entries: results };
}

async function getFileInfo(filePath) {
  const resolved = path.resolve(filePath);
  const st = await fs.stat(resolved);
  return normalizeFileEntry(path.basename(resolved), path.dirname(resolved), st);
}

// ─── Navigation ──

function generateBreadcrumbs(currentPath) {
  const parts = currentPath.split(path.sep).filter(Boolean);
  const crumbs = [];
  let accumulated = '';
  for (const part of parts) {
    accumulated = accumulated ? path.join(accumulated, part) : (process.platform === 'win32' ? part + '\\' : '/' + part);
    crumbs.push({ name: part || accumulated, path: accumulated });
  }
  return crumbs;
}

function getParentPath(dirPath) {
  const resolved = path.resolve(dirPath);
  const parent = path.dirname(resolved);
  return parent !== resolved ? parent : null;
}

// ─── Search ──

async function searchDirectory(rootPath, query, maxResults = 500) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return [];
  const limit = Math.min(1000, Math.max(1, Number(maxResults) || 500));
  const results = [];
  const stack = [rootPath];
  while (stack.length > 0) {
    if (results.length >= limit) break;
    const dir = stack.pop();
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (results.length >= limit) break;
        const fullPath = path.join(dir, entry.name);
        if (entry.name.toLowerCase().includes(q)) {
          try {
            const st = await fs.stat(fullPath);
            results.push(normalizeFileEntry(entry.name, dir, st));
          } catch {}
        }
        if (entry.isDirectory()) stack.push(fullPath);
      }
    } catch {}
  }
  return results.slice(0, limit);
}

// ─── Exports ──

module.exports = {
  listDirectory,
  getFileInfo,
  getDefaultLocations,
  getVolumes,
  generateBreadcrumbs,
  getParentPath,
  safeResolve,
  normalizeFileEntry,
  searchDirectory,
};
