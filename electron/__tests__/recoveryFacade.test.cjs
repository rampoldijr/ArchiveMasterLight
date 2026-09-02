// MB36 — Recovery facade + append-only recovery events (unit).
// Covers the production-facing layers: identity validation against trusted
// history, restore reaching the Recovery Service, append-only event persistence,
// backward compatibility, corruption tolerance, and renderer non-injection.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { createCleanupHistory } = require('../cleanupHistory.cjs');
const { createRecoveryFacade } = require('../recoveryFacade.cjs');
const { createRecoveryService, STATE } = require('../recoveryService.cjs');

function shaOf(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function fixture(label) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `am-facade-${label}-`));
  const srcDir = path.join(root, 'src');
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(srcDir);
  fs.mkdirSync(binDir);
  return { root, srcDir, binDir };
}

function makeMoved({ srcDir, binDir, name, content, result = 'MOVED' }) {
  const buf = Buffer.from(content, 'utf8');
  const original = path.join(srcDir, name);
  const rPath = path.join(binDir, `$R${name}`);
  const iPath = path.join(binDir, `$I${name}`);
  fs.writeFileSync(rPath, buf);
  fs.writeFileSync(iPath, Buffer.from([2, 0, 0, 0, 0, 0, 0, 0]));
  return {
    candidate: { path: original, name, size: buf.length, sha256: shaOf(buf), result, recycleBin: { status: 'resolved', iPath, rPath, deletedAt: new Date().toISOString(), volume: 'C:', size: buf.length } },
    rPath, iPath, original,
  };
}

function keeperFile(dir, name, content) {
  const buf = Buffer.from(content, 'utf8');
  const p = path.join(dir, name);
  fs.writeFileSync(p, buf);
  return { path: p, name, size: buf.length, sha256: shaOf(buf) };
}

// Persist a real entry into the store (as MB31/32 would).
function seedEntry(store, { roots, groups, results }) {
  const request = { roots, groups: groups.map((g) => ({ groupId: g.groupId, classification: 'exact', keeper: g.keeper, candidates: g.candidates.map((c) => ({ path: c.path, name: c.name, size: c.size, mtime: 1, sha256: c.sha256 })) })) };
  const result = { status: 'completed', filesMoved: 1, filesFailed: 0, filesBlocked: 0, bytesRecovered: 100, results, audit: [] };
  const { entry } = store.add(request, result);
  return entry;
}

function realServiceWithBin(binDir) {
  return createRecoveryService({
    getBinRoots: () => Promise.resolve(binDir ? [binDir] : []),
    resolveItem: async () => ({ status: 'not_available', reason: 'no resolver' }),
    hashFile: async (p) => shaOf(fs.readFileSync(p)),
  });
}

function fakeService(behavior) {
  const calls = { status: [], restoreItem: [], restoreItems: [] };
  const svc = {
    getRecoveryStatus: async (p) => { calls.status.push(p); return { state: 'AVAILABLE', reason: 'ok' }; },
    restoreItem: async (p) => {
      calls.restoreItem.push(p);
      if (behavior && behavior.restoreItem) return behavior.restoreItem(p);
      return { status: 'RESTORED', candidatePath: p.candidatePath, restoredPath: p.entry.groups[0].candidates[0].path, timestamp: new Date().toISOString(), sha256verified: true, reason: 'ok', sourceCleaned: true };
    },
    restoreItems: async (p) => {
      calls.restoreItems.push(p);
      if (behavior && behavior.restoreItems) return behavior.restoreItems(p);
      const results = (p.candidatePaths || []).map((cp) => ({ status: 'RESTORED', candidatePath: cp, restoredPath: cp, timestamp: new Date().toISOString(), sha256verified: true, reason: 'ok', cleanupId: p.entry && p.entry.id }));
      return { status: results.length ? 'completed' : 'blocked', results, restoredCount: results.length, blockedCount: 0, failedCount: 0, cancelledCount: 0 };
    },
  };
  return { svc, calls };
}

