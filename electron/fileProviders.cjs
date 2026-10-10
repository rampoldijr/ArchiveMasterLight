// Universal file-processing foundation (Phase 13.0).
//
// Separates FILE CLASSIFICATION (extensions.cjs) from PROCESSING CAPABILITY.
// A file may be classified as an "image" (for the UI/category) while a given
// processor (e.g. Sharp) does not actually support it — PSD is the canonical
// example: it is image-classified but NOT Sharp-decodable, and sending it to
// Sharp's native decoder crashes the whole process.
//
// This module is authoritative for what a processor may safely touch. It must
// never gate processing purely on extension classification.

// Formats the built-in Sharp image provider is known to decode safely and
// reliably. Intentionally EXCLUDED: psd, ai, eps, and camera RAW formats
// (cr2/nef/arw/…) — those require future dedicated providers.
const SHARP_SUPPORTED_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'tiff', 'tif',
  'svg', 'jfif', 'ico', 'bmp',
]);

// Formats libvips/Sharp can *technically* decode, but that have been observed to
// cause NATIVE process termination (not a catchable JS error) on real-world
// files. "Sharp support" is NOT the same as "Sharp safety": a format may decode
// fine for some inputs and hard-crash libvips for others, and a JS try/catch
// cannot protect against a native stack-buffer-overrun (0xc0000409) — the whole
// Electron process dies.
//
// Evidence (IMPLEMENTATION 13.4): real iOS HEIC caused
//   electron.exe -> libvips-cpp-8.18.3.dll -> 0xc0000409
// after ~2,749 individually-caught "corrupt header / iref box security limit"
// decode errors. The only reliable safety boundary is BEFORE Sharp receives the
// file: these formats get universal identity + SHA-256 but never image hashing.
const SHARP_UNSAFE_EXTENSIONS = new Set(['heic', 'heif']);
const CATALOG_PREVIEW_EXTENSIONS = new Set(['tif', 'tiff', 'bmp']);

