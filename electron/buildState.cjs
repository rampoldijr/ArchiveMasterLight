// Canonical build-state persistence (Phase 2 & Phase 3 Contract: Concept 8, 9, 14, 22).
//
// Contract: there is exactly ONE canonical representation of build state. Every
// writer (periodic state flush, pause/save-progress, volume finalization) produces
// this shape and MUST NOT overwrite .archive-state.json with a reduced/incompatible object.
//
// Persistence is ATOMIC: the new state is written to a temporary file in the same
// directory, synced to disk (fsync), and atomically renamed over the canonical file.
// The previous valid state remains intact until the replacement succeeds.

const fs = require('fs/promises');
const path = require('path');
const { generateFileId } = require('./buildIdentity.cjs');

/**
 * @param {object} args
 * @param {string} args.buildId
 * @param {string} args.outputPath
 * @param {string} [args.projectId] Owning project identity (resume binding).
 * @param {string} [args.projectName] Human-readable owner (diagnostics only).
 * @param {object} args.plan Full archive plan (required for resume).
 * @param {Iterable<string>|Array<string>} [args.copied] Completed destination paths (compat).
 * @param {Record<string, object>|Map<string, object>} [args.files] Detailed per-file execution state records.
 * @param {Record<number, object>} [args.volumes] Detailed per-volume execution state records.
 * @param {unknown[]} args.errors Accumulated build errors.
 * @param {boolean} args.paused Current pause flag.
 * @param {string} args.sourceFingerprint Deterministic fingerprint of the source input set.
 * @param {string} args.planFingerprint Deterministic fingerprint of the full plan.
 * @param {number} [args.discStartIndex]
 * @param {string|null} [args.indexRootPath]
 * @param {string|null} [args.indexDisc1Path]
 * @param {Array} [args.ignoredFiles]
 * @param {Array} [args.destinations]
 * @param {object} [args.destinationMapping]
 * @param {object|null} [args.largeFileIntervention]
 * @param {string} [args.status]
 * @param {number} [args.updatedAt] Timestamp (defaults to Date.now()).
 * @param {Array} [args.exhaustedDestinations]
 * @param {number} [args.currentDestinationIndex]
 * @returns {object}
 */
function serializeBuildState({
  buildId,
  outputPath,
  projectId,
  projectName,
  plan,
  copied,
  files,
  volumes,
  errors,
  paused,
  sourceFingerprint,
  planFingerprint,
  discStartIndex,
  indexRootPath,
  indexDisc1Path,
  ignoredFiles,
  destinations,
  destinationMapping,
  largeFileIntervention,
  status,
  updatedAt,
  exhaustedDestinations,
  currentDestinationIndex,
}) {
  // Normalize copied array for backward compatibility
  const copiedArray = Array.isArray(copied)
    ? copied
    : (copied instanceof Set || (copied && typeof copied[Symbol.iterator] === 'function')
      ? Array.from(copied)
      : []);

  // Normalize per-file state records
  const filesRecord = {};
  if (files && typeof files === 'object') {
    if (files instanceof Map) {
      for (const [k, v] of files.entries()) {
        if (v && typeof v === 'object') filesRecord[k] = v;
      }
    } else {
      Object.assign(filesRecord, files);
    }
  }

  // If filesRecord is empty but copied exists and plan is provided, synthesize baseline records
  if (Object.keys(filesRecord).length === 0 && plan && Array.isArray(plan.discs)) {
    const copiedSet = new Set(copiedArray.map((p) => String(p).toLowerCase()));
    for (let dIdx = 0; dIdx < plan.discs.length; dIdx++) {
      const disc = plan.discs[dIdx];
      const discNumber = disc.number || dIdx + 1;
      for (const f of (disc.files || [])) {
        const fileId = f.fileId || generateFileId(f);
        const destRel = f.destPath || f.name || '';
        const isCopied = copiedSet.has(destRel.toLowerCase()) || copiedArray.some((p) => String(p).toLowerCase().endsWith(destRel.toLowerCase()));
        filesRecord[fileId] = {
          fileId,
          sourcePath: f.path || f.sourcePath || '',
          sourceRelPath: f.relPath || f.sourceRelPath || f.path || '',
          destinationRelPath: destRel,
          sizeBytes: typeof f.sizeBytes === 'number' ? f.sizeBytes : 0,
          state: isCopied ? 'VERIFIED' : 'PLANNED',
          copiedBytes: isCopied ? (f.sizeBytes || 0) : 0,
          sha256: f.sha256 || null,
          writtenToDiscIndex: discNumber,
        };
      }
    }
  }

  // Normalize per-volume state records
  const volumesRecord = {};
  if (volumes && typeof volumes === 'object') {
    Object.assign(volumesRecord, volumes);
  } else if (plan && Array.isArray(plan.discs)) {
    for (let dIdx = 0; dIdx < plan.discs.length; dIdx++) {
      const disc = plan.discs[dIdx];
      const discNumber = disc.number || dIdx + 1;
      const discFiles = (disc.files || []).map((f) => f.fileId || generateFileId(f));
      const allVerified = discFiles.length > 0 && discFiles.every((fid) => filesRecord[fid] && filesRecord[fid].state === 'VERIFIED');
      volumesRecord[discNumber] = {
        discIndex: discNumber,
        discName: disc.label || `DISC_${String(discNumber).padStart(3, '0')}`,
        destinationRoot: (destinationMapping && destinationMapping[disc.label]) || outputPath,
        status: allVerified ? 'finalized' : (discNumber <= (discStartIndex || 0) ? 'finalized' : 'pending'),
        totalFiles: discFiles.length,
        totalBytes: disc.totalBytes || 0,
      };
    }
  }

  return {
    schemaVersion: 4,
    buildId,
    outputPath,
    projectId: typeof projectId === 'string' ? projectId : null,
    projectName: typeof projectName === 'string' ? projectName : null,
    plan,
    copied: copiedArray,
    files: filesRecord,
    volumes: volumesRecord,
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
    discStartIndex: typeof discStartIndex === 'number' && discStartIndex >= 0 ? discStartIndex : 0,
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

/**
 * Load and normalize persisted build state from disk.
 *
 * @param {string} statePath
 * @returns {Promise<object|null>}
 */
async function loadBuildState(statePath) {
  if (!statePath || typeof statePath !== 'string') return null;
  try {
    const text = await fs.readFile(statePath, 'utf8');
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

module.exports = {
  serializeBuildState,
  persistBuildState,
  loadBuildState,
};