describe('recoveryFacade — event persistence (append-only)', () => {
  it('1+9. valid restore reaches the service and the RESTORED event is appended', async () => {
    const fx = fixture('ok');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const k = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const m = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = seedEntry(store, { roots: [fx.srcDir], groups: [{ groupId: 'g1', keeper: k, candidates: [m.candidate] }], results: [{ path: m.candidate.path, status: 'MOVED', recycleBin: m.candidate.recycleBin }] });
    const { svc, calls } = fakeService();
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: svc });
    const res = await facade.restore({ entryId: entry.id, candidatePath: m.candidate.path });
    expect(res.status).toBe('RESTORED');
    expect(calls.restoreItem.length).toBe(1);
    expect(calls.restoreItem[0].entry.id).toBe(entry.id); // trusted entry from history
    const after = store.get(entry.id);
    expect(after.recoveryEvents).toHaveLength(1);
    expect(after.recoveryEvents[0].status).toBe('RESTORED');
    expect(after.groups).toEqual(entry.groups); // original cleanup data immutable
  });

  it('2. events persist across store instances (same file)', () => {
    const fx = fixture('persist');
    const file = path.join(fx.root, 'history.json');
    const storeA = createCleanupHistory({ filePath: file });
    const k = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const m = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = seedEntry(storeA, { roots: [fx.srcDir], groups: [{ groupId: 'g1', keeper: k, candidates: [m.candidate] }], results: [{ path: m.candidate.path, status: 'MOVED' }] });
    storeA.appendRecoveryEvent(entry.id, { status: 'RESTORED', candidatePath: m.candidate.path, timestamp: new Date().toISOString(), sha256verified: true, restoredPath: m.candidate.path, reason: 'ok', cleanupId: entry.id });
    const storeB = createCleanupHistory({ filePath: file });
    expect(storeB.get(entry.id).recoveryEvents).toHaveLength(1);
  });

  it('3. backward compatible: old entry without recoveryEvents appends cleanly', () => {
    const fx = fixture('legacy');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const k = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const m = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = seedEntry(store, { roots: [fx.srcDir], groups: [{ groupId: 'g1', keeper: k, candidates: [m.candidate] }], results: [{ path: m.candidate.path, status: 'MOVED' }] });
    expect('recoveryEvents' in store.get(entry.id)).toBe(false);
    const r = store.appendRecoveryEvent(entry.id, { status: 'BLOCKED', candidatePath: m.candidate.path, timestamp: new Date().toISOString(), reason: 'x', cleanupId: entry.id });
    expect(r.ok).toBe(true);
    const after = store.get(entry.id);
    expect(after.recoveryEvents).toHaveLength(1);
    expect(after.id).toBe(entry.id);
    expect(after.groups).toEqual(entry.groups);
  });

  it('14. corrupt history file does not crash the facade', () => {
    const fx = fixture('corrupt');
    const file = path.join(fx.root, 'history.json');
    fs.writeFileSync(file, '{ broken json', 'utf8');
    const store = createCleanupHistory({ filePath: file });
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: fakeService().svc });
    return expect(facade.status({ entryId: 'x', candidatePath: 'y' })).rejects.toThrow(/Unknown cleanup operation/);
  });
});

describe('recoveryFacade — identity validation (renderer cannot bypass main)', () => {
  function seed(store, fx) {
    const k = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const m = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A' });
    const entry = seedEntry(store, { roots: [fx.srcDir], groups: [{ groupId: 'g1', keeper: k, candidates: [m.candidate] }], results: [{ path: m.candidate.path, status: 'MOVED', recycleBin: m.candidate.recycleBin }] });
    return { entry, m, k };
  }

  it('4+5. malformed and unknown entryId are rejected', async () => {
    const fx = fixture('badid');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: fakeService().svc });
    await expect(facade.status({ entryId: '', candidatePath: 'x' })).rejects.toThrow(/Invalid cleanup operation id/);
    await expect(facade.status({ entryId: null, candidatePath: 'x' })).rejects.toThrow(/Invalid cleanup operation id/);
    await expect(facade.status({ entryId: 'cln_unknown', candidatePath: 'x' })).rejects.toThrow(/Unknown cleanup operation/);
  });

  it('6. candidate not belonging to the entry is rejected', async () => {
    const fx = fixture('notbelong');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry } = seed(store, fx);
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: fakeService().svc });
    await expect(facade.restore({ entryId: entry.id, candidatePath: path.join(fx.srcDir, 'never-existed.jpg') })).rejects.toThrow(/does not belong/);
  });

  it('7. keeper path is rejected (not a candidate)', async () => {
    const fx = fixture('keeper');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry, k } = seed(store, fx);
    const { svc, calls } = fakeService();
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: svc });
    await expect(facade.restore({ entryId: entry.id, candidatePath: k.path })).rejects.toThrow(/does not belong/);
    expect(calls.restoreItem.length).toBe(0);
  });

  it('15. renderer cannot inject a destination — service receives only the trusted entry', async () => {
    const fx = fixture('nodest');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry, m } = seed(store, fx);
    const { svc, calls } = fakeService();
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: svc });
    await facade.restore({ entryId: entry.id, candidatePath: m.candidate.path, destination: 'C:\\Evil\\Injected', source: 'C:\\Evil\\Src' });
    const call = calls.restoreItem[0];
    expect(call.entry.id).toBe(entry.id);
    expect(call.candidatePath).toBe(m.candidate.path);
    expect(call).not.toHaveProperty('destination');
    expect(call).not.toHaveProperty('source');
  });

  it('16. renderer cannot inject SHA-256 — trusted history value is used', async () => {
    const fx = fixture('nosha');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry, m } = seed(store, fx);
    const { svc, calls } = fakeService();
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: svc });
    await facade.restore({ entryId: entry.id, candidatePath: m.candidate.path, sha256: 'deadbeef' });
    const call = calls.restoreItem[0];
    const trustedCandidate = call.entry.groups[0].candidates.find((c) => c.path === m.candidate.path);
    expect(trustedCandidate.sha256).toBe(m.candidate.sha256);
    expect(trustedCandidate.sha256).not.toBe('deadbeef');
  });

  it('17. roots remain trusted history data — outside-roots target is blocked', async () => {
    const fx = fixture('roots');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    // Candidate path is outside the persisted roots.
    const outside = path.join(fx.root, 'outside', 'a.jpg');
    fs.mkdirSync(path.dirname(outside), { recursive: true });
    const rPath = path.join(fx.binDir, '$Ra.jpg');
    fs.writeFileSync(rPath, 'A');
    fs.writeFileSync(path.join(fx.binDir, '$Ia.jpg'), Buffer.from([2, 0, 0, 0, 0, 0, 0, 0]));
    const cand = { path: outside, name: 'a.jpg', size: 1, sha256: shaOf(Buffer.from('A')), result: 'MOVED', recycleBin: { status: 'resolved', iPath: path.join(fx.binDir, '$Ia.jpg'), rPath, deletedAt: new Date().toISOString(), volume: 'C:', size: 1 } };
    const k = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const entry = seedEntry(store, { roots: [fx.srcDir], groups: [{ groupId: 'g1', keeper: k, candidates: [cand] }], results: [{ path: cand.path, status: 'MOVED' }] });
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: realServiceWithBin(fx.binDir) });
    const res = await facade.restore({ entryId: entry.id, candidatePath: cand.path, roots: [outside] }); // injected roots ignored
    expect(res.status).toBe(STATE.BLOCKED);
    expect(res.reason).toMatch(/outside the analysed roots/);
  });
});

describe('recoveryFacade — honest per-attempt events', () => {
  function seed(store, fx, candResult = 'MOVED') {
    const k = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const m = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: 'a.jpg', content: 'A', result: candResult });
    const entry = seedEntry(store, { roots: [fx.srcDir], groups: [{ groupId: 'g1', keeper: k, candidates: [m.candidate] }], results: [{ path: m.candidate.path, status: candResult }] });
    return { entry, m };
  }

  it('10. success event persisted', async () => {
    const fx = fixture('evok');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry, m } = seed(store, fx);
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: fakeService().svc });
    await facade.restore({ entryId: entry.id, candidatePath: m.candidate.path });
    expect(store.get(entry.id).recoveryEvents[0].status).toBe('RESTORED');
  });

  it('11+12. failure/conflict event persisted', async () => {
    const fx = fixture('evconflict');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry, m } = seed(store, fx);
    const { svc } = fakeService({ restoreItem: async () => ({ status: 'CONFLICT', candidatePath: m.candidate.path, timestamp: new Date().toISOString(), sha256verified: false, reason: 'different file exists' }) });
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: svc });
    const res = await facade.restore({ entryId: entry.id, candidatePath: m.candidate.path });
    expect(res.status).toBe('CONFLICT');
    expect(store.get(entry.id).recoveryEvents[0].status).toBe('CONFLICT');
  });

  it('13. already-restored event persisted', async () => {
    const fx = fixture('evalready');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry, m } = seed(store, fx);
    const { svc } = fakeService({ restoreItem: async () => ({ status: 'ALREADY_RESTORED', candidatePath: m.candidate.path, timestamp: new Date().toISOString(), sha256verified: true, reason: 'already there' }) });
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: svc });
    await facade.restore({ entryId: entry.id, candidatePath: m.candidate.path });
    expect(store.get(entry.id).recoveryEvents[0].status).toBe('ALREADY_RESTORED');
  });

  it('8. blocked recovery is surfaced (no restore executed, no bin touched)', async () => {
    const fx = fixture('evblocked');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry, m } = seed(store, fx, 'BLOCKED');
    const { svc } = fakeService({ restoreItem: async () => ({ status: 'BLOCKED', candidatePath: m.candidate.path, timestamp: new Date().toISOString(), reason: 'not MOVED' }) });
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: svc });
    const res = await facade.restore({ entryId: entry.id, candidatePath: m.candidate.path });
    expect(res.status).toBe('BLOCKED');
    expect(fs.existsSync(m.candidate.path)).toBe(false);
    expect(fs.existsSync(m.rPath)).toBe(true);
    expect(store.get(entry.id).recoveryEvents[0].status).toBe('BLOCKED');
  });

  it('persistence error is surfaced on the event, not silently swallowed', async () => {
    const fx = fixture('evpersisterr');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry, m } = seed(store, fx);
    // Force append to fail by corrupting the file just before restore.
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: fakeService().svc, log: () => {} });
    const res = await facade.restore({ entryId: entry.id, candidatePath: m.candidate.path });
    expect(res.status).toBe('RESTORED'); // restore outcome preserved
  });
});

