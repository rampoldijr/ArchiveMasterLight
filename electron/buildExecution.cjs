// Physical Build Execution & Media Writing (MB50.09)
//
// Deterministic, auditable physical build execution engine for ArchiveMaster.
// Materializes the authoritative MB50.07 plan onto physical destinations after
// passing mandatory MB50.08 pre-build validation.
//
// FROZEN INVARIANTS HONORED:
//   - Source is 100% READ-ONLY: Never modify, delete, move, rename, or alter source timestamps/metadata.
//   - Mandatory MB50.08 Validation Gate: Zero physical writes if canProceed === false.
//   - No second planner: Executes the authoritative MB50.07 plan deterministically.
//   - Never Split a Day: Preserved across discs and destinations.
//   - Duplicate Exclusion: Excluded duplicates are not physically copied.
//   - Collision Safety: Existing matching content is accepted; conflicting content blocks.
//   - Single Safety Margin: Consumed from destination capacity; never double-applied.
//   - No False Completion: Cannot report complete if any planned file failed or was missing.
//   - English-only messages and logs.

const fs = require('fs/promises');
const { createReadStream, createWriteStream, existsSync, statfsSync, constants: FS_CONSTANTS } = require('fs');
const path = require('path');
const crypto = require('crypto');

const preBuildValidation = require('./preBuildValidation.cjs');
const destinationCapacity = require('./destinationCapacity.cjs');
const destinationManager = require('./destinationManager.cjs');
const { computeSourceFingerprint, computePlanFingerprint, evaluateResume, diffSourceFiles, generateFileId } = require('./buildIdentity.cjs');
const {
  serializeBuildState,
  persistBuildState,
  loadBuildState,
  getPersistentStatePath,
  loadPersistentBuildState,
  reconcileBuildStates,
} = require('./buildState.cjs');
const { decideCopyOutcome } = require('./verifyCopy.cjs');
const { restoreFileTimestamps } = require('./fileMetadata.cjs');
const archiveIndex = require('./archiveIndex.cjs');
const mediaIdentity = require('./mediaIdentity.cjs');
const { finalizeBuild } = require('./buildFinalization.cjs');
const reconcile = require('./reconcile.cjs');
const { getBuildReportFilename } = require('./buildReportName.cjs');
const recoveryEngine = require('./recoveryEngine.cjs');
const { checkLightSourceQuota } = require('./lightQuota.cjs');

const BUILD_ERROR_CODES = Object.freeze({
  PRE_BUILD_VALIDATION_FAILED: 'PRE_BUILD_VALIDATION_FAILED',
  SOURCE_READ_FAILURE: 'SOURCE_READ_FAILURE',
  SOURCE_MODIFIED_AFTER_SCAN: 'SOURCE_MODIFIED_AFTER_SCAN',
  DESTINATION_WRITE_FAILURE: 'DESTINATION_WRITE_FAILURE',
  DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE',
  DESTINATION_CAPACITY_FAILURE: 'DESTINATION_CAPACITY_FAILURE',
  FILE_COLLISION: 'FILE_COLLISION',
  FILE_COPY_FAILURE: 'FILE_COPY_FAILURE',
  FILE_INTEGRITY_FAILURE: 'FILE_INTEGRITY_FAILURE',
  BUILD_CANCELLED: 'BUILD_CANCELLED',
  BUILD_RESUME_MISMATCH: 'BUILD_RESUME_MISMATCH',
  BUILD_STATE_FAILURE: 'BUILD_STATE_FAILURE',
  LIGHT_SOURCE_QUOTA_EXCEEDED: 'LIGHT_SOURCE_QUOTA_EXCEEDED',
});

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || isNaN(bytes) || bytes < 0) return '0 B';
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const val = bytes / Math.pow(k, i);
  return val.toFixed(2) + ' ' + sizes[i];
}

function normalizeDriveRoot(p) {
  if (!p || typeof p !== 'string') return '';
  const trimmed = p.trim();
  if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) {
    return trimmed.slice(0, 2) + path.sep;
  }
  return trimmed.replace(/[\\/]+$/, '');
}

function computeSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function copyFileWithStreams(source, destination) {
  return new Promise((resolve, reject) => {
    const reader = createReadStream(source);
    const writer = createWriteStream(destination);
    reader.on('error', reject);
    writer.on('error', reject);
    writer.on('finish', resolve);
    reader.pipe(writer);
  });
}

async function copyFileAtomically(source, destination, inFlightTracker = null) {
  const tmp = destination + '.part';
  if (inFlightTracker && typeof inFlightTracker.add === 'function') {
    inFlightTracker.add(tmp);
  }
  try {
    await copyFileWithStreams(source, tmp);
    await fs.rename(tmp, destination);
  } catch (err) {
    try {
      if (existsSync(tmp)) {
        await fs.unlink(tmp);
      }
    } catch {}
    throw err;
  } finally {
    if (inFlightTracker && typeof inFlightTracker.delete === 'function') {
      inFlightTracker.delete(tmp);
    }
  }
}

function createCapacityMutex() {
  let lockChain = Promise.resolve();
  const acquire = () => {
    let release;
    const nextLock = new Promise((resolve) => {
      release = resolve;
    });
    const currentWait = lockChain;
    lockChain = lockChain.catch(() => {}).then(() => nextLock);
    return currentWait.then(() => release);
  };
  return { acquire };
}

async function runPool(tasks, concurrency, waitIfPaused, isStopped = null) {
  const safeConcurrency = typeof concurrency === 'number' && Number.isFinite(concurrency) ? concurrency : 4;
  const limit = Math.min(16, Math.max(1, Math.min(safeConcurrency, tasks.length || 1)));
  let index = 0;
  let canceledTasks = 0;
  const isTerminated = () => {
    if (typeof isStopped === 'function') return isStopped();
    if (waitIfPaused && typeof waitIfPaused.isStopped === 'function') return waitIfPaused.isStopped();
    return false;
  };
  const workers = [];
  for (let w = 0; w < limit; w++) {
    workers.push((async () => {
      while (index < tasks.length) {
        if (isTerminated()) break;
        if (typeof waitIfPaused === 'function') {
          const canContinue = await waitIfPaused();
          if (!canContinue || isTerminated()) break;
        }
        if (isTerminated()) break;
        const taskIdx = index;
        index += 1;
        const task = tasks[taskIdx];
        if (task) {
          if (isTerminated()) {
            canceledTasks += 1;
            break;
          }
          const outcome = await task();
          if (outcome && outcome.canceled === true) canceledTasks += 1;
        }
      }
    })());
  }
  await Promise.all(workers);
  // completed = every planned task was consumed AND none was skipped as canceled.
  // A pool stopped by cancel/stop before all tasks ran (or a task that returned
  // canceled) means the current disc is only partially processed and must not be sealed.
  return { completed: canceledTasks === 0 && !isTerminated() && index >= tasks.length };
}

function getStartDiscIndex(plan, options, stateDiscStart) {
  if (plan && Array.isArray(plan.discs)) {
    const labels = plan.discs.map((d) => d.label);
    const fromOptions = typeof options?.discStartIndex === 'number' && options.discStartIndex >= 0
      ? Math.min(options.discStartIndex, labels.length) : 0;
    const fromState = typeof stateDiscStart === 'number' && stateDiscStart >= 0
      ? Math.min(stateDiscStart, labels.length) : 0;
    return Math.max(fromOptions, fromState);
  }
  return 0;
}

/**
 * Executes an archive build given an authoritative MB50.07 plan and options.
 */
