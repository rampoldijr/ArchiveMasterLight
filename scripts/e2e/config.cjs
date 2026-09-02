// 14.7 — Shared E2E configuration (single source of truth for paths/names).
const path = require('path');

const DEST_BASE = 'C:\\ronaldo-dev\\Arquivos para Teste\\Teste Realizado';
const SOURCE = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';
const PROJECT_NAME = 'E2E Validation A';
const PROJECT_A_PATH = path.join(DEST_BASE, `${PROJECT_NAME}.archive`);

// Natural output dir is <dest>\<project name>; collision suffix may apply (-01…).
function locateOutput() {
  const fs = require('fs');
  const candidates = fs.readdirSync(DEST_BASE, { withFileTypes: true })
    .filter((d) => d.isDirectory() && new RegExp(`^${PROJECT_NAME}(-\\d+)?$`, 'i').test(d.name))
    .map((d) => d.name)
    .sort((a, b) => {
      const sa = fs.statSync(path.join(DEST_BASE, a)).mtimeMs;
      const sb = fs.statSync(path.join(DEST_BASE, b)).mtimeMs;
      return sb - sa; // newest first
    });
  if (candidates.length === 0) throw new Error(`no output dir for ${PROJECT_NAME}`);
  return path.join(DEST_BASE, candidates[0]);
}

module.exports = { DEST_BASE, SOURCE, PROJECT_NAME, PROJECT_A_PATH, locateOutput };
