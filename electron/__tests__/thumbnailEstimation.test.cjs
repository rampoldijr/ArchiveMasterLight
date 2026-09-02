const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { buildArchivePlan } = require('../plan.cjs');
const { estimateThumbnailBytes, normalizeQuality } = require('../thumbnailEstimation.cjs');
const { createThumbnailCache } = require('../thumbnailCache.cjs');

const file = (extension, type = 'image', sizeBytes = 100) => ({
  id: 1, name: `sample.${extension}`, extension, type, sizeBytes,
  size: `${sizeBytes} B`, date: '2026-01-01', path: `C:/sample.${extension}`, category: type,
});

describe('thumbnail storage integration', () => {
  it('validates quality from 1 through 100', () => {
    expect(normalizeQuality(1)).toBe(1);
    expect(normalizeQuality(100)).toBe(100);
    expect(() => normalizeQuality(0)).toThrow();
    expect(() => normalizeQuality(101)).toThrow();
    expect(() => normalizeQuality(90.5)).toThrow();
  });

  it('estimates supported images, HEIC, and quality separately from source bytes', () => {
    expect(estimateThumbnailBytes(file('heic'), 90)).toBeGreaterThan(0);
    expect(estimateThumbnailBytes(file('jpg'), 20)).toBeLessThan(estimateThumbnailBytes(file('jpg'), 90));
    expect(estimateThumbnailBytes(file('pdf', 'document'), 90)).toBe(0);
    const plan = buildArchivePlan({
      files: [file('jpg', 'image', 1000), file('txt', 'document', 1000)],
      profileKey: 'custom', profileSizeGb: 1,
      options: { organizeBy: 'original', dateSource: 'modified', safetyMargin: 0, customSize: 1, customSizeUnit: 'MB', neverSplitDay: false, generateThumbnails: true, thumbnailQuality: 90 },
    });
    expect(plan.totalFiles).toBe(2);
    expect(plan.totalBytes).toBe(2000);
    expect(plan.estimatedThumbnailBytes).toBeGreaterThan(0);
    expect(plan.projectedTotalBytes).toBe(plan.totalBytes + plan.estimatedThumbnailBytes);
  });

  it('disables estimates without changing archive file count', () => {
    const options = { organizeBy: 'original', dateSource: 'modified', safetyMargin: 0, customSize: 1, customSizeUnit: 'MB', neverSplitDay: false, generateThumbnails: false, thumbnailQuality: 90 };
    const plan = buildArchivePlan({ files: [file('jpg'), file('heic')], profileKey: 'custom', profileSizeGb: 1, options });
    expect(plan.totalFiles).toBe(2);
    expect(plan.estimatedThumbnailBytes).toBe(0);
    expect(plan.projectedTotalBytes).toBe(plan.totalBytes);
  });

  it('invalidates cached data when source mtime or quality changes', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'archivemaster-thumb-'));
    const source = path.join(root, 'a.jpg');
    await fs.writeFile(source, 'source');
    const cache = createThumbnailCache();
    await cache.set(source, 90, Buffer.from('jpeg-a'));
    expect((await cache.get(source, 90)).toString()).toBe('jpeg-a');
    expect(await cache.get(source, 80)).toBeNull();
    await fs.writeFile(source, 'changed-source');
    expect(await cache.get(source, 90)).toBeNull();
    await fs.rm(root, { recursive: true, force: true });
  });
});
