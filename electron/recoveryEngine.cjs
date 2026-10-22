// Physical Reconciliation, Recovery & Delta Plan Engine (Phase 2 & Phase 3 Contract).
//
// Contract:
// - Physical target disk content is the ultimate authority for verified files.
// - Checkpoint state is reconciled against physical disk reality.
// - Unfinished/partial .part files are purged safely.
// - Delta plan schedules only uncopied or corrupted files, preserving disc allocations.
// - Full backward compatibility with existing plan/state structures.

const fs = require('fs/promises');
const { existsSync, statSync, createReadStream } = require('fs');
const path = require('path');
const crypto = require('crypto');
const { generateFileId } = require('./buildIdentity.cjs');
const { formatBytes } = require('./plan.cjs');

/**
 * Computes SHA-256 hash of a file on disk.
 * @param {string} filePath
 * @returns {Promise<string>}
 */
function computeSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function sanitizeRelPath(relPath) {
  if (!relPath || typeof relPath !== 'string') return '';
  const parts = relPath.split(/[\\/]+/).filter((p) => p && p !== '.' && p !== '..');
  return path.join(...parts);
}

/**
 * Expected disc folder name within output destination.
 */
function getDiscFolderName(baseName, disc) {
  if (!disc) return 'DISC_001';
  return disc.label ? `${baseName} - ${disc.label}` : (disc.name || 'DISC_001');
}

async function isPathAccessible(p) {
  if (!p || typeof p !== 'string') return false;
  try {
    const st = await fs.stat(p);
    return st.isDirectory() || st.isFile();
  } catch {
    return false;
  }
}

/**
 * Reconciles the physical state of a single disc volume against the plan and persisted state.
 *
 * @param {object} params
 * @param {number} params.discIndex 1-based disc index
 * @param {object} params.discPlan Disc plan object containing files array
 * @param {string} params.discDestinationRoot Target destination root folder for this disc
 * @param {string} params.projectName Base name of the project
 * @param {object} [params.persistedState] Previous .archive-state.json object if available
 * @param {object} [params.options] Optional flags (e.g. checkHashes)
 * @returns {Promise<object>} Volume reconciliation result
 */
