// Windows file attributes — MEGA BATCH 40. MAIN-PROCESS ONLY.
// Pure Node/CommonJS, no electron import, no npm dependency.
//
// Reads the REAL Windows attributes (ReadOnly / Hidden / System) for files using
// the project's established PowerShell-subprocess pattern (see fileMetadata.cjs,
// nativeThumbnail.cjs). The renderer never calls this; the engine (main) uses it
// only when an attribute-based ignore filter is active.
//
// Efficiency: one PowerShell call per scanned directory returns attributes for ALL
// file children (`Get-ChildItem -Force -File`), so we never invoke PowerShell per
// file. Failures fail-open (return {}) so no legitimate file is ever hidden by an
// attribute read error.
//
// The `run` parameter is injectable so unit tests use synthetic output.
const { execFile } = require('child_process');
const path = require('path');

function normalizeKey(p) {
  try { return path.normalize(p).toLowerCase(); } catch { return String(p || '').toLowerCase(); }
}

function execFileAsync(file, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(file, args, opts, (err, stdout) => {
      if (err) return reject(err);
      resolve(String(stdout || ''));
    });
  });
}

// Directory variant: `FullName<TAB>Attributes` per line (one call per directory).
const DEFAULT_DIRECTORY_RUN = (dir) => execFileAsync('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-Command',
  '$dir = $env:ARCHIVEMASTER_ATTR_DIR; Get-ChildItem -LiteralPath $dir -Force -File | ForEach-Object { $_.FullName + "`t" + [string]$_.Attributes }',
], { windowsHide: true, timeout: 20000, env: { ...process.env, ARCHIVEMASTER_ATTR_DIR: dir } });

// Single-file variant (used for targeted checks / real-Windows validation).
const DEFAULT_FILE_RUN = (filePath) => execFileAsync('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-Command',
  '$f = $env:ARCHIVEMASTER_ATTR_FILE; $i = Get-Item -LiteralPath $f -Force; $i.FullName + "`t" + [string]$i.Attributes',
], { windowsHide: true, timeout: 20000, env: { ...process.env, ARCHIVEMASTER_ATTR_FILE: filePath } });

function parseAttributesLine(line) {
  const tab = String(line).indexOf('\t');
  if (tab <= 0) return null;
  const fullPath = String(line).slice(0, tab);
  const attrs = String(line).slice(tab + 1);
  if (!fullPath) return null;
  return {
    key: normalizeKey(fullPath),
    readOnly: attrs.includes('ReadOnly'),
    hidden: attrs.includes('Hidden'),
    system: attrs.includes('System'),
  };
}

// Attributes for every FILE child of `dir`, keyed by normalized-lowercase full path.
async function readDirectoryAttributes(dir, run) {
  const runner = typeof run === 'function' ? run : DEFAULT_DIRECTORY_RUN;
  const map = {};
  try {
    const stdout = await runner(dir);
    for (const line of stdout.split(/\r?\n/)) {
      const parsed = parseAttributesLine(line);
      if (parsed) map[parsed.key] = { readOnly: parsed.readOnly, hidden: parsed.hidden, system: parsed.system };
    }
  } catch { /* fail-open */ }
  return map;
}

// Single-file attributes. Failures return all-false (fail-open, never hides).
async function getAttributes(filePath, run) {
  const runner = typeof run === 'function' ? run : DEFAULT_FILE_RUN;
  const none = { readOnly: false, hidden: false, system: false };
  try {
    const stdout = await runner(filePath);
    const line = stdout.split(/\r?\n/).find((l) => String(l).trim().length > 0);
    const parsed = line ? parseAttributesLine(line) : null;
    return parsed ? { readOnly: parsed.readOnly, hidden: parsed.hidden, system: parsed.system } : none;
  } catch { return none; }
}

module.exports = { readDirectoryAttributes, getAttributes, parseAttributesLine, normalizeKey };