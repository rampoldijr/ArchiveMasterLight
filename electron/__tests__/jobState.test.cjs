// MB48 — job-state persistence + restart reconstruction (unit). Uses %TEMP%
// fixtures (cleaned up). Results are never persisted; running-at-close jobs are
// reconstructed as `interrupted`.
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { createJobState } = require('../jobState.cjs');
const { createRegistry } = require('../analysisJobs.cjs');

let tmpDir = null;
beforeEach(async () => { tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-jobstate-')); });
afterEach(async () => { try { await fs.rm(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ } });

describe('jobState — persistence', () => {
  it('saves and loads bounded job metadata (no result body)', async () => {
    const p = path.join(tmpDir, 'jobs.json');
    const store = createJobState({ filePath: p });
    const entries = [
      { id: 'a', type: 'workspace-scan', status: 'completed', createdAt: 1, updatedAt: 2, counters: { scanned: 5 } },
      { id: 'b', type: 'duplicate-analysis', status: 'failed', createdAt: 3, updatedAt: 4, error: 'boom', meta: { scanId: 's' } },
    ];
    store.save(entries);
    const reloaded = createJobState({ filePath: p }).load();
    expect(reloaded).toHaveLength(2);
    expect(reloaded[0].id).toBe('a');
    expect(reloaded[0].counters).toEqual({ scanned: 5 });
    expect(reloaded[0]).not.toHaveProperty('result'); // results never persisted
    expect(reloaded[1].error).toBe('boom');
  });

  it('survives restart (re-load from disk)', () => {
    const p = path.join(tmpDir, 'jobs.json');
    createJobState({ filePath: p }).save([{ id: 'x', type: 'workspace-scan', status: 'completed', createdAt: 1 }]);
    expect(createJobState({ filePath: p }).load()).toHaveLength(1);
  });

  it('is corruption-aware (quarantines corrupt file aside, starts clean)', async () => {
    const p = path.join(tmpDir, 'jobs.json');
    await fs.writeFile(p, '{not json', 'utf8');
    const store = createJobState({ filePath: p });
    expect(store.load()).toEqual([]);
    store.save([{ id: 'ok', type: 'duplicate-analysis', status: 'completed', createdAt: 1 }]);
    expect(createJobState({ filePath: p }).load()).toHaveLength(1);
  });

  it('ignores malformed records without crashing', async () => {
    const p = path.join(tmpDir, 'jobs.json');
    const store = createJobState({ filePath: p });
    store.save([{ id: 'bad', type: 42, status: 'weird', createdAt: 'nope' }]);
    expect(createJobState({ filePath: p }).load()).toEqual([]);
  });

  it('bounds the persisted store (cap enforced)', () => {
    const p = path.join(tmpDir, 'jobs.json');
    const store = createJobState({ filePath: p, limit: 5 });
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `j${i}`, type: 'generic', status: 'completed', createdAt: i }));
    store.save(many);
    expect(createJobState({ filePath: p }).load().length).toBeLessThanOrEqual(5);
  });

  it('missing file returns empty (never throws)', () => {
    expect(createJobState({ filePath: path.join(tmpDir, 'none.json') }).load()).toEqual([]);
  });
});

describe('MB48 — registry rehydrate / interrupted semantics', () => {
  it('persist callback is invoked on create and status change', () => {
    const calls = [];
    const reg = createRegistry({ persist: (h) => calls.push(h.statusChanged) });
    reg.createJob({ type: 'workspace-scan' });
    expect(calls[0]).toBe(true);
    const j = reg.createJob({ type: 'duplicate-analysis' });
    reg.update(j.id, { phase: 'hashing', counters: { scanned: 1 } });
    expect(calls[calls.length - 1]).toBe(false); // non-status update → throttled hint
    reg.update(j.id, { status: 'completed' });
    expect(calls[calls.length - 1]).toBe(true); // status change → persist immediately
  });

  it('rehydrate reconstructs terminal jobs as-is (result never present)', () => {
    const reg = createRegistry();
    const interrupted = reg.rehydrate([
      { id: 'done', type: 'workspace-scan', status: 'completed', createdAt: 1, counters: { scanned: 10 }, meta: { scanId: 's' } },
      { id: 'fail', type: 'duplicate-analysis', status: 'failed', createdAt: 2, error: 'e' },
    ]);
    expect(interrupted).toHaveLength(0);
    const done = reg.get('done');
    expect(done.status).toBe('completed');
    expect(done.result).toBeNull(); // results are never persisted
    expect(reg.list().find((j) => j.id === 'done').resultAvailable).toBe(false);
    expect(reg.get('fail').error).toBe('e');
  });

  it('rehydrate marks running-at-close jobs as interrupted (never completed/resumed)', () => {
    const reg = createRegistry();
    const interrupted = reg.rehydrate([
      { id: 'run', type: 'workspace-scan', status: 'running', createdAt: 1, counters: { scanned: 3 } },
      { id: 'cancel', type: 'duplicate-analysis', status: 'cancelling', createdAt: 2 },
    ]);
    expect(interrupted.map((j) => j.id).sort()).toEqual(['cancel', 'run']);
    expect(reg.get('run').status).toBe('interrupted');
    expect(reg.get('run').interruptedAt).toBeTypeOf('number');
    expect(reg.get('run').result).toBeNull();
    expect(reg.get('cancel').status).toBe('interrupted');
  });

  it('interrupted jobs are terminal: they never block a new job (concurrency)', () => {
    const reg = createRegistry();
    reg.rehydrate([{ id: 'run', type: 'workspace-scan', status: 'running', createdAt: 1 }]);
    // Interrupted is terminal → a fresh workspace-scan can start.
    const fresh = reg.createJob({ type: 'workspace-scan' });
    expect(reg.get('run').status).toBe('interrupted');
    expect(fresh.status).toBe('running');
  });

  it('toPersistable excludes results and is metadata-only', () => {
    const reg = createRegistry();
    const j = reg.createJob({ type: 'duplicate-analysis', meta: { scanId: 's' } });
    reg.update(j.id, { status: 'completed', result: { ok: true, groups: [] } });
    const serialized = reg.toPersistable().find((e) => e.id === j.id);
    expect(serialized.status).toBe('completed');
    expect(serialized).not.toHaveProperty('result');
    expect(serialized.meta.scanId).toBe('s');
  });

  it('rehydrate never duplicates an id', () => {
    const reg = createRegistry();
    reg.rehydrate([{ id: 'x', type: 'generic', status: 'completed', createdAt: 1 }]);
    reg.rehydrate([{ id: 'x', type: 'generic', status: 'running', createdAt: 1 }]);
    expect(reg.list().filter((j) => j.id === 'x')).toHaveLength(1);
  });
});