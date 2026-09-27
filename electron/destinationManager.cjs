// Destination Manager (MB50.02-A) — registration, validation, identity,
// capacity and ordering authority for the project's configured destinations.
//
// This module REUSES the existing authorities — it does not replace them:
//   - physical identity  → electron/mediaIdentity.cjs (inspectMedia)
//   - capacity / usable  → electron/destinationCapacity.cjs (inspectDestination)
//   - project ownership  → canonical .archive index (archiveIndex.loadIndex)
//
// The destination registry itself is an ordered array of records stored in the
// project configuration (projectSchema `destinations[]`); the canonical `.archive`
// records the verified physical/capacity snapshot (destinations[] section).
// A destination is NOT "a path": it is physical identity + path + capacity +
// Custom Size + Safety Margin + usable capacity + status + history.
const path = require('path');
const fs = require('fs/promises');
const { inspectMedia } = require('./mediaIdentity.cjs');
const { inspectDestination } = require('./destinationCapacity.cjs');
const { archiveFileName, loadIndex } = require('./archiveIndex.cjs');

const DESTINATION_STATUSES = ['configured', 'validated', 'active', 'full', 'unavailable', 'removed', 'completed', 'exhausted'];

function normalizePath(p) {
  if (!p || typeof p !== 'string') return '';
  const trimmed = p.trim();
  if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) {
    return trimmed.slice(0, 2) + path.sep;
  }
  return trimmed.replace(/[\\/]+$/, '');
}

function nextDestinationId() {
  return `dest_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 8)}`;
}

// Convert a user Custom Size value + unit into bytes (null when unset/invalid).
function customSizeToBytes(value, unit = 'GB') {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = String(unit || 'GB').toUpperCase();
  const mult = u === 'MB' ? 1024 * 1024 : u === 'TB' ? 1024 ** 4 : u === 'B' ? 1 : 1024 ** 3;
  return Math.round(n * mult);
}

function safeMargin(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(100, Math.max(0, n));
}

/**
 * Inspect a destination path and produce a full registration record
 * (identity + capacity + Custom Size + Safety Margin + usable capacity),
 * reusing the existing identity and capacity authorities.
 * @param {{path:string, customSize?:number, customSizeUnit?:string, safetyMarginPercent?:number}} input
 * @returns {Promise<{ok:boolean,error?:string,stage?:string,registration?:object}>}
 */
async function inspectDestinationRegistration({ path: rawPath, customSize, customSizeUnit, safetyMarginPercent } = {}) {
  const root = normalizePath(rawPath);
  if (!root) return { ok: false, error: 'Invalid destination path.', stage: 'path' };

  const identity = inspectMedia(root);
  if (!identity.ok) {
    return { ok: false, error: identity.error || 'Cannot identify the destination media.', stage: 'identity' };
  }

  const customSizeBytes = customSizeToBytes(customSize, customSizeUnit);
  const capacity = await inspectDestination(root, { customSizeBytes, safetyMarginPercent });
  if (!capacity.ok) {
    return { ok: false, error: capacity.error || 'Cannot inspect destination capacity.', stage: 'capacity' };
  }

  return {
    ok: true,
    registration: {
      path: root,
      mediaId: identity.mediaId,
      identityReliability: identity.identityReliability,
      volumeLabel: identity.volumeLabel || null,
      fsType: identity.fsType,
      fsTypeLabel: identity.fsTypeLabel || capacity.fsTypeLabel || null,
      device: identity.device,
      totalBytes: capacity.totalBytes,
      freeBytes: capacity.freeBytes,
      reservedBytes: capacity.reservedBytes,
      customSizeBytes: capacity.customSizeBytes,
      safetyMarginPercent: capacity.safetyMarginPercent,
      usableBytes: capacity.usableBytes,
      inspectedAt: new Date().toISOString(),
    },
  };
}

/**
 * Verify a destination root does not belong to ANOTHER ArchiveMaster project.
 * A `.archive` index present at the destination root that belongs to a different
 * projectId is rejected (existing project-ownership protection).
 * @param {string} root
 * @param {string|null} projectId
 * @returns {Promise<{ok:boolean,error?:string,ownerProjectId?:string|null}>}
 */
async function checkDestinationProjectOwnership(root, projectId) {
  let names = [];
  try {
    names = await fs.readdir(root);
  } catch {
    return { ok: true, ownerProjectId: null };
  }
  const archiveName = names.find((n) => n.toLowerCase().endsWith('.archive'));
  if (!archiveName) return { ok: true, ownerProjectId: null };
  try {
    const text = await fs.readFile(path.join(root, archiveName), 'utf8');
    const data = JSON.parse(text);
    const owner = data?.project?.projectId || data?.projectId || null;
    if (owner && projectId && owner !== projectId) {
      return { ok: false, error: 'This destination already contains another ArchiveMaster project.', ownerProjectId: owner };
    }
    return { ok: true, ownerProjectId: owner };
  } catch {
    return { ok: true, ownerProjectId: null };
  }
}

/**
 * Append a validated registration record to the ordered destination registry,
 * in deterministic order, rejecting duplicates (path or physical identity).
 * @param {Array<object>} destinations
 * @param {object} registration  result of inspectDestinationRegistration().registration
 * @param {string|null} [projectId]
 * @returns {Promise<{ok:boolean,error?:string,destinations?:Array<object>,record?:object}>}
 */
async function registerDestination(destinations, registration, projectId = null) {
  const list = Array.isArray(destinations) ? destinations : [];
  const root = normalizePath(registration && registration.path);
  if (!root) return { ok: false, error: 'Invalid destination path.' };

  const lower = root.toLowerCase();
  if (list.some((d) => normalizePath(d.path).toLowerCase() === lower)) {
    return { ok: false, error: 'This destination is already registered in the project.' };
  }
  if (registration.mediaId && list.some((d) => d.mediaId === registration.mediaId)) {
    return { ok: false, error: 'This physical destination is already registered under another path.' };
  }

  const ownership = await checkDestinationProjectOwnership(root, projectId);
  if (!ownership.ok) return { ok: false, error: ownership.error };

  const record = {
    id: nextDestinationId(),
    order: list.length,
    path: root,
    mediaId: registration.mediaId || null,
    identityReliability: registration.identityReliability || 'root-path-only',
    volumeLabel: registration.volumeLabel || null,
    fsTypeLabel: registration.fsTypeLabel || null,
    device: typeof registration.device === 'number' ? registration.device : null,
    totalBytes: registration.totalBytes || null,
    freeBytes: registration.freeBytes || null,
    reservedBytes: registration.reservedBytes || null,
    usableBytes: registration.usableBytes || 0,
    status: 'validated',
    inspectedAt: registration.inspectedAt || new Date().toISOString(),
  };
  return { ok: true, destinations: [...list, record], record };
}

/**
 * Remove a destination by id, preserving the order of the remaining entries.
 */
function unregisterDestination(destinations, id) {
  const list = Array.isArray(destinations) ? destinations : [];
  const next = list.filter((d) => d.id !== id);
  return { destinations: next.map((d, i) => ({ ...d, order: i })), removed: next.length < list.length };
}

/**
 * Reorder destinations to match the supplied id sequence (unknown ids preserved
 * at the end in their existing relative order).
 */
function reorderDestinations(destinations, orderedIds) {
  const list = Array.isArray(destinations) ? destinations : [];
  const byId = new Map(list.map((d) => [d.id, d]));
  const seen = new Set();
  const ordered = [];
  for (const id of Array.isArray(orderedIds) ? orderedIds : []) {
    if (seen.has(id)) continue;
    const rec = byId.get(id);
    if (rec) { ordered.push(rec); seen.add(id); }
  }
  for (const rec of list) {
    if (!seen.has(rec.id)) { ordered.push(rec); seen.add(rec.id); }
  }
  return ordered.map((d, i) => ({ ...d, order: i }));
}

/**
 * Refresh a registered destination with a fresh identity/capacity snapshot.
 * MB50.02-C — Safety Margin / Custom Size are NOT per-destination configuration:
 * they are supplied by the SYSTEM (from Archive Configuration) at inspection
 * time. A destination never re-inspects itself with its own margin.
 * @param {Array<object>} destinations
 * @param {string} id
 * @param {string|null} projectId
 * @param {number|undefined} safetyMarginPercent system-supplied margin
 */
async function revalidateDestination(destinations, id, projectId = null, safetyMarginPercent) {
  const list = Array.isArray(destinations) ? destinations : [];
  const idx = list.findIndex((d) => d.id === id);
  if (idx < 0) return { ok: false, error: 'Destination not found.' };
  const current = list[idx];
  const registration = await inspectDestinationRegistration({
    path: current.path,
    safetyMarginPercent,
  });
  if (!registration.ok) {
    return { ok: false, error: registration.error, stage: registration.stage };
  }
  const ownership = await checkDestinationProjectOwnership(current.path, projectId);
  if (!ownership.ok) return { ok: false, error: ownership.error };
  const isExhausted = current.status === 'exhausted';
  const refreshed = {
    ...current,
    ...registration.registration,
    id: current.id,
    order: current.order,
    status: isExhausted ? 'exhausted' : 'validated',
    usableBytes: isExhausted ? 0 : (registration.registration?.usableBytes ?? 0),
  };
  const next = [...list];
  next[idx] = refreshed;
  return { ok: true, destinations: next, record: refreshed };
}

/**
 * Total usable capacity across all registered destinations (for capacity
 * analysis). Only counts VALIDATED/ACTIVE destinations with a usableBytes value.
 */
function totalUsableBytes(destinations) {
  const list = Array.isArray(destinations) ? destinations : [];
  return list
    .filter((d) => d.status === 'validated' || d.status === 'active')
    .reduce((sum, d) => sum + (Number.isFinite(d.usableBytes) ? d.usableBytes : 0), 0);
}

function findDestination(destinations, idOrPath) {
  const list = Array.isArray(destinations) ? destinations : [];
  const lower = normalizePath(String(idOrPath || '')).toLowerCase();
  return list.find((d) => d.id === idOrPath || normalizePath(d.path).toLowerCase() === lower) || null;
}

module.exports = {
  DESTINATION_STATUSES,
  normalizePath,
  nextDestinationId,
  customSizeToBytes,
  safeMargin,
  inspectDestinationRegistration,
  checkDestinationProjectOwnership,
  registerDestination,
  unregisterDestination,
  reorderDestinations,
  revalidateDestination,
  totalUsableBytes,
  findDestination,
  archiveFileName,
};