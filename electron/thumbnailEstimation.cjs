const THUMBNAIL_WIDTH = 320;
const THUMBNAIL_HEIGHT = 240;
const THUMBNAIL_PROVIDER_VERSION = 'wic-jpeg-v1';
const SUPPORTED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'tif', 'tiff', 'bmp', 'heic', 'heif']);

function normalizeQuality(value) {
  const quality = Number(value);
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
    throw new Error('Thumbnail quality must be an integer between 1 and 100.');
  }
  return quality;
}

function normalizeExt(file) {
  return String(file?.extension || file?.name?.split('.').pop() || '').toLowerCase().replace(/^\./, '');
}

function shouldEstimateThumbnail(file, generateThumbnails = true) {
  return generateThumbnails && file?.type === 'image' && SUPPORTED_EXTENSIONS.has(normalizeExt(file));
}

function estimateThumbnailBytes(file, quality = 20, generateThumbnails = true) {
  const normalizedQuality = normalizeQuality(quality);
  if (!shouldEstimateThumbnail(file, generateThumbnails)) return 0;
  const pixels = THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT;
  const complexityFactor = /^(heic|heif|tif|tiff|bmp)$/.test(normalizeExt(file)) ? 0.52 : 0.38;
  const estimated = Math.ceil(pixels * complexityFactor * (0.55 + normalizedQuality / 100) + 1024);
  return Math.min(160 * 1024, Math.max(8 * 1024, estimated));
}

function thumbnailCacheKey(filePath, stat, quality = 20) {
  return [THUMBNAIL_PROVIDER_VERSION, filePath, stat?.size || 0, stat?.mtimeMs || 0, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, normalizeQuality(quality)].join('|');
}

module.exports = { THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, THUMBNAIL_PROVIDER_VERSION, SUPPORTED_EXTENSIONS, normalizeQuality, shouldEstimateThumbnail, estimateThumbnailBytes, thumbnailCacheKey };
