// MB32 — Persistent cleanup history & audit (unit).
// Validates the versioned JSON store: create/persist/load, ordering, lookup,
// status & audit preservation, corruption tolerance, schema handling, clear
// history (metadata only), empty history and duplicate-record safety.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { createCleanupHistory, buildEntry, isValidEntry, deriveRecoverySummary, SCHEMA_VERSION, DEFAULT_LIMIT } = require('../cleanupHistory.cjs');

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-history-'));
  return path.join(dir, 'cleanup-history.json');
}

function shaOf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function mkFile(name, content) {
  const buf = Buffer.from(content, 'utf8');
  return { path: path.join('C:/archive/source', name), name, size: buf.length, sha256: shaOf(buf) };
}

function requestFor(keeperName, candNames, classification = 'exact') {
  const keeper = mkFile(keeperName, 'IMG');
  const candidates = candNames.map((n) => mkFile(n, 'IMG'));
  return { roots: ['C:/archive/source'], groups: [{ groupId: 'g1', classification, keeper, candidates }] };
}

function resultFor(request, overrides = {}) {
  const cand = request.groups[0].candidates;
  const results = cand.map((c) => ({ path: c.path, status: 'MOVED' }));
  const audit = cand.map((c) => ({
    timestamp: new Date().toISOString(), operation: 'MOVE_TO_RECYCLE_BIN', classification: request.groups[0].classification,
    keeper: request.groups[0].keeper.path, candidate: c.path, originalPath: c.path, size: c.size, sha256: c.sha256, result: 'MOVED',
  }));
  const moved = cand.length;
  return {
    status: overrides.status || 'completed', groupsProcessed: overrides.groupsProcessed || 1, groupsBlocked: 0,
    filesMoved: overrides.filesMoved != null ? overrides.filesMoved : moved,
    filesFailed: overrides.filesFailed || 0, filesBlocked: overrides.filesBlocked || 0,
    bytesRecovered: cand.reduce((s, c) => s + c.size, 0),
    results: overrides.results || results, audit,
  };
}

describe('cleanupHistory — create/persist/load', () => {
  it('1. create history: add() returns a versioned entry with id and counts', () => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    const request = requestFor('k.bin', ['a.bin', 'b.bin']);
    const res = store.add(request, resultFor(request));
    expect(res.ok).toBe(true);
    expect(res.entry).toBeTruthy();
    expect(res.entry.id).toMatch(/^cln_/);
    expect(res.entry.schemaVersion).toBe(SCHEMA_VERSION);
    expect(res.entry.status).toBe('completed');
    expect(res.entry.classificationPolicy).toBe('exact');
    expect(res.entry.totalCandidates).toBe(2);
    expect(res.entry.movedCount).toBe(2);
    expect(res.entry.recoverableBytes).toBe(6);
  });

  it('2. persist history: file exists on disk with schema + entry', () => {
    const file = tmpFile();
    const store = createCleanupHistory({ filePath: file });
    const request = requestFor('k.bin', ['a.bin']);
    store.add(request, resultFor(request));
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(parsed.schemaVersion).toBe(SCHEMA_VERSION);
    expect(Array.isArray(parsed.entries)).toBe(true);
    expect(parsed.entries.length).toBe(1);
  });

  it('3. load history: a new store instance on the same file sees the data', () => {
    const file = tmpFile();
    createCleanupHistory({ filePath: file }).add(requestFor('k.bin', ['a.bin']), resultFor(requestFor('k.bin', ['a.bin'])));
    const reloaded = createCleanupHistory({ filePath: file });
    expect(reloaded.list().length).toBe(1);
  });

  it('4. multiple operations are all recorded', () => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    for (const n of ['a', 'b', 'c']) {
      const req = requestFor('k.bin', [`${n}.bin`]);
      store.add(req, resultFor(req));
    }
    expect(store.list().length).toBe(3);
  });

  it('5. list() orders by timestamp (newest first)', async () => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    const r1 = requestFor('k.bin', ['a.bin']);
    store.add(r1, resultFor(r1));
    await new Promise((r) => setTimeout(r, 25));
    const r2 = requestFor('k.bin', ['b.bin']);
    store.add(r2, resultFor(r2));
    const list = store.list();
    expect(list.length).toBe(2);
    expect(list[0].id).not.toBe(list[1].id);
    expect(list[0].totalCandidates).toBe(1);
  });

  it('6. get(id) returns the operation; unknown id returns null', () => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    const request = requestFor('k.bin', ['a.bin']);
    const { entry } = store.add(request, resultFor(request));
    expect(store.get(entry.id)).toBeTruthy();
    expect(store.get(entry.id).id).toBe(entry.id);
    expect(store.get('cln_missing')).toBeNull();
    expect(store.get('')).toBeNull();
    expect(store.get(null)).toBeNull();
  });
});

