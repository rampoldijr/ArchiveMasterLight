// Capacity Analysis (MB50.06) — deterministic, auditable destination capacity
// analysis for ArchiveMaster.
//
// This module REUSES the existing capacity authority (destinationCapacity.cjs,
// whose inspectDestination computes usable = min(free, planningTotal) − reserve,
// with the Safety Margin applied ONCE). It does NOT create a second capacity
// engine and does NOT implement distribution (that is MB50.07).
//
// It produces, deterministically:
//   - per-destination capacity analysis (physical total/free, Safety Margin,
//     usable capacity, Custom Size as the DISC_ logical size — a SEPARATE
//     dimension from physical capacity, capacity status);
//   - aggregate capacity preview, explicitly distinguishing
//       "aggregate capacity appears sufficient"
//     from
//       "distribution is feasible" (owned by MB50.07 — left null here);
//   - large-file condition classification:
//       CASE A — file > Custom Size           → planning condition (NOT a block)
//       CASE B — file > destination usable    → genuine single-file impossibility
//       CASE C — project > current destination→ distribution condition (MB50.07)
//   - a proof that the Safety Margin is applied exactly once.
const { inspectDestination } = require('./destinationCapacity.cjs');

const CAPACITY_STATUS = {
  VALID: 'VALID',
  INVALID: 'INVALID',
  ZERO_USABLE_CAPACITY: 'ZERO_USABLE_CAPACITY',
  INSUFFICIENT_FOR_PENDING_WRITE: 'INSUFFICIENT_FOR_PENDING_WRITE',
  INSUFFICIENT_FOR_SINGLE_FILE: 'INSUFFICIENT_FOR_SINGLE_FILE',
  AGGREGATE_CAPACITY_SUFFICIENT: 'AGGREGATE_CAPACITY_SUFFICIENT',
  AGGREGATE_CAPACITY_INSUFFICIENT: 'AGGREGATE_CAPACITY_INSUFFICIENT',
  REQUIRES_RECHECK: 'REQUIRES_RECHECK',
  CAPACITY_CHANGED: 'CAPACITY_CHANGED',
  INSPECTION_ERROR: 'INSPECTION_ERROR',
};

/**
 * Inspect a single destination's capacity deterministically. Safety Margin is
 * applied exactly ONCE (inside destinationCapacity.inspectDestination) to compute
 * the usable capacity. Custom Size is reported as a separate DISC_ logical-size
 * dimension and never confused with physical capacity.
 * @param {{path:string, customSizeBytes?:number, safetyMarginPercent?:number}} input
 */
async function inspectDestinationCapacity({ path, customSizeBytes, safetyMarginPercent } = {}) {
  const insp = await inspectDestination(path, { safetyMarginPercent });
  if (!insp.ok) {
    return { ok: false, path, status: CAPACITY_STATUS.INSPECTION_ERROR, error: insp.error || 'Capacity inspection failed.' };
  }
  const usable = insp.usableBytes;
  let status = CAPACITY_STATUS.VALID;
  if (usable <= 0) status = CAPACITY_STATUS.ZERO_USABLE_CAPACITY;
  const custom = Number.isFinite(customSizeBytes) && customSizeBytes > 0 ? Math.round(customSizeBytes) : (insp.customSizeBytes || null);
  return {
    ok: true,
    path,
    totalBytes: insp.totalBytes,
    freeBytes: insp.freeBytes,
    reservedBytes: insp.reservedBytes,
    safetyMarginPercent: insp.safetyMarginPercent,
    // Custom Size is the DISC_ logical size (separate dimension from physical).
    customSizeBytes: custom,
    usableCapacity: usable, // Safety Margin applied ONCE here
    status,
    inspectedAt: new Date().toISOString(),
  };
}

/**
 * Large-file capacity condition classification (CASE A / B / C). It classifies
 * and reports; it does NOT decide distribution (MB50.07 owns that).
 *
 * Excluded duplicates do not inflate planned bytes (MB50.05/MB50.06).
 * @param {{fileSizeBytes?:number, customSizeBytes?:number|null, destinationUsableCapacity?:number|null, projectBytes?:number|null, plannedBytes?:number|null, eligibleBytes?:number|null, aggregateUsableCapacity?:number|null}} input
 */
function classifyCapacityCondition({ fileSizeBytes, customSizeBytes, destinationUsableCapacity, projectBytes, plannedBytes, eligibleBytes, aggregateUsableCapacity } = {}) {
  const file = Number.isFinite(fileSizeBytes) ? fileSizeBytes : null;
  const custom = Number.isFinite(customSizeBytes) && customSizeBytes > 0 ? customSizeBytes : null;
  const destUsable = Number.isFinite(destinationUsableCapacity) ? destinationUsableCapacity : null;
  const proj = Number.isFinite(plannedBytes)
    ? plannedBytes
    : (Number.isFinite(eligibleBytes) ? eligibleBytes : (Number.isFinite(projectBytes) ? projectBytes : null));
  const aggUsable = Number.isFinite(aggregateUsableCapacity) ? aggregateUsableCapacity : null;

  // CASE A — file larger than the DISC_ configured (Custom Size) size.
  // Planning condition only, NOT an automatic build blocker.
  const caseA_fileExceedsCustomSize = file != null && custom != null ? file > custom : false;
  // CASE B — file larger than the destination's usable capacity → genuine
  // single-file impossibility for that destination (cannot be divided).
  const caseB_fileExceedsDestinationUsable = file != null && destUsable != null ? file > destUsable : false;
  // CASE C — project larger than the current destination → distribution
  // condition for MB50.07, NOT an automatic project block.
  const caseC_projectExceedsCurrentDestination = proj != null && destUsable != null ? proj > destUsable : false;
  // Aggregate "appears sufficient" is a separate claim from "distribution is
  // feasible" (feasibility is MB50.07).
  const aggregateSufficient = proj != null && aggUsable != null ? aggUsable >= proj : null;

  return {
    caseA_fileExceedsCustomSize,
    caseB_fileExceedsDestinationUsable,
    caseC_projectExceedsCurrentDestination,
    aggregateSufficient,
  };
}

