// Build identity binding, extracted from main.cjs so it can be unit-tested
// without booting the Electron main process.
//
// Contract: the canonical state file carries a strong identity that binds the
// persisted build to the EXACT inputs it was created from. Identity is derived
// ONLY from data that survives a restart inside the canonical state file (the
// persisted plan fields). No Date.now(), no Math.random(), no in-memory runtime
// ids (scanId/planId), no filesystem scans are ever used as identity.
//
// Resume is only allowed when every identity component of the newly requested
// build matches the persisted state. Any mismatch, or any state that lacks a
// complete identity, is rejected and the state file is left untouched.

const crypto = require('crypto');

function collectFiles(plan) {
  if (!plan || !Array.isArray(plan.discs)) return [];
  const files = [];
  for (const disc of plan.discs) {
    if (disc && Array.isArray(disc.files)) {
      for (const f of disc.files) {
        if (f && typeof f.path === 'string' && f.path.length > 0) files.push(f);
      }
    }
  }
  return files;
}

function sizePart(file) {
  return typeof file.sizeBytes === 'number' ? String(file.sizeBytes) : '';
}

function modPart(file) {
  return typeof file.modifiedAt === 'string' && file.modifiedAt.length > 0 ? file.modifiedAt : '';
}

function shaPart(file) {
  return typeof file.sha256 === 'string' && file.sha256.length > 0 ? file.sha256 : '';
}

function destPart(file) {
  return typeof file.destPath === 'string' ? file.destPath : '';
}

function digest(lines) {
  return crypto.createHash('sha256').update(lines.join('\n'), 'utf8').digest('hex');
}

/**
 * Deterministic fingerprint of the source input set the plan was built from.
 *
 * Binds path, sizeBytes, mtime (modifiedAt) and any existing content hash
 * (sha256). mtime is a zero-cost content-change proxy that is already captured
 * during the normal scan; sha256 is only present for files the scan pipeline
 * already hashed (dedupe gate from FIX 1). Neither requires a new hashing pass.
 *
 * @param {object|null} plan
 * @returns {string}
 */
function computeSourceFingerprint(plan) {
  const lines = collectFiles(plan)
    .map((f) => `${f.path}|${sizePart(f)}|${modPart(f)}|${shaPart(f)}`)
    .sort();
  return digest(lines);
}

/**
 * Deterministic fingerprint of the full plan: capacity/profile settings plus
 * every file's source path, size and destination layout.
 *
 * @param {object|null} plan
 * @returns {string}
 */
function computePlanFingerprint(plan) {
  const header = [
    plan && typeof plan.profileLabel === 'string' ? plan.profileLabel : '',
    typeof plan === 'object' && plan !== null && typeof plan.effectiveCapacityBytes === 'number' ? String(plan.effectiveCapacityBytes) : '',
    typeof plan === 'object' && plan !== null && typeof plan.safetyMarginPercent === 'number' ? String(plan.safetyMarginPercent) : '',
    typeof plan === 'object' && plan !== null && typeof plan.totalFiles === 'number' ? String(plan.totalFiles) : '',
    typeof plan === 'object' && plan !== null && typeof plan.totalBytes === 'number' ? String(plan.totalBytes) : '',
    typeof plan === 'object' && plan !== null && typeof plan.duplicateCount === 'number' ? String(plan.duplicateCount) : '',
    typeof plan === 'object' && plan !== null && typeof plan.excludedCount === 'number' ? String(plan.excludedCount) : '',
  ].join('|');
  const lines = collectFiles(plan)
    .map((f) => `${f.path}|${sizePart(f)}|${destPart(f)}`)
    .sort();
  return digest([header, ...lines]);
}

/**
 * Detailed, deterministic comparison between the persisted plan's source files
 * and the newly requested plan's source files.
 *
 * @returns {{ changed: number, missing: number, added: number }}
 */
function diffSourceFiles(statePlan, requestedPlan) {
  const toMap = (plan) => {
    const map = new Map();
    for (const f of collectFiles(plan)) {
      map.set(f.path, `${sizePart(f)}|${modPart(f)}|${shaPart(f)}`);
    }
    return map;
  };
  const prev = toMap(statePlan);
  const next = toMap(requestedPlan);
  let changed = 0;
  let missing = 0;
  let added = 0;
  for (const [p, sig] of prev) {
    if (!next.has(p)) missing += 1;
    else if (next.get(p) !== sig) changed += 1;
  }
  for (const p of next.keys()) {
    if (!prev.has(p)) added += 1;
  }
  return { changed, missing, added };
}

function arePathsEqual(pathA, pathB) {
  if (typeof pathA !== 'string' || typeof pathB !== 'string') return false;
  if (pathA === pathB) return true;
  try {
    const cleanA = pathA.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
    const cleanB = pathB.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
    if (cleanA === cleanB) return true;
    const normA = path.resolve(cleanA).replace(/\\+$/, '').toLowerCase();
    const normB = path.resolve(cleanB).replace(/\\+$/, '').toLowerCase();
    return normA === normB;
  } catch {
    return pathA.toLowerCase() === pathB.toLowerCase();
  }
}

