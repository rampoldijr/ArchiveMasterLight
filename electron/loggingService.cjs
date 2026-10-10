'use strict';

const fs = require("fs");
const path = require("path");
const { formatLocalIsoTimestamp } = require("./timestamp.cjs");

/**
 * Log levels enum with numeric priority.
 */
const LogLevel = {
  DEBUG: 10,
  INFO: 20,
  WARN: 30,
  ERROR: 40,
};

const LEVEL_NAMES = {
  10: "DEBUG",
  20: "INFO",
  30: "WARN",
  40: "ERROR",
};

const DEFAULT_MAX_FILE_SIZE = 2 * 1024 * 1024; // 2 MB
const DEFAULT_MAX_BACKUPS = 5;

/**
 * Redacts sensitive tokens, API keys, passwords, and user-identifying home directory substrings.
 * @param {string} text 
 * @returns {string}
 */
function sanitizeMessage(text) {
  if (typeof text !== "string") return text;
  return text
    .replace(/(bearer\s+)([A-Za-z0-9_\-\.]{8,})/gi, "$1[REDACTED]")
    .replace(/(["']?(?:bearer|token|apiKey|api_key|password|secret)["']?\s*[:=]\s*["']?)([^"',\s}]+)(["']?)/gi, "$1[REDACTED]$3")
    .replace(/([a-zA-Z]:\\Users\\[^\\]+)/gi, "<USER_HOME>")
    .replace(/(\/home\/[^\/]+|\/Users\/[^\/]+)/gi, "<USER_HOME>");
}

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

/**
 * Formats error objects or objects into serialized strings.
 */
function formatPayload(payload) {
  if (payload === undefined || payload === null) return "";
  if (payload instanceof Error) {
    return `\nStack: ${payload.stack || payload.message}`;
  }
  if (typeof payload === "object") {
    try {
      return ` ${JSON.stringify(payload)}`;
    } catch {
      return ` [Unserializable Object]`;
    }
  }
  return ` ${payload}`;
}

class LoggingService {
  constructor(options = {}) {
    if (options.logFilePath) {
      this.logsDir = path.dirname(options.logFilePath);
      this.logFileName = path.basename(options.logFilePath);
    } else {
      this.logsDir = options.logsDir || null;
      this.logFileName = "application.log";
    }
    this.maxFileSize = options.maxFileSize || DEFAULT_MAX_FILE_SIZE;
    this.maxBackups = options.maxBackups || DEFAULT_MAX_BACKUPS;
    this.currentLevel = LogLevel.INFO;
    this.isInitialized = Boolean(this.logsDir);
    this.errorHistoryStore = options.errorHistoryStore || null;

    // In-memory ring buffer for fast diagnostics readout in UI
    this.recentLogs = [];
    this.maxRecentLogs = 200;

    // Error count tracking for health diagnostics
    this.stats = {
      debugCount: 0,
      infoCount: 0,
      warnCount: 0,
      errorCount: 0,
      startTime: new Date().toISOString(),
    };
  }

  /**
   * Initializes log directories, sets active log level, and binds error history store.
   * @param {string} userDataPath 
   * @param {string} [initialLevel="INFO"]
   */
  init(userDataPath, initialLevel = "INFO") {
    try {
      this.logsDir = path.join(userDataPath, "logs");
      if (!fs.existsSync(this.logsDir)) {
        fs.mkdirSync(this.logsDir, { recursive: true });
      }

      // Initialize persistent error history store if not already provided
      if (!this.errorHistoryStore) {
        try {
          const { createErrorHistoryStore } = require("./errorHistory.cjs");
          const errorHistoryPath = path.join(userDataPath, "error-history.json");
          this.errorHistoryStore = createErrorHistoryStore({
            filePath: errorHistoryPath,
            logger: this,
          });
          this.errorHistoryStore.load();
        } catch (err) {
          // Non-blocking fallback
        }
      }

      this.setLevel(initialLevel);
      this.isInitialized = true;
      this.info("LoggingService initialized successfully", { logsDir: this.logsDir, level: initialLevel }, { subsystem: "LIFECYCLE" });
    } catch (err) {
      // Non-blocking: fallback to console if disk write is impossible
      console.error("[LoggingService] Failed to initialize logs directory:", err);
    }
  }

  setErrorHistoryStore(store) {
    this.errorHistoryStore = store;
  }

  setLevel(levelName) {
    if (typeof levelName === "string") {
      const upper = levelName.toUpperCase();
      if (LogLevel[upper] !== undefined) {
        this.currentLevel = LogLevel[upper];
      }
    }
  }

  getLevelName() {
    return LEVEL_NAMES[this.currentLevel] || "INFO";
  }

  getLogsDirectory() {
    return this.logsDir;
  }

  /**
   * Internal rotating file append.
   */
  _appendToFile(fileName, formattedLine) {
    if (!this.logsDir || !this.isInitialized) return;
    try {
      const filePath = path.join(this.logsDir, fileName);

      // Check for rotation if file exists and exceeds max size
      if (fs.existsSync(filePath)) {
        const stats = fs.statSync(filePath);
        if (stats.size >= this.maxFileSize) {
          this._rotateFiles(fileName);
        }
      }

      fs.appendFileSync(filePath, formattedLine + "\n", "utf8");
    } catch (err) {
      // Non-blocking resilience: logging failures never crash the app
      console.error("[LoggingService] File append error:", err.message);
    }
  }

  /**
   * Rotates application.log -> application.1.log -> ... -> application.N.log
   */
  _rotateFiles(baseFileName) {
    try {
      const ext = path.extname(baseFileName);
      const name = path.basename(baseFileName, ext);

      // Remove oldest backup if it exists
      const oldestBackup = path.join(this.logsDir, `${name}.${this.maxBackups}${ext}`);
      if (fs.existsSync(oldestBackup)) {
        fs.unlinkSync(oldestBackup);
      }

      // Shift existing backups down (N-1 -> N)
      for (let i = this.maxBackups - 1; i >= 1; i--) {
        const src = path.join(this.logsDir, `${name}.${i}${ext}`);
        const dst = path.join(this.logsDir, `${name}.${i + 1}${ext}`);
        if (fs.existsSync(src)) {
          fs.renameSync(src, dst);
        }
      }

      // Rename base file to .1
      const baseFile = path.join(this.logsDir, baseFileName);
      const firstBackup = path.join(this.logsDir, `${name}.1${ext}`);
      if (fs.existsSync(baseFile)) {
        fs.renameSync(baseFile, firstBackup);
      }
    } catch (err) {
      console.error("[LoggingService] File rotation error:", err.message);
    }
  }

  /**
   * Core logging method with structured metadata and error history capture.
   * @param {number|string} level 
   * @param {string} message 
   * @param {*} [payload] 
   * @param {object} [meta] - { subsystem, operationId, errorCode, durationMs, category }
   */
  log(level, message, payload, meta = {}) {
    const numericLevel = typeof level === "number" ? level : (LogLevel[level.toUpperCase()] || LogLevel.INFO);
    const levelName = LEVEL_NAMES[numericLevel] || "INFO";

    // Update stats regardless of filter
    if (numericLevel === LogLevel.DEBUG) this.stats.debugCount++;
    else if (numericLevel === LogLevel.INFO) this.stats.infoCount++;
    else if (numericLevel === LogLevel.WARN) this.stats.warnCount++;
    else if (numericLevel === LogLevel.ERROR) this.stats.errorCount++;

    if (numericLevel < this.currentLevel) return;

    let actualPayload = payload;
    let actualMeta = meta && typeof meta === "object" ? { ...meta } : {};

    // If payload is provided as metadata options object (e.g. logger.info("msg", { subsystem: "SCAN", details: {...} }))
    if (payload && typeof payload === "object" && !(payload instanceof Error) && (payload.subsystem !== undefined || payload.operationId !== undefined || payload.errorCode !== undefined || payload.durationMs !== undefined || payload.details !== undefined)) {
      actualMeta = { ...payload, ...actualMeta };
      actualPayload = payload.details !== undefined ? payload.details : undefined;
    }

    // Canonical UTC instant for machine-level sorting/diagnostics.
    const canonicalTimestamp = new Date().toISOString();
    // Human-readable local rendering with explicit UTC offset (never a fixed +1h).
    const displayedTimestamp = formatLocalIsoTimestamp(new Date());
    const cleanMsg = sanitizeMessage(String(message));
    const extra = actualPayload !== undefined ? sanitizeMessage(formatPayload(actualPayload)) : "";

    const rawSubsystem = actualMeta && typeof actualMeta.subsystem === "string" ? actualMeta.subsystem : "APPLICATION";
    const subsystem = rawSubsystem.toUpperCase().trim();
    const operationId = actualMeta && actualMeta.operationId ? sanitizeMessage(String(actualMeta.operationId)) : null;
    const errorCode = actualMeta && actualMeta.errorCode ? sanitizeMessage(String(actualMeta.errorCode)) : null;
    const durationMs = actualMeta && typeof actualMeta.durationMs === "number" ? actualMeta.durationMs : null;
    const rawDetails = actualPayload !== undefined ? actualPayload : (actualMeta.details !== undefined ? actualMeta.details : undefined);
    const details = rawDetails !== undefined ? (typeof rawDetails === "object" ? sanitizeObject(rawDetails) : sanitizeMessage(String(rawDetails))) : undefined;

    const subTag = subsystem !== "APPLICATION" ? ` [${subsystem}]` : "";
    const opTag = operationId ? ` (op:${operationId})` : "";
    const formattedLine = `[${displayedTimestamp}] [${levelName}]${subTag}${opTag} ${cleanMsg}${extra}`;

    // In-memory buffer for UI diagnostics readout (canonical UTC, not local display)
    const entry = {
      timestamp: canonicalTimestamp,
      level: levelName,
      subsystem,
      operationId,
      errorCode,
      durationMs,
      details,
      message: cleanMsg,
    };

    this.recentLogs.push(entry);
    if (this.recentLogs.length > this.maxRecentLogs) {
      this.recentLogs.shift();
    }

    // Automatically record persistent Error History for WARN and ERROR
    if ((numericLevel === LogLevel.ERROR || numericLevel === LogLevel.WARN) && this.errorHistoryStore) {
      try {
        this.errorHistoryStore.record({
          message: cleanMsg,
          severity: levelName,
          subsystem,
          errorCode,
          operationId,
          details,
        });
      } catch (err) {
        // Non-blocking resilience
      }
    }

    if (numericLevel < this.currentLevel) return;

    // Standard console output
    if (numericLevel === LogLevel.ERROR) {
      console.error(formattedLine);
    } else if (numericLevel === LogLevel.WARN) {
      console.warn(formattedLine);
    } else if (numericLevel === LogLevel.DEBUG) {
      console.debug(formattedLine);
    } else {
      console.log(formattedLine);
    }

    // Persistent file write
    this._appendToFile(this.logFileName || "application.log", formattedLine);

    // Errors are also mirrored to dedicated error.log
    if (numericLevel === LogLevel.ERROR && this.logFileName !== "error.log") {
      this._appendToFile("error.log", formattedLine);
    }
  }

  debug(message, payload, meta) { this.log(LogLevel.DEBUG, message, payload, meta); }
  info(message, payload, meta) { this.log(LogLevel.INFO, message, payload, meta); }
  warn(message, payload, meta) { this.log(LogLevel.WARN, message, payload, meta); }
  error(message, payload, meta) { this.log(LogLevel.ERROR, message, payload, meta); }

  getSummary() {
    return this.getDiagnosticsSummary();
  }

  /**
   * Diagnostic summary payload for UI.
   */
  getDiagnosticsSummary() {
    let logFiles = [];
    if (this.logsDir && fs.existsSync(this.logsDir)) {
      try {
        logFiles = fs.readdirSync(this.logsDir).map(file => {
          const filePath = path.join(this.logsDir, file);
          const stat = fs.statSync(filePath);
          return {
            name: file,
            sizeBytes: stat.size,
            updatedAt: stat.mtime.toISOString(),
          };
        });
      } catch (err) {
        // Safe fallback
      }
    }

    const errorHistoryEntries = this.errorHistoryStore ? this.errorHistoryStore.list({ limit: 50 }) : [];

    return {
      initialized: this.isInitialized,
      logsDirectory: this.logsDir,
      currentLevel: this.getLevelName(),
      stats: { ...this.stats },
      logFiles,
      recentEntries: [...this.recentLogs],
      recentLogs: [...this.recentLogs],
      totalLogs: this.recentLogs.length,
      errorHistory: errorHistoryEntries,
    };
  }

  /**
   * Clears in-memory buffer and rotates/clears on-disk logs.
   */
  clearLogs(clearErrorHistory = false) {
    this.recentLogs = [];
    if (clearErrorHistory && this.errorHistoryStore) {
      try { this.errorHistoryStore.clear(); } catch {}
    }
    if (!this.logsDir || !fs.existsSync(this.logsDir)) return { success: true, count: 0 };
    let removedCount = 0;
    try {
      const files = fs.readdirSync(this.logsDir);
      for (const file of files) {
        if (file.endsWith(".log")) {
          fs.unlinkSync(path.join(this.logsDir, file));
          removedCount++;
        }
      }
      return { success: true, count: removedCount };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  /**
   * Exports an aggregated diagnostics JSON report.
   */
  exportDiagnosticsReport(appMetadata = {}) {
    const summary = this.getDiagnosticsSummary();
    const sanitizedMeta = appMetadata && typeof appMetadata === "object" ? sanitizeObject(appMetadata) : {};
    return {
      timestamp: new Date().toISOString(),
      exportTimestamp: new Date().toISOString(),
      system: {
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.version,
      },
      appMetadata: sanitizedMeta,
      logs: summary.recentLogs,
      errorHistory: summary.errorHistory,
      diagnostics: summary,
    };
  }

  exportDiagnostics(appMetadata = {}) {
    return this.exportDiagnosticsReport(appMetadata);
  }
}

const singletonInstance = new LoggingService();

module.exports = {
  LoggingService,
  LogLevel,
  loggingService: singletonInstance,
  sanitizeMessage,
  sanitizeObject,
};
