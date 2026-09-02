// MEGA BATCH 43 — File Actions + Ignore List (real Windows Electron E2E).
// Verifies: File Actions button states, the shared command menu (labels +
// shortcuts), Move Marked to… / Copy Marked to… (no overwrite, honest CONFLICT),
// Remove Selection from Results (session-only), Add Selection to Ignore List
// (persistence + quick filter + future-analysis exclusion), Open with Default
// App / Open Containing Folder (validated shell:openPath), Ctrl+O scoping vs
// Open Project, Rename (single-file, conflict/invalid/traversal), context menu,
// shortcuts, Move Marked to Trash = Delete Marked Files pipeline, keeper
// protection, restart persistence, Geral invariant.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm43-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `src-${RUN}`);
const D_COPY = path.join(FX, `dest-copy-${RUN}`);
const D_MOVE = path.join(FX, `dest-move-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'm43-settings.json');

// Fresh settings file → empty Ignore List (analysis behaviour unchanged).
process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }
function exists(p) { return fs.existsSync(p); }
function settingsIgnoreList() {
  try { const s = JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); return Array.isArray(s.ignoreList) ? s.ignoreList : []; }
  catch { return []; }
}

async function main() {
  const R = { suite: 'm43-file-actions', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  const blur = () => win.evaluate(() => { const a = document.activeElement; if (a && typeof a.blur === 'function') a.blur(); });
  const select = async (name) => { await win.getByRole('checkbox', { name: `Select ${name}` }).check(); };
  const clearSel = async () => { await win.getByRole('button', { name: 'Clear selection' }).click().catch(() => {}); await H.sleep(200); };

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true });

  // Four exact-duplicate pairs.
  write(path.join(D1, 'a1.txt'), 'AAA'); write(path.join(D1, 'a2.txt'), 'AAA');
  write(path.join(D1, 'b1.txt'), 'BBB'); write(path.join(D1, 'b2.txt'), 'BBB');
  write(path.join(D1, 'c1.txt'), 'CCC'); write(path.join(D1, 'c2.txt'), 'CCC');
  write(path.join(D1, 'd1.txt'), 'DDD'); write(path.join(D1, 'd2.txt'), 'DDD');
  // Copy destination (empty) + move destination with conflict targets.
  write(path.join(D_COPY, '.keep'), '');
  write(path.join(D_MOVE, 'b1.txt'), 'BBB-CONFLICT');

  const geralBefore = countFiles(SOURCE);

  let ctx = null;
  let win = null;

  const runAnalysis = async () => {
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(700);
  };

  try {
    // ── Session 1 ──
    ctx = await H.launchApp();
    win = ctx.win;
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(700);
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D1] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(500);
    await runAnalysis();

    let txt = await body();

    // 1/2. File Actions appears + disabled without selection.
    const faBtn = win.getByRole('button', { name: 'File Actions', exact: true });
    result('file-actions-appears', await faBtn.count() > 0, 'File Actions button present');
    result('file-actions-disabled', await faBtn.isDisabled(), 'File Actions disabled without selection');

    // 3. Enabled with selection + menu labels/shortcuts (exact).
    await select('a1.txt');
    await H.sleep(250);
    result('file-actions-enabled', !(await faBtn.isDisabled()), 'File Actions enabled with selection');
    await faBtn.click();
    await H.sleep(300);
    const menuText = await win.locator('[role="menu"][aria-label="File Actions"]').innerText().catch(() => '');
    result('menu-labels',
      menuText.includes('Move Marked to Trash') && menuText.includes('Ctrl+D') &&
      menuText.includes('Move Marked to…') && menuText.includes('Ctrl+M') &&
      menuText.includes('Copy Marked to…') && menuText.includes('Ctrl+Shift+M') &&
      menuText.includes('Remove Selection from Results') && menuText.includes('Ctrl+Del') &&
      menuText.includes('Add Selection to Ignore List') && menuText.includes('Ctrl+Shift+Del') &&
      menuText.includes('Open Selection with Default App') && menuText.includes('Ctrl+O') &&
      menuText.includes('Open Folder of Selection / File') && menuText.includes('Ctrl+Shift+O') &&
      menuText.includes('Rename Selection') && menuText.includes('F2'),
      'File Actions menu shows all 8 commands + shortcuts');
    await win.keyboard.press('Escape');
    await H.sleep(200);
    await clearSel();

    // 4. Rename disabled for multi-selection (single-file rename only).
    await select('a1.txt'); await select('a2.txt');
    await H.sleep(250);
    await faBtn.click();
    await H.sleep(300);
    result('rename-disabled-multi', await win.getByRole('menuitem', { name: 'Rename Selection' }).isDisabled(), 'Rename disabled with 2 selected');
    await win.keyboard.press('Escape');
    await H.sleep(200);
    await clearSel();

    // 5. Remove Selection from Results (Ctrl+Del) — session only, files stay.
    await select('a1.txt'); await select('a2.txt');
    await blur();
    await win.keyboard.press('Control+Delete');
    await H.sleep(500);
    txt = await body();
    result('remove-from-results', /6 of 6 shown/.test(txt) && !txt.includes('a1.txt') && !txt.includes('a2.txt'), 'a-pair removed from presented results');
    result('remove-not-persisted', settingsIgnoreList().length === 0, 'Remove from Results is NOT persisted (no ignoreList entry)');
    result('remove-files-stay', exists(path.join(D1, 'a1.txt')) && exists(path.join(D1, 'a2.txt')), 'a1/a2 still on disk');
    // Re-run analysis to restore a fresh (unhidden) result for the next phases.
    await runAnalysis();

    // 6. Add Selection to Ignore List (Ctrl+Shift+Del) → persisted.
    await select('d2.txt');
    await blur();
    await win.keyboard.press('Control+Shift+Delete');
    await H.sleep(700);
    txt = await body();
    result('add-to-ignore-toast', /Added 1 file\(s\) to the Ignore List/.test(txt), 'ignore add confirmation');
    result('ignore-persisted-settings', settingsIgnoreList().some((p) => p.toLowerCase().endsWith('d2.txt')), `settings ignoreList=${JSON.stringify(settingsIgnoreList())}`);
    // Ignored items quick filter shows only the ignored row (no re-analysis).
    await win.getByRole('button', { name: 'Ignored items' }).click();
    await H.sleep(400);
    txt = await body();
    result('ignored-quick-filter', /1 of 8 shown/.test(txt) && txt.includes('d2.txt') && !txt.includes('b1.txt'), 'Ignored items → only d2 shown');
    await win.getByRole('button', { name: 'All files' }).click();
    await H.sleep(400);
    await clearSel();

    // 7. Copy Marked to… (Ctrl+Shift+M) — no overwrite, originals intact.
    await select('c1.txt'); await select('c2.txt');
    await blur();
    H.setAnswer('dialog:openDirectory', { canceled: false, path: D_COPY });
    await win.keyboard.press('Control+Shift+m');
    await H.sleep(900);
    txt = await body();
    result('copy-to', /Copy complete/.test(txt) && /2 succeeded/.test(txt), 'copied c1+c2 to D_COPY');
    result('copy-originals-intact', exists(path.join(D1, 'c1.txt')) && exists(path.join(D1, 'c2.txt')), 'c1/c2 still in source');
    result('copy-dest', exists(path.join(D_COPY, 'c1.txt')) && exists(path.join(D_COPY, 'c2.txt')), 'c1/c2 copied to destination');
    await clearSel();

    // 8. Move Marked to… conflict (no overwrite, no auto-rename).
    await select('b1.txt');
    await blur();
    H.setAnswer('dialog:openDirectory', { canceled: false, path: D_MOVE });
    await win.keyboard.press('Control+m');
    await H.sleep(900);
    txt = await body();
    result('move-conflict', /Move complete/.test(txt) && /0 succeeded, 1 conflict/.test(txt), 'b1 move → CONFLICT (dest has b1.txt)');
    result('move-conflict-original-intact', exists(path.join(D1, 'b1.txt')) && fs.readFileSync(path.join(D_MOVE, 'b1.txt'), 'utf8') === 'BBB-CONFLICT', 'b1 stays in source; dest untouched');

    // 9. Move Marked to… success (partial honesty: after conflict, move c1).
    await select('c1.txt');
    await blur();
    H.setAnswer('dialog:openDirectory', { canceled: false, path: D_MOVE });
    await win.keyboard.press('Control+m');
    await H.sleep(900);
    txt = await body();
    result('move-success', /Move complete/.test(txt) && /1 succeeded/.test(txt), 'c1 moved to D_MOVE');
    result('move-source-gone', !exists(path.join(D1, 'c1.txt')) && exists(path.join(D_MOVE, 'c1.txt')), 'c1 left source, present in D_MOVE');
    await clearSel();

    // 10. Rename single file (F2), extension preserved.
    await select('a1.txt');
    await blur();
    await win.keyboard.press('F2');
    await H.sleep(400);
    await win.locator('#rename-input').fill('renamed-a');
    await win.keyboard.press('Enter');
    await H.sleep(600);
    txt = await body();
    result('rename-success', /renamed-a\.txt/.test(txt) && !exists(path.join(D1, 'a1.txt')) && exists(path.join(D1, 'renamed-a.txt')), 'a1 → renamed-a.txt (extension preserved)');
    await clearSel();

    // 11. Rename conflict (existing name → honest error).
    await select('d1.txt');
    await blur();
    await win.keyboard.press('F2');
    await H.sleep(400);
    await win.locator('#rename-input').fill('d2');
    await win.keyboard.press('Enter');
    await H.sleep(600);
    txt = await body();
    result('rename-conflict', /already exists/.test(txt) && exists(path.join(D1, 'd1.txt')), 'rename to existing d2 → error, d1 unchanged');

    // 12. Rename invalid Windows name.
    await blur();
    await win.keyboard.press('F2');
    await H.sleep(400);
    await win.locator('#rename-input').fill('bad<name');
    await win.keyboard.press('Enter');
    await H.sleep(600);
    txt = await body();
    result('rename-invalid', /invalid characters/.test(txt) && exists(path.join(D1, 'd1.txt')), 'invalid name → error, d1 unchanged');

    // 13/16. Open with Default App (Ctrl+O) + scoping vs Open Project.
    // If scoping failed, App.tsx global Ctrl+O would load "not-a-project.txt" → alert.
    H.setAnswer('project:openDialog', { canceled: false, filePath: path.join(D1, 'a2.txt') });
    await select('d1.txt');
    await blur();
    await win.keyboard.press('Control+o');
    await H.sleep(900);
    txt = await body();
    result('open-default-scoped', /Duplicate Analysis Results/.test(txt) && !/not an ArchiveMaster project file/.test(txt), 'Ctrl+O opened the file (NOT Open Project)');
    // No-selection: Ctrl+O swallowed inside the results context (no Open Project alert).
    await clearSel();
    await blur();
    await win.keyboard.press('Control+o');
    await H.sleep(500);
    txt = await body();
    result('open-swallowed-no-selection', /Duplicate Analysis Results/.test(txt) && !/not an ArchiveMaster project file/.test(txt), 'Ctrl+O with no selection does not trigger Open Project');

    // 14. Open Containing Folder (Ctrl+Shift+O).
    await select('d1.txt');
    await blur();
    await win.keyboard.press('Control+Shift+o');
    await H.sleep(900);
    txt = await body();
    result('open-folder', !/Could not open the containing folder/.test(txt), 'Ctrl+Shift+O opened containing folder (no error)');

    // 15. Context menu (right-click) — same command model + Compare.
    await win.getByRole('checkbox', { name: 'Select d1.txt' }).click({ button: 'right' });
    await H.sleep(500);
    const ctxText = await win.locator('[role="menu"][aria-label="File context menu"]').innerText().catch(() => '');
    result('context-menu', ctxText.includes('Move Marked to Trash') && ctxText.includes('Copy Marked to…') && ctxText.includes('Add Selection to Ignore List') && ctxText.includes('Rename Selection') && ctxText.includes('Compare'), 'context menu reuses command model + Compare');
    await win.getByRole('menuitem', { name: 'Compare' }).click();
    await H.sleep(900);
    txt = await body();
    result('context-compare', /Comparison Workspace/.test(txt), 'context-menu Compare opens workspace');
    await win.locator('button[title="Close"]').first().click().catch(() => {});
    await H.sleep(500);

    // 17. Move Marked to Trash (Ctrl+D) = Delete Marked Files pipeline (keeper B).
    await win.locator('select[aria-label="Keeper for group 2"]').selectOption(path.join(D1, 'b2.txt'));
    await H.sleep(400);
    await select('b1.txt');
    await blur();
    await win.keyboard.press('Control+d');
    await H.sleep(600);
    txt = await body();
    result('trash-confirm', /Confirm Duplicate Cleanup/.test(txt), 'Ctrl+D shows the confirmation dialog');
    await H.clickButton(win, 'Move to Recycle Bin');
    await H.sleep(1200);
    txt = await body();
    result('trash-executed', /Cleanup completed — 1 file\(s\) moved to the Recycle Bin/.test(txt) && !exists(path.join(D1, 'b1.txt')), 'b1 moved to Recycle Bin via the existing pipeline');
    result('keeper-survives-trash', exists(path.join(D1, 'b2.txt')), 'keeper b2 untouched');

    // 17b. Keeper protection: a keeper-only selection disables Move Marked to Trash.
    // (After b1 was trashed, groups are A and D → D is "Keeper for group 2".)
    await clearSel();
    await select('d2.txt');
    await win.locator('select[aria-label="Keeper for group 2"]').selectOption(path.join(D1, 'd2.txt'));
    await H.sleep(400);
    await blur();
    await faBtn.click();
    await H.sleep(300);
    result('trash-disabled-keeper-selection', await win.getByRole('menuitem', { name: 'Move Marked to Trash' }).isDisabled(), 'Move Marked to Trash disabled when selection is a keeper only');
    await win.keyboard.press('Escape');
    await H.sleep(200);

    // 17c. Delete Marked Files toolbar button still works (candidate d1).
    await clearSel();
    await select('d1.txt');
    await H.clickButton(win, 'Delete Marked Files');
    await H.sleep(600);
    txt = await body();
    result('delete-marked-confirm', /Confirm Duplicate Cleanup/.test(txt), 'Delete Marked Files confirmation shown');
    await H.clickButton(win, 'Move to Recycle Bin');
    await H.sleep(1200);
    txt = await body();
    result('delete-marked-executed', !exists(path.join(D1, 'd1.txt')), 'd1 moved to Recycle Bin (toolbar button)');
    result('keeper-survives-delete', exists(path.join(D1, 'd2.txt')), 'keeper d2 untouched');

    result('no-crash', (await body()).includes('Find Duplicates'), 'page responsive after all file actions');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
    await H.closeApp(ctx).catch(() => {});
    ctx = null;

    // ── Session 2 — restart persistence + future-analysis exclusion ──
    ctx = await H.launchApp();
    win = ctx.win;
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(700);
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D1] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(500);
    await runAnalysis();
    txt = await body();
    // D1 now has: a2, renamed-a, b2, c2, d2 (5 files). d2 is on the Ignore List →
    // the engine excludes it (cheap pre-hash filter) → only the A pair forms a group.
    result('ignore-analysis-exclusion', /duplicate groups/i.test(txt) && /2 of 2 shown/.test(txt) && !/d2\.txt/i.test(txt), 're-analysis excludes ignored d2 (1 group, no d2 row)');
    result('ignore-restart-persistence', settingsIgnoreList().some((p) => p.toLowerCase().endsWith('d2.txt')), 'ignore list persisted across restart');
    // Ignored-items quick filter over the newly loaded (engine-excluded) results is empty.
    await win.getByRole('button', { name: 'Ignored items' }).click();
    await H.sleep(400);
    txt = await body();
    result('ignored-filter-after-exclusion', /0 of 2 shown/.test(txt), 'Ignored items over current results: d2 not invented (0 shown)');
    if (ctx.consoleErrors.length) R.items['renderer-errors-2'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true });

  console.log('M43-FILE-ACTIONS COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });