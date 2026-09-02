// 14.8 — ARCHIVE VERIFIER (orchestration layer ONLY).
// Reuses existing primitives — it must never duplicate:
//  - reconciliation logic   → electron/reconcile.cjs
//  - report naming          → electron/buildReportName.cjs
//  - path security          → electron/catalogSecurity.cjs
//  - hashing                → crypto sha256 (same primitive as main.cjs)
//
// READ-ONLY guarantee: the ONLY filesystem write performed by this module is
// the verification report itself (`verification - <Project>.json`), which is a
// protected artifact. Nothing else is created, modified or deleted.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const {
  enumerateArchiveFiles,
  reconcilePaths,
} = require('./reconcile.cjs');
const { isBuildReportFilename } = require('./buildReportName.cjs');

const VERIFICATION_VERSION = '1';

function sanitizeProjectNameForFile(name) {
  const base = String(name || 'project').trim().replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ');
  return base.length > 0 ? base : 'project';
}

function verificationReportName(projectName) {
  return `verification - ${sanitizeProjectNameForFile(projectName)}.json`;
}

function isVerificationReportName(name) {
  const n = String(name || '').toLowerCase();
  return n.startsWith('verification - ') && n.endsWith('.json');
}

async function findBuildReport(archiveRoot) {
  let entries;
  try { entries = await fsp.readdir(archiveRoot, { withFileTypes: true }); }
  catch { return null; }
  const candidates = [];
  for (const e of entries) {
    if (e.isFile() && isBuildReportFilename(e.name)) {
      const full = path.join(archiveRoot, e.name);
      const st = await fsp.stat(full).catch(() => null);
      candidates.push({ name: e.name, full, mtimeMs: st ? st.mtimeMs : 0 });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs); // newest wins (collision suffixes)
  return candidates[0];
}

async function findLatestVerificationReport(archiveRoot) {
  let entries;
  try { entries = await fsp.readdir(archiveRoot, { withFileTypes: true }); }
  catch { return null; }
  const candidates = [];
  for (const e of entries) {
    if (e.isFile() && isVerificationReportName(e.name)) {
      const full = path.join(archiveRoot, e.name);
      const st = await fsp.stat(full).catch(() => null);
      candidates.push({ name: e.name, full, mtimeMs: st ? st.mtimeMs : 0 });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0];
}

function sha256File(fullPath, onChunk) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(fullPath, { highWaterMark: 1 << 20 });
    stream.on('data', (chunk) => { hash.update(chunk); if (onChunk) onChunk(chunk.length); });
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function toPosix(p) { return String(p || '').replace(/\\/g, '/'); }

/**
 * verifyArchive({ archiveRoot, mode: 'structure'|'full', signal, onProgress })
 * Returns the verification result object (NOT written to disk by this function).
 */
async function verifyArchive({ archiveRoot, mode = 'structure', signal, onProgress } = {}) {
  const started = Date.now();
  const findings = [];
  const discsOut = [];
  const addFinding = (type, disc, relPath, detail) => {
    findings.push({ type, disc: disc || '', path: toPosix(relPath || ''), ...(detail ? { detail } : {}) });
  };
  const progress = (payload) => { try { onProgress && onProgress(payload); } catch { /* listener errors must not break verification */ } };
  const cancelled = () => signal && signal.cancelled;

  progress({ phase: 'validating', current: '' });

  // ── root validation ──
  let rootStat = null;
  try { rootStat = await fsp.stat(archiveRoot); } catch { rootStat = null; }
  if (!rootStat || !rootStat.isDirectory()) {
    return {
      schemaVersion: 1,
      verificationVersion: VERIFICATION_VERSION,
      projectName: '',
      archiveRoot: '',
      timestamp: new Date().toISOString(),
      mode,
      status: 'ISSUES',
      summary: emptySummary(),
      findings: [{ type: 'ARCHIVE_ROOT_INVALID', disc: '', path: '', detail: 'Archive folder does not exist or is not a directory.' }],
      discs: [],
      durationMs: Date.now() - started,
    };
  }

  // ── build report discovery + parse ──
  progress({ phase: 'report', current: '' });
  const report = await findBuildReport(archiveRoot);
  let parsed = null;
  if (!report) {
    addFinding('REPORT_MISSING', '', '', 'Build report is missing or invalid.');
  } else {
    try {
      parsed = JSON.parse(await fsp.readFile(report.full, 'utf8'));
      if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
    } catch {
      parsed = null;
      addFinding('REPORT_INVALID', '', report.name, 'Build report is missing or invalid.');
    }
  }

  const baseName = path.basename(archiveRoot);
  // Canonical build-time base name survives archive-folder renames (copies/moves).
  const canonicalBase = (parsed && typeof parsed.outputPath === 'string' && parsed.outputPath.trim())
    ? path.basename(parsed.outputPath.trim())
    : baseName;
  const projectName = (parsed && typeof parsed.projectName === 'string' && parsed.projectName.trim())
    ? parsed.projectName
    : baseName;

  // Expected DISC labels come from the build report when available.
  const expectedDiscLabels = Array.isArray(parsed?.discs)
    ? parsed.discs.map((d) => (typeof d === 'string' ? d : d?.label)).filter(Boolean)
    : [];
  const generateCatalog = !!(parsed?.options?.generateCatalog ?? parsed?.generateCatalog ?? false);
  const generateLabels = !!(parsed?.options?.generateLabels ?? parsed?.generateLabels ?? false);

  if (!parsed || typeof parsed.totalFiles !== 'number') {
    addFinding('EXPECTED_STATE_UNKNOWN', '', '', 'Verification could not establish a complete expected archive state.');
  }

  // Root artifacts that must exist
  if (generateLabels) {
    const okLabels = await exists(path.join(archiveRoot, 'labels.pdf'));
    if (!okLabels) addFinding('ARTIFACT_MISSING', '', 'labels.pdf', 'Expected artifact labels.pdf is missing.');
  }
  if (generateCatalog) {
    // reconcile.knownRootArtifacts allows BOTH master-catalog spellings
    const masterA = path.join(archiveRoot, `${canonicalBase} - Catalog Master.html`);
    const masterB = path.join(archiveRoot, `Catalog ${canonicalBase}.html`);
    if (!(await exists(masterA)) && !(await exists(masterB))) {
      addFinding('ARTIFACT_MISSING', '', `Catalog ${canonicalBase}.html`, 'Expected master catalog artifact is missing.');
    }
  }

  // ── discover DISC folders on disk ──
  let rootEntries = [];
  try { rootEntries = await fsp.readdir(archiveRoot, { withFileTypes: true }); } catch { rootEntries = []; }
  const discDirs = rootEntries.filter((e) => e.isDirectory() && / - DISC_\d+$/.test(e.name));
  for (const label of expectedDiscLabels) {
    if (!discDirs.some((d) => d.name.endsWith(` - ${label}`))) {
      addFinding('DISC_FOLDER_MISSING', label, `${baseName} - ${label}`, 'Planned DISC folder is missing.');
    }
  }

  // ── per-DISC enumeration + previous-manifest comparison ──
  const manifest = {}; // posixRel -> { size }
  let actualDataTotal = 0;

  for (const d of discDirs) {
    if (cancelled()) break;
    const discDirName = d.name;
    const discLabel = (/DISC_\d+$/.exec(discDirName) || [''])[0];
    const catalogBasename = `Catalog ${canonicalBase} - ${discLabel}.html`;
    progress({ phase: 'structure', current: discDirName });

    const { data, temp } = await enumerateArchiveFiles(path.join(archiveRoot, discDirName), catalogBasename);

    // sizes for manifest / structure checks
    const sized = [];
    for (const rel of data) {
      const st = await fsp.stat(path.join(archiveRoot, discDirName, rel)).catch(() => null);
      sized.push({ rel, size: st ? st.size : -1 });
      if (st) { manifest[`${discLabel}/${toPosix(rel)}`] = { size: st.size }; actualDataTotal += 1; }
    }

    for (const t of temp) {
      addFinding('TEMPORARY', discLabel, `${discLabel}/${toPosix(t)}`, 'Temporary file left inside the archive.');
    }

    discsOut.push({
      disc: discLabel,
      status: 'HEALTHY',
      expectedFiles: null, // filled below when a manifest/report count is usable
      actualFiles: data.length,
      missing: 0,
      unexpected: 0,
      temporary: temp.length,
      files: sized.map((s) => ({ path: `${discLabel}/${toPosix(s.rel)}`, size: s.size })),
    });
  }

  // Empty-DISC expectation: planned but zero archived files AND zero folders found at all
  if (expectedDiscLabels.length > 0 && discDirs.length === 0 && !cancelled()) {
    addFinding('NO_DISC_FOLDERS', '', '', 'No DISC folders present in the archive root.');
  }

  // ── compare against previous verification manifest (exact missing/unexpected) ──
  const prev = await findLatestVerificationReport(archiveRoot);
  let prevFiles = null;
  if (prev) {
    try {
      const pj = JSON.parse(await fsp.readFile(prev.full, 'utf8'));
      if (pj && pj.files && typeof pj.files === 'object') prevFiles = pj.files;
    } catch { prevFiles = null; }
  }

  let missingCount = 0;
  let unexpectedCount = 0;
  if (prevFiles && !cancelled()) {
    progress({ phase: 'compare', current: '' });
    const currentKeys = new Set(Object.keys(manifest));
    const perDiscMissing = new Map();
    const perDiscUnexpected = new Map();
    for (const [rel, meta] of Object.entries(prevFiles)) {
      if (!currentKeys.has(rel)) {
        missingCount += 1;
        const disc = rel.split('/')[0];
        perDiscMissing.set(disc, (perDiscMissing.get(disc) || 0) + 1);
        addFinding('MISSING', disc, rel, 'Recorded archived file is missing.');
        continue;
      }
      const cur = manifest[rel];
      if (meta && typeof meta.size === 'number' && cur.size !== meta.size) {
        addFinding('SIZE_MISMATCH', rel.split('/')[0], rel, `Size changed: recorded ${meta.size} B, now ${cur.size} B.`);
      }
    }
    for (const rel of currentKeys) {
      if (!(rel in prevFiles)) {
        unexpectedCount += 1;
        const disc = rel.split('/')[0];
        perDiscUnexpected.set(disc, (perDiscUnexpected.get(disc) || 0) + 1);
        addFinding('UNEXPECTED', disc, rel, 'File not present in the previous verified state.');
      }
    }
    for (const d of discsOut) {
      d.missing = perDiscMissing.get(d.disc) || 0;
      d.unexpected = perDiscUnexpected.get(d.disc) || 0;
      d.expectedFiles = (d.actualFiles - d.unexpected + d.missing);
    }
  } else if (!prev && !cancelled()) {
    // No previous manifest: aggregate-level consistency against the build report
    if (parsed && typeof parsed.totalFiles === 'number') {
      if (actualDataTotal !== parsed.totalFiles) {
        addFinding(
          'COUNT_MISMATCH',
          '',
          '',
          `Archived file count (${actualDataTotal}) differs from build report totalFiles (${parsed.totalFiles}).`,
        );
      }
      for (const d of discsOut) d.expectedFiles = parsed.totalFiles;
    }
  }

  // attach sizes into manifest entries already stored; keep only relative keys
  // ── FULL integrity tier ──
  let hashChecked = 0;
  let hashMismatches = 0;
  let readErrors = 0;
  const hashes = {};
  const prevHashes = {};
  if (prev) {
    try {
      const pj = JSON.parse(await fsp.readFile(prev.full, 'utf8'));
      if (pj && pj.hashes && typeof pj.hashes === 'object') Object.assign(prevHashes, pj.hashes);
    } catch { /* ignore */ }
  }

  if (mode === 'full' && !cancelled()) {
    const allRels = Object.keys(manifest).sort();
    const CONCURRENCY = 4;
    let index = 0;
    let done = 0;
    progress({ phase: 'hash', checked: 0, total: allRels.length, percent: 0, current: '' });

    const worker = async () => {
      while (index < allRels.length) {
        if (cancelled()) return;
        const rel = allRels[index++];
        const slashIdx = rel.indexOf('/');
        const discLabel = rel.slice(0, slashIdx);
        const relInDisc = rel.slice(slashIdx + 1);
        const full = path.join(archiveRoot, `${canonicalBase} - ${discLabel}`, ...relInDisc.split('/'));
        try {
          const hex = await sha256File(full);
          hashes[rel] = hex;
          hashChecked += 1;
          if (prevHashes[rel] && prevHashes[rel] !== hex) {
            hashMismatches += 1;
            addFinding('HASH_MISMATCH', discLabel, rel, 'SHA-256 differs from the previously recorded hash.');
          }
        } catch {
          readErrors += 1;
          addFinding('READ_ERROR', discLabel, rel, 'File could not be read while hashing.');
        }
        done += 1;
        progress({
          phase: 'hash',
          checked: done,
          total: allRels.length,
          percent: Math.round((done / Math.max(1, allRels.length)) * 100),
          current: rel,
        });
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, allRels.length)) }, worker));
  }

  if (cancelled()) {
    return {
      cancelled: true,
      schemaVersion: 1,
      verificationVersion: VERIFICATION_VERSION,
      projectName,
      archiveRoot,
      timestamp: new Date().toISOString(),
      mode,
      status: 'CANCELLED',
      summary: { ...emptySummary(), hashChecked, hashMismatches, readErrors },
      findings,
      discs: discsOut,
      durationMs: Date.now() - started,
    };
  }

  const summary = {
    expectedFiles: prevFiles ? Object.keys(prevFiles).length : (parsed?.totalFiles ?? actualDataTotal),
    actualFiles: actualDataTotal,
    missingFiles: missingCount,
    unexpectedFiles: unexpectedCount,
    temporaryFiles: findings.filter((f) => f.type === 'TEMPORARY').length,
    hashChecked,
    hashMismatches,
    readErrors,
  };

  let status = 'HEALTHY';
  if (
    findings.length > 0
    || missingCount > 0
    || unexpectedCount > 0
    || summary.temporaryFiles > 0
    || hashMismatches > 0
    || readErrors > 0
  ) status = 'ISSUES';

  for (const d of discsOut) {
    d.status = (d.missing || d.unexpected || d.temporary) ? 'ISSUES' : 'HEALTHY';
  }

  return {
    cancelled: false,
    schemaVersion: 1,
    verificationVersion: VERIFICATION_VERSION,
    projectName,
    archiveRoot,
    timestamp: new Date().toISOString(),
    mode,
    status,
    summary,
    findings,
    discs: discsOut,
    files: manifest,
    hashes,
    durationMs: Date.now() - started,
  };
}

function emptySummary() {
  return {
    expectedFiles: 0,
    actualFiles: 0,
    missingFiles: 0,
    unexpectedFiles: 0,
    temporaryFiles: 0,
    hashChecked: 0,
    hashMismatches: 0,
    readErrors: 0,
  };
}

async function exists(p) {
  try { await fsp.access(p); return true; } catch { return false; }
}

module.exports = {
  VERIFICATION_VERSION,
  verificationReportName,
  isVerificationReportName,
  findBuildReport,
  findLatestVerificationReport,
  verifyArchive,
  sha256File,
};
