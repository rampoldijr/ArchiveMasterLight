// SYS1.02 — Application State, Lifecycle & Recovery Subsystem
//
// Core principles:
//   1. Deterministic lifecycle transitions: initializing -> ready -> shutting_down -> terminated.
//   2. Graceful shutdown: abort active operations, mark running jobs as "interrupted",
//      stop background servers, close open handles, flush persistence.
//   3. Non-destructive corruption recovery: quarantine corrupted JSON stores (.corrupt-<timestamp>)
//      and fallback to safe default state without crashing.
//   4. Atomic writes (.tmp -> rename) for all persistence stores.
//   5. Idempotent cancellation: safe to call repeatedly on any operation.
//   6. Authoritative state probe (app:getLifecycleState) for renderer synchronization.

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");

const persistenceIntegrity = require("./persistenceIntegrity.cjs");

const LIFECYCLE_STATUS = {
  INITIALIZING: "initializing",
  READY: "ready",
  SHUTTING_DOWN: "shutting_down",
  TERMINATED: "terminated",
};

/**
 * Safely quarantines a corrupted or malformed file by renaming it.
 * Never deletes or destroys user data.
 */
function quarantineCorruptFile(filePath, logger) {
  return persistenceIntegrity.quarantineCorruptFile(filePath, logger);
}

/**
 * Safely reads a JSON file with automatic corruption quarantine and safe default fallback.
 */
function readJsonWithQuarantineSync(filePath, defaultFactory = () => ({}), logger = null) {
  return persistenceIntegrity.readJsonWithQuarantineSync(filePath, defaultFactory, logger);
}

/**
 * Async version of readJsonWithQuarantine.
 */
async function readJsonWithQuarantine(filePath, defaultFactory = () => ({}), logger = null) {
  return persistenceIntegrity.readJsonWithQuarantine(filePath, defaultFactory, logger);
}

/**
 * Atomically writes data to a JSON file via a temporary file and rename.
 */
async function writeJsonAtomic(filePath, data, logger = null) {
  return persistenceIntegrity.writeJsonAtomic(filePath, data, logger);
}

/**
 * Synchronous atomic write for process-exit and critical flush scenarios.
 */
function writeJsonAtomicSync(filePath, data, logger = null) {
  return persistenceIntegrity.writeJsonAtomicSync(filePath, data, logger);
}

function cleanStaleTempFiles(dirPath, maxAgeMs) {
  return persistenceIntegrity.cleanStaleTempFiles(dirPath, maxAgeMs);
}

/**
 * Lifecycle Manager class
 */
class LifecycleManager {
  constructor(options = {}) {
    this.status = LIFECYCLE_STATUS.INITIALIZING;
    this.startTime = Date.now();
    this.logger = options.logger || null;
    this.shutdownHooks = [];
    this.operationTrackers = [];
    this.jobTracker = null;
    this._isShuttingDown = false;
  }

  setReady() {
    if (this.status === LIFECYCLE_STATUS.INITIALIZING) {
      this.status = LIFECYCLE_STATUS.READY;
      if (this.logger && typeof this.logger.info === "function") {
        this.logger.info("Application lifecycle state set to READY", undefined, { subsystem: "LIFECYCLE" });
      }
    }
  }

  registerShutdownHook(name, hookFn, timeoutMs = 5000) {
    if (typeof hookFn !== "function") {
      throw new Error(`Shutdown hook "${name}" must be a function.`);
    }
    this.shutdownHooks.push({ name: String(name || "unnamed"), fn: hookFn, timeoutMs });
  }

  registerOperationTracker(trackerFn) {
    if (typeof trackerFn === "function") {
      this.operationTrackers.push(trackerFn);
    }
  }

  registerJobTracker(trackerFn) {
    if (typeof trackerFn === "function") {
      this.jobTracker = trackerFn;
    }
  }

  getLifecycleState() {
    const uptimeSec = Math.floor((Date.now() - this.startTime) / 1000);
    
    // Aggregate active operations from all registered trackers
    const activeOps = {
      scansCount: 0,
      buildsCount: 0,
      verificationsCount: 0,
      duplicateAnalysisActive: false,
      inferencesCount: 0,
      catalogServersCount: 0,
    };

    for (const tracker of this.operationTrackers) {
      try {
        const ops = tracker();
        if (ops && typeof ops === "object") {
          if (typeof ops.scansCount === "number") activeOps.scansCount += ops.scansCount;
          if (typeof ops.buildsCount === "number") activeOps.buildsCount += ops.buildsCount;
          if (typeof ops.verificationsCount === "number") activeOps.verificationsCount += ops.verificationsCount;
          if (ops.duplicateAnalysisActive) activeOps.duplicateAnalysisActive = true;
          if (typeof ops.inferencesCount === "number") activeOps.inferencesCount += ops.inferencesCount;
          if (typeof ops.catalogServersCount === "number") activeOps.catalogServersCount += ops.catalogServersCount;
        }
      } catch (err) {
        if (this.logger && typeof this.logger.warn === "function") {
          this.logger.warn(`Operation tracker failed: ${err.message}`);
        }
      }
    }

    // Job counts from job tracker
    let jobCounts = {
      running: 0,
      cancelling: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      interrupted: 0,
      total: 0,
    };

    if (this.jobTracker) {
      try {
        const counts = this.jobTracker();
        if (counts && typeof counts === "object") {
          jobCounts = { ...jobCounts, ...counts };
        }
      } catch (err) {
        if (this.logger && typeof this.logger.warn === "function") {
          this.logger.warn(`Job tracker failed: ${err.message}`);
        }
      }
    }

    const mem = process.memoryUsage ? process.memoryUsage() : { rss: 0, heapTotal: 0, heapUsed: 0, external: 0 };

    return {
      status: this.status,
      uptimeSec,
      pid: process.pid,
      activeOperations: activeOps,
      jobCounts,
      memory: {
        rss: mem.rss || 0,
        heapTotal: mem.heapTotal || 0,
        heapUsed: mem.heapUsed || 0,
        external: mem.external || 0,
      },
      timestamp: new Date().toISOString(),
    };
  }

  async shutdown() {
    if (this._isShuttingDown) {
      return { ok: true, alreadyShuttingDown: true };
    }
    this._isShuttingDown = true;
    this.status = LIFECYCLE_STATUS.SHUTTING_DOWN;

    if (this.logger && typeof this.logger.info === "function") {
      this.logger.info("Initiating graceful shutdown sequence", undefined, { subsystem: "LIFECYCLE" });
    }

    const results = [];

    for (const hook of this.shutdownHooks) {
      try {
        const hookPromise = Promise.resolve(hook.fn());
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Shutdown hook "${hook.name}" timed out after ${hook.timeoutMs}ms`)), hook.timeoutMs)
        );
        await Promise.race([hookPromise, timeoutPromise]);
        results.push({ name: hook.name, ok: true });
      } catch (err) {
        results.push({ name: hook.name, ok: false, error: err.message });
        if (this.logger && typeof this.logger.error === "function") {
          this.logger.error(`Shutdown hook "${hook.name}" failed: ${err.message}`, undefined, { subsystem: "LIFECYCLE", errorCode: "SHUTDOWN_HOOK_FAILED" });
        }
      }
    }

    this.status = LIFECYCLE_STATUS.TERMINATED;

    if (this.logger && typeof this.logger.info === "function") {
      this.logger.info("Graceful shutdown completed", undefined, { subsystem: "LIFECYCLE" });
    }

    return { ok: true, results };
  }
}

/**
 * Creates a singleton or independent lifecycle manager instance.
 */
function createLifecycleManager(options) {
  return new LifecycleManager(options);
}

module.exports = {
  LIFECYCLE_STATUS,
  quarantineCorruptFile,
  readJsonWithQuarantineSync,
  readJsonWithQuarantine,
  writeJsonAtomic,
  writeJsonAtomicSync,
  cleanStaleTempFiles,
  LifecycleManager,
  createLifecycleManager,
};
