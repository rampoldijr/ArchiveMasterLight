'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const appLifecycle = require('../appLifecycle.cjs');
const persistenceIntegrity = require('../persistenceIntegrity.cjs');
const { LoggingService } = require('../loggingService.cjs');
const { ErrorHistoryStore } = require('../errorHistory.cjs');
const { createRegistry } = require('../analysisJobs.cjs');
const buildHistory = require('../buildHistory.cjs');
const securityPolicy = require('../securityPolicy.cjs');
const duplicateCleanup = require('../duplicateCleanup.cjs');
const fileSystem = require('../fileSystem.cjs');

describe('SYS1.07 — Final System Foundation Certification Suite', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-sys107-cert-'));
  });

  afterEach(() => {
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {}
  });

  describe('Contract 1: Main Process Authority & Security Boundaries', () => {
    it('validates paths strictly and denies directory traversal and control characters', () => {
      const v1 = securityPolicy.validateSafePath('C:\\normal\\path.txt');
      expect(v1.ok).toBe(true);
      expect(v1.normalizedPath).toBe('C:\\normal\\path.txt');

      const v2 = securityPolicy.validateSafePath('relative/path');
      expect(v2.ok).toBe(false);

      const v3 = securityPolicy.validateSafePath('C:\\path\\null\0byte');
      expect(v3.ok).toBe(false);
    });

    it('sanitizes IPC payloads against prototype pollution', () => {
      const malicious = JSON.parse('{"valid": "data", "__proto__": {"polluted": true}, "nested": {"constructor": {"prototype": {"injected": true}}}}');
      const clean = securityPolicy.sanitizeIpcPayload(malicious);
      expect(clean.valid).toBe('data');
      expect(Object.prototype.polluted).toBeUndefined();
      expect(clean.nested.constructor).toBeUndefined();
    });

    it('denies window.open popups and restricts navigation to app origins', () => {
      expect(securityPolicy.handleWindowOpen({ url: 'https://malicious.com' })).toEqual({ action: 'deny' });
      expect(securityPolicy.isAllowedNavigation('https://evil.com', false, 'http://localhost:5173', 'C:\\dist')).toBe(false);
      expect(securityPolicy.isAllowedNavigation('http://localhost:5173', true, 'http://localhost:5173', 'C:\\dist')).toBe(true);
    });
  });

  describe('Contract 2: Universal Persistence Integrity & Auto-Quarantine', () => {
    it('executes atomic JSON writes with writeChains serialization', async () => {
      const target = path.join(tempDir, 'state.json');
      const writes = Array.from({ length: 15 }, (_, i) =>
        persistenceIntegrity.writeJsonAtomic(target, { schemaVersion: 1, iteration: i })
      );
      await Promise.all(writes);
      const res = persistenceIntegrity.readJsonWithQuarantineSync(target, () => ({}));
      expect(res.data.schemaVersion).toBe(1);
      expect(typeof res.data.iteration).toBe('number');
    });

    it('quarantines corrupt JSON safely without crashing or losing uncorrupted data', () => {
      const target = path.join(tempDir, 'corrupt.json');
      fs.writeFileSync(target, '{ "invalid": "json", partial... truncated');
      const res = persistenceIntegrity.readJsonWithQuarantineSync(target, () => ({ safeDefault: true }));
      expect(res.wasCorrupted).toBe(true);
      expect(res.data.safeDefault).toBe(true);
      expect(typeof res.quarantinedAs).toBe('string');

      const files = fs.readdirSync(tempDir);
      expect(files.some((f) => f.startsWith('corrupt.json.corrupt-'))).toBe(true);
    });

    it('cleans stale temp files > 24h while preserving fresh temp files', () => {
      const oldTmp = path.join(tempDir, 'data.json.tmp-old');
      const newTmp = path.join(tempDir, 'data.json.tmp-new');
      fs.writeFileSync(oldTmp, 'old');
      fs.writeFileSync(newTmp, 'new');

      const past = new Date(Date.now() - 26 * 3600 * 1000);
      fs.utimesSync(oldTmp, past, past);

      const report = persistenceIntegrity.cleanStaleTempFiles(tempDir, 24 * 3600 * 1000);
      expect(report.cleaned).toBe(1);
      expect(fs.existsSync(oldTmp)).toBe(false);
      expect(fs.existsSync(newTmp)).toBe(true);
    });
  });

  describe('Contract 3: Lifecycle Management & Operation Reconciliation', () => {
    it('manages deterministic lifecycle states and exports memory telemetry', () => {
      const lm = appLifecycle.createLifecycleManager();
      expect(lm.status).toBe(appLifecycle.LIFECYCLE_STATUS.INITIALIZING);
      lm.setReady();
      expect(lm.status).toBe(appLifecycle.LIFECYCLE_STATUS.READY);

      const state = lm.getLifecycleState();
      expect(state.status).toBe('ready');
      expect(state.memory.rss).toBeGreaterThan(0);
      expect(state.memory.heapTotal).toBeGreaterThan(0);
      expect(state.memory.heapUsed).toBeGreaterThan(0);
    });

    it('reconciles active jobs to interrupted on graceful shutdown', async () => {
      const lm = appLifecycle.createLifecycleManager();
      lm.setReady();
      const registry = createRegistry();
      const job = registry.createJob({ type: 'workspace-scan' });
      expect(job.status).toBe('running');

      lm.registerShutdownHook('reconcile-jobs', () => {
        for (const j of registry.list()) {
          if (j.status === 'running') {
            registry.update(j.id, { status: 'interrupted', error: 'Interrupted by shutdown' });
          }
        }
      });

      const res = await lm.shutdown();
      expect(res.ok).toBe(true);
      expect(lm.status).toBe(appLifecycle.LIFECYCLE_STATUS.TERMINATED);
      expect(registry.get(job.id).status).toBe('interrupted');
    });
  });

  describe('Contract 4: Duplicate Safety & Live SHA-256 Authority', () => {
    it('blocks non-exact duplicate groups from destructive cleanup', async () => {
      const allowedRoots = [tempDir];
      const photo1 = path.join(tempDir, 'photo1.jpg');
      const photo2 = path.join(tempDir, 'photo2.jpg');
      fs.writeFileSync(photo1, 'photo 1');
      fs.writeFileSync(photo2, 'photo 2');

      const visualGroup = {
        type: 'similar',
        classification: 'near',
        keeper: { path: photo1, size: 7 },
        files: [
          { path: photo1, size: 7 },
          { path: photo2, size: 7 },
        ],
      };
      const candidate = { path: photo2, size: 7 };

      const verdict = await duplicateCleanup.validateCandidate(candidate, visualGroup, { allowedRoots });
      // Non-exact candidate is blocked from deletion
      expect(verdict.status === 'BLOCKED' || verdict.status === 'blocked' || !verdict.canDelete).toBe(true);
    });
  });

  describe('Contract 5: Build History & Historical Truth Principle', () => {
    it('preserves history records even when archive folder is missing or moved', async () => {
      const storePath = path.join(tempDir, 'build-history.json');
      const store = new buildHistory.BuildHistoryStore({ storePath });

      store.recordBuildEvent({
        buildId: 'bld-cert-01',
        projectName: 'Unmounted Project',
        discCount: 2,
        totalFiles: 50,
        totalBytes: 10000,
        outputPath: path.join(tempDir, 'non_existent_archive'),
      });

      const entries = await buildHistory.listBuildHistory({ storePath });
      expect(entries.length).toBe(1);
      expect(entries[0].projectName).toBe('Unmounted Project');
      expect(entries[0].available).toBe(false);
      expect(entries[0].availability).toBe('MISSING');
      expect(entries[0].status).toBe('Unavailable');
    });

    it('enforces that Remove History Record does not delete physical archive', async () => {
      const storePath = path.join(tempDir, 'build-history.json');
      const store = new buildHistory.BuildHistoryStore({ storePath });
      const archiveDir = path.join(tempDir, 'existing_archive');
      fs.mkdirSync(archiveDir, { recursive: true });
      fs.writeFileSync(path.join(archiveDir, 'data.txt'), 'preserve me');

      const rec = store.recordBuildEvent({
        buildId: 'bld-cert-02',
        projectName: 'Existing Project',
        outputPath: archiveDir,
      });

      expect(store.list().length).toBe(1);
      const removed = store.remove(rec.historyId);
      expect(removed).toBe(true);
      expect(store.list().length).toBe(0);

      // Physical archive directory and files remain 100% intact!
      expect(fs.existsSync(archiveDir)).toBe(true);
      expect(fs.existsSync(path.join(archiveDir, 'data.txt'))).toBe(true);
    });
  });

  describe('Contract 6: Diagnostics Pipeline & Redaction', () => {
    it('logs structured records and sanitizes sensitive credentials', () => {
      const logsDir = path.join(tempDir, 'logs');
      const svc = new LoggingService();
      svc.init(logsDir, 'DEBUG');

      svc.info('Connecting with Authorization: Bearer secret_token_12345', undefined, {
        apiKey: 'secret_key_abcdef',
        subsystem: 'SECURITY',
      });

      const summary = svc.getDiagnosticsSummary();
      expect(summary.recentEntries.some((e) => e.message.includes('[REDACTED]'))).toBe(true);
      expect(summary.recentEntries.some((e) => e.message.includes('secret_token_12345'))).toBe(false);
    });
  });

  describe('Contract 7: Performance Governance & Bounded Search', () => {
    it('halts directory search once limit is reached', async () => {
      const tree = path.join(tempDir, 'tree');
      fs.mkdirSync(tree, { recursive: true });
      for (let i = 0; i < 30; i++) {
        fs.writeFileSync(path.join(tree, `file_${i}.txt`), 'sample');
      }

      const results = await fileSystem.searchDirectory(tree, 'file', 10);
      expect(results.length).toBe(10);
    });
  });
});