describe('cleanupHistory — statuses & audit fidelity', () => {
  it.each([
    ['completed', { status: 'completed' }],
    ['partial', { status: 'partial', filesMoved: 1, filesFailed: 0, filesBlocked: 1 }],
    ['blocked', { status: 'blocked', filesMoved: 0, filesBlocked: 2 }],
    ['cancelled', { status: 'cancelled', filesMoved: 0 }],
  ])('7-10. status %s is preserved', (_name, overrides) => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    const request = requestFor('k.bin', ['a.bin', 'b.bin']);
    const { entry } = store.add(request, resultFor(request, overrides));
    expect(entry.status).toBe(overrides.status);
    expect(store.get(entry.id).status).toBe(overrides.status);
  });

  it('11. audit records are preserved verbatim', () => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    const request = requestFor('k.bin', ['a.bin', 'b.bin']);
    const result = resultFor(request);
    const { entry } = store.add(request, result);
    expect(entry.auditRecords.length).toBe(2);
    expect(entry.auditRecords[0]).toEqual(result.audit[0]);
    expect(entry.auditRecords.every((a) => a.operation === 'MOVE_TO_RECYCLE_BIN')).toBe(true);
  });

  it('12. SHA-256 is preserved (keeper + candidates + audit)', () => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    const request = requestFor('k.bin', ['a.bin']);
    const { entry } = store.add(request, resultFor(request));
    const group = entry.groups[0];
    expect(group.keeper.sha256).toBe(request.groups[0].keeper.sha256);
    expect(group.candidates[0].sha256).toBe(request.groups[0].candidates[0].sha256);
    expect(entry.auditRecords[0].sha256).toBe(request.groups[0].candidates[0].sha256);
  });

  it('13. full paths are preserved', () => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    const request = requestFor('k.bin', ['a.bin']);
    const { entry } = store.add(request, resultFor(request));
    expect(entry.groups[0].keeper.path).toBe(request.groups[0].keeper.path);
    expect(entry.groups[0].candidates[0].path).toBe(request.groups[0].candidates[0].path);
    expect(entry.auditRecords[0].candidate).toBe(request.groups[0].candidates[0].path);
  });
});

describe('cleanupHistory — corruption & schema handling', () => {
  it('14. corrupt storage: read starts clean, file is preserved aside, app continues', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ not valid json !!!', 'utf8');
    const store = createCleanupHistory({ filePath: file });
    expect(() => store.list()).not.toThrow();
    expect(store.list()).toEqual([]);
    const sidecars = fs.readdirSync(path.dirname(file)).filter((f) => f.includes('.corrupt-'));
    expect(sidecars.length).toBe(1);
    // the store still works after corruption
    const request = requestFor('k.bin', ['a.bin']);
    const { ok } = store.add(request, resultFor(request));
    expect(ok).toBe(true);
    expect(store.list().length).toBe(1);
  });

  it('15. unknown schemaVersion: structurally valid entries are preserved', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const legacy = {
      schemaVersion: 999,
      entries: [{
        id: 'cln_legacy', schemaVersion: 999, timestamp: '2020-01-01T00:00:00.000Z', status: 'completed',
        classificationPolicy: 'exact', totalCandidates: 1, movedCount: 1, blockedCount: 0, failedCount: 0,
        recoverableBytes: 3, groups: [{ groupId: 'g1', classification: 'exact', keeper: { path: 'C:/x/k.bin', name: 'k.bin', size: 3 }, candidates: [] }], auditRecords: [],
      }],
    };
    fs.writeFileSync(file, JSON.stringify(legacy), 'utf8');
    const store = createCleanupHistory({ filePath: file });
    const list = store.list();
    expect(list.length).toBe(1);
    expect(list[0].id).toBe('cln_legacy');
  });

  it('16. incomplete/invalid entries are ignored while valid ones survive', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const good = {
      id: 'cln_good', schemaVersion: SCHEMA_VERSION, timestamp: '2020-01-01T00:00:00.000Z', status: 'completed',
      classificationPolicy: 'exact', totalCandidates: 1, movedCount: 1, blockedCount: 0, failedCount: 0,
      recoverableBytes: 3, groups: [], auditRecords: [],
    };
    const malformed = { id: 42, status: null, groups: 'nope' }; // invalid
    const empty = {}; // invalid
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: SCHEMA_VERSION, entries: [good, malformed, empty] }), 'utf8');
    const store = createCleanupHistory({ filePath: file });
    expect(store.list().length).toBe(1);
    expect(store.list()[0].id).toBe('cln_good');
  });
});

