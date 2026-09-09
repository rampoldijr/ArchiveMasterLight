const fs = require('fs');
const path = require('path');
const os = require('os');

const {
  loadVisualSignatureCache,
  saveVisualSignatureCache,
  clearVisualSignatureCache,
  getCachedVisualSignature,
  setCachedVisualSignature,
  createVisualSignature,
  compareVisualSignatures,
  groupVisualDuplicates,
  computeRootPairSummary,
  buildResult,
} = require('../duplicateEngine.cjs');

describe('FD2.06 — Visual Deduplication Evolution Engine', () => {
  beforeEach(() => {
    clearVisualSignatureCache(true);
  });

  afterEach(() => {
    clearVisualSignatureCache(true);
  });

  it('correctly stores, retrieves, and invalidates signatures in persistent cache', async () => {
    const dummySig = {
      version: 'visual-v2',
      phash: '1'.repeat(64),
      rotHashes: ['1'.repeat(64), '1'.repeat(64), '1'.repeat(64), '1'.repeat(64)],
      dhash: '0'.repeat(64),
      rotDhashes: ['0'.repeat(64), '0'.repeat(64), '0'.repeat(64), '0'.repeat(64)],
      width: 100,
      height: 100,
      aspectRatio: 1.0,
      orientation: 0,
    };

    const filePath = path.join(os.tmpdir(), 'photo_sample.jpg');
    const size = 54321;
    const mtime = 1700000000000;

    expect(getCachedVisualSignature(filePath, size, mtime)).toBeNull();

    setCachedVisualSignature(filePath, size, mtime, 'visual_v2', dummySig);
    const cached = getCachedVisualSignature(filePath, size, mtime);
    expect(cached).not.toBeNull();
    expect(cached.phash).toBe(dummySig.phash);

    // Invalidation on mtime change
    expect(getCachedVisualSignature(filePath, size, mtime + 1000)).toBeNull();

    // Invalidation on size change
    expect(getCachedVisualSignature(filePath, size + 10, mtime)).toBeNull();

    // Invalidation on different path
    expect(getCachedVisualSignature(path.join(os.tmpdir(), 'other.jpg'), size, mtime)).toBeNull();
  });

  it('persists cache to disk and reloads on startup', async () => {
    const dummySig = {
      version: 'visual-v2',
      phash: '1010'.repeat(16),
      rotHashes: ['1010'.repeat(16), '1010'.repeat(16), '1010'.repeat(16), '1010'.repeat(16)],
      dhash: '0101'.repeat(16),
      rotDhashes: ['0101'.repeat(16), '0101'.repeat(16), '0101'.repeat(16), '0101'.repeat(16)],
      width: 200,
      height: 150,
      aspectRatio: 1.3333,
      orientation: 0,
    };

    const p1 = path.join(os.tmpdir(), 'img1.png');
    setCachedVisualSignature(p1, 1000, 500, 'visual_v2', dummySig);

    await saveVisualSignatureCache();

    // Clear in-memory only (without deleting file on disk)
    clearVisualSignatureCache(false);
    expect(getCachedVisualSignature(p1, 1000, 500)).toBeNull();

    // Reload from persistent store
    await loadVisualSignatureCache();
    const loaded = getCachedVisualSignature(p1, 1000, 500);
    expect(loaded).not.toBeNull();
    expect(loaded.phash).toBe(dummySig.phash);
  });

  it('computes cross-root and internal root pair matrix telemetry', () => {
    const mockGroups = [
      {
        id: 'group-1',
        files: [
          { path: 'C:\\RootA\\sub\\img1.jpg', root: 'C:\\RootA' },
          { path: 'C:\\RootB\\photos\\img1_copy.jpg', root: 'C:\\RootB' },
        ],
      },
      {
        id: 'group-2',
        files: [
          { path: 'C:\\RootA\\sub\\pic2.jpg', root: 'C:\\RootA' },
          { path: 'C:\\RootA\\backup\\pic2_bak.jpg', root: 'C:\\RootA' },
        ],
      },
      {
        id: 'group-3',
        files: [
          { path: 'C:\\RootA\\x.jpg', root: 'C:\\RootA' },
          { path: 'C:\\RootC\\x.jpg', root: 'C:\\RootC' },
        ],
      },
    ];

    const summary = computeRootPairSummary(mockGroups);
    expect(summary.length).toBe(3);

    const crossAB = summary.find(s => s.pair.includes('RootA') && s.pair.includes('RootB'));
    expect(crossAB).toBeDefined();
    expect(crossAB.crossRoot).toBe(true);
    expect(crossAB.count).toBe(1);

    const internalA = summary.find(s => s.pair.includes('(Internal)'));
    expect(internalA).toBeDefined();
    expect(internalA.crossRoot).toBe(false);
    expect(internalA.count).toBe(1);
  });

  it('buildResult embeds cache metrics and hit-rate percentage', () => {
    const res = buildResult({
      groups: [],
      totalFiles: 100,
      errors: [],
      cancelled: false,
      metrics: {
        cacheHits: 80,
        cacheMisses: 20,
        discoveryMs: 10,
        signatureMs: 50,
      },
    });

    expect(res.ok).toBe(true);
    expect(res.cacheHits).toBe(80);
    expect(res.cacheMisses).toBe(20);
    expect(res.cacheHitRatePercent).toBe(80);
  });
});
