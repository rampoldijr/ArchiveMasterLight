// MEGA 29 — Comparison Workspace hardening: real Electron E2E.
// Validates group position indicator, Previous/Next boundaries, keyboard nav
// (arrows + Escape), multi-file groups, SHA-256 identity display, match label,
// close/return behaviour (result preserved, no re-scan), and dataset integrity.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const FX = path.join(os.tmpdir(), 'archivemaster-e2e', 'm29-fixtures');
const DUPS = path.join(FX, 'dups');
const DDD_SHA = crypto.createHash('sha256').update('DDD').digest('hex');

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm29-workspace', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  let win;

  // Fixture: 4 groups (2 / 3 / 2 / 2 files); group 4 is binary so SHA-256 is shown.
  fs.rmSync(FX, { recursive: true, force: true });
  write(path.join(DUPS, 'a1.txt'), 'AAA'); write(path.join(DUPS, 'a2.txt'), 'AAA');
  write(path.join(DUPS, 'b1.txt'), 'BBB'); write(path.join(DUPS, 'b2.txt'), 'BBB'); write(path.join(DUPS, 'b3.txt'), 'BBB');
  write(path.join(DUPS, 'c1.txt'), 'CCC'); write(path.join(DUPS, 'c2.txt'), 'CCC');
  write(path.join(DUPS, 'd1.bin'), 'DDD'); write(path.join(DUPS, 'd2.bin'), 'DDD');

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

    const openCompare = async () => { await win.getByRole('button', { name: 'Compare', exact: true }).nth(1).click(); await H.sleep(900); };
    const headerHas = async (s) => (await body()).includes(s);

    // Open comparison on group 1
    await openCompare();
    result('workspace-opens', await headerHas('Comparison Workspace'), 'workspace shown');
    result('group-1-of-4', await headerHas('Group 1 / 4'), 'Group 1 / 4');
    result('match-label-exact', await headerHas('Exact · SHA-256 content match'), 'exact label');
    result('group1-two-files', await headerHas('2 files'), '2 files in group 1');

    // Next → group 2 (3 files)
    await H.clickButton(win, 'Next →');
    await H.sleep(400);
    result('group-2-of-4', await headerHas('Group 2 / 4'), 'Group 2 / 4');
    result('group2-three-files', await headerHas('3 files'), '3 files in group 2');
    result('files-changed-on-next', await headerHas('b1.txt') || await headerHas('b3.txt'), 'group 2 files shown');

    // Next → group 3, Next → group 4
    await H.clickButton(win, 'Next →'); await H.sleep(400);
    result('group-3-of-4', await headerHas('Group 3 / 4'), 'Group 3 / 4');
    await H.clickButton(win, 'Next →'); await H.sleep(600);
    result('group-4-of-4', await headerHas('Group 4 / 4'), 'Group 4 / 4');
    result('sha256-visible', await headerHas(DDD_SHA), 'SHA-256 value matches engine result');

    // Next disabled at final group
    const nextBtn = win.getByRole('button', { name: 'Next →' });
    result('next-disabled-at-final', await nextBtn.isDisabled().catch(() => false), 'Next disabled');

    // Previous works (back to group 3)
    await H.clickButton(win, '← Previous');
    await H.sleep(400);
    result('previous-back-to-3', await headerHas('Group 3 / 4'), 'Group 3 / 4 after Previous');

    // Keyboard: Right → group 4, Left → group 3
    await win.keyboard.press('ArrowRight'); await H.sleep(400);
    result('arrow-right-to-4', await headerHas('Group 4 / 4'), 'ArrowRight → Group 4');
    await win.keyboard.press('ArrowLeft'); await H.sleep(400);
    result('arrow-left-to-3', await headerHas('Group 3 / 4'), 'ArrowLeft → Group 3');

    // Keyboard: Escape closes and returns to Find Duplicates with results preserved
    await win.keyboard.press('Escape'); await H.sleep(700);
    txt = await body();
    result('escape-closes', !txt.includes('Comparison Workspace'), 'workspace closed');
    result('results-preserved', /Duplicate Analysis Results/.test(txt), 'Find Duplicates result kept');
    result('no-new-scan', /Start analysis/.test(txt), 'no scan auto-restarted (not running)');

    // Reopen, navigate, close
    await openCompare();
    result('reopen-group-1', await headerHas('Group 1 / 4'), 'reopened at Group 1');
    await win.keyboard.press('ArrowRight'); await H.sleep(400);
    await win.keyboard.press('ArrowRight'); await H.sleep(400);
    result('reopen-navigate-3', await headerHas('Group 3 / 4'), 'navigated to Group 3 after reopen');
    await win.getByRole('button', { name: 'Close' }).first().click().catch(() => {});
    await H.sleep(700);
    txt = await body();
    result('close-returns', /Duplicate Analysis Results/.test(txt), 'back to results after Close');

    // Multi-file: verify 3-file group fully represented (all b1/b2/b3)
    await openCompare();
    await H.clickButton(win, 'Next →'); await H.sleep(400);
    txt = await body();
    result('three-file-group-represented', txt.includes('b1.txt') && txt.includes('b2.txt') && txt.includes('b3.txt'), 'all 3 group files present');
    await win.keyboard.press('Escape'); await H.sleep(500);

    // No crash / UI responsive
    txt = await body();
    result('no-crash', /Find Duplicates/.test(txt), 'page responsive after comparison flow');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('dataset-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });

  console.log('M29-WORKSPACE COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });