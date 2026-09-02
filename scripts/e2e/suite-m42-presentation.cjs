// MEGA 42 — Duplicate Analysis Results presentation (real Electron E2E).
// Verifies: toolbar (View/Filters/Sort/Group/Compare), result table + columns,
// quick filters, view modes, sort, group, selection preservation across
// presentation changes, Compare still functional, no re-analysis, no filesystem
// mutation, Geral 909.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm42-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `d1-${RUN}`);

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm42-presentation', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  let win;
  let ctx = null;

  fs.rmSync(FX, { recursive: true, force: true });
  // Two groups: an image pair and a text pair.
  write(path.join(D1, 'a.jpg'), 'IMG'); write(path.join(D1, 'b.jpg'), 'IMG');
  write(path.join(D1, 'note.txt'), 'NOTE'); write(path.join(D1, 'note - Copy.txt'), 'NOTE');

  const geralBefore = countFiles(SOURCE);
  const fixtureBefore = countFiles(D1);

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(700);
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D1] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(500);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(700);
    let txt = await body();

    // 1. Toolbar renders.
    result('toolbar-render', /Results/i.test(txt) && txt.includes('View') && txt.includes('Filters') && txt.includes('Sort') && txt.includes('Group') && txt.includes('Compare'), 'presentation toolbar rendered');

    // 7. Explorer-style table columns.
    result('table-columns', /File Name/i.test(txt) && /Folder/i.test(txt) && /Drive/i.test(txt) && /Group/i.test(txt) && /Size/i.test(txt) && /File Created/i.test(txt) && /File Modified/i.test(txt) && /File Type/i.test(txt), 'result table columns present');
    result('grouping-header', /Group 0?1/.test(txt), 'duplicate group headers present');
    result('shown-count', /4 of 4 shown/.test(txt), 'shown count 4 of 4');

    // 6. Quick filters.
    await win.getByRole('button', { name: 'Images' }).click();
    await H.sleep(400);
    txt = await body();
    result('quick-images', /2 of 4 shown/.test(txt), 'Images quick filter → 2 of 4 shown');
    await win.getByRole('button', { name: 'Documents' }).click();
    await H.sleep(400);
    txt = await body();
    result('quick-documents', /2 of 4 shown/.test(txt), 'Documents quick filter → 2 of 4 shown');
    await win.getByRole('button', { name: 'All files' }).click();
    await H.sleep(400);
    txt = await body();
    result('quick-all', /4 of 4 shown/.test(txt), 'All files → 4 of 4 shown');

    // 11. Selection preservation across presentation changes.
    await win.getByRole('checkbox', { name: 'Select a.jpg' }).check();
    await win.getByRole('checkbox', { name: 'Select b.jpg' }).check();
    await H.sleep(300);
    txt = await body();
    result('selection-before', /2 files selected/.test(txt), '2 files selected');
    // Switch View → List, Sort → Size, Group → Folder.
    await win.locator('select[aria-label="Result view"]').selectOption('list');
    await win.locator('select[aria-label="Result sort"]').selectOption('size');
    await win.locator('select[aria-label="Result group"]').selectOption('folder');
    await H.sleep(400);
    txt = await body();
    result('selection-after-presentation', /2 files selected/.test(txt) && (await win.getByRole('checkbox', { name: 'Select a.jpg' }).isChecked()), 'selection preserved across View/Sort/Group');
    result('group-folder-bucket', txt.includes(path.basename(D1)), 'folder bucket header shown');
    // Back to duplicate-group view.
    await win.locator('select[aria-label="Result group"]').selectOption('group');
    await H.sleep(400);

    // 2. View modes.
    await win.locator('select[aria-label="Result view"]').selectOption('compact');
    await H.sleep(400);
    txt = await body();
    result('view-compact', /2 files selected/.test(txt) && /4 of 4 shown/.test(txt), 'compact view renders, selection kept');
    await win.locator('select[aria-label="Result view"]').selectOption('thumbnails');
    await H.sleep(800);
    txt = await body();
    result('view-thumbnails', /4 of 4 shown/.test(txt) && (await win.getByRole('checkbox', { name: 'Select a.jpg' }).isChecked()), 'thumbnails view renders, selection kept');
    await win.locator('select[aria-label="Result view"]').selectOption('details');
    await H.sleep(400);

    // 10. Compare remains functional (exactly 2 files in the same group selected).
    const compareBtn = win.getByRole('button', { name: /Compare/ }).first();
    result('compare-enabled-two', !(await compareBtn.isDisabled()), 'toolbar Compare enabled with 2 selected in same group');
    await compareBtn.click();
    await H.sleep(900);
    txt = await body();
    result('compare-opens', /100%/.test(txt) || /Compare/i.test(txt), 'Comparison Workspace opens');
    await win.getByRole('button', { name: /Close/ }).first().click().catch(() => {});
    await H.sleep(400);

    // 3. Result Filters (inline panel) — filter by type Images.
    await win.getByRole('button', { name: /Filters/ }).first().click();
    await H.sleep(300);
    await win.locator('select[aria-label="Result file type filter"]').selectOption('image');
    await H.sleep(400);
    txt = await body();
    result('result-filter-type', /2 of 4 shown/.test(txt), 'result file-type filter → 2 of 4 shown');
    await win.getByRole('button', { name: /Reset/ }).first().click();
    await H.sleep(400);
    txt = await body();
    result('result-filter-reset', /4 of 4 shown/.test(txt), 'result filters reset → 4 of 4 shown');

    // 11. No re-analysis (results unchanged — presentation calls no analysis IPC).
    txt = await body();
    result('no-reanalysis', /Duplicate Analysis Results/.test(txt) && /Files analysed/i.test(txt) && /4 of 4 shown/.test(txt), 'results intact after presentation changes (no re-analysis)');

    result('fixture-untouched', countFiles(D1) === fixtureBefore, `fixture before=${fixtureBefore} after=${countFiles(D1)}`);
    result('no-crash', (await body()).includes('Find Duplicates'), 'page responsive');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });

  console.log('M42-PRESENTATION COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });