// MEGA 32 — Duplicate Cleanup HISTORY, PERSISTENT AUDIT & RECOVERY: real Electron E2E.
// Runs a real cleanup (Recycle Bin), verifies a persistent history entry is
// created, CLOSES the app, REOPENS it, finds the previous operation, opens its
// details (paths/keeper/candidates/SHA-256/status/counts), records partial and
// blocked operations, clears history (audit records only — filesystem untouched),
// and confirms no crash + source integrity.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm32-fixtures');
const D1 = path.join(FX, 'd1');  // clean: A keeper, B/C candidates
const D2 = path.join(FX, 'd2');  // partial (modified candidate)
const D4 = path.join(FX, 'd4');  // blocked (deleted candidate)
const HISTORY_FILE = path.join(E2E_DIR, 'm32-history.json');

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function shaOf(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function filesIn(dir) { try { return fs.readdirSync(dir).sort(); } catch { return []; } }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm32-history', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  let win;
  let ctx = null;

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(HISTORY_FILE, { force: true });
  write(path.join(D1, 'A.bin'), 'IMG'); write(path.join(D1, 'B.bin'), 'IMG'); write(path.join(D1, 'C.bin'), 'IMG');
  write(path.join(D2, 'A.bin'), 'IMG'); write(path.join(D2, 'B.bin'), 'IMG'); write(path.join(D2, 'C.bin'), 'IMG');
  write(path.join(D4, 'A.bin'), 'IMG'); write(path.join(D4, 'B.bin'), 'IMG');
  const shaA1 = shaOf(path.join(D1, 'A.bin'));
  const shaB1 = shaOf(path.join(D1, 'B.bin'));
  const shaC1 = shaOf(path.join(D1, 'C.bin'));

  const geralBefore = countFiles(SOURCE);
  process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH = HISTORY_FILE;

  const navigateToFindDuplicates = async () => {
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(700);
  };

  const analyze = async (dir) => {
    const remove = win.locator('button[title="Remove folder"]');
    while (await remove.count()) { await remove.first().click(); await H.sleep(120); }
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [dir] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(500);
  };

  const runUiCleanup = async (keeperPath) => {
    await win.locator(`select[aria-label="Keeper for group 1"]`).selectOption(keeperPath);
    await H.sleep(400);
    await win.getByRole('button', { name: 'Move to Recycle Bin' }).first().click();
    await H.sleep(600);
    await win.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin' }).click();
    await H.sleep(1800);
  };

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await navigateToFindDuplicates();

    // History is empty on a fresh store.
    let hist = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    result('history-empty-first', hist.ok && hist.entries.length === 0, `entries=${hist.entries.length}`);

    // ── 1. Run a real cleanup via the UI (Recycle Bin) ──
    await analyze(D1);
    await runUiCleanup(path.join(D1, 'A.bin'));
    let txt = await body();
    result('ui-result', /Cleanup completed/.test(txt), 'cleanup completed shown');
    const d1 = filesIn(D1);
    result('keeper-intact', d1.includes('A.bin'), 'keeper A.bin intact');
    result('candidates-in-recycle-bin', !d1.includes('B.bin') && !d1.includes('C.bin'), 'B/C gone (Recycle Bin)');

    // ── 2. History entry created ──
    hist = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    result('history-created', hist.ok && hist.entries.length === 1, `entries=${hist.entries.length}`);
    result('history-status', hist.ok && hist.entries[0] && hist.entries[0].status === 'completed', `status=${hist.entries[0] && hist.entries[0].status}`);
    result('history-counts', hist.ok && hist.entries[0] && hist.entries[0].movedCount === 2 && hist.entries[0].totalCandidates === 2, `moved=${hist.entries[0] && hist.entries[0].movedCount} candidates=${hist.entries[0] && hist.entries[0].totalCandidates}`);
    const entryId = hist.ok && hist.entries[0] ? hist.entries[0].id : null;
    result('history-id', typeof entryId === 'string' && entryId.length > 0, 'operation id present');

    // ── 3. Close the app, then REOPEN and verify persistence ──
    await H.closeApp(ctx);
    ctx = await H.launchApp();
    win = ctx.win;
    await navigateToFindDuplicates();
    hist = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    result('history-after-restart', hist.ok && hist.entries.length === 1, `entries after restart=${hist.entries.length}`);

    // ── 4. Open the persisted operation's details (read-only) ──
    const persistedId = hist.ok && hist.entries[0] ? hist.entries[0].id : entryId;
    const entry = await win.evaluate((id) => window.archiveMaster.getCleanupHistoryEntry(id), persistedId).catch(() => null);
    result('details-entry', !!entry && entry.ok && !!entry.entry, 'entry loaded from disk');
    const e = entry && entry.entry;
    result('details-status', e && e.status === 'completed', `status=${e && e.status}`);
    result('details-policy', e && e.classificationPolicy === 'exact', `policy=${e && e.classificationPolicy}`);
    result('details-keeper-path', e && e.groups[0] && e.groups[0].keeper && e.groups[0].keeper.path === path.join(D1, 'A.bin'), 'keeper full path preserved');
    const candPaths = e && e.groups[0] ? e.groups[0].candidates.map((c) => c.path).sort() : [];
    result('details-candidate-paths', candPaths.length === 2 && candPaths[0] === path.join(D1, 'B.bin') && candPaths[1] === path.join(D1, 'C.bin'), 'candidate full paths preserved');
    const shaOk = e && e.groups[0] && e.groups[0].candidates.length === 2
      && e.groups[0].candidates.every((c) => c.sha256)
      && new Set(e.groups[0].candidates.map((c) => c.sha256)).size === 1
      && e.groups[0].candidates[0].sha256 === shaB1
      && e.groups[0].keeper.sha256 === shaA1;
    result('details-sha256', !!shaOk, 'SHA-256 preserved (matches real file hash)');
    const auditOk = e && Array.isArray(e.auditRecords) && e.auditRecords.length === 2 && e.auditRecords.every((a) => a.operation === 'MOVE_TO_RECYCLE_BIN' && a.result === 'MOVED' && a.keeper === path.join(D1, 'A.bin'));
    result('details-audit', !!auditOk, 'audit records preserved');

    // ── 5. UI details view: read-only history panel ──
    await win.getByRole('button', { name: 'View', exact: true }).first().click();
    await H.sleep(600);
    txt = await body();
    result('ui-details-open', /Moved to Windows Recycle Bin/.test(txt) && txt.includes(path.join(D1, 'A.bin')), 'details panel with keeper');
    result('ui-details-recovery-note', /Recovery is available through the Windows Recycle Bin/.test(txt), 'recovery note shown');
    result('ui-details-audit-note', /It does not itself restore, delete, or modify files/.test(txt), 'audit-record disclaimer shown');
    await win.getByRole('button', { name: /Back to history/i }).first().click();
    await H.sleep(400);

    // ── 6. Partial operation recorded ──
    await analyze(D2);
    fs.writeFileSync(path.join(D2, 'B.bin'), 'CHANGED'); // modified candidate
    await runUiCleanup(path.join(D2, 'A.bin'));
    hist = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    const partial = hist.ok ? hist.entries.find((x) => x.status === 'partial') : null;
    result('history-partial', !!partial, 'partial operation recorded');
    result('history-partial-counts', !!partial && partial.movedCount === 1 && partial.blockedCount === 1 && partial.failedCount === 0, `moved=${partial && partial.movedCount} blocked=${partial && partial.blockedCount}`);
    result('partial-b-still-present', filesIn(D2).includes('B.bin'), 'blocked B.bin still present');
    result('partial-c-moved', !filesIn(D2).includes('C.bin'), 'C.bin moved');

    // ── 7. Blocked operation recorded ──
    await analyze(D4);
    fs.rmSync(path.join(D4, 'B.bin'), { force: true }); // deleted candidate
    await runUiCleanup(path.join(D4, 'A.bin'));
    hist = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    const blocked = hist.ok ? hist.entries.find((x) => x.status === 'blocked') : null;
    result('history-blocked', !!blocked, 'blocked operation recorded');
    result('history-blocked-counts', !!blocked && blocked.movedCount === 0 && blocked.blockedCount === 1, `moved=${blocked && blocked.movedCount} blocked=${blocked && blocked.blockedCount}`);
    result('blocked-keeper-remains', filesIn(D4).includes('A.bin'), 'blocked keeper remains');
    result('history-ordered', hist.ok && hist.entries.length === 3 && hist.entries[0].id !== hist.entries[1].id && hist.entries[1].id !== hist.entries[2].id, 'three distinct operations');

    // ── 8. Clear History: audit records only, filesystem untouched ──
    const keeperBeforeClear = filesIn(D1).slice();
    await win.getByRole('button', { name: 'Clear History' }).first().click();
    await H.sleep(500);
    txt = await body();
    result('clear-confirm-shown', /Clear cleanup history\?/.test(txt), 'clear confirmation shown');
    result('clear-confirm-text', /removes ArchiveMaster's audit records only/.test(txt), 'clear explains scope');
    await win.getByRole('dialog').getByRole('button', { name: 'Clear History' }).click();
    await H.sleep(800);
    hist = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    result('clear-history-empty', hist.ok && hist.entries.length === 0, `entries after clear=${hist.entries.length}`);
    const keeperAfterClear = filesIn(D1).slice();
    result('clear-filesystem-untouched', JSON.stringify(keeperAfterClear) === JSON.stringify(keeperBeforeClear), 'keeper files unchanged by clear');
    result('history-file-empty', JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')).entries.length === 0, 'history file emptied (records only)');

    result('no-crash', (await body()).includes('Find Duplicates'), 'page responsive');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(HISTORY_FILE, { force: true });
  for (const f of ['m32-details-body.txt', 'm32-restart-body.txt', 'm32-preview-body.txt', 'm32-midbody.txt', 'm32-viewcount.txt', 'm32-viewbtns.json', 'm32-allbtns.json']) fs.rmSync(path.join(E2E_DIR, f), { force: true });
  delete process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH;

  console.log('M32-HISTORY COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });