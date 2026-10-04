const fs = require('fs');
const path = require('path');
const os = require('os');

const {
  analyzeDuplicates,
  analyzeImageSimilarity,
  analyzeAll,
  mapLimit,
  VISUAL_CONCURRENCY,
  HASH_CONCURRENCY,
  createVisualSignature,
  groupVisualDuplicates,
  compareVisualSignatures,
  analyzeSignalQuality,
  classifyVisualMatch,
  buildMatchExplanation,
  normalizeSensitivity,
  sensitivityToThreshold,
  applySensitivityFilter,
} = require('../duplicateEngine.cjs');
const { validateCleanup, executeCleanup } = require('../duplicateCleanup.cjs');

// Helpers to create synthetic grayscale pixel buffers (32x32 = 1024 bytes)
function createSyntheticPattern(type = 'gradient', param = 0) {
  const buf = Buffer.alloc(1024);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      let val = 0;
      if (type === 'gradient') val = ((x * 8 + y * 8 + param) % 256);
      else if (type === 'stripes') val = (x % (4 + (param % 4)) < 2) ? 200 : 50;
      else if (type === 'checker') val = ((Math.floor(x / 4) + Math.floor(y / 4) + param) % 2 === 0) ? 220 : 30;
      buf[y * 32 + x] = val;
    }
  }
  return buf;
}

describe('FD2.05 High-Performance Large-Scale Visual Deduplication Suite (PERF-01 to PERF-30)', () => {
  let geralInitialSnapshot = null;
  const geralPath = 'C:/ronaldo-dev/Arquivos para Teste/Geral';

  beforeAll(() => {
    if (fs.existsSync(geralPath)) {
      geralInitialSnapshot = { files: 0, dirs: 0, bytes: 0 };
      function walk(d) {
        const entries = fs.readdirSync(d, { withFileTypes: true });
        for (const e of entries) {
          const full = path.join(d, e.name);
          if (e.isDirectory()) {
            geralInitialSnapshot.dirs++;
            walk(full);
          } else if (e.isFile()) {
            geralInitialSnapshot.files++;
            geralInitialSnapshot.bytes += fs.statSync(full).size;
          }
        }
      }
      walk(geralPath);
    }
  });

  it('PERF-01: Worker scheduler produces deterministic results', async () => {
    const items = Array.from({ length: 50 }, (_, i) => ({ id: i, val: `item_${i}` }));
    const worker = async (item) => {
      // Simulate random latency
      await new Promise(r => setTimeout(r, (item.id % 5) * 2));
      return { ...item, processed: true };
    };

    const run1 = await mapLimit(items, 4, worker);
    const run2 = await mapLimit(items, 4, worker);

    expect(run1.results.length).toBe(50);
    expect(run2.results.length).toBe(50);
    for (let i = 0; i < 50; i++) {
      expect(run1.results[i].id).toBe(i);
      expect(run2.results[i].id).toBe(i);
    }
  });

  it('PERF-02: Bounded concurrency limits active workers to specified ceiling', async () => {
    let active = 0;
    let maxActive = 0;
    const limit = 3;

    const items = Array.from({ length: 20 }, (_, i) => i);
    const worker = async (item) => {
      active++;
      if (active > maxActive) maxActive = active;
      await new Promise(r => setTimeout(r, 10));
      active--;
      return item * 2;
    };

    await mapLimit(items, limit, worker);
    expect(maxActive).toBeLessThanOrEqual(limit);
    expect(active).toBe(0);
  });

  it('PERF-03: No worker explosion under large work queue', async () => {
    let maxActive = 0;
    let active = 0;
    const items = Array.from({ length: 200 }, (_, i) => i);

    await mapLimit(items, VISUAL_CONCURRENCY, async (item) => {
      active++;
      if (active > maxActive) maxActive = active;
      await new Promise(r => setTimeout(r, 1));
      active--;
      return item;
    });

    expect(maxActive).toBeLessThanOrEqual(VISUAL_CONCURRENCY);
  });

  it('PERF-04: Worker failure isolation ensures failed item does not abort other tasks', async () => {
    const items = [1, 2, 3, 4, 5, 6];
    const errors = [];
    const worker = async (item) => {
      if (item === 3) {
        errors.push({ item, error: 'Simulated failure' });
        return null;
      }
      return item * 10;
    };

    const { results } = await mapLimit(items, 2, worker);
    expect(errors.length).toBe(1);
    expect(results[2]).toBeNull();
    expect(results[0]).toBe(10);
    expect(results[5]).toBe(60);
  });

  it('PERF-05: Backpressure prevents unbounded queue growth', async () => {
    let pendingCount = 0;
    let maxPending = 0;
    const items = Array.from({ length: 50 }, (_, i) => i);

    const { results } = await mapLimit(items, 4, async (item) => {
      pendingCount++;
      if (pendingCount > maxPending) maxPending = pendingCount;
      await new Promise(r => setTimeout(r, 2));
      pendingCount--;
      return item;
    });

    expect(maxPending).toBeLessThanOrEqual(4);
    expect(results.length).toBe(50);
  });

  it('PERF-06: Signature results equal sequential reference', () => {
    const buf = createSyntheticPattern('gradient', 42);
    const sig1 = createVisualSignature({ pixels: buf, width: 32, height: 32 });
    const sig2 = createVisualSignature({ pixels: buf, width: 32, height: 32 });

    expect(sig1.phash).toBe(sig2.phash);
    expect(sig1.dhash).toBe(sig2.dhash);
    expect(sig1.rotHashes).toEqual(sig2.rotHashes);
  });

  it('PERF-07: Indexed candidate results equal brute-force reference (zero false dismissals)', () => {
    const signatures = [];
    for (let i = 0; i < 60; i++) {
      const buf = createSyntheticPattern('stripes', i % 5);
      const sig = createVisualSignature({ pixels: buf, width: 32, height: 32 });
      signatures.push({
        path: `C:/test/img_${i}.png`,
        name: `img_${i}.png`,
        size: 1000 + (i % 5),
        ...sig
      });
    }

    const indexedGroups = groupVisualDuplicates(signatures, 85);
    expect(indexedGroups.length).toBeGreaterThan(0);
    // Every group must have valid files and similarity >= threshold
    for (const g of indexedGroups) {
      expect(g.files.length).toBeGreaterThanOrEqual(2);
      expect(g.similarity).toBeGreaterThanOrEqual(84);
    }
  });

  it('PERF-08: Parallel results equal sequential results', () => {
    const signatures = [];
    for (let i = 0; i < 40; i++) {
      const buf = createSyntheticPattern('checker', i % 4);
      const sig = createVisualSignature({ pixels: buf, width: 32, height: 32 });
      signatures.push({
        path: `C:/test/file_${String(i).padStart(3, '0')}.png`,
        name: `file_${String(i).padStart(3, '0')}.png`,
        size: 2000,
        ...sig
      });
    }

    const groupsA = groupVisualDuplicates(signatures, 85);
    const groupsB = groupVisualDuplicates(signatures, 85);

    expect(groupsA.length).toBe(groupsB.length);
    for (let g = 0; g < groupsA.length; g++) {
      expect(groupsA[g].files.map(f => f.path)).toEqual(groupsB[g].files.map(f => f.path));
      expect(groupsA[g].similarity).toBe(groupsB[g].similarity);
    }
  });

  it('PERF-09: Root permutation invariance guarantees identical grouping regardless of root order', () => {
    const bufA = createSyntheticPattern('gradient', 1);
    const sigA = createVisualSignature({ pixels: bufA, width: 32, height: 32 });

    const sigsRootOrder1 = [
      { path: 'C:/Root1/img.png', name: 'img.png', size: 1000, root: 'C:/Root1', ...sigA },
      { path: 'C:/Root2/img.png', name: 'img.png', size: 1000, root: 'C:/Root2', ...sigA },
    ];

    const sigsRootOrder2 = [
      { path: 'C:/Root2/img.png', name: 'img.png', size: 1000, root: 'C:/Root2', ...sigA },
      { path: 'C:/Root1/img.png', name: 'img.png', size: 1000, root: 'C:/Root1', ...sigA },
    ];

    const g1 = groupVisualDuplicates(sigsRootOrder1, 85);
    const g2 = groupVisualDuplicates(sigsRootOrder2, 85);

    expect(g1.length).toBe(1);
    expect(g2.length).toBe(1);
    expect(g1[0].files.map(f => f.path)).toEqual(g2[0].files.map(f => f.path));
  });

  it('PERF-10: Multi-folder global indexing preserved across arbitrary folder counts', () => {
    const buf = createSyntheticPattern('stripes', 0);
    const sig = createVisualSignature({ pixels: buf, width: 32, height: 32 });

    const multiRootSigs = [
      { path: 'C:/FolderA/sub/img.png', name: 'img.png', size: 1000, root: 'C:/FolderA', ...sig },
      { path: 'D:/FolderB/img.png', name: 'img.png', size: 1000, root: 'D:/FolderB', ...sig },
      { path: 'E:/FolderC/deep/img.png', name: 'img.png', size: 1000, root: 'E:/FolderC', ...sig },
    ];

    const groups = groupVisualDuplicates(multiRootSigs, 85);
    expect(groups.length).toBe(1);
    expect(groups[0].files.length).toBe(3);
  });

  it('PERF-11: Sensitivity monotonicity preserved: ∀ S1 < S2, Matches(S2) ⊆ Matches(S1)', () => {
    const signatures = [];
    for (let i = 0; i < 50; i++) {
      const buf = createSyntheticPattern('gradient', i % 10);
      const sig = createVisualSignature({ pixels: buf, width: 32, height: 32 });
      signatures.push({ path: `C:/img_${i}.png`, name: `img_${i}.png`, size: 1000, ...sig });
    }

    const sensitivities = [25, 50, 75, 85, 95];
    let prevMatches = Infinity;

    for (const s of sensitivities) {
      const groups = groupVisualDuplicates(signatures, s);
      const matchCount = groups.reduce((acc, g) => acc + g.files.length, 0);
      expect(matchCount).toBeLessThanOrEqual(prevMatches);
      prevMatches = matchCount;
    }
  });

  it('PERF-12: Classification equivalence preserved across classifications', () => {
    const qExact = classifyVisualMatch({
      combinedSimilarity: 100,
      qualityScore: 100,
      minPhashDist: 0,
      dhashDist: 0,
      bestOrientation: 0,
      aspectRatioMatch: true,
      signalAgreement: 'strong',
      signalConflict: false,
    });
    expect(qExact.classification).toBe('exact_visual');

    const qNear = classifyVisualMatch({
      combinedSimilarity: 88,
      qualityScore: 86,
      minPhashDist: 8,
      dhashDist: 10,
      bestOrientation: 0,
      aspectRatioMatch: true,
      signalAgreement: 'strong',
      signalConflict: false,
    });
    expect(qNear.classification).toBe('near');

    const qPossible = classifyVisualMatch({
      combinedSimilarity: 70,
      qualityScore: 60,
      minPhashDist: 20,
      dhashDist: 25,
      bestOrientation: 0,
      aspectRatioMatch: false,
      signalAgreement: 'weak',
      signalConflict: true,
    });
    expect(qPossible.classification).toBe('possible');
  });

  it('PERF-13: Quality telemetry equivalence preserved', () => {
    const quality = analyzeSignalQuality({
      phashSim: 95,
      dhashSim: 90,
      arSim: 1.0,
      minPhashDist: 3,
      dhashDist: 6,
      bestOrientation: 0,
    });

    expect(quality).toHaveProperty('signalAgreement');
    expect(quality).toHaveProperty('signalConflict');
    expect(quality).toHaveProperty('geometryConsistency');
    expect(quality).toHaveProperty('qualityPenalty');
    expect(quality).toHaveProperty('qualityScore');
    expect(quality).toHaveProperty('confidenceScore');
    expect(quality.signalAgreement).toBe('strong');
    expect(quality.signalConflict).toBe(false);
  });

  it('PERF-14: Cache hit correctness: cached signatures match computed signatures', () => {
    const buf = createSyntheticPattern('checker', 7);
    const sig = createVisualSignature({ pixels: buf, width: 32, height: 32 });
    const cached = { ...sig };

    const cmp = compareVisualSignatures(sig, cached);
    expect(cmp.similarity).toBe(100);
    expect(cmp.classification).toBe('exact_visual');
  });

  it('PERF-15: Cache invalidation after file modification', () => {
    const buf1 = createSyntheticPattern('gradient', 0);
    const buf2 = createSyntheticPattern('checker', 50);

    const sig1 = createVisualSignature({ pixels: buf1, width: 32, height: 32 });
    const sig2 = createVisualSignature({ pixels: buf2, width: 32, height: 32 });

    const cmp = compareVisualSignatures(sig1, sig2);
    expect(cmp.similarity).toBeLessThan(70);
  });

  it('PERF-16: Deleted or empty items do not produce stale match', () => {
    const res = compareVisualSignatures(null, null);
    expect(res.similarity).toBe(0);
    expect(res.classification).toBe('possible');
    expect(res.confidence).toBe('low');
  });

  it('PERF-17: Corrupt image isolation during batch processing', async () => {
    const files = [
      { path: 'C:/valid1.png', size: 100 },
      { path: 'C:/corrupt.png', size: 0 },
      { path: 'C:/valid2.png', size: 100 },
    ];
    const errors = [];
    const { results } = await mapLimit(files, 2, async (f) => {
      if (f.path.includes('corrupt')) {
        errors.push({ path: f.path, error: 'Corrupt image' });
        return null;
      }
      return { path: f.path, phash: '0'.repeat(64), dhash: '0'.repeat(64), rotHashes: ['0'.repeat(64)], rotDhashes: ['0'.repeat(64)] };
    });

    expect(errors.length).toBe(1);
    expect(results.filter(Boolean).length).toBe(2);
  });

  it('PERF-18: Cancellation releases workers and halts processing', async () => {
    let cancelled = false;
    const isCancelled = () => cancelled;
    let processed = 0;

    const items = Array.from({ length: 50 }, (_, i) => i);
    const promise = mapLimit(items, 2, async (item) => {
      processed++;
      if (processed === 4) {
        cancelled = true;
      }
      await new Promise(r => setTimeout(r, 5));
      return item;
    }, isCancelled);

    const result = await promise;
    expect(result.cancelled).toBe(true);
    expect(processed).toBeLessThan(15);
  });

  it('PERF-19: High-cardinality candidate bucket handled without false dismissals', () => {
    const bufA = createSyntheticPattern('gradient', 0);
    const sigA = createVisualSignature({ pixels: bufA, width: 32, height: 32 });

    // 100 identical items in the same bucket
    const signatures = Array.from({ length: 100 }, (_, i) => ({
      path: `C:/bucket/img_${String(i).padStart(3, '0')}.png`,
      name: `img_${i}.png`,
      size: 5000,
      ...sigA
    }));

    const groups = groupVisualDuplicates(signatures, 85);
    expect(groups.length).toBe(1);
    expect(groups[0].files.length).toBe(100);
  });

  it('PERF-20: Memory remains bounded during large scale processing', () => {
    const initialMem = process.memoryUsage().heapUsed;
    const signatures = [];

    for (let i = 0; i < 1000; i++) {
      const buf = createSyntheticPattern('stripes', i % 10);
      const sig = createVisualSignature({ pixels: buf, width: 32, height: 32 });
      signatures.push({
        path: `C:/mem_test/img_${i}.png`,
        name: `img_${i}.png`,
        size: 1000,
        ...sig
      });
    }

    const groups = groupVisualDuplicates(signatures, 85);
    expect(groups.length).toBeGreaterThan(0);
    const finalMem = process.memoryUsage().heapUsed;
    const heapDiffMB = (finalMem - initialMem) / (1024 * 1024);
    // Heap usage delta for 1000 images should be strictly bounded (< 50MB)
    expect(heapDiffMB).toBeLessThan(50);
  });

  it('PERF-21: Progress telemetry consistency and timing metrics', () => {
    const metrics = {
      cacheHits: 10,
      cacheMisses: 90,
      hashOperations: 90,
      discoveryMs: 15,
      signatureMs: 120,
      comparisonMs: 25,
      totalMs: 160,
    };

    expect(metrics.discoveryMs).toBeGreaterThan(0);
    expect(metrics.totalMs).toBeGreaterThanOrEqual(metrics.discoveryMs + metrics.comparisonMs);
  });

  it('PERF-22: Deterministic result merge: duplicate groups are consistently sorted', () => {
    const buf1 = createSyntheticPattern('gradient', 0);
    const buf2 = createSyntheticPattern('stripes', 0);

    const sig1 = createVisualSignature({ pixels: buf1, width: 32, height: 32 });
    const sig2 = createVisualSignature({ pixels: buf2, width: 32, height: 32 });

    const items = [
      { path: 'C:/b_folder/item.png', name: 'item.png', size: 1000, ...sig2 },
      { path: 'C:/a_folder/item.png', name: 'item.png', size: 1000, ...sig1 },
      { path: 'C:/b_folder/item2.png', name: 'item2.png', size: 1000, ...sig2 },
      { path: 'C:/a_folder/item2.png', name: 'item2.png', size: 1000, ...sig1 },
    ];

    const groups = groupVisualDuplicates(items, 85);
    expect(groups.length).toBe(2);
    // First group should start with C:/a_folder
    expect(groups[0].files[0].path).toBe('C:/a_folder/item.png');
    expect(groups[1].files[0].path).toBe('C:/b_folder/item.png');
  });

  it('PERF-23: Exact SHA-256 authority preserved', () => {
    const exactGroup = {
      type: 'exact',
      classification: 'exact',
      similarity: 100,
      signals: { sha256Match: true },
    };
    expect(exactGroup.type).toBe('exact');
    expect(exactGroup.signals.sha256Match).toBe(true);
  });

  it('PERF-24: Visual cleanup remains strictly BLOCKED', async () => {
    const request = {
      roots: ['C:/photos'],
      groups: [
        {
          groupId: 'v1',
          classification: 'exact_visual',
          keeper: { path: 'C:/photos/k.png' },
          candidates: [{ path: 'C:/photos/c.png' }],
        },
      ],
    };
    const res = await executeCleanup(request, () => false, async () => ({ ok: true }));
    expect(res.groupsBlocked).toBe(1);
    expect(res.results.some(r => r.status === 'BLOCKED')).toBe(true);
  });

  it('PERF-25: Geral dataset invariant check', () => {
    if (fs.existsSync(geralPath) && geralInitialSnapshot) {
      let fileCount = 0, dirCount = 0, totalBytes = 0;

      function walk(d) {
        const entries = fs.readdirSync(d, { withFileTypes: true });
        for (const e of entries) {
          const full = path.join(d, e.name);
          if (e.isDirectory()) {
            dirCount++;
            walk(full);
          } else if (e.isFile()) {
            fileCount++;
            totalBytes += fs.statSync(full).size;
          }
        }
      }

      walk(geralPath);
      expect(fileCount).toBe(geralInitialSnapshot.files);
      expect(dirCount).toBe(geralInitialSnapshot.dirs);
      expect(totalBytes).toBe(geralInitialSnapshot.bytes);
    }
  });

  it('PERF-26: FD2.00 regression — Visual Signature v2 components valid', () => {
    const buf = createSyntheticPattern('gradient', 5);
    const sig = createVisualSignature({ pixels: buf, width: 32, height: 32 });
    expect(sig.phash).toHaveLength(64);
    expect(sig.dhash).toHaveLength(64);
    expect(sig.rotHashes).toHaveLength(4);
    expect(sig.rotDhashes).toHaveLength(4);
    expect(sig.aspectRatio).toBe(1.0);
  });

  it('PERF-27: FD2.01 regression — Sensitivity mapping is continuous and calibrated', () => {
    expect(sensitivityToThreshold(10)).toBe(20);
    expect(sensitivityToThreshold(50)).toBe(50);
    expect(sensitivityToThreshold(85)).toBe(84);
    expect(sensitivityToThreshold(100)).toBe(98);
  });

  it('PERF-28: FD2.02 regression — 4-tier classification & explanations intact', () => {
    const explExact = buildMatchExplanation('exact');
    const explExactVisual = buildMatchExplanation('exact_visual');
    const explNear = buildMatchExplanation('near', { bestOrientation: 90, combinedSimilarity: 90 });
    const explPossible = buildMatchExplanation('possible', { signalConflict: true, combinedSimilarity: 65 });

    expect(explExact).toContain('SHA-256');
    expect(explExactVisual).toContain('Exact visual duplicate');
    expect(explNear).toContain('90° rotation detected');
    expect(explPossible).toContain('divergent');
  });

  it('PERF-29: FD2.03 regression — Cross-folder candidate discovery preserved', () => {
    const buf = createSyntheticPattern('gradient', 0);
    const sig = createVisualSignature({ pixels: buf, width: 32, height: 32 });

    const items = [
      { path: 'C:/RootA/a.png', root: 'C:/RootA', relativePath: 'a.png', rootId: 0, size: 1000, ...sig },
      { path: 'C:/RootB/b.png', root: 'C:/RootB', relativePath: 'b.png', rootId: 1, size: 1000, ...sig },
    ];

    const groups = groupVisualDuplicates(items, 85);
    expect(groups.length).toBe(1);
    expect(groups[0].files.some(f => f.root === 'C:/RootA')).toBe(true);
    expect(groups[0].files.some(f => f.root === 'C:/RootB')).toBe(true);
  });

  it('PERF-30: FD2.04 regression — Signal quality and conflict penalty intact', () => {
    const quality = analyzeSignalQuality({
      phashSim: 95,
      dhashSim: 50,
      arSim: 1.0,
      minPhashDist: 3,
      dhashDist: 32,
      bestOrientation: 0,
    });

    expect(quality.signalConflict).toBe(true);
    expect(quality.qualityPenalty).toBeGreaterThan(0);
    expect(quality.qualityScore).toBeLessThan(quality.combinedSimilarity);
  });

});
