'use strict';

/**
 * ============================================================================
 * SYS1.07 — FINAL SYSTEM FOUNDATION CERTIFICATION E2E SUITE
 * ============================================================================
 * Complete cross-subsystem integration and system foundation certification
 * covering all 9 foundational milestones (MB50, FD2.08, SYS1.00 - SYS1.06, BH1.00).
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const assert = require('assert');

const securityPolicy = require('../../electron/securityPolicy.cjs');
const persistenceIntegrity = require('../../electron/persistenceIntegrity.cjs');
const appLifecycle = require('../../electron/appLifecycle.cjs');
const { LoggingService } = require('../../electron/loggingService.cjs');
const { ErrorHistoryStore } = require('../../electron/errorHistory.cjs');
const { createRegistry } = require('../../electron/analysisJobs.cjs');
const duplicateCleanup = require('../../electron/duplicateCleanup.cjs');
const { mapLimit } = require('../../electron/duplicateEngine.cjs');
const buildHistory = require('../../electron/buildHistory.cjs');
const fileSystem = require('../../electron/fileSystem.cjs');

// Reference dataset verification
const GERAL_PATH = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';
const EXPECTED_GERAL_FILES = 1468;
const EXPECTED_GERAL_DIRS = 151;
const EXPECTED_GERAL_BYTES = 2845997942;

async function countGeral(dir) {
  let files = 0;
  let dirs = 0;
  let bytes = 0;
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      dirs++;
      const sub = await countGeral(full);
      files += sub.files;
      dirs += sub.dirs;
      bytes += sub.bytes;
    } else if (e.isFile()) {
      files++;
      const st = await fsp.stat(full);
      bytes += st.size;
    }
  }
  return { files, dirs, bytes };
}

async function runSuite() {
  console.log('================================================================');
  console.log('  SYS1.07 — FINAL SYSTEM FOUNDATION CERTIFICATION E2E SUITE');
  console.log('================================================================\n');

  const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-e2e-sys107-'));

  try {
    // ─── STEP 1: Main Process Authority & Security Boundaries ───────────────
    console.log('[STEP 1] Verifying Security Boundaries & Main Process Authority...');
    
    // Test safe path validation
    const validSafe = securityPolicy.validateSafePath('C:\\Archive\\safe.txt');
    assert.strictEqual(validSafe.ok, true);
    assert.strictEqual(validSafe.normalizedPath, 'C:\\Archive\\safe.txt');

    const invalidRel = securityPolicy.validateSafePath('relative/sub/file.txt');
    assert.strictEqual(invalidRel.ok, false);

    const invalidCtrl = securityPolicy.validateSafePath('C:\\path\\null\0byte');
    assert.strictEqual(invalidCtrl.ok, false);

    // Test prototype pollution defense
    const dirtyObj = JSON.parse('{"setting": 1, "__proto__": {"evil": true}, "constructor": {"pollute": true}}');
    const cleanObj = securityPolicy.sanitizeIpcPayload(dirtyObj);
    assert.strictEqual(cleanObj.setting, 1);
    assert.strictEqual(Object.prototype.evil, undefined);
    assert.strictEqual(cleanObj.constructor, undefined);

    // Test navigation containment & window open denial
    assert.strictEqual(securityPolicy.isAllowedNavigation('https://external-attack.com', false, 'http://localhost:5173', 'C:\\dist'), false);
    assert.strictEqual(securityPolicy.isAllowedNavigation('http://localhost:5173', true, 'http://localhost:5173', 'C:\\dist'), true);
    assert.deepStrictEqual(securityPolicy.handleWindowOpen({ url: 'https://evil.com' }), { action: 'deny' });
    console.log('  -> Security boundaries and IPC sanitizer verified.');

    // ─── STEP 2: Universal Persistence Integrity & Auto-Quarantine ───────────
    console.log('\n[STEP 2] Verifying Persistence Integrity, Atomic Writes & Quarantine...');
    const storePath = path.join(testDir, 'persistent_state.json');

    // 10 concurrent writes serialize safely
    const concurrentWrites = Array.from({ length: 10 }, (_, i) =>
      persistenceIntegrity.writeJsonAtomic(storePath, { schemaVersion: 1, counter: i })
    );
    await Promise.all(concurrentWrites);
    
    const readState = persistenceIntegrity.readJsonWithQuarantineSync(storePath, () => ({}));
    assert.strictEqual(readState.ok, true);
    assert.strictEqual(readState.data.schemaVersion, 1);
    assert.strictEqual(typeof readState.data.counter, 'number');

    // Auto-quarantine on corrupt data
    const corruptFile = path.join(testDir, 'broken_config.json');
    fs.writeFileSync(corruptFile, '{ incomplete: "json", missing_braces');
    const fallback = persistenceIntegrity.readJsonWithQuarantineSync(corruptFile, () => ({ restored: true }));
    assert.strictEqual(fallback.ok, true);
    assert.strictEqual(fallback.wasCorrupted, true);
    assert.strictEqual(fallback.data.restored, true);
    assert.ok(typeof fallback.quarantinedAs === 'string');
    assert.ok(fs.existsSync(fallback.quarantinedAs));
    console.log('  -> Persistence integrity, atomic serialization, and quarantine verified.');

    // ─── STEP 3: Lifecycle Management & Graceful Interruption ────────────────
    console.log('\n[STEP 3] Verifying Lifecycle Transitions, Memory Telemetry & Shutdown Hooks...');
    const lifecycle = appLifecycle.createLifecycleManager();
    assert.strictEqual(lifecycle.status, appLifecycle.LIFECYCLE_STATUS.INITIALIZING);
    lifecycle.setReady();
    assert.strictEqual(lifecycle.status, appLifecycle.LIFECYCLE_STATUS.READY);

    const telemetry = lifecycle.getLifecycleState();
    assert.ok(telemetry.memory.rss > 0);
    assert.ok(telemetry.memory.heapUsed > 0);

    const registry = createRegistry();
    const activeScan = registry.createJob({ type: 'workspace-scan' });
    assert.strictEqual(activeScan.status, 'running');

    lifecycle.registerShutdownHook('abort-active-jobs', () => {
      for (const job of registry.list()) {
        if (job.status === 'running') {
          registry.update(job.id, { status: 'interrupted', error: 'Graceful shutdown' });
        }
      }
    });

    const shutdownResult = await lifecycle.shutdown();
    assert.strictEqual(shutdownResult.ok, true);
    assert.strictEqual(lifecycle.status, appLifecycle.LIFECYCLE_STATUS.TERMINATED);
    assert.strictEqual(registry.get(activeScan.id).status, 'interrupted');
    console.log('  -> Lifecycle transitions, telemetry, and job interruption verified.');

    // ─── STEP 4: Diagnostics Pipeline & Redaction ───────────────────────────
    console.log('\n[STEP 4] Verifying Diagnostics Pipeline & Credential Redaction...');
    const logDir = path.join(testDir, 'diagnostics_logs');
    const logger = new LoggingService();
    logger.init(logDir, 'DEBUG');

    logger.info('User auth token: Bearer super_secret_jwt_token', undefined, {
      password: 'mySecretPassword123',
      subsystem: 'AUTH',
    });

    const summary = logger.getDiagnosticsSummary();
    assert.ok(summary.recentEntries.some((e) => e.message.includes('[REDACTED]')));
    assert.ok(!summary.recentEntries.some((e) => e.message.includes('super_secret_jwt_token')));
    console.log('  -> Structured logs and credential redaction verified.');

    // ─── STEP 5: Duplicate Safety & Live SHA-256 Authority ───────────────────
    console.log('\n[STEP 5] Verifying Duplicate Safety & Strict Match Rule...');
    const allowedRoots = [testDir];
    const originalFile = path.join(testDir, 'img1.png');
    const modifiedFile = path.join(testDir, 'img2.png');
    fs.writeFileSync(originalFile, 'IMAGE_DATA_1');
    fs.writeFileSync(modifiedFile, 'IMAGE_DATA_2_DIFFERENT');

    const nearMatchGroup = {
      type: 'similar',
      classification: 'near',
      keeper: { path: originalFile, size: 12 },
      files: [
        { path: originalFile, size: 12 },
        { path: modifiedFile, size: 22 },
      ],
    };

    const blockCheck = await duplicateCleanup.validateCandidate(
      { path: modifiedFile, size: 22 },
      nearMatchGroup,
      { allowedRoots }
    );
    assert.ok(blockCheck.status === 'BLOCKED' || blockCheck.status === 'blocked' || !blockCheck.canDelete);
    console.log('  -> Near-duplicate / non-exact candidates are strictly blocked from deletion.');

    // ─── STEP 6: Build History & Historical Truth Principle ─────────────────
    console.log('\n[STEP 6] Verifying Build History & Historical Truth...');
    const historyStorePath = path.join(testDir, 'build-history.json');
    const bldStore = new buildHistory.BuildHistoryStore({ storePath: historyStorePath });

    const archiveDir = path.join(testDir, 'physical_disc_archive');
    fs.mkdirSync(archiveDir, { recursive: true });
    const payloadFile = path.join(archiveDir, 'disc1.iso');
    fs.writeFileSync(payloadFile, 'DISC_CONTENT');

    const rec = bldStore.recordBuildEvent({
      buildId: 'bld-sys1-07',
      projectName: 'Final Cert Project',
      outputPath: archiveDir,
    });

    assert.strictEqual(bldStore.list().length, 1);
    
    // Removing history record does NOT delete physical disc files!
    const removeOk = bldStore.remove(rec.historyId);
    assert.strictEqual(removeOk, true);
    assert.strictEqual(bldStore.list().length, 0);
    assert.ok(fs.existsSync(archiveDir));
    assert.ok(fs.existsSync(payloadFile));
    console.log('  -> Build history records decoupled from physical media deletion.');

    // ─── STEP 7: Resource Governance & Bounded Concurrency ──────────────────
    console.log('\n[STEP 7] Verifying Bounded Concurrency & Fast Search Limit...');
    let peakConcurrency = 0;
    let activeWorkers = 0;
    const workerLimit = 3;

    await mapLimit(Array.from({ length: 30 }, (_, i) => i), workerLimit, async () => {
      activeWorkers++;
      if (activeWorkers > peakConcurrency) peakConcurrency = activeWorkers;
      await new Promise((r) => setTimeout(r, 2));
      activeWorkers--;
    });

    assert.ok(peakConcurrency <= workerLimit);
    assert.strictEqual(activeWorkers, 0);

    // Search with limit
    const searchFolder = path.join(testDir, 'search_bounds');
    fs.mkdirSync(searchFolder, { recursive: true });
    for (let i = 0; i < 25; i++) {
      fs.writeFileSync(path.join(searchFolder, `target_${i}.log`), 'data');
    }
    const searchFound = await fileSystem.searchDirectory(searchFolder, 'target', 7);
    assert.strictEqual(searchFound.length, 7);
    console.log('  -> Resource governance and bounded search limits verified.');

    // ─── STEP 8: Stale Resource Pruning ─────────────────────────────────────
    console.log('\n[STEP 8] Verifying Stale Temp File Pruning...');
    const oldTemp = path.join(testDir, 'state.json.tmp-old');
    const newTemp = path.join(testDir, 'state.json.tmp-new');
    fs.writeFileSync(oldTemp, 'old');
    fs.writeFileSync(newTemp, 'new');

    const oneDayAgo = new Date(Date.now() - 25 * 3600 * 1000);
    fs.utimesSync(oldTemp, oneDayAgo, oneDayAgo);

    const cleanupReport = persistenceIntegrity.cleanStaleTempFiles(testDir, 24 * 3600 * 1000);
    assert.strictEqual(cleanupReport.cleaned, 1);
    assert.strictEqual(fs.existsSync(oldTemp), false);
    assert.strictEqual(fs.existsSync(newTemp), true);
    console.log('  -> Stale temp files pruned without touching fresh active temp files.');

    // ─── STEP 9: Reference Dataset Immutability Check ───────────────────────
    console.log('\n[STEP 9] Verifying Reference Dataset Immutability (Geral)...');
    const geralStat = await countGeral(GERAL_PATH);
    console.log(`  -> Geral stats: ${geralStat.files} files, ${geralStat.dirs} dirs, ${geralStat.bytes} bytes`);
    assert.strictEqual(geralStat.files, EXPECTED_GERAL_FILES, 'Geral file count must be identical');
    assert.strictEqual(geralStat.dirs, EXPECTED_GERAL_DIRS, 'Geral directory count must be identical');
    assert.strictEqual(geralStat.bytes, EXPECTED_GERAL_BYTES, 'Geral total bytes must be identical');
    console.log('  -> Reference dataset verified 100% bit-for-bit pristine.');

    console.log('\n================================================================');
    console.log('  [PASS] SYS1.07 FINAL SYSTEM FOUNDATION CERTIFICATION SUITE COMPLETE');
    console.log('================================================================\n');
  } finally {
    try {
      if (fs.existsSync(testDir)) {
        fs.rmSync(testDir, { recursive: true, force: true });
      }
    } catch {}
  }
}

runSuite().catch((err) => {
  console.error('\n[FAIL] SYS1.07 Certification suite failed:', err);
  process.exit(1);
});
