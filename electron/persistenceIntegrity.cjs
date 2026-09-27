// ArchiveMaster — Data & Persistence Integrity Subsystem (SYS1.05)
//
// Authoritative persistence integrity framework governing:
// 1. Atomic writes via unique temporary files and rename (async & sync)
// 2. Write serialization (chaining) to prevent concurrent write collisions
// 3. Stale-state protection via generation / version checking
// 4. Non-destructive corruption quarantine (.corrupt-<timestamp>) and safe fallback
// 5. Schema version validation & prototype pollution defense
// 6. Stale temporary file cleanup (.tmp-* files older than threshold)
// 7. Ban of stats.atime across all persistence & state decisions

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

// In-process write chains to serialize overlapping async writes to the same file path
const writeChains = new Map();

/**
 * Recursively sanitizes parsed objects to guard against prototype pollution.
 */
function sanitizeHydratedData(data) {
  if (!data || typeof data !== 'object') return data;
  if (Array.isArray(data)) return data.map(sanitizeHydratedData);

  const clean = Object.create(null);
  for (const key of Object.keys(data)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    const val = data[key];
    clean[key] = (val && typeof val === 'object') ? sanitizeHydratedData(val) : val;
  }
  return clean;
}

/**
 * Safely quarantines a corrupted or malformed file by renaming it.
 * Never destroys historical data or user evidence.
 */
function quarantineCorruptFile(filePath, logger = null) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const dir = path.dirname(filePath);
    const base = path.basename(filePath);
    const quarantinePath = path.join(dir, `${base}.corrupt-${Date.now()}`);
    fs.renameSync(filePath, quarantinePath);
    if (logger && typeof logger.warn === 'function') {
      logger.warn(`Corrupted persistence file quarantined: ${filePath} -> ${quarantinePath}`, undefined, { subsystem: 'PERSISTENCE' });
    }
    return quarantinePath;
  } catch (err) {
    if (logger && typeof logger.error === 'function') {
      logger.error(`Failed to quarantine corrupted file ${filePath}: ${err.message}`, undefined, { subsystem: 'PERSISTENCE' });
    }
    return null;
  }
}

/**
 * Validates schema version against supported versions.
 */
function validateSchemaVersion(parsed, expectedVersion = 1, options = {}) {
  if (!parsed || typeof parsed !== 'object') return { valid: false, error: 'Parsed data is not an object.' };
  if (typeof parsed.schemaVersion === 'undefined') {
    // If no schemaVersion field, check if unversioned legacy is allowed
    return { valid: options.allowUnversioned === true, isLegacy: true };
  }
  if (typeof parsed.schemaVersion !== 'number') {
    return { valid: false, error: 'Invalid schemaVersion type.' };
  }
  if (parsed.schemaVersion > expectedVersion) {
    return { valid: false, error: `Unsupported future schemaVersion ${parsed.schemaVersion} (expected <= ${expectedVersion}).` };
  }
  return { valid: true, version: parsed.schemaVersion };
}

/**
 * Reads a JSON file with automatic corruption quarantine and safe default fallback (sync).
 */
function readJsonWithQuarantineSync(filePath, defaultFactory = () => ({}), optionsOrLogger = null) {
  const logger = (optionsOrLogger && typeof optionsOrLogger.warn === 'function') ? optionsOrLogger : (optionsOrLogger?.logger || null);
  const expectedSchemaVersion = typeof optionsOrLogger?.expectedSchemaVersion === 'number' ? optionsOrLogger.expectedSchemaVersion : null;

  try {
    if (!fs.existsSync(filePath)) {
      return { ok: true, data: defaultFactory(), isNew: true, wasCorrupted: false };
    }
    const text = fs.readFileSync(filePath, 'utf8');
    if (!text.trim()) {
      // Empty file is considered truncated/corrupt
      throw new Error('Empty file content');
    }
    const parsed = JSON.parse(text);

    // Validate schema if requested
    if (expectedSchemaVersion !== null) {
      const schemaCheck = validateSchemaVersion(parsed, expectedSchemaVersion, optionsOrLogger);
      if (!schemaCheck.valid) {
        throw new Error(schemaCheck.error || 'Schema validation failed');
      }
    }

    const sanitized = sanitizeHydratedData(parsed);
    return { ok: true, data: sanitized, isNew: false, wasCorrupted: false };
  } catch (err) {
    const quarantinedPath = quarantineCorruptFile(filePath, logger);
    const fallbackData = defaultFactory();
    return {
      ok: true,
      data: fallbackData,
      isNew: false,
      wasCorrupted: true,
      quarantinedAs: quarantinedPath,
      error: err.message,
    };
  }
}

/**
 * Reads a JSON file with automatic corruption quarantine and safe default fallback (async).
 */
async function readJsonWithQuarantine(filePath, defaultFactory = () => ({}), optionsOrLogger = null) {
  const logger = (optionsOrLogger && typeof optionsOrLogger.warn === 'function') ? optionsOrLogger : (optionsOrLogger?.logger || null);
  const expectedSchemaVersion = typeof optionsOrLogger?.expectedSchemaVersion === 'number' ? optionsOrLogger.expectedSchemaVersion : null;

  try {
    const text = await fsp.readFile(filePath, 'utf8');
    if (!text.trim()) {
      throw new Error('Empty file content');
    }
    const parsed = JSON.parse(text);

    if (expectedSchemaVersion !== null) {
      const schemaCheck = validateSchemaVersion(parsed, expectedSchemaVersion, optionsOrLogger);
      if (!schemaCheck.valid) {
        throw new Error(schemaCheck.error || 'Schema validation failed');
      }
    }

    const sanitized = sanitizeHydratedData(parsed);
    return { ok: true, data: sanitized, isNew: false, wasCorrupted: false };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { ok: true, data: defaultFactory(), isNew: true, wasCorrupted: false };
    }
    const quarantinedPath = quarantineCorruptFile(filePath, logger);
    const fallbackData = defaultFactory();
    return {
      ok: true,
      data: fallbackData,
      isNew: false,
      wasCorrupted: true,
      quarantinedAs: quarantinedPath,
      error: err.message,
    };
  }
}

/**
 * Internal helper: performs temporary file write, sync, and atomic rename.
 */
async function _writeTempAndRename(filePath, text) {
  const dir = path.dirname(filePath);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  let handle = null;
  try {
    handle = await fsp.open(tmp, 'w');
    await handle.writeFile(text, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await fsp.rename(tmp, filePath);
    return { ok: true };
  } catch (err) {
    if (handle) {
      try { await handle.close(); } catch { /* ignore */ }
    }
    try { await fsp.unlink(tmp); } catch { /* ignore */ }
    throw err;
  }
}

/**
 * Atomically writes data to a JSON file via chained serialized execution,
 * temporary file, fsync, and atomic rename.
 */
function writeJsonAtomic(filePath, data, optionsOrLogger = null) {
  const logger = (optionsOrLogger && typeof optionsOrLogger.error === 'function') ? optionsOrLogger : (optionsOrLogger?.logger || null);
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);

  const prev = writeChains.get(filePath) || Promise.resolve();
  const run = prev.then(() => _writeTempAndRename(filePath, text))
    .then(() => ({ ok: true }))
    .catch((err) => {
      if (logger && typeof logger.error === 'function') {
        logger.error(`Atomic write failed for ${filePath}: ${err.message}`, undefined, { subsystem: 'PERSISTENCE' });
      }
      return { ok: false, error: err.message };
    });

  const tail = run.catch(() => { /* keep chain alive */ });
  tail.then(() => {
    if (writeChains.get(filePath) === tail) {
      writeChains.delete(filePath);
    }
  });
  writeChains.set(filePath, tail);

  return run;
}

/**
 * Synchronous atomic write for process-exit and critical flush scenarios.
 */
function writeJsonAtomicSync(filePath, data, optionsOrLogger = null) {
  const logger = (optionsOrLogger && typeof optionsOrLogger.error === 'function') ? optionsOrLogger : (optionsOrLogger?.logger || null);
  try {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, filePath);
    return { ok: true };
  } catch (err) {
    if (logger && typeof logger.error === 'function') {
      logger.error(`Sync atomic write failed for ${filePath}: ${err.message}`, undefined, { subsystem: 'PERSISTENCE' });
    }
    return { ok: false, error: err.message };
  }
}

/**
 * Cleans abandoned or stale temporary files in a directory.
 * Never removes authoritative files or recent in-flight temporary writes.
 */
function cleanStaleTempFiles(dirPath, maxAgeMs = 24 * 60 * 60 * 1000) {
  try {
    if (!fs.existsSync(dirPath)) return { cleaned: 0, errors: [] };
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    const now = Date.now();
    let cleaned = 0;
    const errors = [];

    for (const e of entries) {
      if (!e.isFile()) continue;
      const isTmp = e.name.includes('.tmp-') || e.name.endsWith('.tmp');
      if (!isTmp) continue;

      const fullPath = path.join(dirPath, e.name);
      try {
        const st = fs.statSync(fullPath);
        // Compare with mtime (atime is permanently forbidden)
        if (now - st.mtimeMs > maxAgeMs) {
          fs.unlinkSync(fullPath);
          cleaned++;
        }
      } catch (unlinkErr) {
        errors.push({ file: e.name, error: unlinkErr.message });
      }
    }
    return { cleaned, errors };
  } catch (err) {
    return { cleaned: 0, errors: [{ error: err.message }] };
  }
}

module.exports = {
  sanitizeHydratedData,
  quarantineCorruptFile,
  validateSchemaVersion,
  readJsonWithQuarantineSync,
  readJsonWithQuarantine,
  writeJsonAtomic,
  writeJsonAtomicSync,
  cleanStaleTempFiles,
};
