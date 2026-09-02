// Project Discovery Service
// Identifies ArchiveMaster projects by their structural markers.
// Independent of the renderer — reusable by other modules.

const path = require('path');
const fs = require('fs/promises');
const { existsSync, statSync } = require('fs');
const os = require('os');

// ArchiveMaster project markers (any one qualifies)
const PROJECT_MARKERS = [
  'build-report',          // Completed build (dynamic: build-report - <Project>.json)
  '.archive-state.json',   // Paused/in-progress build
  'labels.pdf',            // Partial output
  '.archive',              // Persistent project file extension marker
];

const CATALOG_MASTER_SUFFIX = ' - Catalog Master.html';

function isCatalogFileName(name) {
  const n = String(name || '').toLowerCase();
  return n === 'catalog.html'
    || (n.startsWith('catalog ') && n.endsWith('.html'))
    || n.endsWith(' - catalog.html');
}

function isProjectName(name) {
  // ArchiveMaster projects have a specific naming pattern from BUILD ARCHIVE
  // but we detect by content, not name
  return !!name;
}

async function scanDirectoryForProjects(dirPath) {
  const projects = [];
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const projectPath = path.join(dirPath, entry.name);
      try {
        const result = await identifyProject(projectPath);
        if (result) projects.push(result);
      } catch { /* skip unreadable entries */ }
    }
  } catch { /* directory not accessible */ }
  return projects;
}

async function identifyProject(projectPath) {
  const stats = await fs.stat(projectPath).catch(() => null);
  if (!stats || !stats.isDirectory()) return null;

  // Check for known project markers
  let isProject = false;
  let hasBuildReport = false;
  let hasState = false;
  let hasLabels = false;

  for (const marker of PROJECT_MARKERS) {
    const markerFound = marker === '.archive'
      ? (await fs.readdir(projectPath).catch(() => [])).some((f) => f.toLowerCase().endsWith('.archive'))
      : marker === 'build-report'
      ? (await fs.readdir(projectPath).catch(() => [])).some((f) => f.toLowerCase().startsWith('build-report') && f.toLowerCase().endsWith('.json'))
      : existsSync(path.join(projectPath, marker));
    if (markerFound) {
      isProject = true;
      if (marker === 'build-report') hasBuildReport = true;
      if (marker === '.archive-state.json') hasState = true;
      if (marker === 'labels.pdf') hasLabels = true;
    }
  }

  // Also check for Catalog Master HTML (another strong signal)
  const files = await fs.readdir(projectPath).catch(() => []);
  const masterHtml = files.find((f) => f.endsWith(CATALOG_MASTER_SUFFIX));
  if (masterHtml) isProject = true;

  if (!isProject) return null;

  // Collect disc information
  const discs = [];
  let totalFiles = 0;
  let totalSize = 0;

  for (const entry of await fs.readdir(projectPath).catch(() => [])) {
    const entryPath = path.join(projectPath, entry);
    try {
      const entryStats = await fs.stat(entryPath);
      if (!entryStats.isDirectory()) continue;
      // Check if this looks like a disc folder (contains catalog or organized files)
      const subFiles = await fs.readdir(entryPath).catch(() => []);
      const hasCatalog = subFiles.some((f) => isCatalogFileName(f));
      const hasContent = subFiles.length > 0 && subFiles.some((f) => !isCatalogFileName(f) && f !== 'thumbs');
      if (hasCatalog || hasContent) {
        let discFileCount = 0;
        let discSize = 0;
        // Count files recursively (shallow for performance)
        for (const sub of subFiles) {
          try {
            const subStats = await fs.stat(path.join(entryPath, sub));
            if (subStats.isFile()) { discFileCount += 1; discSize += subStats.size; }
            else if (subStats.isDirectory() && sub !== 'thumbs') {
              // Count one level deeper
              const nested = await fs.readdir(path.join(entryPath, sub)).catch(() => []);
              for (const n of nested) {
                try {
                  const ns = await fs.stat(path.join(entryPath, sub, n));
                  if (ns.isFile()) { discFileCount += 1; discSize += ns.size; }
                } catch {}
              }
            }
          } catch {}
        }
        discs.push({
          name: entry,
          fileCount: discFileCount,
          totalSize: discSize,
          sizeFormatted: formatSize(discSize),
        });
        totalFiles += discFileCount;
        totalSize += discSize;
      }
    } catch {}
  }

  // Try to read build report for metadata (dynamic name)
  let buildDate = null;
  if (hasBuildReport) {
    try {
      const files = await fs.readdir(projectPath).catch(() => []);
      const reportName = files.find((f) => f.toLowerCase().startsWith('build-report') && f.toLowerCase().endsWith('.json'));
      if (reportName) {
        const reportText = await fs.readFile(path.join(projectPath, reportName), 'utf8');
        const report = JSON.parse(reportText);
        buildDate = report.generatedAt || null;
        if (report.totalFiles) totalFiles = report.totalFiles;
      }
    } catch {}
  }

  const name = path.basename(projectPath);
  return {
    name,
    path: projectPath,
    buildDate: buildDate || stats.birthtime?.toISOString() || stats.mtime.toISOString(),
    discCount: discs.length,
    totalFiles,
    totalSize,
    sizeFormatted: formatSize(totalSize),
    hasBuildReport,
    hasState,
    hasLabels,
    discs,
  };
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

async function discoverProjects(searchPaths) {
  const allProjects = [];
  for (const dir of searchPaths) {
    const projects = await scanDirectoryForProjects(dir);
    allProjects.push(...projects);
  }
  // Deduplicate by path, sort by build date descending
  const seen = new Set();
  const unique = allProjects.filter((p) => {
    if (seen.has(p.path)) return false;
    seen.add(p.path);
    return true;
  });
  unique.sort((a, b) => (b.buildDate || '').localeCompare(a.buildDate || ''));
  return unique;
}

module.exports = { discoverProjects, identifyProject, scanDirectoryForProjects };
