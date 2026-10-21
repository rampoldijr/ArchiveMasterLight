// MB35 — Recovery Service (restore engine) unit tests.
// Synthetic %TEMP% fixtures: original-location dirs + a synthetic Recycle Bin
// ($R payloads + $I placeholders). No dependence on the real Windows Recycle Bin.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { createRecoveryService, STATE, AGGREGATE } = require('../recoveryService.cjs');

function shaOf(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function fixture(label) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `am-rs-${label}-`));
  const srcDir = path.join(root, 'src');
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(srcDir);
  fs.mkdirSync(binDir);
  return { root, srcDir, binDir };
}

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); return p; }

// Create a synthetic "moved" candidate: content exists only as an $R payload in the
// synthetic bin; the original path is absent (as expected after trash).
function makeMoved({ srcDir, binDir, name, content, result = 'MOVED', rPathOverride = null }) {
  const buf = Buffer.from(content, 'utf8');
  const original = path.join(srcDir, name);
  const rPath = rPathOverride || path.join(binDir, `$R${name}`);
  const iPath = path.join(binDir, `$I${name}`);
  fs.writeFileSync(rPath, buf);
  fs.writeFileSync(iPath, Buffer.from([2, 0, 0, 0, 0, 0, 0, 0])); // minimal $I placeholder
  const candidate = {
    path: original, name, size: buf.length, sha256: shaOf(buf), result,
    recycleBin: { status: 'resolved', iPath, rPath, deletedAt: new Date().toISOString(), volume: path.parse(rootDirOf(binDir)).root || 'C:', size: buf.length },
  };
  return { candidate, rPath, iPath, original, content };
}
function rootDirOf(p) { const r = path.parse(p).root; return r; }

function entryFor(groups, roots) {
  return { id: 'cln_test', schemaVersion: 1, timestamp: new Date().toISOString(), status: 'completed', classificationPolicy: 'exact', roots, groups };
}
function groupFor(keeper, candidates, classification = 'exact') {
  return { groupId: 'g1', classification, keeper, candidates };
}
function keeperFile(dir, name, content) {
  const buf = Buffer.from(content, 'utf8');
  const p = path.join(dir, name);
  fs.writeFileSync(p, buf);
  return { path: p, name, size: buf.length, sha256: shaOf(buf) };
}

// Default service: real fs ops on %TEMP% + real hashing; resolver/binRoots injected
// to the synthetic bin (or left real for persisted-identity tests).
function makeService({ binDir, resolver, requireRoots = true, hashFile, stat, link, copyFile, isCancelled } = {}) {
  return createRecoveryService({
    getBinRoots: () => Promise.resolve(binDir ? [binDir] : []),
    resolveItem: resolver || (async () => ({ status: 'not_available', reason: 'no resolver' })),
    hashFile: hashFile || (async (p) => shaOf(fs.readFileSync(p))),
    stat: stat || fs.promises.stat,
    link: link || fs.promises.link,
    copyFile: copyFile || fs.promises.copyFile,
    requireRoots,
    isCancelled: isCancelled || null,
  });
}

describe('recoveryService — happy path', () => {
  it('1. valid MOVED candidate -> RESTORED (hardlink) with pre+post SHA-256 verified, bin entries removed', async () => {
    const fx = fixture('ok');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'IMG-DATA' });
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.RESTORED);
    expect(r.sha256verified).toBe(true);
    expect(r.restoredPath).toBe(candidate.path);
    expect(fs.readFileSync(candidate.path, 'utf8')).toBe('IMG-DATA');
    expect(r.sourceCleaned).toBe(true);
    expect(fs.existsSync(candidate.recycleBin.rPath)).toBe(false);
    expect(fs.existsSync(candidate.recycleBin.iPath)).toBe(false);
  });

  it('9. destination absent -> normal restore (already covered) and keeper file untouched', async () => {
    const fx = fixture('absent');
    const keeper = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'b.jpg', content: 'B' });
    const entry = entryFor([groupFor(keeper, [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(fs.readFileSync(keeper.path, 'utf8')).toBe('KEEP'); // 25. keeper never touched
  });

  it('16+17. pre and post SHA-256 verification flags are true after a successful restore', async () => {
    const fx = fixture('sha');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'c.jpg', content: 'CONTENT-123' });
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const pre = await svc.getRecoveryStatus({ entry, candidatePath: candidate.path });
    expect(pre.state).toBe(STATE.AVAILABLE);
    expect(pre.sha256verified).toBe(true);
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.RESTORED);
    expect(r.sha256verified).toBe(true);
  });

  it('26. unrelated Recycle Bin item is never touched', async () => {
    const fx = fixture('unrelated');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const other = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'other.bin', content: 'OTHER' });
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(fs.existsSync(other.rPath)).toBe(true);  // other $R untouched
    expect(fs.existsSync(other.iPath)).toBe(true);  // other $I untouched
  });
});

describe('recoveryService — eligibility gates', () => {
  it('2. non-MOVED candidate -> BLOCKED', async () => {
    const fx = fixture('blocked');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A', result: 'BLOCKED' });
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.BLOCKED);
    expect(r.reason).toMatch(/MOVED/);
  });

  it('3+25. keeper candidate -> BLOCKED, keeper bytes never modified', async () => {
    const fx = fixture('keeper');
    const keeper = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = entryFor([groupFor(keeper, [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItem({ entry, candidatePath: keeper.path });
    expect(r.status).toBe(STATE.BLOCKED);
    expect(r.reason).toMatch(/keeper/i);
    expect(fs.readFileSync(keeper.path, 'utf8')).toBe('KEEP');
    expect(fs.existsSync(candidate.recycleBin.rPath)).toBe(true); // bin untouched
  });

  it('4. missing historical path -> BLOCKED', async () => {
    const fx = fixture('missing-cand');
    const keeper = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = entryFor([groupFor(keeper, [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItem({ entry, candidatePath: path.join(fx.srcDir, 'never-recorded.jpg') });
    expect(r.status).toBe(STATE.BLOCKED);
    expect(r.reason).toMatch(/not found in the historical record/);
  });

  it('13. destination outside analysed roots -> BLOCKED', async () => {
    const fx = fixture('outside');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [path.join(fx.root, 'other')]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.BLOCKED);
    expect(r.reason).toMatch(/outside the analysed roots/);
  });

  it('14. missing roots on a legacy entry -> conservative BLOCKED', async () => {
    const fx = fixture('legacy');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])]); // no roots
    const svc = makeService({ binDir: fx.binDir, requireRoots: true });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.BLOCKED);
    expect(r.reason).toMatch(/no analysed roots/);
    // documented opt-in: requireRoots:false proceeds without root assertion
    const svc2 = makeService({ binDir: fx.binDir, requireRoots: false });
    const r2 = await svc2.restoreItem({ entry, candidatePath: candidate.path });
    expect(r2.status).toBe(STATE.RESTORED);
  });

  it('non-absolute candidate path -> BLOCKED', async () => {
    const fx = fixture('rel');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItem({ entry, candidatePath: 'relative/path.jpg' });
    expect(r.status).toBe(STATE.BLOCKED);
  });
});

describe('recoveryService — Recycle Bin resolution', () => {
  it('5. missing Recycle Bin item -> NOT_AVAILABLE', async () => {
    const fx = fixture('missing-bin');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    fs.rmSync(candidate.recycleBin.rPath, { force: true });
    fs.rmSync(candidate.recycleBin.iPath, { force: true });
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir, resolver: async () => ({ status: 'not_available', reason: 'No Recycle Bin item matches the original path.' }) });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.NOT_AVAILABLE);
    expect(r.reason).toBeTruthy();
  });

  it('6. ambiguous Recycle Bin item -> BLOCKED (never guesses)', async () => {
    const fx = fixture('ambiguous');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    delete candidate.recycleBin; // force resolver path
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir, resolver: async () => ({ status: 'unresolved', reason: 'Ambiguous: 2 Recycle Bin items share the same original path.' }) });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.BLOCKED);
    expect(r.reason).toMatch(/Ambiguous/);
    expect(fs.existsSync(candidate.path)).toBe(false); // nothing written
  });

  it('persisted identity preferred over resolver when valid', async () => {
    const fx = fixture('prefer-persisted');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    let resolverCalled = false;
    const svc = makeService({ binDir: fx.binDir, resolver: async () => { resolverCalled = true; return { status: 'not_available', reason: 'x' }; } });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.RESTORED);
    expect(resolverCalled).toBe(false);
  });
});

describe('recoveryService — source verification', () => {
  it('7. source size mismatch -> VERIFY_FAILED', async () => {
    const fx = fixture('size');
    const { candidate, rPath } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'AAAA' });
    candidate.size = 999; // historical size disagrees with the $R payload
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.VERIFY_FAILED);
    expect(r.reason).toMatch(/size/i);
    expect(fs.existsSync(candidate.path)).toBe(false);
    expect(fs.existsSync(rPath)).toBe(true);
  });

  it('8. source SHA-256 mismatch -> VERIFY_FAILED, destination untouched', async () => {
    const fx = fixture('sha-mismatch');
    const { candidate, rPath } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'ORIGINAL' });
    fs.writeFileSync(rPath, 'TAMPERED'); // modify the $R payload after trash
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.VERIFY_FAILED);
    expect(r.reason).toMatch(/SHA-256 mismatch/i);
    expect(fs.existsSync(candidate.path)).toBe(false);
  });

  it('18. post-restore hash mismatch -> VERIFY_FAILED and the created target is removed', async () => {
    const fx = fixture('post');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'GOOD' });
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const realHash = (p) => shaOf(fs.readFileSync(p));
    const svc = makeService({
      binDir: fx.binDir,
      hashFile: async (p) => (path.normalize(p) === path.normalize(candidate.path) ? 'deadbeef' : realHash(p)),
    });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.VERIFY_FAILED);
    expect(r.reason).toMatch(/SHA-256 mismatch/i);
    expect(fs.existsSync(candidate.path)).toBe(false); // our created file cleaned up
  });
});

describe('recoveryService — destination conflicts', () => {
  it('10. destination already identical -> ALREADY_RESTORED (no-op, bin untouched)', async () => {
    const fx = fixture('already');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'SAME' });
    write(candidate.path, 'SAME'); // identical content already at the destination
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.ALREADY_RESTORED);
    expect(r.sha256verified).toBe(true);
    expect(fs.existsSync(candidate.recycleBin.rPath)).toBe(true); // bin entry kept
    expect(fs.readFileSync(candidate.path, 'utf8')).toBe('SAME');
  });

  it('11+24. destination conflict -> CONFLICT and existing file is never overwritten', async () => {
    const fx = fixture('conflict');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'HISTORICAL' });
    write(candidate.path, 'DIFFERENT-USER-FILE');
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.CONFLICT);
    expect(fs.readFileSync(candidate.path, 'utf8')).toBe('DIFFERENT-USER-FILE');
    expect(fs.existsSync(candidate.recycleBin.rPath)).toBe(true);
  });

  it('12. destination inspection failure -> BLOCKED', async () => {
    const fx = fixture('inspect');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const realStat = fs.promises.stat;
    const svc = makeService({
      binDir: fx.binDir,
      stat: async (p) => {
        if (path.normalize(p) === path.normalize(candidate.path)) { const e = new Error('EACCES'); e.code = 'EACCES'; throw e; }
        return realStat(p);
      },
    });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.BLOCKED);
    expect(r.reason).toMatch(/could not be inspected/);
  });

  it('15. unsafe junction/reparse parent -> BLOCKED', async () => {
    const fx = fixture('junction');
    const linkDir = path.join(fx.root, 'link');
    const realTarget = path.join(fx.root, 'real-target');
    fs.mkdirSync(realTarget);
    try {
      fs.symlinkSync(realTarget, linkDir, 'junction');
    } catch (err) {
      // junction creation unsupported here -> skip
      expect(true).toBe(true);
      return;
    }
    const { candidate } = makeMoved({ srcDir: linkDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = entryFor([groupFor(keeperFile(linkDir, 'k.jpg', 'KEEP'), [candidate])], [linkDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.BLOCKED);
    expect(r.reason).toMatch(/junction|reparse|symbolic/i);
    expect(fs.existsSync(candidate.path)).toBe(false);
  });
});

describe('recoveryService — multiple candidates & aggregate', () => {
  it('19+20. multiple candidates are independent; partial when some blocked', async () => {
    const fx = fixture('multi');
    const k = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const a = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const b = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'b.jpg', content: 'B', result: 'BLOCKED' });
    const entry = entryFor([groupFor(k, [a.candidate, b.candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItems({ entry, candidatePaths: [a.candidate.path, b.candidate.path] });
    expect(r.status).toBe(AGGREGATE.PARTIAL);
    expect(r.results.find((x) => x.candidatePath === a.candidate.path).status).toBe(STATE.RESTORED);
    expect(r.results.find((x) => x.candidatePath === b.candidate.path).status).toBe(STATE.BLOCKED);
    expect(fs.readFileSync(a.candidate.path, 'utf8')).toBe('A'); // a restored
  });

  it('21. all blocked -> BLOCKED', async () => {
    const fx = fixture('allblocked');
    const k = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const a = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A', result: 'BLOCKED' });
    const b = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'b.jpg', content: 'B', result: 'FAILED' });
    const entry = entryFor([groupFor(k, [a.candidate, b.candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItems({ entry, candidatePaths: [a.candidate.path, b.candidate.path] });
    expect(r.status).toBe(AGGREGATE.BLOCKED);
    expect(r.restoredCount).toBe(0);
  });

  it('22. cancellation between candidates -> partial (completed work honoured)', async () => {
    const fx = fixture('cancel');
    const k = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const a = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const b = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'b.jpg', content: 'B' });
    const entry = entryFor([groupFor(k, [a.candidate, b.candidate])], [fx.srcDir]);
    let calls = 0;
    const svc = makeService({ binDir: fx.binDir, isCancelled: () => { calls += 1; return calls > 3; } });
    const r = await svc.restoreItems({ entry, candidatePaths: [a.candidate.path, b.candidate.path] });
    expect(r.results.some((x) => x.status === STATE.RESTORED)).toBe(true);
    expect(r.results.some((x) => x.status === 'cancelled')).toBe(true);
    expect(r.status).toBe(AGGREGATE.PARTIAL);
  });

  it('23. failed restore -> FAILED with honest reason', async () => {
    const fx = fixture('failed');
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = entryFor([groupFor(keeperFile(fx.srcDir, 'k.jpg', 'KEEP'), [candidate])], [fx.srcDir]);
    const svc = makeService({
      binDir: fx.binDir,
      link: async () => { const e = new Error('EXDEV'); e.code = 'EXDEV'; throw e; },
      copyFile: async () => { throw new Error('disk full'); },
    });
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.FAILED);
    expect(r.reason).toMatch(/Restore failed/);
    expect(fs.existsSync(candidate.path)).toBe(false);
  });

  it('no candidates -> BLOCKED aggregate with reason', async () => {
    const fx = fixture('nocand');
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItems({ entry: entryFor([], [fx.srcDir]), candidatePaths: [] });
    expect(r.status).toBe(AGGREGATE.BLOCKED);
    expect(r.reason).toBeTruthy();
  });

  it('27. recovery results carry honest reasons on every non-success', async () => {
    const fx = fixture('reasons');
    const k = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const blocked = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A', result: 'BLOCKED' });
    const entry = entryFor([groupFor(k, [blocked.candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir });
    const r = await svc.restoreItems({ entry, candidatePaths: [blocked.candidate.path] });
    expect(r.results[0].reason).toBeTruthy();
  });

  it('28. Recycle Bin not_available on FAT32/removable -> restores safely from verified identical keeper, keeper preserved', async () => {
    const fx = fixture('keeper-fallback');
    const content = 'EXACT-DUPLICATE-BYTES-12345';
    const k = keeperFile(fx.srcDir, 'keeper.jpg', content);
    const { candidate } = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'dup.jpg', content });
    // Candidate has same sha256 as keeper
    expect(candidate.sha256).toBe(k.sha256);
    // Simulate FAT32: remove bin items so Recycle Bin resolution returns not_available
    fs.rmSync(candidate.recycleBin.rPath, { force: true });
    fs.rmSync(candidate.recycleBin.iPath, { force: true });
    candidate.recycleBin = { status: 'not_available', reason: 'No Recycle Bin item matches the original path.' };

    const entry = entryFor([groupFor(k, [candidate])], [fx.srcDir]);
    const svc = makeService({ binDir: fx.binDir, resolver: async () => ({ status: 'not_available', reason: 'No Recycle Bin item' }) });

    // Pre-flight status is AVAILABLE from keeper
    const status = await svc.getRecoveryStatus({ entry, candidatePath: candidate.path });
    expect(status.state).toBe(STATE.AVAILABLE);
    expect(status.source.isKeeperSource).toBe(true);
    expect(status.reason).toMatch(/verified duplicate keeper/i);

    // Restore item
    const r = await svc.restoreItem({ entry, candidatePath: candidate.path });
    expect(r.status).toBe(STATE.RESTORED);
    expect(r.sha256verified).toBe(true);
    expect(fs.existsSync(candidate.path)).toBe(true);
    expect(fs.readFileSync(candidate.path, 'utf8')).toBe(content);

    // CRITICAL: keeper file must remain intact and never deleted
    expect(fs.existsSync(k.path)).toBe(true);
    expect(fs.readFileSync(k.path, 'utf8')).toBe(content);
  });
});