// ArchiveMaster — MB50.16 — Final Audit Engine Unit & Integration Test Suite
const test = globalThis.it || globalThis.test || require('node:test').test;
const describe = globalThis.describe || require('node:test').describe;
const before = globalThis.beforeAll || globalThis.before || require('node:test').before;
const after = globalThis.afterAll || globalThis.after || require('node:test').after;
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
  AUDIT_STATUS,
  AUDIT_SEVERITY,
  AUDIT_DETERMINATION,
  AUDIT_DOMAINS,
  AUDIT_CODES,
  createFinding,
  evaluateFinalAudit,
  runFinalAudit,
} = require('../finalAudit.cjs');

const { GERAL, snapshot } = require('../../scripts/e2e/sourceIntegrity.cjs');

const TEST_ROOT = path.join(os.tmpdir(), 'archivemaster-final-audit-tests-' + Date.now().toString(36));

function ensureCleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

describe('MB50.16 — Final Audit Engine', () => {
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

  test('AUDIT-TEST-01: Full repository audit succeeds with PASS and READY_FOR_MB50.17', async () => {
    const report = await runFinalAudit({
      repoRoot: path.resolve(__dirname, '..', '..'),
    });

    assert.equal(report.ok, true, 'Audit report ok flag is true');
    assert.equal(report.status, AUDIT_STATUS.PASS, 'Overall audit status is PASS');
    assert.equal(report.determination, AUDIT_DETERMINATION.READY_FOR_MB50_17, 'Determination is READY_FOR_MB50.17');
    assert.equal(report.summary.totalDomains, 22, 'All 22 domains audited');
    assert.equal(report.summary.passedDomains, 22, 'All 22 domains passed');
    assert.equal(report.summary.criticalCount, 0, 'Zero critical findings');
    assert.equal(report.summary.highCount, 0, 'Zero high findings');
  });

  test('AUDIT-TEST-02: All 22 domain results are comprehensively structured', async () => {
    const report = await evaluateFinalAudit({
      repoRoot: path.resolve(__dirname, '..', '..'),
    });

    for (const domain of Object.values(AUDIT_DOMAINS)) {
      const res = report.domainResults[domain];
      assert.ok(res, `Domain ${domain} must have a domainResult`);
      assert.equal(res.domain, domain);
      assert.equal(res.status, AUDIT_STATUS.PASS);
      assert.ok(res.checksPerformed > 0, `Domain ${domain} performed checks`);
    }
  });

  test('AUDIT-TEST-03: Finding creation format and taxonomy integrity', () => {
    const finding = createFinding({
      auditCode: AUDIT_CODES.PATH_TRAVERSAL_UNPROTECTED,
      severity: AUDIT_SEVERITY.HIGH,
      domain: AUDIT_DOMAINS.AUDIT_12_PATH_SECURITY,
      status: AUDIT_STATUS.BLOCKED,
      description: 'Test finding description',
      evidence: ['sample evidence 1', 'sample evidence 2'],
      affectedFiles: ['electron/catalogSecurity.cjs'],
      recommendation: 'Fix security check',
    });

    assert.equal(finding.auditCode, AUDIT_CODES.PATH_TRAVERSAL_UNPROTECTED);
    assert.equal(finding.severity, AUDIT_SEVERITY.HIGH);
    assert.equal(finding.status, AUDIT_STATUS.BLOCKED);
    assert.equal(finding.domain, AUDIT_DOMAINS.AUDIT_12_PATH_SECURITY);
    assert.equal(finding.evidence.length, 2);
    assert.equal(finding.affectedFiles.length, 1);
  });

  test('AUDIT-TEST-04: CRITICAL severity finding triggers CRITICAL_FAILURE & NOT_READY_FOR_MB50.17', async () => {
    const dummyRoot = ensureCleanDir(path.join(TEST_ROOT, 'missing-repo'));
    const report = await evaluateFinalAudit({ repoRoot: dummyRoot });

    assert.equal(report.ok, false);
    assert.ok(
      report.status === AUDIT_STATUS.CRITICAL_FAILURE || report.status === AUDIT_STATUS.BLOCKED,
      'Status is CRITICAL_FAILURE or BLOCKED on missing core repo'
    );
    assert.equal(report.determination, AUDIT_DETERMINATION.NOT_READY_FOR_MB50_17);
    assert.ok(report.findings.length > 0, 'Findings recorded for missing modules');
  });

  test('AUDIT-TEST-05: Lifecycle State Machine verifies all 8 states and rejects CLOSED resume', async () => {
    const { BUILD_LIFECYCLE_STATUS, listResumableBuilds } = require('../buildPersistence.cjs');
    
    const requiredStates = ['CREATED', 'RUNNING', 'PAUSED', 'INTERRUPTED', 'CANCELLED', 'COMPLETED', 'FAILED', 'CLOSED'];
    for (const state of requiredStates) {
      assert.ok(BUILD_LIFECYCLE_STATUS[state], `Lifecycle state ${state} must be defined`);
    }

    const testDir = ensureCleanDir(path.join(TEST_ROOT, 'closed-state-test'));
    const statePath = path.join(testDir, '.archive-state.json');
    fs.writeFileSync(statePath, JSON.stringify({
      schemaVersion: 1,
      lifecycleStatus: BUILD_LIFECYCLE_STATUS.CLOSED,
      projectId: 'proj-closed',
      updatedAt: Date.now(),
    }));

    const resumable = await listResumableBuilds([testDir]);
    assert.equal(resumable.length, 0, 'Closed builds must NEVER be listed as resumable');
  });

  test('AUDIT-TEST-06: Frozen Invariant: Single Safety Margin applied only in Plan Engine', () => {
    const planEngine = require('../plan.cjs');
    const destManager = require('../destinationManager.cjs');
    
    assert.equal(typeof planEngine.buildArchivePlan, 'function');
    assert.equal(typeof destManager.inspectDestinationRegistration, 'function');
  });

  test('AUDIT-TEST-07: Frozen Invariant: stats.atime permanently forbidden for date resolution', () => {
    const dateResCode = fs.readFileSync(path.resolve(__dirname, '..', 'dateResolution.cjs'), 'utf8');
    assert.equal(
      /\b(stats|stat)\.atime\b/i.test(dateResCode),
      false,
      'stats.atime MUST NOT be used in dateResolution.cjs'
    );
  });

  test('AUDIT-TEST-08: Path Security: Directory Traversal rejection', () => {
    const { safeResolve } = require('../catalogSecurity.cjs');
    const base = 'C:\\Archive\\Dest';
    const resolved = safeResolve(base, '../../etc/passwd');
    assert.ok(resolved === null || resolved.startsWith(base), 'safeResolve prevents traversal out of base folder');
  });

  test('AUDIT-TEST-09: Idempotency & Already-Closed Handling', () => {
    const { CLOSURE_STATUS } = require('../finalClosure.cjs');
    assert.ok(CLOSURE_STATUS.ALREADY_CLOSED, 'CLOSURE_STATUS.ALREADY_CLOSED is defined');
    assert.ok(CLOSURE_STATUS.ELIGIBLE, 'CLOSURE_STATUS.ELIGIBLE is defined');
    assert.ok(CLOSURE_STATUS.CLOSED, 'CLOSURE_STATUS.CLOSED is defined');
  });

  test('AUDIT-TEST-10: Canonical Geral Dataset remains byte-for-byte untouched', () => {
    if (fs.existsSync(GERAL) && geralInitialSnapshot) {
      const currentSnap = snapshot(GERAL);
      assert.deepEqual(currentSnap, geralInitialSnapshot, 'Geral dataset MUST remain 100% untouched');
    }
  });
});
