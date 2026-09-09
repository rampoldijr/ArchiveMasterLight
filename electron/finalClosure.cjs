// MB50.14 — Authoritative Final .archive Closure Engine
//
// Formally determines closure eligibility and performs atomic, evidence-based
// canonical archive closure and sealing.
//
// REUSES EXISTING AUTHORITIES:
//   - Canonical Archive: electron/archiveIndex.cjs
//   - Build Identity: electron/buildIdentity.cjs
//   - Build Persistence: electron/buildPersistence.cjs
//   - Post-Build Verification: electron/postBuildVerification.cjs
//   - Reconciliation Engine: electron/reconciliation.cjs
//   - Destination Management: electron/destinationManager.cjs & electron/mediaIdentity.cjs
//   - Dynamic Destination Changes: electron/destinationChange.cjs
//   - Pre-Build Validation Gate: electron/preBuildValidation.cjs
//   - Planning Authority: electron/plan.cjs
//
// FROZEN INVARIANTS:
//   - Source is 100% READ-ONLY (stats.atime permanently forbidden).
//   - Completed physical work is strictly protected and never rewritten.
//   - No false closure: an archive is closed ONLY after successful atomic sealing.
//   - Single Safety Margin applied once without double-deduction.
//   - Never Split a Day preserved.
//   - Excluded duplicates remain excluded.
//   - Closed archives are immutable against normal build flows and not resumable.
//   - English-only user-facing messages.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const archiveIndex = require('./archiveIndex.cjs');
const { computeSourceFingerprint, computePlanFingerprint, diffSourceFiles } = require('./buildIdentity.cjs');
const buildPersistence = require('./buildPersistence.cjs');
const postBuildVerification = require('./postBuildVerification.cjs');
const reconciliation = require('./reconciliation.cjs');
const destinationManager = require('./destinationManager.cjs');
const { inspectMedia } = require('./mediaIdentity.cjs');

const CLOSURE_STATUS = Object.freeze({
  ELIGIBLE: 'ELIGIBLE',
  CLOSED: 'CLOSED',
  ALREADY_CLOSED: 'ALREADY_CLOSED',
  BLOCKED: 'BLOCKED',
  UNSAFE: 'UNSAFE',
  INVALID_STATE: 'INVALID_STATE',
});

const CLOSURE_CODES = Object.freeze({
  INCOMPLETE_BUILD: 'INCOMPLETE_BUILD',
  MISSING_FILE: 'MISSING_FILE',
  FILE_CONFLICT: 'FILE_CONFLICT',
  UNEXPECTED_FILE: 'UNEXPECTED_FILE',
  INCOMPLETE_PART: 'INCOMPLETE_PART',
  PERSISTENCE_MISMATCH: 'PERSISTENCE_MISMATCH',
  DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE',
  DESTINATION_IDENTITY_CHANGED: 'DESTINATION_IDENTITY_CHANGED',
  DESTINATION_OWNERSHIP_CONFLICT: 'DESTINATION_OWNERSHIP_CONFLICT',
  PLAN_MISMATCH: 'PLAN_MISMATCH',
  SOURCE_IDENTITY_MISMATCH: 'SOURCE_IDENTITY_MISMATCH',
  ARCHIVE_IDENTITY_MISMATCH: 'ARCHIVE_IDENTITY_MISMATCH',
  RECONCILIATION_REQUIRED: 'RECONCILIATION_REQUIRED',
  RECONCILIATION_UNSAFE: 'RECONCILIATION_UNSAFE',
  ARCHIVE_INDEX_INVALID: 'ARCHIVE_INDEX_INVALID',
  ARCHIVE_ALREADY_CLOSED: 'ARCHIVE_ALREADY_CLOSED',
  CLOSURE_STATE_INVALID: 'CLOSURE_STATE_INVALID',
  PATH_TRAVERSAL_REJECTED: 'PATH_TRAVERSAL_REJECTED',
  POST_BUILD_VERIFICATION_REQUIRED: 'POST_BUILD_VERIFICATION_REQUIRED',
  POST_BUILD_VERIFICATION_FAILED: 'POST_BUILD_VERIFICATION_FAILED',
  CLOSURE_WRITE_FAILED: 'CLOSURE_WRITE_FAILED',
  CLOSURE_CONFIRMATION_FAILED: 'CLOSURE_CONFIRMATION_FAILED',
});

