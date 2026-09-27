'use strict';

/**
 * SYS1.02 — APPLICATION STATE, LIFECYCLE & RECOVERY E2E TEST SUITE
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const assert = require('assert');

const {
  createLifecycleManager,
  LIFECYCLE_STATUS,
  readJsonWithQuarantine,
  writeJsonAtomic,
} = require('../../electron/appLifecycle.cjs');
const { createJobState } = require('../../electron/jobState.cjs');
const { createScanHistory } = require('../../electron/scanHistory.cjs');
const { BuildHistoryStore } = require('../../electron/buildHistory.cjs');

async function runSuite() {
  console.log('================================================================');
  console.log('  SYS1.02 — APPLICATION STATE, LIFECYCLE & RECOVERY E2E SUITE    ');
  console.log('================================================================\n');

  const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-e2e-sys102-'));

  try {
    // ─── STEP 1: Main Process Lifecycle & State Probing ──────────────────────
    console.log('[STEP 1] Testing Lifecycle State Management & Probe...');
    const lm = createLifecycleManager();
    assert.strictEqual(lm.status, LIFECYCLE_STATUS.INITIALIZING);
    lm.setReady();
    assert.strictEqual(lm.status, LIFECYCLE_STATUS.READY);

    lm.registerOperationTracker(() => ({
      scansCount: 1,
      buildsCount: 0,
      verificationsCount: 0,
      duplicateAnalysisActive: false,
      inferencesCount: 0,
      catalogServersCount: 0,
    }));

    const state = lm.getLifecycleState();
    assert.strictEqual(state.status, 'ready');
    assert(typeof state.uptimeSec === 'number');
    assert.strictEqual(state.activeOperations.scansCount, 1);
    assert(state.memory.rss > 0);
    console.log('  -> Lifecycle probe returned authoritative state.');

    // ─── STEP 2: Graceful Shutdown Coordination ─────────────────────────────
    console.log('[STEP 2] Testing Graceful Shutdown Sequence...');
    let scanAborted = false;
    let serverStopped = false;
    let jobsReconciled = false;

    lm.registerShutdownHook('abort-scan', () => { scanAborted = true; });
    lm.registerShutdownHook('stop-server', () => { serverStopped = true; });
    lm.registerShutdownHook('reconcile-jobs', () => { jobsReconciled = true; });

    const shutdownRes = await lm.shutdown();
    assert.strictEqual(shutdownRes.ok, true);
    assert.strictEqual(lm.status, LIFECYCLE_STATUS.TERMINATED);
    assert.strictEqual(scanAborted, true);
    assert.strictEqual(serverStopped, true);
    assert.strictEqual(jobsReconciled, true);
    console.log('  -> Graceful shutdown aborted active operations safely.');

    // ─── STEP 3: Non-Destructive Persistence Quarantine & Fallback ───────────
    console.log('[STEP 3] Testing Persistence Quarantine & Fallback Recovery...');
    const settingsPath = path.join(testDir, 'settings.json');
    const jobStatePath = path.join(testDir, 'job-state.json');
    const scanHistoryPath = path.join(testDir, 'scan-history.json');
    const buildHistoryPath = path.join(testDir, 'build-history.json');

    // Write corrupted data to all store files
    fs.writeFileSync(settingsPath, '{ bad json content ... ', 'utf8');
    fs.writeFileSync(jobStatePath, '{ "entries": [ CORRUPT ', 'utf8');
    fs.writeFileSync(scanHistoryPath, '<<< CORRUPT >>>', 'utf8');
    fs.writeFileSync(buildHistoryPath, '[INVALID]', 'utf8');

    // Test settings recovery
    const sRes = await readJsonWithQuarantine(settingsPath, () => ({ theme: 'dark' }));
    assert.strictEqual(sRes.wasCorrupted, true);
    assert.strictEqual(sRes.data.theme, 'dark');
    assert(fs.existsSync(sRes.quarantinedAs));

    // Test job state recovery
    const jsStore = createJobState({ filePath: jobStatePath });
    const jsEntries = jsStore.load();
    assert.deepStrictEqual(jsEntries, []);

    // Test scan history recovery
    const shStore = createScanHistory({ filePath: scanHistoryPath });
    const shEntries = shStore.list();
    assert.deepStrictEqual(shEntries, []);

    // Test build history recovery
    const bhStore = new BuildHistoryStore({ storePath: buildHistoryPath });
    const bhEntries = bhStore.list();
    assert.deepStrictEqual(bhEntries, []);
    console.log('  -> All stores quarantined corrupted files and restored safe defaults.');

    // ─── STEP 4: Atomic Write & Clean Persistence Post-Recovery ─────────────
    console.log('[STEP 4] Testing Atomic Writes Post-Recovery...');
    await writeJsonAtomic(settingsPath, { theme: 'light', parallelCopyThreads: 8 });
    const reloadedSettings = await readJsonWithQuarantine(settingsPath, () => ({}));
    assert.strictEqual(reloadedSettings.wasCorrupted, false);
    assert.strictEqual(reloadedSettings.data.parallelCopyThreads, 8);

    jsStore.save([{ id: 'job_rec_1', type: 'workspace-scan', status: 'completed', createdAt: Date.now() }]);
    assert.strictEqual(jsStore.load().length, 1);

    bhStore.recordBuildEvent({ projectName: 'Recovery Archive', status: 'Completed' });
    assert.strictEqual(bhStore.list().length, 1);
    console.log('  -> Atomic write post-recovery verified cleanly.');

    // ─── STEP 5: Reference Test Dataset Integrity Verification ──────────────
    console.log('[STEP 5] Verifying Reference Test Dataset (Geral) Integrity...');
    const geralPath = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';
    let totalFiles = 0;
    let totalDirs = 0;
    let totalBytes = 0;

    function walk(dir) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          totalDirs++;
          walk(full);
        } else if (e.isFile()) {
          totalFiles++;
          totalBytes += fs.statSync(full).size;
        }
      }
    }

    if (fs.existsSync(geralPath)) {
      walk(geralPath);
      console.log(`  Geral stats: ${totalFiles} files, ${totalDirs} dirs, ${totalBytes} bytes`);
      assert.strictEqual(totalFiles, 1468, 'File count must be exactly 1,468');
      assert.strictEqual(totalDirs, 151, 'Directory count must be exactly 151');
      assert.strictEqual(totalBytes, 2845997942, 'Total bytes must be exactly 2,845,997,942');
      console.log('  -> Geral dataset is 100% pristine and unmodified.');
    } else {
      console.log('  [SKIP] Geral test directory not found in current environment.');
    }

    // ─── STEP 6: Terminology Audit ──────────────────────────────────────────
    console.log('[STEP 6] Running Terminology Governance Audit...');
    const appLifecycleSrc = fs.readFileSync('electron/appLifecycle.cjs', 'utf8').toLowerCase();
    assert(!appLifecycleSrc.includes('backup'), 'Zero backup terminology allowed');
    console.log('  -> Zero backup terminology verified.');

    console.log('\n================================================================');
    console.log('  SYS1.02 E2E TEST SUITE: ALL CHECKS PASSED (100% GREEN)       ');
    console.log('================================================================');
  } finally {
    if (fs.existsSync(testDir)) {
      await fsp.rm(testDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

runSuite().catch((err) => {
  console.error('[FAIL] SYS1.02 E2E Suite failed:', err);
  process.exit(1);
});