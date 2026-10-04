// Thumbnail Provider — Centralized thumbnail generation with disk cache
// Architecture: Files UI → IPC → thumbnailProvider → Windows WIC/browser fallback

const path = require('path');
const fs = require('fs/promises');
const { existsSync, mkdirSync, statSync } = require('fs');
const crypto = require('crypto');
const { app } = require('electron');
const { createWindowsNativeThumbnail } = require('./nativeThumbnail.cjs');


const imageExts = ['.jpg','.jpeg','.png','.gif','.webp','.bmp','.svg'];
const convertExts = ['.heic','.heif','.heics','.heifs','.tif','.tiff'];
const SIZES = { small: 64, medium: 128, large: 256 };

function cacheDir() {
  let baseDir = process.env.ARCHIVEMASTER_USER_DATA;
  if (!baseDir) {
    try {
      baseDir = (app && typeof app.getPath === 'function') ? app.getPath('userData') : null;
    } catch {}
  }
  if (!baseDir) {
    baseDir = path.join(require('os').homedir(), '.archivemaster');
  }
  const dir = path.join(baseDir, 'thumbcache');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

function cacheKey(filePath, size) {
  const hash = crypto.createHash('sha256').update(filePath).digest('hex').slice(0, 16);
  return path.join(cacheDir(), `${hash}_${size}.jpg`);
}

function isImage(ext) {
  return imageExts.includes(ext) || convertExts.includes(ext);
}

async function getThumbnail(filePath, sizeStr) {
  const size = SIZES[sizeStr] || 128;
  if (!filePath || typeof filePath !== 'string') return { ok: false, dataUrl: '' };
  try {
    const st = await fs.stat(filePath);
    if (!st.isFile()) return { ok: false, dataUrl: '' };
    const ext = path.extname(filePath).toLowerCase();
    const key = cacheKey(filePath, size);
    // Cache hit
    if (existsSync(key)) {
      const cacheStat = statSync(key);
      if (cacheStat.mtime >= st.mtime) {
        const buf = await fs.readFile(key);
        return { ok: true, dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}` };
      }
    }
    // Browser-native: just read and return as base64 data URL
    if (imageExts.includes(ext) && st.size < 10 * 1024 * 1024) {
      const buf = await fs.readFile(filePath);
      const mime = ext === '.svg' ? 'image/svg+xml' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : ext === '.png' ? 'image/png' : 'image/jpeg';
      return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
    }
    if (convertExts.includes(ext) || (imageExts.includes(ext) && st.size >= 10 * 1024 * 1024)) {
      await createWindowsNativeThumbnail(filePath, key, size, size);
      const buf = await fs.readFile(key);
      return { ok: true, dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}` };
    }
    return { ok: false, dataUrl: '' };
  } catch {
    return { ok: false, dataUrl: '' };
  }
}

function isThumbnailSupported(ext) {
  return isImage(ext);
}

module.exports = { getThumbnail, isThumbnailSupported, SIZES };