function toPosix(p) {
  return String(p || '').replace(/\\/g, '/');
}

function isPathInside(childPath, parentPath) {
  const absParent = path.resolve(parentPath);
  const absChild = path.isAbsolute(childPath) ? path.resolve(childPath) : path.resolve(absParent, childPath);
  const rel = path.relative(absParent, absChild);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function computeClosureHash(closurePayload) {
  const json = JSON.stringify(closurePayload, Object.keys(closurePayload).sort());
  return crypto.createHash('sha256').update(json, 'utf8').digest('hex');
}

/**
 * Evaluates whether an archive is eligible for final closure.
 * Deterministic and strictly read-only.
 *
 * @param {object} params
 * @returns {Promise<object>} ClosureEligibilityReport
 */
async function evaluateFinalClosureEligibility(params = {}) {
  const {
    plan,
    destinations: rawDestinations = [],
    projectId: rawProjectId,
    projectName: rawProjectName,
    outputPath: rawOutputPath,
    buildState: buildStateOrPath,
    verificationResult: preVerificationResult,
    reconciliationResult: preReconciliationResult,
    options = {},
  } = params;

  const evaluatedAt = Date.now();
  const issues = [];

  // 1. Basic Parameter Validation
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.discs) || plan.discs.length === 0) {
    issues.push({
      code: CLOSURE_CODES.PLAN_MISMATCH,
      message: 'Archive plan is missing or invalid.',
      severity: 'BLOCKING',
    });
    return {
      ok: false,
      status: CLOSURE_STATUS.INVALID_STATE,
      eligible: false,
      alreadyClosed: false,
      canProceed: false,
      message: 'Archive plan is missing or invalid.',
      projectId: rawProjectId || null,
      projectName: rawProjectName || null,
      buildId: null,
      sourceFingerprint: null,
      planFingerprint: null,
      issues,
      evaluatedAt,
    };
  }

  const projectId = rawProjectId || plan.projectId || null;
  const projectName = rawProjectName || plan.projectName || 'My Archive';
  const effectiveOutputPath = rawOutputPath || plan.outputPath || (rawDestinations[0]?.path) || '';

  // 2. Compute Identifiers & Fingerprints
  const sourceFingerprint = computeSourceFingerprint(plan);
  const planFingerprint = computePlanFingerprint(plan);

  // 3. Normalize Destinations
  const destinations = Array.isArray(rawDestinations) && rawDestinations.length > 0
    ? rawDestinations
    : (plan.destinations || [{ id: 'dest-1', path: effectiveOutputPath, order: 0 }]);

  // 4. Path Traversal & Destination Security Validation
  for (const disc of plan.discs) {
    const discDestPath = disc.destinationPath || effectiveOutputPath;
    for (const f of disc.files || []) {
      const targetRel = f.destPath || f.archivedRelPath || f.name;
      if (discDestPath && !isPathInside(targetRel, discDestPath)) {
        issues.push({
          code: CLOSURE_CODES.PATH_TRAVERSAL_REJECTED,
          message: `File target path escapes destination root: ${targetRel}`,
          severity: 'UNSAFE',
          target: targetRel,
        });
      }
    }
  }

  if (issues.some((i) => i.severity === 'UNSAFE')) {
    return {
      ok: false,
      status: CLOSURE_STATUS.UNSAFE,
      eligible: false,
      alreadyClosed: false,
      canProceed: false,
      message: 'Security validation failed: path traversal detected.',
      projectId,
      projectName,
      buildId: null,
      sourceFingerprint,
      planFingerprint,
      issues,
      evaluatedAt,
    };
  }

  // 5. Destination Accessibility, Identity, and Foreign Ownership Inspection
  for (const dest of destinations) {
    if (!dest.path || !fs.existsSync(dest.path)) {
      issues.push({
        code: CLOSURE_CODES.DESTINATION_UNAVAILABLE,
        message: `Destination path is unavailable or does not exist: ${dest.path}`,
        severity: 'BLOCKING',
        target: dest.path,
      });
      continue;
    }

    // Media physical identity check
    const mediaProbe = inspectMedia(dest.path);
    if (dest.mediaId && mediaProbe.ok && mediaProbe.mediaId && mediaProbe.mediaId !== dest.mediaId) {
      issues.push({
        code: CLOSURE_CODES.DESTINATION_IDENTITY_CHANGED,
        message: `Destination media identity changed from ${dest.mediaId} to ${mediaProbe.mediaId} at ${dest.path}`,
        severity: 'UNSAFE',
        target: dest.path,
      });
    }

    // Foreign archive check
    const ownership = await destinationManager.checkDestinationProjectOwnership(dest.path, projectId);
    if (!ownership.ok) {
      issues.push({
        code: CLOSURE_CODES.DESTINATION_OWNERSHIP_CONFLICT,
        message: `Destination contains foreign archive from project "${ownership.ownerProjectId || 'unknown'}"`,
        severity: 'UNSAFE',
        target: dest.path,
      });
    }
  }

  if (issues.some((i) => i.severity === 'UNSAFE')) {
    return {
      ok: false,
      status: CLOSURE_STATUS.UNSAFE,
      eligible: false,
      alreadyClosed: false,
      canProceed: false,
      message: 'Destination security validation failed: media identity or foreign ownership conflict.',
      projectId,
      projectName,
      buildId: null,
      sourceFingerprint,
      planFingerprint,
      issues,
      evaluatedAt,
    };
  }

  // 6. Check if Archive is Already Closed (Canonical Index Check)
  const canonicalName = archiveIndex.archiveFileName(projectName);
  const rootArchivePath = path.join(effectiveOutputPath, canonicalName);
  let existingIndex = null;

  if (fs.existsSync(rootArchivePath)) {
    try {
      existingIndex = await archiveIndex.loadIndex(rootArchivePath);
      if (existingIndex && typeof existingIndex === 'object') {
        const existingProjectId = existingIndex.project?.projectId || null;
        if (projectId && existingProjectId && existingProjectId !== projectId) {
          issues.push({
            code: CLOSURE_CODES.ARCHIVE_IDENTITY_MISMATCH,
            message: `Canonical .archive project ID mismatch: expected ${projectId}, found ${existingProjectId}`,
            severity: 'UNSAFE',
            target: rootArchivePath,
          });
        } else if (existingIndex.project?.status === 'closed' || existingIndex.closure?.sealed === true) {
          return {
            ok: true,
            status: CLOSURE_STATUS.ALREADY_CLOSED,
            eligible: false,
            alreadyClosed: true,
            canProceed: true,
            message: 'Archive is already validly closed and sealed.',
            projectId,
            projectName,
            buildId: existingIndex.closure?.buildId || null,
            sourceFingerprint: existingIndex.closure?.sourceFingerprint || sourceFingerprint,
            planFingerprint: existingIndex.closure?.planFingerprint || planFingerprint,
            issues: [],
            evaluatedAt,
          };
        }
      }
    } catch (err) {
      issues.push({
        code: CLOSURE_CODES.ARCHIVE_INDEX_INVALID,
        message: `Existing canonical .archive is corrupted or invalid: ${err.message}`,
        severity: 'BLOCKING',
        target: rootArchivePath,
      });
    }
  }

  // 7. Load & Validate Persistence State
  let loadedState = null;
  if (typeof buildStateOrPath === 'string') {
    try {
      loadedState = await buildPersistence.loadState(buildStateOrPath);
    } catch {}
  } else if (buildStateOrPath && typeof buildStateOrPath === 'object') {
    loadedState = buildStateOrPath;
  } else if (effectiveOutputPath) {
    const stateFile = path.join(effectiveOutputPath, '.archive-state.json');
    if (fs.existsSync(stateFile)) {
      try {
        loadedState = await buildPersistence.loadState(stateFile);
      } catch {}
    }
  }

  if (loadedState) {
    if (projectId && loadedState.projectId && loadedState.projectId !== projectId) {
      issues.push({
        code: CLOSURE_CODES.PLAN_MISMATCH,
        message: `Persisted build project ID mismatch: ${loadedState.projectId} !== ${projectId}`,
        severity: 'BLOCKING',
      });
    }
    if (loadedState.sourceFingerprint && loadedState.sourceFingerprint !== sourceFingerprint) {
      issues.push({
        code: CLOSURE_CODES.SOURCE_IDENTITY_MISMATCH,
        message: `Persisted source fingerprint mismatch: ${loadedState.sourceFingerprint} !== ${sourceFingerprint}`,
        severity: 'BLOCKING',
      });
    }
    if (loadedState.planFingerprint && loadedState.planFingerprint !== planFingerprint) {
      issues.push({
        code: CLOSURE_CODES.PLAN_MISMATCH,
        message: `Persisted plan fingerprint mismatch: ${loadedState.planFingerprint} !== ${planFingerprint}`,
        severity: 'BLOCKING',
      });
    }
  }

  if (params.sourceFingerprint && params.sourceFingerprint !== sourceFingerprint) {
    issues.push({
      code: CLOSURE_CODES.SOURCE_IDENTITY_MISMATCH,
      message: `Provided source fingerprint does not match computed plan source fingerprint: ${params.sourceFingerprint} !== ${sourceFingerprint}`,
      severity: 'BLOCKING',
    });
  }

  if (params.planFingerprint && params.planFingerprint !== planFingerprint) {
    issues.push({
      code: CLOSURE_CODES.PLAN_MISMATCH,
      message: `Provided plan fingerprint does not match computed plan fingerprint: ${params.planFingerprint} !== ${planFingerprint}`,
      severity: 'BLOCKING',
    });
  }

  // 8. Consume or Execute Post-Build Physical Verification (MB50.12)
  let verificationResult = preVerificationResult;
  if (!verificationResult) {
    try {
      verificationResult = await postBuildVerification.verifyPostBuild({
        plan,
        destinations,
        projectId,
        outputPath: effectiveOutputPath,
        buildState: loadedState,
      });
    } catch (err) {
      issues.push({
        code: CLOSURE_CODES.POST_BUILD_VERIFICATION_FAILED,
        message: `Post-build physical verification failed to run: ${err.message}`,
        severity: 'BLOCKING',
      });
    }
  }

  // 9. Consume or Execute Reconciliation (MB50.13)
  let reconciliationResult = preReconciliationResult;
  if (!reconciliationResult) {
    try {
      reconciliationResult = await reconciliation.reconcileArchiveState({
        plan,
        destinations,
        projectId,
        outputPath: effectiveOutputPath,
        buildState: loadedState,
        verificationResult,
      });
    } catch (err) {
      issues.push({
        code: CLOSURE_CODES.RECONCILIATION_REQUIRED,
        message: `Reconciliation failed to run: ${err.message}`,
        severity: 'BLOCKING',
      });
    }
  }

  if (verificationResult) {
    const isReconciled = reconciliationResult && (reconciliationResult.status === 'RECONCILED' || reconciliationResult.status === 'RECONCILED_WITH_WARNINGS') && reconciliationResult.reconciled;
    if (verificationResult.status === postBuildVerification.POST_BUILD_VERIFICATION_STATUS.VERIFICATION_FAILED && !isReconciled) {
      issues.push({
        code: CLOSURE_CODES.POST_BUILD_VERIFICATION_FAILED,
        message: 'Post-build physical verification failed.',
        severity: 'BLOCKING',
        details: verificationResult.discrepancies,
      });
    }
  }

  if (reconciliationResult) {
    const rStatus = reconciliationResult.status;
    if (rStatus === reconciliation.RECONCILIATION_STATUS.UNSAFE) {
      issues.push({
        code: CLOSURE_CODES.RECONCILIATION_UNSAFE,
        message: 'Reconciliation reported an UNSAFE archive state.',
        severity: 'UNSAFE',
      });
    } else if (rStatus === reconciliation.RECONCILIATION_STATUS.BLOCKED) {
      issues.push({
        code: CLOSURE_CODES.FILE_CONFLICT,
        message: 'Reconciliation reported BLOCKED conflicts in archive.',
        severity: 'BLOCKING',
      });
    } else if (rStatus === reconciliation.RECONCILIATION_STATUS.INCOMPLETE) {
      issues.push({
        code: CLOSURE_CODES.INCOMPLETE_BUILD,
        message: 'Reconciliation reported INCOMPLETE archive: planned files are missing.',
        severity: 'BLOCKING',
      });
    } else if (rStatus === reconciliation.RECONCILIATION_STATUS.REQUIRES_ACTION) {
      issues.push({
        code: CLOSURE_CODES.RECONCILIATION_REQUIRED,
        message: 'Reconciliation reported REQUIRES_ACTION: destination offline or manual resolution needed.',
        severity: 'BLOCKING',
      });
    }
  }

  // Determine final eligibility
  const hasUnsafe = issues.some((i) => i.severity === 'UNSAFE');
  const hasBlocking = issues.some((i) => i.severity === 'BLOCKING');

  let finalStatus = CLOSURE_STATUS.ELIGIBLE;
  let isEligible = true;
  let message = 'Archive is fully verified, reconciled, and eligible for final closure.';

  if (hasUnsafe) {
    finalStatus = CLOSURE_STATUS.UNSAFE;
    isEligible = false;
    message = 'Archive closure is unsafe due to security, identity, or ownership conflicts.';
  } else if (hasBlocking) {
    finalStatus = CLOSURE_STATUS.BLOCKED;
    isEligible = false;
    message = 'Archive closure is blocked by missing work, verification discrepancies, or offline destinations.';
  }

  return {
    ok: !hasUnsafe && !hasBlocking,
    status: finalStatus,
    eligible: isEligible,
    alreadyClosed: false,
    canProceed: isEligible,
    message,
    projectId,
    projectName,
    buildId: loadedState?.buildId || null,
    sourceFingerprint,
    planFingerprint,
    issues,
    verificationResult,
    reconciliationResult,
    persistedState: loadedState,
    evaluatedAt,
  };
}

