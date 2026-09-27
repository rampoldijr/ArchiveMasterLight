// Canonical build-state persistence, extracted from main.cjs so it can be
// unit-tested without booting the Electron main process.
//
// Contract: there is exactly ONE canonical representation of build state. Every
// writer (periodic state flush, pause/save-progress) must produce this shape and
// MUST NOT overwrite .archive-state.json with a reduced/incompatible object.
//
// Persistence is ATOMIC: the new state is written to a temporary file in the same
// directory and then atomically renamed over the canonical file. The previous
// valid state remains intact until the replacement succeeds.

const fs = require('fs/promises');
const path = require('path');

/**
 * @param {object} args
 * @param {string} args.buildId
 * @param {string} args.outputPath
 * @param {string} [args.projectId] Owning project identity (resume binding).
 * @param {string} [args.projectName] Human-readable owner (diagnostics only).
 * @param {object} args.plan Full archive plan (required for resume).
 * @param {Iterable<string>} args.copied Completed destination paths.
 * @param {unknown[]} args.errors Accumulated build errors.
 * @param {boolean} args.paused Current pause flag.
 * @param {string} args.sourceFingerprint Deterministic fingerprint of the source input set.
 * @param {string} args.planFingerprint Deterministic fingerprint of the full plan.
 * @param {number} [args.updatedAt] Timestamp (defaults to Date.now()).
 * @returns {object}
 */
function serializeBuildState({ buildId, outputPath, projectId, projectName, plan, copied, errors, paused, sourceFingerprint, planFingerprint, discStartIndex, indexRootPath, indexDisc1Path, ignoredFiles, destinations, destinationMapping, largeFileIntervention, status, updatedAt, exhaustedDestinations, currentDestinationIndex }) {
  return {
    buildId,
    outputPath,
    projectId: typeof projectId === 'string' ? projectId : null,
    projectName: typeof projectName === 'string' ? projectName : null,
    plan,
    copied: Array.from(copied || []),
    errors: Array.isArray(errors) ? errors : [],
    paused: !!paused,
    status: status || (paused ? 'PAUSED' : 'RUNNING'),
    ignoredFiles: Array.isArray(ignoredFiles) ? ignoredFiles : [],
    destinations: Array.isArray(destinations) ? destinations : [],
    destinationMapping: destinationMapping && typeof destinationMapping === 'object' ? destinationMapping : {},
    exhaustedDestinations: Array.isArray(exhaustedDestinations) ? Array.from(new Set(exhaustedDestinations.filter(Boolean))) : [],
    currentDestinationIndex: typeof currentDestinationIndex === 'number' && currentDestinationIndex >= 0 ? currentDestinationIndex : 0,
    largeFileIntervention: largeFileIntervention || null,
    sourceFingerprint: typeof sourceFingerprint === 'string' ? sourceFingerprint : null,
    planFingerprint: typeof planFingerprint === 'string' ? planFingerprint : null,
    // MB50 — multi-media continuation offset (number of discs already archived).
    discStartIndex: typeof discStartIndex === 'number' && discStartIndex >= 0 ? discStartIndex : 0,
    // MB51 — canonical .archive copies live in the project home (first
    // destination) and its Disc_1, regardless of which destination the build is
    // currently writing to.
    indexRootPath: typeof indexRootPath === 'string' && indexRootPath.length > 0 ? indexRootPath : null,
    indexDisc1Path: typeof indexDisc1Path === 'string' && indexDisc1Path.length > 0 ? indexDisc1Path : null,
    updatedAt: typeof updatedAt === 'number' ? updatedAt : Date.now(),
  };
}

// Serializes overlapping writes to the same canonical state file. Each build owns
// its own statePath, and writes to a given path are chained so one temporary
// file/write operation can never corrupt another.
const writeChains = new Map();

async function writeTempThenRename(statePath, content) {
  const dir = path.dirname(statePath);
  const tmpPath = `${statePath}.tmp`;
  await fs.mkdir(dir, { recursive: true });

  let handle = null;
  try {
    handle = await fs.open(tmpPath, 'w');
    await handle.writeFile(content, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(tmpPath, statePath);
  } catch (err) {
    if (handle) {
      try { await handle.close(); } catch { /* ignore */ }
    }
    try { await fs.unlink(tmpPath); } catch { /* ignore */ }
    throw err;
  }
}

/**
 * Atomically persist canonical build state.
 *
 * @param {object} args
 * @param {string} args.statePath Canonical state file path.
 * @param {string} args.content Full serialized canonical state JSON.
 * @returns {Promise<void>} Rejects if the temporary write or the replacement fails.
 */
function persistBuildState({ statePath, content }) {
  const prev = writeChains.get(statePath) || Promise.resolve();
  const run = prev.then(() => writeTempThenRename(statePath, content));
  const tail = run.catch(() => { /* keep the chain alive after a failed write */ });
  tail.then(() => {
    if (writeChains.get(statePath) === tail) writeChains.delete(statePath);
  });
  writeChains.set(statePath, tail);
  return run;
}

module.exports = { serializeBuildState, persistBuildState };
