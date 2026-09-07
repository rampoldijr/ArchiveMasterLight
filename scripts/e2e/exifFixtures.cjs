// Shared synthetic-EXIF JPEG fixtures for date-resolution unit tests and the
// real-Electron Workspace date test. Produces small valid JPEGs whose EXIF
// carries a chosen capture date, so tests do not depend on the canonical Geral
// dataset. Used by electron/__tests__/dateResolution.test.cjs and
// scripts/e2e/suite-workspace-date.cjs.
const fs = require('fs');
const path = require('path');

// Minimal valid 1x1 JPEG image body (SOI omitted; re-appended by the builder).
const IMAGE_B64 = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

function buildTiff({ dateStr, mode }) {
  const ascii = Buffer.from(`${dateStr}\u0000`, 'ascii'); // 20 bytes
  const ifd0 = 8;
  const exif = ifd0 + 18;
  const val = exif + 18;
  const total = val + ascii.length;
  const t = Buffer.alloc(total);
  t.write('II', 0, 'ascii');
  t.writeUInt16LE(42, 2);
  t.writeUInt32LE(ifd0, 4);

  if (mode === 'dto') {
    // IFD0 -> ExifIFDPointer (0x8769) -> ExifIFD -> DateTimeOriginal (0x9003).
    t.writeUInt16LE(1, ifd0);
    t.writeUInt16LE(0x8769, ifd0 + 2); t.writeUInt16LE(4, ifd0 + 4); t.writeUInt32LE(1, ifd0 + 6); t.writeUInt32LE(exif, ifd0 + 10);
    t.writeUInt32LE(0, ifd0 + 14);
    t.writeUInt16LE(1, exif);
    t.writeUInt16LE(0x9003, exif + 2); t.writeUInt16LE(2, exif + 4); t.writeUInt32LE(20, exif + 6); t.writeUInt32LE(val, exif + 10);
    t.writeUInt32LE(0, exif + 14);
  } else {
    // DateTime (0x0132) directly in IFD0 (exifr exposes it as ModifyDate).
    t.writeUInt16LE(1, ifd0);
    t.writeUInt16LE(0x0132, ifd0 + 2); t.writeUInt16LE(2, ifd0 + 4); t.writeUInt32LE(20, ifd0 + 6); t.writeUInt32LE(val, ifd0 + 10);
    t.writeUInt32LE(0, ifd0 + 14);
  }
  ascii.copy(t, val);
  return t;
}

// mode: 'dto' (DateTimeOriginal), 'dt' (DateTime only), 'none' (no EXIF).
function buildExifJpeg({ dateStr = '2026:06:23 20:30:11', mode = 'dto' } = {}) {
  const img = Buffer.from(IMAGE_B64, 'base64');
  if (mode === 'none') return img;
  const tiff = buildTiff({ dateStr, mode });
  const app1 = Buffer.alloc(2 + 2 + 6 + tiff.length);
  app1[0] = 0xFF; app1[1] = 0xE1;
  app1.writeUInt16BE(2 + 6 + tiff.length, 2);
  app1.write('Exif\u0000\u0000', 4, 'ascii');
  tiff.copy(app1, 10);
  return Buffer.concat([Buffer.from([0xFF, 0xD8]), app1, img.subarray(2)]);
}

// Writes fixture files and returns { [name]: absolutePath }.
function writeExifFixture(dir, names = ['dto.jpg', 'dt.jpg', 'plain.jpg', 'notes.txt']) {
  fs.mkdirSync(dir, { recursive: true });
  const out = {};
  if (names.includes('dto.jpg')) {
    const p = path.join(dir, 'dto.jpg');
    fs.writeFileSync(p, buildExifJpeg({ dateStr: '2026:06:23 20:30:11', mode: 'dto' }));
    out['dto.jpg'] = p;
  }
  if (names.includes('dt.jpg')) {
    const p = path.join(dir, 'dt.jpg');
    fs.writeFileSync(p, buildExifJpeg({ dateStr: '2026:06:23 20:30:11', mode: 'dt' }));
    out['dt.jpg'] = p;
  }
  if (names.includes('future.jpg')) {
    const p = path.join(dir, 'future.jpg');
    fs.writeFileSync(p, buildExifJpeg({ dateStr: '2099:01:01 00:00:00', mode: 'dto' }));
    out['future.jpg'] = p;
  }
  if (names.includes('plain.jpg')) {
    const p = path.join(dir, 'plain.jpg');
    fs.writeFileSync(p, buildExifJpeg({ mode: 'none' }));
    out['plain.jpg'] = p;
  }
  if (names.includes('notes.txt')) {
    const p = path.join(dir, 'notes.txt');
    fs.writeFileSync(p, Buffer.from('plain text document\n'));
    out['notes.txt'] = p;
  }
  if (names.includes('real-like.heic')) {
    const p = path.join(dir, 'real-like.heic');
    fs.writeFileSync(p, buildHeicLike({ dateStr: '2026:06:23 20:30:11' }));
    out['real-like.heic'] = p;
  }
  return out;
}

// Minimal ISO-BMFF HEIC-like container that reproduces the real-world failure:
// ftyp brands heic/mif1/MiHB/MiHA/heix (the variant exifr's HEIC parser rejects)
// followed by an embedded EXIF/TIFF blob carrying DateTimeOriginal. The whole-file
// parse throws "Unknown file format", so the resolver must recover the embedded
// EXIF/TIFF directly (as it does for the real heix/MiHB/MiHA HEIC files).
function buildHeicLike({ dateStr = '2026:06:23 20:30:11' } = {}) {
  const tiff = buildTiff({ dateStr, mode: 'dto' });
  const brands = 'heic\u0000\u0000\u0000\u0000mif1MiHBMiHAheix';
  const ftyp = Buffer.alloc(8 + brands.length);
  ftyp.writeUInt32BE(ftyp.length, 0);
  ftyp.write('ftyp', 4, 'latin1');
  ftyp.write(brands, 8, 'latin1');
  return Buffer.concat([ftyp, tiff]);
}

module.exports = { buildExifJpeg, buildHeicLike, writeExifFixture };