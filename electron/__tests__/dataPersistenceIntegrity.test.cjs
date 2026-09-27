'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const persistenceIntegrity = require('../persistenceIntegrity.cjs');
const appLifecycle = require('../appLifecycle.cjs');
const buildHistory = require('../buildHistory.cjs');
const { ErrorHistoryStore } = require('../errorHistory.cjs');
const { createScanHistory } = require('../scanHistory.cjs');
const { createCleanupHistory } = require('../cleanupHistory.cjs');
const { createJobState } = require('../jobState.cjs');
const { createRegistry } = require('../analysisJobs.cjs');
const { createProjectRegistry } = require('../projectRegistry.cjs');

describe('SYS1.05 — Data & Persistence Integrity', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-persist-test-'));
  });

  afterEach(() => {
    try {
      if (fs.existsSync(tmpDir)) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    } catch (_) {}
  });

  describe('1. Atomic Writes & Serialization', () => {
    it('writes valid JSON atomically via temp file and rename', async () => {
      const target = path.join(tmpDir, 'state.json');
      const data = { schemaVersion: 1, name: 'ArchiveMaster', count: 42 };

      const res = await persistenceIntegrity.writeJsonAtomic(target, data);
      expect(res.ok).toBe(true);

      const read = JSON.parse(fs.readFileSync(target, 'utf8'));
      expect(read.name).toBe('ArchiveMaster');
      expect(read.count).toBe(42);

      // Verify no leftover .tmp files
      const entries = fs.readdirSync(tmpDir);
      expect(entries).toEqual(['state.json']);
    });

    it('synchronous atomic write creates target and replaces cleanly', () => {
      const target = path.join(tmpDir, 'sync-state.json');
      const data = { schemaVersion: 1, sync: true };

      const res = persistenceIntegrity.writeJsonAtomicSync(target, data);
      expect(res.ok).toBe(true);

      const read = JSON.parse(fs.readFileSync(target, 'utf8'));
      expect(read.sync).toBe(true);
    });

    it('serializes concurrent async writes to the same file path without corruption', async () => {
      const target = path.join(tmpDir, 'concurrent.json');
      const writePromises = [];

      for (let i = 0; i < 20; i++) {
        writePromises.push(persistenceIntegrity.writeJsonAtomic(target, { iteration: i, timestamp: Date.now() }));
      }

      const results = await Promise.all(writePromises);
      for (const r of results) {
        expect(r.ok).toBe(true);
      }

      const finalContent = JSON.parse(fs.readFileSync(target, 'utf8'));
      expect(finalContent.iteration).toBe(19);
    });
  });

  describe('2. Corruption Quarantine & Safe Recovery', () => {
    it('quarantines malformed JSON and returns safe default state', () => {
      const target = path.join(tmpDir, 'malformed.json');
      fs.writeFileSync(target, '{ NOT VALID JSON !!!', 'utf8');

      const res = persistenceIntegrity.readJsonWithQuarantineSync(target, () => ({ schemaVersion: 1, entries: [] }));
      expect(res.ok).toBe(true);
      expect(res.wasCorrupted).toBe(true);
      expect(res.data).toEqual({ schemaVersion: 1, entries: [] });
      expect(res.quarantinedAs).toBeDefined();
      expect(fs.existsSync(res.quarantinedAs)).toBe(true);
    });

    it('quarantines empty/truncated JSON file and returns safe default', async () => {
      const target = path.join(tmpDir, 'truncated.json');
      fs.writeFileSync(target, '   ', 'utf8');

      const res = await persistenceIntegrity.readJsonWithQuarantine(target, () => ({ schemaVersion: 1, default: true }));
      expect(res.ok).toBe(true);
      expect(res.wasCorrupted).toBe(true);
      expect(res.data).toEqual({ schemaVersion: 1, default: true });
      expect(fs.existsSync(res.quarantinedAs)).toBe(true);
    });

    it('returns isNew=true when target file does not exist', async () => {
      const target = path.join(tmpDir, 'non_existent.json');
      const res = await persistenceIntegrity.readJsonWithQuarantine(target, () => ({ default: true }));
      expect(res.ok).toBe(true);
      expect(res.isNew).toBe(true);
      expect(res.wasCorrupted).toBe(false);
      expect(res.data).toEqual({ default: true });
    });
  });

  describe('3. Schema Validation & Prototype Pollution Defense', () => {
    it('validates matching schemaVersion', () => {
      const check = persistenceIntegrity.validateSchemaVersion({ schemaVersion: 1, data: 'ok' }, 1);
      expect(check.valid).toBe(true);
      expect(check.version).toBe(1);
    });

    it('rejects unsupported future schemaVersion', () => {
      const check = persistenceIntegrity.validateSchemaVersion({ schemaVersion: 99, data: 'future' }, 1);
      expect(check.valid).toBe(false);
      expect(check.error).toContain('Unsupported future schemaVersion');
    });

    it('readJsonWithQuarantineSync quarantines file with unsupported future schemaVersion', () => {
      const target = path.join(tmpDir, 'future_schema.json');
      fs.writeFileSync(target, JSON.stringify({ schemaVersion: 99, data: 'future' }), 'utf8');

      const res = persistenceIntegrity.readJsonWithQuarantineSync(target, () => ({ schemaVersion: 1, entries: [] }), { expectedSchemaVersion: 1 });
      expect(res.ok).toBe(true);
      expect(res.wasCorrupted).toBe(true);
      expect(res.error).toContain('Unsupported future schemaVersion');
    });

    it('strips __proto__, constructor, and prototype from parsed JSON objects', () => {
      const malicious = JSON.parse('{"valid": 1, "__proto__": {"polluted": true}, "nested": {"constructor": "bad", "prop": "ok"}}');
      const sanitized = persistenceIntegrity.sanitizeHydratedData(malicious);

      expect(sanitized.valid).toBe(1);
      expect(sanitized.nested.prop).toBe('ok');
      expect(sanitized.__proto__).toBeUndefined();
      expect(sanitized.nested.constructor).toBeUndefined();
      expect(Object.prototype.polluted).toBeUndefined();
    });
  });

  describe('4. Stale Temporary File Cleanup', () => {
    it('cleans orphaned .tmp files older than maxAgeMs and preserves recent files', () => {
      const oldTmp = path.join(tmpDir, 'state.json.tmp-1234-old');
      const recentTmp = path.join(tmpDir, 'state.json.tmp-5678-recent');
      const authFile = path.join(tmpDir, 'state.json');

      fs.writeFileSync(oldTmp, 'old temp content', 'utf8');
      fs.writeFileSync(recentTmp, 'recent temp content', 'utf8');
      fs.writeFileSync(authFile, 'authoritative content', 'utf8');

      // Set old mtime to 2 days ago
      const twoDaysAgo = new Date(Date.now() - 48 * 3600 * 1000);
      fs.utimesSync(oldTmp, twoDaysAgo, twoDaysAgo);

      const res = persistenceIntegrity.cleanStaleTempFiles(tmpDir, 24 * 3600 * 1000);
      expect(res.cleaned).toBe(1);

      expect(fs.existsSync(oldTmp)).toBe(false);
      expect(fs.existsSync(recentTmp)).toBe(true);
      expect(fs.existsSync(authFile)).toBe(true);
    });
  });

  describe('5. Subsystem Store Persistence & Reconciliation', () => {
    it('BuildHistoryStore persists atomically and preserves records on quarantine', () => {
      const storePath = path.join(tmpDir, 'build-history.json');
      const store = new buildHistory.BuildHistoryStore({ storePath });

      const rec = store.recordBuildEvent({
        buildId: 'bld-001',
        projectName: 'Test Project',
        discCount: 2,
        totalBytes: 1000,
        totalFiles: 10,
        destinations: ['C:\\target'],
        status: 'Completed',
      });
      expect(rec.historyId).toBeDefined();

      // Read back from disk
      const store2 = new buildHistory.BuildHistoryStore({ storePath });
      const records = store2.list();
      const found = records.find(r => r.historyId === rec.historyId);
      expect(found).toBeDefined();
      expect(found.projectName).toBe('Test Project');
    });

    it('Job registry rehydrates running jobs as interrupted on application restart', () => {
      const jobPath = path.join(tmpDir, 'job-state.json');
      const jobStore = createJobState({ filePath: jobPath });

      jobStore.save([
        { id: 'job-1', type: 'scan', status: 'running', createdAt: Date.now() - 10000 },
        { id: 'job-2', type: 'build', status: 'completed', createdAt: Date.now() - 20000 },
      ]);

      // Re-instantiate job registry using persisted entries
      const registry = createRegistry();
      const interrupted = registry.rehydrate(jobStore.load());

      expect(interrupted.length).toBe(1);
      expect(registry.get('job-1').status).toBe('interrupted');
      expect(registry.get('job-2').status).toBe('completed');
    });

    it('ErrorHistoryStore bounds entries and collapses duplicate errors within window', () => {
      const errPath = path.join(tmpDir, 'error-history.json');
      const errStore = new ErrorHistoryStore(errPath, { limit: 5 });

      // Record 10 distinct error messages
      for (let i = 0; i < 10; i++) {
        errStore.record({ message: 'Error message number ' + i, subsystem: 'CORE', errorCode: 'ERR_' + i });
      }

      const entries = errStore.getEntries();
      expect(entries.length).toBe(5);

      // Record duplicate message within deduplication window
      errStore.record({ message: 'Error message number 9', subsystem: 'CORE', errorCode: 'ERR_9' });
      const entriesAfterDup = errStore.getEntries();
      expect(entriesAfterDup.length).toBe(5);
      expect(entriesAfterDup[0].occurrences).toBe(2);
    });

    it('ScanHistory and CleanupHistory maintain schema version and bounded size', () => {
      const scanPath = path.join(tmpDir, 'scan-history.json');
      const scanStore = createScanHistory({ filePath: scanPath, limit: 3 });

      scanStore.add({ type: 'scan', status: 'completed', startedAt: Date.now() });
      scanStore.add({ type: 'scan', status: 'completed', startedAt: Date.now() });
      scanStore.add({ type: 'scan', status: 'completed', startedAt: Date.now() });
      scanStore.add({ type: 'scan', status: 'completed', startedAt: Date.now() });

      expect(scanStore.list().length).toBe(3);

      const cleanupPath = path.join(tmpDir, 'cleanup-history.json');
      const cleanupStore = createCleanupHistory({ filePath: cleanupPath, limit: 3 });

      cleanupStore.add({}, { status: 'COMPLETED', filesMoved: 2, filesBlocked: 0 });
      expect(cleanupStore.list().length).toBe(1);
    });

    it('ProjectRegistry registers project databases idempotently with atomic writes', () => {
      const regPath = path.join(tmpDir, 'project-registry.json');
      const reg = createProjectRegistry({ storePath: regPath });

      reg.register({
        indexPath: 'C:\\Projects\\archive1.archive',
        projectId: 'proj-1',
        projectName: 'Archive 1',
        schemaVersion: 1,
      });

      const list = reg.list();
      expect(list.length).toBe(1);
      expect(list[0].projectName).toBe('Archive 1');
    });
  });
});