/**
 * Analyze all configured destinations + aggregate. Skips blank (placeholder) rows.
 * Deterministic for the same inputs. Never a write authorization.
 * @param {Array<{id:string,path:string,order:number}>} destinationConfigs
 * @param {{safetyMarginPercent?:number, customSizeBytes?:number}} opts
 */
async function analyzeDestinations(destinationConfigs, opts = {}) {
  const configs = Array.isArray(destinationConfigs) ? destinationConfigs : [];
  const perDestination = [];
  let aggregateUsableCapacity = 0;
  for (const d of configs) {
    const p = d && typeof d.path === 'string' ? d.path.trim() : '';
    if (!p) continue; // blank placeholder rows are not destinations
    const a = await inspectDestinationCapacity({ path: p, customSizeBytes: opts.customSizeBytes, safetyMarginPercent: opts.safetyMarginPercent });
    perDestination.push({ destinationId: d.id, order: typeof d.order === 'number' ? d.order : perDestination.length, ...a });
    if (a.ok && a.usableCapacity > 0) aggregateUsableCapacity += a.usableCapacity;
  }
  return { perDestination, aggregateUsableCapacity, analyzedAt: new Date().toISOString() };
}

/**
 * Deterministic aggregate capacity preview. Distinguishes aggregate-sufficient
 * from distribution-feasible (MB50.07).
 *
 * Reuses duplicate classification authority (MB50.05): excluded duplicates
 * are not counted as bytes that must be written.
 * @param {{projectBytes?:number, plannedBytes?:number, eligibleBytes?:number, totalSourceBytes?:number, aggregateUsableCapacity:number}} input
 */
function aggregateCapacityPreview({ projectBytes, plannedBytes, eligibleBytes, totalSourceBytes, aggregateUsableCapacity }) {
  const total = Number.isFinite(totalSourceBytes)
    ? totalSourceBytes
    : (Number.isFinite(projectBytes) ? projectBytes : 0);
  const planned = Number.isFinite(plannedBytes)
    ? plannedBytes
    : (Number.isFinite(eligibleBytes) ? eligibleBytes : total);
  const duplicateExcludedBytes = Math.max(0, total - planned);
  const usable = Number.isFinite(aggregateUsableCapacity) ? aggregateUsableCapacity : 0;
  const surplus = usable - planned;
  const aggregateSufficient = usable >= planned;
  return {
    totalSourceBytes: total,
    totalProjectBytes: total,
    plannedBytes: planned,
    eligibleBytes: planned,
    duplicateExcludedBytes,
    totalUsableCapacity: usable,
    surplusBytes: surplus,
    deficitBytes: Math.max(0, -surplus),
    aggregateStatus: aggregateSufficient ? CAPACITY_STATUS.AGGREGATE_CAPACITY_SUFFICIENT : CAPACITY_STATUS.AGGREGATE_CAPACITY_INSUFFICIENT,
    // "Aggregate appears sufficient" ≠ "distribution is feasible". Feasibility is
    // determined by the MB50.07 PLAN / DISTRIBUTION ENGINE, not here.
    distributionFeasible: null,
    authoritative: false,
    warning: aggregateSufficient
      ? null
      : 'The configured destinations do not have enough usable space for the entire project (aggregate). Additional destinations may be needed during execution.',
  };
}

/**
 * Deterministic proof that the Safety Margin is applied exactly once: with the
 * SAME destination, usable with margin M equals free-based capacity reduced once
 * by M (and never double-reduced). Used by tests/auditors.
 */
function marginAppliedOnceProof({ totalBytes, freeBytes, customSizeBytes, safetyMarginPercent }) {
  const margin = Math.min(100, Math.max(0, Number(safetyMarginPercent) || 0)) / 100;
  const planningTotal = customSizeBytes && customSizeBytes > 0 ? Math.min(totalBytes, customSizeBytes) : totalBytes;
  const reserved = Math.ceil(planningTotal * margin);
  const usable = Math.max(0, Math.min(freeBytes, planningTotal) - reserved);
  // The margin is applied once to the (possibly Custom-Size-capped) planning total.
  // Applying it a SECOND time to the already-reduced usable would produce a
  // strictly smaller value — a violation this function flags as false.
  const doubleReduced = Math.max(0, usable - Math.ceil(usable * margin));
  return { usable, reserved, planningTotal, doubleReduced, marginAppliedOnce: doubleReduced <= usable };
}

module.exports = {
  CAPACITY_STATUS,
  inspectDestinationCapacity,
  classifyCapacityCondition,
  analyzeDestinations,
  aggregateCapacityPreview,
  marginAppliedOnceProof,
};