describe('cleanupHistory — clear & safety', () => {
  it('17. clear history removes only the audit records', () => {
    const file = tmpFile();
    const store = createCleanupHistory({ filePath: file });
    const request = requestFor('k.bin', ['a.bin']);
    store.add(request, resultFor(request));
    expect(store.list().length).toBe(1);
    const res = store.clear();
    expect(res.ok).toBe(true);
    expect(store.list()).toEqual([]);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(parsed.entries).toEqual([]);
  });

  it('18. clear history does not touch the filesystem (no files removed)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-clear-'));
    const marker = path.join(dir, 'keep-me.txt');
    fs.writeFileSync(marker, 'safe');
    const store = createCleanupHistory({ filePath: path.join(dir, 'cleanup-history.json') });
    store.add(requestFor('k.bin', ['a.bin']), resultFor(requestFor('k.bin', ['a.bin'])));
    store.clear();
    expect(fs.existsSync(marker)).toBe(true);
    expect(fs.readFileSync(marker, 'utf8')).toBe('safe');
    expect(store.list()).toEqual([]);
  });

  it('19. empty history: list on a missing file returns []', () => {
    const store = createCleanupHistory({ filePath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'am-empty-')), 'nope.json') });
    expect(store.list()).toEqual([]);
    expect(store.get('anything')).toBeNull();
  });

  it('20. no duplicate records: repeated adds produce distinct entries', () => {
    const file = tmpFile();
    const store = createCleanupHistory({ filePath: file });
    const request = requestFor('k.bin', ['a.bin']);
    const result = resultFor(request);
    const first = store.add(request, result);
    const second = store.add(request, result);
    expect(first.entry.id).not.toBe(second.entry.id);
    expect(store.list().length).toBe(2);
    const ids = new Set(store.list().map((e) => e.id));
    expect(ids.size).toBe(2);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(parsed.entries.length).toBe(2);
  });
});

describe('cleanupHistory — helpers & limits', () => {
  it('buildEntry is pure and faithful', () => {
    const request = requestFor('k.bin', ['a.bin', 'b.bin']);
    const entry = buildEntry(request, resultFor(request));
    expect(isValidEntry(entry)).toBe(true);
    expect(entry.movedCount).toBe(2);
    expect(entry.groups.length).toBe(1);
  });

  it('a configured limit trims only the oldest operations beyond the cap', () => {
    const store = createCleanupHistory({ filePath: tmpFile(), limit: 3 });
    for (let i = 0; i < 5; i += 1) {
      store.add(requestFor('k.bin', [`f${i}.bin`]), resultFor(requestFor('k.bin', [`f${i}.bin`])));
    }
    expect(store.list().length).toBe(3);
  });

  it('DEFAULT_LIMIT is exported and bounded', () => {
    expect(typeof DEFAULT_LIMIT).toBe('number');
    expect(DEFAULT_LIMIT).toBeGreaterThan(0);
    expect(DEFAULT_LIMIT).toBeLessThanOrEqual(1000);
  });
});

