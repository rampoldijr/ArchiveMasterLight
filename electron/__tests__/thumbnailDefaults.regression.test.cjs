// 14.7 — THUMBNAIL DEFAULTS REGRESSION
// Locks quality default 20 (never 90 again), HEIC/JPG estimation factors,
// bounds validation, and that estimation is pure math (no filesystem writes).
const {
  normalizeQuality,
  estimateThumbnailBytes,
  thumbnailCacheKey,
  SUPPORTED_EXTENSIONS,
} = require('../thumbnailEstimation.cjs');

const jpgFile = { type: 'image', extension: 'jpg' };
const heicFile = { type: 'image', extension: 'heic' };

describe('14.7 thumbnail defaults', () => {
  it('default quality parameter is 20 for estimation and cache keys', () => {
    const atDefault = estimateThumbnailBytes(jpgFile);
    const explicit20 = estimateThumbnailBytes(jpgFile, 20);
    const explicit90 = estimateThumbnailBytes(jpgFile, 90);
    expect(atDefault).toBe(explicit20);
    expect(explicit90).toBeGreaterThan(explicit20); // quality raises size monotonically-ish
  });

  it('HEIC estimates more bytes than JPG at equal quality (complexity factor)', () => {
    expect(estimateThumbnailBytes(heicFile, 20)).toBeGreaterThan(estimateThumbnailBytes(jpgFile, 20));
    expect(SUPPORTED_EXTENSIONS.has('heic')).toBe(true);
    expect(SUPPORTED_EXTENSIONS.has('jpg')).toBe(true);
  });

  it('estimates are bounded (8KB floor, 160KB ceiling)', () => {
    const tiny = estimateThumbnailBytes(jpgFile, 1);
    const huge = estimateThumbnailBytes(heicFile, 100);
    expect(tiny).toBeGreaterThanOrEqual(8 * 1024);
    expect(huge).toBeLessThanOrEqual(160 * 1024);
  });

  it('non-images, unsupported extensions and disabled generation estimate ZERO bytes', () => {
    expect(estimateThumbnailBytes({ type: 'video', extension: 'mp4' }, 20)).toBe(0);
    expect(estimateThumbnailBytes({ type: 'image', extension: 'exe' }, 20)).toBe(0);
    expect(estimateThumbnailBytes(jpgFile, 20, false)).toBe(0);
  });

  describe('normalizeQuality validation', () => {
    it('accepts integers 1..100 (numeric strings coerce via Number)', () => {
      expect(normalizeQuality(1)).toBe(1);
      expect(normalizeQuality(20)).toBe(20);
      expect(normalizeQuality(100)).toBe(100);
      expect(normalizeQuality('20')).toBe(20); // Number() coercion is engine behavior
    });
    it.each([0, 101, -5, 20.5, null, undefined])('rejects %p', (v) => {
      expect(() => normalizeQuality(v)).toThrow(/quality/i);
    });
  });

  it('cache key embeds provider version + dims + normalized quality (cache coherence)', () => {
    const stat = { size: 10, mtimeMs: 20 };
    const k20 = thumbnailCacheKey('/a.jpg', stat, 20);
    const k90 = thumbnailCacheKey('/a.jpg', stat, 90);
    const kDefault = thumbnailCacheKey('/a.jpg', stat); // defaults to 20 now
    expect(k20).toBe(kDefault);
    expect(k20).not.toBe(k90);
    expect(k20.startsWith('wic-jpeg-v1|')).toBe(true);
  });
});
