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
const { computeSourceFingerprint, computePlanFingerprint, evaluateResume, diffSourceFiles } = require('./buildIdentity.cjs');
const { serializeBuildState, persistBuildState } = require('./buildState.cjs');
const { decideCopyOutcome } = require('./verifyCopy.cjs');
const { restoreFileTimestamps } = require('./fileMetadata.cjs');
const archiveIndex = require('./archiveIndex.cjs');
const mediaIdentity = require('./mediaIdentity.cjs');
const { finalizeBuild } = require('./buildFinalization.cjs');
const reconcile = require('./reconcile.cjs');
const { getBuildReportFilename } = require('./buildReportName.cjs');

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
  UNKNOWN_BUILD_FAILURE: 'UNKNOWN_BUILD_FAILURE',
});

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

async function copyFileAtomically(source, destination) {
  const tmp = destination + '.part';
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
  }
}

async function runPool(tasks, concurrency) {
  const limit = Math.max(1, concurrency || 4);
  let index = 0;
  const workers = [];
  for (let w = 0; w < limit; w++) {
    workers.push((async () => {
      while (index < tasks.length) {
        const task = tasks[index];
        index += 1;
        await task();
      }
    })());
  }
  await Promise.all(workers);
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

  // 1. MANDATORY BUILD GATE: MB50.08 Pre-Build Validation
  const effectiveDestinations = (Array.isArray(destinations) && destinations.length > 0)
    ? destinations
    : [{ id: options.destinationId || 'dest_1', path: outputPath }];

  const validation = await preBuildValidation.validatePreBuild({
    plan,
    sourceFolders: (Array.isArray(sourceFolders) && sourceFolders.length > 0) ? sourceFolders : (options.sourceFolders || []),
    destinations: effectiveDestinations,
    projectId,
    safetyMarginPercent: destinationManager.safeMargin(options.destinationCapacity?.safetyMarginPercent ?? options.safetyMargin),
    customSizeBytes: options.customSizeBytes,
    checkHashes: options.verifyAfterCopy,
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

  // 2. State & Resume Evaluation
  const statePath = options.statePath || path.join(outputPath, '.archive-state.json');
  const continuationStatePath = typeof options.continuationStatePath === 'string' && options.continuationStatePath.length > 0
    ? options.continuationStatePath
    : null;

  let copied = new Set();
  let resumed = false;
  let restoredErrors = [];
  let stateDiscStart = 0;
  let stateIndexRoot = null;
  let stateIndexDisc1 = null;
  let buildId = options.buildId || ('build_' + crypto.randomBytes(16).toString('hex'));

  if (!options.forceFresh) {
    const resumeSource = continuationStatePath || statePath;
    let state = null;
    try {
      const text = await fs.readFile(resumeSource, 'utf8');
      state = JSON.parse(text);
      stateDiscStart = (state && typeof state.discStartIndex === 'number' && state.discStartIndex >= 0) ? state.discStartIndex : 0;
      stateIndexRoot = state && typeof state.indexRootPath === 'string' && state.indexRootPath.length > 0 ? state.indexRootPath : null;
      stateIndexDisc1 = state && typeof state.indexDisc1Path === 'string' && state.indexDisc1Path.length > 0 ? state.indexDisc1Path : null;
    } catch {}

    if (state && typeof state === 'object') {
      const verdict = evaluateResume({
        state,
        outputPath,
        requestedPlan: plan,
        expectedProjectId: projectId,
        allowOutputPathChange: !!continuationStatePath,
      });

      if (!verdict.allowed) {
        const err = new Error('Cannot resume previous build: ' + verdict.reason);
        err.code = BUILD_ERROR_CODES.BUILD_RESUME_MISMATCH;
        throw err;
      }

      if (state.plan) {
        copied = new Set(Array.isArray(state.copied) ? state.copied : []);
        resumed = true;
        buildId = state.buildId || buildId;
        restoredErrors = Array.isArray(state.errors) ? [...state.errors] : [];
      }
    }
  }

  // 3. Destination Directory Preparation
  await fs.mkdir(outputPath, { recursive: true });

  const resolvedBaseName = projectName || path.basename(outputPath);
  const totalFiles = plan.totalFiles || 0;
  const sourceFingerprint = computeSourceFingerprint(plan);
  const planFingerprint = computePlanFingerprint(plan);

  const errors = [...restoredErrors];
  const discLabels = [];
  let cumulativeCopied = resumed ? copied.size : 0;
  let writtenDiscCount = stateDiscStart;

  const writeState = async () => {
    await persistBuildState({
      statePath,
      content: JSON.stringify(serializeBuildState({
        buildId,
        outputPath,
        projectId,
        projectName: resolvedBaseName,
        plan,
        copied,
        errors,
        paused: false,
        sourceFingerprint,
        planFingerprint,
        discStartIndex: writtenDiscCount,
        indexRootPath: stateIndexRoot || outputPath,
        indexDisc1Path: stateIndexDisc1,
      })),
    });
  };

  onLog({
    type: resumed ? 'build-resumed' : 'build-started',
    severity: 'info',
    message: resumed ? ('Build resumed (' + copied.size + ' files already copied).') : ('Build started (' + plan.discs.length + ' discs, ' + totalFiles + ' files).'),
    meta: { buildId, resumed, discs: plan.discs.length, totalFiles },
  });

  onProgress({
    status: 'started',
    percent: 0,
    currentStepName: resumed ? 'Resuming build' : 'Preparing',
    currentDisc: '',
    filesCopied: cumulativeCopied,
    totalFiles,
    resumed,
    skippedCount: resumed ? copied.size : 0,
  });

  // 4. File Copy Logic
  const copyOne = async (file, discPath, discLabel) => {
    const sanitizedRelative = (file.destPath || file.name)
      .split(/[\\/]+/)
      .filter((part) => part && part !== '.' && part !== '..');
    const destFile = path.join(discPath, ...sanitizedRelative);
    const destDir = path.dirname(destFile);

    const resolvedDestFile = path.resolve(destFile);
    const resolvedDiscPath = path.resolve(discPath);
    if (!resolvedDestFile.startsWith(resolvedDiscPath)) {
      const msg = 'Destination path escapes disc root: ' + destFile;
      errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE });
      return { failed: true, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE };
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

    // Safe Collision & Idempotency Evaluation
    if (existsSync(destFile)) {
      try {
        const destStat = await fs.stat(destFile);
        if (destStat.size === file.sizeBytes) {
          // If hashes are available or can be verified, compare them
          let matching = true;
          if (file.sha256) {
            const destHash = await computeSha256(destFile);
            if (destHash.toLowerCase() !== file.sha256.toLowerCase()) {
              matching = false;
            }
          }
          if (matching) {
            copied.add(destFile);
            return { skipped: true, existingMatch: true };
          }
        }
        // Size or hash differs: BLOCKING collision!
        const msg = 'Destination file already exists with different content: ' + destFile;
        errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.FILE_COLLISION });
        onProgress({ status: 'running', warning: msg, currentDisc: discLabel });
        return { failed: true, code: BUILD_ERROR_CODES.FILE_COLLISION };
      } catch (e) {
        const msg = 'Failed to inspect existing destination file: ' + destFile;
        errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.FILE_COLLISION });
        return { failed: true, code: BUILD_ERROR_CODES.FILE_COLLISION };
      }
    }

    // Ensure destination directory exists and is a directory
    try {
      if (existsSync(destDir)) {
        const st = await fs.stat(destDir);
        if (!st.isDirectory()) {
          const msg = 'Destination path is occupied by a non-directory file: ' + destDir;
          errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE });
          return { failed: true, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE };
        }
      } else {
        await fs.mkdir(destDir, { recursive: true });
      }
    } catch (err) {
      const msg = 'Cannot create destination directory ' + destDir + ': ' + err.message;
      errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE });
      return { failed: true, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE };
    }

    // Atomic Copy
    let copyError = null;
    try {
      await copyFileAtomically(file.path, destFile);
    } catch (err) {
      copyError = err;
    }

    if (copyError) {
      const msg = 'Copy failed: ' + file.path + ' -> ' + destFile + ': ' + copyError.message;
      errors.push({ file: file.path, error: msg, code: BUILD_ERROR_CODES.FILE_COPY_FAILURE });
      onProgress({ status: 'running', warning: msg, currentDisc: discLabel });
      return { failed: true, code: BUILD_ERROR_CODES.FILE_COPY_FAILURE };
    }

    // Post-Copy Verification
    try {
      const destStat = await fs.stat(destFile);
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
        const actualHash = await computeSha256(destFile);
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
      await restoreFileTimestamps(file.path, destFile);
    } catch (metaErr) {
      // Non-blocking timestamp restoration warning
    }

    copied.add(destFile);
    cumulativeCopied += 1;
    return { skipped: false, verified: true };
  };

  // 5. Disc Iteration Loop
  const startIdx = getStartDiscIndex(plan, options, stateDiscStart);

  for (let i = 0; i < plan.discs.length; i++) {
    if (shouldStop()) {
      await writeState().catch(() => {});
      onLog({ type: 'build-cancelled', severity: 'warn', message: 'Build cancelled (' + cumulativeCopied + ' of ' + totalFiles + ' files copied).', meta: { buildId } });
      onProgress({ status: 'canceled', percent: 0, currentStepName: 'Canceled', currentDisc: '', filesCopied: cumulativeCopied, totalFiles, errors });
      return { success: false, status: 'canceled', buildId, filesCopied: cumulativeCopied, totalFiles, errors };
    }

    const disc = plan.discs[i];
    if (i < startIdx) {
      discLabels.push(disc.label);
      continue;
    }

    // Determine destination root for this disc (multi-destination support)
    let discDestRoot = outputPath;
    if (plan.destinationAllocations && Array.isArray(plan.destinationAllocations)) {
      const alloc = plan.destinationAllocations.find((a) => a.discs && a.discs.includes(disc.label));
      if (alloc && alloc.destinationPath) {
        discDestRoot = alloc.destinationPath;
      }
    }

    const discFolderName = disc.label ? (resolvedBaseName + ' - ' + disc.label) : disc.label;
    const discPath = path.join(discDestRoot, discFolderName);

    try {
      if (existsSync(discPath)) {
        const st = await fs.stat(discPath);
        if (!st.isDirectory()) {
          const msg = 'Destination disc path is occupied by a non-directory file: ' + discPath;
          errors.push({ file: discPath, error: msg, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE });
          onProgress({ status: 'running', warning: msg, currentDisc: disc.label });
          continue;
        }
      }
      await fs.mkdir(discPath, { recursive: true });
    } catch (discErr) {
      const msg = 'Cannot create disc directory ' + discPath + ': ' + discErr.message;
      errors.push({ file: discPath, error: msg, code: BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE });
      onProgress({ status: 'running', warning: msg, currentDisc: disc.label });
      continue;
    }

    discLabels.push(disc.label);
    onLog({ type: 'disc-started', severity: 'info', message: 'Disc ' + disc.label + ' started (' + disc.files.length + ' files).', meta: { discLabel: disc.label, files: disc.files.length } });

    // Execute file copies for this disc
    const tasks = (disc.files || []).map((file) => () => copyOne(file, discPath, disc.label));
    await runPool(tasks, options.parallelCopies || 4);

    writtenDiscCount = Math.max(writtenDiscCount, i + 1);
    await writeState().catch(() => {});

    onLog({ type: 'disc-completed', severity: 'info', message: 'Disc ' + disc.label + ' completed.', meta: { discLabel: disc.label, files: disc.files.length } });
  }

  // 6. Finalization & Status
  const isFullyArchived = writtenDiscCount >= plan.discs.length;
  const isSuccess = isFullyArchived && errors.length === 0;

  if (isSuccess) {
    try {
      if (existsSync(statePath)) {
        await fs.unlink(statePath);
      }
    } catch {}
  }

  const finalStatus = isSuccess ? 'complete' : (errors.length > 0 ? 'error' : 'in-progress');

  onProgress({
    status: finalStatus,
    percent: isSuccess ? 100 : Math.min(99, Math.round((cumulativeCopied / Math.max(1, totalFiles)) * 100)),
    currentStepName: isSuccess ? 'Complete' : (errors.length > 0 ? 'Completed with errors' : 'In progress'),
    currentDisc: '',
    filesCopied: cumulativeCopied,
    totalFiles,
    discs: discLabels,
    errors,
  });

  return {
    success: isSuccess,
    status: finalStatus,
    buildId,
    totalFiles,
    filesCopied: cumulativeCopied,
    discs: discLabels,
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
};