describe('cleanupHistory — MB34 recovery metadata (roots + recycleBin)', () => {
  const rbResolved = { status: 'resolved', iPath: 'C:\\$Recycle.Bin\\S-1-5-21-1\\$IABC.jpg', rPath: 'C:\\$Recycle.Bin\\S-1-5-21-1\\$RABC.jpg', deletedAt: '2026-08-30T00:00:00.000Z', volume: 'C:', size: 3 };

  function reqWithRoots(roots) {
    return { roots, groups: [{ groupId: 'g1', classification: 'exact', keeper: mkFile('k.bin', 'IMG'), candidates: [mkFile('a.bin', 'IMG')] }] };
  }

  it('15. roots are persisted from the actual analysis request', () => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    const roots = ['C:/Archive/Source', 'D:/Other'];
    const { entry } = store.add(reqWithRoots(roots), resultFor(reqWithRoots(roots)));
    expect(entry.roots).toEqual(['C:\\Archive\\Source', 'D:\\Other']);
    expect(store.get(entry.id).roots).toEqual(['C:\\Archive\\Source', 'D:\\Other']);
  });

  it('15b. missing roots stay absent (backward compatible)', () => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    const request = { groups: [{ groupId: 'g1', classification: 'exact', keeper: mkFile('k.bin', 'IMG'), candidates: [mkFile('a.bin', 'IMG')] }] }; // no roots field
    const { entry } = store.add(request, resultFor(request));
    expect('roots' in entry).toBe(false);
  });

  it('per-candidate recycleBin metadata is preserved from the execution result', () => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    const request = reqWithRoots(['C:/Archive/Source']);
    const result = resultFor(request);
    result.results[0].recycleBin = rbResolved;
    const { entry } = store.add(request, result);
    expect(entry.groups[0].candidates[0].recycleBin).toEqual(rbResolved);
    expect(store.get(entry.id).groups[0].candidates[0].recycleBin.status).toBe('resolved');
  });

  it('MOVED audit records carry recycleBin when the engine returned it', () => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    const request = reqWithRoots(['C:/Archive/Source']);
    const result = resultFor(request);
    result.audit[0].recycleBin = rbResolved;
    const { entry } = store.add(request, result);
    expect(entry.auditRecords[0].recycleBin).toEqual(rbResolved);
  });

  it('16. old history entries without roots still load', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const legacy = {
      schemaVersion: SCHEMA_VERSION,
      entries: [{
        id: 'cln_old', schemaVersion: SCHEMA_VERSION, timestamp: '2020-01-01T00:00:00.000Z', status: 'completed',
        classificationPolicy: 'exact', totalCandidates: 1, movedCount: 1, blockedCount: 0, failedCount: 0,
        recoverableBytes: 3, groups: [{ groupId: 'g1', classification: 'exact', keeper: { path: 'C:/x/k.bin', name: 'k.bin', size: 3 }, candidates: [{ path: 'C:/x/a.bin', name: 'a.bin', size: 3, result: 'MOVED', reason: null }] }], auditRecords: [],
      }],
    };
    fs.writeFileSync(file, JSON.stringify(legacy), 'utf8');
    const store = createCleanupHistory({ filePath: file });
    const list = store.list();
    expect(list.length).toBe(1);
    expect(list[0].id).toBe('cln_old');
    expect(store.get('cln_old').roots).toBeUndefined();
  });

  it('17. old history entries without recycleBin still load', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const legacy = {
      schemaVersion: SCHEMA_VERSION,
      entries: [{
        id: 'cln_old', schemaVersion: SCHEMA_VERSION, timestamp: '2020-01-01T00:00:00.000Z', status: 'completed',
        classificationPolicy: 'exact', totalCandidates: 1, movedCount: 1, blockedCount: 0, failedCount: 0,
        recoverableBytes: 3,
        roots: ['C:\\Archive\\Source'],
        groups: [{ groupId: 'g1', classification: 'exact', keeper: { path: 'C:/x/k.bin', name: 'k.bin', size: 3 }, candidates: [{ path: 'C:/x/a.bin', name: 'a.bin', size: 3, result: 'MOVED', reason: null }] }], auditRecords: [],
      }],
    };
    fs.writeFileSync(file, JSON.stringify(legacy), 'utf8');
    const store = createCleanupHistory({ filePath: file });
    expect(store.list().length).toBe(1);
    expect(store.get('cln_old').groups[0].candidates[0].recycleBin).toBeUndefined();
    expect(store.get('cln_old').roots).toEqual(['C:\\Archive\\Source']);
  });

  it('18. malformed history entries with new fields remain safely loadable', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const good = {
      id: 'cln_good', schemaVersion: SCHEMA_VERSION, timestamp: '2020-01-01T00:00:00.000Z', status: 'completed',
      classificationPolicy: 'exact', totalCandidates: 1, movedCount: 1, blockedCount: 0, failedCount: 0,
      recoverableBytes: 3, roots: ['C:\\A'], groups: [], auditRecords: [],
    };
    const structurallyInvalid = { id: 5, status: null, groups: 'nope' }; // invalid shape -> dropped
    // Structurally valid core but anomalous optional field (roots: 42) -> preserved, never a crash.
    const oddRoots = { id: 'cln_bad2', status: 'completed', timestamp: 'x', roots: 42, groups: [], auditRecords: [] };
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: SCHEMA_VERSION, entries: [good, structurallyInvalid, oddRoots] }), 'utf8');
    const store = createCleanupHistory({ filePath: file });
    const list = store.list();
    expect(list.length).toBe(2);
    expect(list.map((e) => e.id).sort()).toEqual(['cln_bad2', 'cln_good']);
  });
});

