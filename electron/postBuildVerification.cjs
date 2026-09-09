// MB50.12 — Authoritative Post-Build Verification Engine.
// Strictly READ-ONLY physical archive verification against authoritative plan and build state.
// Reuses existing authorities:
//  - Build identity / fingerprints  → electron/buildIdentity.cjs
//  - Build persistence              → electron/buildPersistence.cjs
//  - Destination inspection         → electron/destinationManager.cjs & electron/destinationChange.cjs
//  - Canonical .archive index       → electron/archiveIndex.cjs
//  - File classification / artifacts→ electron/reconcile.cjs

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const { computeSourceFingerprint, computePlanFingerprint, evaluateResume, diffSourceFiles } = require('./buildIdentity.cjs');
const { loadState } = require('./buildPersistence.cjs');
const { classifyArchiveFile } = require('./reconcile.cjs');
const { loadIndex, archiveFileName } = require('./archiveIndex.cjs');
const destinationManager = require('./destinationManager.cjs');
const destinationChange = require('./destinationChange.cjs');

const POST_BUILD_VERIFICATION_CODES = {
  MISSING_FILE: 'MISSING_FILE',
  UNEXPECTED_FILE: 'UNEXPECTED_FILE',
  SIZE_MISMATCH: 'SIZE_MISMATCH',
  HASH_MISMATCH: 'HASH_MISMATCH',
  WRONG_DESTINATION: 'WRONG_DESTINATION',
  WRONG_DISC: 'WRONG_DISC',
  UNEXPECTED_DIRECTORY: 'UNEXPECTED_DIRECTORY',
  PARTIAL_FILE: 'PARTIAL_FILE',
  ARCHIVE_INDEX_MISMATCH: 'ARCHIVE_INDEX_MISMATCH',
  BUILD_IDENTITY_MISMATCH: 'BUILD_IDENTITY_MISMATCH',
  SOURCE_IDENTITY_MISMATCH: 'SOURCE_IDENTITY_MISMATCH',
  DESTINATION_IDENTITY_MISMATCH: 'DESTINATION_IDENTITY_MISMATCH',
  DESTINATION_OWNERSHIP_CONFLICT: 'DESTINATION_OWNERSHIP_CONFLICT',
  DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE',
  DISC_FOLDER_MISSING: 'DISC_FOLDER_MISSING',
  PATH_TRAVERSAL_REJECTED: 'PATH_TRAVERSAL_REJECTED',
  EXPECTED_STATE_MISSING: 'EXPECTED_STATE_MISSING',
};

const POST_BUILD_VERIFICATION_STATUS = {
  VERIFIED: 'VERIFIED',
  VERIFIED_WITH_WARNINGS: 'VERIFIED_WITH_WARNINGS',
  VERIFICATION_FAILED: 'VERIFICATION_FAILED',
  VERIFICATION_CANCELLED: 'VERIFICATION_CANCELLED',
};

function toPosix(p) {
  return String(p || '').replace(/\\/g, '/');
}

function normalizeKey(p) {
  return toPosix(p).replace(/^\/+/, '').toLowerCase();
}

function sha256File(fullPath, signal, onChunk) {
  return new Promise((resolve, reject) => {
    if (signal && signal.cancelled) {
      const err = new Error('Verification cancelled');
      err.code = 'CANCELLED';
      return reject(err);
    }
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(fullPath, { highWaterMark: 1 << 20 });
    
    let cancelled = false;
    const checkCancel = () => {
      if (signal && signal.cancelled && !cancelled) {
        cancelled = true;
        stream.destroy();
        const err = new Error('Verification cancelled');
        err.code = 'CANCELLED';
        reject(err);
      }
    };

    stream.on('data', (chunk) => {
      checkCancel();
      if (!cancelled) {
        hash.update(chunk);
        if (onChunk) onChunk(chunk.length);
      }
    });
    stream.on('error', (err) => {
      if (!cancelled) reject(err);
    });
    stream.on('end', () => {
      if (!cancelled) resolve(hash.digest('hex'));
    });
  });
}