async function reconcileVolumeState({
  discIndex,
  discPlan,
  discDestinationRoot,
  projectName,
  persistedState,
  options = {},
}) {
  const baseName = projectName || 'Archive';
  const discFolderName = getDiscFolderName(baseName, discPlan);
  const discPath = path.join(discDestinationRoot, discFolderName);
  const checkHashes = !!options.checkHashes;

  const filesRecord = {};
  const verifiedList = [];
  const offlineList = [];
  const pendingList = [];
  const partialList = [];
  const missingSourceList = [];
  const sourceChangedList = [];
  const corruptedList = [];

  const plannedFiles = Array.isArray(discPlan?.files) ? discPlan.files : [];
  const persistedFilesMap = (persistedState && typeof persistedState.files === 'object' && persistedState.files)
    ? persistedState.files
    : {};
  const persistedCopiedSet = new Set(
    Array.isArray(persistedState?.copied)
      ? persistedState.copied.map((p) => String(p).toLowerCase())
      : []
  );

  let discDirExists = false;
  try {
    const st = await fs.stat(discPath);
    discDirExists = st.isDirectory();
  } catch {
    discDirExists = false;
  }

  for (const f of plannedFiles) {
    const fileId = f.fileId || generateFileId(f);
    const destRelPath = sanitizeRelPath(f.destPath || f.name || '');
    const targetFileAbs = path.join(discPath, destRelPath);
    const targetPartAbs = `${targetFileAbs}.part`;
    const plannedSize = typeof f.sizeBytes === 'number' ? f.sizeBytes : (typeof f.size === 'number' ? f.size : 0);
    const sourcePath = f.path || f.sourcePath || '';

    // Step 1: Check source file accessibility
    let sourceExists = false;
    let sourceStat = null;
    if (sourcePath) {
      try {
        sourceStat = await fs.stat(sourcePath);
        sourceExists = sourceStat.isFile();
      } catch {
        sourceExists = false;
      }
    }

    if (!sourceExists && sourcePath) {
      missingSourceList.push(f);
      filesRecord[fileId] = {
        fileId,
        sourcePath,
        sourceRelPath: f.relPath || f.sourceRelPath || f.path || '',
        destinationRelPath: destRelPath,
        sizeBytes: plannedSize,
        state: 'MISSING_SOURCE',
        copiedBytes: 0,
        writtenToDiscIndex: discIndex,
        lastError: 'Source file is missing on disk',
      };
      continue;
    }

    // Step 2: Check for source modifications if source is present
    if (sourceStat && f.modifiedAt) {
      const sourceMtimeIso = new Date(sourceStat.mtimeMs).toISOString();
      if (f.modifiedAt !== sourceMtimeIso && Math.abs(new Date(f.modifiedAt).getTime() - sourceStat.mtimeMs) > 2000) {
        sourceChangedList.push(f);
      }
    }

    // Step 3: Check for partial artifacts (.part)
    if (discDirExists) {
      try {
        if (existsSync(targetPartAbs)) {
          // Orphan partial file found; clean it up per Phase 2 Rule 1
          try {
            await fs.unlink(targetPartAbs);
          } catch {}
          partialList.push(f);
        }
      } catch {}
    }

    // Step 4: Check physical target destination file
    let targetStat = null;
    let verifiedTargetFileAbs = targetFileAbs;
    let verifiedDestRoot = discDestinationRoot;

    if (discDirExists) {
      try {
        targetStat = await fs.stat(targetFileAbs);
      } catch {
        targetStat = null;
      }
    }

    if (!targetStat || !targetStat.isFile()) {
      // Check other configured destination roots in case the disc spanned across destinations
      const alternateDestRoots = [];
      if (Array.isArray(options.destinations)) {
        for (const d of options.destinations) {
          const p = typeof d === 'string' ? d : (d?.path || d?.destinationPath);
          if (p && path.resolve(p).toLowerCase() !== path.resolve(discDestinationRoot).toLowerCase()) {
            alternateDestRoots.push(p);
          }
        }
      }
      if (persistedState && Array.isArray(persistedState.destinations)) {
        for (const d of persistedState.destinations) {
          const p = typeof d === 'string' ? d : (d?.path || d?.destinationPath);
          if (p && path.resolve(p).toLowerCase() !== path.resolve(discDestinationRoot).toLowerCase()) {
            alternateDestRoots.push(p);
          }
        }
      }
      for (const altRoot of alternateDestRoots) {
        const altFileAbs = path.join(altRoot, discFolderName, destRelPath);
        try {
          const st = await fs.stat(altFileAbs);
          if (st && st.isFile()) {
            targetStat = st;
            verifiedTargetFileAbs = altFileAbs;
            verifiedDestRoot = altRoot;
            break;
          }
        } catch {}
      }
    }

    if (targetStat && targetStat.isFile()) {
      // Physical file exists on destination
      if (targetStat.size === plannedSize) {
        // Byte size matches exact planned size
        let hashValid = true;
        let fileSha256 = f.sha256 || null;

        if (checkHashes && (f.sha256 || sourcePath)) {
          try {
            const actualHash = await computeSha256(verifiedTargetFileAbs);
            fileSha256 = actualHash;
            if (f.sha256 && actualHash !== f.sha256) {
              hashValid = false;
            }
          } catch {
            hashValid = false;
          }
        }

        if (hashValid) {
          // Physically verified on disk!
          verifiedList.push(f);
          filesRecord[fileId] = {
            fileId,
            sourcePath,
            sourceRelPath: f.relPath || f.sourceRelPath || f.path || '',
            destinationRelPath: destRelPath,
            sizeBytes: plannedSize,
            state: 'VERIFIED',
            copiedBytes: plannedSize,
            sha256: fileSha256,
            writtenToDiscIndex: discIndex,
            completedAt: new Date(targetStat.mtimeMs).toISOString(),
            destinationRoot: verifiedDestRoot,
          };
          continue;
        } else {
          // Checksum mismatch -> corrupted
          corruptedList.push(f);
          pendingList.push(f);
          filesRecord[fileId] = {
            fileId,
            sourcePath,
            sourceRelPath: f.relPath || f.sourceRelPath || f.path || '',
            destinationRelPath: destRelPath,
            sizeBytes: plannedSize,
            state: 'FAILED',
            copiedBytes: 0,
            writtenToDiscIndex: discIndex,
            lastError: 'Checksum mismatch on physical destination file',
          };
          continue;
        }
      } else {
        // Size mismatch -> corrupted or partial stream
        corruptedList.push(f);
        pendingList.push(f);
        filesRecord[fileId] = {
          fileId,
          sourcePath,
          sourceRelPath: f.relPath || f.sourceRelPath || f.path || '',
          destinationRelPath: destRelPath,
          sizeBytes: plannedSize,
          state: 'PLANNED',
          copiedBytes: 0,
          writtenToDiscIndex: discIndex,
          lastError: `Physical size mismatch: disk has ${targetStat.size} B, planned ${plannedSize} B`,
        };
        continue;
      }
    }

    // Physical file does NOT exist on current destination path
    const persistedRec = persistedFilesMap[fileId];
    let fileDestRoot = persistedRec?.destinationRoot;
    if (!fileDestRoot) {
      if (persistedState?.volumes && persistedState.volumes[discIndex]?.destinationRoot) {
        fileDestRoot = persistedState.volumes[discIndex].destinationRoot;
      } else if (persistedState?.destinationMapping && persistedState.destinationMapping[discPlan.label]) {
        fileDestRoot = persistedState.destinationMapping[discPlan.label];
      } else {
        fileDestRoot = discDestinationRoot;
      }
    }

    const isFileDestAccessible = await isPathAccessible(fileDestRoot);
    const isPersistedVerified = (persistedRec && (persistedRec.state === 'VERIFIED' || persistedRec.state === 'verified' || persistedRec.state === 'DESTINATION_UNAVAILABLE'))
      || persistedCopiedSet.has(destRelPath.toLowerCase())
      || Array.from(persistedCopiedSet).some((p) => p.toLowerCase().endsWith(destRelPath.toLowerCase()));

    if (!isFileDestAccessible && isPersistedVerified) {
      // The destination where this file was completed is offline/detached.
      // Distinguish from PLANNED so continuation does not duplicate physical writes onto the new destination.
      offlineList.push(f);
      filesRecord[fileId] = {
        fileId,
        sourcePath,
        sourceRelPath: f.relPath || f.sourceRelPath || f.path || '',
        destinationRelPath: destRelPath,
        sizeBytes: plannedSize,
        state: 'DESTINATION_UNAVAILABLE',
        copiedBytes: plannedSize,
        sha256: persistedRec?.sha256 || f.sha256 || null,
        writtenToDiscIndex: discIndex,
        completedAt: persistedRec?.completedAt || new Date().toISOString(),
        destinationRoot: fileDestRoot,
      };
      continue;
    }

    // Physical destination is accessible, but file is missing -> demote to PLANNED (Truth Hierarchy Level 1)
    pendingList.push(f);
    filesRecord[fileId] = {
      fileId,
      sourcePath,
      sourceRelPath: f.relPath || f.sourceRelPath || f.path || '',
      destinationRelPath: destRelPath,
      sizeBytes: plannedSize,
      state: 'PLANNED',
      copiedBytes: 0,
      writtenToDiscIndex: discIndex,
    };
  }

  const isFullyVerified = plannedFiles.length > 0 && (verifiedList.length + offlineList.length) === plannedFiles.length;

  return {
    discIndex,
    discName: discPlan.label || `DISC_${String(discIndex).padStart(3, '0')}`,
    destinationRoot: discDestinationRoot,
    discPath,
    totalPlannedFiles: plannedFiles.length,
    totalPlannedBytes: plannedFiles.reduce((acc, f) => acc + (f.sizeBytes || 0), 0),
    verifiedFilesCount: verifiedList.length,
    offlineFilesCount: offlineList.length,
    verifiedBytes: verifiedList.reduce((acc, f) => acc + (f.sizeBytes || 0), 0) + offlineList.reduce((acc, f) => acc + (f.sizeBytes || 0), 0),
    pendingFilesCount: pendingList.length,
    pendingBytes: pendingList.reduce((acc, f) => acc + (f.sizeBytes || 0), 0),
    partialCount: partialList.length,
    corruptedCount: corruptedList.length,
    missingSourceCount: missingSourceList.length,
    sourceChangedCount: sourceChangedList.length,
    isFullyVerified,
    status: isFullyVerified ? 'finalized' : ((verifiedList.length > 0 || offlineList.length > 0) ? 'active' : 'pending'),
    files: filesRecord,
  };
}

/**
 * Reconstructs the complete execution state by reconciling all discs in the plan.
 *
 * @param {object} params
 * @param {object} params.plan
 * @param {object|null} params.persistedState
 * @param {object} params.destinationMapping
 * @param {string} params.outputPath
 * @param {string} params.projectName
 * @param {object} [params.options]
 * @returns {Promise<object>} Complete reconstructed ExecutionState
 */
async function reconstructExecutionState({
  plan,
  persistedState,
  destinationMapping = {},
  outputPath,
  projectName,
  options = {},
}) {
  if (!plan || !Array.isArray(plan.discs)) {
    throw new Error('Valid plan with discs array is required to reconstruct execution state.');
  }

  const volumesRecord = {};
  const allFilesRecord = {};
  let globalVerifiedFiles = 0;
  let globalVerifiedBytes = 0;
  let globalPlannedFiles = 0;
  let globalPlannedBytes = 0;

  const allDestinations = [
    ...(Array.isArray(options.destinations) ? options.destinations : []),
    ...(Array.isArray(persistedState?.destinations) ? persistedState.destinations : []),
    ...Object.values(destinationMapping || {}).map((p) => ({ path: p })),
    ...(outputPath ? [{ path: outputPath }] : []),
  ];

  for (let dIdx = 0; dIdx < plan.discs.length; dIdx++) {
    const discPlan = plan.discs[dIdx];
    const discNumber = discPlan.number || dIdx + 1;
    const discLabel = discPlan.label || `DISC_${String(discNumber).padStart(3, '0')}`;
    const discDestRoot = (destinationMapping && destinationMapping[discLabel])
      || (persistedState?.destinationMapping && persistedState.destinationMapping[discLabel])
      || outputPath;

    const volumeRes = await reconcileVolumeState({
      discIndex: discNumber,
      discPlan,
      discDestinationRoot: discDestRoot,
      projectName,
      persistedState,
      options: { ...options, destinations: allDestinations },
    });

    volumesRecord[discNumber] = {
      discIndex: discNumber,
      discName: discLabel,
      destinationRoot: discDestRoot,
      status: volumeRes.status,
      totalFiles: volumeRes.totalPlannedFiles,
      totalBytes: volumeRes.totalPlannedBytes,
      verifiedFiles: volumeRes.verifiedFilesCount,
      verifiedBytes: volumeRes.verifiedBytes,
      isFullyVerified: volumeRes.isFullyVerified,
    };

    Object.assign(allFilesRecord, volumeRes.files);
    globalVerifiedFiles += (volumeRes.verifiedFilesCount + (volumeRes.offlineFilesCount || 0));
    globalVerifiedBytes += volumeRes.verifiedBytes;
    globalPlannedFiles += volumeRes.totalPlannedFiles;
    globalPlannedBytes += volumeRes.totalPlannedBytes;
  }

  // Synthesize legacy copied array for 100% backward compatibility with prior tests
  const legacyCopied = [];
  if (Array.isArray(persistedState?.copied)) {
    for (const p of persistedState.copied) {
      if (p) legacyCopied.push(p);
    }
  }
  for (const [discNum, vol] of Object.entries(volumesRecord)) {
    const discFolder = getDiscFolderName(projectName, { label: vol.discName });
    for (const rec of Object.values(allFilesRecord)) {
      if (rec.writtenToDiscIndex === Number(discNum) && (rec.state === 'VERIFIED' || rec.state === 'DESTINATION_UNAVAILABLE')) {
        const fullRel = path.join(discFolder, rec.destinationRelPath);
        if (!legacyCopied.some((c) => c.toLowerCase().endsWith(fullRel.toLowerCase()) || c.toLowerCase().endsWith(rec.destinationRelPath.toLowerCase()))) {
          legacyCopied.push(path.join(vol.destinationRoot, fullRel));
        }
      }
    }
  }

  const isComplete = globalPlannedFiles > 0 && globalVerifiedFiles === globalPlannedFiles;

  return {
    schemaVersion: 4,
    buildId: persistedState?.buildId || (`build_${crypto.randomBytes(16).toString('hex')}`),
    projectId: persistedState?.projectId || null,
    projectName: projectName || persistedState?.projectName || null,
    outputPath,
    status: isComplete ? 'COMPLETED' : (persistedState?.paused ? 'PAUSED' : 'RUNNING'),
    volumes: volumesRecord,
    files: allFilesRecord,
    copied: legacyCopied,
    errors: Array.isArray(persistedState?.errors) ? persistedState.errors : [],
    stats: {
      totalPlannedFiles: globalPlannedFiles,
      totalPlannedBytes: globalPlannedBytes,
      verifiedFiles: globalVerifiedFiles,
      verifiedBytes: globalVerifiedBytes,
      pendingFiles: globalPlannedFiles - globalVerifiedFiles,
      pendingBytes: globalPlannedBytes - globalVerifiedBytes,
    },
    isComplete,
  };
}

