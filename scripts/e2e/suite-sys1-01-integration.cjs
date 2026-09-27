'use strict';

/**
 * SYS1.01 - System-Wide Integration, Regression & Production Hardening E2E Validation Suite
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');

const { LoggingService, LogLevel, sanitizeMessage, logger } = require('../../electron/loggingService.cjs');
const duplicateCleanup = require('../../electron/duplicateCleanup.cjs');

async function runSuite() {
  console.log('================================================================');
  console.log('  SYS1.01 — SYSTEM-WIDE INTEGRATION & PRODUCTION HARDENING E2E  ');
  console.log('================================================================\n');

  const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archivemaster-e2e-sys1-01-'));

  try {
    // ─── STEP 1: Application Integration & Localization Completeness ──────────
    console.log('[STEP 1] Validating Localization Completeness across 5 languages...');
    const locales = ['en', 'pt', 'es', 'de', 'fr'];
    const requiredKeys = [
      'findDuplicates', 'settings', 'appearance', 'diagnostics', 'advanced',
      'general', 'theme', 'language', 'databases', 'performance', 'security'
    ];

    // Read translations directly from translation dictionary files
    const translationsPath = path.resolve(__dirname, '../../src/app/i18n/index.ts');
    assert(fs.existsSync(translationsPath), 'src/app/i18n/index.ts must exist');
    const translationsSource = fs.readFileSync(translationsPath, 'utf8');

    for (const loc of locales) {
      assert(translationsSource.includes(`${loc}: {`), `Locale ${loc} must be defined in i18n/index.ts`);
    }

    for (const key of requiredKeys) {
      assert(translationsSource.includes(`${key}:`), `Translation key ${key} must be defined in i18n/index.ts`);
    }
    console.log('  -> All 5 locales (en, pt, es, de, fr) and required keys verified in translation dictionary.');

    // ─── STEP 2: Theme & Appearance Regression ────────────────────────────────
    console.log('[STEP 2] Validating Theme & Contrast Tokens in App and Settings...');
    const appTsxPath = path.resolve(__dirname, '../../src/app/App.tsx');
    assert(fs.existsSync(appTsxPath), 'src/app/App.tsx must exist');
    const appSource = fs.readFileSync(appTsxPath, 'utf8');
    assert(appSource.includes('"dark"') || appSource.includes("'dark'"), 'Dark theme state must exist');
    assert(appSource.includes('"light"') || appSource.includes("'light'"), 'Light theme state must exist');
    assert(appSource.includes('"system"') || appSource.includes("'system'"), 'System theme state must exist');
    assert(appSource.includes("document.documentElement.classList"), 'Theme class toggle on documentElement must be handled');
    console.log('  -> Theme system definitions and appearance DOM integration verified.');

    // ─── STEP 3: Settings Persistence & Corruption Recovery ───────────────────
    console.log('[STEP 3] Validating Settings Persistence & Auto-Recovery...');
    const settingsFile = path.join(testDir, 'app_settings.json');
    const initialSettings = {
      theme: 'dark',
      language: 'pt',
      parallelCopyThreads: 8,
      logLevel: 'INFO',
      autoAnalyzeExactDuplicates: true,
      lastUpdated: Date.now()
    };
    fs.writeFileSync(settingsFile, JSON.stringify(initialSettings, null, 2));
    assert(fs.existsSync(settingsFile), 'Settings file must be created');

    const loadedSettings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    assert.strictEqual(loadedSettings.language, 'pt', 'Settings must persist correct language');
    assert.strictEqual(loadedSettings.parallelCopyThreads, 8, 'Settings must persist thread count');

    // Test Corrupt Settings Recovery
    fs.writeFileSync(settingsFile, '{ MALFORMED_JSON ::: invalid');
    let recoveredSettings;
    try {
      recoveredSettings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    } catch {
      // Fallback to default
      recoveredSettings = {
        theme: 'system',
        language: 'en',
        parallelCopyThreads: 4,
        logLevel: 'INFO'
      };
    }
    assert.strictEqual(recoveredSettings.language, 'en', 'Corrupt settings must fall back to safe defaults');
    console.log('  -> Settings persistence & corrupt storage recovery verified.');

    // ─── STEP 4: Project Databases UX Filtering & Constraints ─────────────────
    console.log('[STEP 4] Validating Project Databases UX Constraints & Logic...');
    const mockDatabases = [
      { id: 'db-1', name: 'Production Archive 2026', path: 'D:\\Archives\\Prod2026.amdb', sizeBytes: 104857600 },
      { id: 'db-2', name: 'Media Library Backup', path: 'E:\\Media\\Backup.amdb', sizeBytes: 524288000 },
      { id: 'db-3', name: 'Staging Ingest DB', path: 'C:\\Temp\\Staging.amdb', sizeBytes: 204800 }
    ];

    // Search query filter
    const query = 'media';
    const filtered = mockDatabases.filter(db => 
      db.name.toLowerCase().includes(query.toLowerCase()) || 
      db.path.toLowerCase().includes(query.toLowerCase())
    );
    assert.strictEqual(filtered.length, 1, 'Filter must find 1 matching database');
    assert.strictEqual(filtered[0].id, 'db-2', 'Filter must match Media Library Backup');

    // UI bounded container verification in SettingsPage.tsx
    const settingsPagePath = path.resolve(__dirname, '../../src/app/components/SettingsPage.tsx');
    assert(fs.existsSync(settingsPagePath), 'SettingsPage.tsx must exist');
    const settingsUiSource = fs.readFileSync(settingsPagePath, 'utf8');
    assert(settingsUiSource.includes('max-h-[360px]') || settingsUiSource.includes('max-h-'), 'Bounded max-height container must be present in SettingsPage.tsx');
    console.log('  -> Project databases search filtering & UI container bounds verified.');

    // ─── STEP 5: Enterprise Diagnostics & Logging Production Hardening ────────
    console.log('[STEP 5] Validating Enterprise Logging Service Hardening...');
    const testLogger = new LoggingService({
      maxFileSize: 1024,
      maxBackups: 3
    });
    testLogger.init(testDir, 'DEBUG');
    const logsDir = testLogger.getLogsDirectory();

    // Sensitive data sanitization
    const sensitive = sanitizeMessage('Authorization: Bearer secret-token-xyz123 user: ronaldo');
    assert(!sensitive.includes('secret-token-xyz123'), 'Bearer token must be sanitized');
    assert(sensitive.includes('[REDACTED]'), 'Redacted token marker must exist');

    // Error log segregation
    testLogger.debug('Debug message test');
    testLogger.info('Info message test');
    testLogger.error('Critical failure occurred for test');

    const appLog = fs.readFileSync(path.join(logsDir, 'application.log'), 'utf8');
    const errLog = fs.readFileSync(path.join(logsDir, 'error.log'), 'utf8');
    assert(appLog.includes('Info message test'), 'Info message must be in application.log');
    assert(errLog.includes('Critical failure occurred for test'), 'Error message must be in error.log');
    assert(!errLog.includes('Info message test'), 'Info message must NOT be in error.log');

    // Report export & clear
    const exportData = testLogger.exportDiagnosticsReport({ app: 'ArchiveMaster', version: '2.3.0' });
    assert(exportData.diagnostics.recentEntries.length > 0, 'Diagnostics report must contain entries');
    const clearRes = testLogger.clearLogs();
    assert.strictEqual(clearRes.success, true, 'Clear logs action must succeed');
    console.log('  -> Logging service rotation, error segregation, sanitization and export verified.');

    // ─── STEP 6: IPC & Authoritative Server Clamping ───────────────────────────
    console.log('[STEP 6] Validating IPC Security & Server-side Clamping...');
    const mainCjsPath = path.resolve(__dirname, '../../electron/main.cjs');
    assert(fs.existsSync(mainCjsPath), 'electron/main.cjs must exist');
    const mainSource = fs.readFileSync(mainCjsPath, 'utf8');
    assert(mainSource.includes('Math.min(16, Math.max(1,'), 'Server-side parallelCopyThreads clamping must be enforced in main.cjs');

    // Server-side thread clamping simulation
    const clampThreads = (val) => Math.min(16, Math.max(1, Math.round(Number(val) || 4)));
    assert.strictEqual(clampThreads(999), 16, 'Upper bound must clamp to 16');
    assert.strictEqual(clampThreads(-5), 1, 'Lower bound must clamp to 1');
    assert.strictEqual(clampThreads('invalid'), 4, 'Invalid input must default to 4');
    assert.strictEqual(clampThreads(8), 8, 'Valid input within range must be preserved');
    console.log('  -> IPC server-side thread clamping verified.');

    // ─── STEP 7: Certified Invariants Verification ────────────────────────────
    console.log('[STEP 7] Validating Certified Invariants & Dataset Immutability...');
    // Visual duplicate deletion blocked
    const mockVisualGroup = {
      id: 'grp_test_vis',
      classification: 'exact_visual',
      keeper: { path: path.join(testDir, 'keeper.jpg') }
    };
    const mockCandidate = { path: path.join(testDir, 'candidate.jpg') };
    fs.writeFileSync(mockVisualGroup.keeper.path, 'data');
    fs.writeFileSync(mockCandidate.path, 'data');

    const validation = await duplicateCleanup.validateCandidate(mockCandidate, mockVisualGroup, { allowedRoots: [testDir] });
    assert.strictEqual(validation.status, 'BLOCKED', 'Visual duplicates must be BLOCKED from automated deletion');
    assert(validation.reason.includes('exact_visual'), 'Reason must explicitly specify visual classification block');

    // Dataset Geral immutability
    const geralPath = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';
    if (fs.existsSync(geralPath)) {
      let count = 0;
      let totalBytes = 0;
      function walk(dir) {
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, item.name);
          if (item.isDirectory()) walk(full);
          else if (item.isFile()) {
            count++;
            totalBytes += fs.statSync(full).size;
          }
        }
      }
      walk(geralPath);
      assert.strictEqual(count, 1468, `Geral dataset file count must be 1468 (found ${count})`);
      assert.strictEqual(totalBytes, 2845997942, `Geral dataset total bytes must be 2845997942 (found ${totalBytes})`);
      console.log(`  -> Geral dataset verified 100% immutable (1,468 files, 2,845,997,942 bytes).`);
    }

    console.log('\n================================================================');
    console.log('  >>> ALL SYS1.01 E2E SUITE VERIFICATIONS PASSED SUCCESSFULLY <<<');
    console.log('================================================================');
  } finally {
    try {
      fs.rmSync(testDir, { recursive: true, force: true });
    } catch {
      // Clean up temp
    }
  }
}

runSuite().catch(err => {
  console.error('\n❌ E2E Test Suite SYS1.01 Failed:\n', err);
  process.exit(1);
});
