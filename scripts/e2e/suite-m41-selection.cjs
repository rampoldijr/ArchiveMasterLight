// MEGA 41 — Duplicate Analysis Results selection + primary actions (real Electron E2E).
// Verifies: toolbar order/state, Select all groups, Select possible duplicates
// (keeper-aware), Clear selection, selection count/size, Delete Marked Files as a
// thin integration over the existing cleanup pipeline (confirmation → Recycle Bin
// → Cleanup History → Recovery metadata), keeper + unrelated preserved, Geral 909.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm41-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `d1-${RUN}`);
const D2 = path.join(FX, `d2-${RUN}`);
const HISTORY_FILE = path.join(E2E_DIR, `m41-history-${RUN}.json`);

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function shaOf(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function filesIn(dir) { try { return fs.readdirSync(dir).sort(); } catch { return []; } }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

const recycleBinMod = require(path.join(path.resolve(__dirname, '..', '..'), 'electron', 'recycleBin.cjs'));
async function cleanOurFixtureBinEntries() {
  const prefix = path.normalize(FX).toLowerCase();
  const roots = await recycleBinMod.getCurrentUserRecycleBinRoots().catch(() => []);
  for (const root of roots) {
    for (const item of recycleBinMod.listRecycleBinItems(root)) {
      if (path.normalize(item.originalPath).toLowerCase().startsWith(prefix)) {
        fs.rmSync(item.rPath, { force: true });
        fs.rmSync(item.iPath, { force: true });
      }
    }
  }
}

async function main() {
  const R = { suite: 'm41-selection', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  let win;
  let ctx = null;
  const tracked = [];

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(HISTORY_FILE, { force: true });
  await cleanOurFixtureBinEntries();
  // d1: one exact group (a,b,c); d2: one exact group (x,y,z).
  write(path.join(D1, 'a.bin'), 'IMG'); write(path.join(D1, 'b.bin'), 'IMG'); write(path.join(D1, 'c.bin'), 'IMG');
  write(path.join(D1, 'unique.txt'), 'UNIQUE-DIFFERENT');
  write(path.join(D2, 'x.jpg'), 'JPG'); write(path.join(D2, 'y.jpg'), 'JPG'); write(path.join(D2, 'z.jpg'), 'JPG');

  const geralBefore = countFiles(SOURCE);
  process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH = HISTORY_FILE;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(700);

    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D1, D2] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(500);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(700);
    let txt = await body();
    result('results-appear', /Duplicate Analysis Results/.test(txt) && /Files analysed/i.test(txt), 'Duplicate Analysis Results appear');
    result('multiple-groups', (await win.getByText(/^Group 0?2\b/).count()) >= 1, 'multiple groups rendered');

    // Choose a keeper per group (first option of each keeper select).
    const k1 = await win.locator('select[aria-label="Keeper for group 1"] option').nth(1).getAttribute('value');
    const k2 = await win.locator('select[aria-label="Keeper for group 2"] option').nth(1).getAttribute('value');
    await win.locator('select[aria-label="Keeper for group 1"]').selectOption(k1);
    await win.locator('select[aria-label="Keeper for group 2"]').selectOption(k2);
    await H.sleep(400);

    // Delete Marked Files disabled with no selection.
    result('delete-disabled-empty', await win.getByRole('button', { name: 'Delete Marked Files' }).isDisabled(), 'Delete Marked Files disabled with no selection');

    // Select all groups → all 6 selected.
    await H.clickButton(win, 'Select all groups');
    await H.sleep(400);
    txt = await body();
    result('select-all-count', /6 files selected/.test(txt), 'Select all groups → 6 selected');

    // Clear selection → 0.
    await H.clickButton(win, 'Clear selection');
    await H.sleep(400);
    txt = await body();
    result('clear-selection', /0 files selected/.test(txt), 'Clear selection → 0 selected');

    // Select possible duplicates → candidates only (keepers excluded).
    await H.clickButton(win, 'Select possible duplicates');
    await H.sleep(400);
    txt = await body();
    result('possible-count', /4 files selected/.test(txt), `Select possible duplicates → 4 selected (${txt.match(/\d+ files selected/)?.[0]})`);
    result('keeper-not-selected-1', !(await win.getByRole('checkbox', { name: `Select ${path.basename(k1)}` }).isChecked()), 'keeper 1 not selected');
    result('keeper-not-selected-2', !(await win.getByRole('checkbox', { name: `Select ${path.basename(k2)}` }).isChecked()), 'keeper 2 not selected');
    result('delete-enabled-with-selection', !(await win.getByRole('button', { name: 'Delete Marked Files' }).isDisabled()), 'Delete Marked Files enabled with selection');

    // Confirmation → Cancel → no mutation.
    await H.clickButton(win, 'Delete Marked Files');
    await H.sleep(500);
    txt = await body();
    result('confirmation-appears', /Confirm Duplicate Cleanup/.test(txt) && /4 file\(s\) will be moved/.test(txt), 'cleanup confirmation appears with 4 files');
    await win.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await H.sleep(600);
    result('cancel-no-mutation', filesIn(D1).includes('b.bin') && filesIn(D1).includes('c.bin') && filesIn(D2).includes('y.jpg') && filesIn(D2).includes('z.jpg'), 'cancel leaves candidates in place');
    const histBefore = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    result('cancel-no-history', histBefore.ok && histBefore.entries.length === 0, 'cancel records no cleanup history');

    // Re-select possible duplicates → Delete Marked Files → Confirm.
    await H.clickButton(win, 'Select possible duplicates');
    await H.sleep(300);
    await H.clickButton(win, 'Delete Marked Files');
    await H.sleep(500);
    await win.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin' }).click();
    await H.sleep(2500);

    // Physical verification.
    result('candidates-in-recycle-bin', !filesIn(D1).includes('b.bin') && !filesIn(D1).includes('c.bin') && !filesIn(D2).includes('y.jpg') && !filesIn(D2).includes('z.jpg'), '4 candidates moved to Recycle Bin');
    result('keepers-intact', filesIn(D1).includes(path.basename(k1)) && filesIn(D2).includes(path.basename(k2)), 'keepers intact');
    result('unrelated-intact', filesIn(D1).includes('unique.txt'), 'unrelated file intact');

    // Cleanup History recorded + recovery metadata correct.
    const hist = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    result('history-recorded', hist.ok && hist.entries.length === 1, `cleanup history recorded (${hist.entries.length})`);
    const entry = hist.ok && hist.entries[0] ? await win.evaluate((id) => window.archiveMaster.getCleanupHistoryEntry(id), hist.entries[0].id).then((r) => r.entry).catch(() => null) : null;
    result('history-moved-4', !!entry && entry.movedCount === 4, `history moved=${entry && entry.movedCount}`);
    result('recovery-metadata', !!entry && entry.groups[0].candidates.every((c) => c.recycleBin && c.recycleBin.status), 'recovery metadata present for moved candidates');

    result('no-crash', (await body()).includes('Find Duplicates'), 'page responsive');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    for (const t of tracked) {
      try { if (t && t.recycleBin) { fs.rmSync(t.recycleBin.rPath, { force: true }); fs.rmSync(t.recycleBin.iPath, { force: true }); } } catch { /* ignore */ }
    }
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(HISTORY_FILE, { force: true });
  delete process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH;

  console.log('M41-SELECTION COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });