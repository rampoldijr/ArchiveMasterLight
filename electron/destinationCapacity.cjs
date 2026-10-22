// Destination Capacity Management (MB50).
//
// Main-process authority only. Computes the conservative usable capacity of a
// destination while guaranteeing the destination never drops below the minimum
// 5% free-space reserve. All calculations are intentionally conservative: the
// build path consults these numbers for EVERY disc, so no guesswork is left to
// the renderer.
const fs = require('fs/promises');
const path = require('path');

const SAFETY_MARGIN_PERCENT = 5;

// Conservative per-disc overhead: the Disc_ folder carries catalogs, the thumbnails
// directory, the Disc_1 canonical index copy and filesystem allocation slack.
const PER_DISC_METADATA_OVERHEAD_BYTES = 2 * 1024 * 1024;

// Conservative root-level overhead: build report, master catalog, labels, the
// root canonical index copy and allocation slack.
const ROOT_METADATA_OVERHEAD_BYTES = 8 * 1024 * 1024;

function fsTypeLabel(type) {
  const u = typeof type === 'number' ? type >>> 0 : 0;
  const known = {
    0x5346544e: 'NTFS',
    0x7373654d: 'exFAT',
  };
  return known[u] || `FS-0x${u.toString(16).toUpperCase()}`;
}

/**
 * Inspect a destination's real capacity and compute the AUTHORITATIVE usable
 * capacity for that destination (MB50.02-A §07/§08/§09):
 *
 *   physical capacity → configured Custom Size → Safety Margin → usable capacity
 *
 * The result's `safeUsableBytes`/`usableBytes` is the write-authority value: the
 * build guard never authorizes a write beyond it. Custom Size (per destination)
 * caps the planning ceiling below the physical total; Safety Margin (per
 * destination) is reserved and never treated as available.
 *
 * @param {string} dir
 * @param {object} [opts]
 * @param {number} [opts.customSizeBytes] Per-destination Custom Size cap (bytes).
 * @param {number} [opts.safetyMarginPercent] Per-destination Safety Margin (0–100; default 5).
 * @returns {Promise<{ok:boolean,error?:string,totalBytes?:number,freeBytes?:number,reservedBytes?:number,safeUsableBytes?:number,usableBytes?:number,customSizeBytes?:number|null,safetyMarginPercent?:number,fsType?:number,fsTypeLabel?:string,root?:string,device?:number}>}
 */
async function inspectDestination(dir, opts = {}) {
  if (!dir || typeof dir !== 'string' || dir.trim().length === 0) {
    return { ok: false, error: 'Invalid destination path.' };
  }
  const cleanDir = (/^[a-zA-Z]:[\\/]?$/.test(dir.trim()))
    ? dir.trim().slice(0, 2) + path.sep
    : dir.trim();
  let stat;
  try {
    stat = await fs.stat(cleanDir);
    if (!stat.isDirectory()) {
      return { ok: false, error: 'Destination is not a directory.' };
    }
  } catch {
    return { ok: false, error: 'Destination folder does not exist.' };
  }
  let s;
  try {
    s = await fs.statfs(cleanDir);
  } catch (err) {
    return { ok: false, error: `Cannot inspect destination capacity (${err instanceof Error ? err.message : 'statfs failed'}).` };
  }
  let totalBytes = s.blocks * s.bsize;
  let freeBytes = s.bavail * s.bsize;
  // TEST-ONLY (ARCHIVEMASTER_E2E): simulate a small destination so the real
  // capacity guard can be physically exercised. Never active in normal use.
  // ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS (pipe-separated) exempts specific
  // roots from the simulation so a continuation destination has real capacity.
  const e2eSim = process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;
  if (e2eSim && /^\d+$/.test(e2eSim)) {
    const realRoot = path.resolve(dir).toLowerCase();
    const exempt = (process.env.ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS || '')
      .split('|').map((p) => p.trim()).filter(Boolean)
      .some((p) => realRoot.startsWith(path.resolve(p).toLowerCase()));
    if (!exempt) {
      totalBytes = Number(e2eSim);
      freeBytes = Number(e2eSim);
    }
  }
  // Per-destination Custom Size caps the planning ceiling; Safety Margin is
  // applied on the (possibly capped) planning total. Backward compatible: when
  // no opts are supplied, customSizeBytes is null and margin defaults to 5%.
  const customSizeBytes = Number.isFinite(opts && opts.customSizeBytes) && opts.customSizeBytes > 0
    ? Math.round(opts.customSizeBytes)
    : null;
  const marginPercent = Number.isFinite(opts && opts.safetyMarginPercent)
    ? Math.min(100, Math.max(0, opts.safetyMarginPercent))
    : SAFETY_MARGIN_PERCENT;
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
    fsType: s.type,
    fsTypeLabel: fsTypeLabel(s.type),
    root: path.parse(dir).root,
    device: typeof stat.dev === 'number' ? stat.dev : 0,
  };
}

/**
 * Conservative estimate of the bytes a plan will consume on a destination.
 * Uses the plan's data bytes plus its own thumbnail estimate plus fixed
 * metadata overhead. Never smaller than the raw data alone.
 * @param {object} plan
 * @param {object} [opts]
 * @returns {{ projectEstimateBytes:number, thumbnailBytes:number, metadataOverheadBytes:number }}
 */
