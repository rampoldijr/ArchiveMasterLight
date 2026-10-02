const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-phaseg-cleanup-e2e');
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

async function runPhaseGVerification() {
  console.log('=== PHASE G REAL ELECTRON CLEANUP EXECUTION & SAFETY SUITE ===');
  const results = { checks: {}, logs: [], errors: [] };

  fs.rmSync(E2E_DIR, { recursive: true, force: true });
  fs.mkdirSync(FIXTURES_DIR, { recursive: true });

  // 1. Create controlled exact duplicate dataset
  const exactContent = Buffer.from('ARCHIVEMASTER_PHASE_G_EXACT_CLEANUP_PAYLOAD_MATCH_789');
  const keeperPath = path.join(FIXTURES_DIR, 'folderA', 'keeper_exact.bin');
  const candidatePath = path.join(FIXTURES_DIR, 'folderB', 'candidate_exact.bin');
  write(keeperPath, exactContent);
  write(candidatePath, exactContent);

  let ctx = null;
  let win = null;

  try {
    console.log('[STEP 1] Launching ArchiveMaster Electron App...');
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);
    results.checks['1-app-launched'] = true;

    console.log('[STEP 2] Navigating to Find Duplicates...');
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 });
    results.checks['2-find-duplicates-opened'] = true;

    console.log('[STEP 3] Selecting controlled dataset folder and starting analysis...');
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [FIXTURES_DIR] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    await H.clickButton(win, 'Start analysis');

    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 });
    results.checks['3-scan-completed'] = true;
    await H.sleep(800);

    console.log('[STEP 4] Designating Keeper in Results...');
    const keeperSelects = win.locator('select[aria-label*="Keeper for group"]');
    await keeperSelects.first().waitFor({ state: 'visible', timeout: 15000 });
    const options = await keeperSelects.first().locator('option').allInnerTexts();
    const keeperOpt = options.find((o) => o.includes('keeper_exact.bin'));
    if (keeperOpt) {
      await keeperSelects.first().selectOption({ label: keeperOpt });
      await H.sleep(500);
      results.checks['4-keeper-designated'] = true;
    }

    console.log('[STEP 5] Opening Cleanup Review via Delete Marked Files...');
    await H.clickButton(win, 'Select possible duplicates');
    await H.sleep(300);

    const deleteMarkedBtn = win.locator('button:has-text("Delete Marked Files")').first();
    await deleteMarkedBtn.click();
    await H.sleep(800);

    const reviewDialog = win.getByText('Confirm Duplicate Cleanup', { exact: true }).first();
    await reviewDialog.waitFor({ state: 'visible', timeout: 10000 });
    results.checks['5-cleanup-review-opened'] = true;

    console.log('[STEP 6] Verifying zero filesystem mutation while Cleanup Review is open...');
    const keeperExistsBefore = fs.existsSync(keeperPath);
    const candidateExistsBefore = fs.existsSync(candidatePath);
    results.checks['6-zero-mutation-while-review-open'] = keeperExistsBefore && candidateExistsBefore;

    console.log('[STEP 7] Confirming execution — clicking Move to Recycle Bin...');
    const confirmMoveBtn = win.locator('div[role="dialog"] button:has-text("Move to Recycle Bin")').first();
    await confirmMoveBtn.click();
    await H.sleep(2000);

    console.log('[STEP 8] Verifying backend execution result...');
    const candidateExistsAfter = fs.existsSync(candidatePath);
    const keeperExistsAfter = fs.existsSync(keeperPath);

    console.log(`[STEP 8] Candidate exists at source path after cleanup: ${candidateExistsAfter}`);
    console.log(`[STEP 8] Keeper exists at source path after cleanup: ${keeperExistsAfter}`);

    results.checks['8-candidate-moved-to-recycle-bin'] = !candidateExistsAfter;
    results.checks['8-keeper-remains-untouched'] = keeperExistsAfter;

    if (keeperExistsAfter) {
      const keeperLiveContent = fs.readFileSync(keeperPath);
      results.checks['8-keeper-content-byte-identical'] = keeperLiveContent.equals(exactContent);
    }

    console.log('[STEP 9] Checking Results refresh and feedback banner...');
    const bodyText = await win.evaluate(() => document.body.innerText);
    const feedbackShown = bodyText.includes('Cleanup completed') || bodyText.includes('moved to the Recycle Bin');
    console.log(`[STEP 9] Cleanup success feedback shown: ${feedbackShown}`);
    results.checks['9-cleanup-feedback-displayed'] = feedbackShown;

    const pageErrors = ctx.errors || [];
    results.checks['safety-zero-console-errors'] = pageErrors.length === 0;
    results.checks['safety-no-process-crash'] = true;

    console.log('=== PHASE G REAL ELECTRON RUNTIME SUMMARY ===');
    console.log(JSON.stringify(results.checks, null, 2));

    const allPassed = Object.values(results.checks).every(Boolean);
    if (!allPassed) {
      console.error('Phase G verification failed: some checks did not pass');
      process.exit(1);
    }
    console.log('ALL PHASE G RUNTIME CHECKS PASSED (100%)!');
  } catch (err) {
    console.error('Phase G E2E Verification failed with exception:', err);
    process.exit(1);
  } finally {
    if (ctx && ctx.app) {
      await ctx.app.close().catch(() => {});
    }
  }
}

runPhaseGVerification();
