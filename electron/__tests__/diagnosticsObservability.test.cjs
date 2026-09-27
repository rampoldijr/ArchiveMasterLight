'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { ErrorHistoryStore } = require('../errorHistory.cjs');
const { LoggingService } = require('../loggingService.cjs');

describe('SYS1.03 — Diagnostics, Observability & Error History', () => {
  let tmpDir;
  let errorHistoryFile;
  let logFile;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-diag-test-'));
    errorHistoryFile = path.join(tmpDir, 'error-history.json');
    logFile = path.join(tmpDir, 'test.log');
  });

  afterEach(() => {
    try {
      if (fs.existsSync(tmpDir)) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    } catch (_) {}
  });

  describe('ErrorHistoryStore', () => {
    it('initializes empty file and handles basic persistence', () => {
      const store = new ErrorHistoryStore(errorHistoryFile, { maxEntries: 10 });
      const entries = store.getEntries();
      expect(entries).toEqual([]);
      expect(fs.existsSync(errorHistoryFile)).toBe(true);
    });

    it('records and queries error events with metadata', () => {
      const store = new ErrorHistoryStore(errorHistoryFile);
      const rec = store.recordError({
        message: 'Destination drive disconnected',
        subsystem: 'BUILD',
        severity: 'critical',
        errorCode: 'ERR_DEST_DISCONNECTED',
        operationId: 'op-build-123',
        details: { driveLetter: 'E:' },
        stack: 'Error: Destination drive disconnected\n    at buildEngine.cjs:42'
      });

      expect(rec.id).toBeDefined();
      expect(rec.subsystem).toBe('BUILD');
      expect(rec.severity).toBe('critical');
      expect(rec.occurrences).toBe(1);

      const fetched = store.getEntries();
      expect(fetched.length).toBe(1);
      expect(fetched[0].message).toBe('Destination drive disconnected');
      expect(fetched[0].details).toEqual({ driveLetter: 'E:' });
    });

    it('deduplicates identical errors occurring in short intervals', () => {
      const store = new ErrorHistoryStore(errorHistoryFile, { deduplicationWindowMs: 5000 });
      store.recordError({
        message: 'Socket timeout',
        subsystem: 'SERVER',
        errorCode: 'ETIMEDOUT'
      });

      const second = store.recordError({
        message: 'Socket timeout',
        subsystem: 'SERVER',
        errorCode: 'ETIMEDOUT'
      });

      expect(second.occurrences).toBe(2);
      const all = store.getEntries();
      expect(all.length).toBe(1);
      expect(all[0].occurrences).toBe(2);
    });

    it('bounds history size to maxEntries', () => {
      const store = new ErrorHistoryStore(errorHistoryFile, { maxEntries: 3, deduplicationWindowMs: 0 });
      for (let i = 1; i <= 5; i++) {
        store.recordError({
          message: 'Error ' + i,
          subsystem: 'SCAN'
        });
      }

      const all = store.getEntries();
      expect(all.length).toBe(3);
      // Newest should be at index 0
      expect(all[0].message).toBe('Error 5');
      expect(all[1].message).toBe('Error 4');
      expect(all[2].message).toBe('Error 3');
    });

    it('supports filtering by subsystem, severity, and search term', () => {
      const store = new ErrorHistoryStore(errorHistoryFile, { deduplicationWindowMs: 0 });
      store.recordError({ message: 'Catalog parse error', subsystem: 'SERVER', severity: 'error' });
      store.recordError({ message: 'EXIF parse failed', subsystem: 'SCAN', severity: 'warn' });
      store.recordError({ message: 'Disk space exhausted', subsystem: 'BUILD', severity: 'critical' });

      const serverOnly = store.getEntries({ subsystem: 'SERVER' });
      expect(serverOnly.length).toBe(1);
      expect(serverOnly[0].subsystem).toBe('SERVER');

      const criticalOnly = store.getEntries({ severity: 'critical' });
      expect(criticalOnly.length).toBe(1);
      expect(criticalOnly[0].message).toBe('Disk space exhausted');
      const searchExif = store.getEntries({ search: 'EXIF' });
      expect(searchExif.length).toBe(1);
      expect(searchExif[0].message).toBe('EXIF parse failed');
    });

    it('clears error history and persists empty state', () => {
      const store = new ErrorHistoryStore(errorHistoryFile);
      store.recordError({ message: 'Some error', subsystem: 'UI' });
      expect(store.getEntries().length).toBe(1);

      const cleared = store.clear();
      expect(cleared.ok).toBe(true);
      expect(store.getEntries().length).toBe(0);

      const reloaded = new ErrorHistoryStore(errorHistoryFile);
      expect(reloaded.getEntries().length).toBe(0);
    });

    it('safely quarantines corrupted error-history.json and recovers cleanly', () => {
      fs.writeFileSync(errorHistoryFile, '{ corrupt invalid json ... broken');
      const store = new ErrorHistoryStore(errorHistoryFile);
      const entries = store.getEntries();
      expect(entries).toEqual([]);

      const files = fs.readdirSync(tmpDir);
      const quarantineFile = files.find(f => f.startsWith('error-history.json.corrupt'));
      expect(quarantineFile).toBeDefined();

      store.recordError({ message: 'Recovery test', subsystem: 'CORE' });
      expect(store.getEntries().length).toBe(1);
    });
  });

  describe('LoggingService Structured Metadata & Subsystems', () => {
    it('attaches structured metadata (subsystem, operationId, errorCode, durationMs)', () => {
      const errorStore = new ErrorHistoryStore(errorHistoryFile);
      const logger = new LoggingService({ logFilePath: logFile, errorHistoryStore: errorStore });

      logger.info('Scan operation initiated', {
        subsystem: 'SCAN',
        operationId: 'op-scan-99',
        durationMs: 15.4,
        details: { totalPaths: 3 }
      });

      const summary = logger.getSummary();
      expect(summary.totalLogs).toBeGreaterThan(0);
      const entry = summary.recentLogs.find(l => l.message === 'Scan operation initiated');
      expect(entry).toBeDefined();
      expect(entry.subsystem).toBe('SCAN');
      expect(entry.operationId).toBe('op-scan-99');
      expect(entry.durationMs).toBe(15.4);
      expect(entry.details).toEqual({ totalPaths: 3 });
    });

    it('normalizes subsystem names correctly', () => {
      const logger = new LoggingService({ logFilePath: logFile });
      logger.info('Lifecycle hook invoked', { subsystem: 'lifecycle' });
      const summary = logger.getSummary();
      const entry = summary.recentLogs.find(l => l.message === 'Lifecycle hook invoked');
      expect(entry.subsystem).toBe('LIFECYCLE');
    });

    it('forwards error logs to attached ErrorHistoryStore automatically', () => {
      const errorStore = new ErrorHistoryStore(errorHistoryFile);
      const logger = new LoggingService({ logFilePath: logFile, errorHistoryStore: errorStore });

      logger.error('Verification failed on Disc 2', {
        subsystem: 'VERIFY',
        errorCode: 'ERR_CHECKSUM_MISMATCH',
        operationId: 'op-verify-1',
        details: { discIndex: 2, badFile: 'image.raw' }
      });

      const errors = errorStore.getEntries();
      expect(errors.length).toBe(1);
      expect(errors[0].message).toBe('Verification failed on Disc 2');
      expect(errors[0].subsystem).toBe('VERIFY');
      expect(errors[0].errorCode).toBe('ERR_CHECKSUM_MISMATCH');
      expect(errors[0].details).toEqual({ discIndex: 2, badFile: 'image.raw' });
    });

    it('exports sanitized diagnostics bundle with redactions', () => {
      const errorStore = new ErrorHistoryStore(errorHistoryFile);
      const logger = new LoggingService({ logFilePath: logFile, errorHistoryStore: errorStore });

      logger.info('User authenticated with token secret_api_key_12345678', {
        subsystem: 'IPC',
        details: { apiKey: 'secret-12345', password: 'supersecretpassword' }
      });

      const exported = logger.exportDiagnostics({
        theme: 'dark',
        userAuth: 'Bearer confidential-token-xyz'
      });

      expect(exported.timestamp).toBeDefined();
      expect(exported.system).toBeDefined();
      expect(exported.logs).toBeDefined();
      expect(exported.errorHistory).toBeDefined();

      const exportedJson = JSON.stringify(exported);
      expect(exportedJson).not.toContain('confidential-token-xyz');
      expect(exportedJson).not.toContain('supersecretpassword');
      expect(exportedJson).toContain('[REDACTED]');
    });
  });
});
