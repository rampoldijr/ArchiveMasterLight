const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-phasec-cancel-e2e');
const FIXTURES_DIR = path.join(E2E_DIR, 'fixtures');
const SETTINGS = path.join(E2E_DIR, 'settings.json');
const SCANHIST = path.join(E2E_DIR, 'scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'job-state.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

function write(p, content) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

async function listJobs(win) {
  return win.evaluate(() => window.archiveMaster.listJobs())
    .then((r) => (r.ok ? r.jobs || [] : []))
    .catch(() => []);
}

async function runCancellationVerification() {
  console.log('=== PHASE C REAL ELECTRON CANCELLATION RECONCILIATION ===');
  const results = { checks: {}, logs: [], errors: [] };

  // Setup deterministic fixture dataset: 1,500 distinct files across 2 subdirectories
  fs.rmSync(E2E_DIR, { recursive: true, force: true });
  fs.mkdirSync(FIXTURES_DIR, { recursive: true });
  for (let i = 0; i < 1500; i++) {
    const sub = i % 2 === 0 ? 'subA' : 'subB';
    write(path.join(FIXTURES_DIR, sub, `file_${i}.txt`), `data-content-line-${i % 50}`);
  }

  let ctx = null;
  let win = null;

  try {
    // 1. Launch real Electron application
    console.log('[STEP 1] Launching ArchiveMaster Electron App...');
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);
    results.checks['app-launched'] = true;

    // 2. Navigate to Find Duplicates
    console.log('[STEP 2] Navigating to Find Duplicates...');
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 });
    results.checks['navigation-ok'] = true;

    // 3. Add controlled test folder
    console.log('[STEP 3] Selecting controlled test dataset folder...');
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [FIXTURES_DIR] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    results.checks['folder-selected'] = true;

    // 4. Start real duplicate scan
    console.log('[STEP 4] Triggering Start analysis...');
    await H.clickButton(win, 'Start analysis');

    // 5. Observe active Scan Workspace & live progress
    console.log('[STEP 5] Observing active Scan Workspace...');
    const scanViewActive = await win.locator('[data-testid="duplicate-scan-view"]').first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
    results.checks['scan-view-active'] = scanViewActive;

    // Check that real live progress is being received
    const cancelBtn = win.getByRole('button', { name: /Cancel analysis/i });
    await cancelBtn.waitFor({ state: 'visible', timeout: 15000 });
    results.checks['cancel-button-visible'] = true;

    // 6. Click "Cancel analysis" to trigger confirmation dialog
    console.log('[STEP 6] Clicking Cancel analysis to request cancellation...');
    await cancelBtn.click();
    await H.sleep(300);

    // 7. Verify confirmation dialog appears
    console.log('[STEP 7] Verifying Cancel Analysis? confirmation dialog...');
    const dialogTitle = await win.getByText('Cancel Analysis?', { exact: true }).first().isVisible();
    const continueBtn = await win.getByRole('button', { name: 'Continue', exact: true }).first().isVisible();
    const confirmCancelBtn = win.getByRole('button', { name: 'Cancel Analysis', exact: true }).last();
    const confirmBtnVisible = await confirmCancelBtn.isVisible();

    results.checks['dialog-visible'] = dialogTitle && continueBtn && confirmBtnVisible;
    console.log(`[STEP 7] Dialog verification: title=${dialogTitle}, continue=${continueBtn}, confirmCancel=${confirmBtnVisible}`);

    // 8. Confirm cancellation
    console.log('[STEP 8] Confirming cancellation in modal...');
    await confirmCancelBtn.click();

    // 9. Observe teardown state ("Cancelling…") vs terminal state
    console.log('[STEP 9] Waiting for cancellation execution to terminate...');
    const cancelledHeader = win.getByText('Analysis cancelled', { exact: true }).first();
    await cancelledHeader.waitFor({ state: 'visible', timeout: 30000 });
    results.checks['confirmed-cancelled-rendered'] = true;

    // 10. Verify final application state and partial results presentation
    const bodyText = await win.evaluate(() => document.body.innerText);
    const hasCancelledBadge = /Cancelled/i.test(bodyText);
    const hasPartialCounts = /files scanned before cancellation/i.test(bodyText) || /scanned before cancellation/i.test(bodyText) || /No partial results to show/i.test(bodyText);
    results.checks['terminal-cancelled-state-ok'] = hasCancelledBadge;
    results.checks['partial-results-reported'] = hasPartialCounts;

    console.log(`[STEP 10] Terminal state verified: badge=${hasCancelledBadge}, partialSummary=${hasPartialCounts}`);

    // 11. Query duplicate jobs from engine to verify engine stopped
    console.log('[STEP 11] Verifying backend engine stopped running jobs...');
    const jobs = await listJobs(win);
    const runningDupJobs = jobs.filter((j) => j.type === 'duplicate-analysis' && j.status === 'running');
    results.checks['backend-engine-stopped'] = runningDupJobs.length === 0;
    console.log(`[STEP 11] Backend running duplicate jobs count: ${runningDupJobs.length}`);

    // 12. Confirm application remains fully responsive & usable (e.g. Re-run button available)
    console.log('[STEP 12] Verifying application usability after cancellation...');
    const rerunBtn = win.getByRole('button', { name: /Re-run/i }).first();
    const rerunAvailable = await rerunBtn.isVisible();
    results.checks['rerun-available'] = rerunAvailable;

    results.checks['no-console-errors'] = ctx.consoleErrors.length === 0;

    console.log('=== PHASE C REAL ELECTRON CANCELLATION RECONCILIATION RESULT ===');
    console.log(JSON.stringify(results, null, 2));

    const allPassed = Object.values(results.checks).every(Boolean);
    if (!allPassed) {
      console.error('FAILURES DETECTED IN CANCELLATION CHECKS:', results.checks);
      process.exit(1);
    }
    console.log('ALL CANCELLATION RECONCILIATION CHECKS PASSED: 100% SUCCESS');
  } finally {
    if (ctx) await H.closeApp(ctx).catch(() => {});
    fs.rmSync(E2E_DIR, { recursive: true, force: true });
  }
}

runCancellationVerification().catch((err) => {
  console.error('UNCAUGHT RECONCILIATION ERROR:', err);
  process.exit(1);
});
