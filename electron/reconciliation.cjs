// MB50.13 — Authoritative Reconciliation Engine
//
// Reconciles Intended Archive State vs Persisted Build State vs Actual Physical Reality.
// Reuses existing authoritative engines:
//   - Source Discovery: electron/sourceDiscovery.cjs
//   - Date Resolution: electron/dateResolution.cjs
//   - Duplicate Engine: electron/duplicateEngine.cjs
//   - Planning Authority: electron/plan.cjs
//   - Destination Management: electron/destinationManager.cjs & electron/mediaIdentity.cjs
//   - Dynamic Destination Change: electron/destinationChange.cjs
//   - Destination Capacity: electron/destinationCapacity.cjs & electron/capacityAnalysis.cjs
//   - Pre-Build Validation Gate: electron/preBuildValidation.cjs
//   - Physical Execution: electron/buildExecution.cjs
//   - Persistence & Resume: electron/buildPersistence.cjs
//   - Post-Build Verification: electron/postBuildVerification.cjs
//   - Canonical Archive: electron/archiveIndex.cjs
//
// FROZEN INVARIANTS:
//   - Source is 100% READ-ONLY (stats.atime is permanently forbidden).
//   - Single Safety Margin applied once without double-deduction.
//   - Never Split a Day preserved for unwritten work.
//   - Excluded duplicates remain excluded.
//   - Completed physical work is strictly protected and never rewritten.
//   - No silent deletion of unexpected files.
//   - No silent overwrite of conflicting files.
//   - No silent adoption of foreign archives or changed media identities.
//   - No false completion: conservative reconciliation status reporting.
//   - MB50.14 Final .archive closure is deferred to MB50.14.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const { computeSourceFingerprint, computePlanFingerprint, evaluateResume } = require('./buildIdentity.cjs');
const buildPersistence = require('./buildPersistence.cjs');
const postBuildVerification = require('./postBuildVerification.cjs');
const destinationManager = require('./destinationManager.cjs');
const destinationChange = require('./destinationChange.cjs');
const preBuildValidation = require('./preBuildValidation.cjs');
const { classifyArchiveFile } = require('./reconcile.cjs');
const { archiveFileName, loadIndex } = require('./archiveIndex.cjs');

const RECONCILIATION_CODES = Object.freeze({
  MATCH: 'MATCH',
  MISSING: 'MISSING',
  UNEXPECTED: 'UNEXPECTED',
  CONFLICT: 'CONFLICT',
  DUPLICATE: 'DUPLICATE',
  STALE_ALLOCATION: 'STALE_ALLOCATION',
  PERSISTENCE_MISMATCH: 'PERSISTENCE_MISMATCH',
  PHYSICAL_MISMATCH: 'PHYSICAL_MISMATCH',
  DESTINATION_MISMATCH: 'DESTINATION_MISMATCH',
  IDENTITY_MISMATCH: 'IDENTITY_MISMATCH',
  INCOMPLETE: 'INCOMPLETE',
  UNSAFE_TO_RECONCILE: 'UNSAFE_TO_RECONCILE',

  // Specific classifications
  DESTINATION_OWNERSHIP_CONFLICT: 'DESTINATION_OWNERSHIP_CONFLICT',
  DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE',
  PATH_TRAVERSAL_REJECTED: 'PATH_TRAVERSAL_REJECTED',
  FILE_COLLISION: 'FILE_COLLISION',
  HASH_MISMATCH: 'HASH_MISMATCH',
  SIZE_MISMATCH: 'SIZE_MISMATCH',
  PARTIAL_FILE: 'PARTIAL_FILE',
  DISC_FOLDER_MISSING: 'DISC_FOLDER_MISSING',
});

const RECONCILIATION_STATUS = Object.freeze({
  RECONCILED: 'RECONCILED',
  RECONCILED_WITH_WARNINGS: 'RECONCILED_WITH_WARNINGS',
  INCOMPLETE: 'INCOMPLETE',
  REQUIRES_ACTION: 'REQUIRES_ACTION',
  BLOCKED: 'BLOCKED',
  UNSAFE: 'UNSAFE',
  CANCELLED: 'CANCELLED',
});

function toPosix(p) {
  return String(p || '').replace(/\\/g, '/');
}

function normalizeKey(p) {
  return toPosix(p).replace(/^\/+/, '').toLowerCase();
}

