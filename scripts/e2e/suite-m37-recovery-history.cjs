// MEGA 37 — Recovery History page + multi-select Restore workflow (real Electron E2E).
// Real Windows Recycle Bin + MB32 history + production recovery IPC.
// Flow:
//   Session 1: real UI cleanup (keeper + B/C candidates).
//   Session 2: dedicated Recovery History page — summary, filters, operation
//              details, eligibility (keeper/restored excluded), multi-select,
//              confirmation, cancel no-op, multi-restore via production IPC,
//              honest partial restore, conflict never overwritten, no duplicate
//              restore, history refresh.
//   Session 3: restart persistence + Clear History (audit records only).
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const REPO = path.resolve(__dirname, '..', '..');
const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm37-fixtures');
const HISTORY_FILE = path.join(E2E_DIR, 'm37-history.json');
const RUN = Date.now().toString(36);
const DIR = (name) => path.join(FX, `${name}-${RUN}`);

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function shaOf(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function mkFileSpec(p, content) {
  const buf = Buffer.from(content, 'utf8');
  return { path: p, name: path.basename(p), size: buf.length, mtime: fs.statSync(p).mtime.getTime(), sha256: shaOf(p) };
}
function filesIn(dir) { try { return fs.readdirSync(dir).sort(); } catch { return []; } }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

const recycleBinMod = require(path.join(REPO, 'electron', 'recycleBin.cjs'));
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
  const R = { suite: 'm37-recovery-history', items: {}, errors: [] };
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
  write(path.join(DIR('d1'), 'A.bin'), 'IMG'); write(path.join(DIR('d1'), 'B.bin'), 'IMG'); write(path.join(DIR('d1'), 'C.bin'), 'IMG'); write(path.join(DIR('d1'), 'unique.txt'), 'UNIQUE-DIFFERENT');

  const geralBefore = countFiles(SOURCE);
  process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH = HISTORY_FILE;

  const navigateRecoveryHistory = async () => {
    await win.locator('nav[aria-label="Main"] button:has-text("Recovery History")').first().click({ timeout: 20000 });
    await win.getByText('Recovery History', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await win.getByText('Cleanup operations', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(800);
  };

  const runUiCleanup = async (dir) => {
    const remove = win.locator('button[title="Remove folder"]');
    while (await remove.count()) { await remove.first().click(); await H.sleep(120); }
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [dir] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(500);
    await win.locator('select[aria-label="Keeper for group 1"]').selectOption(path.join(dir, 'A.bin'));
    await H.sleep(400);
    await win.getByRole('button', { name: 'Move to Recycle Bin' }).first().click();
    await H.sleep(600);
    await win.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin' }).click();
    await H.sleep(2000);
  };

  const latestEntry = async () => {
    const h = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    const id = h.ok && h.entries[0] ? h.entries[0].id : null;
    if (!id) return null;
    const e = await win.evaluate((eid) => window.archiveMaster.getCleanupHistoryEntry(eid), id).catch(() => null);
    return e && e.entry ? e.entry : null;
  };

  const cleanupViaIpc = async (dir, names) => {
    const keeper = mkFileSpec(path.join(dir, 'A.bin'), 'IMG');
    const candidates = names.map((n) => mkFileSpec(path.join(dir, n), 'IMG'));
    const res = await win.evaluate((payload) => window.archiveMaster.executeCleanup(payload), {
      roots: [dir],
      groups: [{ groupId: 'g1', classification: 'exact', keeper, candidates }],
    });
    if (res && Array.isArray(res.results)) for (const r of res.results) tracked.push(r);
    return res;
  };

  try {
    // ─────────── Session 1: real UI cleanup ───────────
    ctx = await H.launchApp();
    win = ctx.win;
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(700);
    await runUiCleanup(DIR('d1'));
    const d1 = filesIn(DIR('d1'));
    result('cleanup-moved', !d1.includes('B.bin') && !d1.includes('C.bin'), 'B/C moved to Recycle Bin');
    result('cleanup-keeper-remains', d1.includes('A.bin'), 'keeper A.bin remains');
    await H.closeApp(ctx); ctx = null;

    // ─────────── Session 2: Recovery History page + multi-restore ───────────
    ctx = await H.launchApp();
    win = ctx.win;
    result('app-opens', (await body()).includes('ArchiveMaster'), 'app opens normally'); // scenario 1
    await navigateRecoveryHistory(); // scenario 2: navigation exists
    let txt = await body();
    result('history-visible', txt.includes('Recovery History'), 'Recovery History page visible'); // scenario 3
    result('summary-metrics', /cleanup operations/i.test(txt) && /moved files/i.test(txt) && /restored/i.test(txt) && /remaining/i.test(txt) && /blocked/i.test(txt), 'summary metrics rendered');
    const hist0 = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    const sum0 = hist0.ok && hist0.entries[0] && hist0.entries[0].recovery;
    result('summary-counts-initial', !!sum0 && sum0.movedCount === 2 && sum0.restoredCount === 0 && sum0.remainingCount === 2, `moved=${sum0 && sum0.movedCount} restored=${sum0 && sum0.restoredCount} remaining=${sum0 && sum0.remainingCount}`);

    await win.getByRole('button', { name: 'View', exact: true }).first().click();
    await H.sleep(1000);
    txt = await body();
    result('details-open', txt.includes('Operation Details'), 'operation details open'); // scenario 4
    const e1 = await latestEntry();
    const candB = e1.groups[0].candidates.find((c) => path.basename(c.path) === 'B.bin');
    const candC = e1.groups[0].candidates.find((c) => path.basename(c.path) === 'C.bin');
    result('candidate-details-correct', txt.includes(candB.path) && txt.includes(candC.path) && txt.includes(candB.sha256.slice(0, 10)), 'candidate paths + SHA-256 shown'); // scenario 5

    // Eligibility: B and C selectable; keeper not.
    const bCheck = win.getByRole('checkbox', { name: 'Select B.bin' });
    const cCheck = win.getByRole('checkbox', { name: 'Select C.bin' });
    result('eligible-selectable', (await bCheck.count()) === 1 && (await cCheck.count()) === 1, 'eligible candidates selectable'); // scenario 6
    const keeperCheckboxCount = await win.locator(`input[type="checkbox"][aria-label*="Select A.bin"]`).count();
    result('keeper-not-selectable', keeperCheckboxCount === 0, 'keeper cannot be selected'); // scenario 7

    // Multi-select + counts + size (scenarios 9-11)
    await bCheck.check();
    await cCheck.check();
    await H.sleep(400);
    txt = await body();
    result('multi-select-works', /2 selected/.test(txt), 'multi-select: 2 selected'); // scenario 9+10
    result('selected-size', /2 selected · 6 B|2 selected · 6B/.test(txt), 'selected size correct (6 B)'); // scenario 11

    // Confirmation + cancel no-op (scenarios 12-13)
    await win.getByRole('button', { name: 'Restore selected files' }).first().click();
    await H.sleep(500);
    txt = await body();
    result('confirmation-dialog', /Restore selected files\?/.test(txt) && /Windows Recycle Bin/.test(txt), 'multi-restore confirmation appears'); // scenario 12
    await win.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await H.sleep(600);
    result('cancel-no-mutation', !fs.existsSync(candB.path) && !fs.existsSync(candC.path), 'cancel causes zero filesystem mutation'); // scenario 13
    const afterCancel = await latestEntry();
    result('cancel-no-events', !(afterCancel.recoveryEvents || []).length, 'cancel records no recovery events');

    // Multi-restore executes through production IPC (scenarios 14-17)
    await win.getByRole('button', { name: 'Restore selected files' }).first().click();
    await H.sleep(500);
    await win.getByRole('dialog').getByRole('button', { name: 'Restore Selected Files' }).click();
    await H.sleep(3000);
    txt = await body();
    result('multi-restore-executed', txt.includes('Restore finished'), 'restore executed and result shown'); // scenario 14
    result('multiple-restored', fs.existsSync(candB.path) && fs.existsSync(candC.path) && shaOf(candB.path) === candB.sha256 && shaOf(candC.path) === candC.sha256, 'B and C restored; SHA-256 verified'); // scenario 15+16
    const e1after = await latestEntry();
    const eventsB = (e1after.recoveryEvents || []).filter((ev) => ev.candidatePath === candB.path && ev.status === 'RESTORED' && ev.sha256verified === true).length;
    const eventsC = (e1after.recoveryEvents || []).filter((ev) => ev.candidatePath === candC.path && ev.status === 'RESTORED' && ev.sha256verified === true).length;
    result('events-appended', eventsB === 1 && eventsC === 1, '2 independent RESTORED events appended'); // scenario 17

    // History refreshes (scenario 20)
    const hist1 = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    const sum1 = hist1.ok && hist1.entries[0] && hist1.entries[0].recovery;
    result('history-refreshes', !!sum1 && sum1.restoredCount === 2 && sum1.remainingCount === 0, `after restore: restored=${sum1 && sum1.restoredCount} remaining=${sum1 && sum1.remainingCount}`); // scenario 20

    // Already-restored: no duplicate restore (scenario 24)
    const singleAgain = await win.evaluate(({ id, p }) => window.archiveMaster.restoreCleanupItem(id, p), { id: e1.id, p: candB.path });
    result('no-duplicate-restore', singleAgain.ok && singleAgain.status === 'ALREADY_RESTORED' && fs.readFileSync(candB.path, 'utf8') === 'IMG', `status=${singleAgain.status}, file unchanged`); // scenario 24
    await win.getByRole('button', { name: /Back to history/i }).first().click();
    await H.sleep(400);

    // Partial restore (scenario 18): d2 with 2 candidates; one bin item removed after status load.
    write(path.join(DIR('d2'), 'A.bin'), 'IMG'); write(path.join(DIR('d2'), 'X.bin'), 'IMG'); write(path.join(DIR('d2'), 'Y.bin'), 'IMG');
    await cleanupViaIpc(DIR('d2'), ['X.bin', 'Y.bin']);
    const e2 = await latestEntry();
    const candX = e2.groups[0].candidates.find((c) => path.basename(c.path) === 'X.bin');
    const candY = e2.groups[0].candidates.find((c) => path.basename(c.path) === 'Y.bin');
    // re-enter page so the new operation is listed, then open it
    await win.locator('nav[aria-label="Main"] button:has-text("Files")').first().click({ timeout: 10000 });
    await H.sleep(400);
    await navigateRecoveryHistory();
    await win.getByRole('button', { name: 'View', exact: true }).first().click();
    await H.sleep(1000);
    await win.getByRole('checkbox', { name: 'Select X.bin' }).check();
    await win.getByRole('checkbox', { name: 'Select Y.bin' }).check();
    await H.sleep(300);
    // Invalidate Y's Recycle Bin item AFTER the UI loaded its status (main must revalidate).
    fs.rmSync(candY.recycleBin.rPath, { force: true });
    fs.rmSync(candY.recycleBin.iPath, { force: true });
    await win.getByRole('button', { name: 'Restore selected files' }).first().click();
    await H.sleep(500);
    await win.getByRole('dialog').getByRole('button', { name: 'Restore Selected Files' }).click();
    await H.sleep(3000);
    txt = await body();
    result('partial-honest', /partial results/i.test(txt), 'partial restore represented honestly'); // scenario 18
    result('partial-x-restored', fs.existsSync(candX.path) && shaOf(candX.path) === candX.sha256, 'X restored in partial run');
    result('partial-y-not-restored', !fs.existsSync(candY.path), 'Y (missing item) not restored');
    const e2after = await latestEntry();
    const evX = (e2after.recoveryEvents || []).some((ev) => ev.candidatePath === candX.path && ev.status === 'RESTORED');
    const evY = (e2after.recoveryEvents || []).some((ev) => ev.candidatePath === candY.path && ev.status === 'NOT_AVAILABLE');
    result('partial-events', evX && evY, 'partial run produced honest per-item events');
    await win.getByRole('button', { name: /Back to history/i }).first().click();
    await H.sleep(400);

    // Conflict never overwritten (scenario 19): d3 with a conflicting target.
    write(path.join(DIR('d3'), 'A.bin'), 'IMG'); write(path.join(DIR('d3'), 'Z.bin'), 'IMG');
    await cleanupViaIpc(DIR('d3'), ['Z.bin']);
    const e3 = await latestEntry();
    const candZ = e3.groups[0].candidates[0];
    write(candZ.path, 'DIFFERENT-USER-FILE');
    const conflictRes = await win.evaluate(({ id, p }) => window.archiveMaster.restoreCleanupItem(id, p), { id: e3.id, p: candZ.path });
    result('conflict-never-overwritten', conflictRes.ok && conflictRes.status === 'CONFLICT' && fs.readFileSync(candZ.path, 'utf8') === 'DIFFERENT-USER-FILE', `status=${conflictRes.status}, file untouched`); // scenario 19
    await H.closeApp(ctx); ctx = null;

    // ─────────── Session 3: restart persistence + Clear History ───────────
    ctx = await H.launchApp();
    win = ctx.win;
    await navigateRecoveryHistory();
    const hist2 = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    const d1sum = hist2.ok ? hist2.entries.find((en) => en.id === e1.id) : null;
    result('restart-persists', !!d1sum && d1sum.recovery && d1sum.recovery.restoredCount === 2 && (d1sum.recovery.eventsCount !== undefined || d1sum.recovery.attempts >= 2), `d1 restored=${d1sum && d1sum.recovery && d1sum.recovery.restoredCount} after restart`); // scenario 21

    // Clear History (scenario 22): audit records only; filesystem + Recycle Bin untouched.
    const keeperBefore = fs.readFileSync(path.join(DIR('d1'), 'A.bin'), 'utf8');
    const zBefore = fs.readFileSync(candZ.path, 'utf8');
    await win.getByRole('button', { name: 'Clear History' }).first().click();
    await H.sleep(500);
    txt = await body();
    result('clear-confirm', /Clear cleanup history\?/.test(txt), 'clear history confirmation appears');
    await win.getByRole('dialog').getByRole('button', { name: 'Clear History' }).click();
    await H.sleep(800);
    const histClear = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    result('clear-empties-history', histClear.ok && histClear.entries.length === 0, 'history cleared (records only)');
    result('clear-fs-untouched', fs.readFileSync(path.join(DIR('d1'), 'A.bin'), 'utf8') === keeperBefore && fs.readFileSync(candZ.path, 'utf8') === zBefore && fs.existsSync(candB.path), 'clear does not touch filesystem');
    result('clear-no-crash', (await body()).includes('Recovery History'), 'page responsive after clear'); // scenario 23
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

  console.log('M37-RECOVERY-HISTORY COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });