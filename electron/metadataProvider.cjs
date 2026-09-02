// Metadata Provider — Backend service for file metadata extraction
// Cross-platform: uses Node fs + exifr for media metadata

const path = require('path');
const fs = require('fs/promises');
const { statSync, existsSync } = require('fs');

let exifr = null; try { exifr = require('exifr'); } catch {}

async function getMetadata(filePath) {
  if (!filePath || typeof filePath !== 'string') return { ok: false, error: 'Invalid path.' };
  try {
    const st = await fs.stat(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const isDir = st.isDirectory();
    const info = {
      ok: true,
      path: filePath,
      name: path.basename(filePath),
      parent: path.dirname(filePath),
      extension: isDir ? '' : ext,
      fileType: getType(filePath, ext, isDir),
      kind: isDir ? 'folder' : 'file',
      size: isDir ? 0 : Number(st.size),
      sizeFormatted: formatSize(isDir ? 0 : st.size),
      createdAt: st.birthtime ? st.birthtime.toISOString() : null,
      modifiedAt: st.mtime.toISOString(),
      accessedAt: st.atime.toISOString(),
    };

    if (!isDir) {
      const imgExts = ['.jpg','.jpeg','.png','.gif','.webp','.bmp','.svg','.heic','.heif','.tif','.tiff'];
      if (imgExts.includes(ext)) info.image = await getImageMeta(filePath, ext);
      if (['.heic','.heif'].includes(ext)) info.exif = await getExif(filePath);
      if (['.jpg','.jpeg','.png','.tif','.tiff','.webp'].includes(ext)) info.exif = await getExif(filePath);
    }
    return info;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Metadata unavailable.' };
  }
}

async function getImageMeta(filePath, ext) {
  return { available: false, provider: 'windows-native' };
}

async function getExif(filePath) {
  if (!exifr) return null;
  try {
    const data = await exifr.parse(filePath);
    if (!data) return null;
    return {
      camera: { make: data.Make || null, model: data.Model || null, lens: data.LensModel || null },
      date: data.DateTimeOriginal ? new Date(data.DateTimeOriginal).toISOString() : null,
      iso: data.ISO || null,
      exposure: data.ExposureTime ? `1/${Math.round(1/data.ExposureTime)}` : null,
      aperture: data.FNumber || data.ApertureValue || null,
      focal: data.FocalLength ? `${data.FocalLength}mm` : null,
      flash: data.Flash !== undefined ? (data.Flash ? 'Yes' : 'No') : null,
      hasGps: !!(data.latitude && data.longitude),
    };
  } catch { return null; }
}

function getType(filePath, ext, isDir) {
  if (isDir) return 'folder';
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

function formatSize(bytes) {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

module.exports = { getMetadata };
