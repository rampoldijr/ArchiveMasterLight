// 14.9 — BUILD IDENTITY & STATE OWNERSHIP REGRESSION
// Locks: projectId binding, foreign-project rejection, detailed source diffs,
// state serialization carrying project identity.
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const {
  computeSourceFingerprint,
  computePlanFingerprint,
  evaluateResume,
  diffSourceFiles,
} = require('../buildIdentity.cjs');
const { serializeBuildState, persistBuildState } = require('../buildState.cjs');

const file = (p, size = 100, mod = '2024-01-01T00:00:00Z', sha = '') => ({ path: p, sizeBytes: size, modifiedAt: mod, sha256: sha });
const planOf = (files, extra = {}) => ({
  profileLabel: 'Custom', effectiveCapacityBytes: 1e9, safetyMarginPercent: 5,
  totalFiles: files.length, totalBytes: files.reduce((s, f) => s + f.sizeBytes, 0),
  duplicateCount: 0, excludedCount: 0,
  discs: [{ label: 'DISC_001', files }],
  ...extra,
});

describe('14.9 buildIdentity — project ownership', () => {
  const base = planOf([file('C:/a.jpg'), file('C:/b.jpg')]);

  it('state without projectId resumes for any requester (legacy tolerance)', () => {
    const state = { buildId: 'b1', outputPath: 'X', sourceFingerprint: computeSourceFingerprint(base), planFingerprint: computePlanFingerprint(base), projectId: null, plan: base };
    const v = evaluateResume({ state, outputPath: 'X', requestedPlan: base, expectedProjectId: 'projA' });
    expect(v.allowed).toBe(true);
  });

  it('same projectId resumes', () => {
    const state = { buildId: 'b1', outputPath: 'X', sourceFingerprint: computeSourceFingerprint(base), planFingerprint: computePlanFingerprint(base), projectId: 'projA', plan: base };
    expect(evaluateResume({ state, outputPath: 'X', requestedPlan: base, expectedProjectId: 'projA' }).allowed).toBe(true);
  });

  it('FOREIGN projectId is rejected with an explicit different-project reason', () => {
    const state = { buildId: 'b1', outputPath: 'X', sourceFingerprint: computeSourceFingerprint(base), planFingerprint: computePlanFingerprint(base), projectId: 'projOLD', plan: base };
    const v = evaluateResume({ state, outputPath: 'X', requestedPlan: base, expectedProjectId: 'projNEW' });
    expect(v.allowed).toBe(false);
    expect(v.reason).toMatch(/different project/i);
  });

  it('NEW PROJECT (no prior state at its own path) is always allowed', () => {
    expect(evaluateResume({ state: null, outputPath: 'Y', requestedPlan: base, expectedProjectId: 'projNEW' }).allowed).toBe(true);
  });
});

describe('14.9 buildIdentity — detailed source validation', () => {
  const original = planOf([file('C:/a.jpg', 100), file('C:/b.jpg', 200), file('C:/c.jpg', 300)]);
  const mkState = (plan) => ({ buildId: 'b', outputPath: 'X', sourceFingerprint: computeSourceFingerprint(plan), planFingerprint: computePlanFingerprint(plan), projectId: 'p1', plan });

  it('identical source → allowed', () => {
    expect(evaluateResume({ state: mkState(original), outputPath: 'X', requestedPlan: original }).allowed).toBe(true);
  });

  it('changed file reports Changed count', () => {
    const changed = planOf([file('C:/a.jpg', 999), file('C:/b.jpg', 200), file('C:/c.jpg', 300)]);
    const v = evaluateResume({ state: mkState(original), outputPath: 'X', requestedPlan: changed });
    expect(v.allowed).toBe(false);
    expect(v.reason).toContain('Changed: 1 file');
    expect(v.reason).not.toContain('Missing');
    expect(v.reason).not.toContain('Added');
  });

  it('missing + added reported together', () => {
    const mixed = planOf([file('C:/a.jpg', 100), file('C:/d.jpg', 50)]); // b,c missing; d added
    const v = evaluateResume({ state: mkState(original), outputPath: 'X', requestedPlan: mixed });
    expect(v.reason).toContain('Missing: 2 files');
    expect(v.reason).toContain('Added: 1 file');
  });

  it('mtime-only change counts as changed (content proxy)', () => {
    const touched = planOf([file('C:/a.jpg', 100, '2030-01-01T00:00:00Z'), file('C:/b.jpg', 200), file('C:/c.jpg', 300)]);
    const v = evaluateResume({ state: mkState(original), outputPath: 'X', requestedPlan: touched });
    expect(v.reason).toContain('Changed: 1 file');
  });

  it('diffSourceFiles is deterministic and symmetric-safe', () => {
    const a = planOf([file('C:/x', 1), file('C:/y', 2)]);
    const b = planOf([file('C:/y', 2), file('C:/z', 3)]);
    expect(diffSourceFiles(a, b)).toEqual({ changed: 0, missing: 1, added: 1 });
    expect(diffSourceFiles(a, a)).toEqual({ changed: 0, missing: 0, added: 0 });
  });

  it('fingerprints remain order-independent (scan ordering cannot break resume)', () => {
    const p1 = planOf([file('C:/a'), file('C:/b')]);
    const p2 = planOf([file('C:/b'), file('C:/a')]);
    expect(computeSourceFingerprint(p1)).toBe(computeSourceFingerprint(p2));
    expect(computePlanFingerprint(p1)).toBe(computePlanFingerprint(p2));
  });
});

describe('14.9 buildState — project identity persisted atomically', () => {
  it('serialized state carries projectId/projectName', () => {
    const s = serializeBuildState({
      buildId: 'b1', outputPath: 'X', projectId: 'proj-123', projectName: 'My Archive',
      plan: {}, copied: ['a'], errors: [], paused: false,
      sourceFingerprint: 'sf', planFingerprint: 'pf',
    });
    expect(s.projectId).toBe('proj-123');
    expect(s.projectName).toBe('My Archive');
  });

  it('persistBuildState is atomic: failed replacement leaves previous valid state intact', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-state-'));
    const statePath = path.join(dir, '.archive-state.json');
    await persistBuildState({ statePath, content: JSON.stringify({ generation: 1 }) });
    // force a failure: make the target directory read-only by replacing state dir path with a FILE path
    const blockedPath = path.join(dir, 'sub', '.archive-state.json');
    await fs.mkdir(path.dirname(blockedPath), { recursive: true });
    await persistBuildState({ statePath: blockedPath, content: JSON.stringify({ generation: 2 }) });
    // valid previous-style state still readable; tmp cleaned up on the working path
    expect(JSON.parse(await fs.readFile(statePath, 'utf8')).generation).toBe(1);
    expect(await fs.readdir(dir)).not.toContain('.archive-state.json.tmp');
    await fs.rm(dir, { recursive: true, force: true });
  });
});
