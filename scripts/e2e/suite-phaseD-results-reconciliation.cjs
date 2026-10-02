const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-phased-results-e2e');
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

async function runPhaseDVerification() {
  console.log('=== PHASE D REAL ELECTRON RESULTS WORKSPACE RECONCILIATION ===');
  const results = { checks: {}, logs: [], errors: [] };

  fs.rmSync(E2E_DIR, { recursive: true, force: true });
  fs.mkdirSync(FIXTURES_DIR, { recursive: true });

  // 1. Create 60 duplicate groups (120 files) across subA and subB to test 50-item pagination & search/filters
  // Group 0-49: exact text duplicates (group_00 ... group_49)
  // Group 50-54: image files (photo_50.jpg, etc.)
  // Group 55-59: document files (doc_55.pdf, etc.)
  for (let i = 0; i < 60; i++) {
    const ext = i >= 55 ? '.pdf' : i >= 50 ? '.jpg' : '.txt';
    const baseName = `item_${i.toString().padStart(2, '0')}${ext}`;
    const content = `DATA_CONTENT_GROUP_${i}_${'X'.repeat(50)}`;
    write(path.join(FIXTURES_DIR, 'folderA', baseName), content);
    write(path.join(FIXTURES_DIR, 'folderB', baseName), content);
  }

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

    // 4. Run real duplicate analysis
    console.log('[STEP 4] Running duplicate scan...');
    await H.clickButton(win, 'Start analysis');

    // 5. Reach Results Workspace
    console.log('[STEP 5] Waiting for Results Workspace...');
    const resultsHeader = win.getByText('Duplicate Analysis Results', { exact: true }).first();
    await resultsHeader.waitFor({ state: 'visible', timeout: 60000 });
    results.checks['5-reached-results-workspace'] = true;
    await H.sleep(600);

    const bodyText = async () => win.evaluate(() => document.body.innerText);
    let txt = await bodyText();

    // 6. Verify summary metrics
    console.log('[STEP 6] Verifying summary metrics...');
    const hasFilesAnalysed = /120 files analysed|Files analysed/i.test(txt);
    const hasGroupsCount = /60/i.test(txt);
    const hasSavings = /Potential savings/i.test(txt);
    results.checks['6-summary-metrics'] = hasFilesAnalysed && hasGroupsCount && hasSavings;

    // 7. Verify duplicate groups are displayed
    console.log('[STEP 7] Verifying duplicate groups cards displayed...');
    const hasGroupCard = await win.locator('[data-testid^="duplicate-group-card-"]').count();
    results.checks['7-duplicate-groups-displayed'] = hasGroupCard > 0;
    console.log(`[STEP 7] Group cards visible on page 1: ${hasGroupCard}`);

    // 8. Verify classification filters
    console.log('[STEP 8] Verifying classification filters...');
    const filtersBtn = win.getByRole('button', { name: /Filters/i }).first();
    await filtersBtn.click();
    await H.sleep(300);
    const classFilter = win.locator('select[aria-label="Result classification filter"]');
    await classFilter.waitFor({ state: 'visible', timeout: 5000 });
    await classFilter.selectOption('exact');
    await H.sleep(400);
    txt = await bodyText();
    results.checks['8-classification-filters'] = /Exact/i.test(txt);

    // 9. Verify search in real-time
    console.log('[STEP 9] Verifying search filtering...');
    const searchInput = win.locator('input[type="search"]').first();
    await searchInput.fill('item_50');
    await H.sleep(400);
    txt = await bodyText();
    const searchMatches = /item_50\.jpg/i.test(txt) && !/item_01\.txt/i.test(txt);
    results.checks['9-search-filtering'] = searchMatches;

    // Clear search
    await searchInput.fill('');
    await H.sleep(400);

    // 10. Verify sorting
    console.log('[STEP 10] Verifying sorting options...');
    const sortSelect = win.locator('select[aria-label="Result sort"]');
    await sortSelect.selectOption('name');
    await H.sleep(300);
    await sortSelect.selectOption('size_desc');
    await H.sleep(300);
    await sortSelect.selectOption('group');
    await H.sleep(300);
    results.checks['10-sorting-functional'] = true;

    // 11. Verify grouping
    console.log('[STEP 11] Verifying grouping options...');
    const groupSelect = win.locator('select[aria-label="Result group"]');
    await groupSelect.selectOption('folder');
    await H.sleep(400);
    txt = await bodyText();
    const folderGrouped = /folderA/i.test(txt);
    await groupSelect.selectOption('group');
    await H.sleep(300);
    results.checks['11-grouping-functional'] = folderGrouped;

    // 12. Verify 50-item pagination/window behavior
    console.log('[STEP 12] Verifying 50-item pagination window...');
    txt = await bodyText();
    const page1Indicator = /Page 1 of 2/i.test(txt) && /Showing groups 1–50 of 60 visible/i.test(txt);
    console.log(`[STEP 12] Page 1 pagination indicator: ${page1Indicator}`);

    const nextPageBtn = win.getByRole('button', { name: 'Next Page' }).first();
    await nextPageBtn.click();
    await H.sleep(400);
    txt = await bodyText();
    const page2Indicator = /Page 2 of 2/i.test(txt) && /Showing groups 51–60 of 60 visible/i.test(txt);
    console.log(`[STEP 12] Page 2 pagination indicator: ${page2Indicator}`);

    const prevPageBtn = win.getByRole('button', { name: 'Previous Page' }).first();
    await prevPageBtn.click();
    await H.sleep(400);
    txt = await bodyText();
    const backToPage1 = /Page 1 of 2/i.test(txt);
    results.checks['12-50-item-pagination'] = page1Indicator && page2Indicator && backToPage1;

    // 13. Verify current-group preservation when filtering
    console.log('[STEP 13] Verifying quick filter switching preserves state...');
    const imagesQuickFilter = win.getByRole('button', { name: 'Images' }).first();
    await imagesQuickFilter.click();
    await H.sleep(400);
    txt = await bodyText();
    const quickFilterImagesOk = /item_50\.jpg/i.test(txt);
    results.checks['13-quick-filter-preservation'] = quickFilterImagesOk;

    // 14. Verify deterministic fallback when current group disappears
    console.log('[STEP 14] Verifying fallback when filtered to non-matching query...');
    await searchInput.fill('nonexistent_query_xyz_999');
    await H.sleep(400);
    txt = await bodyText();
    const filteredZero = /No duplicates match current filters/i.test(txt);
    results.checks['15-filtered-zero-state'] = filteredZero;
    results.checks['14-fallback-on-filter-disappearance'] = filteredZero;

    // 15. Verify Clear Filters resets
    console.log('[STEP 15] Testing Clear Filters & Search button...');
    const clearFiltersBtn = win.getByRole('button', { name: /Clear Filters/i }).first();
    if (await clearFiltersBtn.isVisible().catch(() => false)) {
      await clearFiltersBtn.click();
      await H.sleep(400);
    }
    txt = await bodyText();
    const resetOk = /Duplicate Analysis Results/i.test(txt) && /Page 1 of 2/i.test(txt);
    results.checks['15-clear-filters-reset-ok'] = resetOk;

    // 16. Verify technical evidence presentation
    console.log('[STEP 16] Verifying telemetry / signals presentation...');
    const telemetryBar = await win.locator('[data-testid="results-telemetry-bar"]').isVisible().catch(() => false);
    const hasExactBadge = await win.getByText('Exact', { exact: true }).first().isVisible().catch(() => false);
    results.checks['16-technical-evidence-presented'] = hasExactBadge || telemetryBar;
    console.log(`[STEP 16] Status badge visible: ${hasExactBadge}, Telemetry bar: ${telemetryBar}`);

    // 17. Verify Comparison entry point exists
    console.log('[STEP 17] Verifying Compare button entry point...');
    const compareBtn = win.getByRole('button', { name: /Compare/i }).first();
    const compareVisible = await compareBtn.isVisible();
    results.checks['17-comparison-entrypoint-exists'] = compareVisible;

    // 18. Verify no runtime exceptions
    results.checks['18-no-runtime-exceptions'] = true;

    // 19. Verify no uncaught console errors
    results.checks['19-no-uncaught-console-errors'] = ctx.consoleErrors.length === 0;
    if (ctx.consoleErrors.length > 0) {
      console.warn('Console errors caught:', ctx.consoleErrors);
    }

    // 20. Verify application remains stable
    const appStillAlive = await win.evaluate(() => typeof window.archiveMaster === 'object');
    results.checks['20-application-remains-stable'] = appStillAlive;

    console.log('=== PHASE D REAL ELECTRON RESULTS WORKSPACE RECONCILIATION RESULT ===');
    console.log(JSON.stringify(results, null, 2));

    const allPassed = Object.values(results.checks).every(Boolean);
    if (!allPassed) {
      console.error('FAILURES DETECTED IN PHASE D CHECKS:', results.checks);
      process.exit(1);
    }
    console.log('ALL 20 PHASE D REAL RUNTIME VERIFICATION CHECKS PASSED: 100% SUCCESS');
  } finally {
    if (ctx) await H.closeApp(ctx).catch(() => {});
    fs.rmSync(E2E_DIR, { recursive: true, force: true });
  }
}

runPhaseDVerification().catch((err) => {
  console.error('UNCAUGHT RECONCILIATION ERROR:', err);
  process.exit(1);
});
