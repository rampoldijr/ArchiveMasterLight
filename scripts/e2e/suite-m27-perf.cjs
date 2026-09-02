// MEGA 27 — Duplicate Analysis performance hardening: real Electron cache + concurrency
// validation. Verifies SHA-256 cache hits/misses/invalidation, bounded concurrency
// determinism, progress, elapsed time, and dataset integrity.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const FX = path.join(os.tmpdir(), 'archivemaster-e2e', `m27-fixtures-${Date.now()}`);
const CACHE = path.join(FX, 'cache');
const MANY = path.join(FX, 'many');

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm27-perf', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  // Controlled fixtures
  fs.rmSync(FX, { recursive: true, force: true });
  write(path.join(CACHE, 'a.txt'), 'X');
  write(path.join(CACHE, 'b.txt'), 'X');
  write(path.join(CACHE, 'c.txt'), 'Y');
  for (let i = 1; i <= 400; i++) write(path.join(MANY, `f${i}.txt`), `content-${i % 5}`); // 400 files, 5 content variants

  const geralBefore = countFiles(SOURCE);
  const ctx = await H.launchApp();
  const win = ctx.win;
  const timed = async (paths) => {
    const t0 = Date.now();
    const res = await win.evaluate(async (root) => {
      const dispose = window.archiveMaster.onDuplicateProgress((d) => d);
      try { return await window.archiveMaster.analyzeDuplicates(root, 'all', {}); } finally { dispose(); }
    }, paths);
    return { res, ms: Date.now() - t0 };
  };

  try {
    await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });

    // ── Cache: first vs second analysis (fixture) — done first so the UI
    //    workflow below runs against already-cached data without skewing metrics.
    const run1 = await timed([CACHE]);
    result('first-run-misses', run1.res.cacheMisses === 3 && run1.res.cacheHits === 0, `misses=${run1.res.cacheMisses} hits=${run1.res.cacheHits}`);
    result('first-run-groups', run1.res.groups.length === 1, '1 exact group');
    const run2 = await timed([CACHE]);
    result('second-run-hits', run2.res.cacheHits === 3 && run2.res.cacheMisses === 0, `hits=${run2.res.cacheHits} misses=${run2.res.cacheMisses}`);
    result('second-run-same-groups', run2.res.groups.length === 1, 'same groups');
    R.items['elapsed'] = JSON.stringify({ firstMs: run1.ms, secondMs: run2.ms });

    // ── Invalidation: modify a.txt (same size) → miss + correct result ──
    await new Promise((r) => setTimeout(r, 20));
    write(path.join(CACHE, 'a.txt'), 'Z');
    const run3 = await timed([CACHE]);
    result('invalidate-miss', run3.res.cacheMisses >= 1, `misses=${run3.res.cacheMisses}`);
    result('invalidate-result', run3.res.groups.length === 0, 'a no longer grouped (content changed)');

    // ── Find Duplicates UI workflow (fixture) ──
    await win.getByText('Find Duplicates', { exact: true }).first().click();
    await H.sleep(700);
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [CACHE] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    await H.sleep(400);
    const uiTxt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('ui-workflow-results', /No duplicate files found|Group 01/.test(uiTxt), 'results rendered via UI');

    // ── Concurrency + determinism on 400 files ──
    const m1 = await timed([MANY]);
    const m2 = await timed([MANY]);
    const norm = (r) => JSON.stringify(r.groups.map((g) => g.files.map((f) => f.path).sort()).sort((x, y) => x[0].localeCompare(y[0])));
    result('many-files-concurrent', m1.res.totalFiles === 400, `files=${m1.res.totalFiles}`);
    result('many-cache-hit-second', m2.res.cacheHits > 0, `hits=${m2.res.cacheHits}`);
    result('deterministic-groups', norm(m1.res) === norm(m2.res), 'same groups/order across concurrent runs');

    // ── Real dataset: Geral ──
    const g1 = await timed([SOURCE]);
    const g2 = await timed([SOURCE]);
    result('geral-files', g1.res.totalFiles === 913, `files=${g1.res.totalFiles}`);
    result('geral-groups', g1.res.groups.length > 0, `groups=${g1.res.groups.length}`);
    result('geral-cache-second-run', g2.res.cacheHits > 0, `hits=${g2.res.cacheHits}`);
    R.items['geral-elapsed'] = JSON.stringify({ firstMs: g1.ms, secondMs: g2.ms, hits: g2.res.cacheHits });
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('dataset-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });

  console.log('M27-PERF COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });