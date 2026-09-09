// Scan Result (MB50.03) — deterministic aggregation of a completed scan into the
// MB50.03 contract: Sources, Files, Dates, Statistics, Destinations and a
// Capacity Preview. Pure computation over the scan's files + duplicate groups +
// inspected destinations. Never a write authorization.
//
// It consumes (does not replace) the existing scan output — files already carry
// resolved date/dateSource/sha256/sizeBytes and duplicate groups come from the
// existing duplicate engine.

// Deterministic chronological ordering (MB50.03 §16): resolved archival date asc,
// UNKNOWN last, then file name asc, then full path asc as the deterministic
// tie-breaker. Never depends on filesystem enumeration order.
function deterministicSort(files) {
  const list = Array.isArray(files) ? files : [];
  const dateKey = (d) => {
    if (!d || d === 'unknown') return '\uffff';
    return String(d);
  };
  return [...list].sort((a, b) => {
    const da = dateKey(a.date);
    const db = dateKey(b.date);
    if (da !== db) return da < db ? -1 : 1;
    const na = String(a.name || '');
    const nb = String(b.name || '');
    const nc = na.localeCompare(nb);
    if (nc !== 0) return nc;
    return String(a.path || '').localeCompare(String(b.path || ''));
  });
}

// Duplicate status per file from the existing duplicate engine's groups.
// removed files → 'duplicate'; kept and non-grouped files → 'unique'.
function duplicateStatusByPath(duplicateGroups) {
  const status = new Map();
  const removed = new Set();
  for (const group of Array.isArray(duplicateGroups) ? duplicateGroups : []) {
    if (!group || !Array.isArray(group.removed)) continue;
    if (group.kept && group.kept.path) status.set(group.kept.path, 'unique');
    for (const f of group.removed) {
      if (f && f.path) {
        status.set(f.path, 'duplicate');
        removed.add(f.path);
      }
    }
  }
  return { statusMap: status, removedPaths: removed };
}

function isUnknownDate(date) {
  return !date || date === 'unknown';
}

// Per-date groups (MB50.03 §15/§17): real dates in chronological order, plus an
// explicit 'unknown' group last so nothing is silently dropped.
function buildDateGroups(files) {
  const ordered = deterministicSort(files);
  const groups = new Map(); // date -> {date, fileCount, totalBytes}
  const order = [];
  for (const f of ordered) {
    const key = isUnknownDate(f.date) ? 'unknown' : String(f.date);
    let g = groups.get(key);
    if (!g) {
      g = { date: key, fileCount: 0, totalBytes: 0 };
      groups.set(key, g);
      order.push(g);
    }
    g.fileCount += 1;
    g.totalBytes += Number.isFinite(f.sizeBytes) ? f.sizeBytes : 0;
  }
  order.sort((a, b) => {
    if (a.date === 'unknown') return 1;
    if (b.date === 'unknown') return -1;
    return a.date < b.date ? -1 : 1;
  });
  return order;
}

// Project statistics (MB50.03 §14). Eligible = files that would be planned
// (kept + unique files; the removed side of duplicate groups is not archived).
// UNKNOWN-date files remain eligible and are explicitly counted.
// MB50.04 §18 — `dateSourceCounts` breaks the total down by classification source
// so the result is reconcilable: EXIF + filename + modified + creation + unknown
// = totalFiles (each file counted exactly once).
function buildStatistics(files, removedPaths) {
  const list = Array.isArray(files) ? files : [];
  const removed = removedPaths instanceof Set ? removedPaths : new Set();
  let totalBytes = 0;
  let eligibleBytes = 0;
  let unknownDateFiles = 0;
  let unknownDateBytes = 0;
  const dateSourceCounts = { exif: 0, filename: 0, modified: 0, creation: 0, unknown: 0 };
  let conflictFiles = 0;
  for (const f of list) {
    const size = Number.isFinite(f.sizeBytes) ? f.sizeBytes : 0;
    totalBytes += size;
    if (!removed.has(f.path)) eligibleBytes += size;
    if (isUnknownDate(f.date)) {
      unknownDateFiles += 1;
      unknownDateBytes += size;
    }
    if (f.evidenceConflict === true) conflictFiles += 1;
    const src = isUnknownDate(f.date) ? 'unknown' : String(f.dateSourceUsed || 'unknown');
    if (Object.prototype.hasOwnProperty.call(dateSourceCounts, src)) dateSourceCounts[src] += 1;
    else dateSourceCounts.unknown += 1;
  }
  return {
    totalFiles: list.length,
    totalBytes,
    eligibleFiles: list.length - removed.size,
    eligibleBytes,
    duplicateFiles: removed.size,
    unknownDateFiles,
    unknownDateBytes,
    dateSourceCounts,
    conflictFiles,
  };
}

// Reconciliation (MB50.03 §28): no silent divergence. MB50.04 §18 adds the
// classification-source reconciliation: every file is counted exactly once.
function reconcile(statistics, dateGroups) {
  const groups = Array.isArray(dateGroups) ? dateGroups : [];
  const sumFiles = groups.reduce((s, g) => s + g.fileCount, 0);
  const sumBytes = groups.reduce((s, g) => s + g.totalBytes, 0);
  const counts = statistics.dateSourceCounts || {};
  const classifiedTotal = (counts.exif || 0) + (counts.filename || 0) + (counts.modified || 0) + (counts.creation || 0) + (counts.unknown || 0);
  const checks = [
    { name: 'files-vs-date-groups', expected: statistics.totalFiles, actual: sumFiles },
    { name: 'bytes-vs-date-groups', expected: statistics.totalBytes, actual: sumBytes },
    { name: 'eligible-bytes-bounded', expected: true, actual: statistics.eligibleBytes <= statistics.totalBytes },
    { name: 'duplicates-bounded', expected: true, actual: statistics.duplicateFiles <= statistics.totalFiles },
    { name: 'classification-reconciled', expected: statistics.totalFiles, actual: classifiedTotal },
  ];
  const ok = checks.every((c) => c.expected === c.actual);
  return { ok, checks: checks.map((c) => ({ ...c, ok: c.expected === c.actual })) };
}

// Capacity preview (MB50.03 §20/§21/§22). A PREDICTION ONLY — never a write
// authorization. Compares the planned archive size (duplicate-excluded eligible bytes)
// against the sum of the usable capacity of the configured destinations.
function buildCapacityPreview({ totalBytes, eligibleBytes, destinations }) {
  const total = Number.isFinite(totalBytes) ? totalBytes : 0;
  const planned = Number.isFinite(eligibleBytes) ? eligibleBytes : total;
  const list = Array.isArray(destinations) ? destinations : [];
  const usable = list
    .filter((d) => (d.status === 'validated' || d.status === 'active') && Number.isFinite(d.usableCapacity ?? d.usableBytes))
    .reduce((s, d) => s + (d.usableCapacity ?? d.usableBytes ?? 0), 0);
  const surplusBytes = usable - planned;
  const sufficient = usable >= planned;
  return {
    totalProjectBytes: total,
    plannedBytes: planned,
    totalUsableCapacity: usable,
    surplusBytes,
    deficitBytes: Math.max(0, -surplusBytes),
    sufficient,
    insufficient: !sufficient,
    // Conceptual message from MB50.03 §21 — the project may still proceed
    // because MB50 supports dynamic destination insertion. English is the
    // application's immutable user-facing language.
    warning: sufficient
      ? null
      : 'The configured destinations do not have enough space for the entire project. Additional destinations may be needed during execution.',
    authoritative: false,
  };
}

// Assemble the complete MB50.03 Scan Result contract.
function buildScanResult({ sources, files, duplicateGroups, destinations, capacityPreview }) {
  const orderedFiles = deterministicSort(files);
  const { statusMap, removedPaths } = duplicateStatusByPath(duplicateGroups);
  const dateGroups = buildDateGroups(orderedFiles);
  const statistics = buildStatistics(orderedFiles, removedPaths);
  const reconciliation = reconcile(statistics, dateGroups);

  return {
    complete: reconciliation.ok,
    sources: Array.isArray(sources) ? sources : [],
    files: orderedFiles.map((f) => ({
      path: f.path,
      name: f.name,
      sizeBytes: f.sizeBytes || 0,
      date: f.date || 'unknown',
      dateSource: f.dateSourceUsed || 'unknown',
      sha256: f.sha256 || null,
      duplicateStatus: statusMap.get(f.path) || 'unique',
      // MB50.04 — auditable classification evidence (single-engine output).
      classification: f.classification === 'unknown' ? 'unknown' : 'classified',
      evidenceConflict: !!f.evidenceConflict,
      exifDate: f.exifDate || null,
      filenameDate: f.filenameDate || null,
      createdDate: f.createdDate || null,
      modifiedDate: f.modifiedDate || null,
    })),
    dates: dateGroups,
    statistics,
    reconciliation,
    destinations: Array.isArray(destinations) ? destinations : [],
    capacityPreview: capacityPreview || null,
  };
}

module.exports = {
  deterministicSort,
  duplicateStatusByPath,
  buildDateGroups,
  buildStatistics,
  reconcile,
  buildCapacityPreview,
  buildScanResult,
};