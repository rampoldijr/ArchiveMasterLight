// MEGA 39 — Find Duplicates "Folders to Analyse": This PC / Devices and drives + Add folders.
// Real Electron. Verifies: drive discovery renders, drive checkbox selection/deselection,
// drive + folder coexistence, folder removal, analysis still runs, no filesystem mutation
// from selection, Geral untouched. (Drive-root analysis of a real system drive is not run;
// nested-root pruning is unit+engine tested.)
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm39-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `d1-${RUN}`);

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm39-folders', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  let win;
  let ctx = null;

  fs.rmSync(FX, { recursive: true, force: true });
  write(path.join(D1, 'A.bin'), 'IMG'); write(path.join(D1, 'B.bin'), 'IMG'); write(path.join(D1, 'C.bin'), 'IMG'); write(path.join(D1, 'unique.txt'), 'UNIQUE-DIFFERENT');

  const geralBefore = countFiles(SOURCE);
  const fixtureBefore = countFiles(D1);

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(900);

    // 1. This PC / Devices and drives render (volumes via getLocations IPC).
    let txt = await body();
    result('devices-rendered', /This PC/i.test(txt) && /Devices and drives/i.test(txt), 'This PC / Devices and drives rendered');
    const driveChecks = win.locator('input[type="checkbox"][aria-label^="Select drive"]');
    result('drives-available', (await driveChecks.count()) >= 1, `drive checkboxes=${await driveChecks.count()}`);

    // 2. Drive checkbox selection → drive root appears in selected locations.
    const cDrive = win.getByRole('checkbox', { name: 'Select drive Local Disk (C:)' });
    result('c-drive-present', (await cDrive.count()) === 1, 'C: drive checkbox present');
    await cDrive.check();
    await H.sleep(400);
    result('drive-selected', (await win.getByRole('button', { name: 'Remove C:\\', exact: true }).count()) === 1, 'drive root added to selected locations');
    txt = await body();
    result('drive-root-shown', txt.includes('C:\\'), 'drive root visible');

    // 3. Drive deselection → only that root removed.
    await cDrive.uncheck();
    await H.sleep(400);
    result('drive-deselected', (await win.getByRole('button', { name: 'Remove C:\\', exact: true }).count()) === 0, 'drive root removed after uncheck');

    // 4. Add folder (existing picker) works and coexists with a drive.
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D1] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(500);
    result('folder-added', (await win.getByRole('button', { name: `Remove ${D1}` }).count()) === 1, 'folder added');
    await cDrive.check();
    await H.sleep(400);
    const mixed = (await win.getByRole('button', { name: 'Remove C:\\', exact: true }).count()) === 1
      && (await win.getByRole('button', { name: `Remove ${D1}`, exact: true }).count()) === 1;
    result('drive-folder-coexist', mixed, 'drive + folder coexist in selected locations');

    // 5. Unselect drive → folder remains.
    await cDrive.uncheck();
    await H.sleep(400);
    result('folder-remains-after-drive-off', (await win.getByRole('button', { name: `Remove ${D1}` }).count()) === 1, 'folder remains after drive deselection');

    // 6. Remove folder → empty state; re-add for analysis.
    await win.getByRole('button', { name: `Remove ${D1}` }).first().click();
    await H.sleep(400);
    txt = await body();
    result('folder-removed-empty', txt.includes('No locations selected'), 'empty state after removal');
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D1] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(500);

    // 7. Analysis still runs on the single fixture folder (regression gate).
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(700);
    txt = await body();
    result('analysis-runs', /Duplicate Analysis Results/.test(txt) && /Files analysed/i.test(txt), 'analysis completed on selected folder');
    result('grouping-unchanged', /Exact/.test(txt), 'exact grouping rendered');

    // 8. No filesystem mutation from selection/analysis of the fixture.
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

  console.log('M39-FOLDERS COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });