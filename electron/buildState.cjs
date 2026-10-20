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
const os = require('os');
const { generateFileId } = require('./buildIdentity.cjs');

function getUserDataDir() {
  if (process.env.ARCHIVEMASTER_USER_DATA) {
    return process.env.ARCHIVEMASTER_USER_DATA;
  }
  let electron = null;
  try {
    electron = require('electron');
  } catch {}
  if (electron && electron.app && typeof electron.app.getPath === 'function') {
    return electron.app.getPath('userData');
  }
  if (process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'ArchiveMaster');
  }
  return path.join(os.homedir(), '.archivemaster');
}

function getBuildStateDir() {
  if (process.env.ARCHIVEMASTER_BUILD_STATE_DIR) {
    return process.env.ARCHIVEMASTER_BUILD_STATE_DIR;
  }
  if (process.env.VITEST || process.env.NODE_ENV === 'test') {
    return path.join(os.tmpdir(), 'archivemaster-test-build-state');
  }
  return path.join(getUserDataDir(), 'build-state');
}

function sanitizeId(id) {
  return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function getPersistentStatePath(projectId) {
  if (!projectId || typeof projectId !== 'string') return null;
  const clean = sanitizeId(projectId.trim());
  if (!clean) return null;
  return path.join(getBuildStateDir(), `${clean}.json`);
}

function validateBuildState(state) {
  if (!state || typeof state !== 'object') {
    return { valid: false, error: 'State is not an object.' };
  }
  // If schemaVersion is specified, it must be a positive number
  if (state.schemaVersion !== undefined && (typeof state.schemaVersion !== 'number' || state.schemaVersion < 1)) {
    return { valid: false, error: 'Invalid schemaVersion.' };
  }
  // A state is valid if it has buildId, or if it is a legacy state with copied/plan/status
  const hasId = typeof state.buildId === 'string' && state.buildId.trim().length > 0;
  const hasPlan = state.plan && typeof state.plan === 'object';
  const hasCopied = Array.isArray(state.copied);
  if (!hasId && !hasPlan && !hasCopied) {
    return { valid: false, error: 'State lacks build identity, plan, or copied ledger.' };
  }
  return { valid: true };
}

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
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Corrupt/partial state file: quarantine aside, never delete
      try {
        await fs.rename(statePath, `${statePath}.corrupt-${Date.now()}`);
      } catch {}
      return null;
    }
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

async function loadPersistentBuildState(projectId) {
  const p = getPersistentStatePath(projectId);
  if (!p) return null;
  return loadBuildState(p);
}

function reconcileBuildStates(destState, persistentState) {
  const validDest = validateBuildState(destState).valid ? destState : null;
  const validPersist = validateBuildState(persistentState).valid ? persistentState : null;

  if (!validDest && !validPersist) {
    return validDest || validPersist || null;
  }
  if (!validDest) return validPersist;
  if (!validPersist) return validDest;

  // If both exist and are valid: compare timestamps
  const timeDest = typeof validDest.updatedAt === 'number' ? validDest.updatedAt : 0;
  const timePersist = typeof validPersist.updatedAt === 'number' ? validPersist.updatedAt : 0;

  // The state with the more advanced progress or later timestamp is preferred
  const primary = timePersist > timeDest ? validPersist : validDest;
  const secondary = primary === validPersist ? validDest : validPersist;

  // Merge any completed records from secondary if missing in primary (monotonic union)
  if (primary.projectId && secondary.projectId && primary.projectId === secondary.projectId) {
    if (Array.isArray(secondary.copied) && secondary.copied.length > 0) {
      const primaryCopiedSet = new Set((Array.isArray(primary.copied) ? primary.copied : []).map((p) => String(p).toLowerCase()));
      const mergedCopied = Array.isArray(primary.copied) ? [...primary.copied] : [];
      for (const item of secondary.copied) {
        if (item && !primaryCopiedSet.has(String(item).toLowerCase())) {
          mergedCopied.push(item);
        }
      }
      primary.copied = mergedCopied;
    }

    if (secondary.files && typeof secondary.files === 'object') {
      if (!primary.files || typeof primary.files !== 'object') primary.files = {};
      for (const [fid, fRecord] of Object.entries(secondary.files)) {
        if (!primary.files[fid] && fRecord && typeof fRecord === 'object') {
          primary.files[fid] = fRecord;
        } else if (primary.files[fid] && fRecord && fRecord.state === 'VERIFIED' && primary.files[fid].state !== 'VERIFIED') {
          primary.files[fid] = fRecord;
        }
      }
    }
  }

  return primary;
}

async function persistBuildCheckpoint({ statePath, content, projectId }) {
  const tasks = [];
  if (statePath && typeof statePath === 'string') {
    tasks.push(
      persistBuildState({ statePath, content }).catch((err) => {
        // Destination disk write may fail (e.g. ENOSPC or disconnected media)
        return { destinationError: err };
      })
    );
  }
  const persistentPath = getPersistentStatePath(projectId);
  if (persistentPath) {
    tasks.push(
      persistBuildState({ statePath: persistentPath, content }).catch((err) => {
        return { persistentError: err };
      })
    );
  }
  return Promise.all(tasks);
}

module.exports = {
  serializeBuildState,
  persistBuildState,
  loadBuildState,
  getUserDataDir,
  getBuildStateDir,
  getPersistentStatePath,
  loadPersistentBuildState,
  validateBuildState,
  reconcileBuildStates,
  persistBuildCheckpoint,
};
