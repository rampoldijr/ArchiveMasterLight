'use strict';

/**
 * SYS1.03 — DIAGNOSTICS, OBSERVABILITY & ERROR HISTORY E2E TEST SUITE
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const assert = require('assert');

const { LoggingService, sanitizeMessage, sanitizeObject } = require('../../electron/loggingService.cjs');
const { ErrorHistoryStore, SUBSYSTEMS } = require('../../electron/errorHistory.cjs');
const { createLifecycleManager, LIFECYCLE_STATUS } = require('../../electron/appLifecycle.cjs');

async function runSuite() {
  console.log('================================================================');
  console.log('  SYS1.03 — DIAGNOSTICS, OBSERVABILITY & ERROR HISTORY E2E SUITE');
  console.log('================================================================\n');

  const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-e2e-sys103-'));
  const logsDir = path.join(testDir, 'logs');
  const errorHistoryPath = path.join(testDir, 'error-history.json');

  try {
    // ─── STEP 1: Canonical Logging & Structured Metadata ────────────────────
    console.log('[STEP 1] Testing Canonical Logging & Structured Metadata...');
    const errorStore = new ErrorHistoryStore(errorHistoryPath, { maxEntries: 50 });
    const logger = new LoggingService({ logsDir, errorHistoryStore: errorStore });
    logger.init(testDir, 'DEBUG');

    logger.debug('Debug tracing initialized', { subsystem: 'CORE', operationId: 'trace-1' });
    logger.info('Scan operation starting', { subsystem: 'SCAN', operationId: 'scan-101', durationMs: 45.2, details: { roots: ['C:\\data'] } });
    logger.warn('Disk space threshold warning', { subsystem: 'FILESYSTEM', operationId: 'scan-101', details: { freeMb: 450 } });
    logger.error('Build execution failed on disc 1', { subsystem: 'BUILD', operationId: 'build-202', errorCode: 'ERR_WRITE_FAILED', details: { targetDisc: 1 } });

    const summary = logger.getDiagnosticsSummary();
    assert.strictEqual(summary.initialized, true);
    assert.strictEqual(summary.currentLevel, 'DEBUG');
    assert.strictEqual(summary.stats.debugCount, 1);
    assert.strictEqual(summary.stats.infoCount, 2); // init log + scan log
    assert.strictEqual(summary.stats.warnCount, 1);
    assert.strictEqual(summary.stats.errorCount, 1);
    assert(summary.recentLogs.length >= 4);

    const scanLog = summary.recentLogs.find(l => l.operationId === 'scan-101' && l.level === 'INFO');
    assert(scanLog, 'Scan log entry with operationId found');
    assert.strictEqual(scanLog.subsystem, 'SCAN');
    assert.strictEqual(scanLog.durationMs, 45.2);
    console.log('  -> Canonical logger produced structured, queryable telemetry.');

    // ─── STEP 2: Persistent Error History Store & Deduplication ─────────────
    console.log('\n[STEP 2] Testing Error History Store & Deduplication...');
    const recordedErrors = errorStore.getEntries();
    // WARN and ERROR were automatically forwarded
    assert(recordedErrors.length >= 2, 'WARN and ERROR logs forwarded to ErrorHistoryStore');

    const buildErr = recordedErrors.find(e => e.errorCode === 'ERR_WRITE_FAILED');
    assert(buildErr, 'Build error recorded with errorCode');
    assert.strictEqual(buildErr.subsystem, 'BUILD');
    assert.strictEqual(buildErr.severity, 'error');
    assert.strictEqual(buildErr.occurrences, 1);

    // Duplicate error within window
    logger.error('Build execution failed on disc 1', { subsystem: 'BUILD', operationId: 'build-202', errorCode: 'ERR_WRITE_FAILED', details: { targetDisc: 1 } });
    const dedupedErrors = errorStore.getEntries();
    const updatedBuildErr = dedupedErrors.find(e => e.errorCode === 'ERR_WRITE_FAILED');
    assert.strictEqual(updatedBuildErr.occurrences, 2, 'Repeated error occurrences incremented');
    console.log('  -> Error history persistence and deduplication verified.');

    // ─── STEP 3: Error History Filtering & Bounded Limit ─────────────────────
    console.log('\n[STEP 3] Testing Error History Filtering & Capacity Bounds...');
    const smallStoreFile = path.join(testDir, 'small-error-history.json');
    const smallStore = new ErrorHistoryStore(smallStoreFile, { maxEntries: 5, deduplicationWindowMs: 0 });

    for (let i = 1; i <= 10; i++) {
      smallStore.recordError({
        message: 'Network glitch #' + i,
        subsystem: i % 2 === 0 ? 'SERVER' : 'IPC',
        severity: i === 10 ? 'critical' : 'warn',
      });
    }

    const limitedEntries = smallStore.getEntries();
    assert.strictEqual(limitedEntries.length, 5, 'History bounded to maxEntries (5)');
    assert.strictEqual(limitedEntries[0].message, 'Network glitch #10');

    const serverOnly = smallStore.getEntries({ subsystem: 'SERVER' });
    assert(serverOnly.every(e => e.subsystem === 'SERVER'));

    const criticalOnly = smallStore.getEntries({ severity: 'critical' });
    assert.strictEqual(criticalOnly.length, 1);
    assert.strictEqual(criticalOnly[0].severity, 'critical');
    console.log('  -> Error store query filters and bounded capacity verified.');

    // ─── STEP 4: Corrupted Error History Quarantine & Healing ────────────────
    console.log('\n[STEP 4] Testing Corrupted Error History Quarantine & Auto-Healing...');
    const corruptStoreFile = path.join(testDir, 'corrupt-store.json');
    fs.writeFileSync(corruptStoreFile, 'INVALID JSON DATA << CORRUPTED BY POWER LOSS >>', 'utf8');

    const resilientStore = new ErrorHistoryStore(corruptStoreFile);
    const entriesAfterHeal = resilientStore.getEntries();
    assert.strictEqual(entriesAfterHeal.length, 0, 'Re-initialized empty after quarantine');

    const allFiles = fs.readdirSync(testDir);
    const quarantined = allFiles.find(f => f.startsWith('corrupt-store.json.corrupt'));
    assert(quarantined, 'Corrupted file quarantined to backup filename');
    console.log('  -> Corruption quarantine and zero-crash self-healing verified.');

    // ─── STEP 5: Diagnostics Export & Sensitive Data Redaction ───────────────
    console.log('\n[STEP 5] Testing Diagnostics Export & Sensitive Data Redaction...');
    logger.info('User authorization token: Bearer super-secret-token-12345678', {
      subsystem: 'SECURITY',
      details: {
        apiKey: 'secret-api-key-999',
        userPassword: 'ConfidentialPassword!',
        homeDir: 'C:\\Users\\JohnDoe\\AppData',
      },
    });

    const exportBundle = logger.exportDiagnosticsReport({
      appVersion: '1.0.0',
      clientToken: 'token=secret-token-xyz123',
    });

    assert(exportBundle.timestamp);
    assert(exportBundle.system.platform);
    assert(Array.isArray(exportBundle.logs));
    assert(Array.isArray(exportBundle.errorHistory));

    const exportString = JSON.stringify(exportBundle);
    assert(!exportString.includes('super-secret-token-12345678'), 'Bearer token redacted');
    assert(!exportString.includes('secret-api-key-999'), 'API key redacted');
    assert(!exportString.includes('ConfidentialPassword!'), 'Password redacted');
    assert(!exportString.includes('secret-token-xyz123'), 'Client token redacted');
    assert(exportString.includes('[REDACTED]'), 'Redaction placeholder present');
    console.log('  -> Diagnostics bundle export and privacy scrubbing verified.');

    // ─── STEP 6: Lifecycle State Observability Integration ───────────────────
    console.log('\n[STEP 6] Testing Lifecycle State Observability Integration...');
    const lm = createLifecycleManager({ logger });
    lm.setReady();
    lm.registerOperationTracker(() => ({
      scansCount: 0,
      buildsCount: 1,
      verificationsCount: 0,
      duplicateAnalysisActive: false,
      inferencesCount: 0,
      catalogServersCount: 1,
    }));

    const lState = lm.getLifecycleState();
    assert.strictEqual(lState.status, 'ready');
    assert.strictEqual(lState.activeOperations.buildsCount, 1);
    assert.strictEqual(lState.activeOperations.catalogServersCount, 1);
    console.log('  -> Lifecycle manager events observable with subsystem tagging.');

    // ─── STEP 7: Reference Dataset Geral Integrity ──────────────────────────
    console.log('\n[STEP 7] Verifying Reference Test Dataset Geral Integrity...');
    const geralPath = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';
    if (fs.existsSync(geralPath)) {
      let fileCount = 0;
      let dirCount = 0;
      let totalBytes = 0;

      function scanDir(d) {
        const items = fs.readdirSync(d, { withFileTypes: true });
        for (const item of items) {
          const full = path.join(d, item.name);
          if (item.isDirectory()) {
            dirCount++;
            scanDir(full);
          } else if (item.isFile()) {
            fileCount++;
            totalBytes += fs.statSync(full).size;
          }
        }
      }

      scanDir(geralPath);
      console.log(`  Scanned Geral: ${fileCount} files, ${dirCount} dirs, ${totalBytes.toLocaleString()} bytes`);
      assert.strictEqual(fileCount, 1468, 'Geral file count must remain 1,468');
      assert.strictEqual(dirCount, 151, 'Geral dir count must remain 151');
      assert.strictEqual(totalBytes, 2845997942, 'Geral total bytes must remain 2,845,997,942');
      console.log('  -> Reference dataset Geral is 100% UNTOUCHED and INTACT.');
    } else {
      console.log('  (Notice: Geral path not present in test environment, skipped count assertion)');
    }

    console.log('\n================================================================');
    console.log('  [PASS] SYS1.03 OBSERVABILITY & ERROR HISTORY E2E CERTIFIED    ');
    console.log('================================================================');
  } finally {
    try {
      if (fs.existsSync(testDir)) {
        fs.rmSync(testDir, { recursive: true, force: true });
      }
    } catch (_) {}
  }
}

runSuite().catch(err => {
  console.error('\n[FAIL] E2E Suite SYS1.03 failed:', err);
  process.exit(1);
});