function estimateProjectBytes(plan, opts = {}) {
  const discs = Array.isArray(plan && plan.discs) ? plan.discs : [];
  const dataBytes = discs.reduce((sum, d) => sum + (Number(d.totalBytes) || 0), 0);
  const thumbnailBytes = Number(plan && plan.estimatedThumbnailBytes) || 0;
  const metadataOverheadBytes = ROOT_METADATA_OVERHEAD_BYTES + discs.length * PER_DISC_METADATA_OVERHEAD_BYTES;
  return {
    projectEstimateBytes: dataBytes + thumbnailBytes + metadataOverheadBytes,
    thumbnailBytes,
    metadataOverheadBytes,
  };
}

function discCostBytes(disc, plan, options = {}) {
  const data = Number(disc && disc.totalBytes) || 0;
  const totalData = Number(plan && plan.totalBytes) || data || 1;
  const thumbEstimate = Number(plan && plan.estimatedThumbnailBytes) || 0;
  const discThumbShare = Math.min(thumbEstimate, Math.ceil((data / totalData) * thumbEstimate));
  return data + discThumbShare + PER_DISC_METADATA_OVERHEAD_BYTES;
}

/**
 * How many consecutive discs (starting at fromIndex) fit inside a destination's
 * safe usable bytes. Conservative: uses per-disc overhead + thumbnail share.
 * @param {object} plan
 * @param {number} fromIndex
 * @param {number} safeUsableBytes
 * @param {object} [opts]
 * @returns {{ fitCount:number, fitBytes:number, fitFiles:number, allFit:boolean }}
 */
function fitDiscsToCapacity(plan, fromIndex, safeUsableBytes, opts = {}) {
  const discs = Array.isArray(plan && plan.discs) ? plan.discs : [];
  let fitCount = 0;
  let fitBytes = 0;
  let fitFiles = 0;
  for (let i = Math.max(0, fromIndex); i < discs.length; i += 1) {
    const disc = discs[i];
    const cost = discCostBytes(disc, plan, opts);
    if (fitBytes + cost > safeUsableBytes) break;
    fitBytes += cost;
    fitCount += 1;
    fitFiles += Array.isArray(disc.files) ? disc.files.length : 0;
  }
  return { fitCount, fitBytes, fitFiles, allFit: fitCount >= discs.length - Math.max(0, fromIndex) };
}

/**
 * True when the very next disc fits the destination (used as the pre-write guard).
 * @param {object} plan
 * @param {number} fromIndex
 * @param {number} safeUsableBytes
 * @returns {boolean}
 */
function nextDiscFits(plan, fromIndex, safeUsableBytes) {
  const discs = Array.isArray(plan && plan.discs) ? plan.discs : [];
  const disc = discs[Math.max(0, fromIndex)];
  if (!disc) return true;
  return discCostBytes(disc, plan) <= safeUsableBytes;
}

/**
 * Validates whether configured destinations have enough safe usable capacity
 * for the plan including data, thumbnails, per-disc metadata, and root metadata overhead.
 * Guarantees that the 5% safety margin is preserved across all output artifacts.
 *
 * @param {object} plan
 * @param {Array<object>} destinations
 * @param {object} [opts]
 * @returns {{ ok: boolean, aggregateUsableBytes: number, projectEstimateBytes: number, deficitBytes: number, perDestination: Array<object> }}
 */
function validateDestinationCapacity(plan, destinations = [], opts = {}) {
  const discs = Array.isArray(plan && plan.discs) ? plan.discs : [];
  const est = estimateProjectBytes(plan, opts);
  const totalRequired = est.projectEstimateBytes;

  const perDestination = (destinations || []).map((d, idx) => {
    const usable = Number(d.usableCapacity ?? d.usableBytes ?? d.safeUsableBytes) || 0;
    const assignedDiscs = discs.filter((disc) => (disc.destinationId && disc.destinationId === d.id) || (disc.destinationPath && path.resolve(disc.destinationPath).toLowerCase() === path.resolve(d.path || '').toLowerCase()));
    const discOverhead = assignedDiscs.length * PER_DISC_METADATA_OVERHEAD_BYTES;
    const rootOverhead = idx === 0 ? ROOT_METADATA_OVERHEAD_BYTES : 0;
    const dataBytes = assignedDiscs.reduce((sum, disc) => sum + (Number(disc.totalBytes) || 0), 0);
    const thumbBytes = assignedDiscs.reduce((sum, disc) => sum + (Number(disc.estimatedThumbnailBytes) || 0), 0);
    const totalDestCost = dataBytes + thumbBytes + discOverhead + rootOverhead;

    return {
      destinationId: d.destinationId || d.id || `dest_${idx + 1}`,
      path: d.path || d.destinationPath || '',
      usableCapacity: usable,
      dataBytes,
      thumbBytes,
      discOverhead,
      rootOverhead,
      totalDestCost,
      fits: usable >= totalDestCost,
      remainingUsable: Math.max(0, usable - totalDestCost),
    };
  });

  const aggregateUsableBytes = (destinations || []).reduce((sum, d) => sum + (Number(d.usableCapacity ?? d.usableBytes ?? d.safeUsableBytes) || 0), 0);
  const ok = aggregateUsableBytes >= totalRequired && perDestination.every((d) => d.fits || d.totalDestCost === 0);
  const deficitBytes = Math.max(0, totalRequired - aggregateUsableBytes);

  return {
    ok,
    aggregateUsableBytes,
    projectEstimateBytes: totalRequired,
    deficitBytes,
    perDestination,
  };
}

module.exports = {
  SAFETY_MARGIN_PERCENT,
  PER_DISC_METADATA_OVERHEAD_BYTES,
  ROOT_METADATA_OVERHEAD_BYTES,
  fsTypeLabel,
  inspectDestination,
  estimateProjectBytes,
  fitDiscsToCapacity,
  nextDiscFits,
  discCostBytes,
  validateDestinationCapacity,
};