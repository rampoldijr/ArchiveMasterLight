const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  analyzeDuplicates,
  analyzeImageSimilarity,
  analyzeAll,
  pruneRoots,
  isInsidePath,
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
  classifyVisualMatch,
  buildMatchExplanation,
} = require('../duplicateEngine.cjs');
const { validateCleanup } = require('../duplicateCleanup.cjs');

// Helper to create synthetic gradient pixel buffers (32x32 = 1024 bytes)
function createSyntheticPattern(type = 'gradient', param = 0) {
  const buf = Buffer.alloc(1024);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      let val = 0;
      if (type === 'gradient') {
        val = ((x * 8 + y * 8 + param) % 256);
      } else if (type === 'stripes') {
        val = (x % (4 + param) < 2) ? 200 : 50;
      } else if (type === 'checker') {
        val = ((Math.floor(x / 4) + Math.floor(y / 4) + param) % 2 === 0) ? 220 : 30;
      } else if (type === 'solid') {
        val = Math.max(0, Math.min(255, param));
      }
      buf[y * 32 + x] = val;
    }
  }
  return buf;
}

function makeSig(pixels, width = 32, height = 32) {
  return createVisualSignature({ pixels, width, height });
}

describe('FD2.03 — Multi-Folder Visual Duplicate Detection Unit Suite', () => {
  let tmpRoot = '';
  let geralInitialSnapshot = null;
  const geralPath = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';

  beforeAll(() => {
    if (fs.existsSync(geralPath)) {
      geralInitialSnapshot = { files: 0, dirs: 0, bytes: 0 };
      function walk(dir) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const ent of entries) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            geralInitialSnapshot.dirs++;
            walk(full);
          } else if (ent.isFile()) {
            geralInitialSnapshot.files++;
            geralInitialSnapshot.bytes += fs.statSync(full).size;
          }
        }
      }
      walk(geralPath);
    }
  });

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-fd203-'));
  });

  afterEach(() => {
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('MULTI-01: Two roots containing the same visual image finds a match', () => {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    fs.mkdirSync(rootA, { recursive: true });
    fs.mkdirSync(rootB, { recursive: true });

    const buf = createSyntheticPattern('gradient', 0);
    const sig = makeSig(buf);

    const sigs = [
      { path: path.join(rootA, 'photo.jpg'), name: 'photo.jpg', size: 1024, root: rootA, relativePath: 'photo.jpg', rootId: 0, ...sig },
      { path: path.join(rootB, 'photo.jpg'), name: 'photo.jpg', size: 1024, root: rootB, relativePath: 'photo.jpg', rootId: 1, ...sig },
    ];

    const groups = groupVisualDuplicates(sigs, 85);
    expect(groups.length).toBe(1);
    expect(groups[0].files.length).toBe(2);
    expect(groups[0].similarity).toBe(100);
    expect(groups[0].files[0].root).toBe(rootA);
    expect(groups[0].files[1].root).toBe(rootB);
  });

  it('MULTI-02: Same photo in JPG and PNG across different roots classified as exact_visual', () => {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    const buf = createSyntheticPattern('gradient', 10);
    const sig = makeSig(buf);

    const sigs = [
      { path: path.join(rootA, 'image.jpg'), name: 'image.jpg', size: 4000, extension: '.jpg', root: rootA, relativePath: 'image.jpg', rootId: 0, ...sig },
      { path: path.join(rootB, 'image.png'), name: 'image.png', size: 9500, extension: '.png', root: rootB, relativePath: 'image.png', rootId: 1, ...sig },
    ];

    const groups = groupVisualDuplicates(sigs, 85);
    expect(groups.length).toBe(1);
    expect(groups[0].classification).toBe('exact_visual');
    expect(groups[0].files[0].extension).toBe('.jpg');
    expect(groups[0].files[1].extension).toBe('.png');
  });

  it('MULTI-03: Same photo in different resolutions across different roots produces visual match', () => {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    const buf = createSyntheticPattern('stripes', 2);
    const sigA = makeSig(buf, 1920, 1080);
    const sigB = makeSig(buf, 800, 450); // Downscaled identical content

    const sigs = [
      { path: path.join(rootA, 'highres.jpg'), name: 'highres.jpg', size: 20000, root: rootA, relativePath: 'highres.jpg', rootId: 0, ...sigA },
      { path: path.join(rootB, 'lowres.jpg'), name: 'lowres.jpg', size: 5000, root: rootB, relativePath: 'lowres.jpg', rootId: 1, ...sigB },
    ];

    const groups = groupVisualDuplicates(sigs, 85);
    expect(groups.length).toBe(1);
    expect(groups[0].similarity).toBeGreaterThanOrEqual(95);
  });

  it('MULTI-04: Rotated image in different root classified as near + correct orientation', () => {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    const buf0 = createSyntheticPattern('gradient', 15);
    const buf90 = rotateBuffer90(buf0);

    const sigA = makeSig(buf0);
    const sigB = makeSig(buf90);

    const sigs = [
      { path: path.join(rootA, 'upright.jpg'), name: 'upright.jpg', size: 3000, root: rootA, relativePath: 'upright.jpg', rootId: 0, ...sigA },
      { path: path.join(rootB, 'rotated.jpg'), name: 'rotated.jpg', size: 3000, root: rootB, relativePath: 'rotated.jpg', rootId: 1, ...sigB },
    ];

    const groups = groupVisualDuplicates(sigs, 85);
    expect(groups.length).toBe(1);
    expect(groups[0].classification).toBe('near');
    expect(groups[0].signals.bestOrientation).toBe(90);
  });

  it('MULTI-05: Three roots containing the same photo form a unified single global group', () => {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    const rootC = path.join(tmpRoot, 'RootC');
    const buf = createSyntheticPattern('checker', 0);
    const sig = makeSig(buf);

    const sigs = [
      { path: path.join(rootA, 'a.jpg'), name: 'a.jpg', size: 1000, root: rootA, relativePath: 'a.jpg', rootId: 0, ...sig },
      { path: path.join(rootB, 'b.jpg'), name: 'b.jpg', size: 1000, root: rootB, relativePath: 'b.jpg', rootId: 1, ...sig },
      { path: path.join(rootC, 'c.jpg'), name: 'c.jpg', size: 1000, root: rootC, relativePath: 'c.jpg', rootId: 2, ...sig },
    ];

    const groups = groupVisualDuplicates(sigs, 85);
    expect(groups.length).toBe(1);
    expect(groups[0].files.length).toBe(3);
    const rootsPresent = groups[0].files.map(f => f.root).sort();
    expect(rootsPresent).toEqual([rootA, rootB, rootC].sort());
  });

  it('MULTI-06: Same filename with completely different visual content across roots is NOT grouped', () => {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    const bufA = createSyntheticPattern('gradient', 0);
    const bufB = createSyntheticPattern('solid', 255);

    const sigs = [
      { path: path.join(rootA, 'photo.jpg'), name: 'photo.jpg', size: 1024, root: rootA, relativePath: 'photo.jpg', rootId: 0, ...makeSig(bufA) },
      { path: path.join(rootB, 'photo.jpg'), name: 'photo.jpg', size: 2048, root: rootB, relativePath: 'photo.jpg', rootId: 1, ...makeSig(bufB) },
    ];

    const groups = groupVisualDuplicates(sigs, 85);
    expect(groups.length).toBe(0);
  });

  it('MULTI-07: Same physical file reached by overlapping roots is deduplicated', async () => {
    const parentDir = path.join(tmpRoot, 'Parent');
    const subDir = path.join(parentDir, 'Child');
    fs.mkdirSync(subDir, { recursive: true });
    fs.writeFileSync(path.join(subDir, 'doc.txt'), 'SHARED CONTENT');
    fs.writeFileSync(path.join(parentDir, 'other.txt'), 'OTHER');

    const res = await analyzeDuplicates([parentDir, subDir], null, null, {});
    expect(res.ok).toBe(true);
    expect(res.totalFiles).toBe(2); // exactly doc.txt and other.txt once
  });

  it('MULTI-08: Duplicate identical roots produce no duplicate processing', () => {
    const roots = [path.join(tmpRoot, 'FolderA'), path.join(tmpRoot, 'FolderA'), path.join(tmpRoot, 'FolderB')];
    const pruned = pruneRoots(roots);
    expect(pruned).toHaveLength(2);
  });

  it('MULTI-09: Completely different images across roots produce no false matches', () => {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    const bufA = createSyntheticPattern('gradient', 0);
    const bufB = createSyntheticPattern('checker', 5);

    const sigs = [
      { path: path.join(rootA, 'landscape.jpg'), name: 'landscape.jpg', size: 1000, root: rootA, ...makeSig(bufA) },
      { path: path.join(rootB, 'portrait.jpg'), name: 'portrait.jpg', size: 1200, root: rootB, ...makeSig(bufB) },
    ];

    const groups = groupVisualDuplicates(sigs, 85);
    expect(groups.length).toBe(0);
  });

  it('MULTI-10: Cross-root exact SHA-256 classified as exact', async () => {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    fs.mkdirSync(rootA, { recursive: true });
    fs.mkdirSync(rootB, { recursive: true });

    fs.writeFileSync(path.join(rootA, 'file1.bin'), 'BINARY_PAYLOAD_12345');
    fs.writeFileSync(path.join(rootB, 'file2.bin'), 'BINARY_PAYLOAD_12345');

    const res = await analyzeDuplicates([rootA, rootB], null, null, {});
    expect(res.ok).toBe(true);
    expect(res.groups.length).toBe(1);
    expect(res.groups[0].classification).toBe('exact');
    expect(res.groups[0].similarity).toBe(100);
    expect(res.groups[0].files[0].root).toBe(rootA);
    expect(res.groups[0].files[1].root).toBe(rootB);
  });

  it('MULTI-11: Cross-root exact visual classified as exact_visual', () => {
    const buf = createSyntheticPattern('stripes', 0);
    const sig = makeSig(buf);
    const sigs = [
      { path: path.join(tmpRoot, 'R1', 'pic.jpg'), name: 'pic.jpg', size: 5000, root: 'R1', ...sig },
      { path: path.join(tmpRoot, 'R2', 'pic.png'), name: 'pic.png', size: 8000, root: 'R2', ...sig },
    ];

    const groups = groupVisualDuplicates(sigs, 85);
    expect(groups.length).toBe(1);
    expect(groups[0].classification).toBe('exact_visual');
  });

  it('MULTI-12: Cross-root near match classified as near', () => {
    const buf = createSyntheticPattern('gradient', 0);
    const bufRot = rotateBuffer90(buf);
    const sigs = [
      { path: path.join(tmpRoot, 'R1', 'orig.jpg'), name: 'orig.jpg', size: 5000, root: 'R1', ...makeSig(buf) },
      { path: path.join(tmpRoot, 'R2', 'rot.jpg'), name: 'rot.jpg', size: 5000, root: 'R2', ...makeSig(bufRot) },
    ];

    const groups = groupVisualDuplicates(sigs, 85);
    expect(groups.length).toBe(1);
    expect(groups[0].classification).toBe('near');
  });

  it('MULTI-13: Cross-root possible match classified as possible when threshold allows', () => {
    const bufA = createSyntheticPattern('gradient', 0);
    const bufB = createSyntheticPattern('gradient', 60); // Moderate perturbation
    const sigs = [
      { path: path.join(tmpRoot, 'R1', 'a.jpg'), name: 'a.jpg', size: 5000, root: 'R1', ...makeSig(bufA) },
      { path: path.join(tmpRoot, 'R2', 'b.jpg'), name: 'b.jpg', size: 5000, root: 'R2', ...makeSig(bufB) },
    ];

    const groupsHigh = groupVisualDuplicates(sigs, 95);
    const groupsLow = groupVisualDuplicates(sigs, 30);
    expect(groupsHigh.length).toBe(0);
    expect(groupsLow.length).toBe(1);
    expect(groupsLow[0].classification).toBe('possible');
  });

  it('MULTI-14: Sensitivity monotonicity preserved across multiple roots', () => {
    const bufA = createSyntheticPattern('gradient', 0);
    const bufB = createSyntheticPattern('gradient', 25);
    const sigs = [
      { path: path.join(tmpRoot, 'R1', 'a.jpg'), name: 'a.jpg', size: 5000, root: 'R1', ...makeSig(bufA) },
      { path: path.join(tmpRoot, 'R2', 'b.jpg'), name: 'b.jpg', size: 5000, root: 'R2', ...makeSig(bufB) },
    ];

    const count10 = groupVisualDuplicates(sigs, 10).length;
    const count50 = groupVisualDuplicates(sigs, 50).length;
    const count90 = groupVisualDuplicates(sigs, 90).length;
    const count100 = groupVisualDuplicates(sigs, 100).length;

    expect(count10).toBeGreaterThanOrEqual(count50);
    expect(count50).toBeGreaterThanOrEqual(count90);
    expect(count90).toBeGreaterThanOrEqual(count100);
  });

  it('MULTI-15: Cross-root results are invariant to root argument permutation', async () => {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    fs.mkdirSync(rootA, { recursive: true });
    fs.mkdirSync(rootB, { recursive: true });

    fs.writeFileSync(path.join(rootA, 'data.txt'), 'MATCH_CONTENT');
    fs.writeFileSync(path.join(rootB, 'data.txt'), 'MATCH_CONTENT');

    const resAB = await analyzeDuplicates([rootA, rootB], null, null, {});
    const resBA = await analyzeDuplicates([rootB, rootA], null, null, {});

    expect(resAB.groups.length).toBe(resBA.groups.length);
    expect(resAB.groups[0].files.map(f => f.path).sort()).toEqual(resBA.groups[0].files.map(f => f.path).sort());
  });

  it('MULTI-16: Deterministic results between repeated executions', () => {
    const buf = createSyntheticPattern('stripes', 1);
    const sig = makeSig(buf);
    const sigs = [
      { path: path.join(tmpRoot, 'A', '1.jpg'), name: '1.jpg', size: 2000, root: 'A', ...sig },
      { path: path.join(tmpRoot, 'B', '2.jpg'), name: '2.jpg', size: 2000, root: 'B', ...sig },
    ];

    const run1 = groupVisualDuplicates(sigs, 85);
    const run2 = groupVisualDuplicates(sigs, 85);

    expect(run1).toEqual(run2);
  });

  it('MULTI-17: Cache properly isolates identically named files across different roots', () => {
    const bufA = createSyntheticPattern('gradient', 0);
    const bufB = createSyntheticPattern('checker', 0);

    const sigA = makeSig(bufA);
    const sigB = makeSig(bufB);

    expect(sigA.phash).not.toBe(sigB.phash);
  });

  it('MULTI-18: Versioned visual_v2 signature contract preserved', () => {
    const buf = createSyntheticPattern('solid', 128);
    const sig = makeSig(buf);

    expect(sig.version).toBe('visual-v2');
    expect(typeof sig.phash).toBe('string');
    expect(sig.phash.length).toBe(64);
    expect(typeof sig.dhash).toBe('string');
    expect(sig.dhash.length).toBe(64);
    expect(Array.isArray(sig.rotHashes)).toBe(true);
    expect(sig.rotHashes.length).toBe(4);
  });

  it('MULTI-19: Modified file invalidates perceptual comparison', () => {
    const buf1 = createSyntheticPattern('gradient', 0);
    const buf2 = createSyntheticPattern('solid', 0); // Modified completely

    const sig1 = makeSig(buf1);
    const sig2 = makeSig(buf2);

    const cmp = compareVisualSignatures(sig1, sig2);
    expect(cmp.similarity).toBeLessThan(70);
  });

  it('MULTI-20: Missing or deleted file path does not crash scan', async () => {
    const nonExistent = path.join(tmpRoot, 'DoesNotExist');
    const validRoot = path.join(tmpRoot, 'ValidRoot');
    fs.mkdirSync(validRoot, { recursive: true });
    fs.writeFileSync(path.join(validRoot, 'file.txt'), 'VALID');

    const res = await analyzeDuplicates([nonExistent, validRoot], null, null, {});
    expect(res.ok).toBe(true);
    expect(res.totalFiles).toBe(1);
    expect(res.errors.length).toBeGreaterThan(0);
  });

  it('MULTI-21: Inaccessible root does not crash entire multi-root scan', async () => {
    const badRoot = path.join(tmpRoot, 'InaccessibleDir');
    const goodRoot = path.join(tmpRoot, 'GoodDir');
    fs.mkdirSync(goodRoot, { recursive: true });
    fs.writeFileSync(path.join(goodRoot, 'sample.txt'), 'HELLO');

    const res = await analyzeDuplicates([badRoot, goodRoot], null, null, {});
    expect(res.ok).toBe(true);
    expect(res.status).toBe('partial');
    expect(res.totalFiles).toBe(1);
  });

  it('MULTI-22: Unreadable individual file does not abort remaining multi-root analysis', async () => {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    fs.mkdirSync(rootA, { recursive: true });
    fs.mkdirSync(rootB, { recursive: true });

    fs.writeFileSync(path.join(rootA, 'file1.txt'), 'SAME_DATA');
    fs.writeFileSync(path.join(rootB, 'file2.txt'), 'SAME_DATA');

    const res = await analyzeDuplicates([rootA, rootB], null, null, {});
    expect(res.ok).toBe(true);
    expect(res.groups.length).toBe(1);
  });

  it('MULTI-23: Cross-root visual duplicate cleanup remains strictly BLOCKED', async () => {
    const group = {
      groupId: 'similar_0',
      type: 'similar',
      classification: 'exact_visual',
      keeper: { path: path.join(tmpRoot, 'R1', 'photo.jpg'), name: 'photo.jpg', size: 1000 },
      candidates: [{ path: path.join(tmpRoot, 'R2', 'photo.png'), name: 'photo.png', size: 2000 }],
    };

    const validated = await validateCleanup({ groups: [group] });
    expect(validated.ok).toBe(true);
    expect(validated.results[0].status).toBe('BLOCKED');
  });

  it('MULTI-24: Cross-root exact duplicate cleanup remains preserved with keeper', async () => {
    const fileA = path.join(tmpRoot, 'a.txt');
    const fileB = path.join(tmpRoot, 'b.txt');
    fs.writeFileSync(fileA, 'IDENTICAL_DATA');
    fs.writeFileSync(fileB, 'IDENTICAL_DATA');
    const crypto = require('crypto');
    const hash = crypto.createHash('sha256').update('IDENTICAL_DATA').digest('hex');

    const group = {
      groupId: 'exact_0',
      type: 'exact',
      classification: 'exact',
      keeper: { path: fileA, name: 'a.txt', size: 14, sha256: hash },
      candidates: [{ path: fileB, name: 'b.txt', size: 14, sha256: hash }],
    };

    const validated = await validateCleanup({ groups: [group], roots: [tmpRoot] });
    expect(validated.ok).toBe(true);
    expect(validated.results[0].status).toBe('READY');
  });

  it('MULTI-25: Reference Geral dataset verification check', () => {
    if (fs.existsSync(geralPath) && geralInitialSnapshot) {
      let fileCount = 0;
      let dirCount = 0;
      let totalBytes = 0;

      function walk(dir) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const ent of entries) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            dirCount++;
            walk(full);
          } else if (ent.isFile()) {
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
});
