// 14.7 — Shared E2E configuration (single source of truth for paths/names).
const path = require('path');

const DEST_BASE = 'C:\\ronaldo-dev\\Arquivos para Teste\\Teste Realizado';
const SOURCE = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';
const PROJECT_NAME = 'E2E Validation A';
const PROJECT_A_PATH = path.join(DEST_BASE, `${PROJECT_NAME}.archive`);

// Natural output dir is <dest>\<project name>; collision suffix may apply (-01…).
function locateOutput() {
  const fs = require('fs');
  // If DEST_BASE itself contains the build report, DEST_BASE is the archive root
  try {
    if (fs.readdirSync(DEST_BASE).some((f) => /^build-report - .*\.json$/i.test(f))) {
      return DEST_BASE;
    }
  } catch {}

  const allDirs = fs.readdirSync(DEST_BASE, { withFileTypes: true })
    .filter((d) => d.isDirectory() && new RegExp(`^${PROJECT_NAME}`, 'i').test(d.name))
    .map((d) => d.name);

  // Check if any subfolder contains the build report
  const withReport = allDirs.filter((name) => {
    try {
      return fs.readdirSync(path.join(DEST_BASE, name)).some((f) => /^build-report - .*\.json$/i.test(f));
    } catch {
      return false;
    }
  }).sort((a, b) => {
    const sa = fs.statSync(path.join(DEST_BASE, a)).mtimeMs;
    const sb = fs.statSync(path.join(DEST_BASE, b)).mtimeMs;
    return sb - sa;
  });

  if (withReport.length > 0) return path.join(DEST_BASE, withReport[0]);

  // Fallback to non-disc folder matching PROJECT_NAME or newest directory
  const nonDiscDirs = allDirs.filter((name) => !/ - DISC_\d+$/i.test(name));
  const candidateList = nonDiscDirs.length > 0 ? nonDiscDirs : allDirs;
  const candidates = candidateList.sort((a, b) => {
    const pa = path.join(DEST_BASE, a);
    const pb = path.join(DEST_BASE, b);
    const sa = fs.statSync(pa).mtimeMs;
    const sb = fs.statSync(pb).mtimeMs;
    return sb - sa;
  });

  if (candidates.length === 0) return DEST_BASE;
  return path.join(DEST_BASE, candidates[0]);
}

module.exports = { DEST_BASE, SOURCE, PROJECT_NAME, PROJECT_A_PATH, locateOutput };
