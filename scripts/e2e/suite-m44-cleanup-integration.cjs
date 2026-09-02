// MEGA BATCH 44 — Delete Marked Files / Cleanup Integration (real Windows Electron E2E).
// Verifies that every destructive duplicate-cleanup path converges on the ONE
// authoritative pipeline (duplicateCleanup → fileOperations.deleteItems →
// Windows Recycle Bin → Cleanup History → Recovery), with explicit confirmation,
// true-no-op Cancel, keeper protection, keeper-less handling, stale-selection
// revalidation, honest blocked/partial results, history fields, recovery, File
// Actions integration, and the Geral invariant. Fixtures live in %TEMP% only.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm44-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `src-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'm44-settings.json');
const HISTORY = path.join(E2E_DIR, 'm44-cleanup-history.json');

// Isolated settings + cleanup history (never touches the user's real stores).
process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH = HISTORY;

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }
function exists(p) { return fs.existsSync(p); }
function historyEntries() {
  try { const j = JSON.parse(fs.readFileSync(HISTORY, 'utf8')); return Array.isArray(j.entries) ? j.entries : []; }
  catch { return []; }
}

async function main() {
  const R = { suite: 'm44-cleanup-integration', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  const blur = () => win.evaluate(() => { const a = document.activeElement; if (a && typeof a.blur === 'function') a.blur(); });
  const select = async (name) => { await win.getByRole('checkbox', { name: `Select ${name}` }).check(); };
  const clearSel = async () => { await win.getByRole('button', { name: 'Clear selection' }).click().catch(() => {}); await H.sleep(250); };

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true });
  fs.rmSync(HISTORY, { force: true });

  write(path.join(D1, 'a1.txt'), 'AAA'); write(path.join(D1, 'a2.txt'), 'AAA');
  write(path.join(D1, 'b1.txt'), 'BBB'); write(path.join(D1, 'b2.txt'), 'BBB');
  write(path.join(D1, 'c1.txt'), 'CCC'); write(path.join(D1, 'c2.txt'), 'CCC');
  write(path.join(D1, 'd1.txt'), 'DDD'); write(path.join(D1, 'd2.txt'), 'DDD');

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  const keeperFor = async (name, groupIndex) => { await win.locator(`select[aria-label="Keeper for group ${groupIndex}"]`).selectOption(path.join(D1, name)); await H.sleep(350); };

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
    await H.sleep(800);

    let txt = await body();
    result('analysis-4-groups', /8 of 8 shown/.test(txt) && /duplicate groups/i.test(txt), '4 exact groups / 8 files analysed');

    // ── Keeper + eligibility gates (no mutation) ──
    await keeperFor('a1.txt', 1); await keeperFor('b1.txt', 2); await keeperFor('c1.txt', 3); await keeperFor('d1.txt', 4);

    // Keeper-only selection → Delete Marked Files + Move Marked to Trash disabled.
    await select('a1.txt');
    await H.sleep(300);
    result('keeper-only-delete-disabled', await win.getByRole('button', { name: 'Delete Marked Files' }).isDisabled(), 'keeper-only selection disables Delete Marked Files');
    await win.getByRole('button', { name: 'File Actions', exact: true }).click();
    await H.sleep(300);
    result('keeper-only-trash-disabled', await win.getByRole('menuitem', { name: 'Move Marked to Trash' }).isDisabled(), 'keeper-only selection disables Move Marked to Trash');
    await win.keyboard.press('Escape');
    await H.sleep(200);
    await clearSel();

    // Keeper-less group: a candidate from a keeper-less group is never cleanable.
    // (Clear D's keeper explicitly → D becomes keeper-less.)
    await win.locator('select[aria-label="Keeper for group 4"]').selectOption('');
    await H.sleep(400);
    await select('d2.txt');
    await H.sleep(300);
    result('keeperless-not-cleanable', await win.getByRole('button', { name: 'Delete Marked Files' }).isDisabled(), 'candidate from keeper-less group is not cleanable');
    await clearSel();
    await keeperFor('d1.txt', 4); // restore D keeper for the remaining phases

    // ── Confirmation content + Cancel true no-op ──
    await select('a2.txt');
    await blur();
    await win.getByRole('button', { name: 'Delete Marked Files' }).click();
    await H.sleep(500);
    txt = await body();
    result('confirm-dialog', /Confirm Duplicate Cleanup/.test(txt) && /1 file\(s\) will be moved to the Windows Recycle Bin/.test(txt), 'confirmation dialog appears with file count + Recycle Bin destination');
    result('confirm-permanent-delete-distinction', /will not permanently delete them/.test(txt), 'permanent-delete distinction present');
    result('confirm-keeper-warning', /Keeper files are never touched/.test(txt), 'keeper protection warning present');
    result('confirm-operation', /Operation: Move candidates to Recycle Bin/.test(txt), 'operation label present');
    result('confirm-size', /Space recoverable: 3 B/.test(txt), 'recoverable size accurate (3 B)');
    result('confirm-warning', /removed from their current locations/.test(txt), 'destructive warning present');
    result('cancel-button', await win.getByRole('dialog').getByRole('button', { name: 'Cancel' }).count() === 1, 'Cancel button present');
    result('confirm-button', await win.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin' }).count() === 1, 'Move to Recycle Bin button present');

    await win.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await H.sleep(700);
    result('cancel-zero-mutation', exists(path.join(D1, 'a2.txt')), 'Cancel → a2 still on disk');
    result('cancel-zero-history', historyEntries().length === 0, 'Cancel → zero history entries');
    txt = await body();
    result('cancel-no-dialog', !/Confirm Duplicate Cleanup/.test(txt), 'Cancel closes the dialog');
    result('cancel-no-crash', txt.includes('Find Duplicates'), 'page responsive after Cancel');
    await clearSel();

    // ── Stale selection → main revalidates → honest BLOCKED ──
    await select('b2.txt');
    fs.rmSync(path.join(D1, 'b2.txt'), { force: true }); // external change after selection
    await H.sleep(400);
    await win.getByRole('button', { name: 'Delete Marked Files' }).click();
    await H.sleep(500);
    await win.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin' }).click();
    await H.sleep(1500);
    txt = await body();
    result('stale-blocked-honest', /Cleanup blocked — 1 candidate\(s\) blocked; nothing was moved/.test(txt), 'stale candidate → honest BLOCKED (nothing moved)');
    result('stale-keeper-intact', exists(path.join(D1, 'b1.txt')), 'keeper b1 intact after stale attempt');
    const h1 = historyEntries();
    result('stale-history-blocked', h1.length === 1 && h1[0].status === 'blocked' && h1[0].blockedCount === 1, `stale attempt recorded as blocked (status=${h1[0] && h1[0].status})`);
    await clearSel();

    // ── Partial results: one stale-blocked + one moved ──
    await select('c2.txt'); await select('d2.txt');
    fs.rmSync(path.join(D1, 'c2.txt'), { force: true }); // c2 externally removed → BLOCKED; d2 moves
    await H.sleep(400);
    await win.getByRole('button', { name: 'Delete Marked Files' }).click();
    await H.sleep(500);
    await win.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin' }).click();
    await H.sleep(1500);
    txt = await body();
    result('partial-honest', /Cleanup partially completed — 1 moved, 1 blocked, 0 failed/.test(txt), 'partial result is honest (1 moved, 1 blocked)');
    result('partial-moved-file-gone', !exists(path.join(D1, 'd2.txt')), 'd2 moved to Recycle Bin');
    result('partial-keepers-intact', exists(path.join(D1, 'c1.txt')) && exists(path.join(D1, 'd1.txt')), 'keepers c1 + d1 intact');
    const h2 = historyEntries();
    result('partial-history', h2.length === 2 && h2[0].status === 'partial' && h2[0].movedCount === 1 && h2[0].blockedCount === 1, `partial recorded (moved=${h2[0] && h2[0].movedCount}, blocked=${h2[0] && h2[0].blockedCount})`);

    // ── Move Marked to Trash via Ctrl+D = same pipeline ──
    // Remaining exact group: A (a1 keeper, a2). B/C/D collapsed or stale.
    await keeperFor('a1.txt', 1);
    await select('a2.txt');
    await blur();
    await win.keyboard.press('Control+d');
    await H.sleep(600);
    txt = await body();
    result('trash-shortcut-confirm', /Confirm Duplicate Cleanup/.test(txt), 'Ctrl+D (Move Marked to Trash) shows the same confirmation');
    await win.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin' }).click();
    await H.sleep(1500);
    txt = await body();
    result('trash-shortcut-executed', /Cleanup completed — 1 file\(s\) moved to the Recycle Bin/.test(txt) && !exists(path.join(D1, 'a2.txt')), 'Ctrl+D moved a2 to Recycle Bin via the authoritative pipeline');
    result('trash-keeper-intact', exists(path.join(D1, 'a1.txt')), 'keeper a1 intact after Ctrl+D trash');
    const h3 = historyEntries();
    result('trash-history', h3.length === 3 && h3[0].status === 'completed' && h3[0].movedCount === 1, `trash recorded as completed (moved=${h3[0] && h3[0].movedCount})`);

    // ── History fields (authoritative) ──
    const h3e = h3[0];
    result('history-fields',
      !!h3e.id && !!h3e.timestamp && h3e.status === 'completed' &&
      Array.isArray(h3e.roots) && h3e.roots.some((r) => r.toLowerCase() === D1.toLowerCase()) &&
      Array.isArray(h3e.groups) && h3e.groups.length === 1 && h3e.groups[0].classification === 'exact' &&
      !!h3e.groups[0].keeper && h3e.groups[0].keeper.path === path.join(D1, 'a1.txt') &&
      Array.isArray(h3e.groups[0].candidates) && h3e.groups[0].candidates.length === 1 &&
      h3e.groups[0].candidates[0].path === path.join(D1, 'a2.txt') &&
      h3e.groups[0].candidates[0].result === 'MOVED' &&
      h3e.groups[0].candidates[0].size === 3 &&
      !!h3e.groups[0].candidates[0].sha256 &&
      !!h3e.groups[0].candidates[0].recycleBin && h3e.groups[0].candidates[0].recycleBin.iPath,
      'history entry: id/timestamp/roots/keeper/candidate/size/sha256/recycleBin identity',
    );

    // ── Recovery: restore the moved a2 through Recovery History ──
    await win.locator('nav[aria-label="Main"] button:has-text("Recovery History")').first().click({ timeout: 20000 });
    await win.getByText('Recovery History', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(800);
    await win.getByRole('button', { name: 'View', exact: true }).first().click();
    await H.sleep(1000);
    const a2Check = win.getByRole('checkbox', { name: 'Select a2.txt' });
    result('recovery-candidate-selectable', (await a2Check.count()) === 1, 'moved a2 is recoverable + selectable');
    await a2Check.check();
    await H.sleep(400);
    await win.getByRole('button', { name: 'Restore selected files' }).first().click();
    await H.sleep(500);
    await win.getByRole('dialog').getByRole('button', { name: 'Restore Selected Files' }).click();
    await H.sleep(3000);
    txt = await body();
    result('restore-executed', txt.includes('Restore finished'), 'restore finished banner');
    result('restore-verified', exists(path.join(D1, 'a2.txt')) && fs.readFileSync(path.join(D1, 'a2.txt'), 'utf8') === 'AAA', 'a2 restored to original location with correct content');

    result('no-crash', (await body()).includes('Recovery History'), 'page responsive after all destructive flows');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true });
  fs.rmSync(HISTORY, { force: true });

  console.log('M44-CLEANUP-INTEGRATION COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });