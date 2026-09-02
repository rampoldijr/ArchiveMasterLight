// MB48 — persisted JOB STATE store (main process). Persists job METADATA ONLY
// (id/type/status/phase/counters/error/meta/resultAvailable) so the application
// job registry can be reconstructed across an application restart. Results and
// underlying data (scanDatabases, duplicate groups, thumbnails) are NEVER
// serialized here — they remain in-memory, so a reconstructed terminal job has
// `resultAvailable:false` (honest "Result unavailable"). A job that was running
// when the app closed is reconstructed as `interrupted` — never falsely completed
// and never auto-resumed.
//
// Same philosophy as scanHistory.cjs: versioned data, corruption awareness
// (preserve-corrupt-aside, start clean), atomic tmp+rename writes, bounded store.

const fs = require('fs');
const path = require('path');

const SCHEMA_VERSION = 1;
const DEFAULT_LIMIT = 60; // bounded: active + most-recent metadata records

const VALID_STATUS = new Set(['running', 'cancelling', 'completed', 'failed', 'cancelled', 'interrupted']);

function isValidEntry(e) {
  return !!e
    && typeof e === 'object'
    && typeof e.id === 'string' && e.id.length > 0
    && typeof e.type === 'string'
    && VALID_STATUS.has(e.status)
    && typeof e.createdAt === 'number';
}

function createJobState(options) {
  const configuredPath = options && typeof options.filePath === 'string' ? options.filePath : null;
  const limit = options && typeof options.limit === 'number' && options.limit > 0 ? options.limit : DEFAULT_LIMIT;

  function storagePath() {
    if (configuredPath) return configuredPath;
    const override = process.env.ARCHIVEMASTER_JOB_STATE_PATH;
    if (override && override.length > 0) return override;
    throw new Error('Job state storage path is not configured.');
  }

  function readStore() {
    try {
      const text = fs.readFileSync(storagePath(), 'utf8');
      const parsed = JSON.parse(text);
      const entries = Array.isArray(parsed && parsed.entries) ? parsed.entries.filter(isValidEntry) : [];
      return { entries };
    } catch (err) {
      if (err && err.code === 'ENOENT') return { entries: [] };
      // Corrupt / partially-written file: preserve it aside, start clean. One bad
      // record must never crash the application.
      try { fs.renameSync(storagePath(), `${storagePath()}.corrupt-${Date.now()}`); } catch { /* ignore */ }
      return { entries: [] };
    }
  }

  function writeStore(entries) {
    const target = storagePath();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ schemaVersion: SCHEMA_VERSION, entries }, null, 2), 'utf8');
    fs.renameSync(tmp, target);
  }

  function save(entries) {
    const valid = Array.isArray(entries)
      ? entries.filter(isValidEntry).slice(0, limit)
      : [];
    writeStore(valid);
    return { ok: true, count: valid.length };
  }

  function load() {
    return readStore().entries;
  }

  function clear() {
    writeStore([]);
    return { ok: true };
  }

  return { save, load, clear, storagePath };
}

module.exports = { createJobState };