function isPathInside(childPath, parentPath) {
  const absParent = path.resolve(parentPath);
  const absChild = path.isAbsolute(childPath) ? path.resolve(childPath) : path.resolve(absParent, childPath);
  const rel = path.relative(absParent, absChild);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Performs deep, strictly read-only post-build physical verification.
 *
 * @param {object} params
 * @param {object|string} [params.buildState] Persisted build state object or path
 * @param {object} [params.plan] Archive plan object
 * @param {Array<object>} [params.destinations] Configured destination objects
 * @param {string} [params.projectId] Expected project ID
 * @param {string} [params.outputPath] Primary build output path
 * @param {object} [params.options] Optional parameters (signal, onProgress, checkHashes, verifyArchiveIndex)
 * @returns {Promise<object>} Verification report
 */
async function verifyPostBuild(params = {}) {
  const {
    buildState: buildStateOrPath,
    plan: directPlan,
    destinations: directDestinations = [],
    projectId: directProjectId,
    outputPath: directOutputPath,
    options = {},
  } = params;

  const startedAt = Date.now();
  const signal = options.signal || null;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const checkHashes = options.checkHashes !== false;
  const verifyArchiveIndex = options.verifyArchiveIndex !== false;

  const progress = (p) => {
    try { if (onProgress) onProgress(p); } catch {}
  };

  const cancelled = () => !!(signal && signal.cancelled);

  // Load build state if provided as path
  let state = null;
  if (typeof buildStateOrPath === 'string') {
    try {
      state = await loadState(buildStateOrPath);
    } catch (err) {
      state = null;
    }
  } else if (buildStateOrPath && typeof buildStateOrPath === 'object') {
    state = buildStateOrPath;
  }

  // Derive effective plan, destinations, projectId, and outputPath
  const plan = directPlan || state?.plan;
  const expectedProjectId = directProjectId || state?.projectId || plan?.projectId || null;
  const outputPath = directOutputPath || state?.outputPath || '';

  const configuredDestinations = (Array.isArray(directDestinations) && directDestinations.length > 0)
    ? directDestinations
    : (Array.isArray(state?.destinations) && state.destinations.length > 0 ? state.destinations : (outputPath ? [{ id: 'dest-1', path: outputPath, order: 0 }] : []));

  const discrepancies = [];
  const missingFiles = [];
  const unexpectedFiles = [];
  const sizeMismatches = [];
  const hashMismatches = [];
  const placementMismatches = [];
  const structuralMismatches = [];
  const partialFiles = [];
  const ownershipIssues = [];
  const identityMismatches = [];
  const unavailableDestinations = [];
  const verifiedFiles = [];
  const verifiedDiscs = [];
  const verifiedDestinations = [];

  const addDiscrepancy = (item) => {
    discrepancies.push(item);
    switch (item.code) {
      case POST_BUILD_VERIFICATION_CODES.MISSING_FILE:
        missingFiles.push(item);
        break;
      case POST_BUILD_VERIFICATION_CODES.UNEXPECTED_FILE:
        unexpectedFiles.push(item);
        break;
      case POST_BUILD_VERIFICATION_CODES.SIZE_MISMATCH:
        sizeMismatches.push(item);
        break;
      case POST_BUILD_VERIFICATION_CODES.HASH_MISMATCH:
        hashMismatches.push(item);
        break;
      case POST_BUILD_VERIFICATION_CODES.WRONG_DESTINATION:
      case POST_BUILD_VERIFICATION_CODES.WRONG_DISC:
        placementMismatches.push(item);
        break;
      case POST_BUILD_VERIFICATION_CODES.PARTIAL_FILE:
        partialFiles.push(item);
        break;
      case POST_BUILD_VERIFICATION_CODES.DESTINATION_OWNERSHIP_CONFLICT:
        ownershipIssues.push(item);
        break;
      case POST_BUILD_VERIFICATION_CODES.DESTINATION_UNAVAILABLE:
        unavailableDestinations.push(item);
        break;
      case POST_BUILD_VERIFICATION_CODES.BUILD_IDENTITY_MISMATCH:
      case POST_BUILD_VERIFICATION_CODES.SOURCE_IDENTITY_MISMATCH:
      case POST_BUILD_VERIFICATION_CODES.DESTINATION_IDENTITY_MISMATCH:
        identityMismatches.push(item);
        break;
      case POST_BUILD_VERIFICATION_CODES.DISC_FOLDER_MISSING:
      case POST_BUILD_VERIFICATION_CODES.UNEXPECTED_DIRECTORY:
      case POST_BUILD_VERIFICATION_CODES.PATH_TRAVERSAL_REJECTED:
      case POST_BUILD_VERIFICATION_CODES.ARCHIVE_INDEX_MISMATCH:
      default:
        structuralMismatches.push(item);
        break;
    }
  };

  if (!plan || !Array.isArray(plan.discs)) {
    addDiscrepancy({
      code: POST_BUILD_VERIFICATION_CODES.EXPECTED_STATE_MISSING,
      message: 'No archive plan provided or available in state for post-build verification.',
      severity: 'BLOCKING',
    });
    return buildReport({
      status: POST_BUILD_VERIFICATION_STATUS.VERIFICATION_FAILED,
      startedAt,
      plan,
      expectedProjectId,
      discrepancies,
      missingFiles,
      unexpectedFiles,
      sizeMismatches,
      hashMismatches,
      placementMismatches,
      structuralMismatches,
      partialFiles,
      ownershipIssues,
      identityMismatches,
      unavailableDestinations,
      verifiedFiles,
      verifiedDiscs,
      verifiedDestinations,
    });
  }

  // Level 1: Build & Source Identity
  progress({ phase: 'identity', current: '' });
  if (state) {
    if (expectedProjectId && state.projectId && state.projectId !== expectedProjectId) {
      addDiscrepancy({
        code: POST_BUILD_VERIFICATION_CODES.BUILD_IDENTITY_MISMATCH,
        message: `Persisted build project ID (${state.projectId}) does not match expected project ID (${expectedProjectId}).`,
        target: state.buildId || '',
        severity: 'BLOCKING',
      });
    }

    if (state.sourceFingerprint && plan) {
      const expectedSourceFp = computeSourceFingerprint(plan);
      if (state.sourceFingerprint !== expectedSourceFp) {
        addDiscrepancy({
          code: POST_BUILD_VERIFICATION_CODES.SOURCE_IDENTITY_MISMATCH,
          message: 'Persisted source fingerprint differs from expected plan source fingerprint.',
          target: state.buildId || '',
          severity: 'BLOCKING',
        });
      }
    }
  }

  if (cancelled()) {
    return buildReport({
      status: POST_BUILD_VERIFICATION_STATUS.VERIFICATION_CANCELLED,
      startedAt,
      plan,
      expectedProjectId,
      discrepancies,
      missingFiles,
      unexpectedFiles,
      sizeMismatches,
      hashMismatches,
      placementMismatches,
      structuralMismatches,
      partialFiles,
      ownershipIssues,
      identityMismatches,
      unavailableDestinations,
      verifiedFiles,
      verifiedDiscs,
      verifiedDestinations,
    });
  }

  // Level 2: Destination Identity & Ownership
  progress({ phase: 'destinations', current: '' });
  const destinationsMap = new Map();
  for (let i = 0; i < configuredDestinations.length; i++) {
    const d = configuredDestinations[i];
    const destId = d.id || ('dest_' + (i + 1));
    const destPath = d.path;
    const destOrder = typeof d.order === 'number' ? d.order : i;

    if (!destPath || typeof destPath !== 'string' || !fs.existsSync(destPath)) {
      addDiscrepancy({
        code: POST_BUILD_VERIFICATION_CODES.DESTINATION_UNAVAILABLE,
        message: `Destination folder does not exist or is inaccessible: ${destPath}`,
        destinationId: destId,
        destinationPath: destPath,
        destinationOrder: destOrder,
        severity: 'BLOCKING',
      });
      continue;
    }

    // Ownership check via destinationChange / destinationManager
    const evalRes = await destinationChange.evaluateDestinationAvailability(d, {
      projectId: expectedProjectId,
      safetyMarginPercent: plan.safetyMarginPercent ?? 5,
    });

    if (!evalRes.ok) {
      if (evalRes.code === destinationChange.DESTINATION_CHANGE_CODES.DESTINATION_FOREIGN_OWNERSHIP) {
        addDiscrepancy({
          code: POST_BUILD_VERIFICATION_CODES.DESTINATION_OWNERSHIP_CONFLICT,
          message: evalRes.error || `Destination contains an archive from another project: ${destPath}`,
          destinationId: destId,
          destinationPath: destPath,
          destinationOrder: destOrder,
          severity: 'BLOCKING',
        });
      } else if (evalRes.code === destinationChange.DESTINATION_CHANGE_CODES.DESTINATION_IDENTITY_CHANGED) {
        addDiscrepancy({
          code: POST_BUILD_VERIFICATION_CODES.DESTINATION_IDENTITY_MISMATCH,
          message: evalRes.error || `Destination physical media identity changed: ${destPath}`,
          destinationId: destId,
          destinationPath: destPath,
          destinationOrder: destOrder,
          severity: 'BLOCKING',
        });
      } else {
        addDiscrepancy({
          code: POST_BUILD_VERIFICATION_CODES.DESTINATION_UNAVAILABLE,
          message: evalRes.error || `Destination failed availability evaluation: ${destPath}`,
          destinationId: destId,
          destinationPath: destPath,
          destinationOrder: destOrder,
          severity: 'BLOCKING',
        });
      }
      continue;
    }

    destinationsMap.set(destId, {
      id: destId,
      path: destPath,
      order: destOrder,
      mediaId: evalRes.mediaId || d.mediaId || null,
    });

    verifiedDestinations.push({
      id: destId,
      path: destPath,
      order: destOrder,
      status: 'VERIFIED',
    });
  }

  if (cancelled()) {
    return buildReport({
      status: POST_BUILD_VERIFICATION_STATUS.VERIFICATION_CANCELLED,
      startedAt,
      plan,
      expectedProjectId,
      discrepancies,
      missingFiles,
      unexpectedFiles,
      sizeMismatches,
      hashMismatches,
      placementMismatches,
      structuralMismatches,
      partialFiles,
      ownershipIssues,
      identityMismatches,
      unavailableDestinations,
      verifiedFiles,
      verifiedDiscs,
      verifiedDestinations,
    });
  }

  // Level 3 & Level 4: Discs and File-Level Physical Verification
  const totalPlannedFiles = plan.discs.reduce((sum, d) => sum + (Array.isArray(d.files) ? d.files.length : 0), 0);
  let filesCheckedCount = 0;

  // Track all planned physical paths per disc to detect unexpected files later
  const plannedPhysicalByDisc = new Map(); // discKey -> Map(normKey -> plannedFileObj)
  const discFolderMap = new Map(); // discLabel -> physicalDiscDirPath

  for (let discIdx = 0; discIdx < plan.discs.length; discIdx++) {
    if (cancelled()) break;
    const disc = plan.discs[discIdx];
    const discLabel = disc.discLabel || disc.label || ('DISC_' + String(discIdx + 1).padStart(3, '0'));
    const discNumber = typeof disc.discNumber === 'number' ? disc.discNumber : (discIdx + 1);

    // Resolve assigned destination for this disc
    let destObj = null;
    if (disc.destinationId && destinationsMap.has(disc.destinationId)) {
      destObj = destinationsMap.get(disc.destinationId);
    } else if (typeof disc.destinationPath === 'string' && disc.destinationPath) {
      destObj = Array.from(destinationsMap.values()).find((d) => path.resolve(d.path) === path.resolve(disc.destinationPath)) || { id: 'dest-custom', path: disc.destinationPath, order: discIdx };
    } else if (configuredDestinations.length > 0) {
      destObj = configuredDestinations[Math.min(discIdx, configuredDestinations.length - 1)];
    }

    if (!destObj || !destObj.path || !fs.existsSync(destObj.path)) {
      addDiscrepancy({
        code: POST_BUILD_VERIFICATION_CODES.DISC_FOLDER_MISSING,
        message: `Destination for disc ${discLabel} is not available: ${destObj?.path || 'unknown'}`,
        discLabel,
        discNumber,
        destinationId: destObj?.id || '',
        destinationPath: destObj?.path || '',
        severity: 'BLOCKING',
      });
      // Mark all files on this disc as missing
      for (const f of disc.files || []) {
        addDiscrepancy({
          code: POST_BUILD_VERIFICATION_CODES.MISSING_FILE,
          message: `File missing because destination is unavailable: ${f.name || f.path}`,
          fileName: f.name || path.basename(f.path),
          expectedPath: f.destPath || '',
          discLabel,
          discNumber,
          expectedSize: f.sizeBytes ?? f.size ?? 0,
          expectedSha256: f.sha256 || null,
          severity: 'BLOCKING',
        });
      }
      continue;
    }

    // Find actual physical disc directory in destObj.path
    // Can be either:
    //  1. destObj.path directly if disc folder was placed inside or root itself
    //  2. "<projectName> - <discLabel>"
    //  3. "<discLabel>"
    const projectName = plan.projectName || path.basename(destObj.path);
    const expectedDirName1 = `${projectName} - ${discLabel}`;
    const expectedDirName2 = discLabel;

    let actualDiscDir = null;
    if (fs.existsSync(path.join(destObj.path, expectedDirName1))) {
      actualDiscDir = path.join(destObj.path, expectedDirName1);
    } else if (fs.existsSync(path.join(destObj.path, expectedDirName2))) {
      actualDiscDir = path.join(destObj.path, expectedDirName2);
    } else {
      // Check if root entries have a folder ending with ` - ${discLabel}`
      try {
        const entries = fs.readdirSync(destObj.path, { withFileTypes: true });
        const match = entries.find((e) => e.isDirectory() && (e.name.endsWith(` - ${discLabel}`) || e.name === discLabel));
        if (match) actualDiscDir = path.join(destObj.path, match.name);
      } catch {}
    }

    // Fallback: If disc has files with absolute destPath, check parent directory of first file
    if (!actualDiscDir && Array.isArray(disc.files) && disc.files.length > 0 && disc.files[0].destPath) {
      const parent = path.dirname(disc.files[0].destPath);
      if (fs.existsSync(parent)) {
        actualDiscDir = parent;
      }
    }

    if (!actualDiscDir || !fs.existsSync(actualDiscDir)) {
      addDiscrepancy({
        code: POST_BUILD_VERIFICATION_CODES.DISC_FOLDER_MISSING,
        message: `Disc folder for ${discLabel} does not exist at destination ${destObj.path}`,
        discLabel,
        discNumber,
        destinationId: destObj.id,
        destinationPath: destObj.path,
        expectedFolderName: expectedDirName1,
        severity: 'BLOCKING',
      });
      for (const f of disc.files || []) {
        addDiscrepancy({
          code: POST_BUILD_VERIFICATION_CODES.MISSING_FILE,
          message: `File missing because disc folder does not exist: ${f.name || f.path}`,
          fileName: f.name || path.basename(f.path),
          expectedPath: f.destPath || '',
          discLabel,
          discNumber,
          expectedSize: f.sizeBytes ?? f.size ?? 0,
          expectedSha256: f.sha256 || null,
          severity: 'BLOCKING',
        });
      }
      continue;
    }

    discFolderMap.set(discLabel, actualDiscDir);

    const plannedMapForThisDisc = new Map();
    plannedPhysicalByDisc.set(discLabel, plannedMapForThisDisc);

    let discFilesVerified = 0;
    let discFilesFailed = 0;

    // Verify all planned files on this disc
    const plannedFiles = Array.isArray(disc.files) ? disc.files : [];
    for (const file of plannedFiles) {
      if (cancelled()) break;
      filesCheckedCount++;
      progress({
        phase: 'files',
        checked: filesCheckedCount,
        total: totalPlannedFiles,
        percent: Math.round((filesCheckedCount / Math.max(1, totalPlannedFiles)) * 100),
        current: file.name || path.basename(file.path),
      });

      const fileName = file.name || path.basename(file.path);
      const expectedSize = typeof file.sizeBytes === 'number' ? file.sizeBytes : (file.size || 0);
      const expectedSha256 = file.sha256 || null;

      // Determine expected physical file path
      let expectedFilePath = file.destPath;
      if (!expectedFilePath) {
        const rel = file.relativePath || file.name || path.basename(file.path);
        expectedFilePath = path.join(actualDiscDir, rel);
      } else if (!path.isAbsolute(expectedFilePath)) {
        if (expectedFilePath.startsWith(path.basename(actualDiscDir)) || expectedFilePath.startsWith(discLabel)) {
          expectedFilePath = path.join(destObj.path, expectedFilePath);
        } else {
          expectedFilePath = path.join(actualDiscDir, expectedFilePath);
        }
      }

      // Check path containment (no traversal outside destination disc dir)
      if (!isPathInside(expectedFilePath, destObj.path)) {
        addDiscrepancy({
          code: POST_BUILD_VERIFICATION_CODES.PATH_TRAVERSAL_REJECTED,
          message: `Planned file destination path escapes destination root: ${expectedFilePath}`,
          fileName,
          expectedPath: expectedFilePath,
          discLabel,
          discNumber,
          severity: 'BLOCKING',
        });
        discFilesFailed++;
        continue;
      }

      const relToDisc = path.relative(actualDiscDir, expectedFilePath);
      plannedMapForThisDisc.set(normalizeKey(relToDisc), {
        file,
        expectedFilePath,
        expectedSize,
        expectedSha256,
        discLabel,
        discNumber,
        destinationId: destObj.id,
      });

      // 1. Existence check
      if (!fs.existsSync(expectedFilePath)) {
        const partPath = expectedFilePath + '.part';
        if (fs.existsSync(partPath)) {
          addDiscrepancy({
            code: POST_BUILD_VERIFICATION_CODES.PARTIAL_FILE,
            message: `Incomplete .part file found instead of completed archive file: ${fileName}`,
            fileName,
            expectedPath: expectedFilePath,
            actualPath: partPath,
            discLabel,
            discNumber,
            destinationId: destObj.id,
            severity: 'BLOCKING',
          });
        } else {
          addDiscrepancy({
            code: POST_BUILD_VERIFICATION_CODES.MISSING_FILE,
            message: `Planned file does not exist in destination disc: ${fileName}`,
            fileName,
            expectedPath: expectedFilePath,
            discLabel,
            discNumber,
            expectedSize,
            expectedSha256,
            destinationId: destObj.id,
            severity: 'BLOCKING',
          });
        }
        discFilesFailed++;
        continue;
      }

      // 2. Stat check & Size check
      let st = null;
      try {
        st = fs.statSync(expectedFilePath);
      } catch (statErr) {
        addDiscrepancy({
          code: POST_BUILD_VERIFICATION_CODES.MISSING_FILE,
          message: `Failed to stat destination file: ${statErr.message}`,
          fileName,
          expectedPath: expectedFilePath,
          discLabel,
          discNumber,
          severity: 'BLOCKING',
        });
        discFilesFailed++;
        continue;
      }

      if (!st.isFile()) {
        addDiscrepancy({
          code: POST_BUILD_VERIFICATION_CODES.UNEXPECTED_DIRECTORY,
          message: `Expected file path is a directory, not a file: ${expectedFilePath}`,
          fileName,
          expectedPath: expectedFilePath,
          discLabel,
          discNumber,
          severity: 'BLOCKING',
        });
        discFilesFailed++;
        continue;
      }

      if (st.size !== expectedSize) {
        addDiscrepancy({
          code: POST_BUILD_VERIFICATION_CODES.SIZE_MISMATCH,
          message: `Physical file size (${st.size} bytes) does not match planned size (${expectedSize} bytes): ${fileName}`,
          fileName,
          expectedPath: expectedFilePath,
          actualSize: st.size,
          expectedSize,
          discLabel,
          discNumber,
          destinationId: destObj.id,
          severity: 'BLOCKING',
        });
        discFilesFailed++;
        continue;
      }

      // 3. SHA-256 Hash check
      let actualHash = null;
      if (checkHashes) {
        try {
          actualHash = await sha256File(expectedFilePath, signal);
        } catch (hashErr) {
          if (hashErr && hashErr.code === 'CANCELLED') {
            break;
          }
          addDiscrepancy({
            code: POST_BUILD_VERIFICATION_CODES.HASH_MISMATCH,
            message: `Failed to compute hash of physical file: ${hashErr.message}`,
            fileName,
            expectedPath: expectedFilePath,
            discLabel,
            discNumber,
            destinationId: destObj.id,
            severity: 'BLOCKING',
          });
          discFilesFailed++;
          continue;
        }

        if (expectedSha256 && actualHash.toLowerCase() !== expectedSha256.toLowerCase()) {
          addDiscrepancy({
            code: POST_BUILD_VERIFICATION_CODES.HASH_MISMATCH,
            message: `Physical file SHA-256 (${actualHash}) does not match expected SHA-256 (${expectedSha256}): ${fileName}`,
            fileName,
            expectedPath: expectedFilePath,
            actualSha256: actualHash,
            expectedSha256,
            discLabel,
            discNumber,
            destinationId: destObj.id,
            severity: 'BLOCKING',
          });
          discFilesFailed++;
          continue;
        }
      }

      discFilesVerified++;
      verifiedFiles.push({
        fileName,
        path: expectedFilePath,
        relPath: toPosix(relToDisc),
        discLabel,
        discNumber,
        destinationId: destObj.id,
        sizeBytes: st.size,
        sha256: actualHash || expectedSha256,
        status: 'VERIFIED',
      });
    }

    verifiedDiscs.push({
      discLabel,
      discNumber,
      destinationId: destObj.id,
      destinationPath: destObj.path,
      folderPath: actualDiscDir,
      plannedCount: plannedFiles.length,
      verifiedCount: discFilesVerified,
      failedCount: discFilesFailed,
      status: discFilesFailed === 0 && discFilesVerified === plannedFiles.length ? 'VERIFIED' : 'FAILED',
    });
  }

  if (cancelled()) {
    return buildReport({
      status: POST_BUILD_VERIFICATION_STATUS.VERIFICATION_CANCELLED,
      startedAt,
      plan,
      expectedProjectId,
      discrepancies,
      missingFiles,
      unexpectedFiles,
      sizeMismatches,
      hashMismatches,
      placementMismatches,
      structuralMismatches,
      partialFiles,
      ownershipIssues,
      identityMismatches,
      unavailableDestinations,
      verifiedFiles,
      verifiedDiscs,
      verifiedDestinations,
    });
  }

  // Level 5: Unexpected Files & Leftover .part scan in all disc directories
  progress({ phase: 'unexpected', current: '' });
  const scannedDiscDirs = new Set();
  for (const p of discFolderMap.values()) {
    scannedDiscDirs.add(path.resolve(p));
  }

  for (const [discLabel, discDirPath] of discFolderMap.entries()) {
    if (cancelled()) break;
    const plannedMap = plannedPhysicalByDisc.get(discLabel) || new Map();
    const catalogBasename = `Catalog ${path.basename(discDirPath)} - ${discLabel}.html`;

    // Walk all files in disc directory
    const walkPhysical = (dir, rel) => {
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const e of entries) {
        const full = path.join(dir, e.name);
        const relPosix = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) {
          // If directory is thumbs, skip walking files inside thumbs
          if (e.name.toLowerCase() === 'thumbs') continue;
          walkPhysical(full, relPosix);
        } else if (e.isFile()) {
          const kind = classifyArchiveFile(relPosix, catalogBasename);
          if (kind === 'temp') {
            addDiscrepancy({
              code: POST_BUILD_VERIFICATION_CODES.PARTIAL_FILE,
              message: `Stray temporary / .part file found in archive disc: ${relPosix}`,
              fileName: e.name,
              discLabel,
              actualPath: full,
              relPath: toPosix(relPosix),
              severity: 'BLOCKING',
            });
          } else if (kind === 'data') {
            const key = normalizeKey(relPosix);
            if (!plannedMap.has(key)) {
              addDiscrepancy({
                code: POST_BUILD_VERIFICATION_CODES.UNEXPECTED_FILE,
                message: `Unexpected payload file physically present in archive disc: ${relPosix}`,
                fileName: e.name,
                discLabel,
                actualPath: full,
                relPath: toPosix(relPosix),
                actualSize: fs.statSync(full).size,
                severity: 'BLOCKING',
              });
            }
          }
        }
      }
    };

    walkPhysical(discDirPath, '');
  }

  // Scan destination roots for any UNPLANNED disc directories
  for (const dest of configuredDestinations) {
    if (!dest || !dest.path || !fs.existsSync(dest.path)) continue;
    let rootEntries = [];
    try {
      rootEntries = fs.readdirSync(dest.path, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const e of rootEntries) {
      const full = path.join(dest.path, e.name);
      if (e.isDirectory()) {
        if (/ - DISC_\d+$/i.test(e.name) || /^DISC_\d+$/i.test(e.name)) {
          if (!scannedDiscDirs.has(path.resolve(full))) {
            addDiscrepancy({
              code: POST_BUILD_VERIFICATION_CODES.UNEXPECTED_DIRECTORY,
              message: `Unexpected disc folder physically present on destination: ${e.name}`,
              destinationId: dest.id,
              destinationPath: dest.path,
              target: full,
              severity: 'BLOCKING',
            });

            const walkUnplanned = (dir, rel) => {
              let subEntries = [];
              try { subEntries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
              for (const se of subEntries) {
                const subFull = path.join(dir, se.name);
                const subRel = rel ? `${rel}/${se.name}` : se.name;
                if (se.isDirectory()) {
                  if (se.name.toLowerCase() === 'thumbs') continue;
                  walkUnplanned(subFull, subRel);
                } else if (se.isFile()) {
                  const kind = classifyArchiveFile(subRel, '');
                  if (kind === 'data') {
                    addDiscrepancy({
                      code: POST_BUILD_VERIFICATION_CODES.UNEXPECTED_FILE,
                      message: `Unexpected file inside unplanned disc folder: ${subRel}`,
                      fileName: se.name,
                      actualPath: subFull,
                      relPath: toPosix(subRel),
                      actualSize: fs.statSync(subFull).size,
                      severity: 'BLOCKING',
                    });
                  }
                }
              }
            };
            walkUnplanned(full, '');
          }
        }
      }
    }
  }

  // Level 6: Canonical .archive Consistency Validation
  if (verifyArchiveIndex && !cancelled()) {
    progress({ phase: 'archiveIndex', current: '' });
    // Check root and Disc 1 index copies
    const searchDirs = [outputPath];
    if (discFolderMap.has('DISC_001')) {
      searchDirs.push(discFolderMap.get('DISC_001'));
    }

    for (const sDir of searchDirs) {
      if (!sDir || !fs.existsSync(sDir)) continue;
      try {
        const entries = fs.readdirSync(sDir, { withFileTypes: true });
        for (const e of entries) {
          if (e.isFile() && e.name.toLowerCase().endsWith('.archive')) {
            const archiveFullPath = path.join(sDir, e.name);
            try {
              const loaded = await loadIndex(archiveFullPath);
              if (loaded) {
                if (expectedProjectId && loaded.project?.projectId && loaded.project.projectId !== expectedProjectId) {
                  addDiscrepancy({
                    code: POST_BUILD_VERIFICATION_CODES.ARCHIVE_INDEX_MISMATCH,
                    message: `Canonical .archive projectId (${loaded.project.projectId}) does not match expected project ID (${expectedProjectId}).`,
                    target: archiveFullPath,
                    severity: 'BLOCKING',
                  });
                }
              }
            } catch (archErr) {
              addDiscrepancy({
                code: POST_BUILD_VERIFICATION_CODES.ARCHIVE_INDEX_MISMATCH,
                message: `Canonical .archive is corrupt or invalid: ${archErr.message}`,
                target: archiveFullPath,
                severity: 'BLOCKING',
              });
            }
          }
        }
      } catch {}
    }
  }

  // Overall Status Calculation
  let status = POST_BUILD_VERIFICATION_STATUS.VERIFIED;
  if (cancelled()) {
    status = POST_BUILD_VERIFICATION_STATUS.VERIFICATION_CANCELLED;
  } else if (
    missingFiles.length > 0 ||
    unexpectedFiles.length > 0 ||
    sizeMismatches.length > 0 ||
    hashMismatches.length > 0 ||
    placementMismatches.length > 0 ||
    structuralMismatches.length > 0 ||
    partialFiles.length > 0 ||
    ownershipIssues.length > 0 ||
    identityMismatches.length > 0 ||
    unavailableDestinations.length > 0
  ) {
    status = POST_BUILD_VERIFICATION_STATUS.VERIFICATION_FAILED;
  } else if (discrepancies.length > 0) {
    status = POST_BUILD_VERIFICATION_STATUS.VERIFIED_WITH_WARNINGS;
  }

  return buildReport({
    status,
    startedAt,
    plan,
    expectedProjectId,
    discrepancies,
    missingFiles,
    unexpectedFiles,
    sizeMismatches,
    hashMismatches,
    placementMismatches,
    structuralMismatches,
    partialFiles,
    ownershipIssues,
    identityMismatches,
    unavailableDestinations,
    verifiedFiles,
    verifiedDiscs,
    verifiedDestinations,
  });
}

function sortDiscrepancies(items) {
  return items.slice().sort((a, b) => {
    const destA = a.destinationOrder ?? (a.destinationId || '');
    const destB = b.destinationOrder ?? (b.destinationId || '');
    if (destA !== destB) return String(destA).localeCompare(String(destB));

    const discA = a.discNumber ?? (a.discLabel || '');
    const discB = b.discNumber ?? (b.discLabel || '');
    if (discA !== discB) return String(discA).localeCompare(String(discB));

    const pathA = a.relPath || a.fileName || a.expectedPath || a.target || '';
    const pathB = b.relPath || b.fileName || b.expectedPath || b.target || '';
    return String(pathA).localeCompare(String(pathB));
  });
}

function buildReport(args) {
  const {
    status,
    startedAt,
    plan,
    expectedProjectId,
    discrepancies,
    missingFiles,
    unexpectedFiles,
    sizeMismatches,
    hashMismatches,
    placementMismatches,
    structuralMismatches,
    partialFiles,
    ownershipIssues,
    identityMismatches,
    unavailableDestinations,
    verifiedFiles,
    verifiedDiscs,
    verifiedDestinations,
  } = args;

  const totalPlannedFiles = plan?.totalFiles ?? (plan?.discs?.reduce((sum, d) => sum + (d.files?.length || 0), 0) || 0);
  const totalPlannedBytes = plan?.totalBytes ?? 0;

  return {
    verified: status === POST_BUILD_VERIFICATION_STATUS.VERIFIED || status === POST_BUILD_VERIFICATION_STATUS.VERIFIED_WITH_WARNINGS,
    status,
    expectedProjectId,
    projectName: plan?.projectName || '',
    totalPlannedFiles,
    totalPlannedBytes,
    verifiedFilesCount: verifiedFiles.length,
    missingFilesCount: missingFiles.length,
    unexpectedFilesCount: unexpectedFiles.length,
    sizeMismatchesCount: sizeMismatches.length,
    hashMismatchesCount: hashMismatches.length,
    placementMismatchesCount: placementMismatches.length,
    partialFilesCount: partialFiles.length,
    discrepanciesCount: discrepancies.length,
    discrepancies: sortDiscrepancies(discrepancies),
    missingFiles: sortDiscrepancies(missingFiles),
    unexpectedFiles: sortDiscrepancies(unexpectedFiles),
    sizeMismatches: sortDiscrepancies(sizeMismatches),
    hashMismatches: sortDiscrepancies(hashMismatches),
    placementMismatches: sortDiscrepancies(placementMismatches),
    structuralMismatches: sortDiscrepancies(structuralMismatches),
    partialFiles: sortDiscrepancies(partialFiles),
    ownershipIssues: sortDiscrepancies(ownershipIssues),
    identityMismatches: sortDiscrepancies(identityMismatches),
    unavailableDestinations: sortDiscrepancies(unavailableDestinations),
    verifiedFiles: sortDiscrepancies(verifiedFiles),
    discs: verifiedDiscs.slice().sort((a, b) => (a.discNumber || 0) - (b.discNumber || 0)),
    destinations: verifiedDestinations.slice().sort((a, b) => (a.order || 0) - (b.order || 0)),
    durationMs: Date.now() - startedAt,
    verifiedAt: new Date().toISOString(),
  };
}

module.exports = {
  POST_BUILD_VERIFICATION_CODES,
  POST_BUILD_VERIFICATION_STATUS,
  verifyPostBuild,
  sha256File,
};
