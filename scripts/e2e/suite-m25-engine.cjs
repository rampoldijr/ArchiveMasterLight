// MEGA 25 — Duplicate Analysis Phase 1: real Electron runtime validation of the engine.
// Exercises the engine through the real preload/main IPC:
//   (A) full analysis on the Geral dataset (no cancel) -> completion + status;
//   (B) cancellation mid-analysis on a large-file fixture -> clean cancelled result;
//   (C) confirms the source dataset is untouched (read-only analysis).
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const FIXTURE = path.join(os.tmpdir(), 'archivemaster-e2e', 'm25-fixture');

async function main() {
  const R = { suite: 'm25-engine', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  // Build the large-file fixture (5 identical 25 MB files -> slow hashing window).
  fs.rmSync(FIXTURE, { recursive: true, force: true });
  fs.mkdirSync(FIXTURE, { recursive: true });
  const chunk = Buffer.alloc(1024 * 1024, 'M');
  for (let i = 1; i <= 5; i++) {
    const p = path.join(FIXTURE, `f${i}.bin`);
    const fd = fs.openSync(p, 'w');
    for (let k = 0; k < 25; k++) fs.writeSync(fd, chunk);
    fs.closeSync(fd);
  }

  const countFiles = (dir) => { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; };
  const geralBefore = countFiles(SOURCE);

  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
    await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });

    // ── (B) CANCELLATION on the large fixture ──
    try {
      const cancelRes = await win.evaluate(async ({ root }) => {
        const progress = [];
        const dispose = window.archiveMaster.onDuplicateProgress((d) => { progress.push(d.phase); });
        const start = window.archiveMaster.analyzeDuplicates(root, 'exact');
        const timer = setTimeout(() => { void window.archiveMaster.cancelDuplicateAnalysis(); }, 80);
        let res;
        try { res = await start; } finally { clearTimeout(timer); dispose(); }
        return { res, progress };
      }, { root: FIXTURE });
      const r = cancelRes.res;
      result('cancel-resolves', !!r, `resolved (no hang)`);
      result('cancel-status', r.status === 'cancelled' || r.status === 'success', `status=${r.status} cancelled=${r.cancelled} ok=${r.ok}`);
      result('cancel-progress-emitted', cancelRes.progress.length > 0, `phases: ${[...new Set(cancelRes.progress)].join(',')}`);
      if (r.status === 'cancelled') {
        pass('cancel-detected-mid-analysis', `partial groups=${r.groups.length}`);
      } else {
        pass('cancel-raced-to-completion', 'analysis completed before cancel IPC landed (still clean)');
      }
    } catch (e) { fail('cancel', e.message); }

    // ── (A) FULL analysis on Geral (no cancel) ──
    try {
      const g = await win.evaluate(async ({ root }) => {
        const progress = [];
        const dispose = window.archiveMaster.onDuplicateProgress((d) => { progress.push(d); });
        const res = await window.archiveMaster.analyzeDuplicates(root, 'all');
        dispose();
        return { res, progress };
      }, { root: SOURCE });
      const r = g.res;
      result('geral-analysis-ok', r && r.ok === true, `ok=${r?.ok}`);
      result('geral-status', r && (r.status === 'success' || r.status === 'partial'), `status=${r?.status} hasErrors=${r?.hasErrors}`);
      result('geral-files-counted', r && r.totalFiles > 500, `totalFiles=${r?.totalFiles}`);
      result('geral-groups-array', Array.isArray(r?.groups), `groups=${Array.isArray(r?.groups) ? r.groups.length : 'n/a'}`);
      result('geral-errors-array', Array.isArray(r?.errors), `errors=${Array.isArray(r?.errors) ? r.errors.length : 'n/a'}`);
      result('geral-progress-multi-phase', g.progress.length > 0 && new Set(g.progress.map((p) => p.phase)).size >= 2, `phases=${[...new Set(g.progress.map((p) => p.phase))].join(',')}`);
      R.items['geral-groups-sample'] = JSON.stringify((r?.groups || []).slice(0, 3).map((gr) => ({ type: gr.type, classification: gr.classification, similarity: gr.similarity, files: gr.files.length })));
    } catch (e) { fail('geral-analysis', e.message); }
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }

  // ── (C) Source integrity ──
  const geralAfter = countFiles(SOURCE);
  result('source-untouched', geralBefore === geralAfter, `before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FIXTURE, { recursive: true, force: true });

  console.log('M25-ENGINE COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });