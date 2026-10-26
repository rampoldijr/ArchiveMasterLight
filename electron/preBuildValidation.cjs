// Pre-Build Validation & Conflict Resolution (MB50.08)
//
// Deterministic, auditable pre-build validation layer acting as an authoritative
// build gate between planning (MB50.07) and physical build (MB50.09).
//
// This module REUSES existing authoritative subsystems:
//   - Source Discovery: electron/sourceDiscovery.cjs
//   - Scan & Date Resolution: electron/dateResolution.cjs, electron/scanResult.cjs
//   - Duplicate Analysis: electron/duplicateEngine.cjs
//   - Destination Management: electron/destinationManager.cjs
//   - Destination Capacity: electron/destinationCapacity.cjs, electron/capacityAnalysis.cjs
//   - Plan / Distribution: electron/plan.cjs, buildIdentity.cjs
//
// FROZEN INVARIANTS HONORED:
//   - Pure planning/validation gate: Zero physical writes (no copy/move/delete/mkdir/archive file creation).
//   - Single Safety Margin: Applied exactly ONCE via destinationCapacity.inspectDestination.
//   - Date hierarchy: EXIF -> Filename -> Modified -> Created -> UNKNOWN. stats.atime NEVER read.
//   - Duplicate identity: size + SHA-256. Excluded duplicates do not inflate planned bytes.
//   - English-only user-facing messages.

const fs = require('fs/promises');
const { constants: FS_CONSTANTS, statfsSync, existsSync } = require('fs');
const path = require('path');
const crypto = require('crypto');

const destinationCapacity = require('./destinationCapacity.cjs');
const destinationManager = require('./destinationManager.cjs');
const sourceDiscovery = require('./sourceDiscovery.cjs');
const duplicateEngine = require('./duplicateEngine.cjs');
const capacityAnalysis = require('./capacityAnalysis.cjs');

const VALIDATION_SEVERITY = Object.freeze({
  VALID: 'VALID',
  WARNING: 'WARNING',
  BLOCKING: 'BLOCKING',
  INFORMATIONAL: 'INFORMATIONAL',
});

const CONFLICT_CATEGORY = Object.freeze({
  SOURCE: 'source',
  DESTINATION: 'destination',
  CAPACITY: 'capacity',
  FILE: 'file',
  DUPLICATE: 'duplicate',
  DATE: 'date',
  PLAN: 'plan',
});

const CONFLICT_CODES = Object.freeze({
  SOURCE_MISSING: 'SOURCE_MISSING',
  SOURCE_INACCESSIBLE: 'SOURCE_INACCESSIBLE',
  SOURCE_NOT_A_DIRECTORY: 'SOURCE_NOT_A_DIRECTORY',
  SOURCE_FINGERPRINT_CHANGED: 'SOURCE_FINGERPRINT_CHANGED',
  DESTINATION_MISSING: 'DESTINATION_MISSING',
  DESTINATION_INACCESSIBLE: 'DESTINATION_INACCESSIBLE',
  DESTINATION_OWNERSHIP_MISMATCH: 'DESTINATION_OWNERSHIP_MISMATCH',
  DESTINATION_ORDER_CHANGED: 'DESTINATION_ORDER_CHANGED',
  DESTINATION_REMOVED: 'DESTINATION_REMOVED',
  CAPACITY_INSUFFICIENT: 'CAPACITY_INSUFFICIENT',
  ZERO_USABLE_CAPACITY: 'ZERO_USABLE_CAPACITY',
  AGGREGATE_CAPACITY_INSUFFICIENT: 'AGGREGATE_CAPACITY_INSUFFICIENT',
  CASE_B_EXCEEDS_DESTINATION_CAPACITY: 'CASE_B_EXCEEDS_DESTINATION_CAPACITY',
  CAPACITY_REDUCED_SUFFICIENT: 'CAPACITY_REDUCED_SUFFICIENT',
  FILE_MISSING: 'FILE_MISSING',
  FILE_INACCESSIBLE: 'FILE_INACCESSIBLE',
  FILE_SIZE_CHANGED: 'FILE_SIZE_CHANGED',
  SHA256_MISMATCH: 'SHA256_MISMATCH',
  ZERO_BYTE_FILE: 'ZERO_BYTE_FILE',
  DUPLICATE_STATUS_CHANGED: 'DUPLICATE_STATUS_CHANGED',
  DUPLICATE_EXCLUSION_PRESERVED: 'DUPLICATE_EXCLUSION_PRESERVED',
  DATE_CLASSIFICATION_CHANGED: 'DATE_CLASSIFICATION_CHANGED',
  DATE_CLASSIFICATION_PRESERVED: 'DATE_CLASSIFICATION_PRESERVED',
  PLAN_INFEASIBLE: 'PLAN_INFEASIBLE',
  CASE_A_OVERSIZED_FILE: 'CASE_A_OVERSIZED_FILE',
  CASE_C_MULTI_DESTINATION: 'CASE_C_MULTI_DESTINATION',
  NEVER_SPLIT_DAY_VIOLATION: 'NEVER_SPLIT_DAY_VIOLATION',
});

