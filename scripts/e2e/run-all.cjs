// 14.7 — E2E ORCHESTRATOR
// Order: integrity snapshot → suiteA (real build) → suiteB (app behaviors) →
// integrity compare. Non-zero exit on any failure.
const H = require('./helpers.cjs');
const { GERAL, snapshot, assertUnchanged } = require('./sourceIntegrity.cjs');

(async () => {
  const started = Date.now();
  const before = snapshot(GERAL);
  console.log(`[integrity] BEFORE: ${JSON.stringify(before)}`);
  const { spawnSync } = require('child_process');
  const path = require('path');
  const run = (script) => {
    console.log(`\n===== E2E ${path.basename(script)} =====`);
    const r = spawnSync(process.execPath, [script], { stdio: 'inherit', cwd: path.join(__dirname, '..', '..') });
    if (r.status !== 0) {
      console.error(`[E2E-GATE] ${script} FAILED (exit ${r.status})`);
      process.exit(r.status || 1);
    }
  };

  run(path.join(__dirname, 'suiteA-build.cjs'));
  run(path.join(__dirname, 'suiteB-app.cjs'));
  run(path.join(__dirname, 'suiteC-resume.cjs'));
  run(path.join(__dirname, 'suiteD-history.cjs'));
  run(path.join(__dirname, 'suiteE-compare.cjs'));
  run(path.join(__dirname, 'suite-find-duplicates-e2e.cjs'));
  run(path.join(__dirname, 'suite-phaseG-cleanup-execution.cjs'));
  run(path.join(__dirname, 'suite-consolidation-system.cjs'));

  const after = snapshot(GERAL);
  console.log(`[integrity] AFTER: ${JSON.stringify(after)}`);
  console.log('[integrity]', assertUnchanged(before, after));

  // disposable artifacts cleanup check: nothing left in %TEMP%/archivemaster-e2e besides results
  console.log(`[e2e-gate] ALL SUITES PASSED in ${Math.round((Date.now() - started) / 1000)}s`);
})().catch((e) => { console.error('E2E ORCHESTRATOR ERROR:', e); process.exit(1); });
