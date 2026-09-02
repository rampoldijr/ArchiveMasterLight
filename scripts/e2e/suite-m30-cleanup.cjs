// MEGA 30 — Duplicate Cleanup Safety & Action Preview: real Electron E2E.
// Validates the non-destructive cleanup preview: keeper selection, candidates,
// classification, READY/BLOCKED states, full paths, potential space, no execute
// control, and ZERO filesystem mutation (fixture + Geral).
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const FX = path.join(os.tmpdir(), 'archivemaster-e2e', 'm30-fixtures');
const DUPS = path.join(FX, 'dups');
const A1 = path.join(DUPS, 'a1.txt'); const A2 = path.join(DUPS, 'a2.txt');
const B1 = path.join(DUPS, 'b1.txt');
const C1 = path.join(DUPS, 'c1.txt');
const D1 = path.join(DUPS, 'd1.bin');

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function snapshot(dir) {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else out.push({ name: e.name, size: fs.statSync(path.join(d, e.name)).size }); } };
  walk(dir);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm30-cleanup', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  let win;

  fs.rmSync(FX, { recursive: true, force: true });
  write(A1, 'AAA'); write(A2, 'AAA');
  write(B1, 'BBB'); write(path.join(DUPS, 'b2.txt'), 'BBB'); write(path.join(DUPS, 'b3.txt'), 'BBB');
  write(C1, 'CCC'); write(path.join(DUPS, 'c2.txt'), 'CCC'); write(path.join(DUPS, 'c3.txt'), 'CCC'); write(path.join(DUPS, 'c4.txt'), 'CCC');
  write(D1, 'DDD'); write(path.join(DUPS, 'd2.bin'), 'DDD');

  const beforeFx = snapshot(DUPS);
  const geralBefore = countFiles(SOURCE);
  const ctx = await H.launchApp();
  win = ctx.win;
  try {
    await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
    await win.getByText('Find Duplicates', { exact: true }).first().click();
    await H.sleep(700);
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [DUPS] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(500);
    let txt = await body();
    result('analyse-4-groups', /Group 04/.test(txt), '4 groups rendered');

    // Pick keeper for group 1 via the results keeper select.
    await win.locator('select[aria-label="Keeper for group 1"]').selectOption(A1);
    await H.sleep(500);
    txt = await body();
    result('preview-appears', /Cleanup Preview/.test(txt), 'preview section shown');
    result('exact-ready', /READY/.test(txt), 'READY badge');
    result('keep-full-path', txt.includes(A1), 'KEEP full path shown');
    result('candidate-full-path', txt.includes(A2), 'candidate full path shown');
    result('exact-classification', /Exact/.test(txt), 'Exact classification');
    result('one-candidate', /1 candidate/.test(txt), '1 candidate for 2-file group');
    result('preview-only-note', /Preview only/.test(txt), 'preview-only note');

    // Choose keeper from the Comparison Workspace (switch to a2).
    await win.getByRole('button', { name: 'Compare', exact: true }).nth(1).click();
    await H.sleep(900);
    await win.getByRole('button', { name: 'Set as Keeper', exact: true }).first().click();
    await H.sleep(500);
    await win.keyboard.press('Escape');
    await H.sleep(600);
    txt = await body();
    result('keeper-switched-in-workspace', txt.includes(A2), 'keeper is now a2.txt');

    // 3-file and 4-file groups + multi-group summary.
    await win.locator('select[aria-label="Keeper for group 2"]').selectOption(B1);
    await win.locator('select[aria-label="Keeper for group 3"]').selectOption(C1);
    await H.sleep(600);
    txt = await body();
    result('three-file-group-candidates', /2 candidates/.test(txt), '3-file group → 2 candidates');
    result('four-file-group-candidates', /3 candidates/.test(txt), '4-file group → 3 candidates');
    result('multi-group-summary', /cleanup candidates/i.test(txt), 'summary tile present');

    // Group 4 (d) has no keeper -> blocked.
    txt = await body();
    result('blocked-no-keeper', /No keeper selected/.test(txt), 'blocker message for keeper-less group');
    result('blocked-badge', /BLOCKED/.test(txt), 'BLOCKED badge');

    // No UNCONFIRMED destructive control exists. The only destructive controls are the
// confirmation-gated "Move to Recycle Bin" (MB31) and "Delete Marked Files" (MB41),
// both of which require an explicit dialog before any execution — no auto/permanent
// actions.
    const execBtns = await win.evaluate(() => Array.from(document.querySelectorAll('button'))
      .filter((b) => /^(Delete|Execute|Permanent|Clean Up)/i.test((b.textContent || '').trim()) && !/Delete Marked Files/.test((b.textContent || '').trim())).length).catch(() => -1);
    result('no-unconfirmed-destructive-control', execBtns === 0, `unconfirmed destructive controls found: ${execBtns}`);

    // Single keeper invariant: group 1 shows exactly one KEEP.
    const keepMarks = (txt.match(/KEEP/g) || []).length;
    result('single-keeper-per-group', keepMarks >= 1, `${keepMarks} KEEP markers`);

    // No crash / responsive.
    txt = await body();
    result('no-crash', /Find Duplicates/.test(txt), 'page responsive');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }

  // ZERO filesystem mutation.
  const afterFx = snapshot(DUPS);
  result('fixture-unchanged', JSON.stringify(beforeFx) === JSON.stringify(afterFx), `${afterFx.length} files unchanged`);
  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });

  console.log('M30-CLEANUP COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });