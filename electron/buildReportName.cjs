function sanitizeProjectNameForFilename(name) {
  const base = String(name || "project").trim().replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ");
  const normalized = base.length > 0 ? base : "project";
  return normalized;
}

function getBuildReportFilename(projectName) {
  const sanitized = sanitizeProjectNameForFilename(projectName);
  return `build-report - ${sanitized}.json`;
}

function isBuildReportFilename(name) {
  const n = String(name || "").toLowerCase();
  return n.startsWith("build-report") && n.endsWith(".json");
}

module.exports = { sanitizeProjectNameForFilename, getBuildReportFilename, isBuildReportFilename };
