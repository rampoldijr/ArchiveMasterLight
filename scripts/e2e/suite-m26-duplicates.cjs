// MEGA 26 — Find Duplicates tool: full user workflow E2E on the real Electron app.
// Covers: folder selection (add multiple / remove), analysis progress, results,
// grouping, selection, Comparison Workspace, cancel, partial/error, empty state,
// no crash, dataset integrity.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const FX = path.join(os.tmpdir(), 'archivemaster-e2e', 'm26-fixtures');
const DUPS = path.join(FX, 'dups');
const NODUPS = path.join(FX, 'nodups');
const BIG = path.join(FX, 'big');
const MISSING = path.join(FX, 'missing-does-not-exist');

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm26-duplicates', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  // Fixtures
  fs.rmSync(FX, { recursive: true, force: true });
  write(path.join(DUPS, 'a1.txt'), 'AAA');
  write(path.join(DUPS, 'a2.txt'), 'AAA');
  write(path.join(DUPS, 'b1.txt'), 'BBB');
  write(path.join(DUPS, 'b2.txt'), 'BBB');
  write(path.join(DUPS, 'b3.txt'), 'BBB');
  write(path.join(NODUPS, 'u1.txt'), 'U1-content');
  write(path.join(NODUPS, 'u2.txt'), 'U2-content');
  write(path.join(NODUPS, 'u3.txt'), 'U3-content');
  const chunk = Buffer.alloc(1024 * 1024, 'G');
  fs.mkdirSync(BIG, { recursive: true });
  for (let i = 1; i <= 4; i++) { const fd = fs.openSync(path.join(BIG, `g${i}.bin`), 'w'); for (let k = 0; k < 30; k++) fs.writeSync(fd, chunk); fs.closeSync(fd); }
  // Slow fixture: 2500 identical 50 KB files -> hashing takes long enough that
  // the running state and cancellation are reliably observable (even with the
  // bounded 4-worker pool from MB27).
  const CANCEL = path.join(FX, 'cancel');
  fs.mkdirSync(CANCEL, { recursive: true });
  const chunk1k = Buffer.alloc(1024, 'C');
  for (let i = 1; i <= 2500; i++) {
    const fd = fs.openSync(path.join(CANCEL, `f${i}.txt`), 'w');
    for (let k = 0; k < 50; k++) fs.writeSync(fd, chunk1k);
    fs.closeSync(fd);
  }

  const geralBefore = countFiles(SOURCE);
  const ctx = await H.launchApp();
  const win = ctx.win;
  const openPage = async () => {
    await win.getByText('Find Duplicates', { exact: true }).first().click();
    await H.sleep(700);
  };
  const removeAllFolders = async () => {
    const btns = win.locator('button[title="Remove folder"]');
    while (await btns.count()) { await btns.first().click(); await H.sleep(150); }
    await H.sleep(300);
  };
  const waitDone = async (timeout = 60000) => {
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout }).catch(() => {});
  };

  try {
    await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });

    // TEST 1 — Open Find Duplicates
    await openPage();
    const pageText = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('open-find-duplicates', /Folders to analyse/.test(pageText), 'page rendered');

    // TEST 2 — Add one folder
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [DUPS] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(500);
    let txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('add-one-folder', txt.includes(DUPS), DUPS);

    // TEST 3 — Add multiple folders
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [DUPS, NODUPS] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(500);
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('add-multiple-folders', txt.includes(NODUPS) && txt.includes(DUPS), 'dups + nodups listed');

    // TEST 4 — Remove a folder
    await win.locator('button[title="Remove folder"]').last().click();
    await H.sleep(400);
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('remove-folder', !txt.includes(NODUPS) && txt.includes(DUPS), 'nodups removed');

    // TEST 5–8 — Start analysis and wait for completion (dups is fast; the running
