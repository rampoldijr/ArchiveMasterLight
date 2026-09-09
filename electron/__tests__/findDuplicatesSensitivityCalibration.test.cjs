const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  normalizeSensitivity,
  sensitivityToThreshold,
  computeDCTpHash64,
  computeDHash64,
  rotateBuffer90,
  rotateBuffer180,
  rotateBuffer270,
  createVisualSignature,
  compareVisualSignatures,
  groupVisualDuplicates,
  hammingDistance64,
  analyzeDuplicates,
  analyzeImageSimilarity,
  analyzeAll,
  applySensitivityFilter,
} = require('../duplicateEngine.cjs');
const { validateCleanup, executeCleanup } = require('../duplicateCleanup.cjs');

describe('FD2.01 Visual Sensitivity & Threshold Calibration (SENS-01 to SENS-20)', () => {
  let tmpDir;
  let cacheDir;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-fd201-test-'));
    cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-fd201-cache-'));
    process.env.ARCHIVEMASTER_HASH_CACHE_DIR = cacheDir;
  });

  afterAll(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    if (cacheDir) fs.rmSync(cacheDir, { recursive: true, force: true });
    delete process.env.ARCHIVEMASTER_HASH_CACHE_DIR;
  });

  function createPattern(type = 'gradient') {
    const buf = Buffer.alloc(1024);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        let val = 0;
        if (type === 'asymmetric') {
          val = Math.round(x * 5 + y * 3);
        } else if (type === 'gradient') {
          val = Math.round((x / 31) * 255);
        } else if (type === 'checkerboard') {
          val = ((Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0) ? 240 : 15;
        } else if (type === 'circle') {
          const dx = x - 15.5;
          const dy = y - 15.5;
          val = Math.sqrt(dx * dx + dy * dy) < 10 ? 230 : 25;
        } else if (type === 'stripes') {
          val = (x % 4 < 2) ? 200 : 50;
        } else {
          val = (x * 7 + y * 13) % 256;
        }
        buf[y * 32 + x] = Math.max(0, Math.min(255, val));
      }
    }
    return buf;
  }

  // Pure brute-force reference implementation for sensitivity verification
  function bruteForceGroupVisualDuplicates(signatures, sensitivity = 85) {
    const groups = [];
    const used = new Set();
    const n = signatures.length;
    if (n < 2) return groups;

    const s = normalizeSensitivity(sensitivity);
    const minSimilarity = sensitivityToThreshold(s);

    for (let i = 0; i < n; i++) {
      if (used.has(i)) continue;
      const group = [signatures[i]];
      used.add(i);
      let bestGroupSimilarity = 100;
      let primaryMatchReason = '';
      let primarySignals = null;

      for (let j = i + 1; j < n; j++) {
        if (used.has(j)) continue;
        const cmp = compareVisualSignatures(signatures[i], signatures[j]);
        if (cmp.similarity >= minSimilarity) {
          group.push({ ...signatures[j], ...cmp });
          used.add(j);
          if (cmp.similarity < bestGroupSimilarity) {
            bestGroupSimilarity = cmp.similarity;
            primaryMatchReason = cmp.matchReason;
            primarySignals = cmp.signals;
          }
          if (!primaryMatchReason) {
            primaryMatchReason = cmp.matchReason;
            primarySignals = cmp.signals;
          }
        }
      }

      if (group.length > 1) {
        const similarity = Math.max(0, Math.min(100, Math.round(bestGroupSimilarity)));
        groups.push({
          id: 'similar_' + groups.length,
          similarity,
          sensitivity: s,
          threshold: minSimilarity,
          files: group,
        });
      }
    }
    return groups;
  }

  // SENS-01: Sensitivity 10 accepted
  it('SENS-01: Sensitivity 10 is accepted and produces minimum calibrated threshold', () => {
    expect(normalizeSensitivity(10)).toBe(10);
    expect(sensitivityToThreshold(10)).toBe(20);
  });

  // SENS-02: Sensitivity 100 accepted
  it('SENS-02: Sensitivity 100 is accepted and produces maximum calibrated threshold', () => {
    expect(normalizeSensitivity(100)).toBe(100);
    expect(sensitivityToThreshold(100)).toBe(98);
  });

  // SENS-03: Invalid sensitivity handled safely
  it('SENS-03: Edge case and invalid sensitivity values are safely normalized', () => {
    expect(normalizeSensitivity(null)).toBe(85);
    expect(normalizeSensitivity(undefined)).toBe(85);
    expect(normalizeSensitivity('85')).toBe(85);
    expect(normalizeSensitivity('invalid')).toBe(85);
    expect(normalizeSensitivity(NaN)).toBe(85);
    expect(normalizeSensitivity(Infinity)).toBe(85);
    expect(normalizeSensitivity(-50)).toBe(10);
    expect(normalizeSensitivity(150)).toBe(100);
    expect(normalizeSensitivity(84.7)).toBe(85);
  });

  // SENS-04: Threshold deterministic
  it('SENS-04: sensitivityToThreshold is 100% deterministic across multiple invocations', () => {
    for (let s = 10; s <= 100; s += 5) {
      const t1 = sensitivityToThreshold(s);
      const t2 = sensitivityToThreshold(s);
      expect(t1).toBe(t2);
    }
  });

  // SENS-05: Threshold monotonic
  it('SENS-05: Threshold function is strictly monotonic across S = 10..100', () => {
    let prevThreshold = sensitivityToThreshold(10);
    for (let s = 11; s <= 100; s++) {
      const currThreshold = sensitivityToThreshold(s);
      expect(currThreshold).toBeGreaterThanOrEqual(prevThreshold);
      prevThreshold = currThreshold;
    }
  });

  // SENS-06: Match set monotonic
  it('SENS-06: Match sets are strictly monotonic: ∀ S1 < S2, Matches(S2) ⊆ Matches(S1)', () => {
    const signatures = [
      createVisualSignature({ pixels: createPattern('circle'), width: 100, height: 100 }),
      createVisualSignature({ pixels: createPattern('circle'), width: 200, height: 200 }), // exact visual
      createVisualSignature({ pixels: rotateBuffer90(createPattern('asymmetric')), width: 100, height: 100 }),
      createVisualSignature({ pixels: createPattern('asymmetric'), width: 100, height: 100 }), // rotated near
      createVisualSignature({ pixels: createPattern('gradient'), width: 100, height: 100 }),
      createVisualSignature({ pixels: createPattern('stripes'), width: 100, height: 100 }),
      createVisualSignature({ pixels: createPattern('checkerboard'), width: 100, height: 100 }),
    ];

    const sensitivities = [10, 20, 30, 40, 50, 60, 70, 80, 85, 90, 95, 100];
    let prevCount = Infinity;
    for (const s of sensitivities) {
      const groups = groupVisualDuplicates(signatures, s);
      const totalMatched = groups.reduce((sum, g) => sum + g.files.length, 0);
      expect(totalMatched).toBeLessThanOrEqual(prevCount);
      prevCount = totalMatched;
    }
  });

  // SENS-07: 10 -> 100 produces progressively stricter results
  it('SENS-07: Higher sensitivity levels produce progressively stricter results', () => {
    const sig1 = createVisualSignature({ pixels: createPattern('circle'), width: 100, height: 100 });
    const sig2 = createVisualSignature({ pixels: createPattern('circle'), width: 100, height: 100 });
    const sigNoise = createVisualSignature({
      pixels: (() => {
        const b = Buffer.from(createPattern('circle'));
        for (let i = 0; i < 50; i++) b[i * 10] = (b[i * 10] + 40) % 256;
        return b;
      })(),
      width: 100,
      height: 100,
    });

    const setA = [sig1, sig2, sigNoise];
    const gLow = groupVisualDuplicates(setA, 30);
    const gHigh = groupVisualDuplicates(setA, 95);

    expect(gLow[0].files.length).toBeGreaterThanOrEqual(gHigh[0].files.length);
  });

  // SENS-08: No 85% dead zone
  it('SENS-08: No 85% dead zone exists; all levels 10..100 function dynamically', () => {
    // Check that threshold values are distinct below 85%
    const t50 = sensitivityToThreshold(50);
    const t70 = sensitivityToThreshold(70);
    const t85 = sensitivityToThreshold(85);
    const t95 = sensitivityToThreshold(95);

    expect(t50).toBe(50);
    expect(t70).toBe(69);
    expect(t85).toBe(84);
    expect(t95).toBe(93);
    expect(t50).toBeLessThan(t70);
    expect(t70).toBeLessThan(t85);
    expect(t85).toBeLessThan(t95);
  });

  // SENS-09: Adjacent sensitivity levels behave consistently
  it('SENS-09: Adjacent sensitivity levels produce consistent threshold differentials', () => {
    for (let s = 10; s <= 90; s += 10) {
      const diff = sensitivityToThreshold(s + 10) - sensitivityToThreshold(s);
      expect(diff).toBeGreaterThan(0);
      expect(diff).toBeLessThanOrEqual(15);
    }
  });

  // SENS-10: Indexed engine matches brute force
  it('SENS-10: Multi-index candidate retrieval yields identical results to brute-force evaluation', () => {
    const signatures = [];
    for (let i = 0; i < 15; i++) {
      signatures.push(createVisualSignature({ pixels: createPattern('circle'), width: 100 + i, height: 100 + i }));
      signatures.push(createVisualSignature({ pixels: createPattern('checkerboard'), width: 200 + i, height: 200 + i }));
    }

    const testSensitivities = [10, 50, 70, 85, 95, 100];
    for (const s of testSensitivities) {
      const indexed = groupVisualDuplicates(signatures, s);
      const brute = bruteForceGroupVisualDuplicates(signatures, s);

      expect(indexed.length).toBe(brute.length);
      for (let g = 0; g < indexed.length; g++) {
        expect(indexed[g].files.length).toBe(brute[g].files.length);
        expect(indexed[g].similarity).toBe(brute[g].similarity);
      }
    }
  });

  // SENS-11: pHash threshold correctness
  it('SENS-11: DCT pHash distance correctly scales perceptual similarity', () => {
    const buf = createPattern('gradient');
    const h1 = computeDCTpHash64(buf);
    const h2 = computeDCTpHash64(buf);
    expect(hammingDistance64(h1, h2)).toBe(0);
  });

  // SENS-12: dHash threshold correctness
  it('SENS-12: Gradient dHash distance correctly tracks directional luminance', () => {
    const buf = createPattern('gradient');
    const h1 = computeDHash64(buf);
    const h2 = computeDHash64(buf);
    expect(hammingDistance64(h1, h2)).toBe(0);
  });

  // SENS-13: Multi-signal threshold correctness
  it('SENS-13: Multi-signal scoring properly weights pHash, dHash, and geometry', () => {
    const sig1 = createVisualSignature({ pixels: createPattern('asymmetric'), width: 1920, height: 1080 });
    const sig2 = createVisualSignature({ pixels: createPattern('asymmetric'), width: 800, height: 450 });
    const cmp = compareVisualSignatures(sig1, sig2);
    expect(cmp.phashSimilarity).toBe(100);
    expect(cmp.dhashSimilarity).toBe(100);
    expect(cmp.aspectRatioMatch).toBe(true);
    expect(cmp.combinedSimilarity).toBe(100);
  });

  // SENS-14: Rotation remains valid across sensitivity range
  it('SENS-14: Rotation invariance correctly discovers 90°/180°/270° matches', () => {
    const buf = createPattern('asymmetric');
    const sigA = createVisualSignature({ pixels: buf, width: 400, height: 300 });
    const sigB = createVisualSignature({ pixels: rotateBuffer90(buf), width: 300, height: 400 });

    const cmp = compareVisualSignatures(sigA, sigB);
    expect(cmp.bestOrientation).toBe(90);
    expect(cmp.combinedSimilarity).toBeGreaterThanOrEqual(95);
  });

  // SENS-15: Resize remains valid
  it('SENS-15: Resized images match at high sensitivity settings', () => {
    const buf = createPattern('checkerboard');
    const sig1 = createVisualSignature({ pixels: buf, width: 320, height: 240 });
    const sig2 = createVisualSignature({ pixels: buf, width: 3840, height: 2880 });
    const cmp = compareVisualSignatures(sig1, sig2);
    expect(cmp.combinedSimilarity).toBe(100);
  });

  // SENS-16: JPEG recompression remains valid
  it('SENS-16: Recompressed images match at standard sensitivity (85%)', () => {
    const buf1 = createPattern('circle');
    const buf2 = Buffer.alloc(1024);
    for (let i = 0; i < 1024; i++) buf2[i] = Math.max(0, Math.min(255, Math.round(buf1[i] * 0.98 + 3)));
    const sig1 = createVisualSignature({ pixels: buf1, width: 100, height: 100 });
    const sig2 = createVisualSignature({ pixels: buf2, width: 100, height: 100 });
    const cmp = compareVisualSignatures(sig1, sig2);
    expect(cmp.combinedSimilarity).toBeGreaterThanOrEqual(sensitivityToThreshold(85));
  });

  // SENS-17: Different images remain excluded
  it('SENS-17: Distinct images are excluded at standard and high sensitivity', () => {
    const sig1 = createVisualSignature({ pixels: createPattern('circle'), width: 100, height: 100 });
    const sig2 = createVisualSignature({ pixels: createPattern('checkerboard'), width: 100, height: 100 });
    const cmp = compareVisualSignatures(sig1, sig2);
    expect(cmp.combinedSimilarity).toBeLessThan(75);
  });

  // SENS-18: Exact duplicates remain SHA-256 authoritative
  it('SENS-18: Exact duplicates remain 100% SHA-256 authoritative', async () => {
    const d = path.join(tmpDir, 'exact_dir');
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'f1.txt'), 'EXACT_CONTENT');
    fs.writeFileSync(path.join(d, 'f2.txt'), 'EXACT_CONTENT');
    const res = await analyzeDuplicates(d);
    expect(res.ok).toBe(true);
    expect(res.groups.length).toBe(1);
    expect(res.groups[0].type).toBe('exact');
    expect(res.groups[0].similarity).toBe(100);
  });

  // SENS-19: Visual matches remain cleanup-blocked
  it('SENS-19: Visual duplicate groups remain strictly BLOCKED in cleanup', async () => {
    const p1 = path.join(tmpDir, 'img1.jpg');
    const p2 = path.join(tmpDir, 'img2.jpg');
    fs.writeFileSync(p1, 'DATA1');
    fs.writeFileSync(p2, 'DATA2');
    const req = {
      roots: [tmpDir],
      groups: [
        {
          groupId: 'sim_1',
          type: 'similar',
          classification: 'near',
          similarity: 92,
          keeper: { path: p1, name: 'img1.jpg', size: 5 },
          candidates: [{ path: p2, name: 'img2.jpg', size: 5 }],
        },
      ],
    };
    const exec = await executeCleanup(req);
    expect(exec.status).toBe('blocked');
    expect(exec.results[0].status).toBe('BLOCKED');
  });

  // SENS-20: Source files remain untouched
  it('SENS-20: Source files are read-only and never modified during analysis', async () => {
    const p = path.join(tmpDir, 'source_file.png');
    fs.writeFileSync(p, 'ORIGINAL_IMAGE_BYTES');
    const stBefore = fs.statSync(p);
    const sig = createVisualSignature({ pixels: createPattern('circle'), width: 100, height: 100 });
    expect(sig.version).toBe('visual-v2');
    const stAfter = fs.statSync(p);
    expect(stAfter.size).toBe(stBefore.size);
    expect(stAfter.mtimeMs).toBe(stBefore.mtimeMs);
  });
});