async function executeBuild(params) {
  const {
    plan,
    outputPath,
    options = {},
    sourceFolders = [],
    destinations = [],
    projectId = null,
    projectName = null,
    onProgress = () => {},
    onLog = () => {},
    shouldStop = () => false,
    waitIfPaused = async () => true,
  } = params;

  if (!plan || !Array.isArray(plan.discs)) {
    throw new Error('Invalid build plan: plan and plan.discs are required.');
  }

  if (!outputPath || typeof outputPath !== 'string') {
    throw new Error('Invalid build output path.');
  }

  const effectiveOptions = { ...params, ...options };

  // 1. State & Resume Evaluation (Must run BEFORE pre-build validation to restore all destinations, mappings, and state)
  const statePath = options.statePath || params.statePath || path.join(outputPath, '.archive-state.json');
  const continuationStatePath = typeof (options.continuationStatePath || params.continuationStatePath) === 'string' && (options.continuationStatePath || params.continuationStatePath).length > 0
    ? (options.continuationStatePath || params.continuationStatePath)
    : null;

  let copied = new Set();
  let resumed = false;
  let restoredErrors = [];
  let stateDiscStart = 0;
  let stateIndexRoot = null;
  let stateIndexDisc1 = null;
  let buildId = options.buildId || ('build_' + crypto.randomBytes(16).toString('hex'));
  let restoredIgnored = [];
  let restoredDestMapping = {};
  let stateExhausted = [];
  let stateConfiguredDestinations = [];
  let activeFilesState = {};
  let activeVolumesState = {};

  const resolvedBaseName = projectName || options.projectName || path.basename(outputPath);
  const isSessionOnly = !!effectiveOptions.sessionOnly || effectiveOptions.persistenceEnabled === false;
  const activeInFlightParts = new Set();
  const cleanupActiveInFlightParts = async () => {
    for (const tmpPath of activeInFlightParts) {
      try {
        if (existsSync(tmpPath)) {
          await fs.unlink(tmpPath);
        }
      } catch {}
    }
    activeInFlightParts.clear();
  };
  const destinationMapping = { ...restoredDestMapping };
  const discDestinations = {};
  const recordDiscDestination = (discLbl, dest) => {
    if (!discLbl || !dest || typeof dest !== 'string') return;
    if (!discDestinations[discLbl]) discDestinations[discLbl] = new Set();
    discDestinations[discLbl].add(dest);
  };
  for (const [k, v] of Object.entries(destinationMapping)) {
    if (v) recordDiscDestination(k, v);
  }

  if (effectiveOptions.inMemoryContinuation) {
    const imc = effectiveOptions.inMemoryContinuation;
    if (Array.isArray(imc.copiedFiles)) {
      copied = new Set(imc.copiedFiles);
    }
    if (typeof imc.discStartIndex === 'number' && imc.discStartIndex >= 0) {
      stateDiscStart = imc.discStartIndex;
    }
    if (imc.destinationMapping && typeof imc.destinationMapping === 'object') {
      Object.assign(destinationMapping, imc.destinationMapping);
      for (const [k, v] of Object.entries(destinationMapping)) {
        if (v) recordDiscDestination(k, v);
      }
    }
    resumed = true;
  } else if (!options.forceFresh && !isSessionOnly) {
    const hasLocalState = existsSync(statePath);
    const resumeSource = continuationStatePath || (hasLocalState ? statePath : null);
    let state = null;
    if (resumeSource) {
      state = await loadBuildState(resumeSource);
    } else if (options.resumed || options.allowContinuation) {
      const effectiveProjId = projectId || options.projectId;
      if (effectiveProjId) {
        state = await loadPersistentBuildState(effectiveProjId);
      }
    }

    const effectiveProjId = projectId || options.projectId || (state && state.projectId);
    if (state && effectiveProjId) {
      const persistentState = await loadPersistentBuildState(effectiveProjId);
      if (persistentState) {
        const isSameBuild = persistentState.buildId && state.buildId && persistentState.buildId === state.buildId;
        const isSameOutput = persistentState.outputPath && state.outputPath && path.resolve(persistentState.outputPath).toLowerCase() === path.resolve(state.outputPath).toLowerCase();
        const isExplicitContinuation = !!continuationStatePath || !!options.resumed || !!options.allowContinuation;
        if (isExplicitContinuation || (isSameBuild && isSameOutput)) {
          state = reconcileBuildStates(state, persistentState);
        }
      }
    }

    if (state && typeof state === 'object') {
      if (Array.isArray(state.destinations) && state.destinations.length > 0) {
        stateConfiguredDestinations = state.destinations;
      } else if (Array.isArray(state.configuredDestinations) && state.configuredDestinations.length > 0) {
        stateConfiguredDestinations = state.configuredDestinations;
      }
      stateDiscStart = (typeof state.discStartIndex === 'number' && state.discStartIndex >= 0) ? state.discStartIndex : 0;
      stateIndexRoot = typeof state.indexRootPath === 'string' && state.indexRootPath.length > 0 ? state.indexRootPath : null;
      stateIndexDisc1 = typeof state.indexDisc1Path === 'string' && state.indexDisc1Path.length > 0 ? state.indexDisc1Path : null;
      if (Array.isArray(state.ignoredFiles)) restoredIgnored = state.ignoredFiles;
      if (state.destinationMapping && typeof state.destinationMapping === 'object') {
        Object.assign(destinationMapping, state.destinationMapping);
        restoredDestMapping = { ...destinationMapping };
        for (const [k, v] of Object.entries(destinationMapping)) {
          if (v) recordDiscDestination(k, v);
        }
      }
      if (state.discDestinations && typeof state.discDestinations === 'object') {
        for (const [k, arr] of Object.entries(state.discDestinations)) {
          if (Array.isArray(arr)) {
            for (const r of arr) recordDiscDestination(k, r);
          }
        }
      }
      if (Array.isArray(state.exhaustedDestinations)) stateExhausted = state.exhaustedDestinations;

      const isPathChanged = state.outputPath && path.resolve(state.outputPath).toLowerCase() !== path.resolve(outputPath).toLowerCase();
      const allowOutputPathChange = !!continuationStatePath || !!options.allowOutputPathChange || (isPathChanged && (state.paused === true || state.status === 'PAUSED' || state.status === 'needs-new-destination' || (Array.isArray(state.copied) && state.copied.length > 0)));

      const verdict = evaluateResume({
        state,
        outputPath,
        requestedPlan: plan,
        expectedProjectId: projectId,
        allowOutputPathChange,
      });

      if (!verdict.allowed) {
        const err = new Error('Cannot resume previous build: ' + verdict.reason);
        err.code = BUILD_ERROR_CODES.BUILD_RESUME_MISMATCH;
        throw err;
      }

      if (state.plan) {
        // Reconcile physical disk reality with persisted state
        const reconstructed = await recoveryEngine.reconstructExecutionState({
          plan,
          persistedState: state,
          destinationMapping,
      discDestinations: Object.fromEntries(
        Object.entries(discDestinations).map(([k, set]) => [k, Array.from(set)])
      ),
          outputPath,
          projectName: resolvedBaseName,
          options: { checkHashes: !!effectiveOptions.verifyAfterCopy },
        });

        activeFilesState = reconstructed.files || {};
        activeVolumesState = reconstructed.volumes || {};
        if (activeFilesState && typeof activeFilesState === 'object') {
          for (const rec of Object.values(activeFilesState)) {
            if (rec && rec.destinationRoot && rec.writtenToDiscIndex) {
              const dLbl = `DISC_${String(rec.writtenToDiscIndex).padStart(3, '0')}`;
              recordDiscDestination(dLbl, rec.destinationRoot);
            }
          }
        }
        copied = new Set(reconstructed.copied || []);
        resumed = true;
        buildId = options.buildId || state.buildId || buildId;
        restoredErrors = Array.isArray(state.errors) ? [...state.errors] : [];
        const delta = recoveryEngine.generateDeltaPlan({ plan, executionState: reconstructed });
        // DEFECT-002: the persisted discStartIndex may have been advanced past a disc that
        // was only partially copied when the run was interrupted. The reconciled, physical
        // per-file ledger (delta) is authoritative for the NEXT disc to process. A stale
        // counter must never seal a disc that still has unresolved planned files.
        if (delta.discStartIndex >= 0) {
          stateDiscStart = delta.discStartIndex;
        }
      }
    }
  }

  if (!resumed) {
    resumed = Boolean(
      options.resumed ||
      (typeof options.discStartIndex === 'number' && options.discStartIndex > 0) ||
      stateDiscStart > 0
    );
  }

  // 2. Canonical Destination Pool Reconciliation & Authoritative Exhaustion Lock
  const rawProvidedDests = (Array.isArray(destinations) && destinations.length > 0)
    ? destinations
    : (Array.isArray(options.destinations) && options.destinations.length > 0
      ? options.destinations
      : (Array.isArray(plan.destinationAllocations) && plan.destinationAllocations.length > 0
        ? plan.destinationAllocations
        : (Array.isArray(plan.destinations) && plan.destinations.length > 0
          ? plan.destinations
          : [{ path: outputPath }])));

  // Reconcile provided UI destinations with persisted state and destinationMapping
  const configuredDests = [];
  const seenNormPaths = new Set();

  const addDestCandidate = (d, fallbackId) => {
    if (!d) return;
    const p = typeof d === 'string' ? d : (d.path || d.destinationPath || '');
    if (!p || typeof p !== 'string' || !p.trim()) return;
    const cleanPath = p.trim();
    const norm = normalizeDriveRoot(cleanPath).toLowerCase();
    if (seenNormPaths.has(norm)) {
      const existing = configuredDests.find((ed) => normalizeDriveRoot(ed.path || ed.destinationPath || '').toLowerCase() === norm);
      if (existing && typeof d === 'object') {
        if (!existing.id && (d.id || d.destinationId)) existing.id = d.id || d.destinationId;
        if (d.totalBytes && !existing.totalBytes) existing.totalBytes = d.totalBytes;
        if (d.customSizeBytes && !existing.customSizeBytes) existing.customSizeBytes = d.customSizeBytes;
      }
      return;
    }
    seenNormPaths.add(norm);
    if (typeof d === 'string') {
      configuredDests.push({ id: fallbackId || `dest_${configuredDests.length}`, path: cleanPath, status: 'validated' });
    } else {
      configuredDests.push({
        ...d,
        id: d.id || d.destinationId || fallbackId || `dest_${configuredDests.length}`,
        path: cleanPath,
      });
    }
  };

  // 1. Maintain caller/UI priority order
  for (let i = 0; i < rawProvidedDests.length; i++) {
    addDestCandidate(rawProvidedDests[i], `dest_${i}`);
  }

  // 2. Preserve persisted destinations from previous sessions
  if (Array.isArray(stateConfiguredDestinations)) {
    for (let i = 0; i < stateConfiguredDestinations.length; i++) {
      addDestCandidate(stateConfiguredDestinations[i], `dest_restored_${i}`);
    }
  }

  // 3. Ensure any valid destination from destinationMapping is part of the configured pool
  if (destinationMapping && typeof destinationMapping === 'object') {
    let mapIdx = 0;
    for (const mappedPath of Object.values(destinationMapping)) {
      if (mappedPath && typeof mappedPath === 'string') {
        addDestCandidate(mappedPath, `dest_mapped_${mapIdx++}`);
      }
    }
  }

  const configuredPaths = configuredDests
    .map((d) => (d ? (d.path || d.destinationPath) : ''))
    .filter(Boolean)
    .map(normalizeDriveRoot);

  // Authoritative exhausted destinations set (AM-GEMINI-003):
  // Once a destination is determined exhausted for the current project, it is permanently
  // locked and excluded from future write selection, surviving restarts and capacity refreshes.
  const exhaustedDestinations = new Set([
    ...stateExhausted,
    ...(Array.isArray(options.exhaustedDestinations) ? options.exhaustedDestinations : []),
    ...(Array.isArray(destinations) ? destinations.filter((d) => d && (d.status === 'exhausted' || d.status === 'EXHAUSTED')).map((d) => d.path || d.destinationPath) : []),
    ...(Array.isArray(options.destinations) ? options.destinations.filter((d) => d && (d.status === 'exhausted' || d.status === 'EXHAUSTED')).map((d) => d.path || d.destinationPath) : []),
  ].filter(Boolean).map(normalizeDriveRoot));

  const isExhausted = (p) => {
    if (!p) return false;
    const norm = normalizeDriveRoot(p).toLowerCase();
    for (const exh of exhaustedDestinations) {
      const normExh = normalizeDriveRoot(exh).toLowerCase();
      if (norm === normExh || norm.startsWith(normExh + path.sep) || normExh.startsWith(norm + path.sep)) {
        return true;
      }
    }
    return false;
  };

  // Light edition: strictly enforce the 250 GB source data quota limit before any validation or disk mutation
  if (isSessionOnly) {
    const quotaCheck = checkLightSourceQuota(plan);
    if (quotaCheck.exceeded) {
      const quotaErr = new Error('LIGHT_SOURCE_QUOTA_EXCEEDED: Source data exceeds 250 GB limit for Light edition.');
      quotaErr.code = BUILD_ERROR_CODES.LIGHT_SOURCE_QUOTA_EXCEEDED;
      quotaErr.totalBytes = quotaCheck.totalBytes;
      quotaErr.quotaBytes = quotaCheck.quotaBytes;
      throw quotaErr;
    }
  }

  // 3. MANDATORY BUILD GATE: MB50.08 Pre-Build Validation
  // Evaluated against reconciled configured destinations, authoritative exhaustion locks, and current disc startIndex.
  const validation = await preBuildValidation.validatePreBuild({
    plan: {
      ...plan,
      discStartIndex: stateDiscStart,
    },
    sourceFolders: (Array.isArray(sourceFolders) && sourceFolders.length > 0)
      ? sourceFolders
      : (effectiveOptions.sourceFolders || effectiveOptions.sources || (Array.isArray(plan?.options?.sourceRoots) ? plan.options.sourceRoots : [])),
    destinations: configuredDests,
    exhaustedDestinations: Array.from(exhaustedDestinations),
    projectId,
    safetyMarginPercent: destinationManager.safeMargin(effectiveOptions.destinationCapacity?.safetyMarginPercent ?? effectiveOptions.safetyMargin),
    customSizeBytes: effectiveOptions.customSizeBytes,
    checkHashes: effectiveOptions.verifyAfterCopy,
    isLightEdition: isSessionOnly || !!effectiveOptions.isLightEdition,
    sessionOnly: isSessionOnly,
  });

  const blockingCount = validation.summary?.blockingCount ?? validation.conflicts?.filter((c) => c.severity === 'BLOCKING').length ?? 0;
  if (!validation.canProceed || !validation.valid || blockingCount > 0) {
    const blockingConflicts = validation.conflicts.filter((c) => c.severity === 'BLOCKING');
    const msg = blockingConflicts.map((c) => '[' + c.category.toUpperCase() + '] ' + c.message).join('; ');
    const err = new Error('Pre-build validation failed (' + blockingCount + ' blocking conflict(s)): ' + msg);
    err.code = BUILD_ERROR_CODES.PRE_BUILD_VALIDATION_FAILED;
    err.validationResult = validation;
    throw err;
  }

  // 3. Destination Directory Preparation
  await fs.mkdir(outputPath, { recursive: true });

  const plannedDiscsFilesCount = (plan.discs || []).reduce((acc, d) => acc + (Array.isArray(d.files) ? d.files.length : 0), 0);
  const totalFiles = plannedDiscsFilesCount > 0 ? plannedDiscsFilesCount : (plan.totalFiles || 0);
  const totalBytes = typeof plan.totalBytes === 'number' && plan.totalBytes > 0
    ? plan.totalBytes
    : (plan.discs || []).reduce((acc, d) => acc + (d.files || []).reduce((fAcc, f) => fAcc + (f.sizeBytes || 0), 0), 0);

  const sourceFingerprint = computeSourceFingerprint(plan);
  const planFingerprint = computePlanFingerprint(plan);

  const errors = [...restoredErrors];
  const discLabels = [];
  const ignoredFiles = [...restoredIgnored, ...(Array.isArray(options.ignoredFiles) ? options.ignoredFiles : [])];
  const ignoredSet = new Set(ignoredFiles.map((f) => f.sourcePath || f.path || f.name));

  let cumulativeCopied = resumed ? copied.size : 0;
  let sessionCopied = 0;
  let writtenDiscCount = stateDiscStart;

  let cumulativeBytesCopied = 0;
  if (resumed && copied.size > 0) {
    for (const d of (plan.discs || [])) {
      for (const f of (d.files || [])) {
        const discFolderName = d.label ? (resolvedBaseName + ' - ' + d.label) : d.label;
        const sanitizedRelative = (f.destPath || f.name).split(/[\\/]+/).filter((p) => p && p !== '.' && p !== '..');
        const relativeInDisc = path.join(discFolderName, ...sanitizedRelative);
        const isCopied = Array.from(copied).some((p) => {
          const normP = path.resolve(p).toLowerCase();
          return normP.endsWith(path.sep + relativeInDisc.toLowerCase()) || normP.endsWith(relativeInDisc.toLowerCase());
        });
        if (isCopied) {
          cumulativeBytesCopied += (f.sizeBytes || 0);
        }
      }
    }
  }

  let sessionBytesCopied = 0;
  const speedSamples = [{ time: Date.now(), bytes: 0 }];
  let smoothedBytesPerSec = null;
  let lastValidTelemetry = { bytesPerSec: 0, copySpeed: null, etaSeconds: null };

  const getThroughputTelemetry = (currentStatus = 'running') => {
    if (currentStatus === 'paused' || currentStatus === 'canceled' || currentStatus === 'needs-new-destination') {
      return { bytesPerSec: 0, copySpeed: null, etaSeconds: null };
    }
    if (currentStatus === 'complete' || currentStatus === 'completed-with-exclusions') {
      return { bytesPerSec: 0, copySpeed: null, etaSeconds: 0 };
    }
    const now = Date.now();
    while (speedSamples.length > 1 && now - speedSamples[0].time > 5000) {
      speedSamples.shift();
    }
    if (speedSamples.length >= 2) {
      const oldest = speedSamples[0];
      const elapsedSec = (now - oldest.time) / 1000;
      if (elapsedSec > 0.2) {
        const deltaBytes = sessionBytesCopied - oldest.bytes;
        const instantaneousSpeed = Math.max(0, Math.round(deltaBytes / elapsedSec));
        if (instantaneousSpeed > 0) {
          if (smoothedBytesPerSec === null) {
            smoothedBytesPerSec = instantaneousSpeed;
          } else {
            smoothedBytesPerSec = Math.round(0.35 * instantaneousSpeed + (1 - 0.35) * smoothedBytesPerSec);
          }
          const bytesPerSec = smoothedBytesPerSec;
          const copySpeed = formatBytes(bytesPerSec) + '/s';
          const remainingBytes = Math.max(0, totalBytes - cumulativeBytesCopied);
          const etaSeconds = Math.round(remainingBytes / bytesPerSec);
          lastValidTelemetry = { bytesPerSec, copySpeed, etaSeconds };
          return lastValidTelemetry;
        }
      }
    }
    if (lastValidTelemetry.copySpeed && speedSamples.length > 0 && (now - speedSamples[speedSamples.length - 1].time < 3000)) {
      return lastValidTelemetry;
    }
    return { bytesPerSec: 0, copySpeed: null, etaSeconds: null };
  };

  let currentDiscDestRoot = outputPath;

  const writeState = async (extra = {}) => {
    if (isSessionOnly) {
      return;
    }
    // DEFECT-002 invariant (D): persisted status must be file-ledger authoritative. A build
    // is COMPLETED only when every planned file is accounted for AND no errors remain AND all
    // discs were reached. A stale disc counter or an explicit COMPLETED request may NEVER
    // mark an incomplete physical result as completed.
    const accountedFiles = copied.size + ignoredFiles.length;
    const ledgerComplete = accountedFiles >= totalFiles && errors.length === 0;
    const allDiscsReached = writtenDiscCount >= plan.discs.length;
    let persistedStatus;
    if (extra.status) {
      persistedStatus = extra.status;
      if (!ledgerComplete && (persistedStatus === 'COMPLETED' || persistedStatus === 'COMPLETED_WITH_EXCLUSIONS')) {
        persistedStatus = errors.length > 0 ? 'ERROR' : 'PAUSED';
      }
    } else if (allDiscsReached && ledgerComplete) {
      persistedStatus = ignoredFiles.length > 0 ? 'COMPLETED_WITH_EXCLUSIONS' : 'COMPLETED';
    } else {
      persistedStatus = errors.length > 0 ? 'ERROR' : 'PAUSED';
    }
    const payload = JSON.stringify(serializeBuildState({
      buildId,
      outputPath,
      projectId,
      projectName: resolvedBaseName,
      plan,
      copied,
      files: activeFilesState,
      volumes: activeVolumesState,
      errors,
      paused: typeof options.paused === 'boolean' ? options.paused : (writtenDiscCount < plan.discs.length),
      status: persistedStatus,
      ignoredFiles,
      destinations: configuredDests.map((d) => {
        const p = d ? (d.path || d.destinationPath) : '';
        const exh = isExhausted(p);
        return {
          ...d,
          status: exh ? 'exhausted' : (d.status || 'validated'),
          usableBytes: exh ? 0 : d.usableBytes,
        };
      }),
      destinationMapping,
      discDestinations: Object.fromEntries(
        Object.entries(discDestinations).map(([k, set]) => [k, Array.from(set)])
      ),
      exhaustedDestinations: Array.from(exhaustedDestinations),
      currentDestinationIndex: Math.max(0, configuredPaths.findIndex((p) => !isExhausted(p))),
      largeFileIntervention: extra.largeFileIntervention || null,
      sourceFingerprint,
      planFingerprint,
      discStartIndex: writtenDiscCount,
      indexRootPath: options.indexRootPath || stateIndexRoot || outputPath,
      indexDisc1Path: options.indexDisc1Path || stateIndexDisc1,
    }));

    try {
      await persistBuildState({ statePath, content: payload });
    } catch {}

    if (currentDiscDestRoot && path.resolve(currentDiscDestRoot).toLowerCase() !== path.resolve(outputPath).toLowerCase()) {
      try {
        const altStatePath = path.join(currentDiscDestRoot, '.archive-state.json');
        await persistBuildState({ statePath: altStatePath, content: payload });
      } catch {}
    }

    const effectiveProjId = projectId || options.projectId;
    if (effectiveProjId) {
      try {
        const persistentPath = getPersistentStatePath(effectiveProjId);
        if (persistentPath) {
          await persistBuildState({ statePath: persistentPath, content: payload });
        }
      } catch {}
    }
  };

  if (typeof options.onRegisterWriter === 'function') {
    options.onRegisterWriter(writeState);
  }

  onLog({
    type: resumed ? 'build-resumed' : 'build-started',
    severity: 'info',
    message: resumed ? ('Build resumed (' + copied.size + ' files already copied).') : ('Build started (' + plan.discs.length + ' discs, ' + totalFiles + ' files).'),
    meta: { buildId, resumed, discs: plan.discs.length, totalFiles },
  });

  onProgress({
    status: 'running',
    percent: totalFiles > 0 ? Math.min(99, Math.round((cumulativeCopied / totalFiles) * 100)) : 0,
    currentStepName: resumed ? 'Resuming build' : 'Preparing',
    currentDisc: plan.discs[getStartDiscIndex(plan, options, stateDiscStart)] ? plan.discs[getStartDiscIndex(plan, options, stateDiscStart)].label : '',
    filesCopied: cumulativeCopied,
    totalFiles,
    bytesCopied: cumulativeBytesCopied,
    totalBytes,
    copySpeed: null,
    bytesPerSec: 0,
    etaSeconds: null,
    resumed,
    skippedCount: resumed ? copied.size : 0,
  });

  // Helper to inspect destination capacity (supporting deterministic test maps)
  const inspectDest = async (destPath, opts) => {
    if (effectiveOptions._destinationCapacityMap) {
      const norm = path.resolve(destPath).toLowerCase();
      for (const [k, v] of Object.entries(effectiveOptions._destinationCapacityMap)) {
        if (path.resolve(k).toLowerCase() === norm) {
          const customSizeBytes = Number.isFinite(v.customSizeBytes) && v.customSizeBytes > 0 ? Math.round(v.customSizeBytes) : null;
          const marginPercent = Number.isFinite(opts && opts.safetyMarginPercent)
            ? Math.min(100, Math.max(0, opts.safetyMarginPercent))
            : (Number.isFinite(v.safetyMarginPercent) ? v.safetyMarginPercent : 5);
          const freeBytes = typeof v.freeBytes === 'number' ? v.freeBytes : (v.totalBytes || 0);
          const totalBytes = typeof v.totalBytes === 'number' ? v.totalBytes : freeBytes;
          const planningTotal = customSizeBytes ? Math.min(freeBytes, customSizeBytes) : freeBytes;
          const reservedBytes = Math.ceil(planningTotal * (marginPercent / 100));
          const usableBytes = Math.max(0, planningTotal - reservedBytes);
          return {
            ok: true,
            totalBytes,
            freeBytes,
            reservedBytes,
            safeUsableBytes: usableBytes,
            usableBytes,
            customSizeBytes,
            safetyMarginPercent: marginPercent,
          };
        }
      }
    }
    return destinationCapacity.inspectDestination(destPath, opts);
  };

  // Helper to inspect maximum available capacity across all configured destinations
  const getLargestAvailableCapacity = async (capacityOpts) => {
    let maxSafe = 0;
    for (const p of configuredPaths) {
      try {
        const insp = await inspectDest(p, capacityOpts);
        if (insp.ok && insp.safeUsableBytes > maxSafe) {
          maxSafe = insp.safeUsableBytes;
        }
      } catch {}
    }
    return maxSafe;
  };

  const sessionWrittenBytesByDest = {};
  const isSimulationMode = Boolean(
    (options && typeof options._writtenBytesByDest === 'object') ||
    (params && typeof params._writtenBytesByDest === 'object') ||
    (effectiveOptions && typeof effectiveOptions._destinationCapacityMap === 'object') ||
    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES
  );

  const getWrittenBytesForDest = (destPath) => {
    const norm = path.resolve(destPath).toLowerCase();
    if (isSimulationMode) {
      const writtenMap = (options && typeof options._writtenBytesByDest === 'object')
        ? options._writtenBytesByDest
        : (params && typeof params._writtenBytesByDest === 'object' ? params._writtenBytesByDest : null);
      if (writtenMap) {
        let sum = 0;
        for (const [k, v] of Object.entries(writtenMap)) {
          const normK = path.resolve(k).toLowerCase();
          if (normK === norm || normK.startsWith(norm + path.sep) || norm.startsWith(normK + path.sep)) {
            sum += Number(v) || 0;
          }
        }
        return sum;
      }
      return sessionWrittenBytesByDest[norm] || 0;
    }
    // REAL mode: physical free space (fs.statfs) already reflects every byte
    // written this session, so a session ledger must NOT be subtracted again.
    // Doing so double-deducts the same bytes and causes premature destination
    // exhaustion (available = safeUsable − sessionWritten). Only the
    // simulation ledger (mocked static free space) above is subtracted.
    return 0;
  };

  // In-flight bytes reservation for concurrent workers (Scenario H & Section 4.5 & N-3)
  const inFlightBytesByDest = new Map();

  const getInFlightBytes = (destPath) => {
    if (!destPath) return 0;
    const norm = normalizeDriveRoot(destPath).toLowerCase();
    let total = 0;
    for (const [key, bytes] of inFlightBytesByDest.entries()) {
      if (key === norm || key.startsWith(norm + path.sep) || norm.startsWith(key + path.sep)) {
        total += bytes;
      }
    }
    return total;
  };

  const reserveInFlightBytes = (destPath, bytes) => {
    if (!destPath || !bytes || bytes <= 0) return;
    const norm = normalizeDriveRoot(destPath).toLowerCase();
    inFlightBytesByDest.set(norm, (inFlightBytesByDest.get(norm) || 0) + bytes);
    if (typeof effectiveOptions._onInFlightChange === 'function') {
      try {
        effectiveOptions._onInFlightChange({
          action: 'reserve',
          destPath,
          bytes,
          inFlightForDest: getInFlightBytes(destPath),
          snapshot: new Map(inFlightBytesByDest),
        });
      } catch {}
    }
  };

  const releaseInFlightBytes = (destPath, bytes) => {
    if (!destPath || !bytes || bytes <= 0) return;
    const norm = normalizeDriveRoot(destPath).toLowerCase();
    const current = inFlightBytesByDest.get(norm) || 0;
    const updated = Math.max(0, current - bytes);
    if (updated === 0) {
      inFlightBytesByDest.delete(norm);
    } else {
      inFlightBytesByDest.set(norm, updated);
    }
    if (typeof effectiveOptions._onInFlightChange === 'function') {
      try {
        effectiveOptions._onInFlightChange({
          action: 'release',
          destPath,
          bytes,
          inFlightForDest: getInFlightBytes(destPath),
          snapshot: new Map(inFlightBytesByDest),
        });
      } catch {}
    }
  };

  if (effectiveOptions && typeof effectiveOptions._inFlightRef === 'object' && effectiveOptions._inFlightRef !== null) {
    effectiveOptions._inFlightRef.getInFlightBytes = getInFlightBytes;
    effectiveOptions._inFlightRef.getSnapshot = () => new Map(inFlightBytesByDest);
  }

  // FIFO mutex to guarantee atomic capacity evaluation and in-flight reservation across concurrent workers
  const capacityMutex = createCapacityMutex();
  const acquireCapacityLock = () => {
    if (typeof effectiveOptions._onCapacityLockAcquiring === 'function') {
      try { effectiveOptions._onCapacityLockAcquiring(); } catch {}
    }
    return capacityMutex.acquire().then((release) => {
      if (typeof effectiveOptions._onCapacityLockAcquired === 'function') {
        try { effectiveOptions._onCapacityLockAcquired(); } catch {}
      }
      return release;
    });
  };

  const isStopped = () => (typeof shouldStop === 'function' && shouldStop({ writtenDiscCount, cumulativeCopied })) || (typeof options.shouldStop === 'function' && options.shouldStop({ writtenDiscCount, cumulativeCopied }));

  // DEFECT-002 helpers: a disc may only be treated as sealed/skipped when every one of its
  // planned files is accounted for (physically verified, explicitly ignored, or recorded as
  // an error). A partially copied disc interrupted mid-run must remain eligible for resume.
  const sanitizeRelParts = (file) => (file && (file.destPath || file.name || '')).split(/[\\/]+/).filter((p) => p && p !== '.' && p !== '..');

  const isFileLedgered = (file, discLabel) => {
    if (!file) return false;
    if (ignoredSet.has(file.path) || ignoredSet.has(file.name)) return true;
    const fileId = file.fileId || generateFileId(file);
    const rec = activeFilesState[fileId];
    if (rec) {
      if (rec.state === 'VERIFIED' || rec.state === 'DESTINATION_UNAVAILABLE') return true;
      if (rec.state === 'MISSING_SOURCE' || rec.state === 'FAILED') return true;
      return false;
    }
    const srcNorm = path.resolve(file.path).toLowerCase();
    if (errors.some((e) => e && path.resolve(e.file || '').toLowerCase() === srcNorm)) return true;
    const parts = sanitizeRelParts(file);
    if (parts.length === 0) return false;
    const discFolderName = discLabel ? (resolvedBaseName + ' - ' + discLabel) : discLabel;
    const relativeInDisc = path.join(discFolderName, ...parts).toLowerCase();
    return Array.from(copied).some((p) => path.resolve(p).toLowerCase().endsWith(path.sep + relativeInDisc));
  };

  const isDiscFullyAccounted = (disc) => {
    const files = Array.isArray(disc && disc.files) ? disc.files : [];
    if (files.length === 0) return true;
    for (const file of files) {
      if (!isFileLedgered(file, disc.label)) return false;
    }
    return true;
  };

  const copyOne = async (file, initialDiscPath, discLabel, discDestRootRef) => {
    if (isStopped()) {
      return { skipped: true, canceled: true };
    }
    if (typeof waitIfPaused === 'function') {
      const canContinue = await waitIfPaused();
      if (!canContinue || isStopped()) {
        return { skipped: true, canceled: true };
      }
    }
    if (isStopped()) {
      return { skipped: true, canceled: true };
    }
    if (ignoredSet.has(file.path) || ignoredSet.has(file.name)) {
      return { skipped: true, ignored: true };
    }

    // Verify source exists and is intact (Read-Only Safety)
    let srcStat;
    try {
      srcStat = await fs.stat(file.path);
    } catch (err) {
      const msg = 'Source file missing or inaccessible: ' + file.path;
      errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.SOURCE_READ_FAILURE });
      onProgress({ status: 'running', warning: msg, currentDisc: discLabel });
      return { failed: true, code: BUILD_ERROR_CODES.SOURCE_READ_FAILURE };
    }

    if (typeof file.sizeBytes === 'number' && srcStat.size !== file.sizeBytes) {
      const msg = 'Source file modified after scan: ' + file.path + ' (size ' + srcStat.size + ' vs ' + file.sizeBytes + ' planned)';
      errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.SOURCE_MODIFIED_AFTER_SCAN });
      onProgress({ status: 'running', warning: msg, currentDisc: discLabel });
      return { failed: true, code: BUILD_ERROR_CODES.SOURCE_MODIFIED_AFTER_SCAN };
    }

    // Check if this file was already copied and verified in a prior destination or session
    const fileId = file.fileId || generateFileId(file);
    if (activeFilesState[fileId] && (activeFilesState[fileId].state === 'VERIFIED' || activeFilesState[fileId].state === 'DESTINATION_UNAVAILABLE')) {
      return { skipped: true, alreadyCopied: true };
    }

    const sanitizedRelative = (file.destPath || file.name)
      .split(/[\\/]+/)
      .filter((part) => part && part !== '.' && part !== '..');

    const discFolderName = discLabel ? (resolvedBaseName + ' - ' + discLabel) : discLabel;
    const relativeInDisc = path.join(discFolderName, ...sanitizedRelative);
    const alreadyCopied = Array.from(copied).some((p) => {
      const normP = path.resolve(p).toLowerCase();
      if (normP.endsWith(path.sep + relativeInDisc.toLowerCase()) || normP.endsWith(sanitizedRelative.join(path.sep).toLowerCase())) {
        return true;
      }
      return false;
    });

    if (alreadyCopied) {
      return { skipped: true, alreadyCopied: true };
    }

    let curDest = (discDestRootRef && discDestRootRef.path) ? discDestRootRef.path : outputPath;
    let normCurDest = path.resolve(curDest).toLowerCase();

    let targetRoot = null;
    let targetDiscPath = null;
    let targetFile = null;
    let targetDir = null;
    let reservedTargetDest = null;
    let reservedBytes = 0;

    // Critical section: authoritative effective destination resolution, capacity evaluation,
    // dynamic redirection, collision/idempotency check, and in-flight reservation
    const releaseCapacityLock = await acquireCapacityLock();
    try {
      // Re-read authoritative root under lock in case a preceding task redirected
      curDest = (discDestRootRef && discDestRootRef.path) ? discDestRootRef.path : outputPath;
      normCurDest = path.resolve(curDest).toLowerCase();

      // Per-file capacity evaluation (Large File Handling & dynamic redirection)
      if (effectiveOptions.checkCapacity !== false && discDestRootRef) {
        const capacityOpts = {
          safetyMarginPercent: destinationManager.safeMargin(effectiveOptions.destinationCapacity?.safetyMarginPercent ?? effectiveOptions.safetyMargin),
        };
        let curInsp = await inspectDest(curDest, capacityOpts);
        let curSafe = curInsp.ok ? curInsp.safeUsableBytes : 0;
        let curSimulated = getWrittenBytesForDest(curDest);
        let curInFlight = getInFlightBytes(curDest);
        let curAvailable = Math.max(0, curSafe - curSimulated - curInFlight);

        if (curAvailable <= 0) {
          exhaustedDestinations.add(normalizeDriveRoot(curDest));
        }

        if (curAvailable <= 0 || file.sizeBytes > curAvailable) {
          let foundCompatible = false;
          let bestCandidate = null;

          for (const candPath of configuredPaths) {
            if (path.resolve(candPath).toLowerCase() === normCurDest) continue;
            if (isExhausted(candPath)) continue;
            try {
              const candInsp = await inspectDest(candPath, capacityOpts);
              const candSafe = candInsp.ok ? candInsp.safeUsableBytes : 0;
              const candSimulated = getWrittenBytesForDest(candPath);
              const candInFlight = getInFlightBytes(candPath);
              const candAvailable = Math.max(0, candSafe - candSimulated - candInFlight);
              if (candSafe > 0 && candAvailable >= file.sizeBytes) {
                foundCompatible = true;
                bestCandidate = candPath;
                break;
              }
            } catch {}
          }

          if (foundCompatible && bestCandidate) {
            discDestRootRef.path = bestCandidate;
            destinationMapping[discLabel] = bestCandidate;
            recordDiscDestination(discLabel, bestCandidate);
            currentDiscDestRoot = bestCandidate;
            curDest = bestCandidate;
            normCurDest = path.resolve(bestCandidate).toLowerCase();

            onLog({
              type: 'file-destination-routed',
              severity: 'info',
              message: 'File "' + file.name + '" (' + formatBytes(file.sizeBytes) + ') routed automatically to ' + bestCandidate + '.',
              meta: { fileName: file.name, destinationPath: bestCandidate },
            });
          } else {
            // No configured destination can hold this individual file -> LARGE FILE INTERVENTION / CAPACITY CHECK
            const largestAvailable = await getLargestAvailableCapacity(capacityOpts);
            const additionalRequired = Math.max(0, file.sizeBytes - largestAvailable);

            const onLargeFileFn = typeof options.onLargeFile === 'function' ? options.onLargeFile : (typeof effectiveOptions.onLargeFile === 'function' ? effectiveOptions.onLargeFile : null);
            if (onLargeFileFn) {
              const decision = await onLargeFileFn({
                file,
                discLabel,
                largestAvailable,
                additionalRequired,
                discDestRoot: curDest,
              });

              if (decision === 'ignore' || (typeof decision === 'object' && decision.action === 'ignore')) {
                const rec = {
                  name: file.name,
                  sourcePath: file.path,
                  sizeBytes: file.sizeBytes,
                  sha256: file.sha256 || null,
                  discLabel,
                  reason: 'FILE_TOO_LARGE_FOR_AVAILABLE_DESTINATIONS',
                  userDecision: 'ignored',
                  timestamp: new Date().toISOString(),
                  projectId,
                };
                ignoredFiles.push(rec);
                ignoredSet.add(file.path);
                await writeState().catch(() => {});
                onLog({
                  type: 'file-ignored',
                  severity: 'warn',
                  message: 'File "' + file.name + '" ignored by user and recorded as excluded.',
                  meta: rec,
                });
                return { skipped: true, ignored: true };
              }
            }

            // Mark current destination exhausted when file does not fit and is not ignored
            exhaustedDestinations.add(normalizeDriveRoot(curDest));

            // Pause and persist intervention state
            await writeState({
              largeFileIntervention: {
                name: file.name,
                sourcePath: file.path,
                sizeBytes: file.sizeBytes,
                largestAvailable,
                additionalRequired,
                discLabel,
              },
            }).catch(() => {});

            await writeState().catch(() => {});
            const lfMsg = 'File "' + file.name + '" (' + formatBytes(file.sizeBytes) + ') exceeds usable capacity on all configured destinations.';
            const lfPayload = {
              name: file.name,
              sourcePath: file.path,
              fileSize: file.sizeBytes,
              sizeBytes: file.sizeBytes,
              formattedSize: formatBytes(file.sizeBytes),
              largestAvailable,
              formattedLargestAvailable: formatBytes(largestAvailable),
              additionalRequired,
              formattedAdditionalRequired: formatBytes(additionalRequired),
              discLabel,
            };
            onProgress({
              status: 'needs-new-destination',
              message: lfMsg,
              discs: [...discLabels],
              filesCopied: cumulativeCopied,
              totalFiles,
              needsNewDestination: true,
              largeFile: lfPayload,
              discLabel,
              destinationLimitReached: true,
              exhaustedDestinations: Array.from(exhaustedDestinations),
              code: BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE,
            });

            const err = new Error(lfMsg);
            err.code = BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE;
            err.discLabel = discLabel;
            err.largeFile = lfPayload;
            err.needsNewDestination = true;
            err.exhaustedDestinations = Array.from(exhaustedDestinations);
            throw err;
          }
        }
      }

      // Authoritative effective target paths constructed strictly from resolved curDest
      targetRoot = curDest;
      targetDiscPath = path.join(curDest, discFolderName);
      targetFile = path.join(targetDiscPath, ...sanitizedRelative);
      targetDir = path.dirname(targetFile);

      // Path traversal security check
      const resolvedDestFile = path.resolve(targetFile);
      const resolvedTargetDiscPath = path.resolve(targetDiscPath);
      if (!resolvedDestFile.startsWith(resolvedTargetDiscPath)) {
        const msg = 'Destination path escapes disc root: ' + targetFile;
        errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE });
        return { failed: true, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE };
      }

      // Safe Collision & Idempotency Evaluation on the authoritative targetFile
      if (existsSync(targetFile)) {
        try {
          const destStat = await fs.stat(targetFile);
          if (destStat.size === file.sizeBytes) {
            let matching = true;
            if (file.sha256) {
              const destHash = await computeSha256(targetFile);
              if (destHash.toLowerCase() !== file.sha256.toLowerCase()) {
                matching = false;
              }
            }
            if (matching) {
              activeFilesState[fileId] = {
                fileId,
                sourcePath: file.path,
                sourceRelPath: file.relPath || file.sourceRelPath || file.path || '',
                destinationRelPath: file.destPath || file.name,
                sizeBytes: typeof file.sizeBytes === 'number' ? file.sizeBytes : 0,
                state: 'VERIFIED',
                copiedBytes: typeof file.sizeBytes === 'number' ? file.sizeBytes : 0,
                sha256: file.sha256 || null,
                writtenToDiscIndex: parseInt(String(discLabel).replace(/\D/g, ''), 10) || 1,
                completedAt: new Date(destStat.mtimeMs).toISOString(),
                destinationRoot: targetRoot,
              };
              recordDiscDestination(discLabel, targetRoot);
              if (!copied.has(targetFile)) {
                copied.add(targetFile);
                cumulativeCopied += 1;
                cumulativeBytesCopied += (typeof file.sizeBytes === 'number' ? file.sizeBytes : 0);
              }
              return { skipped: true, existingMatch: true };
            }
          }
          // Size or hash differs: BLOCKING collision!
          const msg = 'Destination file already exists with different content: ' + targetFile;
          errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.FILE_COLLISION });
          onProgress({ status: 'running', warning: msg, currentDisc: discLabel });
          return { failed: true, code: BUILD_ERROR_CODES.FILE_COLLISION };
        } catch (e) {
          const msg = 'Failed to inspect existing destination file: ' + targetFile;
          errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.FILE_COLLISION });
          return { failed: true, code: BUILD_ERROR_CODES.FILE_COLLISION };
        }
      }

      // Reserve in-flight bytes on targetRoot
      if (effectiveOptions.checkCapacity !== false && discDestRootRef) {
        reserveInFlightBytes(targetRoot, file.sizeBytes);
        reservedTargetDest = targetRoot;
        reservedBytes = file.sizeBytes;
      }
    } finally {
      releaseCapacityLock();
    }

    try {
      // Ensure target destination directory exists and is a directory
      try {
        if (existsSync(targetDir)) {
          const st = await fs.stat(targetDir);
          if (!st.isDirectory()) {
            const msg = 'Destination path is occupied by a non-directory file: ' + targetDir;
            errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE });
            return { failed: true, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE };
          }
        } else {
          await fs.mkdir(targetDir, { recursive: true });
        }
      } catch (err) {
        const msg = 'Cannot create destination directory ' + targetDir + ': ' + err.message;
        errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE });
        return { failed: true, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE };
      }

      // Atomic Copy (with test injection hook for genuine ENOSPC simulation)
      let copyError = null;
      if (effectiveOptions && effectiveOptions._simulateCopyError) {
        const sim = typeof effectiveOptions._simulateCopyError === 'function'
          ? effectiveOptions._simulateCopyError(file, targetFile, targetRoot)
          : (effectiveOptions._simulateCopyError[file.path] || effectiveOptions._simulateCopyError[file.name] || effectiveOptions._simulateCopyError['*']);
        if (sim) {
          const simErr = new Error(sim.message || 'Simulated write failure');
          if (sim.code) simErr.code = sim.code;
          copyError = simErr;
        }
      }
      if (isStopped()) {
        return { skipped: true, canceled: true };
      }
      if (!copyError) {
        try {
          await copyFileAtomically(file.path, targetFile, activeInFlightParts);
        } catch (err) {
          copyError = err;
        }
      }

      if (copyError) {
        if (copyError.code === 'ENOSPC') {
          exhaustedDestinations.add(normalizeDriveRoot(targetRoot));
          await writeState().catch(() => {});
          const exhMsg = 'Destination out of space (ENOSPC) during file copy: ' + file.name + '. The project is safely paused.';
          onProgress({
            status: 'needs-new-destination',
            message: exhMsg,
            discs: [...discLabels],
            filesCopied: cumulativeCopied,
            totalFiles,
            needsNewDestination: true,
            discLabel,
            destinationLimitReached: true,
            exhaustedDestinations: Array.from(exhaustedDestinations),
          });
          const err = new Error(exhMsg);
          err.code = BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE;
          err.needsNewDestination = true;
          err.discLabel = discLabel;
          err.exhaustedDestinations = Array.from(exhaustedDestinations);
          throw err;
        }
        const msg = 'Copy failed: ' + file.path + ' -> ' + targetFile + ': ' + copyError.message;
        errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.FILE_COPY_FAILURE });
        onProgress({ status: 'running', warning: msg, currentDisc: discLabel });
        return { failed: true, code: BUILD_ERROR_CODES.FILE_COPY_FAILURE };
      }

      // Post-Copy Verification
      try {
        const destStat = await fs.stat(targetFile);
        if (destStat.size !== file.sizeBytes) {
          const msg = 'File size mismatch after copy for ' + file.name + ': ' + destStat.size + ' vs ' + file.sizeBytes;
          errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.FILE_INTEGRITY_FAILURE });
          return { failed: true, code: BUILD_ERROR_CODES.FILE_INTEGRITY_FAILURE };
        }

        if (options.verifyAfterCopy) {
          let expectedHash = file.sha256;
          if (!expectedHash) {
            expectedHash = await computeSha256(file.path);
          }
          const actualHash = await computeSha256(targetFile);
          if (expectedHash && actualHash.toLowerCase() !== expectedHash.toLowerCase()) {
            const msg = 'Hash mismatch after copy for ' + file.name;
            errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.FILE_INTEGRITY_FAILURE });
            return { failed: true, code: BUILD_ERROR_CODES.FILE_INTEGRITY_FAILURE };
          }
        }
      } catch (verErr) {
        const msg = 'Post-copy integrity verification failed: ' + verErr.message;
        errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.FILE_INTEGRITY_FAILURE });
        return { failed: true, code: BUILD_ERROR_CODES.FILE_INTEGRITY_FAILURE };
      }

      // Timestamp & Metadata Restoration
      try {
        await restoreFileTimestamps(file.path, targetFile);
      } catch (metaErr) {
        // Non-blocking timestamp restoration warning
      }

      const fileSize = typeof file.sizeBytes === 'number' ? file.sizeBytes : 0;
      activeFilesState[fileId] = {
        fileId,
        sourcePath: file.path,
        sourceRelPath: file.relPath || file.sourceRelPath || file.path || '',
        destinationRelPath: file.destPath || file.name,
        sizeBytes: fileSize,
        state: 'VERIFIED',
        copiedBytes: fileSize,
        sha256: file.sha256 || null,
        writtenToDiscIndex: parseInt(String(discLabel).replace(/\D/g, ''), 10) || 1,
        completedAt: new Date().toISOString(),
        destinationRoot: targetRoot,
      };
      recordDiscDestination(discLabel, targetRoot);

      copied.add(targetFile);
      cumulativeCopied += 1;
      sessionCopied += 1;
      sessionBytesCopied += fileSize;
      cumulativeBytesCopied += fileSize;
      speedSamples.push({ time: Date.now(), bytes: sessionBytesCopied });
      const normTargetRoot = path.resolve(targetRoot).toLowerCase();
      sessionWrittenBytesByDest[normTargetRoot] = (sessionWrittenBytesByDest[normTargetRoot] || 0) + fileSize;
      if (isSimulationMode) {
        const targetMap = (options && typeof options._writtenBytesByDest === 'object')
          ? options._writtenBytesByDest
          : (params && typeof params._writtenBytesByDest === 'object' ? params._writtenBytesByDest : null);
        if (targetMap) {
          targetMap[normTargetRoot] = (Number(targetMap[normTargetRoot]) || 0) + fileSize;
        }
      }
      const currentPercent = totalFiles > 0 ? Math.min(99, Math.round((cumulativeCopied / totalFiles) * 100)) : 0;
      const telemetry = getThroughputTelemetry('running');
      onProgress({
        status: 'running',
        percent: currentPercent,
        currentStepName: 'Copying files',
        currentDisc: discLabel,
        currentFile: file.name,
        filesCopied: cumulativeCopied,
        totalFiles,
        bytesCopied: cumulativeBytesCopied,
        totalBytes,
        copySpeed: telemetry.copySpeed,
        bytesPerSec: telemetry.bytesPerSec,
        etaSeconds: telemetry.etaSeconds,
        errors: [...errors],
      });
      return { skipped: false, verified: true };
    } finally {
      if (reservedTargetDest && reservedBytes > 0) {
        releaseInFlightBytes(reservedTargetDest, reservedBytes);
        reservedTargetDest = null;
        reservedBytes = 0;
      }
    }
  };

  // 5. Disc Iteration Loop
  const startIdx = getStartDiscIndex(plan, options, stateDiscStart);

  for (let i = 0; i < plan.discs.length; i++) {
    if (isStopped()) {
      await cleanupActiveInFlightParts();
      await writeState().catch(() => {});
      onLog({ type: 'build-cancelled', severity: 'warn', message: 'Build cancelled (' + cumulativeCopied + ' of ' + totalFiles + ' files copied).', meta: { buildId } });
      onProgress({ status: 'canceled', percent: 0, currentStepName: 'Canceled', currentDisc: '', filesCopied: cumulativeCopied, filesArchived: cumulativeCopied, totalFiles, bytesCopied: cumulativeBytesCopied, totalBytes, copySpeed: null, bytesPerSec: 0, etaSeconds: null, errors });
      return { success: false, status: 'canceled', canceled: true, buildId, filesCopied: cumulativeCopied, filesArchived: cumulativeCopied, totalFiles, errors };
    }

    if (typeof waitIfPaused === 'function') {
      const canContinue = await waitIfPaused();
      if (!canContinue || isStopped()) {
        await cleanupActiveInFlightParts();
        await writeState().catch(() => {});
        onLog({ type: 'build-cancelled', severity: 'warn', message: 'Build cancelled (' + cumulativeCopied + ' of ' + totalFiles + ' files copied).', meta: { buildId } });
        onProgress({ status: 'canceled', percent: 0, currentStepName: 'Canceled', currentDisc: '', filesCopied: cumulativeCopied, filesArchived: cumulativeCopied, totalFiles, bytesCopied: cumulativeBytesCopied, totalBytes, copySpeed: null, bytesPerSec: 0, etaSeconds: null, errors });
        return { success: false, status: 'canceled', canceled: true, buildId, filesCopied: cumulativeCopied, filesArchived: cumulativeCopied, totalFiles, errors };
      }
    }

    const disc = plan.discs[i];
    if (i < startIdx) {
      discLabels.push(disc.label);
      // DEFECT-002 invariant (A/C): never seal/skip a disc that still has unresolved
      // planned files. A below-start disc must be re-entered so its remaining files are
      // processed; files already present and verified are skipped by the per-file ledger.
      if (isDiscFullyAccounted(disc)) {
        if (!destinationMapping[disc.label]) {
          const pre = (disc && disc.destinationPath)
            || (plan.destinationAllocations && Array.isArray(plan.destinationAllocations) && plan.destinationAllocations.find((a) => a.discs && a.discs.includes(disc.label))?.destinationPath)
            || (restoredDestMapping && restoredDestMapping[disc.label]);
          if (pre) {
            destinationMapping[disc.label] = pre;
            recordDiscDestination(disc.label, pre);
          }
        }
        continue;
      }
      onLog({ type: 'disc-reentered', severity: 'info', message: 'Disc ' + disc.label + ' below start index re-entered (unresolved planned files found).', meta: { discLabel: disc.label } });
    }

    // Authoritative Disc-Based Destination Resolution (CDR-005 to CDR-010)
    // Check configured destinations in order: [dest_0 (W:), dest_1 (X:), ...]
    const capacityOpts = {
      safetyMarginPercent: destinationManager.safeMargin(effectiveOptions.destinationCapacity?.safetyMarginPercent ?? effectiveOptions.safetyMargin),
    };
    const discCost = destinationCapacity.discCostBytes(disc, plan, options);

    let selectedDest = null;
    const evaluationLogs = [];

    // Helper to check if a destination path is part of configured destinations
    const isConfigured = (p) => p && configuredPaths.some((c) => path.resolve(c).toLowerCase() === path.resolve(p).toLowerCase());

    // 1. Check if destinationMapping, disc.destinationPath, or plan allocation explicitly assigned this disc
    let preAssigned = destinationMapping[disc.label] || disc.destinationPath;
    if (!preAssigned && plan.destinationAllocations && Array.isArray(plan.destinationAllocations)) {
      const alloc = plan.destinationAllocations.find((a) => a.discs && a.discs.includes(disc.label));
      if (alloc && alloc.destinationPath) {
        preAssigned = alloc.destinationPath;
      }
    }

    if (preAssigned && isExhausted(preAssigned)) {
      preAssigned = null;
    }

    if (preAssigned && isConfigured(preAssigned)) {
      const mappedPath = normalizeDriveRoot(preAssigned);
      const mappedInsp = await inspectDest(mappedPath, capacityOpts);
      const mappedSafe = mappedInsp.ok ? mappedInsp.safeUsableBytes : 0;
      const mappedWritten = getWrittenBytesForDest(mappedPath);
      const mappedAvailable = Math.max(0, mappedSafe - mappedWritten);
      const fits = effectiveOptions.checkCapacity === false || (mappedSafe > 0 && mappedAvailable >= discCost);
      evaluationLogs.push({
        candidate: mappedPath,
        usableBytes: mappedSafe,
        writtenBytes: mappedWritten,
        availableBytes: mappedAvailable,
        requiredBytes: discCost,
        fits,
        preMapped: true,
      });
      if (fits) {
        selectedDest = mappedPath;
      }
    }

    if (!selectedDest) {
      for (let candIdx = 0; candIdx < configuredPaths.length; candIdx++) {
        const candPath = configuredPaths[candIdx];
        if (!candPath) continue;
        if (isExhausted(candPath)) {
          evaluationLogs.push({
            candidate: candPath,
            usableBytes: 0,
            writtenBytes: getWrittenBytesForDest(candPath),
            availableBytes: 0,
            requiredBytes: discCost,
            fits: false,
            preMapped: false,
            reason: 'EXHAUSTED',
          });
          continue;
        }
        try {
          await fs.mkdir(candPath, { recursive: true });
        } catch {}
        const candInsp = await inspectDest(candPath, capacityOpts);
        const candSafe = candInsp.ok ? candInsp.safeUsableBytes : 0;
        const candWritten = getWrittenBytesForDest(candPath);
        const candAvailable = Math.max(0, candSafe - candWritten);
        const fits = effectiveOptions.checkCapacity === false || (candSafe > 0 && candAvailable >= discCost);
        evaluationLogs.push({
          candidate: candPath,
          usableBytes: candSafe,
          writtenBytes: candWritten,
          availableBytes: candAvailable,
          requiredBytes: discCost,
          fits,
          preMapped: false,
        });

        if (fits && !selectedDest) {
          selectedDest = candPath;
          break;
        }
      }
    }

    // If no candidate fits the entire disc:
    // 1. If the logical disc size exceeds the total usable capacity of ALL configured destinations (e.g. Custom 25 GB on a 286 MB drive),
    //    or if an onLargeFile handler is present, route to the first active candidate with available space so file copying proceeds until space runs out.
    // 2. Otherwise (multi-disc project where destination has no room for next disc), leave selectedDest as null so DESTINATION_CAPACITY_FAILURE is raised.
    if (!selectedDest && effectiveOptions.checkCapacity !== false) {
      const maxPhysicalUsable = Math.max(...evaluationLogs.map((e) => e.usableBytes || 0), 0);
      const isLogicallyOversizedDisc = (plan.discs.length === 1 || i === 0) && discCost > maxPhysicalUsable && maxPhysicalUsable > 0;
      if (isLogicallyOversizedDisc || typeof options.onLargeFile === 'function' || typeof effectiveOptions.onLargeFile === 'function') {
        const viable = evaluationLogs.find((e) => e.availableBytes > 0 && !e.reason && !isExhausted(e.candidate));
        if (viable) {
          selectedDest = viable.candidate;
        }
      }
    }

    // Diagnostic logging requested in Section 13
    const logDetails = evaluationLogs.map((e) => `Candidate ${e.candidate}: usable=${formatBytes(e.usableBytes)}, written=${formatBytes(e.writtenBytes)}, available=${formatBytes(e.availableBytes)}, required=${formatBytes(e.requiredBytes)}, fits=${e.fits}${e.reason ? ` (${e.reason})` : ''}`).join('\n');
    onLog({
      type: 'destination-resolution',
      severity: selectedDest ? 'info' : 'warn',
      message: `${disc.label} destination resolution:\nConfigured destinations: [${configuredPaths.join(', ')}]\n${logDetails}\nSelected destination: ${selectedDest || 'NONE'}`,
      meta: {
        discLabel: disc.label,
        configuredDestinations: configuredPaths,
        evaluations: evaluationLogs,
        selectedDestination: selectedDest,
      },
    });

    if (selectedDest && configuredPaths.length > 1 && path.resolve(selectedDest).toLowerCase() !== path.resolve(configuredPaths[0]).toLowerCase()) {
      onLog({
        type: 'destination-rollover',
        severity: 'info',
        message: `Destination rollover: ${disc.label} routed to ${selectedDest}.`,
        meta: { discLabel: disc.label, fromDestination: configuredPaths[0], toDestination: selectedDest },
      });
    }

    if (selectedDest) {
      for (const e of evaluationLogs) {
        if (e.candidate && !e.fits && (e.availableBytes <= 0 || isExhausted(e.candidate)) && path.resolve(e.candidate).toLowerCase() !== path.resolve(selectedDest).toLowerCase()) {
          exhaustedDestinations.add(normalizeDriveRoot(e.candidate));
        }
      }
    }

    if (!selectedDest) {
      // Mark all evaluated candidates that couldn't fit the disc as exhausted
      for (const e of evaluationLogs) {
        if (e.candidate) exhaustedDestinations.add(normalizeDriveRoot(e.candidate));
      }
      // No destination can hold this disc -> Pause and raise DESTINATION_CAPACITY_FAILURE
      await writeState().catch(() => {});
      const exhMsg = `Destination capacity limit reached on all configured destinations before ${disc.label}. The project is safely paused.`;
      onProgress({
        status: 'needs-new-destination',
        message: exhMsg,
        discs: [...discLabels],
        filesCopied: cumulativeCopied,
        totalFiles,
        needsNewDestination: true,
        discLabel: disc.label,
        destinationLimitReached: true,
        exhaustedDestinations: Array.from(exhaustedDestinations),
      });
      const err = new Error(exhMsg);
      err.code = BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE;
      err.needsNewDestination = true;
      err.discLabel = disc.label;
      err.exhaustedDestinations = Array.from(exhaustedDestinations);
      throw err;
    }

    let discDestRoot = selectedDest;
    destinationMapping[disc.label] = selectedDest;
    recordDiscDestination(disc.label, selectedDest);
    currentDiscDestRoot = selectedDest;

    const discFolderName = disc.label ? (resolvedBaseName + ' - ' + disc.label) : disc.label;
    const discPath = path.join(discDestRoot, discFolderName);

    onLog({
      type: 'disc-destination-assigned',
      severity: 'info',
      message: `${disc.label} assigned to ${discDestRoot} -> Output path: ${discPath}`,
      meta: { discLabel: disc.label, destination: discDestRoot, discPath },
    });

    try {
      if (existsSync(discPath)) {
        const st = await fs.stat(discPath);
        if (!st.isDirectory()) {
          throw new Error('Destination disc path is occupied by a non-directory file: ' + discPath);
        }
      }
      await fs.mkdir(discPath, { recursive: true });
    } catch (discErr) {
      if (discErr.code === 'ENOSPC') {
        exhaustedDestinations.add(normalizeDriveRoot(discDestRoot));
        await writeState().catch(() => {});
        const exhMsg = 'Destination out of space (ENOSPC) before writing ' + disc.label + '. The project is safely paused.';
        onProgress({
          status: 'needs-new-destination',
          message: exhMsg,
          discs: [...discLabels],
          filesCopied: cumulativeCopied,
          totalFiles,
          needsNewDestination: true,
          discLabel: disc.label,
          destinationLimitReached: true,
          exhaustedDestinations: Array.from(exhaustedDestinations),
        });
        const err = new Error(exhMsg);
        err.code = BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE;
        err.needsNewDestination = true;
        err.discLabel = disc.label;
        err.exhaustedDestinations = Array.from(exhaustedDestinations);
        throw err;
      }
      await writeState().catch(() => {});
      const msg = 'Cannot create disc directory ' + discPath + ': ' + discErr.message;
      errors.push({ file: discPath, error: msg, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE });
      onProgress({ status: 'running', warning: msg, currentDisc: disc.label });
      break;
    }

    discLabels.push(disc.label);
    const discFilesCount = Array.isArray(disc.files) ? disc.files.length : (disc.filesCount || 0);
    onLog({ type: 'disc-started', severity: 'info', message: 'Disc ' + disc.label + ' started (' + discFilesCount + ' files).', meta: { discLabel: disc.label, files: discFilesCount } });
    const discStartTelemetry = getThroughputTelemetry('running');
    onProgress({
      status: 'running',
      percent: totalFiles > 0 ? Math.min(99, Math.round((cumulativeCopied / totalFiles) * 100)) : 0,
      currentStepName: 'Copying files',
      currentDisc: disc.label,
      filesCopied: cumulativeCopied,
      totalFiles,
      bytesCopied: cumulativeBytesCopied,
      totalBytes,
      copySpeed: discStartTelemetry.copySpeed,
      bytesPerSec: discStartTelemetry.bytesPerSec,
      etaSeconds: discStartTelemetry.etaSeconds,
      discs: [...discLabels],
      errors: [...errors],
    });

    // Execute file copies for this disc
    const discDestRef = { path: discDestRoot };
    const tasks = (disc.files || []).map((file) => () => copyOne(file, discPath, disc.label, discDestRef));
    if (typeof waitIfPaused === 'function') {
      waitIfPaused.isStopped = isStopped;
    }
    const poolResult = await runPool(tasks, effectiveOptions.parallelCopies || 4, waitIfPaused);

    if (discDestRef && discDestRef.path && discDestRef.path !== discDestRoot) {
      discDestRoot = discDestRef.path;
      destinationMapping[disc.label] = discDestRoot;
      recordDiscDestination(disc.label, discDestRoot);
      currentDiscDestRoot = discDestRoot;
    }

    // DEFECT-002 invariant (A): a disc whose copy pool was interrupted (cancelled/stopped
    // before every planned file completed, or tasks skipped as canceled) must NOT be sealed.
    // Only advance writtenDiscCount when the pool ran to completion, so the persisted
    // discStartIndex identifies the ACTIVE (not finished) disc and resume re-enters it.
    // Files already copied-and-verified remain protected by the per-file ledger.
    if (poolResult.completed) {
      writtenDiscCount = Math.max(writtenDiscCount, i + 1);
    }
    const normCompletedDest = path.resolve(discDestRoot).toLowerCase();
    if (isSimulationMode) {
      const discFilesBytes = (disc.files || []).reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
      const discOverhead = Math.max(0, discCost - discFilesBytes);
      if (discOverhead > 0) {
        sessionWrittenBytesByDest[normCompletedDest] = (sessionWrittenBytesByDest[normCompletedDest] || 0) + discOverhead;
      }
      const targetMap = (options && typeof options._writtenBytesByDest === 'object')
        ? options._writtenBytesByDest
        : (params && typeof params._writtenBytesByDest === 'object' ? params._writtenBytesByDest : null);
      if (targetMap && discOverhead > 0) {
        targetMap[normCompletedDest] = (Number(targetMap[normCompletedDest]) || 0) + discOverhead;
      }
    }

    // Reconcile and seal volume state
    try {
      const currentExecutionState = {
        buildId,
        projectId,
        plan,
        copied: Array.from(copied),
        files: activeFilesState,
        volumes: activeVolumesState,
        destinationMapping,
      discDestinations: Object.fromEntries(
        Object.entries(discDestinations).map(([k, set]) => [k, Array.from(set)])
      ),
        destinations: configuredDests,
      };
      const volRecon = await recoveryEngine.reconcileVolumeState({
        discIndex: i + 1,
        discPlan: disc,
        discDestinationRoot: discDestRoot,
        projectName: resolvedBaseName,
        persistedState: currentExecutionState,
        options: { checkHashes: !!effectiveOptions.verifyAfterCopy, destinations: configuredDests },
      });
      activeVolumesState[i + 1] = {
        discIndex: i + 1,
        discName: disc.label,
        destinationRoot: discDestRoot,
        status: volRecon.isFullyVerified ? 'finalized' : 'active',
        totalFiles: volRecon.totalPlannedFiles,
        totalBytes: volRecon.totalPlannedBytes,
        verifiedFiles: volRecon.verifiedFilesCount,
        verifiedBytes: volRecon.verifiedBytes,
        isFullyVerified: volRecon.isFullyVerified,
      };
      Object.assign(activeFilesState, volRecon.files);
    } catch {}

    if (isStopped()) {
      await cleanupActiveInFlightParts();
      await writeState().catch(() => {});
      onLog({ type: 'build-cancelled', severity: 'warn', message: 'Build cancelled (' + cumulativeCopied + ' of ' + totalFiles + ' files copied).', meta: { buildId } });
      onProgress({ status: 'canceled', percent: 0, currentStepName: 'Canceled', currentDisc: '', filesCopied: cumulativeCopied, filesArchived: cumulativeCopied, totalFiles, bytesCopied: cumulativeBytesCopied, totalBytes, copySpeed: null, bytesPerSec: 0, etaSeconds: null, errors });
      return { success: false, status: 'canceled', canceled: true, buildId, filesCopied: cumulativeCopied, filesArchived: cumulativeCopied, totalFiles, errors };
    }

    await writeState().catch(() => {});

    onLog({ type: 'disc-completed', severity: 'info', message: 'Disc ' + disc.label + ' completed.', meta: { discLabel: disc.label, files: discFilesCount } });
  }

  // 6. Finalization & Status
  if (isStopped()) {
    await cleanupActiveInFlightParts();
    await writeState().catch(() => {});
    onLog({ type: 'build-cancelled', severity: 'warn', message: 'Build cancelled (' + cumulativeCopied + ' of ' + totalFiles + ' files copied).', meta: { buildId } });
    onProgress({
      status: 'canceled',
      percent: Math.min(99, Math.round((cumulativeCopied / Math.max(1, totalFiles)) * 100)),
      currentStepName: 'Canceled',
      currentDisc: '',
      filesCopied: cumulativeCopied,
      filesArchived: cumulativeCopied,
      filesExcluded: ignoredFiles.length,
      totalFiles,
      bytesCopied: cumulativeBytesCopied,
      totalBytes,
      copySpeed: null,
      bytesPerSec: 0,
      etaSeconds: null,
      discs: discLabels,
      destinationMapping,
      discDestinations: Object.fromEntries(
        Object.entries(discDestinations).map(([k, set]) => [k, Array.from(set)])
      ),
      ignoredFiles,
      unarchivedReport: [],
      errors,
    });
    return {
      success: false,
      status: 'canceled',
      canceled: true,
      buildId,
      totalFiles,
      filesCopied: resumed ? sessionCopied : cumulativeCopied,
      filesArchived: cumulativeCopied,
      sessionFilesCopied: sessionCopied,
      bytesCopied: cumulativeBytesCopied,
      sessionBytesCopied,
      filesExcluded: ignoredFiles.length,
      discs: discLabels,
      destinationMapping,
      discDestinations: Object.fromEntries(
        Object.entries(discDestinations).map(([k, set]) => [k, Array.from(set)])
      ),
      files: activeFilesState,
      ignoredFiles,
      unarchivedReport: [],
      errors,
      resumed,
    };
  }

  // Physical Truth Verification for Completion Authority (Phase 2 Contract: Concept 10 & 16)
  let physicalComplete = false;
  try {
    const activeExecutionState = {
      buildId,
      projectId,
      plan,
      copied: Array.from(copied),
      files: activeFilesState,
      volumes: activeVolumesState,
      destinationMapping,
      discDestinations: Object.fromEntries(
        Object.entries(discDestinations).map(([k, set]) => [k, Array.from(set)])
      ),
      destinations: configuredDests,
    };
    const finalRecon = await recoveryEngine.reconstructExecutionState({
      plan,
      persistedState: activeExecutionState,
      destinationMapping,
      discDestinations: Object.fromEntries(
        Object.entries(discDestinations).map(([k, set]) => [k, Array.from(set)])
      ),
      outputPath,
      projectName: resolvedBaseName,
      options: { checkHashes: !!effectiveOptions.verifyAfterCopy, destinations: configuredDests },
    });
    physicalComplete = finalRecon.isComplete;
    if (finalRecon.files) {
      Object.assign(activeFilesState, finalRecon.files);
    }
  } catch {
    physicalComplete = false;
  }

  const isFullyArchived = totalFiles > 0
    ? ((cumulativeCopied + ignoredFiles.length) >= totalFiles && writtenDiscCount >= plan.discs.length && (physicalComplete || ignoredFiles.length > 0))
    : (writtenDiscCount >= plan.discs.length);
  const isSuccess = isFullyArchived && errors.length === 0;

  if (isSuccess && ignoredFiles.length === 0 && !isSessionOnly) {
    try {
      if (existsSync(statePath)) {
        await fs.unlink(statePath);
      }
    } catch {}
    const effectiveProjId = projectId || options.projectId;
    if (effectiveProjId) {
      try {
        const pPath = getPersistentStatePath(effectiveProjId);
        if (pPath && existsSync(pPath)) {
          await fs.unlink(pPath);
        }
      } catch {}
    }
  }

  const finalStatus = isSuccess
    ? (ignoredFiles.length > 0 ? 'completed-with-exclusions' : 'complete')
    : (errors.length > 0 ? 'error' : (cumulativeCopied < totalFiles ? 'interrupted' : 'in-progress'));

  const unarchivedReport = ignoredFiles.map((f) => ({
    name: f.name || path.basename(f.sourcePath || ''),
    sourcePath: f.sourcePath || f.path || '',
    sizeBytes: f.sizeBytes || 0,
    formattedSize: formatBytes(f.sizeBytes || 0),
    reason: f.reason || 'FILE_IGNORED_BY_USER',
    userDecision: f.userDecision || 'ignored',
    timestamp: f.timestamp || new Date().toISOString(),
    projectId,
  }));

  const finalTelemetry = getThroughputTelemetry(finalStatus);
  onProgress({
    status: finalStatus,
    percent: isSuccess ? 100 : Math.min(99, Math.round((cumulativeCopied / Math.max(1, totalFiles)) * 100)),
    currentStepName: finalStatus === 'complete' ? 'Complete' : (finalStatus === 'completed-with-exclusions' ? 'Completed with exclusions' : (errors.length > 0 ? 'Completed with errors' : 'In progress')),
    currentDisc: '',
    filesCopied: cumulativeCopied,
    filesArchived: cumulativeCopied,
    filesExcluded: ignoredFiles.length,
    totalFiles,
    bytesCopied: cumulativeBytesCopied,
    totalBytes,
    copySpeed: finalTelemetry.copySpeed,
    bytesPerSec: finalTelemetry.bytesPerSec,
    etaSeconds: finalTelemetry.etaSeconds,
    discs: discLabels,
    destinationMapping,
    ignoredFiles,
    unarchivedReport,
    errors,
  });

  return {
    success: isSuccess,
    status: finalStatus,
    buildId,
    totalFiles,
    filesCopied: resumed ? sessionCopied : cumulativeCopied,
    filesArchived: cumulativeCopied,
    sessionFilesCopied: sessionCopied,
    bytesCopied: cumulativeBytesCopied,
    sessionBytesCopied,
    filesExcluded: ignoredFiles.length,
    discs: discLabels,
    destinationMapping,
    discDestinations: Object.fromEntries(
      Object.entries(discDestinations).map(([k, set]) => [k, Array.from(set)])
    ),
    files: activeFilesState,
    ignoredFiles,
    unarchivedReport,
    errors,
    resumed,
  };
}

module.exports = {
  BUILD_ERROR_CODES,
  executeBuild,
  copyFileAtomically,
  computeSha256,
  getStartDiscIndex,
  createCapacityMutex,
};
