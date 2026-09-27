// BH1.00 — BUILD HISTORY & ARCHIVE LIFECYCLE
//
// Persistent, resilient, information-rich historical record of archive building.
// Implements:
//   - Persistent store (build-history.json with atomic writes and corruption recovery)
//   - Filesystem discovery & live availability evaluation (AVAILABLE, MISSING, DESTINATION_UNAVAILABLE)
//   - Dynamic build report & verification overlay (HEALTHY, ISSUES)
//   - Non-destructive history record removal (Never touches physical archives)
//   - Multi-disc and multi-destination representation
//   - Search, filter, and deterministic sort operations

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { isBuildReportFilename } = require('./buildReportName.cjs');

const SCHEMA_VERSION = 1;
const MAX_REPORT_BYTES = 4 * 1024 * 1024; // 4MB safe JSON limit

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
function normalizePath(p) { return path.resolve(String(p || '')).toLowerCase(); }

/**
 * Build History Store (JSON persistent registry).
 */
class BuildHistoryStore {
  constructor(options = {}) {
    this.storePath = typeof options === 'string' ? options : (options.storePath || path.join(process.cwd(), 'build-history.json'));
    this.entries = new Map(); // key: historyId
    this.load();
  }

  load() {
    let text;
    try {
      text = fs.readFileSync(this.storePath, 'utf8');
    } catch {
      return; // file doesn't exist yet → clean state
    }
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Corrupt JSON: preserve aside and start clean (never lose data silently)
      try {
        fs.renameSync(this.storePath, `${this.storePath}.corrupt-${Date.now()}`);
      } catch {}
      return;
    }
    if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION || !Array.isArray(parsed.records)) {
      return;
    }
    for (const r of parsed.records) {
      if (!r || typeof r !== 'object') continue;
      const sanitized = this.sanitizeRecord(r);
      if (sanitized && sanitized.historyId) {
        this.entries.set(sanitized.historyId, sanitized);
      }
    }
  }

  persist() {
    try {
      const dir = path.dirname(this.storePath);
      fs.mkdirSync(dir, { recursive: true });
      const payload = {
        schemaVersion: SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        records: Array.from(this.entries.values()),
      };
      const tmp = `${this.storePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmp, this.storePath);
    } catch (err) {
      console.error('Failed to persist build-history.json:', err);
    }
  }

  sanitizeRecord(r) {
    if (!r || typeof r !== 'object') return null;
    const historyId = typeof r.historyId === 'string' && r.historyId.trim()
      ? r.historyId
      : `hist_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    return {
      historyId,
      buildId: typeof r.buildId === 'string' ? r.buildId : null,
      projectId: typeof r.projectId === 'string' ? r.projectId : null,
      projectName: typeof r.projectName === 'string' ? r.projectName : 'Unnamed Archive',
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
      startedAt: typeof r.startedAt === 'string' ? r.startedAt : null,
      completedAt: typeof r.completedAt === 'string' ? r.completedAt : null,
      durationMs: typeof r.durationMs === 'number' ? r.durationMs : null,
      status: typeof r.status === 'string' ? r.status : 'Completed',
      availability: typeof r.availability === 'string' ? r.availability : 'AVAILABLE',
      outputPath: typeof r.outputPath === 'string' ? r.outputPath : '',
      destinations: Array.isArray(r.destinations) ? r.destinations.filter(d => typeof d === 'string') : (r.outputPath ? [r.outputPath] : []),
      sourceFolders: Array.isArray(r.sourceFolders) ? r.sourceFolders.filter(s => typeof s === 'string') : [],
      projectPath: typeof r.projectPath === 'string' ? r.projectPath : null,
      totalFiles: typeof r.totalFiles === 'number' ? r.totalFiles : null,
      filesCopied: typeof r.filesCopied === 'number' ? r.filesCopied : null,
      totalBytes: typeof r.totalBytes === 'number' ? r.totalBytes : null,
      discCount: typeof r.discCount === 'number' ? r.discCount : (Array.isArray(r.discLabels) ? r.discLabels.length : null),
      discLabels: Array.isArray(r.discLabels) ? r.discLabels.filter(l => typeof l === 'string') : [],
      errors: Array.isArray(r.errors) ? r.errors.slice(0, 50) : [],
      errorCount: typeof r.errorCount === 'number' ? r.errorCount : (Array.isArray(r.errors) ? r.errors.length : 0),
      resumed: r.resumed === true,
      thumbnailsEnabled: typeof r.thumbnailsEnabled === 'boolean' ? r.thumbnailsEnabled : null,
      thumbnailQuality: typeof r.thumbnailQuality === 'number' ? r.thumbnailQuality : null,
      thumbnailCount: typeof r.thumbnailCount === 'number' ? r.thumbnailCount : null,
      duplicatesEnabled: typeof r.duplicatesEnabled === 'boolean' ? r.duplicatesEnabled : null,
      verified: r.verified === 'HEALTHY' || r.verified === 'ISSUES' ? r.verified : null,
      verificationFile: typeof r.verificationFile === 'string' ? r.verificationFile : null,
      verificationSummary: r.verificationSummary && typeof r.verificationSummary === 'object' ? r.verificationSummary : null,
      reportFile: typeof r.reportFile === 'string' ? r.reportFile : null,
    };
  }

  recordBuildEvent(event = {}) {
    let matchKey = null;
    if (event.historyId && this.entries.has(event.historyId)) {
      matchKey = event.historyId;
    } else if (event.buildId) {
      for (const [k, v] of this.entries.entries()) {
        if (v.buildId === event.buildId) { matchKey = k; break; }
      }
    } else if (event.outputPath) {
      const norm = normalizePath(event.outputPath);
      for (const [k, v] of this.entries.entries()) {
        if (normalizePath(v.outputPath) === norm) { matchKey = k; break; }
      }
    }

    const existing = matchKey ? this.entries.get(matchKey) : null;
    const historyId = matchKey || event.historyId || `hist_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const record = this.sanitizeRecord({
      ...(existing || {}),
      ...event,
      historyId,
    });

    if (record) {
      this.entries.set(historyId, record);
      this.persist();
      return record;
    }
    return null;
  }

  remove(historyId) {
    if (this.entries.delete(historyId)) {
      this.persist();
      return true;
    }
    return false;
  }

  clear() {
    this.entries.clear();
    this.persist();
    return true;
  }

  list() {
    return Array.from(this.entries.values()).map(r => ({ ...r }));
  }
}

// Global default instance (can be overridden with custom path)
let defaultStore = null;
function getDefaultStore(storePath) {
  if (!defaultStore || (storePath && defaultStore.storePath !== storePath)) {
    defaultStore = new BuildHistoryStore({ storePath });
  }
  return defaultStore;
}

/**
 * Derive ONE history record from an archive output folder on disk.
 * Never throws for a single bad folder.
 */
async function deriveEntry(folder, { activeStatePaths = null } = {}) {
  const safeFolder = typeof folder === 'string' && folder.trim() ? folder : '';
  const entry = {
    historyId: `folder_${Buffer.from(safeFolder || 'unknown').toString('base64url')}`,
    folder: safeFolder,
    folderName: safeFolder ? path.basename(safeFolder) : 'Unknown Archive',
    available: false,
    availability: 'MISSING',
    status: 'Unavailable',
    resumed: false,
    verified: null, // 'HEALTHY' | 'ISSUES' | null
    projectName: safeFolder ? path.basename(safeFolder) : 'Unknown Archive',
    projectId: null,
    buildId: null,
    outputPath: safeFolder,
    createdAt: null,
    startedAt: null,
    completedAt: null,
    generatedAt: null,
    durationMs: null,
    totalFiles: null,
    filesCopied: null,
    totalBytes: null,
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
    destination: safeFolder,
    destinations: safeFolder ? [safeFolder] : [],
    destinationExists: false,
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

  if (!safeFolder) {
    return entry;
  }

  let st = await safeStat(safeFolder);
  if (!st || !st.isDirectory()) {
    entry.available = false;
    entry.status = 'Unavailable';
    entry.availability = 'MISSING';
    entry.destinationExists = false;
    return entry;
  }
  entry.available = true;
  entry.availability = 'AVAILABLE';
  entry.destinationExists = true;
  entry.status = 'Completed';

  // Check state file for in-progress / interrupted builds
  const statePath = path.join(folder, '.archive-state.json');
  const stateRead = await readJsonIfSmall(statePath);
  if (stateRead.ok && stateRead.value && typeof stateRead.value === 'object') {
    entry.interrupted = true;
    entry.buildId = typeof stateRead.value.buildId === 'string' ? stateRead.value.buildId : entry.buildId;
    entry.projectId = typeof stateRead.value.projectId === 'string' ? stateRead.value.projectId : entry.projectId;
    entry.stateFilesCopied = Array.isArray(stateRead.value.copied) ? stateRead.value.copied.length : null;
    if (activeStatePaths && activeStatePaths.has(toPosix(statePath))) entry.live = true;
  }

  // Build report (dynamic naming, newest wins)
  const report = await findNewestMatching(folder, isBuildReportFilename);
  if (!report) {
    if (!entry.interrupted) {
      entry.available = false;
      entry.status = 'Invalid report';
      entry.availability = 'INACCESSIBLE';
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
    entry.availability = 'INACCESSIBLE';
    return entry;
  }

  const r = parsed.value || {};
  entry.reportFile = report.name;
  entry.projectName = typeof r.projectName === 'string' ? r.projectName : entry.folderName;
  entry.generatedAt = typeof r.generatedAt === 'string' ? r.generatedAt : null;
  entry.completedAt = entry.generatedAt;
  entry.startedAt = typeof r.startedAt === 'string' ? r.startedAt : entry.generatedAt;
  entry.createdAt = entry.startedAt || entry.generatedAt;
  entry.totalFiles = typeof r.totalFiles === 'number' ? r.totalFiles : null;
  entry.filesCopied = typeof r.filesCopied === 'number' ? r.filesCopied : null;
  entry.totalBytes = typeof r.totalBytes === 'number' ? r.totalBytes : null;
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

  // Calculate duration if timestamps exist
  if (r.startedAt && r.generatedAt) {
    const t0 = new Date(r.startedAt).getTime();
    const t1 = new Date(r.generatedAt).getTime();
    if (t1 >= t0) entry.durationMs = t1 - t0;
  }

  // Status determination
  if (entry.live) entry.status = 'In Progress';
  else if (entry.interrupted) entry.status = 'Interrupted';
  else if (entry.errorCount > 0) entry.status = 'Failed';
  else entry.status = 'Completed';

  // Verification overlay (latest verification - *.json)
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
      if (entry.status === 'Completed') {
        entry.status = entry.verified === 'HEALTHY' ? 'Verified' : 'Issues';
      }
    }
  }

  const dst = await safeStat(folder);
  entry.destinationExists = !!(dst && dst.isDirectory());
  return entry;
}

/**
 * List history entries merging persistent store with watched roots on disk.
 */
async function listBuildHistory({ roots = [], activeOutputDirs = [], storePath = null } = {}) {
  const store = getDefaultStore(storePath);
  const storedRecords = store.list();
  const out = [];
  const seenPaths = new Set();
  const activeSet = new Set(activeOutputDirs.map(toPosix));

  // 1. Process persisted store records and check filesystem availability
  for (const rec of storedRecords) {
    const norm = normalizePath(rec.outputPath);
    seenPaths.add(norm);

    // Verify availability
    let availability = 'AVAILABLE';
    let exists = false;
    let live = false;

    if (rec.outputPath) {
      const st = await safeStat(rec.outputPath);
      if (st && st.isDirectory()) {
        exists = true;
        // Check live state
        const stateFile = path.join(rec.outputPath, '.archive-state.json');
        if (activeSet.has(toPosix(stateFile))) live = true;
      } else {
        // Distinguish missing directory from missing drive/root
        const parsedRoot = path.parse(rec.outputPath).root;
        const rootSt = await safeStat(parsedRoot);
        if (!rootSt) {
          availability = 'DESTINATION_UNAVAILABLE';
        } else {
          availability = 'MISSING';
        }
      }
    } else {
      availability = 'MISSING';
    }

    const merged = {
      ...rec,
      folder: rec.outputPath,
      folderName: rec.outputPath ? path.basename(rec.outputPath) : rec.projectName,
      available: exists,
      availability,
      destinationExists: exists,
      live,
      status: live ? 'In Progress' : (exists ? rec.status : 'Unavailable'),
    };

    // If folder exists, overlay newest verification and reports
    if (exists && rec.outputPath) {
      const liveDerived = await deriveEntry(rec.outputPath, { activeStatePaths: activeSet });
      if (liveDerived.verificationStatus) {
        merged.verified = liveDerived.verified;
        merged.verificationStatus = liveDerived.verificationStatus;
        merged.verificationSummary = liveDerived.verificationSummary;
        merged.verificationFile = liveDerived.verificationFile;
        if (merged.status === 'Completed') {
          merged.status = liveDerived.status;
        }
      }
      if (liveDerived.filesCopied !== null) merged.filesCopied = liveDerived.filesCopied;
      if (liveDerived.totalFiles !== null) merged.totalFiles = liveDerived.totalFiles;
    }

    out.push(merged);
  }

  // 2. Discover archive folders in watched roots not already in store
  for (const root of Array.isArray(roots) ? roots : []) {
    if (typeof root !== 'string' || !root.trim()) continue;
    let entries;
    try { entries = await fsp.readdir(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const folder = path.join(root, e.name);
      const norm = normalizePath(folder);
      if (seenPaths.has(norm)) continue;

      // Cheap pre-filter: check if folder contains archive markers
      let names;
      try { names = await fsp.readdir(folder); } catch { continue; }
      const looksLikeArchive = names.some((n) =>
        /^\.archive-state\.json$/i.test(n) ||
        /^labels\.pdf$/i.test(n) ||
        (/^catalog /i.test(n) && n.endsWith('.html')) ||
        n.includes(' - DISC_') ||
        isBuildReportFilename(n));

      if (!looksLikeArchive) continue;
      seenPaths.add(norm);

      const derived = await deriveEntry(folder, { activeStatePaths: activeSet });
      out.push(derived);
    }
  }

  return out;
}

// ── Search / Filter / Sort Pure Helpers ──

function haystack(e) {
  return [
    e.projectName, e.folderName, e.destination, e.outputPath,
    e.buildId, e.projectId, e.status, e.availability,
    ...(e.destinations || []),
    ...(e.sourceFolders || []),
  ].filter(Boolean).join('\n').toLowerCase();
}

function searchHistory(entries, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return entries;
  return entries.filter((e) => haystack(e).includes(q));
}

const STATUS_FILTERS = [
  'All', 'Completed', 'In Progress', 'Interrupted', 'Cancelled', 'Failed', 'Unavailable', 'Verified', 'Issues'
];

function filterHistory(entries, filter) {
  if (!filter || filter === 'All') return entries;
  return entries.filter((e) => {
    switch (filter) {
      case 'Resumed': return e.resumed === true;
      case 'Verified': return e.verified === 'HEALTHY';
      case 'Issues': return e.verified === 'ISSUES' || e.errorCount > 0 || e.status === 'Failed';
      case 'Unavailable': return e.available === false || e.status === 'Unavailable' || e.availability === 'MISSING' || e.availability === 'DESTINATION_UNAVAILABLE';
      case 'Cancelled': return e.status === 'Cancelled';
      case 'In Progress': return e.status === 'In Progress' || e.live === true;
      case 'Interrupted': return e.status === 'Interrupted' || e.interrupted === true;
      default: return e.status === filter;
    }
  });
}

function sortHistory(entries, key = 'date', dir = 'desc') {
  const mul = dir === 'asc' ? 1 : -1;
  const val = (e) => {
    switch (key) {
      case 'project': return (e.projectName || e.folderName || '').toLowerCase();
      case 'status': return (e.status || '').toLowerCase();
      case 'files': return e.filesCopied ?? e.totalFiles ?? -1;
      case 'size': return e.totalBytes ?? -1;
      case 'date': {
        const d = e.completedAt || e.generatedAt || e.startedAt || e.createdAt;
        return d ? new Date(d).getTime() || 0 : 0;
      }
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
  BuildHistoryStore,
  getDefaultStore,
  listBuildHistory,
  deriveEntry,
  searchHistory,
  filterHistory,
  sortHistory,
  STATUS_FILTERS,
};
