// SYS1.03 — Diagnostics, Observability & Error History Subsystem
//
// Persistent, bounded, queryable store for historical error & warning records.
// Implements:
//   - Atomic tmp+rename writes and automatic corrupted JSON quarantine.
//   - Subsystem tagging (LIFECYCLE, OPERATION, PERSISTENCE, FILESYSTEM, IPC, SECURITY, APPLICATION, RENDERER).
//   - Deduplication / occurrence count for high-frequency repeated errors.
//   - Redacted payloads protecting sensitive credentials and home directories.
//   - Bounded retention (default 100 entries).

const fs = require("fs");
const path = require("path");
const { sanitizeMessage } = require("./loggingService.cjs");
const { readJsonWithQuarantineSync, writeJsonAtomicSync } = require("./appLifecycle.cjs");

const SCHEMA_VERSION = 1;
const DEFAULT_LIMIT = 100;
const DEDUPLICATION_WINDOW_MS = 60 * 1000; // 1 minute

const SUBSYSTEMS = {
  CORE: "CORE",
  SCAN: "SCAN",
  BUILD: "BUILD",
  VERIFY: "VERIFY",
  LIFECYCLE: "LIFECYCLE",
  OPERATION: "OPERATION",
  FILESYSTEM: "FILESYSTEM",
  PERSISTENCE: "PERSISTENCE",
  SERVER: "SERVER",
  IPC: "IPC",
  SECURITY: "SECURITY",
  DUPLICATE_FINDER: "DUPLICATE_FINDER",
  UI: "UI",
  RENDERER: "RENDERER",
  RECOVERY: "RECOVERY",
  APPLICATION: "APPLICATION",
  GENERAL: "GENERAL",
};

const SEVERITY = {
  WARN: "WARN",
  ERROR: "ERROR",
  CRITICAL: "CRITICAL",
};

function sanitizeObject(obj) {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeObject);
  const result = {};
  for (const [key, val] of Object.entries(obj)) {
    if (/bearer|token|apiKey|api_key|password|secret/i.test(key)) {
      result[key] = "[REDACTED]";
    } else if (typeof val === "string") {
      result[key] = sanitizeMessage(val);
    } else if (typeof val === "object" && val !== null) {
      result[key] = sanitizeObject(val);
    } else {
      result[key] = val;
    }
  }
  return result;
}

function normalizeSubsystem(sub) {
  if (!sub || typeof sub !== "string") return SUBSYSTEMS.APPLICATION;
  const upper = sub.toUpperCase().trim();
  if (SUBSYSTEMS[upper]) return SUBSYSTEMS[upper];
  if (/^[A-Z0-9_-]+$/.test(upper)) return upper;
  return SUBSYSTEMS.APPLICATION;
}

function normalizeSeverity(sev) {
  if (!sev || typeof sev !== "string") return "error";
  const upper = sev.toUpperCase().trim();
  if (upper === "CRITICAL") return "critical";
  if (upper === "WARN" || upper === "WARNING") return "warn";
  if (upper === "INFO") return "info";
  return "error";
}

class ErrorHistoryStore {
  constructor(filePathOrOptions = {}, options = {}) {
    if (typeof filePathOrOptions === "string") {
      this.filePath = filePathOrOptions;
      this.limit = typeof options.limit === "number" && options.limit > 0 ? options.limit : (typeof options.maxEntries === "number" && options.maxEntries > 0 ? options.maxEntries : DEFAULT_LIMIT);
      this.logger = options.logger || null;
      this.deduplicationWindowMs = typeof options.deduplicationWindowMs === "number" ? options.deduplicationWindowMs : DEDUPLICATION_WINDOW_MS;
    } else {
      const opts = filePathOrOptions || {};
      this.filePath = opts.filePath || null;
      this.limit = typeof opts.limit === "number" && opts.limit > 0 ? opts.limit : (typeof opts.maxEntries === "number" && opts.maxEntries > 0 ? opts.maxEntries : DEFAULT_LIMIT);
      this.logger = opts.logger || null;
      this.deduplicationWindowMs = typeof opts.deduplicationWindowMs === "number" ? opts.deduplicationWindowMs : DEDUPLICATION_WINDOW_MS;
    }
    this.entries = [];
    this.isLoaded = false;
    if (this.filePath) {
      this.load();
    }
  }

  init(filePath) {
    if (filePath) this.filePath = filePath;
    this.load();
  }

  load() {
    if (!this.filePath) return [];
    try {
      const isNew = !fs.existsSync(this.filePath);
      const res = readJsonWithQuarantineSync(
        this.filePath,
        () => ({ schemaVersion: SCHEMA_VERSION, entries: [] }),
        this.logger
      );
      const parsed = res.data;
      if (parsed && Array.isArray(parsed.entries)) {
        this.entries = parsed.entries.filter(e => e && typeof (e.errorId || e.id) === "string");
      } else {
        this.entries = [];
      }
      this.isLoaded = true;
      if (isNew) {
        this.save();
      }
      return this.entries;
    } catch (err) {
      if (this.logger && typeof this.logger.warn === "function") {
        this.logger.warn("ErrorHistoryStore failed to load records:", err.message);
      }
      this.entries = [];
      return [];
    }
  }

  save() {
    if (!this.filePath) return { ok: false, error: "Storage path not configured" };
    try {
      const payload = {
        schemaVersion: SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        entries: this.entries.slice(0, this.limit),
      };
      return writeJsonAtomicSync(this.filePath, payload, this.logger);
    } catch (err) {
      if (this.logger && typeof this.logger.error === "function") {
        this.logger.error("ErrorHistoryStore atomic save failed:", err.message);
      }
      return { ok: false, error: err.message };
    }
  }

  record(errorRecord = {}) {
    if (!this.isLoaded && this.filePath) {
      this.load();
    }

    const now = Date.now();
    const timestamp = new Date(now).toISOString();
    const message = sanitizeMessage(String(errorRecord.message || "Unknown error occurred"));
    const subsystem = normalizeSubsystem(errorRecord.subsystem);
    const severity = normalizeSeverity(errorRecord.severity);
    const errorCode = errorRecord.errorCode ? sanitizeMessage(String(errorRecord.errorCode)) : null;
    const operationId = errorRecord.operationId ? sanitizeMessage(String(errorRecord.operationId)) : null;

    let details = undefined;
    if (errorRecord.details !== undefined && errorRecord.details !== null) {
      if (errorRecord.details instanceof Error) {
        details = sanitizeMessage(errorRecord.details.stack || errorRecord.details.message);
      } else if (typeof errorRecord.details === "object") {
        details = sanitizeObject(errorRecord.details);
      } else {
        details = sanitizeMessage(String(errorRecord.details));
      }
    }

    const dedupWindow = typeof this.deduplicationWindowMs === "number" ? this.deduplicationWindowMs : DEDUPLICATION_WINDOW_MS;
    // Deduplication check within the deduplication window
    const recentDuplicate = this.entries[0];
    if (
      dedupWindow > 0 &&
      recentDuplicate &&
      recentDuplicate.message === message &&
      recentDuplicate.subsystem === subsystem &&
      recentDuplicate.errorCode === errorCode &&
      now - new Date(recentDuplicate.timestamp).getTime() < dedupWindow
    ) {
      recentDuplicate.occurrences = (recentDuplicate.occurrences || 1) + 1;
      recentDuplicate.lastSeen = timestamp;
      this.save();
      return recentDuplicate;
    }

    const errId = `err_${now}_${Math.random().toString(36).slice(2, 8)}`;
    const entry = {
      id: errId,
      errorId: errId,
      timestamp,
      lastSeen: timestamp,
      severity,
      subsystem,
      message,
      errorCode,
      operationId,
      details,
      stack: errorRecord.stack ? sanitizeMessage(String(errorRecord.stack)) : undefined,
      occurrences: 1,
    };

    this.entries.unshift(entry);
    if (this.entries.length > this.limit) {
      this.entries = this.entries.slice(0, this.limit);
    }

    this.save();
    return entry;
  }

  recordError(errorRecord = {}) {
    return this.record(errorRecord);
  }

  list(filters = {}) {
    if (!this.isLoaded && this.filePath) {
      this.load();
    }

    let results = [...this.entries];

    if (filters.subsystem && filters.subsystem !== "ALL") {
      const targetSub = normalizeSubsystem(filters.subsystem);
      results = results.filter(e => e.subsystem === targetSub);
    }

    if (filters.severity && filters.severity !== "ALL") {
      const targetSev = normalizeSeverity(filters.severity);
      results = results.filter(e => e.severity === targetSev);
    }

    if (filters.search && typeof filters.search === "string" && filters.search.trim()) {
      const q = filters.search.toLowerCase().trim();
      results = results.filter(e =>
        (e.message && e.message.toLowerCase().includes(q)) ||
        (e.subsystem && e.subsystem.toLowerCase().includes(q)) ||
        (e.errorCode && e.errorCode.toLowerCase().includes(q)) ||
        (e.operationId && e.operationId.toLowerCase().includes(q)) ||
        (e.details && e.details.toLowerCase().includes(q))
      );
    }

    if (typeof filters.limit === "number" && filters.limit > 0) {
      results = results.slice(0, filters.limit);
    }

    return results;
  }

  getEntries(filters = {}) {
    return this.list(filters);
  }

  clear() {
    this.entries = [];
    return this.save();
  }
}

function createErrorHistoryStore(options) {
  return new ErrorHistoryStore(options);
}

module.exports = {
  SUBSYSTEMS,
  SEVERITY,
  ErrorHistoryStore,
  createErrorHistoryStore,
};
