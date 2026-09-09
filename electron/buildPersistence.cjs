// Build Persistence & Resume Architecture (MB50.11)
//
// Authoritative, crash-safe, restart-safe persistence and resume engine for ArchiveMaster.
//
// REUSES EXISTING AUTHORITIES:
//   - Build Identity: electron/buildIdentity.cjs
//   - Build State Serialization / Atomicity: electron/buildState.cjs
//   - Destination Management & Capacity: electron/destinationManager.cjs & electron/destinationCapacity.cjs
//   - Media Identity: electron/mediaIdentity.cjs
//   - Dynamic Destination Changes: electron/destinationChange.cjs
//   - Planning Authority: electron/plan.cjs (buildArchivePlan)
//   - Pre-Build Validation Gate: electron/preBuildValidation.cjs
//   - Physical Execution: electron/buildExecution.cjs
//   - Canonical Archive Representation: electron/archiveIndex.cjs
//
// FROZEN INVARIANTS HONORED:
//   - Single Safety Margin applied once without double-deduction.
//   - Never Split a Day across destinations/discs for unwritten work.
//   - Duplicate exclusion (size + SHA-256) preserved.
//   - Completed physical work is preserved and never rewritten.
//   - Source data is 100% read-only.
//   - No false completion: A build is complete ONLY when 100% of planned work succeeds.
//   - English-only user-facing messages.

const fs = require('fs/promises');
const { constants: FS_CONSTANTS, existsSync, statSync, unlinkSync } = require('fs');
const path = require('path');
const crypto = require('crypto');

const { computeSourceFingerprint, computePlanFingerprint, evaluateResume, diffSourceFiles } = require('./buildIdentity.cjs');
const destinationManager = require('./destinationManager.cjs');
const destinationCapacity = require('./destinationCapacity.cjs');
const { inspectMedia } = require('./mediaIdentity.cjs');
const preBuildValidation = require('./preBuildValidation.cjs');
const destinationChange = require('./destinationChange.cjs');
const archiveIndex = require('./archiveIndex.cjs');

const PERSISTENCE_SCHEMA_VERSION = 1;

const BUILD_LIFECYCLE_STATUS = Object.freeze({
  CREATED: 'CREATED',
  PLANNED: 'PLANNED',
  VALIDATED: 'VALIDATED',
  RUNNING: 'RUNNING',
  PAUSED: 'PAUSED',
  INTERRUPTED: 'INTERRUPTED',
  CANCELLED: 'CANCELLED',
  FAILED: 'FAILED',
  COMPLETED: 'COMPLETED',
  CLOSED: 'CLOSED',
});

const RESUME_EVALUATION_STATUS = Object.freeze({
  RESUME_READY: 'RESUME_READY',
  RESUME_REQUIRES_REVALIDATION: 'RESUME_REQUIRES_REVALIDATION',
  RESUME_REQUIRES_REPLAN: 'RESUME_REQUIRES_REPLAN',
  RESUME_BLOCKED: 'RESUME_BLOCKED',
  RESUME_NOT_APPLICABLE: 'RESUME_NOT_APPLICABLE',
});

const PERSISTENCE_ERROR_CODES = Object.freeze({
  PERSISTENCE_STATE_MISSING: 'PERSISTENCE_STATE_MISSING',
  PERSISTENCE_STATE_CORRUPT: 'PERSISTENCE_STATE_CORRUPT',
  PERSISTENCE_SCHEMA_UNSUPPORTED: 'PERSISTENCE_SCHEMA_UNSUPPORTED',
  BUILD_IDENTITY_MISMATCH: 'BUILD_IDENTITY_MISMATCH',
  PROJECT_ID_MISMATCH: 'PROJECT_ID_MISMATCH',
  SOURCE_DATASET_CHANGED: 'SOURCE_DATASET_CHANGED',
  DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE',
  DESTINATION_NOT_WRITABLE: 'DESTINATION_NOT_WRITABLE',
  DESTINATION_IDENTITY_CHANGED: 'DESTINATION_IDENTITY_CHANGED',
  DESTINATION_FOREIGN_OWNERSHIP: 'DESTINATION_FOREIGN_OWNERSHIP',
  DESTINATION_CAPACITY_INSUFFICIENT: 'DESTINATION_CAPACITY_INSUFFICIENT',
  FILE_COLLISION: 'FILE_COLLISION',
  BUILD_ALREADY_COMPLETED: 'BUILD_ALREADY_COMPLETED',
  BUILD_ALREADY_RUNNING: 'BUILD_ALREADY_RUNNING',
  PRE_BUILD_VALIDATION_FAILED: 'PRE_BUILD_VALIDATION_FAILED',
});

function computeChecksum(obj) {
  const clone = { ...obj };
  delete clone.checksum;
  const json = JSON.stringify(clone, Object.keys(clone).sort());
  return crypto.createHash('sha256').update(json, 'utf8').digest('hex');
}

/**
 * Serializes build state into the canonical versioned persistence format.
 */
function serializeCanonicalState(args) {
  const {
    buildId,
    lifecycleStatus = BUILD_LIFECYCLE_STATUS.CREATED,
    outputPath,
    projectId = null,
    projectName = null,
    plan,
    destinations = [],
    copied = [],
    completedFiles = [],
    completedDiscs = [],
    errors = [],
    paused = false,
    discStartIndex = 0,
    indexRootPath = null,
    indexDisc1Path = null,
    sourceFingerprint = null,
    planFingerprint = null,
    createdAt = new Date().toISOString(),
    updatedAt = Date.now(),
  } = args;

  const resolvedSourceFp = sourceFingerprint || (plan ? computeSourceFingerprint(plan) : null);
  const resolvedPlanFp = planFingerprint || (plan ? computePlanFingerprint(plan) : null);

  // Normalize completed files array
  let normalizedCompletedFiles = [];
  if (Array.isArray(completedFiles) && completedFiles.length > 0) {
    normalizedCompletedFiles = completedFiles.map((f) => ({
      sourcePath: f.sourcePath || f.path,
      destPath: f.destPath,
      sizeBytes: typeof f.sizeBytes === 'number' ? f.sizeBytes : (f.size || 0),
      sha256: f.sha256 || null,
      discLabel: f.discLabel || f.disc || '',
      completedAt: f.completedAt || updatedAt,
    }));
  } else if (copied) {
    const copiedArray = Array.isArray(copied) ? copied : Array.from(copied);
    normalizedCompletedFiles = copiedArray.map((destPath) => ({
      sourcePath: '',
      destPath,
      sizeBytes: 0,
      sha256: null,
      discLabel: '',
      completedAt: updatedAt,
    }));
  }

  const copiedPaths = normalizedCompletedFiles.map((f) => f.destPath).filter(Boolean);
  const totalFiles = plan && typeof plan.totalFiles === 'number' ? plan.totalFiles : (plan?.discs?.reduce((s, d) => s + (d.files?.length || 0), 0) || 0);
  const completedCount = normalizedCompletedFiles.length;
  const unwrittenCount = Math.max(0, totalFiles - completedCount);
  const completedBytes = normalizedCompletedFiles.reduce((s, f) => s + (f.sizeBytes || 0), 0);

  const state = {
    schemaVersion: PERSISTENCE_SCHEMA_VERSION,
    buildId: String(buildId || ('build_' + crypto.randomBytes(16).toString('hex'))),
    lifecycleStatus: String(lifecycleStatus),
    outputPath: String(outputPath || ''),
    projectId: typeof projectId === 'string' && projectId.length > 0 ? projectId : null,
    projectName: typeof projectName === 'string' && projectName.length > 0 ? projectName : null,
    plan: plan || null,
    sourceFingerprint: resolvedSourceFp,
    planFingerprint: resolvedPlanFp,
    destinations: Array.isArray(destinations) ? destinations.map((d) => ({
      id: d.id || d.destinationId,
      path: d.path,
      mediaId: d.mediaId || null,
      order: typeof d.order === 'number' ? d.order : 0,
      usableCapacity: typeof d.usableCapacity === 'number' ? d.usableCapacity : (d.usableBytes || 0),
      status: d.status || 'active',
    })) : [],
    copied: copiedPaths,
    completedFiles: normalizedCompletedFiles,
    completedDiscs: Array.isArray(completedDiscs) ? completedDiscs : [],
    totalFiles,
    completedFilesCount: completedCount,
    unwrittenFilesCount: unwrittenCount,
    completedBytes,
    errors: Array.isArray(errors) ? errors : [],
    paused: !!paused,
    discStartIndex: typeof discStartIndex === 'number' && discStartIndex >= 0 ? discStartIndex : 0,
    indexRootPath: typeof indexRootPath === 'string' && indexRootPath.length > 0 ? indexRootPath : null,
    indexDisc1Path: typeof indexDisc1Path === 'string' && indexDisc1Path.length > 0 ? indexDisc1Path : null,
    createdAt: String(createdAt),
    updatedAt: typeof updatedAt === 'number' ? updatedAt : Date.now(),
  };

  state.checksum = computeChecksum(state);
  return state;
}

/**
 * Deserializes and validates a persisted state JSON string.
 */
function deserializeCanonicalState(content) {
  if (!content || typeof content !== 'string' || content.trim().length === 0) {
    const err = new Error('Persisted build state is empty.');
    err.code = PERSISTENCE_ERROR_CODES.PERSISTENCE_STATE_CORRUPT;
    throw err;
  }

  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (parseErr) {
    const err = new Error('Persisted build state is malformed JSON: ' + parseErr.message);
    err.code = PERSISTENCE_ERROR_CODES.PERSISTENCE_STATE_CORRUPT;
    throw err;
  }

  if (!parsed || typeof parsed !== 'object') {
    const err = new Error('Persisted build state is not a valid object.');
    err.code = PERSISTENCE_ERROR_CODES.PERSISTENCE_STATE_CORRUPT;
    throw err;
  }

  const version = typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : 1;
  if (version !== PERSISTENCE_SCHEMA_VERSION) {
    const err = new Error(`Unsupported persistence schema version: ${version} (supported: ${PERSISTENCE_SCHEMA_VERSION}).`);
    err.code = PERSISTENCE_ERROR_CODES.PERSISTENCE_SCHEMA_UNSUPPORTED;
    throw err;
  }

  if (!parsed.buildId || typeof parsed.buildId !== 'string') {
    const err = new Error('Persisted build state is missing a valid buildId.');
    err.code = PERSISTENCE_ERROR_CODES.PERSISTENCE_STATE_CORRUPT;
    throw err;
  }

  if (parsed.checksum && typeof parsed.checksum === 'string') {
    const expected = computeChecksum(parsed);
    if (parsed.checksum !== expected) {
      const err = new Error('Persisted build state checksum mismatch (file may be corrupted or tampered).');
      err.code = PERSISTENCE_ERROR_CODES.PERSISTENCE_STATE_CORRUPT;
      throw err;
    }
  }

  return parsed;
}

// Write chains to prevent concurrent disk writes to the same state file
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
 * Atomically persists the build state to disk.
 */
function persistState(statePath, stateObject) {
  if (!statePath || typeof statePath !== 'string') {
    return Promise.reject(new Error('Invalid statePath provided for persistence.'));
  }

  const serialized = typeof stateObject === 'string'
    ? stateObject
    : JSON.stringify(serializeCanonicalState(stateObject), null, 2);

  const prev = writeChains.get(statePath) || Promise.resolve();
  const run = prev.then(() => writeTempThenRename(statePath, serialized));
  const tail = run.catch(() => { /* keep chain alive */ });
  tail.then(() => {
    if (writeChains.get(statePath) === tail) writeChains.delete(statePath);
  });
  writeChains.set(statePath, tail);
  return run;
}

/**
 * Safely loads build state from disk.
 * If file is corrupt, renames it aside to .corrupt-<timestamp> and returns null / throws error.
 */
async function loadState(statePath) {
  if (!statePath || typeof statePath !== 'string') {
    return null;
  }

  try {
    const text = await fs.readFile(statePath, 'utf8');
    const state = deserializeCanonicalState(text);
    return state;
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return null;
    }
    // If corrupt, preserve aside so one corrupt file never crashes ArchiveMaster
    if (err.code === PERSISTENCE_ERROR_CODES.PERSISTENCE_STATE_CORRUPT) {
      try {
        const corruptPath = `${statePath}.corrupt-${Date.now()}`;
        await fs.rename(statePath, corruptPath);
      } catch {}
    }
    throw err;
  }
}

