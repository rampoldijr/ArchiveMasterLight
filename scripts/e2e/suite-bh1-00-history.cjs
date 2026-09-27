'use strict';

/**
 * BH1.00 — BUILD HISTORY & ARCHIVE LIFECYCLE E2E VALIDATION SUITE
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const assert = require('assert');

const {
  BuildHistoryStore,
  listBuildHistory,
  deriveEntry,
  searchHistory,
  filterHistory,
  sortHistory,
} = require('../../electron/buildHistory.cjs');

async function runSuite() {
  console.log('================================================================');
  console.log('  BH1.00 — BUILD HISTORY & ARCHIVE LIFECYCLE E2E TEST SUITE     ');
  console.log('================================================================\n');

  const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-e2e-bh1-00-'));
  const storePath = path.join(testDir, 'build-history.json');

  try {
    // ─── STEP 1: Store Persistence & Initialization ───────────────────────────
    console.log('[STEP 1] Testing Persistent Store Creation & Schema...');
    const store = new BuildHistoryStore({ storePath });
    assert.strictEqual(store.list().length, 0, 'Store must start empty');

    const rec1 = store.recordBuildEvent({
      projectName: 'Alpha Archive',
      buildId: 'b_alpha',
      projectId: 'p_alpha',
      outputPath: path.join(testDir, 'Alpha Archive'),
      totalFiles: 120,
      filesCopied: 120,
      status: 'Completed',
    });
    assert(rec1 && rec1.historyId, 'Recorded event must return entry with historyId');
    assert(fs.existsSync(storePath), 'Store file must exist on disk');

    const reloadedStore = new BuildHistoryStore({ storePath });
    assert.strictEqual(reloadedStore.list().length, 1, 'Persisted store must load 1 record');
    assert.strictEqual(reloadedStore.list()[0].projectName, 'Alpha Archive');
    console.log('  -> Store persistence & schema verified.');

    // ─── STEP 2: Live Filesystem Discovery & Status Overlay ───────────────────
    console.log('[STEP 2] Testing Live Filesystem Archive Discovery & Verification Overlay...');
    const betaDir = path.join(testDir, 'Beta Archive');
    fs.mkdirSync(path.join(betaDir, 'Beta Archive - DISC_001'), { recursive: true });
    fs.writeFileSync(path.join(betaDir, 'Beta Archive - DISC_001', 'sample.dat'), 'data');
    fs.writeFileSync(path.join(betaDir, 'labels.pdf'), '%PDF-1.4');
    fs.writeFileSync(path.join(betaDir, 'build-report - Beta Archive.json'), JSON.stringify({
      projectName: 'Beta Archive',
      generatedAt: new Date().toISOString(),
      startedAt: new Date(Date.now() - 60000).toISOString(),
      outputPath: betaDir,
      totalFiles: 45,
      filesCopied: 45,
      discs: ['DISC_001'],
      errors: [],
      resumed: false,
      thumbnailGenerationEnabled: true,
      options: { sourceFolders: ['C:/BetaSrc'], detectDuplicates: true, projectId: 'p_beta' },
    }));
    fs.writeFileSync(path.join(betaDir, 'verification - Beta Archive.json'), JSON.stringify({
      status: 'HEALTHY',
      mode: 'structure',
      summary: { missingFiles: 0, unexpectedFiles: 0, temporaryFiles: 0, hashMismatches: 0 },
      timestamp: new Date().toISOString(),
    }));

    const historyList = await listBuildHistory({ roots: [testDir], storePath });
    assert.strictEqual(historyList.length, 2, 'History must list both stored record and discovered on-disk archive');

    const betaEntry = historyList.find(e => e.projectName === 'Beta Archive');
    assert(betaEntry, 'Beta Archive must be found');
    assert.strictEqual(betaEntry.available, true, 'Beta Archive must be available');
    assert.strictEqual(betaEntry.verified, 'HEALTHY', 'Beta Archive must be verified HEALTHY');
    assert.strictEqual(betaEntry.status, 'Verified', 'Beta Archive status must be Verified');
    console.log('  -> Filesystem discovery & verification overlay verified.');

    // ─── STEP 3: Historical Truth Principle & Missing Archive ─────────────────
    console.log('[STEP 3] Testing Historical Truth Principle (Missing & Unmounted)...');
    // Alpha Archive has no folder on disk -> must be MISSING and Unavailable status, NOT deleted from history
    const alphaEntry = historyList.find(e => e.projectName === 'Alpha Archive');
    assert(alphaEntry, 'Alpha Archive must remain in history');
    assert.strictEqual(alphaEntry.available, false, 'Alpha Archive must be available: false');
    assert.strictEqual(alphaEntry.availability, 'MISSING', 'Alpha Archive availability must be MISSING');
    assert.strictEqual(alphaEntry.status, 'Unavailable', 'Alpha Archive status must be Unavailable');
    console.log('  -> Historical Truth Principle verified (missing archives stay in history).');

    // ─── STEP 4: Non-Destructive Record Removal ───────────────────────────────
    console.log('[STEP 4] Testing Non-Destructive Record Removal...');
    const betaTestFile = path.join(betaDir, 'Beta Archive - DISC_001', 'sample.dat');
    assert(fs.existsSync(betaTestFile), 'Physical file must exist before removal');

    // Record Beta into store so it can be removed
    const betaRec = store.recordBuildEvent({
      projectName: 'Beta Archive',
      outputPath: betaDir,
      status: 'Completed',
    });

    const removed = store.remove(betaRec.historyId);
    assert.strictEqual(removed, true, 'Record must be removed from store');
    assert.strictEqual(fs.existsSync(betaTestFile), true, 'Physical file must NEVER be deleted when history record is removed');
    assert.strictEqual(fs.existsSync(betaDir), true, 'Physical directory must NEVER be deleted');
    console.log('  -> Non-destructive record removal verified (Remove History Record != Delete Archive).');

    // ─── STEP 5: Search, Filter & Deterministic Sorting ───────────────────────
    console.log('[STEP 5] Testing Search, Filter & Deterministic Sorting Engine...');
    const searchData = [
      { projectName: 'Photos 2024', folderName: 'Photos 2024', outputPath: 'D:/Arc/Photos', status: 'Completed', filesCopied: 200, completedAt: '2024-01-01' },
      { projectName: 'Documents', folderName: 'Docs', outputPath: 'E:/Arc/Docs', status: 'Interrupted', filesCopied: 50, completedAt: '2025-01-01' },
      { projectName: 'Photos 2025', folderName: 'Photos 2025', outputPath: 'D:/Arc/Photos25', status: 'Completed', filesCopied: 400, completedAt: '2026-01-01' },
    ];

    const searchResults = searchHistory(searchData, 'photos');
    assert.strictEqual(searchResults.length, 2, 'Search must match 2 items');

    const filterResults = filterHistory(searchData, 'Interrupted');
    assert.strictEqual(filterResults.length, 1, 'Filter must match 1 interrupted item');
    assert.strictEqual(filterResults[0].projectName, 'Documents');

    const sortResults = sortHistory(searchData, 'files', 'desc');
    assert.strictEqual(sortResults[0].projectName, 'Photos 2025');
    assert.strictEqual(sortResults[0].filesCopied, 400);
    console.log('  -> Search, filter, and deterministic sort verified.');

    // ─── STEP 6: Multi-Language & UI Accessibility Contracts ─────────────────
    console.log('[STEP 6] Testing Multi-Language Dictionaries & UI Component Contracts...');
    const i18nPath = path.resolve(__dirname, '../../src/app/i18n/index.ts');
    const i18nSource = fs.readFileSync(i18nPath, 'utf8');
    const historyKeys = [
      'buildHistory:', 'removeHistoryRecord:', 'removeHistoryConfirmTitle:',
      'removeHistoryConfirmDesc:', 'totalArchives:', 'watchedFolders:', 'statusVerified:'
    ];
    for (const k of historyKeys) {
      assert(i18nSource.includes(k), `i18n dictionary must contain ${k}`);
    }

    const dashboardPath = path.resolve(__dirname, '../../src/app/components/BuildHistoryDashboard.tsx');
    const dashboardSource = fs.readFileSync(dashboardPath, 'utf8');
    assert(dashboardSource.includes('removeHistoryConfirmTitle'), 'Dashboard must have removal confirmation modal');
    assert(dashboardSource.includes('removeBuildHistoryRecord'), 'Dashboard must call non-destructive remove IPC');
    console.log('  -> Localization and UI component contracts verified.');

    console.log('\n================================================================');
    console.log('  BH1.00 BUILD HISTORY & ARCHIVE LIFECYCLE E2E: ALL TESTS PASSED');
    console.log('================================================================');
  } finally {
    try {
      if (fs.existsSync(testDir)) {
        fs.rmSync(testDir, { recursive: true, force: true });
      }
    } catch {}
  }
}

runSuite().catch((err) => {
  console.error('\nBH1.00 E2E Validation Suite Failed:', err);
  process.exit(1);
});
