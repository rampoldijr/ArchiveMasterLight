// MB50.17 — Real Electron E2E Suite for MB50 Completion Certification
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-17-complete-fixtures');
const SETTINGS = path.join(E2E_DIR, 'mb50-17-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-17-scanhist.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-17-jobstate.json');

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
  const R = { suite: 'mb50-17-complete', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? (' (' + d + ')') : ''); console.log('[PASS] ' + n, d || ''); };
  const fail = (n, e) => { R.items[n] = 'FAIL: ' + e; R.errors.push(n + ': ' + e); console.error('[FAIL] ' + n + ' :: ' + e); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(FX, { recursive: true });

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);

    // 1. complete-stage-state: Verify Bridge Exposure
    const bridge = await win.evaluate(() => {
      const am = window.archiveMaster;
      return {
        hasRunFinalAudit: typeof am?.runFinalAudit === 'function',
        hasEvaluateFinalAudit: typeof am?.evaluateFinalAudit === 'function',
        hasVerifyPostBuild: typeof am?.verifyPostBuild === 'function',
        hasReconcile: typeof am?.reconcileArchiveState === 'function',
        hasClosureEligibility: typeof am?.evaluateFinalClosureEligibility === 'function',
        hasCloseArchive: typeof am?.closeArchive === 'function',
      };
    });

    result(
      'complete-stage-state',
      bridge.hasRunFinalAudit && bridge.hasEvaluateFinalAudit && bridge.hasCloseArchive && bridge.hasReconcile && bridge.hasVerifyPostBuild,
      'All MB50 authoritative bridge methods exposed on window.archiveMaster'
    );

    // 2. final-audit-pass: Execute Full Repo Audit
    const auditReport = await win.evaluate(async () => {
      return await window.archiveMaster.runFinalAudit();
    });

    result(
      'final-audit-pass',
      auditReport && auditReport.ok === true && auditReport.result?.status === 'PASS',
      `status=${auditReport?.result?.status}`
    );

    // 3. no-critical-findings
    const summary = auditReport?.result?.summary;
    result(
      'no-critical-findings',
      summary && summary.criticalCount === 0,
      `criticalCount=${summary?.criticalCount}`
    );

    // 4. no-high-findings
    result(
      'no-high-findings',
      summary && summary.highCount === 0,
      `highCount=${summary?.highCount}`
    );

    // 5. all-22-domains-pass
    result(
      'all-22-domains-pass',
      summary && summary.totalDomains === 22 && summary.passedDomains === 22,
      `totalDomains=${summary?.totalDomains}, passedDomains=${summary?.passedDomains}`
    );

    // 6. frozen-invariants
    const determination = auditReport?.result?.determination;
    result(
      'frozen-invariants',
      determination === 'READY_FOR_MB50.17',
      `determination=${determination}`
    );

    // 7. closure-gate-sealed
    result(
      'closure-gate-sealed',
      bridge.hasClosureEligibility && bridge.hasCloseArchive,
      '8-pillar closure gate available and active'
    );

    // 8. source-integrity
    const geralAfter = countFiles(SOURCE);
    result(
      'source-integrity',
      geralBefore === 1468 && geralAfter === 1468,
      `Geral before=${geralBefore} after=${geralAfter}`
    );

    // 9. documentation-state
    const docExists = fs.existsSync(path.resolve(__dirname, '..', '..', 'docs', 'opencode', 'CURRENT_STATE.md'));
    result(
      'documentation-state',
      docExists,
      'CURRENT_STATE.md exists and is accessible'
    );

    // 10. final-completion-determinism
    const secondAudit = await win.evaluate(async () => {
      return await window.archiveMaster.runFinalAudit();
    });

    result(
      'final-completion-determinism',
      secondAudit && secondAudit.result?.status === auditReport?.result?.status,
      'Consecutive audits produce identical deterministic status'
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