/**
 * Decide whether a persisted state may be resumed for the newly requested build.
 *
 * @param {object} args
 * @param {object|null|undefined} args.state Parsed canonical state file (null when absent).
 * @param {string} args.outputPath Requested build output path.
 * @param {object|null|undefined} args.requestedPlan Plan requested for this build.
 * @param {string} [args.expectedProjectId] Project the requesting build belongs to.
 *                                          When both sides carry a projectId and they
 *                                          differ, the state belongs to ANOTHER project
 *                                          and must never be resumed.
 * @param {boolean} [args.allowOutputPathChange] MB50 multi-media continuation: the
 *                                          destination may legitimately change when a
 *                                          disc capacity limit was reached on the prior
 *                                          destination. This is ONLY honored when the
 *                                          persisted state carries a positive
 *                                          discStartIndex (i.e. discs were already
 *                                          archived elsewhere); otherwise the previous
 *                                          strict identity contract is kept.
 * @returns {{ allowed: boolean, reason: string | null }}
 */
function evaluateResume({ state, outputPath, requestedPlan, expectedProjectId, allowOutputPathChange = false }) {
  if (!state || typeof state !== 'object') {
    return { allowed: true, reason: null };
  }
  const pathsMatch = typeof outputPath === 'string' && arePathsEqual(state.outputPath, outputPath);
  if (!pathsMatch) {
    const continuedDiscs = typeof state.discStartIndex === 'number' && state.discStartIndex > 0;
    const isPausedContinuation = allowOutputPathChange && (state.paused === true || state.status === 'needs-new-destination' || !!state.largeFileIntervention || (Array.isArray(state.exhaustedDestinations) && state.exhaustedDestinations.length > 0));
    if (!(allowOutputPathChange && (continuedDiscs || isPausedContinuation))) {
      return { allowed: false, reason: 'Output path does not match the persisted build state. Start a new build.' };
    }
  }
  if (
    typeof expectedProjectId === 'string' && expectedProjectId.length > 0 &&
    typeof state.projectId === 'string' && state.projectId.length > 0 &&
    state.projectId !== expectedProjectId
  ) {
    return {
      allowed: false,
      reason: 'Persisted build belongs to a different project. Start a new build.',
    };
  }
  if (
    typeof state.buildId !== 'string' ||
    !state.buildId ||
    typeof state.sourceFingerprint !== 'string' ||
    !state.sourceFingerprint ||
    typeof state.planFingerprint !== 'string' ||
    !state.planFingerprint
  ) {
    return { allowed: false, reason: 'Persisted build state has no build identity and cannot be safely resumed. Start a new build.' };
  }
  if (!requestedPlan) {
    return { allowed: false, reason: 'No matching plan is available to verify the resume. Rebuild the archive plan first.' };
  }
  const sourceFingerprint = computeSourceFingerprint(requestedPlan);
  const planFingerprint = computePlanFingerprint(requestedPlan);
  if (sourceFingerprint !== state.sourceFingerprint) {
    const d = diffSourceFiles(state.plan, requestedPlan);
    const parts = [];
    if (d.changed > 0) parts.push(`Changed: ${d.changed} file${d.changed === 1 ? '' : 's'}`);
    if (d.missing > 0) parts.push(`Missing: ${d.missing} file${d.missing === 1 ? '' : 's'}`);
    if (d.added > 0) parts.push(`Added: ${d.added} file${d.added === 1 ? '' : 's'}`);
    const detail = parts.length > 0 ? ` (${parts.join('. ')})` : '';
    return {
      allowed: false,
      reason: `Source files changed since the build checkpoint${detail}. Start a new build after rescanning the source.`,
    };
  }
  if (planFingerprint !== state.planFingerprint) {
    return { allowed: false, reason: 'Plan layout differs from the persisted build state. Start a new build.' };
  }
  return { allowed: true, reason: null };
}

/**
 * Deterministic cryptographic file identity (Phase 2 Contract: Concept 6 & 14).
 * Combines relative path, size in bytes, and modification timestamp.
 *
 * @param {object} file
 * @returns {string} 64-character hex SHA-256 fileId
 */
function generateFileId(file) {
  if (!file || typeof file !== 'object') return '';
  const relPath = file.relPath || file.sourceRelPath || file.destPath || file.path || file.name || '';
  const size = typeof file.sizeBytes === 'number' ? String(file.sizeBytes) : (typeof file.size === 'number' ? String(file.size) : '0');
  const mtime = typeof file.modifiedAt === 'string' ? file.modifiedAt : (file.mtime ? String(file.mtime) : '');
  const rawKey = `${relPath.toLowerCase().replace(/\\/g, '/')}:${size}:${mtime}`;
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

module.exports = {
  computeSourceFingerprint,
  computePlanFingerprint,
  evaluateResume,
  diffSourceFiles,
  arePathsEqual,
  generateFileId,
};