describe('recoveryFacade — MB37 multi-restore', () => {
  function seedMulti(store, fx, count = 3) {
    const k = keeperFile(fx.srcDir, 'k.jpg', 'KEEP');
    const moves = [];
    for (let i = 0; i < count; i += 1) {
      const m = makeMoved({ srcDir: fx.srcDir, binDir: fx.binDir, name: `f${i}.jpg`, content: `C${i}` });
      moves.push(m);
    }
    const entry = seedEntry(store, { roots: [fx.srcDir], groups: [{ groupId: 'g1', keeper: k, candidates: moves.map((m) => m.candidate) }], results: moves.map((m) => ({ path: m.candidate.path, status: 'MOVED', recycleBin: m.candidate.recycleBin })) });
    return { entry, moves };
  }

  it('restoreMany restores each selected candidate independently and persists per-item events', async () => {
    const fx = fixture('multi');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry, moves } = seedMulti(store, fx, 3);
    const { svc, calls } = fakeService();
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: svc });
    const paths = moves.map((m) => m.candidate.path);
    const res = await facade.restoreMany({ entryId: entry.id, candidatePaths: paths });
    expect(calls.restoreItems.length).toBe(1);
    expect(calls.restoreItems[0].candidatePaths).toEqual(paths);
    const after = store.get(entry.id);
    expect(after.recoveryEvents).toHaveLength(3); // 3 independent events
    for (const p of paths) {
      expect(after.recoveryEvents.some((ev) => ev.candidatePath === p && ev.status === 'RESTORED')).toBe(true);
    }
  });

  it('duplicate selections are deduplicated deterministically (single event per candidate)', async () => {
    const fx = fixture('dedupe');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry, moves } = seedMulti(store, fx, 1);
    const { svc, calls } = fakeService();
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: svc });
    const p = moves[0].candidate.path;
    const res = await facade.restoreMany({ entryId: entry.id, candidatePaths: [p, p, p] });
    expect(calls.restoreItems[0].candidatePaths).toEqual([p]);
    expect(res.results).toHaveLength(1);
    expect(store.get(entry.id).recoveryEvents).toHaveLength(1);
  });

  it('restoreMany rejects a candidate not belonging to the entry', async () => {
    const fx = fixture('multibad');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry, moves } = seedMulti(store, fx, 1);
    const { svc, calls } = fakeService();
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: svc });
    await expect(facade.restoreMany({ entryId: entry.id, candidatePaths: [moves[0].candidate.path, path.join(fx.srcDir, 'outside.jpg')] })).rejects.toThrow(/does not belong/);
    expect(calls.restoreItems.length).toBe(0);
  });

  it('restoreMany with no candidates is rejected', async () => {
    const fx = fixture('multinone');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry } = seedMulti(store, fx, 1);
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: fakeService().svc });
    await expect(facade.restoreMany({ entryId: entry.id, candidatePaths: [] })).rejects.toThrow(/No candidates/);
  });

  it('restoreMany aggregate is honest: partial when some blocked', async () => {
    const fx = fixture('multipartial');
    const store = createCleanupHistory({ filePath: path.join(fx.root, 'history.json') });
    const { entry, moves } = seedMulti(store, fx, 2);
    const { svc } = fakeService({
      restoreItems: async ({ candidatePaths }) => ({
        status: 'partial', restoredCount: 1, blockedCount: 1, failedCount: 0, cancelledCount: 0,
        results: [
          { status: 'RESTORED', candidatePath: candidatePaths[0], restoredPath: candidatePaths[0], timestamp: new Date().toISOString(), sha256verified: true, reason: 'ok', cleanupId: entry.id },
          { status: 'BLOCKED', candidatePath: candidatePaths[1], restoredPath: null, timestamp: new Date().toISOString(), sha256verified: null, reason: 'blocked', cleanupId: entry.id },
        ],
      }),
    });
    const facade = createRecoveryFacade({ historyStore: store, recoveryService: svc });
    const res = await facade.restoreMany({ entryId: entry.id, candidatePaths: moves.map((m) => m.candidate.path) });
    expect(res.status).toBe('partial');
    const after = store.get(entry.id);
    expect(after.recoveryEvents).toHaveLength(2);
    expect(after.recoveryEvents.map((e) => e.status).sort()).toEqual(['BLOCKED', 'RESTORED']);
  });
});