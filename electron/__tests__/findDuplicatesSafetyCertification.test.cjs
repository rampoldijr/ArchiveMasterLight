// FD2.08 — Find Duplicates Safety Hardening & Deletion Authority Certification Test Suite
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
  executeCleanup,
  validateCandidate,
  validateCleanup,
  insideAllowedRoot,
  activeCleanupPaths,
} = require('../duplicateCleanup.cjs');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-safety-cert-'));

function write(rel, content) {
  const p = path.join(tempRoot, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

function shaOf(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function clean() {
  activeCleanupPaths.clear();
  for (const e of fs.readdirSync(tempRoot)) {
    fs.rmSync(path.join(tempRoot, e), { recursive: true, force: true });
  }
}

function makeExactGroup(keeperPath, candidatePaths, extra = {}) {
  const kStat = fs.statSync(keeperPath);
  return {
    groupId: extra.groupId || 'group-exact-1',
    classification: 'exact',
    keeper: {
      path: keeperPath,
      name: path.basename(keeperPath),
      size: kStat.size,
      mtime: kStat.mtime.getTime(),
      sha256: shaOf(keeperPath),
    },
    candidates: candidatePaths.map((cp) => {
      const cStat = fs.statSync(cp);
      return {
        path: cp,
        name: path.basename(cp),
        size: cStat.size,
        mtime: cStat.mtime.getTime(),
        sha256: shaOf(cp),
      };
    }),
    ...extra,
  };
}

describe('FD2.08 — Find Duplicates Safety & Deletion Authority Certification Suite', () => {
  const allowedRoots = [path.normalize(tempRoot).toLowerCase()];

  // ─── SECTION 1: Exact Bitwise SHA-256 Authority & Visual Match Blocking ───

  it('SAFETY-01: Exact duplicate with validated SHA-256 and keeper is approved (READY)', async () => {
    clean();
    const keeper = write('photo_orig.jpg', 'IDENTICAL_IMAGE_BYTES_123');
    const cand = write('photo_copy.jpg', 'IDENTICAL_IMAGE_BYTES_123');
    const grp = makeExactGroup(keeper, [cand]);

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('READY');
  });

  it('SAFETY-02: exact_visual classification is strictly BLOCKED from deletion', async () => {
    clean();
    const keeper = write('photo_orig.jpg', 'IMG_HIGH_RES');
    const cand = write('photo_small.jpg', 'IMG_COMPRESSED');
    const grp = {
      groupId: 'g-v1',
      classification: 'exact_visual',
      similarity: 100,
      keeper: { path: keeper, size: 12, sha256: shaOf(keeper) },
      candidates: [{ path: cand, size: 14, sha256: shaOf(cand) }],
    };

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/exact_visual duplicates are not executable/i);

    const deleted = [];
    const fakeDelete = async (paths) => { deleted.push(...paths); return { ok: true, deleted: paths, errors: [] }; };
    const res = await executeCleanup({ roots: [tempRoot], groups: [grp] }, null, fakeDelete);
    expect(res.status).toBe('blocked');
    expect(res.filesMoved).toBe(0);
    expect(deleted.length).toBe(0);
  });

  it('SAFETY-03: near classification is strictly BLOCKED from deletion', async () => {
    clean();
    const keeper = write('photo_orig.jpg', 'IMG_1');
    const cand = write('photo_rotated.jpg', 'IMG_ROTATED');
    const grp = {
      groupId: 'g-v2',
      classification: 'near',
      similarity: 95,
      keeper: { path: keeper, size: 5, sha256: shaOf(keeper) },
      candidates: [{ path: cand, size: 11, sha256: shaOf(cand) }],
    };

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/near duplicates are not executable/i);
  });

  it('SAFETY-04: possible classification is strictly BLOCKED from deletion', async () => {
    clean();
    const keeper = write('photo_orig.jpg', 'IMG_1');
    const cand = write('photo_crop.jpg', 'IMG_CROP');
    const grp = {
      groupId: 'g-v3',
      classification: 'possible',
      similarity: 75,
      keeper: { path: keeper, size: 5, sha256: shaOf(keeper) },
      candidates: [{ path: cand, size: 8, sha256: shaOf(cand) }],
    };

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/possible duplicates are not executable/i);
  });

  it('SAFETY-05: Unknown / custom classification is strictly BLOCKED from deletion', async () => {
    clean();
    const keeper = write('doc.pdf', 'CONTENT');
    const cand = write('doc2.pdf', 'CONTENT');
    const grp = {
      groupId: 'g-unknown',
      classification: 'custom_heuristic',
      keeper: { path: keeper, size: 7, sha256: shaOf(keeper) },
      candidates: [{ path: cand, size: 7, sha256: shaOf(cand) }],
    };

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
  });

  it('SAFETY-06: Forged high similarity (100%) on non-exact match does not authorize deletion', async () => {
    clean();
    const keeper = write('a.jpg', 'KEEPER_IMAGE');
    const cand = write('b.jpg', 'DIFFERENT_IMAGE');
    const grp = {
      groupId: 'g-forged',
      classification: 'exact_visual',
      similarity: 100,
      qualityScore: 100,
      confidenceScore: 100,
      keeper: { path: keeper, size: 12, sha256: shaOf(keeper) },
      candidates: [{ path: cand, size: 15, sha256: shaOf(cand) }],
    };

    const res = await executeCleanup({ roots: [tempRoot], groups: [grp] });
    expect(res.status).toBe('blocked');
    expect(res.filesMoved).toBe(0);
  });

  // ─── SECTION 2: Keeper Integrity & Protection ───

  it('SAFETY-07: Candidate equaling keeper (exact path) is BLOCKED', async () => {
    clean();
    const keeper = write('file.txt', 'DATA');
    const grp = makeExactGroup(keeper, [keeper]);

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/equals the keeper/i);
  });

  it('SAFETY-08: Candidate equaling keeper (case-insensitive / path variant) is BLOCKED', async () => {
    clean();
    const keeper = write('FileCase.txt', 'DATA');
    const keeperVariant = path.join(path.dirname(keeper), 'filecase.txt');
    const grp = {
      groupId: 'g-case',
      classification: 'exact',
      keeper: { path: keeper, size: 4, sha256: shaOf(keeper) },
      candidates: [{ path: keeperVariant, size: 4, sha256: shaOf(keeper) }],
    };

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/equals the keeper/i);
  });

  it('SAFETY-09: Missing keeper file on disk BLOCKS candidate cleanup', async () => {
    clean();
    const cand = write('cand.txt', 'DATA');
    const missingKeeper = path.join(tempRoot, 'missing_keeper.txt');
    const grp = {
      groupId: 'g-missing-k',
      classification: 'exact',
      keeper: { path: missingKeeper, size: 4, sha256: 'abc' },
      candidates: [{ path: cand, size: 4, sha256: shaOf(cand) }],
    };

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/keeper file no longer exists/i);
  });

  it('SAFETY-10: Candidate file missing on disk is safely BLOCKED', async () => {
    clean();
    const keeper = write('keeper.txt', 'DATA');
    const missingCand = path.join(tempRoot, 'missing_cand.txt');
    const grp = {
      groupId: 'g-missing-c',
      classification: 'exact',
      keeper: { path: keeper, size: 4, sha256: shaOf(keeper) },
      candidates: [{ path: missingCand, size: 4, sha256: shaOf(keeper) }],
    };

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/no longer exists/i);
  });

  it('SAFETY-11: Keeper path outside allowed roots is BLOCKED', async () => {
    clean();
    const cand = write('cand.txt', 'DATA');
    const outsideKeeper = path.join(os.tmpdir(), `am-outside-k-${Date.now()}.txt`);
    fs.writeFileSync(outsideKeeper, 'DATA');
    try {
      const grp = {
        groupId: 'g-outside-k',
        classification: 'exact',
        keeper: { path: outsideKeeper, size: 4, sha256: shaOf(outsideKeeper) },
        candidates: [{ path: cand, size: 4, sha256: shaOf(cand) }],
      };
      const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
      expect(v.status).toBe('BLOCKED');
      expect(v.reason).toMatch(/outside analysed source folders/i);
    } finally {
      if (fs.existsSync(outsideKeeper)) fs.rmSync(outsideKeeper);
    }
  });

  it('SAFETY-12: Candidate path outside allowed roots is BLOCKED', async () => {
    clean();
    const keeper = write('keeper.txt', 'DATA');
    const outsideCand = path.join(os.tmpdir(), `am-outside-c-${Date.now()}.txt`);
    fs.writeFileSync(outsideCand, 'DATA');
    try {
      const grp = {
        groupId: 'g-outside-c',
        classification: 'exact',
        keeper: { path: keeper, size: 4, sha256: shaOf(keeper) },
        candidates: [{ path: outsideCand, size: 4, sha256: shaOf(outsideCand) }],
      };
      const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
      expect(v.status).toBe('BLOCKED');
      expect(v.reason).toMatch(/outside the analysed source folders/i);
    } finally {
      if (fs.existsSync(outsideCand)) fs.rmSync(outsideCand);
    }
  });

  // ─── SECTION 3: Input Shape & Path Validation ───

  it('SAFETY-13: Non-absolute candidate path is BLOCKED', async () => {
    clean();
    const keeper = write('keeper.txt', 'DATA');
    const grp = {
      groupId: 'g-rel',
      classification: 'exact',
      keeper: { path: keeper, size: 4, sha256: shaOf(keeper) },
      candidates: [{ path: 'relative/cand.txt', size: 4, sha256: shaOf(keeper) }],
    };

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/must be absolute/i);
  });

  it('SAFETY-14: Non-absolute keeper path is BLOCKED', async () => {
    clean();
    const cand = write('cand.txt', 'DATA');
    const grp = {
      groupId: 'g-rel-k',
      classification: 'exact',
      keeper: { path: 'relative/keeper.txt', size: 4, sha256: 'abc' },
      candidates: [{ path: cand, size: 4, sha256: shaOf(cand) }],
    };

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/must be absolute/i);
  });

  it('SAFETY-15: Candidate that is a directory is BLOCKED', async () => {
    clean();
    const keeper = write('keeper.txt', 'DATA');
    const candDir = path.join(tempRoot, 'subfolder');
    fs.mkdirSync(candDir, { recursive: true });

    const grp = {
      groupId: 'g-dir',
      classification: 'exact',
      keeper: { path: keeper, size: 4, sha256: shaOf(keeper) },
      candidates: [{ path: candDir, size: 4, sha256: shaOf(keeper) }],
    };

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/not a file/i);
  });

  it('SAFETY-16: Keeper that is a directory is BLOCKED', async () => {
    clean();
    const keeperDir = path.join(tempRoot, 'keeperDir');
    fs.mkdirSync(keeperDir, { recursive: true });
    const cand = write('cand.txt', 'DATA');

    const grp = {
      groupId: 'g-kdir',
      classification: 'exact',
      keeper: { path: keeperDir, size: 4, sha256: 'abc' },
      candidates: [{ path: cand, size: 4, sha256: shaOf(cand) }],
    };

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/keeper path is not a file/i);
  });

  // ─── SECTION 4: Stale Result & TOCTOU Detection ───

  it('SAFETY-17: Candidate size changed after scan is BLOCKED (stale)', async () => {
    clean();
    const keeper = write('keeper.txt', 'DATA_BYTES');
    const cand = write('cand.txt', 'DATA_BYTES');
    const grp = makeExactGroup(keeper, [cand]);

    // Mutate size recorded from scan
    grp.candidates[0].size = 99999;
    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/size changed/i);
  });

  it('SAFETY-18: Candidate mtime changed after scan is BLOCKED (stale)', async () => {
    clean();
    const keeper = write('keeper.txt', 'DATA_BYTES');
    const cand = write('cand.txt', 'DATA_BYTES');
    const grp = makeExactGroup(keeper, [cand]);

    // Mutate mtime recorded from scan
    grp.candidates[0].mtime = fs.statSync(cand).mtime.getTime() - 10000;
    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/modified since analysis/i);
  });

  it('SAFETY-19: Candidate content changed after scan (SHA-256 mismatch) is BLOCKED', async () => {
    clean();
    const keeper = write('keeper.txt', 'DATA_ORIG');
    const cand = write('cand.txt', 'DATA_CHANGED');
    const grp = makeExactGroup(keeper, [cand]);
    // Renderer claims candidate has keeper's hash
    grp.candidates[0].sha256 = shaOf(keeper);

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/SHA-256 mismatch/i);
  });

  it('SAFETY-20: Keeper content mutated after scan is detected and BLOCKED', async () => {
    clean();
    const keeper = write('keeper.txt', 'ORIG_KEEPER');
    const cand = write('cand.txt', 'ORIG_KEEPER');
    const grp = makeExactGroup(keeper, [cand]);

    // Mutate keeper file on disk to different content
    fs.writeFileSync(keeper, 'TAMPERED_KEEPER_CONTENT');

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/mismatch|does not match keeper content/i);
  });

  it('SAFETY-21: Exact group candidate missing SHA-256 is BLOCKED', async () => {
    clean();
    const keeper = write('keeper.txt', 'CONTENT');
    const cand = write('cand.txt', 'CONTENT');
    const grp = makeExactGroup(keeper, [cand]);
    delete grp.candidates[0].sha256;

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/missing SHA-256/i);
  });

  it('SAFETY-22: Group missing keeper is BLOCKED', async () => {
    clean();
    const cand = write('cand.txt', 'CONTENT');
    const grp = {
      groupId: 'g-no-keeper',
      classification: 'exact',
      candidates: [{ path: cand, size: 7, sha256: shaOf(cand) }],
    };

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/no keeper/i);
  });

  // ─── SECTION 5: Double-Delete, Concurrency & Cancellation Safety ───

  it('SAFETY-23: Duplicate candidate path in same batch is processed only once (no double-delete)', async () => {
    clean();
    const keeper = write('keeper.txt', 'CONTENT_ABC');
    const cand = write('cand.txt', 'CONTENT_ABC');
    const grp1 = makeExactGroup(keeper, [cand], { groupId: 'g1' });
    const grp2 = makeExactGroup(keeper, [cand], { groupId: 'g2' });

    const deleted = [];
    const fakeDelete = async (paths) => { deleted.push(...paths); return { ok: true, deleted: paths, errors: [] }; };
    const res = await executeCleanup({ roots: [tempRoot], groups: [grp1, grp2] }, null, fakeDelete);

    expect(res.filesMoved).toBe(1);
    expect(res.filesBlocked).toBe(1);
    expect(deleted.length).toBe(1);
    expect(res.results.find((r) => r.status === 'BLOCKED').reason).toMatch(/already processed/i);
  });

  it('SAFETY-24: Active in-flight lock prevents concurrent execution on same candidate', async () => {
    clean();
    const keeper = write('keeper.txt', 'CONTENT_XYZ');
    const cand = write('cand.txt', 'CONTENT_XYZ');
    const grp = makeExactGroup(keeper, [cand]);

    // Simulate active lock on cand
    activeCleanupPaths.add(path.normalize(cand).toLowerCase());

    const v = await validateCandidate(grp.candidates[0], grp, { allowedRoots });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/concurrent cleanup in progress/i);

    activeCleanupPaths.clear();
  });

  it('SAFETY-25: Cancellation mid-batch terminates safely without false success', async () => {
    clean();
    const keeper = write('keeper.txt', 'CONTENT');
    const cand1 = write('cand1.txt', 'CONTENT');
    const cand2 = write('cand2.txt', 'CONTENT');
    const grp = makeExactGroup(keeper, [cand1, cand2]);

    let cancel = false;
    const deleted = [];
    const fakeDelete = async (paths) => {
      deleted.push(...paths);
      cancel = true; // cancel after first file
      return { ok: true, deleted: paths, errors: [] };
    };

    const res = await executeCleanup({ roots: [tempRoot], groups: [grp] }, () => cancel, fakeDelete);
    expect(res.status).toBe('cancelled');
    expect(res.filesMoved).toBe(1);
    expect(deleted.length).toBe(1);
  });

  it('SAFETY-26: Deletion failure is recorded as FAILED without throwing or corrupting result', async () => {
    clean();
    const keeper = write('keeper.txt', 'CONTENT');
    const cand = write('cand.txt', 'CONTENT');
    const grp = makeExactGroup(keeper, [cand]);

    const fakeDelete = async () => ({ ok: false, deleted: [], errors: [{ path: cand, error: 'Access Denied (Locked File)' }] });
    const res = await executeCleanup({ roots: [tempRoot], groups: [grp] }, null, fakeDelete);

    expect(res.status).toBe('failed');
    expect(res.filesFailed).toBe(1);
    expect(res.filesMoved).toBe(0);
    expect(res.results[0].status).toBe('FAILED');
    expect(res.results[0].reason).toMatch(/access denied/i);
    expect(res.audit[0].result).toBe('FAILED');
  });

  // ─── SECTION 6: Audit Telemetry & Determinism ───

  it('SAFETY-27: Audit trail contains comprehensive structured operational records', async () => {
    clean();
    const keeper = write('keeper.txt', 'CONTENT');
    const cand = write('cand.txt', 'CONTENT');
    const grp = makeExactGroup(keeper, [cand]);

    const fakeDelete = async (paths) => ({ ok: true, deleted: paths, errors: [] });
    const res = await executeCleanup({ roots: [tempRoot], groups: [grp] }, null, fakeDelete);

    expect(res.audit.length).toBe(1);
    const item = res.audit[0];
    expect(item.operation).toBe('MOVE_TO_RECYCLE_BIN');
    expect(item.classification).toBe('exact');
    expect(item.keeper).toBe(keeper);
    expect(item.candidate).toBe(cand);
    expect(item.result).toBe('MOVED');
    expect(typeof item.timestamp).toBe('string');
    expect(item.sha256).toBe(shaOf(cand));
  });

  it('SAFETY-28: Multi-group mixed batch accurately segregates exact vs blocked vs visual', async () => {
    clean();
    const k1 = write('exact_k.txt', 'EXACT_CONTENT');
    const c1 = write('exact_c.txt', 'EXACT_CONTENT');
    const gExact = makeExactGroup(k1, [c1], { groupId: 'g-exact' });

    const k2 = write('vis_k.jpg', 'VISUAL_1');
    const c2 = write('vis_c.jpg', 'VISUAL_2');
    const gVisual = {
      groupId: 'g-visual',
      classification: 'near',
      keeper: { path: k2, size: 8, sha256: shaOf(k2) },
      candidates: [{ path: c2, size: 8, sha256: shaOf(c2) }],
    };

    const deleted = [];
    const fakeDelete = async (paths) => { deleted.push(...paths); return { ok: true, deleted: paths, errors: [] }; };
    const res = await executeCleanup({ roots: [tempRoot], groups: [gExact, gVisual] }, null, fakeDelete);

    expect(res.filesMoved).toBe(1);
    expect(res.filesBlocked).toBe(1);
    expect(deleted).toEqual([c1]);
    expect(res.results.find((r) => r.path === c1).status).toBe('MOVED');
    expect(res.results.find((r) => r.path === c2).status).toBe('BLOCKED');
  });

  it('SAFETY-29: validateCleanup pre-flight validation returns identical results without mutating disk', async () => {
    clean();
    const k = write('k.txt', 'IDENTICAL');
    const c = write('c.txt', 'IDENTICAL');
    const g = makeExactGroup(k, [c]);

    const preflight1 = await validateCleanup({ roots: [tempRoot], groups: [g] });
    const preflight2 = await validateCleanup({ roots: [tempRoot], groups: [g] });

    expect(preflight1).toEqual(preflight2);
    expect(preflight1.results[0].status).toBe('READY');
    expect(fs.existsSync(c)).toBe(true);
    expect(fs.existsSync(k)).toBe(true);
  });

  it('SAFETY-30: Deterministic safety decisions across repeated invocations', async () => {
    clean();
    const k = write('k.txt', 'STABLE_DATA');
    const c = write('c.txt', 'STABLE_DATA');
    const g = makeExactGroup(k, [c]);

    const run1 = await validateCandidate(g.candidates[0], g, { allowedRoots });
    const run2 = await validateCandidate(g.candidates[0], g, { allowedRoots });
    expect(run1).toEqual(run2);
  });
});
