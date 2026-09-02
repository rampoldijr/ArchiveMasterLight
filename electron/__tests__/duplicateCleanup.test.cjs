// MB31 — Duplicate Cleanup safe execution engine (unit).
// Uses an injected delete stub so orchestration + validation are tested without
// touching the real Recycle Bin (which is validated in the real-Electron E2E).
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { executeCleanup, validateCandidate, insideAllowedRoot } = require('../duplicateCleanup.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'am-cleanup-'));
function write(rel, content) { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); return p; }
function shaOf(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function clean() { for (const e of fs.readdirSync(root)) fs.rmSync(path.join(root, e), { recursive: true, force: true }); }

function group(keeper, candidates, classification = 'exact') {
  return { groupId: 'g1', classification, keeper, candidates };
}

describe('duplicateCleanup — validation', () => {
  it('insideAllowedRoot rejects paths outside the analysed roots', () => {
    const roots = [path.normalize(root).toLowerCase()];
    expect(insideAllowedRoot(path.join(root, 'a.txt'), roots)).toBe(true);
    expect(insideAllowedRoot(path.join(os.tmpdir(), 'outside.txt'), roots)).toBe(false);
  });

  it('blocks a candidate that equals the keeper', async () => {
    clean();
    const a = write('a.txt', 'AAA');
    const v = await validateCandidate({ path: a, size: 3, mtime: fs.statSync(a).mtime.getTime(), sha256: shaOf(a) }, group({ path: a }, []), { allowedRoots: [path.normalize(root).toLowerCase()] });
    expect(v.status).toBe('BLOCKED');
  });

  it('blocks a missing candidate (deleted since analysis)', async () => {
    clean();
    const a = write('a.txt', 'AAA');
    const gone = path.join(root, 'gone.txt');
    const v = await validateCandidate({ path: gone, size: 3, mtime: 1, sha256: 'x' }, group({ path: a }, []), { allowedRoots: [path.normalize(root).toLowerCase()] });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/no longer exists/i);
  });

  it('blocks a candidate whose size changed since analysis', async () => {
    clean();
    const a = write('a.txt', 'AAA');
    const b = write('b.txt', 'AAA');
    const v = await validateCandidate({ path: b, size: 999, mtime: fs.statSync(b).mtime.getTime(), sha256: shaOf(b) }, group({ path: a }, []), { allowedRoots: [path.normalize(root).toLowerCase()] });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/size changed/i);
  });

  it('blocks a candidate whose mtime changed since analysis', async () => {
    clean();
    const a = write('a.txt', 'AAA');
    const b = write('b.txt', 'AAA');
    const v = await validateCandidate({ path: b, size: 3, mtime: fs.statSync(b).mtime.getTime() - 60000, sha256: shaOf(b) }, group({ path: a }, []), { allowedRoots: [path.normalize(root).toLowerCase()] });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/modified since analysis/i);
  });

  it('blocks a candidate with SHA-256 mismatch (stale/change) for exact groups', async () => {
    clean();
    const a = write('a.txt', 'AAA');
    const b = write('b.txt', 'BBB'); // different content, same size -> hash differs
    const v = await validateCandidate({ path: b, size: 3, mtime: fs.statSync(b).mtime.getTime(), sha256: shaOf(a) }, group({ path: a }, []), { allowedRoots: [path.normalize(root).toLowerCase()] });
    expect(v.status).toBe('BLOCKED');
    expect(v.reason).toMatch(/mismatch|SHA-256/i);
  });
});