describe('cleanupHistory — MB37 recovery aggregation (deriveRecoverySummary)', () => {
  const base = {
    schemaVersion: SCHEMA_VERSION, timestamp: '2020-01-01T00:00:00.000Z', status: 'completed',
    classificationPolicy: 'exact', movedCount: 3, blockedCount: 0, failedCount: 0, recoverableBytes: 9,
    groups: [{ groupId: 'g1', classification: 'exact', keeper: { path: 'C:/x/k.bin', name: 'k.bin', size: 3 }, candidates: [
      { path: 'C:/x/a.bin', name: 'a.bin', size: 3, result: 'MOVED', reason: null },
      { path: 'C:/x/b.bin', name: 'b.bin', size: 3, result: 'MOVED', reason: null },
      { path: 'C:/x/c.bin', name: 'c.bin', size: 3, result: 'MOVED', reason: null },
    ] }],
  };
  const ev = (candidatePath, status) => ({ status, candidatePath, timestamp: new Date().toISOString() });

  it('all restored -> restoredCount == movedCount, remaining 0', () => {
    const s = deriveRecoverySummary({ ...base, recoveryEvents: [ev('C:/x/a.bin', 'RESTORED'), ev('C:/x/b.bin', 'RESTORED'), ev('C:/x/c.bin', 'ALREADY_RESTORED')] });
    expect(s.movedCount).toBe(3);
    expect(s.restoredCount).toBe(3);
    expect(s.remainingCount).toBe(0);
    expect(s.blockedFailedCount).toBe(0);
    expect(s.attempts).toBe(3);
  });

  it('partial -> restored 1, remaining 2', () => {
    const s = deriveRecoverySummary({ ...base, recoveryEvents: [ev('C:/x/a.bin', 'RESTORED')] });
    expect(s.restoredCount).toBe(1);
    expect(s.remainingCount).toBe(2);
    expect(s.blockedFailedCount).toBe(0);
  });

  it('blocked/failed candidates counted separately', () => {
    const s = deriveRecoverySummary({ ...base, recoveryEvents: [ev('C:/x/a.bin', 'BLOCKED'), ev('C:/x/b.bin', 'CONFLICT'), ev('C:/x/c.bin', 'NOT_AVAILABLE')] });
    expect(s.restoredCount).toBe(0);
    expect(s.remainingCount).toBe(0);
    expect(s.blockedFailedCount).toBe(3);
  });

  it('latest event wins for a candidate (retry after failure)', () => {
    const s = deriveRecoverySummary({ ...base, recoveryEvents: [ev('C:/x/a.bin', 'CONFLICT'), ev('C:/x/a.bin', 'RESTORED')] });
    expect(s.restoredCount).toBe(1);
    expect(s.remainingCount).toBe(2);
    expect(s.blockedFailedCount).toBe(0);
  });

  it('legacy entry without recoveryEvents -> all remaining', () => {
    const s = deriveRecoverySummary({ ...base });
    expect(s.restoredCount).toBe(0);
    expect(s.remainingCount).toBe(3);
    expect(s.blockedFailedCount).toBe(0);
    expect(s.attempts).toBe(0);
  });

  it('malformed events are ignored without crashing', () => {
    const s = deriveRecoverySummary({ ...base, recoveryEvents: [null, {}, { status: 42 }, ev('C:/x/a.bin', 'RESTORED')] });
    expect(s.restoredCount).toBe(1);
    expect(s.remainingCount).toBe(2);
  });

  it('non-MOVED candidates are excluded from aggregation', () => {
    const entry = { ...base, groups: [{ ...base.groups[0], candidates: [
      { path: 'C:/x/a.bin', result: 'MOVED' }, { path: 'C:/x/b.bin', result: 'BLOCKED' },
    ] }] };
    const s = deriveRecoverySummary(entry);
    expect(s.movedCount).toBe(1);
  });

  it('list() exposes the derived recovery summary', () => {
    const store = createCleanupHistory({ filePath: tmpFile() });
    const request = { roots: ['C:/A'], groups: [{ groupId: 'g1', classification: 'exact', keeper: mkFile('k.bin', 'IMG'), candidates: [mkFile('a.bin', 'IMG')] }] };
    const { entry } = store.add(request, resultFor(request));
    store.appendRecoveryEvent(entry.id, { status: 'RESTORED', candidatePath: entry.groups[0].candidates[0].path, timestamp: new Date().toISOString(), restoredPath: 'C:/x/a.bin', sha256verified: true, reason: 'ok', cleanupId: entry.id });
    const list = store.list();
    expect(list[0].recovery).toBeTruthy();
    expect(list[0].recovery.restoredCount).toBe(1);
    expect(list[0].recovery.remainingCount).toBe(0);
  });
});