/**
 * Removes the persisted state file from disk.
 */
async function removeState(statePath) {
  if (!statePath || typeof statePath !== 'string') return;
  try {
    await fs.unlink(statePath);
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }
}

function computeSha256Sync(filePath) {
  const { readFileSync } = require('fs');
  const buf = readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Evaluates whether a persisted build state is eligible for resumption.
 * Performs deep physical and identity verification without modifying source files.
 *
 * @param {object} params
 * @param {object|string} params.stateOrPath Parsed state object or path to state file
 * @param {string} [params.outputPath] Requested output path
 * @param {object} [params.requestedPlan] Plan to resume against
 * @param {string} [params.expectedProjectId] Expected project ID
 * @param {Array<object>} [params.destinations] Currently configured destinations
 * @param {object} [params.options] Additional evaluation options
 * @returns {Promise<object>} Resume evaluation verdict
 */
async function evaluateResumeEligibility(params = {}) {
  const {
    stateOrPath,
    outputPath,
    requestedPlan,
    expectedProjectId,
    destinations = [],
    options = {},
  } = params;

  let state = null;
  let statePath = typeof stateOrPath === 'string' ? stateOrPath : (options.statePath || null);

  if (typeof stateOrPath === 'object' && stateOrPath !== null) {
    state = stateOrPath;
  } else if (typeof stateOrPath === 'string') {
    statePath = stateOrPath;
    try {
      state = await loadState(statePath);
    } catch (loadErr) {
      return {
        eligible: false,
        status: RESUME_EVALUATION_STATUS.RESUME_BLOCKED,
        code: loadErr.code || PERSISTENCE_ERROR_CODES.PERSISTENCE_STATE_CORRUPT,
        reason: 'Persisted build state is corrupt or invalid: ' + loadErr.message,
        state: null,
      };
    }
  }

  if (!state) {
    return {
      eligible: false,
      status: RESUME_EVALUATION_STATUS.RESUME_NOT_APPLICABLE,
      code: PERSISTENCE_ERROR_CODES.PERSISTENCE_STATE_MISSING,
      reason: 'No persisted build state found.',
      state: null,
    };
  }

  // 1. Completion check: Explicitly completed builds must not be resumed
  if (state.lifecycleStatus === BUILD_LIFECYCLE_STATUS.COMPLETED) {
    return {
      eligible: false,
      status: RESUME_EVALUATION_STATUS.RESUME_NOT_APPLICABLE,
      code: PERSISTENCE_ERROR_CODES.BUILD_ALREADY_COMPLETED,
      reason: 'This archive build has already completed successfully. Start a new build or verify the archive.',
      state,
    };
  }

  // 2. Project Ownership Check
  if (
    typeof expectedProjectId === 'string' && expectedProjectId.length > 0 &&
    typeof state.projectId === 'string' && state.projectId.length > 0 &&
    state.projectId !== expectedProjectId
  ) {
    return {
      eligible: false,
      status: RESUME_EVALUATION_STATUS.RESUME_BLOCKED,
      code: PERSISTENCE_ERROR_CODES.PROJECT_ID_MISMATCH,
      reason: 'Persisted build belongs to a different project. Start a new build.',
      state,
    };
  }

  // 3. Build & Plan Identity Check
  const effectivePlan = requestedPlan || state.plan;
  if (!effectivePlan) {
    return {
      eligible: false,
      status: RESUME_EVALUATION_STATUS.RESUME_BLOCKED,
      code: PERSISTENCE_ERROR_CODES.BUILD_IDENTITY_MISMATCH,
      reason: 'No archive plan is associated with this build state. Re-scan and re-plan the archive.',
      state,
    };
  }

  const identityVerdict = evaluateResume({
    state,
    outputPath: outputPath || state.outputPath,
    requestedPlan: effectivePlan,
    expectedProjectId: expectedProjectId || state.projectId,
    allowOutputPathChange: !!options.allowOutputPathChange,
  });

  if (!identityVerdict.allowed) {
    return {
      eligible: false,
      status: RESUME_EVALUATION_STATUS.RESUME_BLOCKED,
      code: PERSISTENCE_ERROR_CODES.BUILD_IDENTITY_MISMATCH,
      reason: identityVerdict.reason,
      state,
    };
  }

  // 4. Destination Identity, Availability & Writability
  const targetOutputPath = outputPath || state.outputPath;
  const currentDestinations = (Array.isArray(destinations) && destinations.length > 0)
    ? destinations
    : (state.destinations?.length > 0 ? state.destinations : [{ id: 'dest-1', path: targetOutputPath, order: 0 }]);

  const evaluatedDestinations = [];
  let requiresReplan = false;

  for (const dest of currentDestinations) {
    const destEval = await destinationChange.evaluateDestinationAvailability(dest, {
      projectId: expectedProjectId || state.projectId,
      safetyMarginPercent: options.safetyMargin ?? state.plan?.safetyMarginPercent ?? 5,
      customSizeBytes: options.customSizeBytes,
    });

    evaluatedDestinations.push({
      ...dest,
      eval: destEval,
    });

    if (!destEval.ok) {
      if (destEval.code === destinationChange.DESTINATION_CHANGE_CODES.DESTINATION_FOREIGN_OWNERSHIP) {
        return {
          eligible: false,
          status: RESUME_EVALUATION_STATUS.RESUME_BLOCKED,
          code: PERSISTENCE_ERROR_CODES.DESTINATION_FOREIGN_OWNERSHIP,
          reason: destEval.error || 'Destination belongs to another project.',
          state,
          destinations: evaluatedDestinations,
        };
      }
      requiresReplan = true;
    }
  }

  // 5. Physical Reality vs Checkpoint Truth Verification
  // Check completed files against filesystem truth
  const verifiedCompletedFiles = [];
  const invalidatedFiles = [];
  const collisions = [];
  const completedPaths = new Set(Array.isArray(state.copied) ? state.copied : (state.completedFiles?.map((f) => f.destPath) || []));

  const allPlannedFiles = effectivePlan.discs?.flatMap((d) => d.files || []) || [];
  const plannedByDestPath = new Map();
  for (const f of allPlannedFiles) {
    if (f && f.destPath) plannedByDestPath.set(f.destPath, f);
    if (f && f.name) plannedByDestPath.set(f.name, f);
  }

  for (const completedDestPath of completedPaths) {
    if (!completedDestPath || typeof completedDestPath !== 'string') continue;
    
    // Check path containment within one of the valid destination folders
    const norm = path.resolve(completedDestPath);
    const isContained = currentDestinations.some((d) => {
      if (!d.path) return false;
      const rel = path.relative(path.resolve(d.path), norm);
      return !rel.startsWith('..') && !path.isAbsolute(rel);
    });

    if (!isContained) {
      invalidatedFiles.push(completedDestPath);
      continue;
    }

    if (!existsSync(norm)) {
      // Missing physical file! Cannot falsely claim completion.
      invalidatedFiles.push(completedDestPath);
      continue;
    }

    try {
      const st = statSync(norm);
      if (!st.isFile()) {
        collisions.push({ path: completedDestPath, error: 'Destination entry is a directory, not a file.' });
        continue;
      }

      // If planned file record is available, verify size + SHA-256
      const plannedFile = plannedByDestPath.get(completedDestPath) || plannedByDestPath.get(path.basename(completedDestPath));
      if (plannedFile && typeof plannedFile.sizeBytes === 'number') {
        if (st.size !== plannedFile.sizeBytes) {
          collisions.push({
            path: completedDestPath,
            error: `Existing destination file size (${st.size} bytes) does not match planned size (${plannedFile.sizeBytes} bytes).`,
          });
          continue;
        }

        if (plannedFile.sha256 && options.verifyHashesOnResume) {
          const actualHash = computeSha256Sync(norm);
          if (actualHash.toLowerCase() !== plannedFile.sha256.toLowerCase()) {
            collisions.push({
              path: completedDestPath,
              error: 'Existing destination file content hash does not match planned SHA-256.',
            });
            continue;
          }
        }
      }

      verifiedCompletedFiles.push(completedDestPath);
    } catch (statErr) {
      invalidatedFiles.push(completedDestPath);
    }
  }

  if (collisions.length > 0) {
    return {
      eligible: false,
      status: RESUME_EVALUATION_STATUS.RESUME_BLOCKED,
      code: PERSISTENCE_ERROR_CODES.FILE_COLLISION,
      reason: `Destination contains ${collisions.length} conflicting file(s). Conflicts must be resolved before resuming.`,
      state,
      collisions,
    };
  }

  if (requiresReplan) {
    return {
      eligible: true,
      status: RESUME_EVALUATION_STATUS.RESUME_REQUIRES_REPLAN,
      code: 'RESUME_REQUIRES_REPLAN',
      reason: 'One or more destinations changed or are unavailable. Unwritten work will be replanned onto available destinations.',
      state,
      verifiedCompletedCount: verifiedCompletedFiles.length,
      invalidatedCount: invalidatedFiles.length,
      unwrittenFilesCount: Math.max(0, (effectivePlan.totalFiles || allPlannedFiles.length) - verifiedCompletedFiles.length),
      destinations: evaluatedDestinations,
      requiresReplan: true,
    };
  }

  // 6. Pre-Build Validation Gate
  const preBuildRes = await preBuildValidation.validatePreBuild({
    plan: effectivePlan,
    sourceFolders: options.sourceFolders || (state.plan?.options?.sourceRoots || []),
    destinations: currentDestinations.map((d, i) => ({ id: d.id || ('dest_' + (i + 1)), path: d.path, order: d.order ?? i })),
    projectId: expectedProjectId || state.projectId,
    safetyMarginPercent: destinationManager.safeMargin(options.safetyMargin ?? state.plan?.safetyMarginPercent),
    customSizeBytes: options.customSizeBytes,
  });

  const blockingCount = preBuildRes.summary?.blockingCount || 0;
  if (!preBuildRes.canProceed || blockingCount > 0) {
    return {
      eligible: false,
      status: RESUME_EVALUATION_STATUS.RESUME_BLOCKED,
      code: PERSISTENCE_ERROR_CODES.PRE_BUILD_VALIDATION_FAILED,
      reason: `Pre-build validation failed with ${blockingCount} blocking conflict(s).`,
      state,
      preBuildValidation: preBuildRes,
    };
  }

  return {
    eligible: true,
    status: RESUME_EVALUATION_STATUS.RESUME_READY,
    code: 'RESUME_READY',
    reason: 'Build state is valid and ready for safe resume.',
    state,
    verifiedCompletedCount: verifiedCompletedFiles.length,
    invalidatedCount: invalidatedFiles.length,
    unwrittenFilesCount: Math.max(0, (effectivePlan.totalFiles || allPlannedFiles.length) - verifiedCompletedFiles.length),
    destinations: evaluatedDestinations,
    requiresReplan: false,
  };
}

/**
 * Searches directories for resumable builds.
 */
async function listResumableBuilds(searchRoots = []) {
  const roots = Array.isArray(searchRoots) ? searchRoots : [searchRoots];
  const results = [];

  for (const root of roots) {
    if (!root || typeof root !== 'string' || !existsSync(root)) continue;
    const candidatePath = path.join(root, '.archive-state.json');
    if (existsSync(candidatePath)) {
      try {
        const state = await loadState(candidatePath);
        if (state && state.lifecycleStatus !== BUILD_LIFECYCLE_STATUS.COMPLETED && state.lifecycleStatus !== BUILD_LIFECYCLE_STATUS.CLOSED && state.lifecycleStatus !== 'CLOSED') {
          results.push({
            statePath: candidatePath,
            buildId: state.buildId,
            projectId: state.projectId,
            projectName: state.projectName || path.basename(root),
            outputPath: state.outputPath || root,
            lifecycleStatus: state.lifecycleStatus,
            totalFiles: state.totalFiles || 0,
            completedFilesCount: state.completedFilesCount || 0,
            unwrittenFilesCount: state.unwrittenFilesCount || 0,
            updatedAt: state.updatedAt,
          });
        }
      } catch {}
    }
  }

  return results;
}

module.exports = {
  PERSISTENCE_SCHEMA_VERSION,
  BUILD_LIFECYCLE_STATUS,
  RESUME_EVALUATION_STATUS,
  PERSISTENCE_ERROR_CODES,
  serializeCanonicalState,
  deserializeCanonicalState,
  persistState,
  loadState,
  removeState,
  evaluateResumeEligibility,
  listResumableBuilds,
};