/**
 * Formally seals and closes an archive project.
 * Strictly atomic and idempotent. Writes only canonical metadata, NEVER rewrites payload files.
 *
 * @param {object} params
 * @returns {Promise<object>} FinalClosureResult
 */
async function closeArchive(params = {}) {
  const startedAt = Date.now();
  const {
    plan,
    destinations: rawDestinations = [],
    projectId: rawProjectId,
    projectName: rawProjectName,
    outputPath: rawOutputPath,
    buildState: buildStateOrPath,
    options = {},
  } = params;

  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  onProgress?.({ phase: 'Evaluating closure eligibility', progress: 10 });

  // 1. Evaluate Eligibility
  const eligibility = await evaluateFinalClosureEligibility(params);

  // If already closed, return successful no-op
  if (eligibility.status === CLOSURE_STATUS.ALREADY_CLOSED) {
    const projectName = rawProjectName || plan.projectName || 'My Archive';
    const effectiveOutputPath = rawOutputPath || plan.outputPath || (rawDestinations[0]?.path) || '';
    const rootArchivePath = path.join(effectiveOutputPath, archiveIndex.archiveFileName(projectName));
    onProgress?.({ phase: 'Archive already closed', progress: 100 });
    return {
      ok: true,
      status: CLOSURE_STATUS.ALREADY_CLOSED,
      sealed: true,
      alreadyClosed: true,
      message: 'Archive is already validly sealed and closed.',
      archivePath: rootArchivePath,
      disc1ArchivePath: null,
      closureRecord: null,
      issues: [],
      eligibilityReport: eligibility,
      closedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
    };
  }

  // If not eligible, reject closure
  if (!eligibility.eligible) {
    onProgress?.({ phase: 'Closure blocked', progress: 100 });
    return {
      ok: false,
      status: eligibility.status,
      sealed: false,
      alreadyClosed: false,
      message: eligibility.message,
      issues: eligibility.issues,
      eligibilityReport: eligibility,
      durationMs: Date.now() - startedAt,
    };
  }

  onProgress?.({ phase: 'Constructing canonical archive index', progress: 40 });

  const projectId = eligibility.projectId;
  const projectName = eligibility.projectName;
  const effectiveOutputPath = rawOutputPath || plan.outputPath || (rawDestinations[0]?.path) || '';
  const destinations = Array.isArray(rawDestinations) && rawDestinations.length > 0
    ? rawDestinations
    : (plan.destinations || [{ id: 'dest-1', path: effectiveOutputPath, order: 0 }]);

  // 2. Load or Create Canonical Index
  const canonicalName = archiveIndex.archiveFileName(projectName);
  const rootArchivePath = path.join(effectiveOutputPath, canonicalName);
  let index = null;

  if (fs.existsSync(rootArchivePath)) {
    try {
      index = await archiveIndex.loadIndex(rootArchivePath);
    } catch {}
  }

  if (!index) {
    index = archiveIndex.createIndex({
      projectId,
      projectName,
      projectBaseName: plan.projectBaseName || projectName,
    });
  }

  // 3. Update Index Structure & Upsert Content
  archiveIndex.setProjectStatus(index, 'closed');
  index.project.closedAt = new Date().toISOString();
  index.project.updatedAt = new Date().toISOString();

  // Upsert Discs
  for (const disc of plan.discs || []) {
    const discLabel = disc.discLabel || disc.label || `Disc ${disc.discNumber || disc.number || 1}`;
    const discNumber = typeof disc.discNumber === 'number' ? disc.discNumber : (disc.number || 1);
    const discDestPath = disc.destinationPath || effectiveOutputPath;
    archiveIndex.upsertDisc(index, {
      number: discNumber,
      label: discLabel,
      destinationPath: discDestPath,
      mediaId: disc.mediaId || null,
      fileCount: disc.files?.length || 0,
      totalBytes: (disc.files || []).reduce((s, f) => s + (f.sizeBytes || f.size || 0), 0),
    });
  }

  // Upsert Files
  for (const disc of plan.discs || []) {
    const discLabel = disc.discLabel || disc.label || `Disc ${disc.discNumber || disc.number || 1}`;
    const discNumber = typeof disc.discNumber === 'number' ? disc.discNumber : (disc.number || 1);
    const discDestPath = disc.destinationPath || effectiveOutputPath;

    for (const f of disc.files || []) {
      archiveIndex.upsertFile(index, {
        sha256: f.sha256 || null,
        name: f.name || path.basename(f.destPath || f.path),
        ext: f.ext || path.extname(f.name || f.path || ''),
        type: f.type || 'file',
        sizeBytes: typeof f.sizeBytes === 'number' ? f.sizeBytes : (f.size || 0),
        sourcePath: f.path || f.sourcePath || '',
        sourceRelPath: f.relPath || f.sourceRelPath || f.name || '',
        discNumber,
        discLabel,
        archivedRelPath: f.archivedRelPath || f.destPath || f.name,
        destinationPath: discDestPath,
        mediaId: disc.mediaId || null,
        createdAt: f.createdAt || null,
        modifiedAt: f.modifiedAt || null,
        archivedDate: f.archivedDate || f.date || null,
        dateSource: f.dateSourceUsed || f.dateSource || null,
        classification: f.classification || null,
        evidenceConflict: f.evidenceConflict === true,
        exifDate: f.exifDate || null,
        filenameDate: f.filenameDate || null,
        createdDate: f.createdDate || null,
        modifiedDate: f.modifiedDate || null,
        dayPart: f.dayPart || null,
        status: 'archived',
      });
    }
  }

  // Upsert Destinations
  for (const d of destinations) {
    archiveIndex.upsertDestination(index, {
      id: d.id || null,
      path: d.path,
      mediaId: d.mediaId || null,
      totalBytes: d.capacity || d.totalBytes || null,
      freeBytes: d.freeSpace || d.freeBytes || null,
      usableBytes: d.usableCapacity || d.usableBytes || null,
      customSizeBytes: d.customSizeBytes || null,
      safetyMarginPercent: d.safetyMarginPercent ?? 5,
      status: 'validated',
    });
  }

  // 4. Create Structured Closure Seal Record
  const closureSeal = {
    schemaVersion: 1,
    sealed: true,
    sealedAt: new Date().toISOString(),
    buildId: eligibility.buildId,
    projectId,
    projectName,
    sourceFingerprint: eligibility.sourceFingerprint,
    planFingerprint: eligibility.planFingerprint,
    reconciliationStatus: eligibility.reconciliationResult?.status || 'RECONCILED',
    verificationStatus: eligibility.verificationResult?.status || 'VERIFIED',
    totalDiscs: plan.discs.length,
    totalFiles: plan.totalFiles || plan.discs.reduce((s, d) => s + (d.files?.length || 0), 0),
    totalBytes: plan.totalBytes || plan.discs.reduce((s, d) => s + (d.files || []).reduce((fs, f) => fs + (f.sizeBytes || f.size || 0), 0), 0),
    destinations: destinations.map((d) => ({
      id: d.id || null,
      path: d.path,
      mediaId: d.mediaId || null,
    })),
    closureHash: null,
  };

  closureSeal.closureHash = computeClosureHash(closureSeal);
  index.closure = closureSeal;

  archiveIndex.appendLog(index, {
    type: 'closure',
    severity: 'info',
    message: `Archive sealed and closed successfully for project ${projectName} (${projectId})`,
    meta: {
      sealedAt: closureSeal.sealedAt,
      closureHash: closureSeal.closureHash,
      totalFiles: closureSeal.totalFiles,
      totalBytes: closureSeal.totalBytes,
    },
  });

  onProgress?.({ phase: 'Writing canonical archive index copies', progress: 70 });

  // 5. Atomic Multi-Copy Persistence (Project Root + Disc 1)
  const disc1Dir = plan.discs[0]
    ? (plan.discs[0].destinationPath
        ? path.join(plan.discs[0].destinationPath, `${plan.projectBaseName || projectName} - ${plan.discs[0].discLabel || plan.discs[0].label || 'Disc 1'}`)
        : null)
    : null;

  const writeResult = await archiveIndex.writeIndexCopies({
    index,
    rootPath: effectiveOutputPath,
    disc1Path: disc1Dir && fs.existsSync(disc1Dir) ? disc1Dir : null,
    projectName,
  });

  if (!writeResult.ok || !writeResult.rootWritten) {
    return {
      ok: false,
      status: CLOSURE_STATUS.BLOCKED,
      sealed: false,
      alreadyClosed: false,
      message: `Failed to atomically write canonical .archive index: ${writeResult.errors.join('; ')}`,
      issues: [{
        code: CLOSURE_CODES.CLOSURE_WRITE_FAILED,
        message: writeResult.errors.join('; '),
        severity: 'BLOCKING',
      }],
      durationMs: Date.now() - startedAt,
    };
  }

  // 6. Update .archive-state.json to CLOSED (MB50.11 compatibility)
  if (effectiveOutputPath) {
    const statePath = path.join(effectiveOutputPath, '.archive-state.json');
    if (fs.existsSync(statePath)) {
      try {
        const state = await buildPersistence.loadState(statePath);
        if (state) {
          state.lifecycleStatus = buildPersistence.BUILD_LIFECYCLE_STATUS.CLOSED || 'CLOSED';
          state.updatedAt = Date.now();
          await buildPersistence.persistState(statePath, state);
        }
      } catch {}
    }
  }

  onProgress?.({ phase: 'Confirming closure record from disk', progress: 90 });

  // 7. Post-Write Confirmation (Read-Back)
  try {
    const confirmedIndex = await archiveIndex.loadIndex(rootArchivePath);
    if (!confirmedIndex || confirmedIndex.project?.status !== 'closed' || confirmedIndex.closure?.sealed !== true) {
      return {
        ok: false,
        status: CLOSURE_STATUS.BLOCKED,
        sealed: false,
        alreadyClosed: false,
        message: 'Closure confirmation read-back failed: .archive file does not reflect closed state.',
        issues: [{
          code: CLOSURE_CODES.CLOSURE_CONFIRMATION_FAILED,
          message: 'Post-write index read-back was not in closed state.',
          severity: 'BLOCKING',
        }],
        durationMs: Date.now() - startedAt,
      };
    }
  } catch (err) {
    return {
      ok: false,
      status: CLOSURE_STATUS.BLOCKED,
      sealed: false,
      alreadyClosed: false,
      message: `Closure confirmation read-back failed: ${err.message}`,
      issues: [{
        code: CLOSURE_CODES.CLOSURE_CONFIRMATION_FAILED,
        message: err.message,
        severity: 'BLOCKING',
      }],
      durationMs: Date.now() - startedAt,
    };
  }

  onProgress?.({ phase: 'Closure complete', progress: 100 });

  return {
    ok: true,
    status: CLOSURE_STATUS.CLOSED,
    sealed: true,
    alreadyClosed: false,
    message: 'Archive sealed and closed successfully.',
    archivePath: rootArchivePath,
    disc1ArchivePath: writeResult.disc1Written ? path.join(disc1Dir, canonicalName) : null,
    closureRecord: index.closure,
    issues: [],
    eligibilityReport: eligibility,
    closedAt: index.closure.sealedAt,
    durationMs: Date.now() - startedAt,
  };
}

module.exports = {
  CLOSURE_STATUS,
  CLOSURE_CODES,
  evaluateFinalClosureEligibility,
  closeArchive,
};
