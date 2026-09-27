'use strict';

// SYS1.02 — Application State, Lifecycle & Recovery Unit Tests
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const {
  LIFECYCLE_STATUS,
  createLifecycleManager,
  readJsonWithQuarantineSync,
  readJsonWithQuarantine,
  writeJsonAtomic,
  writeJsonAtomicSync,
  quarantineCorruptFile,
} = require('../appLifecycle.cjs');

describe('SYS1.02 — Application State, Lifecycle & Recovery', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'am-sys102-test-'));
  });

  afterEach(async () => {
    if (tempDir && fs.existsSync(tempDir)) {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  describe('Lifecycle State Management', () => {
    it('SYS1-02-01: initializes in INITIALIZING state and transitions to READY', () => {
      const lm = createLifecycleManager();
      expect(lm.status).toBe(LIFECYCLE_STATUS.INITIALIZING);
      
      const state1 = lm.getLifecycleState();
      expect(state1.status).toBe('initializing');
      expect(typeof state1.uptimeSec).toBe('number');
      expect(state1.pid).toBe(process.pid);
      expect(state1.activeOperations.scansCount).toBe(0);

      lm.setReady();
      expect(lm.status).toBe(LIFECYCLE_STATUS.READY);
      const state2 = lm.getLifecycleState();
      expect(state2.status).toBe('ready');
    });

    it('SYS1-02-02: accurately tracks registered operations and job counts', () => {
      const lm = createLifecycleManager();
      lm.setReady();

      let activeScans = 2;
      let activeBuilds = 1;
      let dupActive = true;

      lm.registerOperationTracker(() => ({
        scansCount: activeScans,
        buildsCount: activeBuilds,
        verificationsCount: 0,
        duplicateAnalysisActive: dupActive,
        inferencesCount: 1,
        catalogServersCount: 1,
      }));

      lm.registerJobTracker(() => ({
        running: 3,
        cancelling: 1,
        completed: 10,
        failed: 2,
        cancelled: 1,
        interrupted: 4,
        total: 21,
      }));

      const state = lm.getLifecycleState();
      expect(state.activeOperations.scansCount).toBe(2);
      expect(state.activeOperations.buildsCount).toBe(1);
      expect(state.activeOperations.duplicateAnalysisActive).toBe(true);
      expect(state.activeOperations.inferencesCount).toBe(1);
      expect(state.activeOperations.catalogServersCount).toBe(1);
      expect(state.jobCounts.running).toBe(3);
      expect(state.jobCounts.interrupted).toBe(4);
      expect(state.jobCounts.total).toBe(21);
      expect(state.memory).toHaveProperty('rss');
      expect(state.memory).toHaveProperty('heapUsed');
    });

    it('SYS1-02-03: executes shutdown hooks in sequence and handles timeouts safely', async () => {
      const lm = createLifecycleManager();
      const events = [];

      lm.registerShutdownHook('hook-1', () => {
        events.push('hook-1-executed');
      });

      lm.registerShutdownHook('hook-async', async () => {
        await new Promise((r) => setTimeout(r, 10));
        events.push('hook-async-executed');
      });

      // Hook with short timeout that fails
      lm.registerShutdownHook('hook-slow', async () => {
        await new Promise((r) => setTimeout(r, 200));
        events.push('hook-slow-should-not-run');
      }, 30);

      const res = await lm.shutdown();
      expect(res.ok).toBe(true);
      expect(lm.status).toBe(LIFECYCLE_STATUS.TERMINATED);
      expect(events).toContain('hook-1-executed');
      expect(events).toContain('hook-async-executed');
      expect(res.results.find((r) => r.name === 'hook-slow')?.ok).toBe(false);

      // Idempotent secondary shutdown
      const res2 = await lm.shutdown();
      expect(res2.ok).toBe(true);
      expect(res2.alreadyShuttingDown).toBe(true);
    });

    it('SYS1-02-04: handles throwing hooks without halting the shutdown sequence', async () => {
      const lm = createLifecycleManager();
      const events = [];

      lm.registerShutdownHook('hook-error', () => {
        throw new Error('Intentional hook failure');
      });

      lm.registerShutdownHook('hook-after-error', () => {
        events.push('after-error-ran');
      });

      const res = await lm.shutdown();
      expect(res.ok).toBe(true);
      expect(res.results[0].ok).toBe(false);
      expect(res.results[0].error).toContain('Intentional hook failure');
      expect(res.results[1].ok).toBe(true);
      expect(events).toContain('after-error-ran');
      expect(lm.status).toBe(LIFECYCLE_STATUS.TERMINATED);
    });
  });

  describe('Non-Destructive Persistence Quarantine & Atomic Writes', () => {
    it('SYS1-02-05: reads valid JSON correctly', async () => {
      const filePath = path.join(tempDir, 'valid.json');
      await fsp.writeFile(filePath, JSON.stringify({ key: 'value', num: 42 }), 'utf8');

      const res = await readJsonWithQuarantine(filePath, () => ({ default: true }));
      expect(res.ok).toBe(true);
      expect(res.data).toEqual({ key: 'value', num: 42 });
      expect(res.isNew).toBe(false);
      expect(res.wasCorrupted).toBe(false);
    });

    it('SYS1-02-06: returns clean default on non-existent file', async () => {
      const filePath = path.join(tempDir, 'non-existent.json');
      const res = await readJsonWithQuarantine(filePath, () => ({ fallback: true }));
      expect(res.ok).toBe(true);
      expect(res.data).toEqual({ fallback: true });
      expect(res.isNew).toBe(true);
      expect(res.wasCorrupted).toBe(false);
    });

    it('SYS1-02-07: quarantines corrupted JSON file and falls back to default non-destructively', async () => {
      const filePath = path.join(tempDir, 'corrupted.json');
      // Truncated/malformed JSON
      await fsp.writeFile(filePath, '{"key": "value", "truncated": ', 'utf8');

      const res = await readJsonWithQuarantine(filePath, () => ({ defaultState: true }));
      expect(res.ok).toBe(true);
      expect(res.data).toEqual({ defaultState: true });
      expect(res.wasCorrupted).toBe(true);
      expect(res.quarantinedAs).toBeTruthy();
      expect(fs.existsSync(res.quarantinedAs)).toBe(true);

      // Original corrupted content is preserved in quarantine file
      const quarantinedContent = await fsp.readFile(res.quarantinedAs, 'utf8');
      expect(quarantinedContent).toBe('{"key": "value", "truncated": ');

      // Original file was renamed/cleared from the main path
      expect(fs.existsSync(filePath)).toBe(false);
    });

    it('SYS1-02-08: synchronous readJsonWithQuarantineSync handles valid, missing and corrupt files', () => {
      const validPath = path.join(tempDir, 'sync-valid.json');
      fs.writeFileSync(validPath, JSON.stringify({ a: 1 }), 'utf8');
      const r1 = readJsonWithQuarantineSync(validPath, () => ({}));
      expect(r1.ok).toBe(true);
      expect(r1.data).toEqual({ a: 1 });

      const missingPath = path.join(tempDir, 'sync-missing.json');
      const r2 = readJsonWithQuarantineSync(missingPath, () => ({ initial: true }));
      expect(r2.ok).toBe(true);
      expect(r2.data).toEqual({ initial: true });
      expect(r2.isNew).toBe(true);

      const corruptPath = path.join(tempDir, 'sync-corrupt.json');
      fs.writeFileSync(corruptPath, '{ BAD JSON }', 'utf8');
      const r3 = readJsonWithQuarantineSync(corruptPath, () => ({ recovered: true }));
      expect(r3.ok).toBe(true);
      expect(r3.data).toEqual({ recovered: true });
      expect(r3.wasCorrupted).toBe(true);
      expect(fs.existsSync(r3.quarantinedAs)).toBe(true);
    });

    it('SYS1-02-09: writeJsonAtomic and writeJsonAtomicSync write atomically via temp files', async () => {
      const targetPath = path.join(tempDir, 'subdir', 'atomic.json');
      const data = { name: 'ArchiveMaster', version: '1.0.0' };

      const resAsync = await writeJsonAtomic(targetPath, data);
      expect(resAsync.ok).toBe(true);
      expect(fs.existsSync(targetPath)).toBe(true);

      const readBack = JSON.parse(await fsp.readFile(targetPath, 'utf8'));
      expect(readBack).toEqual(data);

      const targetPathSync = path.join(tempDir, 'subdir2', 'atomic-sync.json');
      const resSync = writeJsonAtomicSync(targetPathSync, { sync: true });
      expect(resSync.ok).toBe(true);
      expect(fs.existsSync(targetPathSync)).toBe(true);
    });

    it('SYS1-02-10: subsequent write after quarantine produces a clean, valid file', async () => {
      const targetPath = path.join(tempDir, 'settings.json');
      // Simulate corrupted file
      await fsp.writeFile(targetPath, '{corrupted: invalid}', 'utf8');

      // Read with quarantine
      const readRes = await readJsonWithQuarantine(targetPath, () => ({ theme: 'dark', defaultSourceFolder: '' }));
      expect(readRes.wasCorrupted).toBe(true);
      expect(readRes.data.theme).toBe('dark');

      // Write fresh settings
      const nextSettings = { ...readRes.data, theme: 'light', language: 'pt' };
      const writeRes = await writeJsonAtomic(targetPath, nextSettings);
      expect(writeRes.ok).toBe(true);

      // Verify that next read is clean and not marked corrupted
      const secondRead = await readJsonWithQuarantine(targetPath, () => ({}));
      expect(secondRead.wasCorrupted).toBe(false);
      expect(secondRead.data.theme).toBe('light');
      expect(secondRead.data.language).toBe('pt');
    });
  });

  describe('Graceful Shutdown & Interrupted Job Reconciler', () => {
    it('SYS1-02-11: marks running operations as interrupted during shutdown', async () => {
      const lm = createLifecycleManager();
      lm.setReady();

      const mockJobs = [
        { id: 'job_1', type: 'workspace-scan', status: 'running', createdAt: Date.now() - 5000 },
        { id: 'job_2', type: 'duplicate-analysis', status: 'cancelling', createdAt: Date.now() - 3000 },
        { id: 'job_3', type: 'build', status: 'completed', createdAt: Date.now() - 10000 },
      ];

      lm.registerShutdownHook('reconcile-jobs', () => {
        for (const j of mockJobs) {
          if (j.status === 'running' || j.status === 'cancelling') {
            j.status = 'interrupted';
            j.error = 'Interrupted by shutdown';
            j.finishedAt = Date.now();
          }
        }
      });

      await lm.shutdown();

      expect(mockJobs[0].status).toBe('interrupted');
      expect(mockJobs[0].error).toBe('Interrupted by shutdown');
      expect(mockJobs[1].status).toBe('interrupted');
      expect(mockJobs[2].status).toBe('completed');
    });

    it('SYS1-02-12: shuts down active scans and builds cleanly', async () => {
      const lm = createLifecycleManager();
      lm.setReady();

      const activeScans = new Map([
        ['scan_1', { canceled: false, paths: ['/test'] }],
        ['scan_2', { canceled: false, paths: ['/test2'] }],
      ]);

      const activeBuilds = new Map([
        ['build_1', { canceled: false, paused: false }],
      ]);

      lm.registerShutdownHook('cancel-scans', () => {
        for (const [, s] of activeScans) s.canceled = true;
      });

      lm.registerShutdownHook('cancel-builds', () => {
        for (const [, b] of activeBuilds) b.canceled = true;
      });

      await lm.shutdown();

      expect(activeScans.get('scan_1').canceled).toBe(true);
      expect(activeScans.get('scan_2').canceled).toBe(true);
      expect(activeBuilds.get('build_1').canceled).toBe(true);
    });
  });

  describe('Terminology Governance', () => {
    it('SYS1-02-13: appLifecycle source code strictly contains ZERO backup terminology', async () => {
      const source = await fsp.readFile(path.join(__dirname, '../appLifecycle.cjs'), 'utf8');
      const lower = source.toLowerCase();
      expect(lower).not.toContain('backup');
      expect(lower).not.toContain('back-up');
      expect(lower).not.toContain('backing up');
    });
  });
});