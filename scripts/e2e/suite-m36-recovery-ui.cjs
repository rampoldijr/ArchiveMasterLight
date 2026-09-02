// MEGA 36 — Recovery IPC + Recovery History + Restore UI (real Electron E2E).
// Uses the real Windows Recycle Bin + MB32 history + production recovery IPC.
// Flow:
//   Session 1: real UI cleanup (analyze -> keeper -> execute) on a %TEMP% fixture.
//   Session 2: reopen; Cleanup/Recovery History shows the operation; candidate
//              details load live recovery status; Restore button appears for
//              eligible MOVED candidates only; confirmation dialog opens; Cancel
//              changes nothing; Confirm restores (SHA-256 verified) and the
//              recovery event appears.
//   Session 3: reopen; event persists; already-restored state correct; conflict,
//              blocked (parent missing) and missing-item states are correct; no
//              crash; Geral unchanged.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const REPO = path.resolve(__dirname, '..', '..');
const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm36-fixtures');
const HISTORY_FILE = path.join(E2E_DIR, 'm36-history.json');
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
  const R = { suite: 'm36-recovery-ui', items: {}, errors: [] };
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
  for (const d of ['d2', 'd4', 'd5']) { write(path.join(DIR(d), 'A.bin'), 'IMG'); write(path.join(DIR(d), 'B.bin'), 'IMG'); }

  const geralBefore = countFiles(SOURCE);
  process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH = HISTORY_FILE;

  const navigateFindDuplicates = async () => {
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(700);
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

  const cleanupViaIpc = async (dir) => {
    const keeper = mkFileSpec(path.join(dir, 'A.bin'), 'IMG');
    const cand = mkFileSpec(path.join(dir, 'B.bin'), 'IMG');
    const res = await win.evaluate((payload) => window.archiveMaster.executeCleanup(payload), {
      roots: [dir],
      groups: [{ groupId: 'g1', classification: 'exact', keeper, candidates: [cand] }],
    });
    if (res && res.results && res.results[0]) tracked.push(res.results[0]);
    return res;
  };

  const openNewestDetails = async () => {
    await win.getByRole('button', { name: 'View', exact: true }).first().click();
    await H.sleep(900);
  };

  // Remount Find Duplicates so the history list reflects entries created via IPC.
  const reenterFindDuplicates = async () => {
    await win.locator('nav[aria-label="Main"] button:has-text("Files")').first().click({ timeout: 10000 });
    await H.sleep(400);
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 10000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(700);
  };
  const backToHistory = async () => {
    await win.getByRole('button', { name: /Back to history/i }).first().click();
    await H.sleep(400);
  };

  try {
    // ─────────── Session 1: real UI cleanup ───────────
    ctx = await H.launchApp();
    win = ctx.win;
    await navigateFindDuplicates();
    await runUiCleanup(DIR('d1'));
    const d1 = filesIn(DIR('d1'));
    result('cleanup-moved', !d1.includes('B.bin') && !d1.includes('C.bin'), 'B/C moved to Recycle Bin');
    result('cleanup-keeper-remains', d1.includes('A.bin'), 'keeper A.bin remains');
    await H.closeApp(ctx); ctx = null;

    // ─────────── Session 2: recovery UI + restore ───────────
    ctx = await H.launchApp();
    win = ctx.win;
    await navigateFindDuplicates();
    const e1 = await latestEntry();
    result('history-operation-visible', !!e1 && e1.groups[0].candidates.length === 2, 'cleanup operation appears in history');
    const candB = e1.groups[0].candidates.find((c) => path.basename(c.path) === 'B.bin');
    const candC = e1.groups[0].candidates.find((c) => path.basename(c.path) === 'C.bin');
    await openNewestDetails(); // scenario 3: candidate details open
    let txt = await body();
    result('details-open', txt.includes('Recovery History'), 'candidate details open');
    result('status-loads', /Restorable/.test(txt), 'live recovery status loads (Restorable)');
    const restoreBtnCount = await win.getByRole('button', { name: 'Restore', exact: true }).count();
    result('restore-shown-for-moved', restoreBtnCount === 2, `Restore shown for 2 MOVED candidates (${restoreBtnCount})`);
    result('keeper-no-restore', /KEEP/.test(txt) && !txt.includes('Restore from Recycle Bin'), 'keeper row has no Restore action');

    // Cancel confirmation -> nothing changes (scenario 8)
    await win.getByRole('button', { name: 'Restore', exact: true }).first().click();
    await H.sleep(500);
    txt = await body();
    result('confirmation-dialog', /Restore from Recycle Bin/.test(txt) && txt.includes(candB.path), 'restore confirmation dialog opens');
    await win.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await H.sleep(600);
    result('cancel-changes-nothing', !fs.existsSync(candB.path), 'cancel does not restore');
    const afterCancel = await latestEntry();
    result('cancel-no-event', !(afterCancel.recoveryEvents || []).some((ev) => ev.candidatePath === candB.path), 'cancel records no recovery event');

    // Confirm Restore (scenario 9-12)
    await win.getByRole('button', { name: 'Restore', exact: true }).first().click();
    await H.sleep(500);
    await win.getByRole('dialog').getByRole('button', { name: 'Restore' }).click();
    await H.sleep(2500);
    result('restored-file', fs.existsSync(candB.path) && shaOf(candB.path) === candB.sha256, 'candidate restored; SHA-256 matches historical');
    result('restore-keeper-remains', filesIn(DIR('d1')).includes('A.bin'), 'keeper remains after restore');
    result('restore-unrelated-remains', filesIn(DIR('d1')).includes('unique.txt'), 'unique.txt remains after restore');
    const e1after = await latestEntry();
    const bEvents = (e1after.recoveryEvents || []).filter((ev) => ev.candidatePath === candB.path);
    result('recovery-event-appears', bEvents.length === 1 && bEvents[0].status === 'RESTORED' && bEvents[0].sha256verified === true, 'RESTORED event persisted with SHA-256 verified');
    await H.closeApp(ctx); ctx = null;

    // ─────────── Session 3: restart persistence + states ───────────
    ctx = await H.launchApp();
    win = ctx.win;
    await navigateFindDuplicates();
    await openNewestDetails();
    txt = await body();
    result('event-persists-after-restart', /Recovery History/.test(txt), 'recovery history visible after restart');
    const e1r = await latestEntry();
    result('event-record-after-restart', (e1r.recoveryEvents || []).some((ev) => ev.candidatePath === candB.path && ev.status === 'RESTORED'), 'RESTORED event survives restart');
    const bStatus = await win.evaluate(({ id, p }) => window.archiveMaster.getRecoveryStatus(id, p), { id: e1.id, p: candB.path });
    result('already-restored-state', bStatus.ok && bStatus.state === 'ALREADY_RESTORED', `state=${bStatus.state}`);
    result('already-restored-no-restore-btn', !txt.includes('Restore from Recycle Bin'), 'already-restored candidate is not offered a Restore action');
    await backToHistory();

    // Conflict (scenario 17): d2 — differing file occupies the target
    await cleanupViaIpc(DIR('d2'));
    const e2 = await latestEntry();
    const c2 = e2.groups[0].candidates[0];
    write(c2.path, 'UNRELATED-USER-FILE');
    await reenterFindDuplicates();
    await openNewestDetails();
    txt = await body();
    result('conflict-state', /CONFLICT|Conflict/i.test(txt) && !/Restore from Recycle Bin/.test(txt), 'conflict shown, no Restore action');
    const conflictRes = await win.evaluate(({ id, p }) => window.archiveMaster.restoreCleanupItem(id, p), { id: e2.id, p: c2.path });
    result('conflict-no-overwrite', conflictRes.ok && conflictRes.status === 'CONFLICT' && fs.readFileSync(c2.path, 'utf8') === 'UNRELATED-USER-FILE', `conflict status=${conflictRes.status}, file not overwritten`);
    await backToHistory();

    // Blocked (scenario 18): d4 — parent directory removed
    await cleanupViaIpc(DIR('d4'));
    const e4 = await latestEntry();
    const c4 = e4.groups[0].candidates[0];
    fs.rmSync(DIR('d4'), { recursive: true, force: true });
    await reenterFindDuplicates();
    await openNewestDetails();
    txt = await body();
    result('blocked-state', /BLOCKED|Blocked/i.test(txt), 'blocked state shown');
    const blockRes = await win.evaluate(({ id, p }) => window.archiveMaster.getRecoveryStatus(id, p), { id: e4.id, p: c4.path });
    result('blocked-reason', blockRes.ok && blockRes.state === 'BLOCKED' && /parent|roots/i.test(blockRes.reason || ''), `state=${blockRes.state} reason=${blockRes.reason}`);
    await backToHistory();

    // Missing/ambiguous (scenario 19): d5 — Recycle Bin item removed
    await cleanupViaIpc(DIR('d5'));
    const e5 = await latestEntry();
    const c5 = e5.groups[0].candidates[0];
    fs.rmSync(c5.recycleBin.rPath, { force: true });
    fs.rmSync(c5.recycleBin.iPath, { force: true });
    await reenterFindDuplicates();
    await openNewestDetails();
    txt = await body();
    result('missing-state', /NOT_AVAILABLE|Not available|unavailable|missing/i.test(txt), 'missing item represented');
    const missRes = await win.evaluate(({ id, p }) => window.archiveMaster.getRecoveryStatus(id, p), { id: e5.id, p: c5.path });
    result('missing-status', missRes.ok && missRes.state === 'NOT_AVAILABLE', `state=${missRes.state}`);
    await backToHistory();

    result('no-crash', (await body()).includes('Find Duplicates'), 'page responsive');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    for (const t of tracked) {
      try {
        if (t && t.recycleBin) {
          fs.rmSync(t.recycleBin.rPath, { force: true });
          fs.rmSync(t.recycleBin.iPath, { force: true });
        }
      } catch { /* ignore */ }
    }
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(HISTORY_FILE, { force: true });
  delete process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH;

  console.log('M36-RECOVERY-UI COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });