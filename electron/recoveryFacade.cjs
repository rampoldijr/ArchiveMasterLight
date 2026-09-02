// Recovery Facade — main-process orchestration between production IPC and the
// validated Recovery Service (MEGA BATCH 36). Pure Node/CommonJS, unit-testable.
//
// Security model (MB36):
//   - The renderer supplies ONLY `{ entryId, candidatePath }` (or candidatePaths).
//   - main resolves the TRUSTED cleanup history entry via the history store and
//     hands it to the Recovery Service; the renderer can never inject SHA-256,
//     originalPath, keeperPath, roots, recycleBin identity, restore destination,
//     or timestamps — those all come from persisted history.
//   - Identity is validated here (entry exists; candidate belongs to the entry).
//   - Everything else (MOVED-only, keeper, roots, source/destination/parent
//     validation, no-overwrite, post-restore SHA-256) is enforced by the
//     Recovery Service.
//   - Every actual recovery attempt is persisted as an APPEND-ONLY recovery
//     event; a persistence failure is surfaced/logged and never turns a
//     successful restore into a failure.
const path = require('path');
const { createRecoveryService } = require('./recoveryService.cjs');

function samePath(a, b) {
  try { return path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase(); } catch { return false; }
}

function createRecoveryFacade(options) {
  const historyStore = options && options.historyStore;
  const service = (options && options.recoveryService) || createRecoveryService(options && options.recoveryIo);

  if (!historyStore || typeof historyStore.get !== 'function') {
    throw new Error('Recovery facade requires a history store with get().');
  }

  function trustedEntry(entryId) {
    if (typeof entryId !== 'string' || entryId.length === 0) throw new Error('Invalid cleanup operation id.');
    const entry = historyStore.get(entryId);
    if (!entry) throw new Error('Unknown cleanup operation.');
    return entry;
  }

  function assertCandidateBelongs(entry, candidatePath) {
    if (typeof candidatePath !== 'string' || candidatePath.length === 0) throw new Error('Invalid candidate path.');
    const ok = (Array.isArray(entry.groups) ? entry.groups : []).some((g) =>
      (Array.isArray(g && g.candidates) ? g.candidates : []).some((c) => samePath(c.path, candidatePath)));
    if (!ok) throw new Error('Candidate does not belong to the cleanup operation.');
  }

  async function status(payload) {
    const { entryId, candidatePath } = payload || {};
    const entry = trustedEntry(entryId);
    assertCandidateBelongs(entry, candidatePath);
    return service.getRecoveryStatus({ entry, candidatePath });
  }

  // Read-only validation (alias of status; never mutates).
  async function validate(payload) {
    return status(payload);
  }

  async function restore(payload) {
    const { entryId, candidatePath } = payload || {};
    const entry = trustedEntry(entryId);
    assertCandidateBelongs(entry, candidatePath);
    const result = await service.restoreItem({ entry, candidatePath });
    persistEvent(entryId, result);
    return result;
  }

  async function restoreMany(payload) {
    const { entryId, candidatePaths } = payload || {};
    const entry = trustedEntry(entryId);
    if (!Array.isArray(candidatePaths) || candidatePaths.length === 0) throw new Error('No candidates provided.');
    // Deterministic selection: preserve order, deduplicate (MB37).
    const unique = [];
    const seen = new Set();
    for (const cp of candidatePaths) {
      if (typeof cp !== 'string' || cp.length === 0) continue;
      const key = path.normalize(cp).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(cp);
    }
    if (unique.length === 0) throw new Error('No candidates provided.');
    for (const cp of unique) assertCandidateBelongs(entry, cp);
    const result = await service.restoreItems({ entry, candidatePaths: unique });
    if (result && Array.isArray(result.results)) {
      for (const ev of result.results) persistEvent(entryId, ev);
    }
    return result;
  }

  function persistEvent(entryId, event) {
    if (!event || !event.status) return; // nothing to record
    try {
      const res = historyStore.appendRecoveryEvent(entryId, event);
      if (!res || !res.ok) {
        // Persistence must be visible, never silently swallowed.
        if (typeof options.log === 'function') options.log(`Recovery event persistence failed: ${res && res.error ? res.error : 'unknown'}`);
        event.persistenceError = (res && res.error) || 'Recovery event could not be persisted.';
      }
    } catch (err) {
      if (typeof options.log === 'function') options.log(`Recovery event persistence threw: ${err instanceof Error ? err.message : err}`);
      event.persistenceError = err instanceof Error ? err.message : 'Recovery event could not be persisted.';
    }
  }

  return { status, validate, restore, restoreMany };
}

module.exports = { createRecoveryFacade };