// Lightweight magic-number signatures for format detection independent of the
// filename extension. Only the leading bytes are read; no full-file parsing.
// `offset` (default 0) lets a signature match within a container header.
const MAGIC_SIGNATURES = [
  { format: 'png', mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { format: 'jpeg', mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { format: 'gif', mime: 'image/gif', bytes: [0x47, 0x49, 0x46, 0x38] },
  { format: 'psd', mime: 'image/vnd.adobe.photoshop', bytes: [0x38, 0x42, 0x50, 0x53] },
  { format: 'pdf', mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46] },
  { format: 'zip', mime: 'application/zip', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { format: 'tiff', mime: 'image/tiff', bytes: [0x49, 0x49, 0x2a, 0x00] },
  { format: 'tiff', mime: 'image/tiff', bytes: [0x4d, 0x4d, 0x00, 0x2a] },
  { format: 'gzip', mime: 'application/gzip', bytes: [0x1f, 0x8b] },
  { format: '7z', mime: 'application/x-7z-compressed', bytes: [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c] },
  // ISO Base Media File Format "ftyp" box (HEIC/HEIF/AVIF). Matches the box
  // type at offset 4 (after the 4-byte big-endian box size). These are the
  // libheif-decodable family and must never reach Sharp (see SHARP_UNSAFE_EXTENSIONS).
  { format: 'heif', mime: 'image/heif', offset: 4, bytes: [0x66, 0x74, 0x79, 0x70] },
];

function detectFormat(header) {
  if (!header || header.length === 0) {
    return { mimeType: null, detectedFormat: 'unknown', detectionMethod: 'none', confidence: 0 };
  }
  for (const sig of MAGIC_SIGNATURES) {
    const offset = sig.offset || 0;
    if (header.length < offset + sig.bytes.length) continue;
    let match = true;
    for (let i = 0; i < sig.bytes.length; i++) {
      if (header[offset + i] !== sig.bytes[i]) { match = false; break; }
    }
    if (match) {
      return { mimeType: sig.mime, detectedFormat: sig.format, detectionMethod: 'magic', confidence: 1 };
    }
  }
  return { mimeType: null, detectedFormat: 'unknown', detectionMethod: 'none', confidence: 0 };
}

function normalizeExt(ext) {
  return String(ext || '').trim().toLowerCase().replace(/^\./, '');
}

// Capability gate for the Sharp image provider. True only when the file is
// actually safe to decode (magic-detected format when available, else
// extension). A concrete magic result is authoritative: a PSD renamed to
// ".jpg" must not reach Sharp. Unsafe formats (HEIC/HEIF) are rejected
// unconditionally, regardless of magic or extension.
function canSharpImageHash(file) {
  const fmt = file && file.detectedFormat ? String(file.detectedFormat).toLowerCase() : '';
  const ext = normalizeExt(file && file.extension);
  if (SHARP_UNSAFE_EXTENSIONS.has(fmt) || SHARP_UNSAFE_EXTENSIONS.has(ext)) {
    return false;
  }
  if (fmt && fmt !== 'unknown') {
    return SHARP_SUPPORTED_EXTENSIONS.has(fmt);
  }
  return SHARP_SUPPORTED_EXTENSIONS.has(ext);
}

function canSharpImagePreview(file) {
  return canSharpImageHash(file);
}

function shouldGenerateCatalogThumbnail(file) {
  const ext = normalizeExt(file && file.extension);
  return file?.type === 'image'
    && CATALOG_PREVIEW_EXTENSIONS.has(ext)
    && file.capabilities?.imagePreview === true;
}

function shouldUseNativeCatalogThumbnail(file) {
  const format = String(file?.detectedFormat || '').toLowerCase();
  const extension = normalizeExt(file?.extension);
  return file?.type === 'image' && (format === 'heif' || extension === 'heic' || extension === 'heif');
}

const EXT_TO_MIME = {
  png: { format: 'png', mime: 'image/png' },
  jpg: { format: 'jpeg', mime: 'image/jpeg' },
  jpeg: { format: 'jpeg', mime: 'image/jpeg' },
  gif: { format: 'gif', mime: 'image/gif' },
  webp: { format: 'webp', mime: 'image/webp' },
  bmp: { format: 'bmp', mime: 'image/bmp' },
  svg: { format: 'svg', mime: 'image/svg+xml' },
  psd: { format: 'psd', mime: 'image/vnd.adobe.photoshop' },
  pdf: { format: 'pdf', mime: 'application/pdf' },
  zip: { format: 'zip', mime: 'application/zip' },
  tif: { format: 'tiff', mime: 'image/tiff' },
  tiff: { format: 'tiff', mime: 'image/tiff' },
  heic: { format: 'heif', mime: 'image/heif' },
  heif: { format: 'heif', mime: 'image/heif' },
  txt: { format: 'text', mime: 'text/plain' },
  mp4: { format: 'mp4', mime: 'video/mp4' },
  mkv: { format: 'mkv', mime: 'video/x-matroska' },
  avi: { format: 'avi', mime: 'video/x-msvideo' },
  mov: { format: 'mov', mime: 'video/quicktime' },
  mp3: { format: 'mp3', mime: 'audio/mpeg' },
  wav: { format: 'wav', mime: 'audio/wav' },
  flac: { format: 'flac', mime: 'audio/flac' },
};

function detectFormatFromExtension(ext) {
  const norm = normalizeExt(ext);
  const match = EXT_TO_MIME[norm];
  if (match) {
    return { mimeType: match.mime, detectedFormat: match.format, detectionMethod: 'extension', confidence: 0.8 };
  }
  return { mimeType: null, detectedFormat: 'unknown', detectionMethod: 'none', confidence: 0 };
}

// Explicit capability model, independent of classification. Future providers
// (PSD, RAW, video, PDF, …) extend this without touching the scan engine.
function getFileCapabilities(file) {
  return {
    sha256: true,
    metadata: true,
    genericAnalysis: true,
    imageHash: canSharpImageHash(file),
    imagePreview: canSharpImagePreview(file),
    videoMetadata: false,
    pdfMetadata: false,
    archiveMetadata: false,
  };
}

module.exports = {
  SHARP_SUPPORTED_EXTENSIONS,
  SHARP_UNSAFE_EXTENSIONS,
  MAGIC_SIGNATURES,
  detectFormat,
  detectFormatFromExtension,
  canSharpImageHash,
  canSharpImagePreview,
  shouldGenerateCatalogThumbnail,
  shouldUseNativeCatalogThumbnail,
  getFileCapabilities,
};
