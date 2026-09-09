// Dynamic Destination Change Management (MB50.10)
//
// Authoritative engine for detecting destination state changes, validating replacements,
// preserving completed physical work, and deterministically re-planning unwritten work.
//
// REUSES EXISTING AUTHORITIES:
//   - Destination Management: electron/destinationManager.cjs
//   - Capacity & Safety Margin: electron/destinationCapacity.cjs
//   - Media Identity: electron/mediaIdentity.cjs
//   - Project Ownership: canonical .archive (archiveIndex.cjs)
//   - Planning Authority: electron/plan.cjs (buildArchivePlan)
//   - Pre-Build Gate: electron/preBuildValidation.cjs
//
// FROZEN INVARIANTS HONORED:
//   - Single Safety Margin applied ONCE without double-deduction.
//   - Never Split a Day across destinations/discs for unwritten work.
//   - Duplicate exclusion (size + SHA-256) preserved.
//   - Completed physical files are preserved and never rewritten.
//   - Source data is 100% read-only.
//   - English-only user-facing messages.

const path = require('path');
const fs = require('fs/promises');
const { constants: FS_CONSTANTS, existsSync } = require('fs');

const destinationManager = require('./destinationManager.cjs');
const destinationCapacity = require('./destinationCapacity.cjs');
const { inspectMedia } = require('./mediaIdentity.cjs');
const { buildArchivePlan } = require('./plan.cjs');

const DESTINATION_CHANGE_STATUS = Object.freeze({
  VALID: 'VALID',
  UNAVAILABLE: 'UNAVAILABLE',
  NOT_WRITABLE: 'NOT_WRITABLE',
  IDENTITY_CHANGED: 'IDENTITY_CHANGED',
  FOREIGN_OWNERSHIP: 'FOREIGN_OWNERSHIP',
  INSUFFICIENT_CAPACITY: 'INSUFFICIENT_CAPACITY',
  REMOVED: 'REMOVED',
  ADDED: 'ADDED',
});

const DESTINATION_CHANGE_CODES = Object.freeze({
  DESTINATION_VALID: 'DESTINATION_VALID',
  DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE',
  DESTINATION_NOT_WRITABLE: 'DESTINATION_NOT_WRITABLE',
  DESTINATION_IDENTITY_CHANGED: 'DESTINATION_IDENTITY_CHANGED',
  DESTINATION_FOREIGN_OWNERSHIP: 'DESTINATION_FOREIGN_OWNERSHIP',
  DESTINATION_INSUFFICIENT_CAPACITY: 'DESTINATION_INSUFFICIENT_CAPACITY',
  DESTINATION_REMOVED: 'DESTINATION_REMOVED',
  DESTINATION_ADDED: 'DESTINATION_ADDED',
});

/**
 * Live evaluation of destination availability, identity, writability, ownership, and capacity.
 * @param {object|string} destination Destination record or path
 * @param {object} [options]
 * @param {string|null} [options.projectId] Current project ID
 * @param {number} [options.safetyMarginPercent] System safety margin (applied once)
 * @param {number|null} [options.customSizeBytes] Custom size cap in bytes
 * @param {number} [options.requiredBytes] Optional required capacity to check against
 * @returns {Promise<{ok:boolean,status:string,code:string,usableBytes:number,freeBytes:number,totalBytes:number,mediaId:string|null,error?:string,recommendation?:string}>}
 */
