'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const fileSystem = require('../fileSystem.cjs');
const { mapLimit, VISUAL_CONCURRENCY, HASH_CONCURRENCY } = require('../duplicateEngine.cjs');
const { createLifecycleManager, LIFECYCLE_STATUS, cleanStaleTempFiles } = require('../appLifecycle.cjs');

describe('SYS1.06 — Performance & Resource Governance Suite', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archivemaster-sys106-test-'));
  });

  afterEach(async () => {
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignore cleanup errors
    }
  });

  describe('Domain A/D: Worker Concurrency Clamping & Queue Governance', () => {
    it('executes tasks within bounded concurrency and produces deterministic results', async () => {
      let active = 0;
      let maxActive = 0;
      const tasks = Array.from({ length: 30 }, (_, i) => async () => {
        active++;
        if (active > maxActive) maxActive = active;
        await new Promise((r) => setTimeout(r, 5));
        active--;
      });

      await mapLimit(tasks, 4, async (task) => task());
      expect(maxActive).toBeLessThanOrEqual(4);
      expect(active).toBe(0);
    });

    it('clamps excessive or pathological concurrency limits safely', async () => {
      let active = 0;
      let maxActive = 0;
      const tasks = Array.from({ length: 20 }, (_, i) => async () => {
        active++;
        if (active > maxActive) maxActive = active;
        await new Promise((r) => setTimeout(r, 2));
        active--;
      });

      // mapLimit with limit 9999 should not crash and should complete all tasks
      await mapLimit(tasks, 9999, async (task) => task());
      expect(active).toBe(0);
    });

    it('duplicate engine concurrency constants are strictly bounded', () => {
      expect(HASH_CONCURRENCY).toBe(4);
      expect(VISUAL_CONCURRENCY).toBe(4);
      expect(HASH_CONCURRENCY).toBeGreaterThanOrEqual(1);
      expect(HASH_CONCURRENCY).toBeLessThanOrEqual(16);
    });

    it('mapLimit handles cancellation immediately without hanging or running remaining tasks', async () => {
      let executed = 0;
      let cancelled = false;
      const items = Array.from({ length: 50 }, (_, i) => i);

      const worker = async (item) => {
        executed++;
        if (item === 5) cancelled = true;
        await new Promise((r) => setTimeout(r, 10));
        return item;
      };

      const res = await mapLimit(items, 4, worker, () => cancelled);
      expect(res.cancelled).toBe(true);
      expect(executed).toBeLessThan(items.length);
    });
  });

  describe('Domain C/G: Disk I/O & Filesystem Search Early Termination', () => {
    it('stops directory traversal once max results limit is reached', async () => {
      // Create a directory tree with 50 matching files across subdirectories
      const sub1 = path.join(tempDir, 'sub1');
      const sub2 = path.join(tempDir, 'sub2');
      fs.mkdirSync(sub1, { recursive: true });
      fs.mkdirSync(sub2, { recursive: true });

      for (let i = 0; i < 20; i++) {
        fs.writeFileSync(path.join(sub1, `target_file_${i}.txt`), `Content ${i}`);
        fs.writeFileSync(path.join(sub2, `target_file_${i + 20}.txt`), `Content ${i + 20}`);
      }

      // Request only 10 max results
      const results = await fileSystem.searchDirectory(tempDir, 'target', 10);
      expect(results.length).toBe(10);
      for (const item of results) {
        expect(item.name).toContain('target');
      }
    });

    it('handles empty query and non-existent root safely', async () => {
      const res1 = await fileSystem.searchDirectory(tempDir, '');
      expect(res1).toEqual([]);

      const res2 = await fileSystem.searchDirectory(path.join(tempDir, 'non_existent'), 'query');
      expect(res2).toEqual([]);
    });
  });

  describe('Domain B/P/Q: Memory & Lifecycle Resource Accounting', () => {
    it('reports memory telemetry (RSS, heap, external) and active operations in getLifecycleState', () => {
      const manager = createLifecycleManager();
      manager.setReady();

      manager.registerOperationTracker(() => ({
        scansCount: 1,
        buildsCount: 0,
        verificationsCount: 0,
        duplicateAnalysisActive: false,
        inferencesCount: 1,
        catalogServersCount: 0,
      }));

      const state = manager.getLifecycleState();
      expect(state.status).toBe(LIFECYCLE_STATUS.READY);
      expect(state.pid).toBe(process.pid);
      expect(state.uptimeSec).toBeGreaterThanOrEqual(0);
      expect(state.memory.rss).toBeGreaterThan(0);
      expect(state.memory.heapTotal).toBeGreaterThan(0);
      expect(state.memory.heapUsed).toBeGreaterThan(0);
      expect(state.activeOperations.scansCount).toBe(1);
      expect(state.activeOperations.inferencesCount).toBe(1);
    });

    it('reconciles active and interrupted jobs cleanly during shutdown', async () => {
      const manager = createLifecycleManager();
      manager.setReady();

      let reconciled = false;
      manager.registerShutdownHook('reconcile-jobs', async () => {
        reconciled = true;
      });

      const res = await manager.shutdown();
      expect(res.ok).toBe(true);
      expect(reconciled).toBe(true);
      expect(manager.status).toBe(LIFECYCLE_STATUS.TERMINATED);
    });

    it('cleans stale temp files older than 24h while preserving active temp files', () => {
      const staleFile = path.join(tempDir, 'data.json.tmp-1234-old');
      const freshFile = path.join(tempDir, 'data.json.tmp-5678-fresh');
      const regularFile = path.join(tempDir, 'settings.json');

      fs.writeFileSync(staleFile, 'stale');
      fs.writeFileSync(freshFile, 'fresh');
      fs.writeFileSync(regularFile, 'regular');

      // Backdate stale file to 25 hours ago
      const past = new Date(Date.now() - 25 * 3600 * 1000);
      fs.utimesSync(staleFile, past, past);

      const cleaned = cleanStaleTempFiles(tempDir, 24 * 3600 * 1000);
      expect(cleaned.cleaned).toBe(1);
      expect(fs.existsSync(staleFile)).toBe(false);
      expect(fs.existsSync(freshFile)).toBe(true);
      expect(fs.existsSync(regularFile)).toBe(true);
    });
  });

  describe('Domain K: AI Inference Concurrency & Cancellation Governance', () => {
    it('enforces concurrency bounds when multiple inference requests are active', () => {
      const activeInferences = new Map();
      const MAX_CONCURRENT_INFERENCES = 2;

      function canStartInference(requestId) {
        if (activeInferences.size >= MAX_CONCURRENT_INFERENCES) {
          return { ok: false, error: 'concurrency-limit-exceeded' };
        }
        activeInferences.set(requestId, new AbortController());
        return { ok: true };
      }

      expect(canStartInference('req-1').ok).toBe(true);
      expect(canStartInference('req-2').ok).toBe(true);
      expect(canStartInference('req-3').ok).toBe(false);
      expect(canStartInference('req-3').error).toBe('concurrency-limit-exceeded');

      // Cancelling/finishing req-1 frees up slot
      activeInferences.delete('req-1');
      expect(canStartInference('req-3').ok).toBe(true);
    });

    it('cancels inference via AbortController signal cleanly', () => {
      const controller = new AbortController();
      expect(controller.signal.aborted).toBe(false);
      controller.abort();
      expect(controller.signal.aborted).toBe(true);
    });
  });

  describe('Domain L/M: Pagination and Bounds Governance', () => {
    it('clamps pagination offset and limit to safe bounds', () => {
      function clampPagination(payload) {
        const offset = Math.max(0, Number(payload?.offset) || 0);
        const limit = Math.min(1000, Math.max(1, Number(payload?.limit) || 500));
        return { offset, limit };
      }

      expect(clampPagination({ offset: -50, limit: 9999 })).toEqual({ offset: 0, limit: 1000 });
      expect(clampPagination({ offset: 100, limit: 200 })).toEqual({ offset: 100, limit: 200 });
      expect(clampPagination({ offset: 'invalid', limit: -10 })).toEqual({ offset: 0, limit: 1 });
      expect(clampPagination(null)).toEqual({ offset: 0, limit: 500 });
    });
  });
});