const CATEGORY_ORDER = Object.freeze({
  source: 1,
  destination: 2,
  capacity: 3,
  file: 4,
  duplicate: 5,
  date: 6,
  plan: 7,
});

const SEVERITY_ORDER = Object.freeze({
  BLOCKING: 1,
  WARNING: 2,
  INFORMATIONAL: 3,
});

async function computeSha256(filePath) {
  const { createReadStream } = require('fs');
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', (err) => reject(err));
  });
}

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

function sortConflicts(conflicts) {
  return [...conflicts].sort((a, b) => {
    const catA = CATEGORY_ORDER[a.category] || 99;
    const catB = CATEGORY_ORDER[b.category] || 99;
    if (catA !== catB) return catA - catB;

    const sevA = SEVERITY_ORDER[a.severity] || 99;
    const sevB = SEVERITY_ORDER[b.severity] || 99;
    if (sevA !== sevB) return sevA - sevB;

    const targetA = String(a.target || '');
    const targetB = String(b.target || '');
    if (targetA !== targetB) return targetA.localeCompare(targetB);

    return String(a.code || '').localeCompare(String(b.code || ''));
  });
}

async function validatePreBuild(input = {}) {
  const plan = input.plan || null;
  const isLightEdition = !!input.isLightEdition || !!input.sessionOnly;
  const sourceFolders = Array.isArray(input.sourceFolders) ? input.sourceFolders : (Array.isArray(plan?.options?.sourceRoots) ? plan.options.sourceRoots : []);
  const destinations = Array.isArray(input.destinations) ? input.destinations : (Array.isArray(plan?.destinations) ? plan.destinations : []);
  const projectId = typeof input.projectId === 'string' && input.projectId ? input.projectId : null;
  const safetyMarginPercent = typeof input.safetyMarginPercent === 'number'
    ? input.safetyMarginPercent
    : (typeof plan?.safetyMarginPercent === 'number' ? plan.safetyMarginPercent : 5);
  const customSizeBytes = typeof input.customSizeBytes === 'number' ? input.customSizeBytes : null;
  const checkHashes = !!input.checkHashes;
  const exhaustedDestinations = Array.isArray(input.exhaustedDestinations)
    ? input.exhaustedDestinations
    : (Array.isArray(plan?.options?.exhaustedDestinations) ? plan.options.exhaustedDestinations : []);

  const conflicts = [];
  const recommendations = [];

  // 1. SOURCE VALIDATION
  if (sourceFolders.length === 0) {
    conflicts.push({
      category: CONFLICT_CATEGORY.SOURCE,
      severity: VALIDATION_SEVERITY.BLOCKING,
      code: CONFLICT_CODES.SOURCE_MISSING,
      message: 'No source folders are configured for this project.',
      target: '',
      details: { reason: 'No source roots provided.' },
    });
  } else {
    for (const src of sourceFolders) {
      if (!src || typeof src !== 'string') continue;
      try {
        const st = await fs.stat(src);
        if (!st.isDirectory()) {
          conflicts.push({
            category: CONFLICT_CATEGORY.SOURCE,
            severity: VALIDATION_SEVERITY.BLOCKING,
            code: CONFLICT_CODES.SOURCE_NOT_A_DIRECTORY,
            message: 'Source path "' + src + '" is not a directory.',
            target: src,
            details: { path: src },
          });
          continue;
        }
        await fs.access(src, FS_CONSTANTS.R_OK);
      } catch (err) {
        const isMissing = err && (err.code === 'ENOENT' || err.code === 'ENOTDIR');
        conflicts.push({
          category: CONFLICT_CATEGORY.SOURCE,
          severity: VALIDATION_SEVERITY.BLOCKING,
          code: isMissing ? CONFLICT_CODES.SOURCE_MISSING : CONFLICT_CODES.SOURCE_INACCESSIBLE,
          message: isMissing
            ? 'Source folder "' + src + '" does not exist or has been removed.'
            : 'Source folder "' + src + '" is not accessible (' + (err instanceof Error ? err.message : 'access error') + ').',
          target: src,
          details: { path: src, error: err instanceof Error ? err.message : String(err) },
        });
      }
    }
  }

  // 2. DESTINATION & CAPACITY REVALIDATION
  const revalidatedDestinations = [];
  let aggregateUsable = 0;
  let aggregatePlanned = 0;
  let anyDestFitsFirstDisc = true;

  if (destinations.length === 0) {
    conflicts.push({
      category: CONFLICT_CATEGORY.DESTINATION,
      severity: VALIDATION_SEVERITY.BLOCKING,
      code: CONFLICT_CODES.DESTINATION_MISSING,
      message: 'No destination folders are configured for this project.',
      target: '',
      details: { reason: 'Destination list is empty.' },
    });
  } else {
    const destPlannedBytesMap = new Map();
    const destAllocatedDiscsMap = new Map();

    if (plan && Array.isArray(plan.discs)) {
      for (const disc of plan.discs) {
        const dPath = disc.destinationPath || destinations[0]?.path || destinations[0]?.destinationPath;
        if (dPath) {
          const norm = path.resolve(dPath).toLowerCase();
          const currentBytes = destPlannedBytesMap.get(norm) || 0;
          destPlannedBytesMap.set(norm, currentBytes + (disc.projectedTotalBytes || disc.totalBytes || 0));
          const discList = destAllocatedDiscsMap.get(norm) || [];
          discList.push(disc.label || disc.id);
          destAllocatedDiscsMap.set(norm, discList);
        }
      }
    }

    for (let i = 0; i < destinations.length; i++) {
      const d = destinations[i];
      const dPath = d.path || d.destinationPath || d.rootPath;
      const order = typeof d.order === 'number' ? d.order : i;
      if (!dPath || typeof dPath !== 'string') {
        conflicts.push({
          category: CONFLICT_CATEGORY.DESTINATION,
          severity: VALIDATION_SEVERITY.BLOCKING,
          code: CONFLICT_CODES.DESTINATION_MISSING,
          message: 'Destination entry at position ' + (order + 1) + ' has an invalid path.',
          target: '',
          details: { order },
        });
        continue;
      }

      const isExhausted = d.status === 'exhausted' || d.status === 'EXHAUSTED' || (Array.isArray(exhaustedDestinations) && exhaustedDestinations.some((e) => normalizeDriveRoot(e).toLowerCase() === normalizeDriveRoot(dPath).toLowerCase()));
      if (isExhausted) {
        conflicts.push({
          category: CONFLICT_CATEGORY.CAPACITY,
          severity: VALIDATION_SEVERITY.INFORMATIONAL,
          code: 'DESTINATION_EXHAUSTED',
          message: 'Destination "' + dPath + '" is marked exhausted for this project and will not be selected for future writes.',
          target: dPath,
        });
        const norm = path.resolve(dPath).toLowerCase();
        const allocatedDiscs = destAllocatedDiscsMap.get(norm) || [];
        revalidatedDestinations.push({
          destinationId: d.id || d.destinationId || ('dest_' + order),
          path: dPath,
          order,
          totalBytes: 0,
          freeBytes: 0,
          usableBytes: 0,
          plannedBytes: 0,
          discs: allocatedDiscs,
          status: 'EXHAUSTED',
        });
        continue;
      }

      if (projectId) {
        const ownership = await destinationManager.checkDestinationProjectOwnership(dPath, projectId);
        if (!ownership.ok) {
          conflicts.push({
            category: CONFLICT_CATEGORY.DESTINATION,
            severity: VALIDATION_SEVERITY.BLOCKING,
            code: CONFLICT_CODES.DESTINATION_OWNERSHIP_MISMATCH,
            message: ownership.error || 'Destination folder "' + dPath + '" belongs to another ArchiveMaster project.',
            target: dPath,
            details: { path: dPath, projectId },
          });
        }
      }

      const insp = await destinationCapacity.inspectDestination(dPath, {
        safetyMarginPercent: destinationManager.safeMargin(safetyMarginPercent),
      });

      if (!insp.ok) {
        conflicts.push({
          category: CONFLICT_CATEGORY.DESTINATION,
          severity: destinations.length > 1 ? VALIDATION_SEVERITY.WARNING : VALIDATION_SEVERITY.BLOCKING,
          code: CONFLICT_CODES.DESTINATION_INACCESSIBLE,
          message: 'Cannot access destination folder "' + dPath + '": ' + (insp.error || 'inspection failed') + '.',
          target: dPath,
          details: { path: dPath, error: insp.error },
        });
        continue;
      }

      const usableBytes = typeof insp.safeUsableBytes === 'number' ? insp.safeUsableBytes : (insp.usableBytes || 0);
      aggregateUsable += usableBytes;

      const norm = path.resolve(dPath).toLowerCase();
      const plannedBytesForDest = destPlannedBytesMap.get(norm) || 0;
      const allocatedDiscs = destAllocatedDiscsMap.get(norm) || [];
      aggregatePlanned += plannedBytesForDest;

      const initialUsable = typeof d.usableCapacity === 'number'
        ? d.usableCapacity
        : (typeof d.usableBytes === 'number' ? d.usableBytes : usableBytes);

      revalidatedDestinations.push({
        destinationId: d.id || d.destinationId || ('dest_' + order),
        path: dPath,
        order,
        totalBytes: insp.totalBytes,
        freeBytes: insp.freeBytes,
        usableBytes,
        plannedBytes: plannedBytesForDest,
        discs: allocatedDiscs,
        status: usableBytes >= plannedBytesForDest ? 'VALID' : 'INSUFFICIENT',
      });

      if (usableBytes <= 0) {
        conflicts.push({
          category: CONFLICT_CATEGORY.CAPACITY,
          severity: destinations.length > 1 ? VALIDATION_SEVERITY.WARNING : VALIDATION_SEVERITY.BLOCKING,
          code: CONFLICT_CODES.ZERO_USABLE_CAPACITY,
          message: 'Destination "' + dPath + '" has zero usable capacity after applying the ' + insp.safetyMarginPercent + '% Safety Margin.',
          target: dPath,
          details: { path: dPath, usableBytes, freeBytes: insp.freeBytes, safetyMarginPercent: insp.safetyMarginPercent },
        });
      } else if (plannedBytesForDest > usableBytes) {
        conflicts.push({
          category: CONFLICT_CATEGORY.CAPACITY,
          severity: VALIDATION_SEVERITY.INFORMATIONAL,
          code: CONFLICT_CODES.CAPACITY_INSUFFICIENT,
          message: 'Destination "' + dPath + '" has usable space (' + formatBytes(usableBytes) + ') for initial archive unit(s), but additional destinations will be needed for remaining discs (' + formatBytes(plannedBytesForDest) + ').',
          target: dPath,
          details: { path: dPath, plannedBytes: plannedBytesForDest, usableBytes, deficit: plannedBytesForDest - usableBytes },
        });
      } else if (usableBytes < initialUsable) {
        conflicts.push({
          category: CONFLICT_CATEGORY.CAPACITY,
          severity: VALIDATION_SEVERITY.WARNING,
          code: CONFLICT_CODES.CAPACITY_REDUCED_SUFFICIENT,
          message: 'Usable space on destination "' + dPath + '" decreased from ' + formatBytes(initialUsable) + ' to ' + formatBytes(usableBytes) + ', but remains sufficient for allocated discs (' + formatBytes(plannedBytesForDest) + ').',
          target: dPath,
          details: { path: dPath, initialUsable, currentUsable: usableBytes, plannedBytes: plannedBytesForDest },
        });
      }
    }

    const accessibleDestinations = revalidatedDestinations.filter((d) => d.status !== 'EXHAUSTED');
    if (destinations.length > 0 && accessibleDestinations.length === 0) {
      const hasInaccessible = conflicts.some((c) => c.code === CONFLICT_CODES.DESTINATION_INACCESSIBLE);
      if (hasInaccessible) {
        for (const c of conflicts) {
          if (c.code === CONFLICT_CODES.DESTINATION_INACCESSIBLE) {
            c.severity = VALIDATION_SEVERITY.BLOCKING;
          }
        }
      }
    }

    const discStartIndex = (typeof plan?.discStartIndex === 'number' && plan.discStartIndex >= 0) ? plan.discStartIndex : 0;
    const nextDisc = plan?.discs && plan.discs.length > discStartIndex ? plan.discs[discStartIndex] : (plan?.discs?.[0] || null);
    const nextDiscCost = nextDisc ? (nextDisc.projectedTotalBytes || nextDisc.totalBytes || 0) : 0;
    anyDestFitsFirstDisc = revalidatedDestinations.length === 0 || revalidatedDestinations.some((d) => d.usableBytes >= nextDiscCost && d.usableBytes > 0);

    if (!anyDestFitsFirstDisc && nextDiscCost > 0 && revalidatedDestinations.length > 0) {
      // WARNING (not BLOCKING): The build execution engine handles destination
      // exhaustion at runtime via the exhaustion flow (pause → modal → user adds
      // destination → continue). Blocking here prevents the user from ever
      // reaching the exhaustion flow. The build will start and immediately
      // trigger destination exhaustion if no destination can hold the next disc.
      conflicts.push({
        category: CONFLICT_CATEGORY.CAPACITY,
        severity: isLightEdition ? VALIDATION_SEVERITY.BLOCKING : VALIDATION_SEVERITY.WARNING,
        code: CONFLICT_CODES.CAPACITY_INSUFFICIENT,
        message: 'No configured destination has sufficient usable space to start the next archive disc (' + (nextDisc?.label || ('DISC_' + String(discStartIndex + 1).padStart(3, '0'))) + ', requires ' + formatBytes(nextDiscCost) + '). The build will start and request additional destinations as needed.',
        target: '',
        details: { nextDiscCost, destinations: revalidatedDestinations },
      });
    }

    const totalPlanned = plan?.projectedTotalBytes || plan?.totalBytes || aggregatePlanned;
    if (totalPlanned > aggregateUsable) {
      conflicts.push({
        category: CONFLICT_CATEGORY.CAPACITY,
        severity: isLightEdition ? VALIDATION_SEVERITY.BLOCKING : VALIDATION_SEVERITY.INFORMATIONAL,
        code: CONFLICT_CODES.AGGREGATE_CAPACITY_INSUFFICIENT,
        message: 'Total project planned bytes (' + formatBytes(totalPlanned) + ') exceed total usable capacity across all destinations (' + formatBytes(aggregateUsable) + '). Additional destinations will be requested during build execution when space is exhausted.',
        target: '',
        details: { totalPlanned, aggregateUsable, deficit: totalPlanned - aggregateUsable },
      });
    }
  }

  // 3. FILE INTEGRITY & HASH VALIDATION
  if (!plan || !Array.isArray(plan.discs) || plan.discs.length === 0) {
    conflicts.push({
      category: CONFLICT_CATEGORY.PLAN,
      severity: VALIDATION_SEVERITY.BLOCKING,
      code: CONFLICT_CODES.PLAN_INFEASIBLE,
      message: 'Archive plan is empty or missing. Please build an archive plan first.',
      target: '',
      details: { reason: 'No discs in plan.' },
    });
  } else {
    const allPlannedFiles = plan.discs.flatMap((d) => d.files || []);
    const verifiedPaths = new Set();

    for (const file of allPlannedFiles) {
      if (!file || !file.path || verifiedPaths.has(file.path)) continue;
      verifiedPaths.add(file.path);

      if (!path.isAbsolute(file.path)) {
        conflicts.push({
          category: CONFLICT_CATEGORY.FILE,
          severity: VALIDATION_SEVERITY.BLOCKING,
          code: CONFLICT_CODES.FILE_MISSING,
          message: 'Planned file "' + (file.name || 'unknown') + '" does not have an absolute source path.',
          target: file.path || file.name,
          details: { file },
        });
        continue;
      }

      try {
        const st = await fs.stat(file.path);
        if (st.isDirectory()) {
          conflicts.push({
            category: CONFLICT_CATEGORY.FILE,
            severity: VALIDATION_SEVERITY.BLOCKING,
            code: CONFLICT_CODES.FILE_INACCESSIBLE,
            message: 'Planned file path "' + file.path + '" is a directory, not a regular file.',
            target: file.path,
            details: { path: file.path },
          });
          continue;
        }

        if (st.size === 0 && file.sizeBytes === 0) {
          conflicts.push({
            category: CONFLICT_CATEGORY.FILE,
            severity: VALIDATION_SEVERITY.INFORMATIONAL,
            code: CONFLICT_CODES.ZERO_BYTE_FILE,
            message: 'File "' + file.name + '" is 0 bytes (zero-byte file preserved).',
            target: file.path,
            details: { path: file.path, sizeBytes: 0 },
          });
        } else if (typeof file.sizeBytes === 'number' && st.size !== file.sizeBytes) {
          conflicts.push({
            category: CONFLICT_CATEGORY.FILE,
            severity: VALIDATION_SEVERITY.BLOCKING,
            code: CONFLICT_CODES.FILE_SIZE_CHANGED,
            message: 'File "' + file.name + '" size changed on disk. Planned: ' + file.sizeBytes + ' bytes, Actual: ' + st.size + ' bytes.',
            target: file.path,
            details: { path: file.path, expectedSize: file.sizeBytes, actualSize: st.size },
          });
        }

        if (file.sha256 && (checkHashes || (typeof file.modifiedAt === 'string' && st.mtime.toISOString() !== file.modifiedAt))) {
          try {
            const actualHash = await computeSha256(file.path);
            if (actualHash !== file.sha256) {
              conflicts.push({
                category: CONFLICT_CATEGORY.FILE,
                severity: VALIDATION_SEVERITY.BLOCKING,
                code: CONFLICT_CODES.SHA256_MISMATCH,
                message: 'File "' + file.name + '" content hash (SHA-256) changed on disk. Planned: ' + file.sha256.slice(0, 8) + '..., Actual: ' + actualHash.slice(0, 8) + '...',
                target: file.path,
                details: { path: file.path, expectedHash: file.sha256, actualHash },
              });
            }
          } catch (hashErr) {
            conflicts.push({
              category: CONFLICT_CATEGORY.FILE,
              severity: VALIDATION_SEVERITY.BLOCKING,
              code: CONFLICT_CODES.FILE_INACCESSIBLE,
              message: 'Cannot compute SHA-256 for "' + file.name + '": ' + (hashErr instanceof Error ? hashErr.message : 'read error') + '.',
              target: file.path,
              details: { path: file.path, error: hashErr instanceof Error ? hashErr.message : String(hashErr) },
            });
          }
        }
      } catch (err) {
        const isMissing = err && (err.code === 'ENOENT' || err.code === 'ENOTDIR');
        conflicts.push({
          category: CONFLICT_CATEGORY.FILE,
          severity: VALIDATION_SEVERITY.BLOCKING,
          code: isMissing ? CONFLICT_CODES.FILE_MISSING : CONFLICT_CODES.FILE_INACCESSIBLE,
          message: isMissing
            ? 'Planned file "' + file.name + '" no longer exists at "' + file.path + '".'
            : 'Planned file "' + file.name + '" is not accessible (' + (err instanceof Error ? err.message : 'access error') + ').',
          target: file.path,
          details: { path: file.path, error: err instanceof Error ? err.message : String(err) },
        });
      }
    }
  }

  // 4. PLAN CONDITIONS & FEASIBILITY VALIDATION
  if (plan) {
    if (plan.distributionFeasible === false) {
      const isMultiDestAggregateOnly =
        plan.conditions?.aggregateStatus === 'AGGREGATE_CAPACITY_INSUFFICIENT' &&
        (!plan.unfittableFiles || plan.unfittableFiles.length === 0);

      if (!isMultiDestAggregateOnly || isLightEdition) {
        conflicts.push({
          category: CONFLICT_CATEGORY.PLAN,
          severity: VALIDATION_SEVERITY.BLOCKING,
          code: CONFLICT_CODES.PLAN_INFEASIBLE,
          message: 'Plan distribution is infeasible with current destination capacities.',
          target: '',
          details: { distributionFeasible: false },
        });
      } else {
        conflicts.push({
          category: CONFLICT_CATEGORY.PLAN,
          severity: anyDestFitsFirstDisc ? VALIDATION_SEVERITY.INFORMATIONAL : VALIDATION_SEVERITY.WARNING,
          code: CONFLICT_CODES.PLAN_INFEASIBLE,
          message: 'Plan distribution requires additional destinations during execution. The build will start and request additional destinations as needed.',
          target: '',
          details: { distributionFeasible: false },
        });
      }
    }

    const caseB = Array.isArray(plan.conditions?.unfittableFiles)
      ? plan.conditions.unfittableFiles
      : (Array.isArray(plan.conditions?.caseB_unfittableFiles) ? plan.conditions.caseB_unfittableFiles : (plan.unfittableFiles || []));
    if (caseB.length > 0) {
      for (const item of caseB) {
        conflicts.push({
          category: CONFLICT_CATEGORY.CAPACITY,
          severity: VALIDATION_SEVERITY.BLOCKING,
          code: CONFLICT_CODES.CASE_B_EXCEEDS_DESTINATION_CAPACITY,
          message: 'File "' + item.name + '" (' + (item.formattedSize || formatBytes(item.sizeBytes)) + ') exceeds the usable capacity of all configured destinations and cannot be divided.',
          target: item.name,
          details: { file: item },
        });
      }
    }

    const caseA = Array.isArray(plan.conditions?.oversizedFiles)
      ? plan.conditions.oversizedFiles
      : (Array.isArray(plan.conditions?.caseA_oversizedFiles)
        ? plan.conditions.caseA_oversizedFiles
        : (plan.oversizedFiles || []));
    if (caseA.length > 0) {
      for (const item of caseA) {
        conflicts.push({
          category: CONFLICT_CATEGORY.PLAN,
          severity: VALIDATION_SEVERITY.WARNING,
          code: CONFLICT_CODES.CASE_A_OVERSIZED_FILE,
          message: 'File "' + item.name + '" (' + (item.formattedSize || formatBytes(item.sizeBytes)) + ') exceeds Custom Size and has been placed on a dedicated disc (' + (item.discLabel || 'dedicated') + '). Build may proceed.',
          target: item.name,
          details: { file: item },
        });
      }
    }

    if (plan.conditions?.caseC_multiDestination) {
      conflicts.push({
        category: CONFLICT_CATEGORY.PLAN,
        severity: VALIDATION_SEVERITY.INFORMATIONAL,
        code: CONFLICT_CODES.CASE_C_MULTI_DESTINATION,
        message: 'Project exceeds single destination capacity and will be sequentially distributed across multiple destinations.',
        target: '',
        details: { caseC_multiDestination: true },
      });
    }
  }

  // 5. SUMMARY & DETERMINISTIC OUTPUT GENERATION
  const sortedConflicts = sortConflicts(conflicts);
  const blockingCount = sortedConflicts.filter((c) => c.severity === VALIDATION_SEVERITY.BLOCKING).length;
  const warningCount = sortedConflicts.filter((c) => c.severity === VALIDATION_SEVERITY.WARNING).length;
  const informationalCount = sortedConflicts.filter((c) => c.severity === VALIDATION_SEVERITY.INFORMATIONAL).length;

  const valid = blockingCount === 0;
  const readyToBuild = valid && (plan?.discs?.length || 0) > 0;
  const severity = blockingCount > 0
    ? VALIDATION_SEVERITY.BLOCKING
    : (warningCount > 0 ? VALIDATION_SEVERITY.WARNING : VALIDATION_SEVERITY.VALID);

  if (blockingCount > 0) {
    recommendations.push('Resolve all blocking conflicts before starting the archive build.');
  }
  if (warningCount > 0 && blockingCount === 0) {
    recommendations.push('Review warnings. Build may proceed if warnings are expected.');
  }
  if (readyToBuild && warningCount === 0) {
    recommendations.push('Project state is valid and ready for build authorization.');
  }

  return {
    ok: true,
    valid,
    canProceed: valid,
    readyToBuild,
    severity,
    summary: {
      totalConflicts: sortedConflicts.length,
      blockingCount,
      warningCount,
      informationalCount,
    },
    conflicts: sortedConflicts,
    revalidatedCapacity: {
      destinations: revalidatedDestinations,
      aggregatePlannedBytes: aggregatePlanned,
      aggregateUsableBytes: aggregateUsable,
      aggregateSufficient: aggregateUsable >= aggregatePlanned,
    },
    recommendations,
    validatedAt: new Date().toISOString(),
  };
}

module.exports = {
  VALIDATION_SEVERITY,
  CONFLICT_CATEGORY,
  CONFLICT_CODES,
  validatePreBuild,
  sortConflicts,
  formatBytes,
};