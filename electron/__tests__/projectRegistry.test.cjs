const fs = require('fs');
const os = require('os');
const path = require('path');
const { createProjectRegistry, SCHEMA_VERSION } = require('../projectRegistry.cjs');

const TMP = path.join(os.tmpdir(), 'archivemaster-registry-test');

describe('projectRegistry', () => {
  it('registers deterministically and idempotently', () => {
    fs.rmSync(TMP, { recursive: true, force: true });
    const store = path.join(TMP, 'registry.json');
    const reg = createProjectRegistry({ storePath: store });
    const e = reg.register({ indexPath: 'C:\\Archives\\Holiday 2026.archive', projectId: 'p1', projectName: 'Holiday 2026', schemaVersion: 1, projectStatus: 'complete', sizeBytes: 1234 });
    expect(e.projectName).toBe('Holiday 2026');
    reg.register({ indexPath: 'C:\\Archives\\Holiday 2026.archive', projectId: 'p1', projectName: 'Holiday 2026', schemaVersion: 1, projectStatus: 'complete', sizeBytes: 9999 });
    expect(reg.list()).toHaveLength(1);
    expect(reg.list()[0].sizeBytes).toBe(9999); // idempotent refresh
  });

  it('unregisters an entry', () => {
    fs.rmSync(TMP, { recursive: true, force: true });
    const store = path.join(TMP, 'registry.json');
    const reg = createProjectRegistry({ storePath: store });
    reg.register({ indexPath: 'C:\\x.archive', projectId: 'p1', projectName: 'X' });
    reg.unregister('C:\\x.archive');
    expect(reg.list()).toHaveLength(0);
  });

  it('survives restart (re-load from disk)', () => {
    fs.rmSync(TMP, { recursive: true, force: true });
    const store = path.join(TMP, 'registry.json');
    const reg = createProjectRegistry({ storePath: store });
    reg.register({ indexPath: 'C:\\Archives\\A.archive', projectId: 'pa', projectName: 'Project A', schemaVersion: 1, projectStatus: 'in-progress' });
    const reg2 = createProjectRegistry({ storePath: store });
    expect(reg2.list()).toHaveLength(1);
    expect(reg2.list()[0].projectName).toBe('Project A');
  });

  it('is corruption-aware: a corrupt store starts clean and preserves the file', () => {
    fs.rmSync(TMP, { recursive: true, force: true });
    fs.mkdirSync(TMP, { recursive: true });
    const store = path.join(TMP, 'registry.json');
    fs.writeFileSync(store, '{ not valid json');
    const reg = createProjectRegistry({ storePath: store });
    expect(reg.list()).toHaveLength(0);
    const corrupts = fs.readdirSync(TMP).filter((n) => n.includes('.corrupt-'));
    expect(corrupts.length).toBeGreaterThanOrEqual(1); // preserved aside, not deleted
  });

  it('marks availability based on the index file on disk', () => {
    fs.rmSync(TMP, { recursive: true, force: true });
    fs.mkdirSync(TMP, { recursive: true });
    const store = path.join(TMP, 'registry.json');
    const indexFile = path.join(TMP, 'exists.archive');
    fs.writeFileSync(indexFile, '{}');
    const reg = createProjectRegistry({ storePath: store });
    reg.register({ indexPath: indexFile, projectId: 'p1', projectName: 'Exists' });
    reg.register({ indexPath: path.join(TMP, 'missing.archive'), projectId: 'p2', projectName: 'Missing' });
    const refreshed = reg.refresh();
    const exists = refreshed.find((x) => x.projectName === 'Exists');
    const missing = refreshed.find((x) => x.projectName === 'Missing');
    expect(exists.availability).toBe('available');
    expect(missing.availability).toBe('unavailable');
  });

  it('stores a schema version', () => {
    expect(SCHEMA_VERSION).toBe(1);
  });
});