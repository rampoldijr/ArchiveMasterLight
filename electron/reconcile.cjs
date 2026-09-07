// Final BUILD reconciliation between the authoritative plan and the physical
// filesystem (IMPLEMENTATION 13.8.1). Closes the gap exposed by 13.6: a BUILD
// could report "completed successfully" based on copy counters while the
// physical archive silently diverged from the plan.
//
// Invariant: BUILD SUCCESS is valid only when the physical filesystem is
// reconciled against the authoritative plan. Missing, unexpected, collapsed, or
// incomplete (`.part`/`.tmp`) data output must make BUILD fail.
const fs = require('fs/promises');
const path = require('path');
const { archiveFileName } = require('./archiveIndex.cjs');

// Windows case-insensitive physical destination identity. Forward slashes only.
function normalizeKey(p) {
  return String(p).replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

// Classify a physical file (relative to a DISC folder) as:
//   'artifact' — thumbnail/catalog files produced by BUILD, not archive data.
//   'temp'     — incomplete `.part`/`.tmp` output (must cause failure).
//   'data'     — an archive data file.
function classifyArchiveFile(relPath, catalogBasename) {
  const p = String(relPath).replace(/\\/g, '/');
  const segments = p.split('/');
  const baseName = p.toLowerCase();
  if (/\.part$/i.test(p) || /\.tmp$/i.test(p)) return 'temp';
  if (segments.includes('thumbs')) return 'artifact';
  if (segments.length === 1 && p === catalogBasename) return 'artifact';
  if (segments.length === 1 && baseName.startsWith('catalog ') && baseName.endsWith('.html')) return 'artifact';
  if (segments.length === 1 && baseName.endsWith(' - catalog.html')) return 'artifact';
  // MB51 — canonical .archive index copy lives in Disc_1 and is an artifact.
  if (segments.length === 1 && baseName.endsWith('.archive')) return 'artifact';
  return 'data';
}

// Deterministic set reconciliation between expected and actual relative paths.
// Both inputs are arrays of relative forward-slash archive paths.
// Returns { ok, expectedCount, actualCount, missing, unexpected, collapsed,
//           missingCount, unexpectedCount, collapsedCount }.
function reconcilePaths(expected, actual, options = {}) {
  const { maxDiagnostics = 20 } = options;

  const expKeys = new Map();
  for (const p of expected) {
    const k = normalizeKey(p);
    expKeys.set(k, (expKeys.get(k) || 0) + 1);
  }
  const actKeys = new Set();
  for (const p of actual) actKeys.add(normalizeKey(p));

  // A duplicated expected key means two planned destinations collapse to the
  // same physical path (a conservation failure that 13.7 should have prevented).
  const collapsed = [];
  for (const [k, n] of expKeys) {
    if (n > 1) collapsed.push(k);
  }

  const missing = [];
  const missingSeen = new Set();
  for (const p of expected) {
    const k = normalizeKey(p);
    if (!actKeys.has(k) && !missingSeen.has(k)) {
      missing.push(p);
      missingSeen.add(k);
    }
  }

  const unexpected = [];
  for (const p of actual) {
    if (!expKeys.has(normalizeKey(p))) unexpected.push(p);
  }

  return {
    ok: collapsed.length === 0 && missing.length === 0 && unexpected.length === 0,
    expectedCount: expected.length,
    actualCount: actual.length,
    missing: missing.slice(0, maxDiagnostics),
    unexpected: unexpected.slice(0, maxDiagnostics),
    collapsed: collapsed.slice(0, maxDiagnostics),
    missingCount: missing.length,
    unexpectedCount: unexpected.length,
    collapsedCount: collapsed.length,
  };
}

// Enumerate a DISC folder, returning relative data paths and incomplete temp files.
async function enumerateArchiveFiles(discPath, catalogBasename) {
  const data = [];
  const temp = [];
  async function walk(dir, rel) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const relPath = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        await walk(full, relPath);
      } else if (e.isFile()) {
        const kind = classifyArchiveFile(relPath, catalogBasename);
        if (kind === 'data') data.push(relPath);
        else if (kind === 'temp') temp.push(relPath);
      }
    }
  }
  await walk(discPath, '');
  return { data, temp };
}

function expectedDiscFolderName(baseName, disc) {
  return disc.label ? `${baseName} - ${disc.label}` : disc.label;
}

function knownRootArtifacts(baseName, options) {
  const artifacts = new Set([
    '.archive-state.json',
    // MB51 — canonical project index copy in the project root.
    `${archiveFileName(baseName)}`,
  ]);
  // Dynamic build-report name: build-report - <Project>.json (any)
  if (options.generateLabels) artifacts.add('labels.pdf');
  if (options.generateCatalog) artifacts.add(`${baseName} - Catalog Master.html`);
  if (options.generateCatalog) artifacts.add(`Catalog ${baseName}.html`);
  return artifacts;
}

// Reconcile the archive ROOT against the plan. Discs archived by a PRIOR session
// (multi-media continuation / same-destination resume, i.e. < discStartIndex) are
// legitimate when present on this destination, are never required (they may live
// on another destination), and are never enumerated here — so a resumed build does
// not report its own earlier discs as "unexpected DISC folder present".
async function reconcileArchiveRoot(plan, outputPath, baseName, options, priorDiscLabels = new Set()) {
  const errors = [];
  const expectedDiscs = new Map(
    plan.discs.map((disc) => [normalizeKey(expectedDiscFolderName(baseName, disc)), disc]),
  );
  const allowedArtifacts = new Set(
    Array.from(knownRootArtifacts(baseName, options), (entry) => normalizeKey(entry)),
  );

  let entries;
  try {
    entries = await fs.readdir(outputPath, { withFileTypes: true });
  } catch (error) {
    return [{
      file: 'archive-root',
      error: `Reconciliation: cannot enumerate archive root (${error instanceof Error ? error.message : 'read failed'})`,
    }];
  }

  const actualDiscs = new Set();
  for (const entry of entries) {
    const key = normalizeKey(entry.name);
    if (entry.isDirectory()) {
      if (expectedDiscs.has(key) && !priorDiscLabels.has(key)) {
        actualDiscs.add(key);
      } else if (expectedDiscs.has(key) && priorDiscLabels.has(key)) {
        // Prior-session disc folder — legitimate, not re-validated.
      } else {
        errors.push({ file: entry.name, error: 'Reconciliation: unexpected DISC folder present' });
      }
      continue;
    }
    if (!allowedArtifacts.has(key)
      && !(key.startsWith('build-report') && key.endsWith('.json'))
      && !(key.startsWith('verification - ') && key.endsWith('.json'))) {
      errors.push({ file: entry.name, error: 'Reconciliation: unexpected root-level entry present' });
    }
  }

  for (const [key, disc] of expectedDiscs) {
    if (priorDiscLabels.has(key)) continue; // not required on this destination
    if (!actualDiscs.has(key)) {
      errors.push({ file: disc.label, error: 'Reconciliation: planned DISC folder is missing' });
    }
  }

  return errors;
}

// Reconcile the whole archive against the plan, returning an array of
// human-readable error objects (empty when the archive is fully conserved).
async function reconcileArchive(plan, outputPath, baseName, options = {}) {
  const errors = [];
  const discStartIndex = typeof options.discStartIndex === 'number' && options.discStartIndex >= 0
    ? options.discStartIndex
    : 0;
  const discs = Array.isArray(plan.discs) ? plan.discs : [];
  const localDiscs = discs.slice(discStartIndex);
  // Prior-session discs (< discStartIndex): legitimate on this destination when
  // present (same-destination resume), never required (multi-media continuation),
  // never enumerated here (they were validated when they were written).
  const priorDiscLabels = new Set(
    discs.slice(0, discStartIndex).map((disc) => normalizeKey(expectedDiscFolderName(baseName, disc))),
  );
  const rootErrors = await reconcileArchiveRoot(plan, outputPath, baseName, options, priorDiscLabels);
  for (const e of rootErrors) errors.push(e);
  for (const disc of localDiscs) {
    const discFolderName = expectedDiscFolderName(baseName, disc);
    const discPath = path.join(outputPath, discFolderName);
    const catalogBasename = `Catalog ${baseName} - ${disc.label}.html`;

    const { data, temp } = await enumerateArchiveFiles(discPath, catalogBasename);
    const expected = disc.files.map((f) => f.destPath || f.name);
    const result = reconcilePaths(expected, data);

    if (temp.length > 0) {
      errors.push({
        file: disc.label,
        error: `Reconciliation: ${temp.length} incomplete temporary file(s) remain (e.g. ${temp.slice(0, 3).join(', ')})`,
      });
    }
    if (result.collapsedCount > 0) {
      errors.push({
        file: disc.label,
        error: `Reconciliation: ${result.collapsedCount} planned path(s) collapse to the same physical destination`,
      });
    }
    if (result.missingCount > 0) {
      errors.push({
        file: disc.label,
        error: `Reconciliation: ${result.missingCount} planned file(s) missing (expected ${result.expectedCount}, found ${result.actualCount}; e.g. ${result.missing.slice(0, 3).join(', ')})`,
      });
    }
    if (result.unexpectedCount > 0) {
      errors.push({
        file: disc.label,
        error: `Reconciliation: ${result.unexpectedCount} unexpected file(s) present (expected ${result.expectedCount}, found ${result.actualCount}; e.g. ${result.unexpected.slice(0, 3).join(', ')})`,
      });
    }
    if (!result.ok && result.missingCount === 0 && result.unexpectedCount === 0 && result.collapsedCount === 0) {
      errors.push({
        file: disc.label,
        error: `Reconciliation: expected ${result.expectedCount} files but found ${result.actualCount}`,
      });
    }
  }
  return errors;
}

module.exports = {
  normalizeKey,
  classifyArchiveFile,
  reconcilePaths,
  enumerateArchiveFiles,
  reconcileArchiveRoot,
  reconcileArchive,
};
