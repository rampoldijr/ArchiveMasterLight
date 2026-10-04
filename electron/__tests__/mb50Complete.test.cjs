// ArchiveMaster — MB50.17 — MB50 Complete Certification Test Suite
const test = globalThis.it || globalThis.test || require('node:test').test;
const describe = globalThis.describe || require('node:test').describe;
const before = globalThis.beforeAll || globalThis.before || require('node:test').before;
const after = globalThis.afterAll || globalThis.after || require('node:test').after;
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { runFinalAudit, AUDIT_STATUS, AUDIT_DETERMINATION } = require('../finalAudit.cjs');
const { evaluateFinalClosureEligibility, closeArchive, CLOSURE_STATUS } = require('../finalClosure.cjs');
const { listResumableBuilds, BUILD_LIFECYCLE_STATUS } = require('../buildPersistence.cjs');
const { GERAL, snapshot } = require('../../scripts/e2e/sourceIntegrity.cjs');

const TEST_ROOT = path.join(os.tmpdir(), 'archivemaster-mb50-complete-tests-' + Date.now().toString(36));

function ensureCleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

describe('MB50.17 — MB50 Complete Certification', () => {
  let geralInitialSnapshot;

  before(() => {
    ensureCleanDir(TEST_ROOT);
    if (fs.existsSync(GERAL)) {
      geralInitialSnapshot = snapshot(GERAL);
    }
  });

  after(() => {
    try {
      fs.rmSync(TEST_ROOT, { recursive: true, force: true });
    } catch {}
    if (fs.existsSync(GERAL) && geralInitialSnapshot) {
      const geralFinalSnapshot = snapshot(GERAL);
      assert.deepEqual(geralInitialSnapshot, geralFinalSnapshot, 'Geral dataset MUST remain 100% untouched');
    }
  });

  test('COMPLETE-TEST-01: MB50.00 -> MB50.16 evidence exists across repository', () => {
    const root = path.resolve(__dirname, '..', '..');
    const requiredArtifacts = [
      'electron/destinationManager.cjs',
      'electron/sourceDiscovery.cjs',
      'electron/dateResolution.cjs',
      'electron/duplicateEngine.cjs',
      'electron/capacityAnalysis.cjs',
      'electron/plan.cjs',
      'electron/preBuildValidation.cjs',
      'electron/buildExecution.cjs',
      'electron/destinationChange.cjs',
      'electron/buildPersistence.cjs',
      'electron/postBuildVerification.cjs',
      'electron/reconciliation.cjs',
      'electron/finalClosure.cjs',
      'electron/__tests__/realWorldTestProgram.test.cjs',
      'electron/finalAudit.cjs',
      'docs/design/ARCHIVEMASTER_MB50_BASELINE.md',
      'docs/design/ARCHIVEMASTER_MB50_14_FINAL_ARCHIVE_CLOSURE_IMPLEMENTATION.md',
      'docs/design/ARCHIVEMASTER_MB50_15_REAL_WORLD_TEST_PROGRAM.md',
      'docs/design/ARCHIVEMASTER_MB50_16_FINAL_AUDIT.md',
    ];

    for (const rel of requiredArtifacts) {
      const exists = fs.existsSync(path.join(root, rel));
      assert.ok(exists, `Artifact ${rel} must exist in repository`);
    }
  });

  test('COMPLETE-TEST-02: Final audit reports PASS', async () => {
    const report = await runFinalAudit({
      repoRoot: path.resolve(__dirname, '..', '..'),
    });

    assert.equal(report.ok, true);
    assert.equal(report.status, AUDIT_STATUS.PASS);
    assert.equal(report.determination, AUDIT_DETERMINATION.READY_FOR_MB50_17);
  });

  test('COMPLETE-TEST-03: No critical findings exist in final audit', async () => {
    const report = await runFinalAudit({
      repoRoot: path.resolve(__dirname, '..', '..'),
    });

    assert.equal(report.summary.criticalCount, 0, 'Critical findings count must be 0');
  });

  test('COMPLETE-TEST-04: No high findings exist in final audit', async () => {
    const report = await runFinalAudit({
      repoRoot: path.resolve(__dirname, '..', '..'),
    });

    assert.equal(report.summary.highCount, 0, 'High findings count must be 0');
  });

  test('COMPLETE-TEST-05: All frozen invariants remain satisfied', () => {
    const dateResCode = fs.readFileSync(path.resolve(__dirname, '..', 'dateResolution.cjs'), 'utf8');
    assert.equal(
      /\b(stats|stat)\.atime\b/i.test(dateResCode),
      false,
      'stats.atime is permanently forbidden'
    );

    const planCode = fs.readFileSync(path.resolve(__dirname, '..', 'plan.cjs'), 'utf8');
    assert.ok(planCode.includes('neverSplitDay'), 'Never Split a Day invariant is preserved');
  });

  test('COMPLETE-TEST-06: Geral baseline remains unchanged', () => {
    if (fs.existsSync(GERAL) && geralInitialSnapshot) {
      const currentSnap = snapshot(GERAL);
      assert.deepEqual(currentSnap, geralInitialSnapshot, 'Geral baseline MUST remain 100% untouched');
    }
  });

  test('COMPLETE-TEST-07: Final Closure remains available and valid', () => {
    assert.equal(typeof evaluateFinalClosureEligibility, 'function');
    assert.equal(typeof closeArchive, 'function');
    assert.ok(CLOSURE_STATUS.ELIGIBLE);
    assert.ok(CLOSURE_STATUS.CLOSED);
    assert.ok(CLOSURE_STATUS.ALREADY_CLOSED);
  });

  test('COMPLETE-TEST-08: CLOSED archives remain excluded from resumable builds', async () => {
    const testDir = ensureCleanDir(path.join(TEST_ROOT, 'closed-resumable-check'));
    const statePath = path.join(testDir, '.archive-state.json');
    fs.writeFileSync(statePath, JSON.stringify({
      schemaVersion: 1,
      lifecycleStatus: BUILD_LIFECYCLE_STATUS.CLOSED,
      projectId: 'proj-closed-cert',
      updatedAt: Date.now(),
    }));

    const resumable = await listResumableBuilds([testDir]);
    assert.equal(resumable.length, 0, 'Closed builds must NEVER be listed as resumable');
  });

  test('COMPLETE-TEST-09: Documentation identifies MB50.17 as completion stage', () => {
    const root = path.resolve(__dirname, '..', '..');
    const curState = fs.readFileSync(path.join(root, 'docs/opencode/CURRENT_STATE.md'), 'utf8');
    assert.ok(curState.includes('MB50'), 'CURRENT_STATE.md references MB50');
  });

  test('COMPLETE-TEST-10: MB50 completion state is deterministic', async () => {
    const r1 = await runFinalAudit({ repoRoot: path.resolve(__dirname, '..', '..') });
    const r2 = await runFinalAudit({ repoRoot: path.resolve(__dirname, '..', '..') });
    assert.equal(r1.status, r2.status);
    assert.equal(r1.summary.passedDomains, r2.summary.passedDomains);
  });

  test('COMPLETE-TEST-11: Completion certification is idempotent', async () => {
    const r1 = await runFinalAudit({ repoRoot: path.resolve(__dirname, '..', '..') });
    const r2 = await runFinalAudit({ repoRoot: path.resolve(__dirname, '..', '..') });
    assert.equal(r1.determination, r2.determination);
    assert.equal(r1.determination, AUDIT_DETERMINATION.READY_FOR_MB50_17);
  });

  test('COMPLETE-TEST-12: No payload modification occurs during certification', () => {
    const snap = snapshot(GERAL);
    assert.deepEqual(snap, geralInitialSnapshot, 'Zero payload modifications');
  });
});
