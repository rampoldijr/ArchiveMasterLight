// 14.10 — BUILD HISTORY (read-model / orchestration ONLY).
// Derives historical build records from EXISTING artifacts:
//   - dynamic build reports  (build-report - <Project>.json via buildReportName)
//   - verification reports   (verification - <Project>.json, latest wins)
//   - .archive-state.json    (interrupted/in-progress marker)
// No second build database, no reconciliation, no hashing, no thumbnail work.
const fsp = require('fs/promises');
const path = require('path');
const { isBuildReportFilename } = require('./buildReportName.cjs');

const MAX_REPORT_BYTES = 4 * 1024 * 1024; // bounded reads: ignore absurd JSON

async function safeStat(p) {
  try { return await fsp.stat(p); } catch { return null; }
}

async function readJsonIfSmall(p) {
  const st = await safeStat(p);
  if (!st || !st.isFile() || st.size > MAX_REPORT_BYTES) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(await fsp.readFile(p, 'utf8')) };
  } catch {
    return { ok: false, malformed: st.size <= MAX_REPORT_BYTES };
  }
}

async function findNewestMatching(dir, matcher) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return null; }
  const hits = [];
  for (const e of entries) {
    if (!e.isFile()) continue;
    if (!matcher(e.name)) continue;
    const full = path.join(dir, e.name);
    const st = await safeStat(full);
    hits.push({ name: e.name, full, mtimeMs: st ? st.mtimeMs : 0 });
  }
  if (hits.length === 0) return null;
  hits.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return hits[0];
}

function toPosix(p) { return String(p || '').replace(/\\/g, '/'); }

/**
 * Derive ONE history record from an archive output folder.
 * Exported for unit testing. Never throws for a single bad folder.
 */
async function deriveEntry(folder, { activeStatePaths = null } = {}) {
  const entry = {
    folder,
    folderName: path.basename(folder),
    available: true,
    status: 'Completed',
    resumed: false,
    verified: null, // 'HEALTHY' | 'ISSUES' | null
    projectName: null,
    projectId: null,
    buildId: null,
    outputPath: folder,
    startedAt: null,
    generatedAt: null,
    totalFiles: null,
    filesCopied: null,
    discCount: null,
    discLabels: [],
    errors: [],
    errorCount: 0,
    thumbnailsEnabled: null,
    thumbnailQuality: null,
    thumbnailCount: null,
    duplicatesEnabled: null,
    duplicateGroupsAffected: null,
    sourceFolders: null,
    destination: folder,
    destinationExists: true,
    reportFile: null,
    projectPath: null,
    projectPathExists: false,
    verificationFile: null,
    verificationStatus: null,
    verificationSummary: null,
    interrupted: false,
    stateFilesCopied: null,
    live: false,
  };

  let st = await safeStat(folder);
  if (!st || !st.isDirectory()) {
    entry.available = false;
    entry.status = 'Unavailable';
    entry.destinationExists = false;
    return entry;
  }

  // interruption / live marker
  const statePath = path.join(folder, '.archive-state.json');
  const stateRead = await readJsonIfSmall(statePath);
  if (stateRead.ok && stateRead.value && typeof stateRead.value === 'object') {
    entry.interrupted = true;
    entry.buildId = typeof stateRead.value.buildId === 'string' ? stateRead.value.buildId : entry.buildId;
    entry.projectId = typeof stateRead.value.projectId === 'string' ? stateRead.value.projectId : entry.projectId;
    entry.stateFilesCopied = Array.isArray(stateRead.value.copied) ? stateRead.value.copied.length : null;
    if (activeStatePaths && activeStatePaths.has(toPosix(statePath))) entry.live = true;
  }

  // build report (dynamic naming, newest wins)
  const report = await findNewestMatching(folder, isBuildReportFilename);
  if (!report) {
    if (!entry.interrupted) {
      entry.available = false;
      entry.status = 'Invalid report';
      entry.destinationExists = (await safeStat(folder)) !== null;
      return entry;
    }
    entry.status = 'Interrupted';
    return entry;
  }
  const parsed = await readJsonIfSmall(report.full);
  if (!parsed.ok) {
    entry.reportFile = report.name;
    entry.available = false;
    entry.status = 'Invalid report';
    return entry;
  }
  const r = parsed.value || {};
  entry.reportFile = report.name;
  entry.projectName = typeof r.projectName === 'string' ? r.projectName : entry.folderName;
  entry.generatedAt = typeof r.generatedAt === 'string' ? r.generatedAt : null;
  entry.startedAt = entry.generatedAt;
  entry.totalFiles = typeof r.totalFiles === 'number' ? r.totalFiles : null;
  entry.filesCopied = typeof r.filesCopied === 'number' ? r.filesCopied : null;
  entry.discLabels = Array.isArray(r.discs) ? r.discs.map((d) => (typeof d === 'string' ? d : d?.label)).filter(Boolean) : [];
  entry.discCount = entry.discLabels.length || null;
  entry.resumed = r.resumed === true;
  entry.errors = Array.isArray(r.errors) ? r.errors.slice(0, 50) : [];
  entry.errorCount = Array.isArray(r.errors) ? r.errors.length : 0;
  entry.thumbnailsEnabled = r.thumbnailGenerationEnabled === undefined ? null : !!r.thumbnailGenerationEnabled;
  entry.thumbnailQuality = typeof r.thumbnailQuality === 'number' ? r.thumbnailQuality : null;
  entry.thumbnailCount = typeof r.thumbnailCount === 'number' ? r.thumbnailCount : null;

  const opts = (r.options && typeof r.options === 'object') ? r.options : {};
  entry.sourceFolders = Array.isArray(opts.sourceFolders) ? opts.sourceFolders.filter((s) => typeof s === 'string') : null;
  entry.duplicatesEnabled = typeof opts.detectDuplicates === 'boolean' ? opts.detectDuplicates : null;
  entry.projectId = typeof opts.projectId === 'string' ? opts.projectId : entry.projectId;
  entry.projectPath = typeof opts.projectPath === 'string' ? opts.projectPath : null;
  if (entry.projectPath) {
    entry.projectPathExists = (await safeStat(entry.projectPath)) !== null;
  }

  // status precedence: live > interrupted > failed > completed
  if (entry.live) entry.status = 'In Progress';
  else if (entry.interrupted) entry.status = 'Interrupted';
  else if (entry.errorCount > 0) entry.status = 'Failed';

  // verification overlay (latest verification - *.json)
  const verif = await findNewestMatching(folder, (n) => {
    const l = n.toLowerCase();
    return l.startsWith('verification - ') && l.endsWith('.json');
  });
  if (verif) {
    const v = await readJsonIfSmall(verif.full);
    if (v.ok && v.value && typeof v.value === 'object') {
      entry.verificationFile = verif.name;
      entry.verified = v.value.status === 'HEALTHY' ? 'HEALTHY' : v.value.status === 'ISSUES' ? 'ISSUES' : null;
      entry.verificationStatus = entry.verified;
      entry.verificationSummary = {
        mode: typeof v.value.mode === 'string' ? v.value.mode : null,
        missingFiles: v.value.summary?.missingFiles ?? null,
        unexpectedFiles: v.value.summary?.unexpectedFiles ?? null,
        temporaryFiles: v.value.summary?.temporaryFiles ?? null,
        hashMismatches: v.value.summary?.hashMismatches ?? null,
        timestamp: typeof v.value.timestamp === 'string' ? v.value.timestamp : null,
      };
      if (entry.status === 'Completed') entry.status = entry.verified === 'HEALTHY' ? 'Verified' : 'Issues';
    }
  }

  const dst = await safeStat(folder);
  entry.destinationExists = !!(dst && dst.isDirectory());
  return entry;
}

/**
 * List history entries across roots. One bad folder never breaks the page.
 */
async function listBuildHistory({ roots, activeOutputDirs = [] }) {
  const out = [];
  const seen = new Set();
  const activeSet = new Set(activeOutputDirs.map(toPosix));
  for (const root of Array.isArray(roots) ? roots : []) {
    if (typeof root !== 'string' || !root.trim()) continue;
    let entries;
    try { entries = await fsp.readdir(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const folder = path.join(root, e.name);
      const key = toPosix(folder).toLowerCase();
      if (seen.has(key)) continue;
      // cheap pre-filter: only descend into folders that look like archive outputs
      let names;
      try { names = await fsp.readdir(folder); } catch { continue; }
      const looksLikeArchive = names.some((n) =>
        /^\.archive-state\.json$/i.test(n) ||
        /^labels\.pdf$/i.test(n) ||
        (/^catalog /i.test(n) && n.endsWith('.html')) ||
        n.includes(' - DISC_'));
      if (!looksLikeArchive) continue;
      seen.add(key);
      out.push(await deriveEntry(folder, { activeStatePaths: activeSet }));
    }
  }
  return out;
}

// ── pure helpers (unit-tested): search / filter / sort ──
function haystack(e) {
  return [
    e.projectName, e.folderName, e.destination, e.outputPath,
    e.buildId, e.projectId,
    ...(e.sourceFolders || []),
  ].filter(Boolean).join('\n').toLowerCase();
}

function searchHistory(entries, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return entries;
  return entries.filter((e) => haystack(e).includes(q));
}

const STATUS_FILTERS = ['All', 'Completed', 'Interrupted', 'Failed', 'Resumed', 'Verified', 'Issues'];

function filterHistory(entries, filter) {
  if (!filter || filter === 'All') return entries;
  return entries.filter((e) => {
    switch (filter) {
      case 'Resumed': return e.resumed === true;
      case 'Verified': return e.verified === 'HEALTHY';
      case 'Issues': return e.verified === 'ISSUES' || e.errorCount > 0 || e.status === 'Failed';
      default: return e.status === filter;
    }
  });
}

function sortHistory(entries, key = 'date', dir = 'desc') {
  const mul = dir === 'asc' ? 1 : -1;
  const val = (e) => {
    switch (key) {
      case 'project': return (e.projectName || e.folderName || '').toLowerCase();
      case 'status': return e.status.toLowerCase();
      case 'files': return e.filesCopied ?? e.totalFiles ?? -1;
      case 'date': return new Date(e.generatedAt || 0).getTime() || 0;
      default: return 0;
    }
  };
  return [...entries].sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * mul;
    return String(va).localeCompare(String(vb)) * mul;
  });
}

module.exports = {
  listBuildHistory,
  deriveEntry,
  searchHistory,
  filterHistory,
  sortHistory,
  STATUS_FILTERS,
};