/**
 * Generates the deterministic Delta Plan containing only uncopied/unverified work.
 * Preserves existing disc volume index assignments.
 *
 * @param {object} params
 * @param {object} params.plan Full authoritative build plan
 * @param {object} params.executionState Reconciled execution state
 * @returns {object} Delta plan object
 */
function generateDeltaPlan({ plan, executionState }) {
  if (!plan || !Array.isArray(plan.discs)) {
    throw new Error('Valid plan is required for delta generation.');
  }

  const filesMap = executionState?.files || {};
  let firstIncompleteDiscIndex = 0;
  let foundIncomplete = false;

  const deltaDiscs = [];
  let deltaTotalFiles = 0;
  let deltaTotalBytes = 0;

  for (let dIdx = 0; dIdx < plan.discs.length; dIdx++) {
    const disc = plan.discs[dIdx];
    const discNumber = disc.number || dIdx + 1;
    const discFiles = Array.isArray(disc.files) ? disc.files : [];

    const unverifiedFiles = [];
    for (const f of discFiles) {
      const fileId = f.fileId || generateFileId(f);
      const rec = filesMap[fileId];
      const isComplete = rec && (rec.state === 'VERIFIED' || rec.state === 'DESTINATION_UNAVAILABLE');
      if (!isComplete) {
        unverifiedFiles.push(f);
      }
    }

    if (unverifiedFiles.length > 0 && !foundIncomplete) {
      firstIncompleteDiscIndex = dIdx;
      foundIncomplete = true;
    }

    const discDeltaBytes = unverifiedFiles.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
    deltaTotalFiles += unverifiedFiles.length;
    deltaTotalBytes += discDeltaBytes;

    deltaDiscs.push({
      ...disc,
      discIndex: discNumber,
      files: unverifiedFiles,
      allFiles: discFiles,
      filesCount: unverifiedFiles.length,
      totalBytes: discDeltaBytes,
      isFullyVerified: unverifiedFiles.length === 0 && discFiles.length > 0,
    });
  }

  if (!foundIncomplete) {
    firstIncompleteDiscIndex = plan.discs.length;
  }

  return {
    planId: plan.planId || null,
    discStartIndex: firstIncompleteDiscIndex,
    originalTotalFiles: plan.totalFiles || plan.discs.reduce((acc, d) => acc + (d.files?.length || 0), 0),
    originalTotalBytes: plan.totalBytes || plan.discs.reduce((acc, d) => acc + (d.totalBytes || 0), 0),
    deltaTotalFiles,
    deltaTotalBytes,
    formattedDeltaSize: formatBytes(deltaTotalBytes),
    deltaDiscs,
    isComplete: deltaTotalFiles === 0,
  };
}

module.exports = {
  computeSha256,
  getDiscFolderName,
  reconcileVolumeState,
  reconstructExecutionState,
  generateDeltaPlan,
};
