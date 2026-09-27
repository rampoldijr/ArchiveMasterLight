'use strict';

/**
 * SYS1.00 - System Settings Foundation, UX Modernization & Diagnostics E2E Validation Suite
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');

const { LoggingService, LogLevel, sanitizeMessage } = require('../../electron/loggingService.cjs');

async function runSuite() {
  console.log('================================================================');
  console.log('  SYS1.00 — SYSTEM SETTINGS FOUNDATION & DIAGNOSTICS E2E SUITE  ');
  console.log('================================================================\n');

  const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archivemaster-e2e-sys1-'));
  const testLogger = new LoggingService({
    maxFileSize: 512, // 512 bytes for quick rotation testing
    maxBackups: 3
  });

  try {
    // 1. Initialization and Directory Creation
    console.log('[STEP 1] Validating LoggingService initialization...');
    testLogger.init(testDir, 'DEBUG');
    const logsDir = testLogger.getLogsDirectory();
    assert(fs.existsSync(logsDir), 'Logs directory must be created on init');
    console.log('  -> Logs directory created successfully:', logsDir);

    // 2. Sensitive Data Scrubbing
    console.log('[STEP 2] Validating Sensitive Data Scrubbing...');
    const rawMsg = 'User token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9 path=C:\\Users\\Administrator\\Archive';
    const cleanMsg = sanitizeMessage(rawMsg);
    assert(!cleanMsg.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'), 'Token must be redacted');
    assert(!cleanMsg.includes('C:\\Users\\Administrator'), 'Home directory must be redacted');
    assert(cleanMsg.includes('[REDACTED]'), 'Redacted marker must be present');
    assert(cleanMsg.includes('<USER_HOME>'), 'User home marker must be present');
    console.log('  -> Sanitization verified cleanly.');

    // 3. Log Levels & Error Segregation
    console.log('[STEP 3] Validating Level Filtering & Error Log Segregation...');
    testLogger.setLevel('WARN');
    testLogger.debug('Debug log should be filtered');
    testLogger.info('Info log should be filtered');
    testLogger.warn('Warning log should be written');
    testLogger.error('Critical log should be written');

    const appLogPath = path.join(logsDir, 'application.log');
    const errorLogPath = path.join(logsDir, 'error.log');

    assert(fs.existsSync(appLogPath), 'application.log must exist');
    assert(fs.existsSync(errorLogPath), 'error.log must exist');

    const appLogContent = fs.readFileSync(appLogPath, 'utf8');
    const errorLogContent = fs.readFileSync(errorLogPath, 'utf8');

    assert(!appLogContent.includes('Debug log should be filtered'), 'Debug must be filtered');
    assert(!appLogContent.includes('Info log should be filtered'), 'Info must be filtered');
    assert(appLogContent.includes('Warning log should be written'), 'Warn must be present in application.log');
    assert(appLogContent.includes('Critical log should be written'), 'Error must be present in application.log');

    assert(errorLogContent.includes('Critical log should be written'), 'Error must be present in error.log');
    assert(!errorLogContent.includes('Warning log should be written'), 'Warn must NOT be present in error.log');
    console.log('  -> Log level filtering and error segregation verified.');

    // 4. File Rotation
    console.log('[STEP 4] Validating Log File Rotation...');
    testLogger.setLevel('DEBUG');
    for (let i = 0; i < 20; i++) {
      testLogger.info(`Bulk message ${i} with padding text -----------------------------`);
    }
    const logFiles = fs.readdirSync(logsDir);
    const backupFiles = logFiles.filter(f => f.startsWith('application.') && f.endsWith('.log') && f !== 'application.log');
    assert(backupFiles.length > 0, 'Rotated backup files must be created when size threshold is reached');
    console.log(`  -> File rotation verified (${backupFiles.length} backup files created).`);

    // 5. Diagnostics Summary & Export
    console.log('[STEP 5] Validating Diagnostics Summary & Report Export...');
    const summary = testLogger.getDiagnosticsSummary();
    assert.strictEqual(summary.initialized, true, 'Diagnostics must report initialized true');
    assert(summary.stats.errorCount >= 1, 'Error stats must be recorded accurately');
    assert(summary.logFiles.length >= 2, 'Log files list must be returned');

    const report = testLogger.exportDiagnosticsReport({ app: 'ArchiveMaster', version: '2.3.0' });
    assert.strictEqual(report.appMetadata.app, 'ArchiveMaster');
    assert(report.diagnostics.recentEntries.length > 0, 'Recent entries must be present in report');
    console.log('  -> Diagnostics summary and report export verified.');

    // 6. Log Clearing
    console.log('[STEP 6] Validating Log Clearing Action...');
    const clearResult = testLogger.clearLogs();
    assert.strictEqual(clearResult.success, true, 'Clear logs must succeed');
    assert.strictEqual(testLogger.getDiagnosticsSummary().recentEntries.length, 0, 'Recent entries buffer must be cleared');
    console.log('  -> Clear logs action verified.');

    console.log('\n================================================================');
    console.log('  >>> ALL SYS1.00 E2E SUITE VERIFICATIONS PASSED SUCCESSFULLY <<<');
    console.log('================================================================');
  } finally {
    try {
      if (fs.existsSync(testDir)) {
        fs.rmSync(testDir, { recursive: true, force: true });
      }
    } catch {
      // ignore cleanup error
    }
  }
}

runSuite().catch(err => {
  console.error('\n[FATAL] SYS1.00 E2E Suite failed:', err);
  process.exit(1);
});
