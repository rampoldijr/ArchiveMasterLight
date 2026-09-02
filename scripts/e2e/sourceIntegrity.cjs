// 14.7 — SOURCE INTEGRITY HELPER
// Snapshot/verify the official read-only dataset. Used before/after E2E runs.
const fs = require('fs');
const path = require('path');

const GERAL = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';

function snapshot(root = GERAL) {
  let files = 0;
  let dirs = 0;
  let bytes = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { dirs += 1; walk(p); }
      else if (e.isFile()) { files += 1; bytes += fs.statSync(p).size; }
    }
  };
  walk(root);
  return { files, dirs, bytes };
}

function assertUnchanged(before, after, label = 'source integrity') {
  const problems = [];
  if (before.files !== after.files) problems.push(`files ${before.files} -> ${after.files}`);
  if (before.dirs !== after.dirs) problems.push(`dirs ${before.dirs} -> ${after.dirs}`);
  if (before.bytes !== after.bytes) problems.push(`bytes ${before.bytes} -> ${after.bytes}`);
  if (problems.length) {
    throw new Error(`${label} FAILED: ${problems.join('; ')}`);
  }
  return `${label} OK (${after.files} files / ${after.dirs} dirs / ${after.bytes} B)`;
}

module.exports = { GERAL, snapshot, assertUnchanged };
