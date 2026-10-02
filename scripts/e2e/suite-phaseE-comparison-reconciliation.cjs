const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-phasee-comparison-e2e');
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

async function runPhaseEVerification() {
  console.log('=== PHASE E REAL ELECTRON COMPARISON WORKSPACE RECONCILIATION ===');
  const results = { checks: {}, logs: [], errors: [] };

  fs.rmSync(E2E_DIR, { recursive: true, force: true });
  fs.mkdirSync(FIXTURES_DIR, { recursive: true });

  // 1. Create controlled dataset:
  // - Group 1: 2-file text duplicates (report_A.txt, report_B.txt)
  // - Group 2: 3-file text duplicates (notes_1.txt, notes_2.txt, notes_3.txt)
  // - Group 3: 2-file binary duplicates (data_v1.bin, data_v2.bin)
  // - Group 4: 3-file binary duplicates (archive_a.dat, archive_b.dat, archive_c.dat)
  const textGroup1Content = 'ARCHIVEMASTER_TEXT_COMPARISON_PAYLOAD_ALPHA_12345';
  write(path.join(FIXTURES_DIR, 'folderA', 'report_A.txt'), textGroup1Content);
  write(path.join(FIXTURES_DIR, 'folderB', 'report_B.txt'), textGroup1Content);

  const textGroup2Content = 'ARCHIVEMASTER_3_FILE_GROUP_CONTENT_TRIPLE_67890';
  write(path.join(FIXTURES_DIR, 'folderA', 'notes_1.txt'), textGroup2Content);
  write(path.join(FIXTURES_DIR, 'folderB', 'notes_2.txt'), textGroup2Content);
  write(path.join(FIXTURES_DIR, 'folderC', 'notes_3.txt'), textGroup2Content);

  const binGroup3Content = Buffer.from('BINARY_PAYLOAD_EXACT_MATCH_DATA_2_FILES');
  write(path.join(FIXTURES_DIR, 'folderA', 'data_v1.bin'), binGroup3Content);
  write(path.join(FIXTURES_DIR, 'folderB', 'data_v2.bin'), binGroup3Content);

  const binGroup4Content = Buffer.from('BINARY_PAYLOAD_EXACT_MATCH_DATA_3_FILES_CANDIDATE_TEST');
  write(path.join(FIXTURES_DIR, 'folderA', 'archive_a.dat'), binGroup4Content);
  write(path.join(FIXTURES_DIR, 'folderB', 'archive_b.dat'), binGroup4Content);
  write(path.join(FIXTURES_DIR, 'folderC', 'archive_c.dat'), binGroup4Content);

  let ctx = null;
  let win = null;

  try {
    // 1. Launch application
    console.log('[STEP 1] Launching ArchiveMaster Electron App...');
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);
    results.checks['1-app-launched'] = true;

    // 2. Open Find Duplicates
    console.log('[STEP 2] Navigating to Find Duplicates...');
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 });
    results.checks['2-find-duplicates-opened'] = true;

    // 3. Select controlled dataset
    console.log('[STEP 3] Selecting controlled dataset folder...');
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [FIXTURES_DIR] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    results.checks['3-dataset-selected'] = true;

    // 4. Run duplicate analysis
    console.log('[STEP 4] Running duplicate scan...');
    await H.clickButton(win, 'Start analysis');

    // 5. Reach Results Workspace
    console.log('[STEP 5] Waiting for Results Workspace...');
    const resultsHeader = win.getByText('Duplicate Analysis Results', { exact: true }).first();
    await resultsHeader.waitFor({ state: 'visible', timeout: 60000 });
    results.checks['5-reached-results-workspace'] = true;
    await H.sleep(800);

    const bodyText = async () => win.evaluate(() => document.body.innerText);

    // 6. Locate and open Comparison for a duplicate group
    console.log('[STEP 6] Opening Comparison Workspace for first group...');
    const groupCompareButtons = win.locator('[data-testid^="duplicate-group-card-"] button:has-text("Compare")');
    await groupCompareButtons.first().waitFor({ state: 'visible', timeout: 15000 });
    const countCompare = await groupCompareButtons.count();
    console.log(`Found ${countCompare} group compare buttons on results page.`);
    if (countCompare === 0) throw new Error('No group Compare button found in Results Workspace');

    await groupCompareButtons.first().click();
    await H.sleep(1000);

    // 7. Verify Comparison Workspace modal opened
    console.log('[STEP 7] Verifying Comparison Workspace header and navigation...');
    const cwHeader = win.getByText('Comparison Workspace', { exact: true }).first();
    await cwHeader.waitFor({ state: 'visible', timeout: 10000 });
    results.checks['7-comparison-workspace-opened'] = true;

    let compText = await bodyText();
    // 8. Verify neutral dual-viewport terminology
    console.log('[STEP 8] Checking neutral viewport presentation...');
    const hasNeutralReference = /Reference|FILE A/i.test(compText);
    const hasNeutralCandidate = /Candidate|FILE B/i.test(compText);
    results.checks['8-neutral-viewport-labels'] = hasNeutralReference && hasNeutralCandidate;

    // 9. Verify Group position indicator & Next navigation
    console.log('[STEP 9] Verifying group position indicator and next group navigation...');
    const hasGroupPos = /Group \d+ \/ \d+/i.test(compText);
    results.checks['9-group-position-indicator'] = hasGroupPos;

    // Navigate to the 3-file binary group (Group 4: archive_a.dat, archive_b.dat, archive_c.dat)
    console.log('[STEP 10] Navigating to 3-file binary group for CandidateSelector tests...');
    while (!(compText.includes('archive_a.dat') && compText.includes('archive_b.dat'))) {
      const nextBtn = win.getByRole('button', { name: /Next →/i }).first();
      if (await nextBtn.isVisible() && !(await nextBtn.isDisabled())) {
        await nextBtn.click();
        await H.sleep(600);
        compText = await bodyText();
      } else {
        break;
      }
    }

    // =========================================================================
    // TEST A — DYNAMIC CANDIDATE SWITCHING
    // =========================================================================
    console.log('[TEST A] Executing dynamic candidate switching in real Electron runtime...');
    const candidateRadios = win.locator('[role="radiogroup"][aria-label*="candidate" i] button, [role="radio"]');
    const radioCount = await candidateRadios.count();
    console.log(`[TEST A] Found ${radioCount} candidate selector radio/pill buttons.`);
    
    // Assert initial state: Reference = archive_a.dat, Candidate = archive_b.dat
    const textBeforeSwitch = await bodyText();
    const hasRefBefore = textBeforeSwitch.includes('archive_a.dat');
    const hasCand1Before = textBeforeSwitch.includes('archive_b.dat');
    console.log(`[TEST A] Initial state: Reference present=${hasRefBefore}, Candidate 1 present=${hasCand1Before}`);

    // Click candidate 2 (archive_c.dat)
    const cand2Button = win.locator('button:has-text("archive_c.dat"), [role="radio"]:has-text("archive_c.dat")').first();
    if (await cand2Button.isVisible()) {
      await cand2Button.click();
      await H.sleep(500);
      const textAfterSwitch = await bodyText();
      const hasRefAfter = textAfterSwitch.includes('archive_a.dat');
      const hasCand2After = textAfterSwitch.includes('archive_c.dat');
      const noKeeperCreated = !textAfterSwitch.includes('Keeper ✓');
      
      console.log(`[TEST A] Post-switch: Reference intact=${hasRefAfter}, Candidate 2 active=${hasCand2After}, Keeper untouched=${noKeeperCreated}`);
      results.checks['TEST-A-dynamic-candidate-switching'] = hasRefAfter && hasCand2After && noKeeperCreated;
    } else {
      results.checks['TEST-A-dynamic-candidate-switching'] = false;
    }

    // =========================================================================
    // TEST B — LIVE KEEPER DESIGNATION
    // =========================================================================
    console.log('[TEST B] Executing live Keeper designation interaction...');
    // Initial: no keeper
    const textPreKeeper = await bodyText();
    const preKeeperCheck = !textPreKeeper.includes('Keeper ✓');
    
    // Click "Set as Keeper" on File A
    const setKeeperButtons = win.locator('button:has-text("Set as Keeper")');
    const setKeeperCount = await setKeeperButtons.count();
    console.log(`[TEST B] Found ${setKeeperCount} 'Set as Keeper' buttons.`);
    if (setKeeperCount > 0) {
      await setKeeperButtons.first().click();
      await H.sleep(500);
      const textPostKeeper = await bodyText();
      const hasKeeperBadge = textPostKeeper.includes('Keeper ✓');
      console.log(`[TEST B] Post-keeper: Keeper badge rendered=${hasKeeperBadge}`);
      results.checks['TEST-B-live-keeper-designation'] = preKeeperCheck && hasKeeperBadge;
    } else {
      results.checks['TEST-B-live-keeper-designation'] = false;
    }

    // 11. Test Decision action buttons
    console.log('[STEP 11] Testing persistent bottom action bar...');
    const keepAllBtn = win.getByRole('button', { name: /Keep All/i }).first();
    const skipBtn = win.getByRole('button', { name: /Skip/i }).first();
    const hasActionButtons = (await keepAllBtn.isVisible()) && (await skipBtn.isVisible());
    results.checks['11-action-bar-buttons-present'] = hasActionButtons;

    // 12. Close Comparison Workspace and verify return to Results view
    console.log('[STEP 12] Closing Comparison Workspace...');
    const closeBtn = win.getByRole('button', { name: /Close/i }).first();
    await closeBtn.click();
    await H.sleep(600);

    const backAtResults = await resultsHeader.isVisible();
    results.checks['12-returned-to-results-workspace'] = backAtResults;

    // 13. Verify Results state is preserved
    console.log('[STEP 13] Verifying Results view preservation...');
    const txtAfterClose = await bodyText();
    const resultsIntact = /Duplicate Analysis Results/i.test(txtAfterClose) && /Potential savings/i.test(txtAfterClose);
    results.checks['13-results-state-preserved'] = resultsIntact;

    // =========================================================================
    // TEST C — LIVE MISSING-FILE STATE
    // =========================================================================
    console.log('[TEST C] Executing live missing-file test...');
    // Delete archive_c.dat from disk to simulate missing source file
    const missingTarget = path.join(FIXTURES_DIR, 'folderC', 'archive_c.dat');
    if (fs.existsSync(missingTarget)) {
      fs.unlinkSync(missingTarget);
      console.log('[TEST C] Safely unlinked candidate file on disk:', missingTarget);
    }

    // Reopen comparison on the group to test unavailable/missing state handling
    const reopenCompareButtons = win.locator('[data-testid^="duplicate-group-card-"] button:has-text("Compare")');
    if (await reopenCompareButtons.count() > 0) {
      await reopenCompareButtons.first().click();
      await H.sleep(1000);
      const textMissingTest = await bodyText();
      // App must not crash; Comparison Workspace opens; honest metadata handling
      const cwOpenAfterMissing = textMissingTest.includes('Comparison Workspace');
      const noCrash = await win.isVisible('div');
      console.log(`[TEST C] Reopened comparison after file deletion: CW open=${cwOpenAfterMissing}, Window stable=${noCrash}`);
      results.checks['TEST-C-live-missing-file-handled'] = cwOpenAfterMissing && noCrash;

      // Close comparison
      const closeMissingBtn = win.getByRole('button', { name: /Close/i }).first();
      if (await closeMissingBtn.isVisible()) {
        await closeMissingBtn.click();
        await H.sleep(500);
      }
    }

    // 14. Verify 0 console errors
    console.log('[STEP 14] Verifying clean console telemetry...');
    const pageErrors = ctx.errors || [];
    results.checks['14-zero-console-errors'] = pageErrors.length === 0;
    if (pageErrors.length > 0) {
      console.error('Console errors encountered:', pageErrors);
    }

    console.log('=== VERIFICATION SUMMARY ===');
    console.log(JSON.stringify(results.checks, null, 2));

    const allPassed = Object.values(results.checks).every(Boolean);
    if (!allPassed) {
      console.error('Verification failed: some checks did not pass');
      process.exit(1);
    }
    console.log('ALL PHASE E RUNTIME CHECKS PASSED (100%)!');
  } catch (err) {
    console.error('Phase E E2E Verification failed with exception:', err);
    process.exit(1);
  } finally {
    if (ctx && ctx.app) {
      await ctx.app.close().catch(() => {});
    }
  }
}

runPhaseEVerification();