async function evaluateDestinationAvailability(destination, options = {}) {
  const destPath = typeof destination === 'string' ? destination : destination?.path;
  const expectedMediaId = typeof destination === 'object' ? destination?.mediaId : null;
  const projectId = options.projectId || null;
  const safetyMarginPercent = destinationManager.safeMargin(options.safetyMarginPercent);
  const customSizeBytes = options.customSizeBytes || null;
  const requiredBytes = typeof options.requiredBytes === 'number' ? options.requiredBytes : 0;

  if (!destPath || typeof destPath !== 'string' || destPath.trim().length === 0) {
    return {
      ok: false,
      status: DESTINATION_CHANGE_STATUS.UNAVAILABLE,
      code: DESTINATION_CHANGE_CODES.DESTINATION_UNAVAILABLE,
      usableBytes: 0,
      freeBytes: 0,
      totalBytes: 0,
      mediaId: null,
      error: 'Destination path is invalid or empty.',
      recommendation: 'Specify a valid destination folder path.',
    };
  }

  const normPath = path.resolve(destPath);

  // 1. Accessibility Check
  try {
    const st = await fs.stat(normPath);
    if (!st.isDirectory()) {
      return {
        ok: false,
        status: DESTINATION_CHANGE_STATUS.UNAVAILABLE,
        code: DESTINATION_CHANGE_CODES.DESTINATION_UNAVAILABLE,
        usableBytes: 0,
        freeBytes: 0,
        totalBytes: 0,
        mediaId: null,
        error: `Destination path "${normPath}" is a file, not a directory.`,
        recommendation: 'Select a directory folder for the destination.',
      };
    }
  } catch (err) {
    return {
      ok: false,
      status: DESTINATION_CHANGE_STATUS.UNAVAILABLE,
      code: DESTINATION_CHANGE_CODES.DESTINATION_UNAVAILABLE,
      usableBytes: 0,
      freeBytes: 0,
      totalBytes: 0,
      mediaId: null,
      error: `Destination path "${normPath}" does not exist or is not mounted.`,
      recommendation: 'Ensure the destination media or drive is connected and accessible.',
    };
  }

  // 2. Writable Permissions Check
  try {
    await fs.access(normPath, FS_CONSTANTS.W_OK);
  } catch {
    return {
      ok: false,
      status: DESTINATION_CHANGE_STATUS.NOT_WRITABLE,
      code: DESTINATION_CHANGE_CODES.DESTINATION_NOT_WRITABLE,
      usableBytes: 0,
      freeBytes: 0,
      totalBytes: 0,
      mediaId: null,
      error: `Destination folder "${normPath}" is read-only or not writable.`,
      recommendation: 'Grant write permissions to the destination folder.',
    };
  }

  // 3. Physical Media Identity Check
  const identity = inspectMedia(normPath);
  if (!identity.ok) {
    return {
      ok: false,
      status: DESTINATION_CHANGE_STATUS.UNAVAILABLE,
      code: DESTINATION_CHANGE_CODES.DESTINATION_UNAVAILABLE,
      usableBytes: 0,
      freeBytes: 0,
      totalBytes: 0,
      mediaId: null,
      error: identity.error || 'Cannot inspect media identity.',
      recommendation: 'Verify the physical media health.',
    };
  }

  if (expectedMediaId && identity.mediaId && expectedMediaId !== identity.mediaId) {
    return {
      ok: false,
      status: DESTINATION_CHANGE_STATUS.IDENTITY_CHANGED,
      code: DESTINATION_CHANGE_CODES.DESTINATION_IDENTITY_CHANGED,
      usableBytes: identity.freeBytes || 0,
      freeBytes: identity.freeBytes || 0,
      totalBytes: identity.capacityBytes || 0,
      mediaId: identity.mediaId,
      error: `Destination media at "${normPath}" has changed identity (expected ${expectedMediaId}, found ${identity.mediaId}).`,
      recommendation: 'Reconnect the original destination media or confirm replacing it with this new volume.',
    };
  }

  // 4. Project Ownership Check
  const ownership = await destinationManager.checkDestinationProjectOwnership(normPath, projectId);
  if (!ownership.ok) {
    return {
      ok: false,
      status: DESTINATION_CHANGE_STATUS.FOREIGN_OWNERSHIP,
      code: DESTINATION_CHANGE_CODES.DESTINATION_FOREIGN_OWNERSHIP,
      usableBytes: 0,
      freeBytes: 0,
      totalBytes: 0,
      mediaId: identity.mediaId,
      error: ownership.error || `Destination "${normPath}" contains an archive belonging to another project.`,
      recommendation: 'Choose an empty folder or a destination assigned to this project.',
    };
  }

  // 5. Authoritative Capacity Inspection (Single Safety Margin applied once)
  const cap = await destinationCapacity.inspectDestination(normPath, {
    safetyMarginPercent,
    customSizeBytes,
  });

  if (!cap.ok) {
    return {
      ok: false,
      status: DESTINATION_CHANGE_STATUS.UNAVAILABLE,
      code: DESTINATION_CHANGE_CODES.DESTINATION_UNAVAILABLE,
      usableBytes: 0,
      freeBytes: 0,
      totalBytes: 0,
      mediaId: identity.mediaId,
      error: cap.error || 'Cannot inspect destination capacity.',
      recommendation: 'Check destination storage volume status.',
    };
  }

  const usableBytes = cap.usableBytes || 0;
  if (requiredBytes > 0 && usableBytes < requiredBytes) {
    return {
      ok: false,
      status: DESTINATION_CHANGE_STATUS.INSUFFICIENT_CAPACITY,
      code: DESTINATION_CHANGE_CODES.DESTINATION_INSUFFICIENT_CAPACITY,
      usableBytes,
      freeBytes: cap.freeBytes || 0,
      totalBytes: cap.totalBytes || 0,
      mediaId: identity.mediaId,
      error: `Destination "${normPath}" has insufficient usable capacity (${usableBytes} bytes available vs ${requiredBytes} bytes required).`,
      recommendation: 'Free up disk space on the destination or add another destination folder.',
    };
  }

  return {
    ok: true,
    status: DESTINATION_CHANGE_STATUS.VALID,
    code: DESTINATION_CHANGE_CODES.DESTINATION_VALID,
    usableBytes,
    freeBytes: cap.freeBytes || 0,
    totalBytes: cap.totalBytes || 0,
    mediaId: identity.mediaId,
    device: identity.device,
  };
}

/**
 * Detect state changes across a list of destinations compared to a previous snapshot.
 * @param {Array<object>} destinations Current destination configuration
 * @param {Array<object>} previousDestinations Previous destination snapshot
 * @param {object} [options]
 * @returns {Promise<{hasChanges:boolean,requiresReplan:boolean,destinationStates:Array<object>,added:Array<object>,removed:Array<object>,invalidDestinations:Array<object>}>}
 */
async function detectDestinationStateChanges(destinations = [], previousDestinations = [], options = {}) {
  const currentList = Array.isArray(destinations) ? destinations : [];
  const prevList = Array.isArray(previousDestinations) ? previousDestinations : [];

  const prevById = new Map(prevList.map((d) => [d.id || d.destinationId, d]));
  const prevByPath = new Map(prevList.map((d) => [path.resolve(d.path).toLowerCase(), d]));

  const destinationStates = [];
  const added = [];
  const invalidDestinations = [];
  let requiresReplan = false;

  for (const dest of currentList) {
    const destId = dest.id || dest.destinationId;
    const norm = path.resolve(dest.path).toLowerCase();
    const prev = prevById.get(destId) || prevByPath.get(norm) || null;

    const evalRes = await evaluateDestinationAvailability(dest, {
      ...options,
      projectId: options.projectId || dest.projectId,
    });

    const isAdded = !prev;
    if (isAdded) {
      added.push({ ...dest, evaluation: evalRes });
      requiresReplan = true;
    }

    const stateRecord = {
      id: destId,
      path: dest.path,
      order: dest.order,
      status: evalRes.status,
      code: evalRes.code,
      usableBytes: evalRes.usableBytes,
      previousStatus: prev ? (prev.status || 'validated') : null,
      changed: isAdded || (prev && prev.status !== evalRes.status),
      error: evalRes.error || null,
      recommendation: evalRes.recommendation || null,
      mediaId: evalRes.mediaId,
    };

    destinationStates.push(stateRecord);

    if (!evalRes.ok) {
      invalidDestinations.push(stateRecord);
      requiresReplan = true;
    }
  }

  // Detect removed destinations
  const currentIds = new Set(currentList.map((d) => d.id || d.destinationId));
  const currentPaths = new Set(currentList.map((d) => path.resolve(d.path).toLowerCase()));
  const removed = [];

  for (const prev of prevList) {
    const prevId = prev.id || prev.destinationId;
    const norm = path.resolve(prev.path).toLowerCase();
    if (!currentIds.has(prevId) && !currentPaths.has(norm)) {
      removed.push(prev);
      requiresReplan = true;
    }
  }

  const hasChanges = added.length > 0 || removed.length > 0 || invalidDestinations.length > 0;

  return {
    hasChanges,
    requiresReplan,
    destinationStates,
    added,
    removed,
    invalidDestinations,
  };
}

/**
 * Deterministically re-plan unwritten work while preserving completed physical files.
 * @param {object} params
 * @param {object} params.plan Existing authoritative plan
 * @param {Array<string|object>|Set<string>} params.completedFiles Set/Array of completed file paths or destPaths
 * @param {Array<object>} params.destinations Valid available destinations
 * @param {object} [params.options] Planning options (profileKey, safetyMargin, etc.)
 * @returns {object} Updated consolidated plan
 */
function replanUnwrittenWork({ plan, completedFiles = [], destinations = [], options = {} }) {
  if (!plan || !Array.isArray(plan.discs)) {
    throw new Error('Invalid plan provided for unwritten work replanning.');
  }

  const completedSet = new Set(
    Array.isArray(completedFiles)
      ? completedFiles.map((f) => (typeof f === 'string' ? f : f.destPath || f.path || f.name))
      : (completedFiles instanceof Set ? Array.from(completedFiles) : [])
  );

  const completedDiscs = [];
  const unwrittenFiles = [];

  const isFileDone = (f) => {
    const p = f.path;
    const dp = f.destPath;
    const nm = f.name;
    return (
      completedSet.has(p) ||
      completedSet.has(dp) ||
      completedSet.has(nm) ||
      (dp && completedSet.has(dp.replace(/\\/g, '/'))) ||
      (dp && completedSet.has(dp.replace(/\//g, '\\')))
    );
  };

  for (const disc of plan.discs) {
    const discFiles = disc.files || [];
    const doneFiles = discFiles.filter(isFileDone);
    const notDoneFiles = discFiles.filter((f) => !isFileDone(f));

    if (doneFiles.length > 0 && notDoneFiles.length === 0) {
      completedDiscs.push({
        ...disc,
        isCompleted: true,
      });
    } else if (doneFiles.length > 0 && notDoneFiles.length > 0) {
      completedDiscs.push({
        ...disc,
        files: doneFiles,
        totalBytes: doneFiles.reduce((s, f) => s + (f.sizeBytes || 0), 0),
        isCompleted: true,
      });
      for (const f of notDoneFiles) {
        unwrittenFiles.push({
          name: f.name,
          path: f.path,
          sizeBytes: f.sizeBytes,
          extension: f.extension,
          date: f.date,
          dateSource: f.dateSource,
          sha256: f.sha256,
          destPath: f.destPath,
          duplicateStatus: f.duplicateStatus || 'unique',
        });
      }
    } else {
      for (const f of notDoneFiles) {
        unwrittenFiles.push({
          name: f.name,
          path: f.path,
          sizeBytes: f.sizeBytes,
          extension: f.extension,
          date: f.date,
          dateSource: f.dateSource,
          sha256: f.sha256,
          destPath: f.destPath,
          duplicateStatus: f.duplicateStatus || 'unique',
        });
      }
    }
  }

  // If no unwritten files exist, return plan with all completed discs
  if (unwrittenFiles.length === 0) {
    return {
      ...plan,
      discs: completedDiscs,
      distributionFeasible: true,
      unwrittenFilesCount: 0,
      completedFilesCount: completedSet.size,
    };
  }

  // Filter destinations to valid ones
  const validDestinations = (Array.isArray(destinations) ? destinations : [])
    .filter((d) => d && (d.status === 'validated' || d.status === 'active' || !d.status) && (d.usableCapacity > 0 || d.usableBytes > 0))
    .map((d, i) => ({
      ...d,
      destinationId: String(d.id || d.destinationId || ('dest_' + (i + 1))),
      path: d.path || d.destinationPath,
      order: typeof d.order === 'number' ? d.order : i,
      usableCapacity: typeof d.usableCapacity === 'number' ? d.usableCapacity : (d.usableBytes || 0),
    }));

  const customUnit = options.customUnit || options.customSizeUnit || 'GB';
  const customSize = options.customSize !== undefined
    ? options.customSize
    : (plan.effectiveCapacityBytes ? plan.effectiveCapacityBytes / (1024 * 1024 * 1024) : 25);

  const planInput = {
    files: unwrittenFiles,
    profileKey: options.profileKey || 'custom',
    profileSizeGb: typeof options.profileSizeGb === 'number' ? options.profileSizeGb : 25,
    destinations: validDestinations,
    duplicateCount: plan.duplicateCount || 0,
    options: {
      customSize,
      customSizeUnit: customUnit,
      safetyMargin: options.safetyMargin !== undefined ? options.safetyMargin : (plan.safetyMarginPercent ?? 5),
      organizeBy: options.organizeBy || 'year-month',
      neverSplitDay: options.neverSplitDay !== false,
      generateThumbnails: !!options.generateThumbnails,
      thumbnailQuality: options.thumbnailQuality || 20,
      customExtensions: options.customExtensions,
      destinations: validDestinations,
    },
  };

  // Re-run authoritative planning engine on unwritten files
  const subPlan = buildArchivePlan(planInput);

  // Renumber newly planned discs so numbering continues sequentially from completed discs
  const startDiscIndex = completedDiscs.length + 1;
  const renumberedNewDiscs = (subPlan.discs || []).map((disc, idx) => {
    const discNum = startDiscIndex + idx;
    const discId = 'DISC_' + String(discNum).padStart(3, '0');
    const discLabel = 'DISC_' + String(discNum).padStart(3, '0');
    return {
      ...disc,
      id: discId,
      label: discLabel,
      isCompleted: false,
    };
  });

  const combinedDiscs = [...completedDiscs, ...renumberedNewDiscs];
  const combinedTotalBytes = combinedDiscs.reduce((sum, d) => sum + (d.totalBytes || 0), 0);
  const combinedTotalFiles = combinedDiscs.reduce((sum, d) => sum + (d.files ? d.files.length : 0), 0);

  // Combine destination allocations
  const destinationAllocations = [];
  for (const vDest of validDestinations) {
    const destNorm = path.resolve(vDest.path).toLowerCase();
    const discsOnDest = combinedDiscs.filter((d) => {
      const dPath = d.destinationPath || (d.files && d.files[0] && d.files[0].destinationPath);
      return dPath && path.resolve(dPath).toLowerCase() === destNorm;
    });

    destinationAllocations.push({
      destinationId: vDest.destinationId,
      destinationPath: vDest.path,
      discs: discsOnDest.map((d) => d.label || d.id),
      discCount: discsOnDest.length,
      totalBytes: discsOnDest.reduce((s, d) => s + (d.totalBytes || 0), 0),
    });
  }

  return {
    ...plan,
    profileLabel: subPlan.profileLabel || plan.profileLabel,
    effectiveCapacityBytes: subPlan.effectiveCapacityBytes || plan.effectiveCapacityBytes,
    totalFiles: combinedTotalFiles,
    totalBytes: combinedTotalBytes,
    duplicateCount: plan.duplicateCount || 0,
    excludedCount: plan.excludedCount || 0,
    discs: combinedDiscs,
    destinationAllocations,
    distributionFeasible: subPlan.distributionFeasible,
    conditions: subPlan.conditions || plan.conditions,
    unwrittenFilesCount: unwrittenFiles.length,
    completedFilesCount: completedSet.size,
  };
}

/**
 * Replace a destination with live validation and atomic replan of unwritten work.
 * @param {object} params
 * @param {object} params.plan Existing archive plan
 * @param {string} params.oldDestinationId Destination ID to replace
 * @param {object|string} params.newDestination New destination configuration or path
 * @param {Array<string|object>} [params.completedFiles] Already completed files
 * @param {Array<object>} [params.allDestinations] Current registered destinations
 * @param {object} [params.options] System options
 * @param {string|null} [params.projectId] Project ID
 * @returns {Promise<{ok:boolean,error?:string,status?:string,plan?:object,destinations?:Array<object>}>}
 */
async function replaceDestination({
  plan,
  oldDestinationId,
  newDestination,
  completedFiles = [],
  allDestinations = [],
  options = {},
  projectId = null,
}) {
  const newPath = typeof newDestination === 'string' ? newDestination : newDestination?.path;
  const newDestObj = typeof newDestination === 'object' ? newDestination : { path: newPath };

  // 1. Live evaluation of new destination
  const evalRes = await evaluateDestinationAvailability(newDestObj, {
    ...options,
    projectId,
  });

  if (!evalRes.ok) {
    return {
      ok: false,
      status: evalRes.status,
      code: evalRes.code,
      error: evalRes.error || 'Replacement destination is invalid.',
      recommendation: evalRes.recommendation,
    };
  }

  // 2. Build updated destination list
  const currentList = Array.isArray(allDestinations) ? allDestinations : [];
  const updatedDestinations = currentList.map((d) => {
    if (d.id === oldDestinationId || d.destinationId === oldDestinationId) {
      return {
        ...d,
        path: newPath,
        mediaId: evalRes.mediaId,
        usableBytes: evalRes.usableBytes,
        usableCapacity: evalRes.usableBytes,
        status: 'validated',
        error: null,
      };
    }
    return d;
  });

  // If oldDestination was not in list, append new destination
  if (!updatedDestinations.some((d) => d.id === oldDestinationId || d.destinationId === oldDestinationId)) {
    updatedDestinations.push({
      id: oldDestinationId || destinationManager.nextDestinationId(),
      path: newPath,
      mediaId: evalRes.mediaId,
      usableBytes: evalRes.usableBytes,
      usableCapacity: evalRes.usableBytes,
      order: updatedDestinations.length,
      status: 'validated',
    });
  }

  // 3. Deterministic replan of unwritten files
  const updatedPlan = replanUnwrittenWork({
    plan,
    completedFiles,
    destinations: updatedDestinations,
    options,
  });

  return {
    ok: true,
    status: DESTINATION_CHANGE_STATUS.VALID,
    plan: updatedPlan,
    destinations: updatedDestinations,
  };
}

module.exports = {
  DESTINATION_CHANGE_STATUS,
  DESTINATION_CHANGE_CODES,
  evaluateDestinationAvailability,
  detectDestinationStateChanges,
  replanUnwrittenWork,
  replaceDestination,
};