function isPathInside(childPath, parentPath) {
  const absParent = path.resolve(parentPath);
  const absChild = path.isAbsolute(childPath) ? path.resolve(childPath) : path.resolve(absParent, childPath);
  const rel = path.relative(absParent, absChild);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Reconciles Intended Archive State, Persisted State, and Physical Reality.
 *
 * @param {object} params
 * @param {object|string} [params.buildState] Persisted build state object or path to .archive-state.json
 * @param {object} [params.plan] Archive plan
 * @param {Array<object>} [params.destinations] Configured destination objects
 * @param {string} [params.projectId] Expected project ID
 * @param {string} [params.outputPath] Output directory path
 * @param {object} [params.verificationResult] Optional pre-computed postBuildVerification result
 * @param {object} [params.options] Additional options
 * @returns {Promise<object>} Deterministic Reconciliation Report
 */
async function reconcileArchiveState(params = {}) {
  const {
    buildState: buildStateOrPath,
    plan: directPlan,
    destinations: directDestinations = [],
    projectId: directProjectId,
    outputPath: directOutputPath,
    verificationResult: preVerificationResult,
    options = {},
  } = params;

  const startedAt = Date.now();
  const signal = options.signal || null;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  const progress = (p) => {
    try { if (onProgress) onProgress(p); } catch {}
  };

  const isCancelled = () => !!(signal && signal.cancelled);

  // 1. Load persisted build state if supplied
  let state = null;
  let statePath = null;
  if (typeof buildStateOrPath === 'string') {
    statePath = buildStateOrPath;
    try {
      state = await buildPersistence.loadState(statePath);
    } catch (err) {
      state = null;
    }
  } else if (buildStateOrPath && typeof buildStateOrPath === 'object') {
    state = buildStateOrPath;
  }

  // 2. Resolve authoritative Intended State
  const plan = directPlan || state?.plan;
  const expectedProjectId = directProjectId || state?.projectId || plan?.projectId || null;
  const projectName = plan?.projectName || state?.projectName || (directOutputPath ? path.basename(directOutputPath) : null);
  const outputPath = directOutputPath || state?.outputPath || '';

  const configuredDestinations = (Array.isArray(directDestinations) && directDestinations.length > 0)
    ? directDestinations
    : (Array.isArray(state?.destinations) && state.destinations.length > 0
        ? state.destinations
        : (outputPath ? [{ id: 'dest-1', path: outputPath, order: 0 }] : []));

  // If no plan is available, report failure
  if (!plan || !Array.isArray(plan.discs)) {
    return {
      status: RECONCILIATION_STATUS.BLOCKED,
      reconciled: false,
      canProceed: false,
      requiresManualIntervention: true,
      startedAt,
      completedAt: Date.now(),
      buildIdentity: {
        projectId: expectedProjectId,
        projectName,
        buildId: state?.buildId || null,
        sourceFingerprint: state?.sourceFingerprint || null,
        planFingerprint: state?.planFingerprint || null,
      },
      summary: {
        totalPlannedFiles: 0,
        matchesCount: 0,
        missingCount: 0,
        unexpectedCount: 0,
        conflictCount: 0,
        duplicateCount: 0,
        staleAllocationCount: 0,
        persistenceMismatchCount: 1,
        physicalMismatchCount: 0,
        unsafeCount: 0,
        blockingCount: 1,
      },
      discrepancies: [{
        code: RECONCILIATION_CODES.PERSISTENCE_MISMATCH,
        message: 'No archive plan provided or found in persisted state.',
        severity: 'BLOCKING',
      }],
      matches: [],
      missing: [],
      unexpected: [],
      conflicts: [],
      duplicates: [],
      staleAllocations: [],
      persistenceMismatches: [{
        code: RECONCILIATION_CODES.PERSISTENCE_MISMATCH,
        message: 'No archive plan provided or found in persisted state.',
        severity: 'BLOCKING',
      }],
      physicalMismatches: [],
      unsafeItems: [],
      safeActions: [],
      recommendedNextStep: 'RESUME_BLOCKED',
    };
  }

  // 3. Resolve Physical State via MB50.12 Post-Build Verification
  progress({ phase: 'verification', message: 'Running physical post-build verification...' });
  let physical = preVerificationResult;
  if (!physical) {
    physical = await postBuildVerification.verifyPostBuild({
      buildState: state,
      plan,
      destinations: configuredDestinations,
      projectId: expectedProjectId,
      outputPath,
      options: {
        signal,
        onProgress,
        checkHashes: options.checkHashes !== false,
        verifyArchiveIndex: options.verifyArchiveIndex !== false,
      },
    });
  }

  if (isCancelled()) {
    return {
      status: RECONCILIATION_STATUS.CANCELLED,
      reconciled: false,
      canProceed: false,
      startedAt,
      completedAt: Date.now(),
      discrepancies: [],
      matches: [],
      missing: [],
      unexpected: [],
      conflicts: [],
      duplicates: [],
      staleAllocations: [],
      persistenceMismatches: [],
      physicalMismatches: [],
      unsafeItems: [],
      safeActions: [],
    };
  }

  // 4. Index planned files (Intended State)
  progress({ phase: 'analysis', message: 'Reconciling intended, persisted, and physical states...' });
  const plannedFiles = [];

  let discIndex = 0;
  for (const disc of plan.discs) {
    const discLabel = disc.discLabel || disc.label || `Disc_${discIndex + 1}`;
    const discDestId = disc.destinationId || (configuredDestinations[disc.destinationIndex ?? 0]?.id || configuredDestinations[0]?.id || 'dest-1');
    const files = Array.isArray(disc.files) ? disc.files : [];
    for (const f of files) {
      const entry = {
        sourcePath: f.sourcePath || f.path || '',
        destPath: f.destPath || f.name || '',
        name: f.name || path.basename(f.destPath || f.sourcePath || ''),
        sizeBytes: typeof f.sizeBytes === 'number' ? f.sizeBytes : (f.size || 0),
        sha256: f.sha256 || null,
        discLabel,
        discIndex,
        destinationId: discDestId,
      };

      plannedFiles.push(entry);
    }
    discIndex++;
  }

  // 5. Index Persisted State
  const persistedCompletedMap = new Map();
  if (state) {
    const completedList = Array.isArray(state.completedFiles) && state.completedFiles.length > 0
      ? state.completedFiles
      : (Array.isArray(state.copied) ? state.copied.map((p) => ({ destPath: p })) : []);

    for (const cf of completedList) {
      const p = typeof cf === 'string' ? cf : cf.destPath;
      if (p) {
        persistedCompletedMap.set(normalizeKey(p), cf);
        persistedCompletedMap.set(normalizeKey(path.basename(p)), cf);
      }
    }
  }

  // 6. Index Physical State (from physical verification)
  const physicalVerifiedMap = new Map();
  for (const vf of (physical.verifiedFiles || [])) {
    if (vf.path) physicalVerifiedMap.set(normalizeKey(vf.path), vf);
    if (vf.relPath) physicalVerifiedMap.set(normalizeKey(vf.relPath), vf);
    if (vf.fileName) physicalVerifiedMap.set(normalizeKey(vf.fileName), vf);
    if (vf.discLabel && vf.relPath) {
      physicalVerifiedMap.set(normalizeKey(`${vf.discLabel}/${vf.relPath}`), vf);
    }
  }

  // Collections for three-way classification
  const matches = [];
  const missing = [];
  const unexpected = [];
  const conflicts = [];
  const duplicates = [];
  const staleAllocations = [];
  const persistenceMismatches = [];
  const physicalMismatches = [];
  const unsafeItems = [];
  const discrepancies = [];
  const safeActions = [];

  const addDiscrepancy = (item) => {
    discrepancies.push(item);
  };

  // 7. Identity & Destination Security Checks from Physical Verification
  for (const idm of (physical.identityMismatches || [])) {
    const item = {
      code: RECONCILIATION_CODES.IDENTITY_MISMATCH,
      subcode: idm.code,
      message: idm.message,
      target: idm.target || '',
      severity: 'UNSAFE',
    };
    unsafeItems.push(item);
    addDiscrepancy(item);
  }

  for (const own of (physical.ownershipIssues || [])) {
    const item = {
      code: RECONCILIATION_CODES.DESTINATION_OWNERSHIP_CONFLICT,
      message: own.message,
      target: own.target || own.destinationPath || '',
      severity: 'UNSAFE',
    };
    unsafeItems.push(item);
    addDiscrepancy(item);
  }

  for (const un of (physical.unavailableDestinations || [])) {
    const item = {
      code: RECONCILIATION_CODES.DESTINATION_UNAVAILABLE,
      message: un.message,
      target: un.target || un.destinationPath || '',
      severity: 'BLOCKING',
    };
    staleAllocations.push(item);
    addDiscrepancy(item);
  }

  for (const sm of (physical.structuralMismatches || [])) {
    if (sm.code === postBuildVerification.POST_BUILD_VERIFICATION_CODES.PATH_TRAVERSAL_REJECTED) {
      const item = {
        code: RECONCILIATION_CODES.PATH_TRAVERSAL_REJECTED,
        message: sm.message,
        target: sm.target || '',
        severity: 'UNSAFE',
      };
      unsafeItems.push(item);
      addDiscrepancy(item);
    }
  }

  // 8. Three-Way File Comparison
  let syncPersistenceCandidates = [];
  let invalidatePersistenceCandidates = [];
  let unwrittenCount = 0;

  for (const planned of plannedFiles) {
    const normDest = normalizeKey(planned.destPath);
    const normName = normalizeKey(planned.name);
    const normFullRel = normalizeKey(`${planned.discLabel}/${planned.name}`);

    const persistedRecord = persistedCompletedMap.get(normDest) ||
                            persistedCompletedMap.get(normFullRel) ||
                            persistedCompletedMap.get(normName);

    const physicalRecord = physicalVerifiedMap.get(normDest) ||
                           physicalVerifiedMap.get(normFullRel) ||
                           physicalVerifiedMap.get(normName) ||
                           Array.from(physicalVerifiedMap.values()).find((v) => normalizeKey(v.path).endsWith(normDest) || normalizeKey(v.relPath) === normName);

    // Check for Path Traversal in intended path
    if (planned.destPath.split(/[\/\\]/).includes('..')) {
      const item = {
        code: RECONCILIATION_CODES.PATH_TRAVERSAL_REJECTED,
        destPath: planned.destPath,
        discLabel: planned.discLabel,
        message: `Planned destination path attempts path traversal: ${planned.destPath}`,
        severity: 'UNSAFE',
      };
      unsafeItems.push(item);
      addDiscrepancy(item);
      continue;
    }

    // Check if physical file has a conflict (hash mismatch or size mismatch)
    const sizeConflict = physical.sizeMismatches?.find((m) => {
      const k = normalizeKey(m.expectedPath || m.destPath || m.path || m.fileName);
      return k === normDest || k === normName || k.endsWith(normName);
    });

    const hashConflict = physical.hashMismatches?.find((m) => {
      const k = normalizeKey(m.expectedPath || m.destPath || m.path || m.fileName);
      return k === normDest || k === normName || k.endsWith(normName);
    });

    const partialFile = physical.partialFiles?.find((m) => {
      const k = normalizeKey(m.expectedPath || m.destPath || m.actualPath || m.path || m.fileName);
      return k.includes(normName);
    });

    if (hashConflict) {
      const item = {
        code: RECONCILIATION_CODES.CONFLICT,
        subcode: RECONCILIATION_CODES.HASH_MISMATCH,
        destPath: planned.destPath,
        sourcePath: planned.sourcePath,
        discLabel: planned.discLabel,
        expectedSha256: hashConflict.expectedSha256 || planned.sha256,
        actualSha256: hashConflict.actualSha256,
        message: `Content hash mismatch: physical file SHA-256 differs from expected plan hash.`,
        severity: 'BLOCKING',
      };
      conflicts.push(item);
      addDiscrepancy(item);
      continue;
    }

    if (sizeConflict) {
      const item = {
        code: RECONCILIATION_CODES.CONFLICT,
        subcode: RECONCILIATION_CODES.SIZE_MISMATCH,
        destPath: planned.destPath,
        sourcePath: planned.sourcePath,
        discLabel: planned.discLabel,
        expectedSizeBytes: sizeConflict.expectedSize || planned.sizeBytes,
        actualSizeBytes: sizeConflict.actualSize,
        message: `File size mismatch: physical file size differs from expected plan size.`,
        severity: 'BLOCKING',
      };
      conflicts.push(item);
      addDiscrepancy(item);
      continue;
    }

    if (partialFile) {
      const item = {
        code: RECONCILIATION_CODES.INCOMPLETE,
        subcode: RECONCILIATION_CODES.PARTIAL_FILE,
        destPath: planned.destPath,
        sourcePath: planned.sourcePath,
        discLabel: planned.discLabel,
        message: `Incomplete .part file present on destination. Must not be promoted to completed state.`,
        severity: 'ACTIONABLE',
      };
      missing.push(item);
      addDiscrepancy(item);
      unwrittenCount++;
      continue;
    }

    // CASE 1: Intended + Persisted Complete + Physical Verified => MATCH
    if (persistedRecord && physicalRecord) {
      matches.push({
        destPath: planned.destPath,
        sourcePath: planned.sourcePath,
        discLabel: planned.discLabel,
        sizeBytes: planned.sizeBytes,
        sha256: planned.sha256,
        destinationId: planned.destinationId,
        verified: true,
      });
      continue;
    }

    // CASE 2: Intended + Persisted Incomplete + Physical Verified => PERSISTENCE_MISMATCH (Safe Sync)
    if (!persistedRecord && physicalRecord) {
      const item = {
        code: RECONCILIATION_CODES.PERSISTENCE_MISMATCH,
        subcode: 'PERSISTED_INCOMPLETE_PHYSICAL_VALID',
        destPath: planned.destPath,
        sourcePath: planned.sourcePath,
        discLabel: planned.discLabel,
        sizeBytes: planned.sizeBytes,
        sha256: planned.sha256,
        message: `Physical file is valid and verified, but persisted state does not record completion. Safe to synchronize.`,
        severity: 'INFO',
        safeToSync: true,
      };
      persistenceMismatches.push(item);
      matches.push({
        destPath: planned.destPath,
        sourcePath: planned.sourcePath,
        discLabel: planned.discLabel,
        sizeBytes: planned.sizeBytes,
        sha256: planned.sha256,
        destinationId: planned.destinationId,
        verified: true,
      });
      syncPersistenceCandidates.push(planned);
      continue;
    }

    // CASE 3: Intended + Persisted Complete + Physical Missing => PERSISTENCE_MISMATCH / MISSING
    if (persistedRecord && !physicalRecord) {
      const item = {
        code: RECONCILIATION_CODES.PERSISTENCE_MISMATCH,
        subcode: 'PERSISTED_COMPLETE_PHYSICAL_MISSING',
        destPath: planned.destPath,
        sourcePath: planned.sourcePath,
        discLabel: planned.discLabel,
        message: `Persisted state marked file as completed, but physical file is missing from destination.`,
        severity: 'ACTIONABLE',
      };
      persistenceMismatches.push(item);
      missing.push({
        code: RECONCILIATION_CODES.MISSING,
        destPath: planned.destPath,
        sourcePath: planned.sourcePath,
        discLabel: planned.discLabel,
        sizeBytes: planned.sizeBytes,
        destinationId: planned.destinationId,
        message: `Planned file is missing from physical destination.`,
      });
      addDiscrepancy(item);
      invalidatePersistenceCandidates.push(planned);
      unwrittenCount++;
      continue;
    }

    // CASE 4: Intended + Persisted Incomplete + Physical Missing => MISSING (Normal unwritten)
    if (!persistedRecord && !physicalRecord) {
      missing.push({
        code: RECONCILIATION_CODES.MISSING,
        destPath: planned.destPath,
        sourcePath: planned.sourcePath,
        discLabel: planned.discLabel,
        sizeBytes: planned.sizeBytes,
        destinationId: planned.destinationId,
        message: `Planned file is not yet written.`,
      });
      unwrittenCount++;
    }
  }

  // 9. Unexpected Physical Files
  for (const unexp of (physical.unexpectedFiles || [])) {
    const rawRel = unexp.relPath || unexp.relativePosixPath || unexp.destPath || unexp.fileName || (unexp.actualPath ? path.basename(unexp.actualPath) : '') || '';
    if (!rawRel) continue;

    const relPath = (unexp.discLabel && !rawRel.includes('/')) ? `${projectName ? projectName + ' - ' : ''}${unexp.discLabel}/${rawRel}` : rawRel;

    // Filter out root artifacts that are legitimate
    const isRootArtifact = rawRel.startsWith('.archive') ||
      rawRel.endsWith('.html') ||
      rawRel.endsWith('.pdf') ||
      rawRel.endsWith('.json') ||
      rawRel.includes('Catalog') ||
      rawRel.includes('thumbs');

    const item = {
      code: RECONCILIATION_CODES.UNEXPECTED,
      path: relPath,
      fileName: unexp.fileName || path.basename(rawRel),
      discLabel: unexp.discLabel || '',
      destinationPath: unexp.destinationPath || unexp.actualPath || '',
      sizeBytes: unexp.actualSize || unexp.sizeBytes || 0,
      isRootArtifact,
      message: `Unexpected physical file found on destination: ${relPath}. Preserved without modification.`,
      severity: isRootArtifact ? 'INFO' : 'WARNING',
    };
    unexpected.push(item);
    if (!isRootArtifact) {
      addDiscrepancy(item);
    }
  }

  // 10. Evaluate Safe Actions
  if (syncPersistenceCandidates.length > 0 && unsafeItems.length === 0 && conflicts.length === 0) {
    safeActions.push({
      action: 'SYNC_PERSISTENCE',
      description: `Synchronize ${syncPersistenceCandidates.length} physically verified files into persisted build state without rewriting disk.`,
      count: syncPersistenceCandidates.length,
    });
  }

  if (unwrittenCount > 0 && unsafeItems.length === 0 && conflicts.length === 0) {
    safeActions.push({
      action: 'RESUME_UNWRITTEN',
      description: `Resume building ${unwrittenCount} remaining unwritten files using existing destinations and plan.`,
      count: unwrittenCount,
    });
  }

  if (staleAllocations.length > 0 && unwrittenCount > 0) {
    safeActions.push({
      action: 'REPLAN_UNWRITTEN',
      description: `Re-allocate unwritten work onto available destinations while preserving completed work.`,
    });
  }

  // Auto-synchronize persistence if requested and safe
  let persistenceSynced = false;
  if (options.autoSyncPersistence && state && statePath && syncPersistenceCandidates.length > 0 && unsafeItems.length === 0 && conflicts.length === 0) {
    try {
      await synchronizePersistenceWithPhysicalState({
        statePath,
        state,
        plan,
        matches,
        completedAt: Date.now(),
      });
      persistenceSynced = true;
    } catch {}
  }

  // 11. Determine Overall Reconciliation Status
  let status = RECONCILIATION_STATUS.RECONCILED;
  let canProceed = true;
  let requiresManualIntervention = false;
  let recommendedNextStep = 'COMPLETE';

  if (unsafeItems.length > 0) {
    status = RECONCILIATION_STATUS.UNSAFE;
    canProceed = false;
    requiresManualIntervention = true;
    recommendedNextStep = 'ABORT_UNSAFE';
  } else if (conflicts.length > 0) {
    status = RECONCILIATION_STATUS.BLOCKED;
    canProceed = false;
    requiresManualIntervention = true;
    recommendedNextStep = 'RESOLVE_CONFLICTS';
  } else if (staleAllocations.length > 0) {
    status = RECONCILIATION_STATUS.REQUIRES_ACTION;
    canProceed = false;
    requiresManualIntervention = true;
    recommendedNextStep = 'REPLAN_DESTINATIONS';
  } else if (missing.length > 0 || unwrittenCount > 0) {
    status = RECONCILIATION_STATUS.INCOMPLETE;
    canProceed = true;
    requiresManualIntervention = false;
    recommendedNextStep = 'RESUME_BUILD';
  } else if (unexpected.some((u) => !u.isRootArtifact)) {
    status = RECONCILIATION_STATUS.RECONCILED_WITH_WARNINGS;
    canProceed = true;
    requiresManualIntervention = false;
    recommendedNextStep = 'READY_FOR_CLOSURE';
  } else {
    status = RECONCILIATION_STATUS.RECONCILED;
    canProceed = true;
    requiresManualIntervention = false;
    recommendedNextStep = 'READY_FOR_CLOSURE';
  }

  // Deterministically sort collections
  matches.sort((a, b) => (a.destPath || '').localeCompare(b.destPath || ''));
  missing.sort((a, b) => (a.destPath || '').localeCompare(b.destPath || ''));
  unexpected.sort((a, b) => (a.path || '').localeCompare(b.path || ''));
  conflicts.sort((a, b) => (a.destPath || '').localeCompare(b.destPath || ''));
  discrepancies.sort((a, b) => (a.message || '').localeCompare(b.message || ''));

  return {
    status,
    reconciled: status === RECONCILIATION_STATUS.RECONCILED || status === RECONCILIATION_STATUS.RECONCILED_WITH_WARNINGS,
    canProceed,
    requiresManualIntervention,
    recommendedNextStep,
    persistenceSynced,
    startedAt,
    completedAt: Date.now(),
    buildIdentity: {
      projectId: expectedProjectId,
      projectName,
      buildId: state?.buildId || null,
      sourceFingerprint: state?.sourceFingerprint || (plan ? computeSourceFingerprint(plan) : null),
      planFingerprint: state?.planFingerprint || (plan ? computePlanFingerprint(plan) : null),
    },
    summary: {
      totalPlannedFiles: plannedFiles.length,
      matchesCount: matches.length,
      missingCount: missing.length,
      unexpectedCount: unexpected.length,
      conflictCount: conflicts.length,
      duplicateCount: duplicates.length,
      staleAllocationCount: staleAllocations.length,
      persistenceMismatchCount: persistenceMismatches.length,
      physicalMismatchCount: physicalMismatches.length,
      unsafeCount: unsafeItems.length,
      blockingCount: conflicts.length + unsafeItems.length,
    },
    discrepancies,
    matches,
    missing,
    unexpected,
    conflicts,
    duplicates,
    staleAllocations,
    persistenceMismatches,
    physicalMismatches,
    unsafeItems,
    safeActions,
  };
}

/**
 * Safely synchronizes persisted build state with verified physical truth.
 *
 * @param {object} params
 * @param {string} [params.statePath] Target state path
 * @param {object} [params.state] Current state object
 * @param {object} params.plan Archive plan
 * @param {Array<object>} params.matches Verified matches array
 * @returns {Promise<object>} Updated and persisted state
 */
async function synchronizePersistenceWithPhysicalState(params = {}) {
  const {
    statePath,
    state: givenState,
    plan,
    matches = [],
    completedAt = Date.now(),
  } = params;

  let state = givenState;
  if (!state && statePath) {
    state = await buildPersistence.loadState(statePath);
  }

  if (!state) {
    throw new Error('Cannot synchronize persistence: no state object or statePath provided.');
  }

  const effectivePlan = plan || state.plan;
  const totalFiles = effectivePlan ? (effectivePlan.totalFiles || effectivePlan.discs?.reduce((s, d) => s + (d.files?.length || 0), 0) || 0) : matches.length;

  const normalizedCompletedFiles = matches.map((m) => ({
    sourcePath: m.sourcePath || '',
    destPath: m.destPath,
    sizeBytes: typeof m.sizeBytes === 'number' ? m.sizeBytes : 0,
    sha256: m.sha256 || null,
    discLabel: m.discLabel || '',
    completedAt: m.completedAt || completedAt,
  }));

  const copied = normalizedCompletedFiles.map((f) => f.destPath).filter(Boolean);
  const completedCount = normalizedCompletedFiles.length;
  const unwrittenCount = Math.max(0, totalFiles - completedCount);
  const completedBytes = normalizedCompletedFiles.reduce((s, f) => s + (f.sizeBytes || 0), 0);

  // If 100% of planned files are physically complete and verified, mark COMPLETED
  const lifecycleStatus = (completedCount >= totalFiles && totalFiles > 0)
    ? buildPersistence.BUILD_LIFECYCLE_STATUS.COMPLETED
    : state.lifecycleStatus;

  const updatedState = {
    ...state,
    lifecycleStatus,
    completedFiles: normalizedCompletedFiles,
    copied,
    completedFilesCount: completedCount,
    unwrittenFilesCount: unwrittenCount,
    completedBytes,
    totalFiles,
    updatedAt: completedAt,
  };

  const targetPath = statePath || (state.outputPath ? path.join(state.outputPath, '.archive-state.json') : null);
  if (targetPath) {
    await buildPersistence.persistState(targetPath, updatedState);
  }

  return updatedState;
}

module.exports = {
  RECONCILIATION_CODES,
  RECONCILIATION_STATUS,
  reconcileArchiveState,
  synchronizePersistenceWithPhysicalState,
};
