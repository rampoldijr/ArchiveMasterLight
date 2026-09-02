// MEGA 35 — Recovery Service (restore engine) real Electron E2E.
// Uses the real Windows Recycle Bin + real MB34 identity metadata + MB32 history.
// Flow:
//   Session 1: real UI cleanup (analyze -> keeper -> execute) on a %TEMP% fixture;
//              verify MOVED + recycleBin resolved + history persisted; close app.
//   Session 2: reopen (restart persistence), then drive the Recovery Service in the
//              MAIN process (Playwright electronApp.evaluate) to exercise:
//              restore (RESTORED), already-restored, conflict, corrupted source,
//              keeper protection, missing bin item, aggregate; keepers + unrelated
//              files untouched; Geral unchanged.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const REPO = path.resolve(__dirname, '..', '..');
const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm35-fixtures');
const HISTORY_FILE = path.join(E2E_DIR, 'm35-history.json');
const RUN = Date.now().toString(36); // unique per run so the real Recycle Bin never sees the same path twice in a window
const DIR = (name) => path.join(FX, `${name}-${RUN}`);

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function shaOf(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function mkFileSpec(p, content) {
  const buf = Buffer.from(content, 'utf8');
  return { path: p, name: path.basename(p), size: buf.length, mtime: fs.statSync(p).mtime.getTime(), sha256: shaOf(p) };
}
function filesIn(dir) { try { return fs.readdirSync(dir).sort(); } catch { return []; } }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

// Remove ONLY ArchiveMaster's own E2E fixture entries from the real Recycle Bin
// (scoped to %TEMP%/archivemaster-e2e/m35-fixtures) so prior runs can never make
// the identity resolver ambiguous. Uses the validated pure-Node recycleBin module.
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
  const R = { suite: 'm35-recovery-service', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  let win;
  let ctx = null;
  const trackedBinEntries = [];

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(HISTORY_FILE, { force: true });
  await cleanOurFixtureBinEntries();
  // d1: keeper A + candidates B/C + unique (UI flow + happy-path restore + already-restored + aggregate)
  write(path.join(DIR('d1'), 'A.bin'), 'IMG'); write(path.join(DIR('d1'), 'B.bin'), 'IMG'); write(path.join(DIR('d1'), 'C.bin'), 'IMG'); write(path.join(DIR('d1'), 'unique.txt'), 'UNIQUE-DIFFERENT');
  // d2..d5: single keeper + candidate pairs for conflict / corrupt / keeper / missing scenarios
  for (const d of ['d2', 'd3', 'd4', 'd5']) { write(path.join(DIR(d), 'A.bin'), 'IMG'); write(path.join(DIR(d), 'B.bin'), 'IMG'); }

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

  // Drive the recovery service through the guarded E2E test bridge (main process).
  const invokeService = (action, payload) => win.evaluate((p) => window.archiveMaster.e2eRecovery(p), { action, ...payload });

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
    if (res && res.results && res.results[0]) trackedBinEntries.push(res.results[0]);
    return res;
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
    result('cleanup-unrelated-remains', d1.includes('unique.txt'), 'unique.txt remains');
    const entry1 = await latestEntry();
    result('history-entry', !!entry1 && Array.isArray(entry1.roots), 'history entry with roots persisted');
    const rb1 = entry1 && entry1.groups[0] ? entry1.groups[0].candidates.filter((c) => c.recycleBin && c.recycleBin.status === 'resolved').length : 0;
    result('recyclebin-resolved', rb1 === 2, `MB34 identity resolved for ${rb1}/2 candidates`);
    const candB1 = entry1 && entry1.groups[0] ? entry1.groups[0].candidates.find((c) => path.basename(c.path) === 'B.bin') : null;
    result('metadata-b', !!candB1 && !!candB1.sha256 && !!candB1.recycleBin, 'candidate B carries sha256 + recycleBin');
    await H.closeApp(ctx);
    ctx = null;

    // ─────────── Session 2: reopen (restart persistence) + restore ───────────
    ctx = await H.launchApp();
    win = ctx.win;
    await navigateFindDuplicates();
    const entryAfterRestart = await latestEntry();
    result('restart-persistence', !!entryAfterRestart && entryAfterRestart.id === (entry1 && entry1.id), 'history survives app restart');

    // H+I: restore candidate B
    const bRestore = await invokeService('restoreItem', { entry: entryAfterRestart, candidatePath: candB1.path });
    result('restore-status', bRestore.status === 'RESTORED', `status=${bRestore.status}`);
    result('restore-sha-verified', bRestore.sha256verified === true, 'post-restore SHA-256 verified');
    result('restore-file-exists', fs.existsSync(candB1.path) && shaOf(candB1.path) === candB1.sha256, 'restored B matches historical SHA-256');
    result('restore-keeper-remains', filesIn(DIR('d1')).includes('A.bin'), 'keeper A.bin remains after restore');
    result('restore-unrelated-remains', filesIn(DIR('d1')).includes('unique.txt'), 'unique.txt remains after restore');
    result('restore-bin-cleaned', bRestore.sourceCleaned === true && !fs.existsSync(candB1.recycleBin.rPath) && !fs.existsSync(candB1.recycleBin.iPath), 'source $R/$I removed after verified restore');

    // J: already-restored (no-op, keeps bin state)
    const already = await invokeService('restoreItem', { entry: entryAfterRestart, candidatePath: candB1.path });
    result('already-restored', already.status === 'ALREADY_RESTORED' && already.sha256verified === true, 'second restore -> ALREADY_RESTORED');

    // K: destination conflict (a different file occupies the target)
    await cleanupViaIpc(DIR('d2'));
    const e2 = await latestEntry();
    const c2 = e2 && e2.groups[0] ? e2.groups[0].candidates[0] : null;
    write(c2.path, 'UNRELATED-USER-FILE');
    const conflict = await invokeService('restoreItem', { entry: e2, candidatePath: c2.path });
    result('conflict-status', conflict.status === 'CONFLICT', `status=${conflict.status}`);
    result('conflict-no-overwrite', fs.readFileSync(c2.path, 'utf8') === 'UNRELATED-USER-FILE', 'conflicting file never overwritten');

    // L: corrupted Recycle Bin source
    await cleanupViaIpc(DIR('d3'));
    const e3 = await latestEntry();
    const c3 = e3 && e3.groups[0] ? e3.groups[0].candidates[0] : null;
    fs.writeFileSync(c3.recycleBin.rPath, 'TAMPERED-CONTENT');
    trackedBinEntries.push({ path: c3.path });
    const corrupt = await invokeService('restoreItem', { entry: e3, candidatePath: c3.path });
    result('corrupt-status', corrupt.status === 'VERIFY_FAILED', `status=${corrupt.status}`);
    result('corrupt-not-restored', !fs.existsSync(c3.path), 'corrupted source never restored');

    // M: keeper protection
    await cleanupViaIpc(DIR('d4'));
    const e4 = await latestEntry();
    const keeperPath = path.join(DIR('d4'), 'A.bin');
    const keeperBefore = fs.readFileSync(keeperPath, 'utf8');
    const keeper = await invokeService('restoreItem', { entry: e4, candidatePath: keeperPath });
    result('keeper-blocked', keeper.status === 'BLOCKED' && /keeper/i.test(keeper.reason), `status=${keeper.status}`);
    result('keeper-untouched', fs.readFileSync(keeperPath, 'utf8') === keeperBefore, 'keeper bytes never modified');

    // O: missing Recycle Bin item
    await cleanupViaIpc(DIR('d5'));
    const e5 = await latestEntry();
    const c5 = e5 && e5.groups[0] ? e5.groups[0].candidates[0] : null;
    fs.rmSync(c5.recycleBin.rPath, { force: true });
    fs.rmSync(c5.recycleBin.iPath, { force: true });
    const missing = await invokeService('restoreItem', { entry: e5, candidatePath: c5.path });
    result('missing-status', missing.status === 'NOT_AVAILABLE', `status=${missing.status}`);
    result('missing-not-restored', !fs.existsSync(c5.path), 'nothing restored when the bin item is missing');

    // Aggregate: restore d1 B (already) + C (fresh) together
    const entryAgain = await latestEntry(); // current latest is d5; reload d1 entry by id
    const e1again = await win.evaluate((id) => window.archiveMaster.getCleanupHistoryEntry(id), entry1.id).then((r) => r.entry);
    const candC1 = e1again.groups[0].candidates.find((c) => path.basename(c.path) === 'C.bin');
    const aggregate = await invokeService('restoreItems', { entry: e1again, candidatePaths: [candB1.path, candC1.path] });
    result('aggregate-completed', aggregate.status === 'completed' && aggregate.restoredCount === 2, `status=${aggregate.status} restored=${aggregate.restoredCount}`);

    result('no-crash', (await body()).includes('Find Duplicates'), 'page responsive');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    // Clean OUR fixture bin entries left behind by scenarios that did not restore.
    for (const t of trackedBinEntries) {
      try {
        const entry = t;
        if (entry && entry.recycleBin) {
          fs.rmSync(entry.recycleBin.rPath, { force: true });
          fs.rmSync(entry.recycleBin.iPath, { force: true });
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

  console.log('M35-RECOVERY-SERVICE COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });