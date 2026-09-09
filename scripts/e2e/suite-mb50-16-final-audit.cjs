// MB50.16 — Real Electron E2E Suite for Final Audit Engine
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-16-final-audit-fixtures');
const SETTINGS = path.join(E2E_DIR, 'mb50-16-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-16-scanhist.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-16-jobstate.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

function countFiles(dir) {
  let n = 0;
  if (!fs.existsSync(dir)) return 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(d, e.name));
      else n += 1;
    }
  };
  walk(dir);
  return n;
}

async function main() {
  const R = { suite: 'mb50-16-final-audit', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? (' (' + d + ')') : ''); console.log('[PASS] ' + n, d || ''); };
  const fail = (n, e) => { R.items[n] = 'FAIL: ' + e; R.errors.push(n + ': ' + e); console.error('[FAIL] ' + n + ' :: ' + e); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(FX, { recursive: true });

  const emptyMockDir = path.join(FX, 'empty-mock-repo');
  fs.mkdirSync(emptyMockDir, { recursive: true });

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);

    // 1. Verify Bridge Exposure
    const bridgeMethods = await win.evaluate(() => {
      const am = window.archiveMaster;
      return {
        hasRunFinalAudit: typeof am?.runFinalAudit === 'function',
        hasEvaluateFinalAudit: typeof am?.evaluateFinalAudit === 'function',
        hasVerifyPostBuild: typeof am?.verifyPostBuild === 'function',
        hasReconcile: typeof am?.reconcileArchiveState === 'function',
        hasClosure: typeof am?.closeArchive === 'function',
      };
    });

    result(
      'final-audit-bridge-exposure',
      bridgeMethods.hasRunFinalAudit && bridgeMethods.hasEvaluateFinalAudit && bridgeMethods.hasClosure,
      'runFinalAudit, evaluateFinalAudit, and MB50 bridge methods exposed'
    );

    // 2. Execute Full Repository Final Audit via Electron IPC
    const auditReport = await win.evaluate(async () => {
      return await window.archiveMaster.runFinalAudit();
    });

    result(
      'final-audit-execute-full-repo-pass',
      auditReport && auditReport.ok === true && auditReport.result?.status === 'PASS' && auditReport.result?.determination === 'READY_FOR_MB50.17',
      `status=${auditReport?.result?.status}, determination=${auditReport?.result?.determination}`
    );

    // 3. Verify all 22 Domains Audited and Passed
    const summary = auditReport?.result?.summary;
    result(
      'final-audit-22-domains-passed',
      summary && summary.totalDomains === 22 && summary.passedDomains === 22 && summary.criticalCount === 0 && summary.highCount === 0,
      `totalDomains=${summary?.totalDomains}, passedDomains=${summary?.passedDomains}, critical=${summary?.criticalCount}, high=${summary?.highCount}`
    );

    // 4. Verify Negative Condition: Missing Repository yields NOT_READY_FOR_MB50.17
    const negativeAuditReport = await win.evaluate(async (mockPath) => {
      return await window.archiveMaster.evaluateFinalAudit({ repoRoot: mockPath });
    }, emptyMockDir);

    result(
      'final-audit-negative-blocked',
      negativeAuditReport && negativeAuditReport.ok === true && (negativeAuditReport.result?.status === 'BLOCKED' || negativeAuditReport.result?.status === 'CRITICAL_FAILURE') && negativeAuditReport.result?.determination === 'NOT_READY_FOR_MB50.17',
      `status=${negativeAuditReport?.result?.status}, determination=${negativeAuditReport?.result?.determination}`
    );

    // 5. Verify Canonical Geral Dataset Remains Untouched
    const geralAfter = countFiles(SOURCE);
    result(
      'geral-dataset-untouched',
      geralBefore === 1468 && geralAfter === 1468,
      `Geral before=${geralBefore} after=${geralAfter}`
    );

  } catch (err) {
    fail('fatal-e2e-error', err instanceof Error ? (err.stack || err.message) : String(err));
  } finally {
    if (ctx) {
      try { await ctx.app.close(); } catch {}
    }
    fs.rmSync(FX, { recursive: true, force: true });
    fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  }

  console.log(JSON.stringify(R, null, 2));
  if (R.errors.length > 0) process.exit(1);
}

main();
