// FD2.02 — Advanced Classification & UI Representation Unit Tests
// Tests CLASS-01 through CLASS-20 covering taxonomy, explainability, signals, safety, and immutability.
const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  createVisualSignature,
  compareVisualSignatures,
  groupVisualDuplicates,
  classifyVisualMatch,
  buildMatchExplanation,
  analyzeDuplicates,
  analyzeAll,
  rotateBuffer90,
  rotateBuffer180,
  rotateBuffer270,
  sensitivityToThreshold,
} = require('../duplicateEngine.cjs');
const { executeCleanup } = require('../duplicateCleanup.cjs');

describe('FD2.02 Advanced Classification & UI Representation (CLASS-01 to CLASS-20)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archivemaster-class-test-'));
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  function createPattern(type = 'circle') {
    const buf = Buffer.alloc(1024);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        let val = 0;
        if (type === 'asymmetric') {
          val = Math.round(x * 5 + y * 3);
        } else if (type === 'circle') {
          const dx = x - 15.5;
          const dy = y - 15.5;
          val = Math.sqrt(dx * dx + dy * dy) < 10 ? 230 : 25;
        } else if (type === 'checkerboard') {
          val = ((Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0) ? 240 : 15;
        } else if (type === 'gradient') {
          val = Math.round((x + y) * 4);
        }
        buf[y * 32 + x] = Math.max(0, Math.min(255, val));
      }
    }
    return buf;
  }

  // CLASS-01: Exact SHA-256 -> exact
  it('CLASS-01: Exact SHA-256 is classified as exact with 100% similarity', async () => {
    const f1 = path.join(tmpDir, 'exact1.bin');
    const f2 = path.join(tmpDir, 'exact2.bin');
    fs.writeFileSync(f1, 'IDENTICAL_CONTENT');
    fs.writeFileSync(f2, 'IDENTICAL_CONTENT');

    const res = await analyzeDuplicates(tmpDir);
    expect(res.ok).toBe(true);
    expect(res.groups.length).toBe(1);
    expect(res.groups[0].classification).toBe('exact');
    expect(res.groups[0].similarity).toBe(100);
    expect(res.groups[0].matchReason).toContain('SHA-256');
  });

  // CLASS-02: Same visual image with resize -> exact_visual
  it('CLASS-02: Same visual image at different resolutions is classified as exact_visual', () => {
    const buf = createPattern('circle');
    const sig1 = createVisualSignature({ pixels: buf, width: 3840, height: 2160 });
    const sig2 = createVisualSignature({ pixels: buf, width: 1920, height: 1080 });
    const cmp = compareVisualSignatures(sig1, sig2);

    expect(cmp.classification).toBe('exact_visual');
    expect(cmp.similarity).toBe(100);
    expect(cmp.confidence).toBe('high');
    expect(cmp.matchReason).toContain('Exact visual duplicate');
  });

  // CLASS-03: Recompressed image -> correct visual classification
  it('CLASS-03: Recompressed image produces near or exact_visual classification', () => {
    const buf1 = createPattern('circle');
    const buf2 = Buffer.alloc(1024);
    for (let i = 0; i < 1024; i++) {
      buf2[i] = Math.max(0, Math.min(255, Math.round(buf1[i] * 0.98 + 2)));
    }
    const sig1 = createVisualSignature({ pixels: buf1, width: 100, height: 100 });
    const sig2 = createVisualSignature({ pixels: buf2, width: 100, height: 100 });
    const cmp = compareVisualSignatures(sig1, sig2);

    expect(['exact_visual', 'near']).toContain(cmp.classification);
    expect(cmp.similarity).toBeGreaterThanOrEqual(84);
  });

  // CLASS-04: 90° rotation -> near with orientation metadata
  it('CLASS-04: 90° rotation is classified as near with 90° orientation signal', () => {
    const buf = createPattern('asymmetric');
    const bufRot = rotateBuffer90(buf);
    const sig1 = createVisualSignature({ pixels: buf, width: 100, height: 100 });
    const sig2 = createVisualSignature({ pixels: bufRot, width: 100, height: 100 });
    const cmp = compareVisualSignatures(sig1, sig2);

    expect(cmp.classification).toBe('near');
    expect(cmp.bestOrientation).toBe(90);
    expect(cmp.signals.bestOrientation).toBe(90);
    expect(cmp.matchReason).toContain('90°');
  });

  // CLASS-05: 180° rotation -> correct classification
  it('CLASS-05: 180° rotation is classified as near with 180° orientation signal', () => {
    const buf = createPattern('asymmetric');
    const bufRot = rotateBuffer180(buf);
    const sig1 = createVisualSignature({ pixels: buf, width: 100, height: 100 });
    const sig2 = createVisualSignature({ pixels: bufRot, width: 100, height: 100 });
    const cmp = compareVisualSignatures(sig1, sig2);

    expect(cmp.classification).toBe('near');
    expect(cmp.bestOrientation).toBe(180);
    expect(cmp.matchReason).toContain('180°');
  });

  // CLASS-06: 270° rotation -> correct classification
  it('CLASS-06: 270° rotation is classified as near with 270° orientation signal', () => {
    const buf = createPattern('asymmetric');
    const bufRot = rotateBuffer270(buf);
    const sig1 = createVisualSignature({ pixels: buf, width: 100, height: 100 });
    const sig2 = createVisualSignature({ pixels: bufRot, width: 100, height: 100 });
    const cmp = compareVisualSignatures(sig1, sig2);

    expect(cmp.classification).toBe('near');
    expect(cmp.bestOrientation).toBe(270);
    expect(cmp.matchReason).toContain('270°');
  });

  // CLASS-07: Moderate visual variation -> near
  it('CLASS-07: Moderate visual variation with similarity >= 88% is classified as near', () => {
    const res = classifyVisualMatch({
      combinedSimilarity: 91,
      minPhashDist: 4,
      dhashDist: 5,
      bestOrientation: 0,
      aspectRatioMatch: true,
    });
    expect(res.classification).toBe('near');
    expect(res.confidence).toBe('medium');
  });

  // CLASS-08: Weak perceptual relationship -> possible
  it('CLASS-08: Weak perceptual relationship (similarity < 88%) is classified as possible', () => {
    const res = classifyVisualMatch({
      combinedSimilarity: 72,
      minPhashDist: 14,
      dhashDist: 15,
      bestOrientation: 0,
      aspectRatioMatch: true,
    });
    expect(res.classification).toBe('possible');
  });

  // CLASS-09: Clearly different image -> excluded
  it('CLASS-09: Clearly different images are excluded below the calibrated threshold', () => {
    const sig1 = createVisualSignature({ pixels: createPattern('circle'), width: 100, height: 100 });
    const sig2 = createVisualSignature({ pixels: createPattern('checkerboard'), width: 100, height: 100 });
    const cmp = compareVisualSignatures(sig1, sig2);

    expect(cmp.similarity).toBeLessThan(75);
    const groups = groupVisualDuplicates([sig1, sig2], 85);
    expect(groups.length).toBe(0);
  });

  // CLASS-10: Classification deterministic
  it('CLASS-10: classifyVisualMatch produces 100% deterministic output for identical metrics', () => {
    const metrics = { combinedSimilarity: 94, minPhashDist: 3, dhashDist: 4, bestOrientation: 0, aspectRatioMatch: true };
    const r1 = classifyVisualMatch(metrics);
    const r2 = classifyVisualMatch(metrics);
    expect(r1).toEqual(r2);
  });

  // CLASS-11: Explanation generated from actual signals
  it('CLASS-11: buildMatchExplanation generates explanation strictly from real signals', () => {
    const exp = buildMatchExplanation('near', { bestOrientation: 90, combinedSimilarity: 94 });
    expect(exp).toContain('90°');
    expect(exp).toContain('94%');
  });

  // CLASS-12: Orientation explanation accurate
  it('CLASS-12: Orientation is accurately included in explanation for rotated matches', () => {
    const exp90 = buildMatchExplanation('near', { bestOrientation: 90, combinedSimilarity: 89 });
    const exp0 = buildMatchExplanation('near', { bestOrientation: 0, combinedSimilarity: 92 });
    expect(exp90).toContain('90° rotation');
    expect(exp0).not.toContain('rotation');
  });

  // CLASS-13: Aspect-ratio signal accurately represented
  it('CLASS-13: Aspect-ratio signal is accurately captured in comparison result', () => {
    const sig1 = createVisualSignature({ pixels: createPattern('circle'), width: 1600, height: 900 });
    const sig2 = createVisualSignature({ pixels: createPattern('circle'), width: 1600, height: 900 });
    const cmp = compareVisualSignatures(sig1, sig2);

    expect(cmp.aspectRatioMatch).toBe(true);
    expect(cmp.signals.aspectRatioMatch).toBe(true);
    expect(cmp.signals.aspectRatioScore).toBe(100);
  });

  // CLASS-14: Similarity value equals engine result
  it('CLASS-14: Similarity in returned signals exactly equals combinedSimilarity', () => {
    const sig1 = createVisualSignature({ pixels: createPattern('circle'), width: 100, height: 100 });
    const sig2 = createVisualSignature({ pixels: createPattern('circle'), width: 100, height: 100 });
    const cmp = compareVisualSignatures(sig1, sig2);

    expect(cmp.similarity).toBe(cmp.combinedSimilarity);
    expect(cmp.signals.combinedSimilarity).toBe(cmp.similarity);
  });

  // CLASS-15: Sensitivity displayed correctly
  it('CLASS-15: Active sensitivity and calibrated threshold are attached to group signals', () => {
    const sig1 = createVisualSignature({ pixels: createPattern('circle'), width: 100, height: 100 });
    const sig2 = createVisualSignature({ pixels: createPattern('circle'), width: 100, height: 100 });
    const groups = groupVisualDuplicates([sig1, sig2], 90);

    expect(groups.length).toBe(1);
    expect(groups[0].signals.sensitivity).toBe(90);
    expect(groups[0].signals.threshold).toBe(sensitivityToThreshold(90));
  });

  // CLASS-16: Exact remains SHA-256 authoritative
  it('CLASS-16: Exact duplicates remain 100% SHA-256 authoritative regardless of visual features', async () => {
    const f1 = path.join(tmpDir, 'bin1.dat');
    const f2 = path.join(tmpDir, 'bin2.dat');
    fs.writeFileSync(f1, 'ARBITRARY_BINARY_STREAM_123');
    fs.writeFileSync(f2, 'ARBITRARY_BINARY_STREAM_123');

    const res = await analyzeDuplicates(tmpDir);
    expect(res.ok).toBe(true);
    expect(res.groups[0].type).toBe('exact');
    expect(res.groups[0].classification).toBe('exact');
  });

  // CLASS-17: exact_visual remains cleanup blocked
  it('CLASS-17: exact_visual groups remain strictly BLOCKED in cleanup engine', async () => {
    const p1 = path.join(tmpDir, 'img1.png');
    const p2 = path.join(tmpDir, 'img2.png');
    fs.writeFileSync(p1, 'PNG_DATA_1');
    fs.writeFileSync(p2, 'PNG_DATA_2');

    const req = {
      roots: [tmpDir],
      groups: [
        {
          groupId: 'vis-exact-1',
          type: 'similar',
          classification: 'exact_visual',
          similarity: 100,
          keeper: { path: p1, name: 'img1.png', size: 10 },
          candidates: [{ path: p2, name: 'img2.png', size: 10 }],
        },
      ],
    };

    const res = await executeCleanup(req);
    expect(res.status).toBe('blocked');
    expect(res.results[0].status).toBe('BLOCKED');
  });

  // CLASS-18: near remains cleanup blocked
  it('CLASS-18: near duplicate groups remain strictly BLOCKED in cleanup engine', async () => {
    const p1 = path.join(tmpDir, 'img1.jpg');
    const p2 = path.join(tmpDir, 'img2.jpg');
    fs.writeFileSync(p1, 'JPG_DATA_1');
    fs.writeFileSync(p2, 'JPG_DATA_2');

    const req = {
      roots: [tmpDir],
      groups: [
        {
          groupId: 'near-1',
          type: 'similar',
          classification: 'near',
          similarity: 92,
          keeper: { path: p1, name: 'img1.jpg', size: 10 },
          candidates: [{ path: p2, name: 'img2.jpg', size: 10 }],
        },
      ],
    };

    const res = await executeCleanup(req);
    expect(res.status).toBe('blocked');
    expect(res.results[0].status).toBe('BLOCKED');
  });

  // CLASS-19: possible remains cleanup blocked
  it('CLASS-19: possible duplicate groups remain strictly BLOCKED in cleanup engine', async () => {
    const p1 = path.join(tmpDir, 'img1.jpg');
    const p2 = path.join(tmpDir, 'img2.jpg');
    fs.writeFileSync(p1, 'JPG_DATA_1');
    fs.writeFileSync(p2, 'JPG_DATA_2');

    const req = {
      roots: [tmpDir],
      groups: [
        {
          groupId: 'poss-1',
          type: 'similar',
          classification: 'possible',
          similarity: 70,
          keeper: { path: p1, name: 'img1.jpg', size: 10 },
          candidates: [{ path: p2, name: 'img2.jpg', size: 10 }],
        },
      ],
    };

    const res = await executeCleanup(req);
    expect(res.status).toBe('blocked');
    expect(res.results[0].status).toBe('BLOCKED');
  });

  // CLASS-20: Source dataset remains untouched
  it('CLASS-20: Source dataset files remain 100% bit-for-bit unchanged during analysis', async () => {
    const p = path.join(tmpDir, 'sample_image.png');
    const content = Buffer.from('RAW_PIXEL_DATA_REPRESENTATION');
    fs.writeFileSync(p, content);
    const statBefore = fs.statSync(p);

    await analyzeAll(tmpDir, null, null, { sensitivity: 85 });

    const statAfter = fs.statSync(p);
    expect(statAfter.size).toBe(statBefore.size);
    expect(statAfter.mtimeMs).toBe(statBefore.mtimeMs);
    expect(fs.readFileSync(p).equals(content)).toBe(true);
  });
});
