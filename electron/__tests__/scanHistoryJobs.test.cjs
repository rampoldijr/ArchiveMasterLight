// MB46 P5/P14 — scan history store + job registry (unit). Uses a %TEMP% settings
// fixture (cleaned up) for persistence; job registry is in-memory.
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { createScanHistory } = require('../scanHistory.cjs');
const { createRegistry } = require('../analysisJobs.cjs');

let tmpDir = null;
beforeEach(async () => { tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-scanhist-')); });
afterEach(async () => { try { await fs.rm(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ } });

describe('scanHistory — persistence', () => {
  it('records a finished operation and lists newest first', async () => {
    const store = createScanHistory({ filePath: path.join(tmpDir, 'scans.json') });
    store.add({ id: 'a', type: 'duplicate-analysis', status: 'completed', startedAt: 1000, counters: { totalFiles: 5, groups: 2 } });
    store.add({ id: 'b', type: 'duplicate-analysis', status: 'failed', startedAt: 2000, error: 'boom', counters: {} });
    const list = store.list();
    expect(list.map((e) => e.id)).toEqual(['b', 'a']);
    expect(list[0].status).toBe('failed');
    expect(list[0].error).toBe('boom');
    expect(list[1].counters).toEqual({ totalFiles: 5, groups: 2 });
  });

  it('survives restart (re-load from disk)', async () => {
    const p = path.join(tmpDir, 'scans.json');
    createScanHistory({ filePath: p }).add({ id: 'x', type: 'duplicate-analysis', status: 'completed', startedAt: 1 });
    const reloaded = createScanHistory({ filePath: p });
    expect(reloaded.list()).toHaveLength(1);
    expect(reloaded.list()[0].id).toBe('x');
  });

  it('is corruption-aware (preserves corrupt file aside, starts clean)', async () => {
    const p = path.join(tmpDir, 'scans.json');
    await fs.writeFile(p, '{not json', 'utf8');
    const store = createScanHistory({ filePath: p });
    expect(store.list()).toEqual([]);
    store.add({ id: 'ok', type: 'workspace-scan', status: 'completed', startedAt: 1 });
    expect(store.list()).toHaveLength(1);
  });

  it('missing file returns an empty list (never throws)', () => {
    const store = createScanHistory({ filePath: path.join(tmpDir, 'missing.json') });
    expect(store.list()).toEqual([]);
  });

  it('clear empties the store', () => {
    const p = path.join(tmpDir, 'scans.json');
    const store = createScanHistory({ filePath: p });
    store.add({ id: 'a', type: 'duplicate-analysis', status: 'completed', startedAt: 1 });
    store.clear();
    expect(store.list()).toEqual([]);
  });
});

describe('analysisJobs — registry', () => {
  it('creates a job with a stable id and defaults to running', () => {
    const reg = createRegistry();
    const job = reg.createJob({ type: 'duplicate-analysis', meta: { roots: ['C:\\x'] } });
    expect(job.id).toMatch(/^job_/);
    expect(job.status).toBe('running');
    expect(job.meta.roots).toEqual(['C:\\x']);
  });

  it('update mutates status/phase/counters', () => {
    const reg = createRegistry();
    const job = reg.createJob({ type: 'duplicate-analysis' });
    reg.update(job.id, { phase: 'hashing', counters: { current: 10, total: 20 } });
    const got = reg.get(job.id);
    expect(got.phase).toBe('hashing');
    expect(got.counters).toEqual({ current: 10, total: 20 });
  });

  it('update keeps counters additive across calls', () => {
    const reg = createRegistry();
    const job = reg.createJob({ type: 'duplicate-analysis' });
    reg.update(job.id, { counters: { scanned: 5 } });
    reg.update(job.id, { counters: { groups: 2 } });
    expect(reg.get(job.id).counters).toEqual({ scanned: 5, groups: 2 });
  });

  it('list exposes only safe public fields (no internal refs)', () => {
    const reg = createRegistry();
    const job = reg.createJob({ type: 'duplicate-analysis' });
    const pub = reg.list()[0];
    expect(pub.id).toBe(job.id);
    expect(pub.status).toBe('running');
    expect(pub).not.toHaveProperty('counters_private');
    expect(typeof pub.createdAt).toBe('number');
  });

  it('prune removes old finished jobs but keeps running ones', () => {
    const reg = createRegistry();
    const running = reg.createJob({ type: 'duplicate-analysis' });
    for (let i = 0; i < 30; i += 1) {
      const j = reg.createJob({ type: 'duplicate-analysis' });
      reg.update(j.id, { status: 'completed' });
    }
    reg.prune();
    const ids = reg.list().map((j) => j.id);
    expect(ids).toContain(running.id); // running kept
    expect(ids.length).toBeLessThanOrEqual(21); // running + capped finished
  });
});

describe('MB47 — workspace-scan in the shared job registry', () => {
  it('a workspace-scan job is created with a distinct type and scanId meta', () => {
    const reg = createRegistry();
    const job = reg.createJob({ type: 'workspace-scan', meta: { scanId: 'scan_1', paths: ['C:\\x'] } });
    expect(job.type).toBe('workspace-scan');
    expect(job.meta.scanId).toBe('scan_1');
    expect(job.status).toBe('running');
  });

  it('tracks the full lifecycle (running → completed/failed/cancelled)', () => {
    const reg = createRegistry();
    const job = reg.createJob({ type: 'workspace-scan', meta: { scanId: 'scan_1' } });
    reg.update(job.id, { phase: 'hashing', counters: { scanned: 100, filesCount: 50 } });
    reg.update(job.id, { status: 'completed', result: { scanId: 'scan_1', scanned: 100, filesCount: 50 } });
    const done = reg.get(job.id);
    expect(done.status).toBe('completed');
    expect(done.result).toEqual({ scanId: 'scan_1', scanned: 100, filesCount: 50 });

    const failed = reg.createJob({ type: 'workspace-scan', meta: {} });
    reg.update(failed.id, { status: 'failed', error: 'Cannot read directory' });
    expect(reg.get(failed.id).status).toBe('failed');
    expect(reg.get(failed.id).error).toBe('Cannot read directory');

    const cancelled = reg.createJob({ type: 'workspace-scan', meta: {} });
    reg.update(cancelled.id, { status: 'cancelled' });
    expect(reg.get(cancelled.id).status).toBe('cancelled');
  });

  it('job listing is filterable by type and carries reconnection data', () => {
    const reg = createRegistry();
    const scan = reg.createJob({ type: 'workspace-scan', meta: { scanId: 'scan_9' } });
    reg.createJob({ type: 'duplicate-analysis' });
    reg.update(scan.id, { phase: 'discovering', counters: { scanned: 5 } });
    const pub = reg.list().find((j) => j.type === 'workspace-scan');
    expect(pub).toBeTruthy();
    expect(pub.phase).toBe('discovering');
    expect(pub.counters.scanned).toBe(5);
    expect(pub.meta.scanId).toBe('scan_9');
    expect(reg.list().filter((j) => j.type === 'duplicate-analysis')).toHaveLength(1);
  });

  it('workspace-scan history records type/status/counters and survives restart', async () => {
    const p = path.join(tmpDir, 'scans.json');
    const store = createScanHistory({ filePath: p });
    store.add({ id: 'ws1', type: 'workspace-scan', status: 'completed', startedAt: 10, counters: { scanned: 100, filesCount: 100 }, meta: { scanId: 'scan_1' } });
    store.add({ id: 'ws2', type: 'workspace-scan', status: 'failed', startedAt: 20, error: 'boom' });
    const reloaded = createScanHistory({ filePath: p });
    const list = reloaded.list();
    expect(list.map((e) => e.id)).toEqual(['ws2', 'ws1']);
    expect(list[0].status).toBe('failed');
    expect(list[1].meta.scanId).toBe('scan_1');
  });
});