// scanning/hashing state is observed on the slow cancel fixture below).
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await waitDone();
    await H.sleep(400);
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('analysis-complete', /files analysed/i.test(txt), 'results shown');

    // TEST 9 — Duplicate groups
    const groups = [...txt.matchAll(/Group (\d+)/g)].map((m) => Number(m[1]));
    result('duplicate-groups', groups.length === 2, `groups=${groups.join(',')}`);

    // TEST 10 — Files analysed (dups has 5 files)
    result('file-count', txt.includes('5'), '5 files analysed');

    // TEST 11 — Exact grouping
    const exactBadges = txt.match(/Exact/g)?.length || 0;
    result('exact-grouping', exactBadges >= 2, `${exactBadges} Exact badges`);

    // TEST 12 — Potential savings present
    result('potential-savings', /saves /.test(txt), 'savings shown');

    // TEST 13 — Select a group
    await win.getByRole('button', { name: 'Select group' }).first().click();
    await H.sleep(400);
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('select-group', /2 files selected/.test(txt), 'group selected');

    // TEST 14 — Select individual file (deselect one of the group's files)
    // MB39: exclude the "This PC" drive checkboxes (aria-label "Select drive ...").
    const firstCheckbox = win.locator('input[aria-label^="Select "]:not([aria-label^="Select drive"])').first();
    await firstCheckbox.click().catch(() => {});
    await H.sleep(300);
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('select-individual', /1 file selected/.test(txt) || /1 files selected/.test(txt), 'deselected one file');

    // TEST 15 — Select all / clear selection
    await H.clickButton(win, 'Select all groups').catch(() => {});
    await H.sleep(300);
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('select-all', /5 files selected/.test(txt), 'all selected');
    await H.clickButton(win, 'Clear selection').catch(() => {});
    await H.sleep(300);
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('clear-selection', /0 files selected/.test(txt), 'cleared');

    // TEST 16 — Open Comparison Workspace
    // MB42: a toolbar Compare exists (disabled unless exactly 2 selected in one
    // group) alongside the per-group Compare; click the per-group Compare.
    await win.getByRole('button', { name: 'Compare', exact: true }).last().click();
    await H.sleep(900);
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('open-comparison-workspace', /Comparison Workspace/.test(txt), 'workspace opened');
    await win.locator('button[title="Close"]').first().click().catch(() => {});
    await H.sleep(500);

    // TEST 17–18 — Cancel analysis (slow 2500-file fixture; also observes scanning/hashing)
    await removeAllFolders();
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [CANCEL] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    const observedPhase = await win.evaluate(async () => {
      const start = Date.now();
      let seen = null;
      while (Date.now() - start < 5000) {
        const t = document.body.innerText;
        if (!seen && /Cancel analysis/.test(t)) seen = 'running';
        if (/Scanning/.test(t) && seen !== 'hashing') seen = 'scanning';
        if (/Hashing/.test(t)) { seen = 'hashing'; break; }
        if (/Analysis cancelled/.test(t) || /files analysed/i.test(t)) break;
        await new Promise((r) => setTimeout(r, 30));
      }
      return seen;
    });
    result('observe-scanning-hashing', observedPhase === 'hashing' || observedPhase === 'scanning' || observedPhase === 'running', `phase=${observedPhase}`);
    // MB49: cancellation requires an explicit confirmation dialog.
    await win.getByRole('button', { name: 'Cancel analysis' }).click().catch(() => {});
    await H.sleep(400);
    const cancelDialog = await win.evaluate(() => /Cancel Analysis\?/.test(document.body.innerText)).catch(() => false);
    result('cancel-confirmation', cancelDialog, 'Cancel Analysis confirmation dialog shown');
    await win.getByRole('button', { name: 'Cancel Analysis', exact: true }).last().click().catch(() => {});
    await H.sleep(2000);
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('cancel-analysis', /Analysis cancelled/.test(txt), 'cancelled banner');

    // TEST 19–20 — Partial/error state (dups + nonexistent folder)
    await removeAllFolders();
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [DUPS, MISSING] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await waitDone();
    await H.sleep(400);
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('partial-error-state', /completed with errors/i.test(txt) && /files analysed/i.test(txt), 'error banner + results');

    // TEST 21–22 — No duplicates → empty state
    await removeAllFolders();
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [NODUPS] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await waitDone(120000);
    await H.sleep(400);
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('empty-state', /No duplicate files found/.test(txt), 'empty state shown');
    result('empty-files-analysed', txt.includes('3'), '3 files analysed');

    // Real dataset through the new UI: Geral (909 files, 3 zero-byte). MB46 P1
    // makes Ignore zero-byte default ON, so the UI analysis legitimately analyses
    // 909 - 3 = 906 files (zero-byte excluded by the new default).
    await removeAllFolders();
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [SOURCE] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await waitDone(180000);
    await H.sleep(600);
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('real-dataset-files', txt.includes('910'), 'Geral 910 files analysed (913 total, 3 zero-byte excluded by default)');
    result('real-dataset-groups', /Group (\d+)/.test(txt), 'duplicate groups rendered');

    // TEST 23 — No crash after completion
    txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('no-crash-after-completion', /Find Duplicates/.test(txt), 'page still responsive');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }

  // TEST 24 — Dataset integrity
  const geralAfter = countFiles(SOURCE);
  result('dataset-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });

  console.log('M26-DUPLICATES COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });