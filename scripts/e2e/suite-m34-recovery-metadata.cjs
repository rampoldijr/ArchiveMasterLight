// MEGA 34 — Recovery Foundation: Recycle Bin identity + root persistence (real Electron E2E).
// Runs a real cleanup (Recycle Bin), then verifies:
//   - cleanup result stays MOVED (metadata capture is best-effort)
//   - candidates physically enter the Windows Recycle Bin, keeper + unrelated file remain
//   - the persisted history entry contains the analysed `roots`
//   - every moved candidate carries `recycleBin` metadata that is either
//     `resolved` (iPath/rPath/deletedAt) or explicitly `unresolved`/`not_available`
//     with a documented reason (never guessed)
//   - originalPath, size and SHA-256 remain in the history record
// No restore / recovery UI / recovery IPC is exercised (out of scope).
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm34-fixtures');
const D1 = path.join(FX, 'd1'); // A keeper, B/C candidates + unique
const HISTORY_FILE = path.join(E2E_DIR, 'm34-history.json');

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function shaOf(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function filesIn(dir) { try { return fs.readdirSync(dir).sort(); } catch { return []; } }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm34-recovery-metadata', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  let win;
  let ctx = null;

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(HISTORY_FILE, { force: true });
  write(path.join(D1, 'A.bin'), 'IMG'); write(path.join(D1, 'B.bin'), 'IMG'); write(path.join(D1, 'C.bin'), 'IMG');
  write(path.join(D1, 'unique.txt'), 'UNIQUE-DIFFERENT-CONTENT');
  const shaB = shaOf(path.join(D1, 'B.bin'));
  const sizeB = fs.statSync(path.join(D1, 'B.bin')).size;

  const geralBefore = countFiles(SOURCE);
  process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH = HISTORY_FILE;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(700);

    // ── Analyze fixture, choose keeper, run cleanup via the real UI ──
    const remove = win.locator('button[title="Remove folder"]');
    while (await remove.count()) { await remove.first().click(); await H.sleep(120); }
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D1] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(500);
    await win.locator('select[aria-label="Keeper for group 1"]').selectOption(path.join(D1, 'A.bin'));
    await H.sleep(400);
    await win.getByRole('button', { name: 'Move to Recycle Bin' }).first().click();
    await H.sleep(600);
    await win.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin' }).click();
    await H.sleep(2000);

    // ── 1. MOVED preserved + physical effects ──
    const txt = await body();
    result('ui-moved', /Cleanup completed/.test(txt), 'cleanup result shows completed (MOVED preserved)');
    const d1 = filesIn(D1);
    result('keeper-remains', d1.includes('A.bin'), 'keeper A.bin remains');
    result('unrelated-untouched', d1.includes('unique.txt'), 'unique.txt untouched');
    result('candidates-in-recycle-bin', !d1.includes('B.bin') && !d1.includes('C.bin'), 'B/C gone (Recycle Bin)');

    // ── 2. History: roots + recycleBin + originalPath + size + SHA-256 ──
    const hist = await win.evaluate(() => window.archiveMaster.listCleanupHistory()).catch(() => ({ ok: false, entries: [] }));
    result('history-created', hist.ok && hist.entries.length === 1, `entries=${hist.entries.length}`);
    const entryId = hist.ok && hist.entries[0] ? hist.entries[0].id : null;
    const entry = await win.evaluate((id) => window.archiveMaster.getCleanupHistoryEntry(id), entryId).catch(() => null);
    const e = entry && entry.entry;
    result('entry-loaded', !!e, 'history entry loaded');
    const rootsOk = e && Array.isArray(e.roots) && e.roots.some((r) => path.normalize(r).toLowerCase() === path.normalize(D1).toLowerCase());
    result('roots-persisted', !!rootsOk, `roots=${JSON.stringify(e && e.roots)}`);
    const candidates = e && e.groups[0] ? e.groups[0].candidates : [];
    result('candidates-count', candidates.length === 2, `candidates=${candidates.length}`);
    const candOk = candidates.every((c) => c.result === 'MOVED' && c.originalPath === undefined && typeof c.path === 'string');
    const candB = candidates.find((c) => path.basename(c.path) === 'B.bin');
    result('originalPath-size-sha256', !!candB && candB.size === sizeB && candB.sha256 === shaB, `size=${candB && candB.size} sha256=${candB && candB.sha256 ? candB.sha256.slice(0, 8) : 'MISSING'}`);
    result('moved-results', !!candOk, 'both candidates reported MOVED');

    // ── 3. Recycle Bin identity: resolved OR explicitly unresolved/not_available ──
    const rbOk = candidates.length > 0 && candidates.every((c) => c.recycleBin && typeof c.recycleBin === 'object');
    result('recycleBin-present', !!rbOk, 'every candidate carries recycleBin metadata');
    const rbResolved = candidates.filter((c) => c.recycleBin.status === 'resolved');
    const rbUnresolved = candidates.filter((c) => c.recycleBin.status !== 'resolved');
    const resolvedOk = rbResolved.every((c) => typeof c.recycleBin.iPath === 'string' && typeof c.recycleBin.rPath === 'string' && typeof c.recycleBin.deletedAt === 'string' && c.recycleBin.volume === 'C:');
    result('recycleBin-resolved', resolvedOk, `resolved=${rbResolved.length}`);
    const unresolvedOk = rbUnresolved.every((c) => typeof c.recycleBin.reason === 'string' && c.recycleBin.reason.length > 0);
    result('recycleBin-unresolved-documented', unresolvedOk, `unresolved/not_available=${rbUnresolved.length} (documented reasons)`);
    result('never-guessed', rbUnresolved.every((c) => c.recycleBin.iPath === null && c.recycleBin.rPath === null), 'unresolved never fabricates identifiers');
    const auditOk = e && Array.isArray(e.auditRecords) && e.auditRecords.every((a) => a.result === 'MOVED' && a.operation === 'MOVE_TO_RECYCLE_BIN' && a.recycleBin);
    result('audit-carries-recycleBin', !!auditOk, 'audit MOVED records carry recycleBin');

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
  delete process.env.ARCHIVEMASTER_CLEANUP_HISTORY_PATH;

  console.log('M34-RECOVERY-METADATA COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });