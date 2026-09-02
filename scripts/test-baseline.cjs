#!/usr/bin/env node
// 14.7 — REGRESSION GATE (single repository-level validation command)
// Usage: npm run test:baseline
// Order: TypeScript → ESLint → Vitest → Vite build → check-build-ui →
//        documentation → node syntax (main+preload) → Electron E2E suites.
// Fails fast with the failing layer's exit code.
const { spawnSync } = require('child_process');
const path = require('path');

const repo = path.join(__dirname, '..');
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const steps = [
  ['TypeScript', [npx, ['tsc', '--noEmit']]],
  ['ESLint', [npx, ['eslint', '.']]],
  ['Vitest', [npx, ['vitest', 'run']]],
  ['Vite build', [npx, ['vite', 'build']]],
  ['check-build-ui', ['node', ['scripts/check-build-ui.cjs']]],
  ['check-documentation', ['node', ['scripts/check-documentation.cjs']]],
  ['node -c main.cjs', ['node', ['-c', 'electron/main.cjs']]],
  ['node -c preload.cjs', ['node', ['-c', 'electron/preload.cjs']]],
  ['Electron E2E', ['node', ['scripts/e2e/run-all.cjs']]],
];

let failed = null;
for (const [name, [cmd, args]] of steps) {
  console.log(`\n[GATE] ${name} ${'—'.repeat(Math.max(2, 60 - name.length))}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: repo, shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error(`\n[GATE] FAILED at: ${name} (exit ${r.status})`);
    failed = { name, code: r.status };
    break;
  }
}

if (failed) {
  console.error(`\n[test:baseline] RESULT: FAIL — layer "${failed.name}" exited ${failed.code}`);
  process.exit(failed.code || 1);
}
console.log('\n[test:baseline] RESULT: PASS — all layers green.');
process.exit(0);
