'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { LoggingService, LogLevel, sanitizeMessage } = require('../loggingService.cjs');

describe('SYS1.00 System Settings & Structured Logging Foundation', () => {
  let tempDir;
  let service;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archivemaster-sys1-test-'));
    service = new LoggingService({
      maxFileSize: 1024, // 1 KB for quick rotation testing
      maxBackups: 3
    });
    service.init(tempDir, 'DEBUG');
  });

  afterEach(() => {
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignore cleanup error
    }
  });

  describe('Sanitization and Data Redaction', () => {
    it('redacts sensitive API keys and tokens', () => {
      const input = 'Request failed with Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9 and api_key=secret_12345678';
      const output = sanitizeMessage(input);
      expect(output).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
      expect(output).not.toContain('secret_12345678');
      expect(output).toContain('[REDACTED]');
    });

    it('redacts user home directories from logs', () => {
      const winInput = 'Scanning C:\\Users\\JohnDoe\\Documents\\Photos';
      const unixInput = 'Scanning /home/johndoe/Documents/Photos';
      expect(sanitizeMessage(winInput)).toContain('<USER_HOME>\\Documents\\Photos');
      expect(sanitizeMessage(unixInput)).toContain('<USER_HOME>/Documents/Photos');
    });
  });

  describe('Logging Levels & Filtering', () => {
    it('records logs above current level and filters lower levels', () => {
      service.setLevel('WARN');
      service.debug('This is debug');
      service.info('This is info');
      service.warn('This is warn');
      service.error('This is error');

      const summary = service.getDiagnosticsSummary();
      expect(summary.stats.debugCount).toBe(1);
      expect(summary.stats.infoCount).toBe(2); // 1 from init + 1 from test
      expect(summary.stats.warnCount).toBe(1);
      expect(summary.stats.errorCount).toBe(1);

      // Only WARN and ERROR should be in recentEntries (plus initial info from init)
      expect(summary.recentEntries.some(e => e.level === 'WARN')).toBe(true);
      expect(summary.recentEntries.some(e => e.level === 'ERROR')).toBe(true);
      expect(summary.recentEntries.some(e => e.level === 'DEBUG')).toBe(false);
    });

    it('writes errors to dedicated error.log', () => {
      service.setLevel('DEBUG');
      service.info('Normal operation');
      service.error('Critical failure occurred');

      const logsDir = service.getLogsDirectory();
      const appLog = fs.readFileSync(path.join(logsDir, 'application.log'), 'utf8');
      const errorLog = fs.readFileSync(path.join(logsDir, 'error.log'), 'utf8');

      expect(appLog).toContain('Normal operation');
      expect(appLog).toContain('Critical failure occurred');
      expect(errorLog).toContain('Critical failure occurred');
      expect(errorLog).not.toContain('Normal operation');
    });
  });

  describe('Rotating File Logs', () => {
    it('rotates log files when exceeding max size limit', () => {
      const payload = 'A'.repeat(400);
      for (let i = 0; i < 10; i++) {
        service.info(`Message ${i}: ${payload}`);
      }

      const logsDir = service.getLogsDirectory();
      const files = fs.readdirSync(logsDir);
      expect(files).toContain('application.log');
      expect(files.some(f => f.startsWith('application.') && f.endsWith('.log') && f !== 'application.log')).toBe(true);
    });
  });

  describe('Diagnostics API & Exporting', () => {
    it('generates a comprehensive diagnostics summary and report', () => {
      service.info('System boot');
      service.warn('Network latency detected');

      const appMeta = { version: '2.3.0', platform: 'win32' };
      const report = service.exportDiagnosticsReport(appMeta);

      expect(report.appMetadata.version).toBe('2.3.0');
      expect(report.diagnostics.initialized).toBe(true);
      expect(report.diagnostics.stats.infoCount).toBe(2); // 1 init + 1 boot
      expect(report.diagnostics.stats.warnCount).toBe(1);
      expect(report.diagnostics.logFiles.length).toBeGreaterThan(0);
    });

    it('clears logs safely when requested', () => {
      service.info('Line 1');
      service.error('Line 2');
      expect(service.getDiagnosticsSummary().recentEntries.length).toBeGreaterThan(0);

      const res = service.clearLogs();
      expect(res.success).toBe(true);
      expect(service.getDiagnosticsSummary().recentEntries.length).toBe(0);
    });
  });
});