describe('duplicateCleanup — execution orchestration', () => {
  it('moves exact candidates, never the keeper; status completed; audit MOVED', async () => {
    clean();
    const keeper = write('a.jpg', 'IMG');
    const b = write('b.jpg', 'IMG');
    const c = write('c.jpg', 'IMG');
    const g = group(
      { path: keeper, size: 3, mtime: fs.statSync(keeper).mtime.getTime(), sha256: shaOf(keeper) },
      [
        { path: b, size: 3, mtime: fs.statSync(b).mtime.getTime(), sha256: shaOf(b) },
        { path: c, size: 3, mtime: fs.statSync(c).mtime.getTime(), sha256: shaOf(c) },
      ],
    );
    const deleted = [];
    const fakeDelete = async (paths) => { deleted.push(...paths); return { ok: true, deleted: paths, errors: [] }; };
    const res = await executeCleanup({ roots: [root], groups: [g] }, null, fakeDelete);
    expect(res.status).toBe('completed');
    expect(res.filesMoved).toBe(2);
    expect(res.groupsProcessed).toBe(1);
    expect(res.results.map((r) => r.status)).toEqual(['MOVED', 'MOVED']);
    expect(deleted).not.toContain(keeper); // keeper protected
    expect(deleted.sort()).toEqual([b, c].sort());
    expect(res.audit.length).toBe(2);
    expect(res.audit.every((a) => a.result === 'MOVED' && a.operation === 'MOVE_TO_RECYCLE_BIN' && a.classification === 'exact' && a.keeper === keeper)).toBe(true);
  });

  it('blocks a keeper-less group and never calls delete', async () => {
    clean();
    const b = write('b.jpg', 'IMG');
    let called = false;
    const fakeDelete = async () => { called = true; return { deleted: [], errors: [] }; };
    const res = await executeCleanup({ roots: [root], groups: [group(null, [{ path: b, size: 3, sha256: 'x' }])] }, null, fakeDelete);
    expect(res.status).toBe('blocked');
    expect(res.filesMoved).toBe(0);
    expect(called).toBe(false);
    expect(res.results[0].status).toBe('BLOCKED');
  });

  it('blocks Near/Possible groups (never executed) under default policy', async () => {
    clean();
    const b = write('b.jpg', 'IMG');
    let called = false;
    const fakeDelete = async () => { called = true; return { deleted: [], errors: [] }; };
    for (const cls of ['near', 'possible']) {
      const res = await executeCleanup({ roots: [root], groups: [group({ path: b }, [{ path: b, size: 3 }], cls)] }, null, fakeDelete);
      expect(res.status).toBe('blocked');
      expect(called).toBe(false);
      expect(res.results[0].status).toBe('BLOCKED');
    }
  });

  it('partial failure: one MOVED, one FAILED -> status partial, per-file results', async () => {
    clean();
    const keeper = write('a.jpg', 'IMG');
    const b = write('b.jpg', 'IMG');
    const c = write('c.jpg', 'IMG');
    const g = group(
      { path: keeper, size: 3, mtime: fs.statSync(keeper).mtime.getTime(), sha256: shaOf(keeper) },
      [
        { path: b, size: 3, mtime: fs.statSync(b).mtime.getTime(), sha256: shaOf(b) },
        { path: c, size: 3, mtime: fs.statSync(c).mtime.getTime(), sha256: shaOf(c) },
      ],
    );
    const fakeDelete = async (paths) => paths.some((p) => p === c)
      ? { ok: false, deleted: [], errors: [{ path: c, error: 'locked' }] }
      : { ok: true, deleted: paths, errors: [] };
    const res = await executeCleanup({ roots: [root], groups: [g] }, null, fakeDelete);
    expect(res.status).toBe('partial');
    expect(res.filesMoved).toBe(1);
    expect(res.filesFailed).toBe(1);
    expect(res.results.map((r) => r.status).sort()).toEqual(['FAILED', 'MOVED']);
    expect(res.audit.find((a) => a.candidate === c).result).toBe('FAILED');
  });

  it('no delete call when every candidate is blocked by validation', async () => {
    clean();
    const keeper = write('a.jpg', 'IMG');
    const b = write('b.jpg', 'IMG');
    let called = false;
    const fakeDelete = async () => { called = true; return { deleted: [], errors: [] }; };
    const res = await executeCleanup({
      roots: [root],
      groups: [group(
        { path: keeper, size: 3, mtime: fs.statSync(keeper).mtime.getTime(), sha256: shaOf(keeper) },
        [{ path: b, size: 999, mtime: fs.statSync(b).mtime.getTime(), sha256: shaOf(b) }], // size mismatch
      )],
    }, null, fakeDelete);
    expect(res.status).toBe('blocked');
    expect(called).toBe(false);
  });

  it('blocks candidates outside the analysed roots', async () => {
    clean();
    const keeper = write('a.txt', 'AAA');
    const outside = path.join(os.tmpdir(), `am-outside-${Date.now()}.txt`);
    fs.writeFileSync(outside, 'AAA');
    try {
      let called = false;
      const fakeDelete = async () => { called = true; return { deleted: [], errors: [] }; };
      const res = await executeCleanup({
        roots: [root],
        groups: [group({ path: keeper, size: 3 }, [{ path: outside, size: 3 }])],
      }, null, fakeDelete);
      expect(res.status).toBe('blocked');
      expect(called).toBe(false);
    } finally {
      if (fs.existsSync(outside)) fs.rmSync(outside);
    }
  });
});

describe('duplicateCleanup — MB34 Recycle Bin metadata capture (best-effort)', () => {
  it('19. MOVED remains successful when metadata capture throws', async () => {
    clean();
    const keeper = write('a.jpg', 'IMG');
    const b = write('b.jpg', 'IMG');
    const g = group(
      { path: keeper, size: 3, mtime: fs.statSync(keeper).mtime.getTime(), sha256: shaOf(keeper) },
      [{ path: b, size: 3, mtime: fs.statSync(b).mtime.getTime(), sha256: shaOf(b) }],
    );
    const fakeDelete = async (paths) => ({ ok: true, deleted: paths, errors: [] });
    const throwingCapture = async () => { throw new Error('boom'); };
    const res = await executeCleanup({ roots: [root], groups: [g] }, null, fakeDelete, throwingCapture);
    expect(res.status).toBe('completed');
    expect(res.filesMoved).toBe(1);
    expect(res.results[0].status).toBe('MOVED');
    expect(res.results[0].recycleBin.status).toBe('unresolved');
    expect(res.results[0].recycleBin.reason).toMatch(/boom/);
    expect(res.audit[0].result).toBe('MOVED');
    expect(res.audit[0].recycleBin.status).toBe('unresolved');
  });

  it('19b. MOVED carries resolved recycleBin metadata when capture resolves', async () => {
    clean();
    const keeper = write('a.jpg', 'IMG');
    const b = write('b.jpg', 'IMG');
    const g = group(
      { path: keeper, size: 3, mtime: fs.statSync(keeper).mtime.getTime(), sha256: shaOf(keeper) },
      [{ path: b, size: 3, mtime: fs.statSync(b).mtime.getTime(), sha256: shaOf(b) }],
    );
    const fakeDelete = async (paths) => ({ ok: true, deleted: paths, errors: [] });
    const resolvedCapture = async () => ({ status: 'resolved', iPath: 'C:\\$Recycle.Bin\\S-1\\$IABC.jpg', rPath: 'C:\\$Recycle.Bin\\S-1\\$RABC.jpg', deletedAt: '2026-08-30T00:00:00.000Z', volume: 'C:', size: 3 });
    const res = await executeCleanup({ roots: [root], groups: [g] }, null, fakeDelete, resolvedCapture);
    expect(res.results[0].status).toBe('MOVED');
    expect(res.results[0].recycleBin.status).toBe('resolved');
    expect(res.audit[0].recycleBin.status).toBe('resolved');
  });

  it('19c. default capture (not injected) does not touch the OS and stays MOVED', async () => {
    clean();
    const keeper = write('a.jpg', 'IMG');
    const b = write('b.jpg', 'IMG');
    const g = group(
      { path: keeper, size: 3, mtime: fs.statSync(keeper).mtime.getTime(), sha256: shaOf(keeper) },
      [{ path: b, size: 3, mtime: fs.statSync(b).mtime.getTime(), sha256: shaOf(b) }],
    );
    const fakeDelete = async (paths) => ({ ok: true, deleted: paths, errors: [] });
    const res = await executeCleanup({ roots: [root], groups: [g] }, null, fakeDelete);
    expect(res.status).toBe('completed');
    expect(res.results[0].status).toBe('MOVED');
    expect(['not_available', 'unresolved']).toContain(res.results[0].recycleBin.status);
  });
});