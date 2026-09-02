// MEGA 31 — Duplicate Cleanup SAFE EXECUTION ENGINE: real Electron E2E.
// Uses real Windows Recycle Bin (fileOperations.deleteItems → shell.trashItem).
// Validates: keeper protection, candidates moved, unrelated files untouched,
// confirmation dialog, stale-data blocking (modified / deleted candidate),
// keeper-less groups not executable, audit record, and source integrity.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const FX = path.join(os.tmpdir(), 'archivemaster-e2e', 'm31-fixtures');
const D1 = path.join(FX, 'd1');  // clean: A keeper, B/C candidates + unique
const D2 = path.join(FX, 'd2');  // modified candidate
const D3 = path.join(FX, 'd3');  // keeper-less
const D4 = path.join(FX, 'd4');  // deleted candidate

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function shaOf(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function filesIn(dir) { try { return fs.readdirSync(dir).sort(); } catch { return []; } }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm31-execution', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  let win;

  // Fixtures
  fs.rmSync(FX, { recursive: true, force: true });
  write(path.join(D1, 'A.bin'), 'IMG'); write(path.join(D1, 'B.bin'), 'IMG'); write(path.join(D1, 'C.bin'), 'IMG');
  write(path.join(D1, 'unique.txt'), 'UNIQUE-DIFFERENT-CONTENT');
  write(path.join(D2, 'A.bin'), 'IMG'); write(path.join(D2, 'B.bin'), 'IMG'); write(path.join(D2, 'C.bin'), 'IMG');
  write(path.join(D3, 'A.bin'), 'IMG'); write(path.join(D3, 'B.bin'), 'IMG');
  write(path.join(D4, 'A.bin'), 'IMG'); write(path.join(D4, 'B.bin'), 'IMG');

  const geralBefore = countFiles(SOURCE);
  const ctx = await H.launchApp();
  win = ctx.win;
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

  try {
    await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
    await win.getByText('Find Duplicates', { exact: true }).first().click();
    await H.sleep(700);

    // ── Clean execution: A keeper, B/C moved, unique remains ──
    await analyze(D1);
    await win.locator('select[aria-label="Keeper for group 1"]').selectOption(path.join(D1, 'A.bin'));
    await H.sleep(500);
    let txt = await body();
    result('preview-candidates', txt.includes(path.join(D1, 'B.bin')) && txt.includes(path.join(D1, 'C.bin')), 'B/C listed as candidates');
    // Open confirmation dialog and confirm
    await win.getByRole('button', { name: 'Move to Recycle Bin' }).first().click();
    await H.sleep(600);
    txt = await body();
    result('confirmation-dialog', /Confirm Duplicate Cleanup/.test(txt), 'confirmation shown');
    result('confirmation-count', /2 file\(s\) will be moved/.test(txt), '2 candidates stated');
    await win.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin' }).click();
    await H.sleep(1800);
    txt = await body();
    result('ui-result-completed', /Cleanup completed/.test(txt) && /2 file\(s\) moved/.test(txt), 'UI result: 2 moved');
    const d1after = filesIn(D1);
    result('keeper-remains', d1after.includes('A.bin'), 'keeper A.bin remains');
    result('candidates-moved', !d1after.includes('B.bin') && !d1after.includes('C.bin'), 'B/C moved to Recycle Bin (gone from folder)');
    result('unrelated-untouched', d1after.includes('unique.txt'), 'unique.txt untouched');

    // ── Modified candidate → partial (B blocked, C moved) ──
    await analyze(D2);
    write(path.join(D2, 'B.bin'), 'IMG'); // bump mtime only? same content -> hash same. Use different content to force SHA mismatch + mtime.
    await new Promise((r) => setTimeout(r, 20));
    fs.writeFileSync(path.join(D2, 'B.bin'), 'CHANGED');
    await win.locator('select[aria-label="Keeper for group 1"]').selectOption(path.join(D2, 'A.bin'));
    await H.sleep(400);
    await win.getByRole('button', { name: 'Move to Recycle Bin' }).first().click();
    await H.sleep(500);
    await win.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin' }).click();
    await H.sleep(1800);
    txt = await body();
    result('modified-candidate-partial', /cleanup partially completed/i.test(txt), 'partial result');
    result('modified-candidate-blocked-remains', filesIn(D2).includes('B.bin'), 'modified B.bin still present (blocked)');
    result('unmodified-candidate-moved', !filesIn(D2).includes('C.bin'), 'unchanged C.bin moved');

    // ── Keeper-less group → not executable ──
    await analyze(D3);
    await H.sleep(300);
    const moveBtnCount = await win.getByRole('button', { name: 'Move to Recycle Bin' }).count();
    txt = await body();
    result('keeperless-not-executable', moveBtnCount === 0 && /BLOCKED/.test(txt), 'no execute control; BLOCKED shown');

    // ── Deleted candidate → blocked ──
    await analyze(D4);
    fs.rmSync(path.join(D4, 'B.bin'), { force: true });
    await win.locator('select[aria-label="Keeper for group 1"]').selectOption(path.join(D4, 'A.bin'));
    await H.sleep(400);
    await win.getByRole('button', { name: 'Move to Recycle Bin' }).first().click();
    await H.sleep(500);
    await win.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin' }).click();
    await H.sleep(1500);
    txt = await body();
    result('deleted-candidate-blocked', /cleanup blocked/i.test(txt), 'blocked result');
    result('deleted-candidate-keeper-remains', filesIn(D4).includes('A.bin'), 'keeper A.bin remains');

    // ── Audit record via real IPC (fresh fixture) ──
    const D5 = path.join(FX, 'd5');
    write(path.join(D5, 'k.bin'), 'Q'); write(path.join(D5, 'x.bin'), 'Q'); write(path.join(D5, 'y.bin'), 'Q');
    const mkFile = (p) => ({ path: p, size: fs.statSync(p).size, mtime: fs.statSync(p).mtime.getTime(), sha256: shaOf(p) });
    const auditGroup = {
      groupId: 'audit-g', classification: 'exact',
      keeper: mkFile(path.join(D5, 'k.bin')),
      candidates: [mkFile(path.join(D5, 'x.bin')), mkFile(path.join(D5, 'y.bin'))],
    };
    const auditRes = await win.evaluate(async ({ roots, groups }) => {
      return await window.archiveMaster.executeCleanup({ roots, groups });
    }, { roots: [D5], groups: [auditGroup] });
    result('audit-status', auditRes.status === 'completed', `status=${auditRes.status}`);
    result('audit-moved-count', auditRes.filesMoved === 2, `moved=${auditRes.filesMoved}`);
    result('audit-records', Array.isArray(auditRes.audit) && auditRes.audit.length === 2 && auditRes.audit.every((a) => a.result === 'MOVED' && a.operation === 'MOVE_TO_RECYCLE_BIN' && a.classification === 'exact' && a.keeper === path.join(D5, 'k.bin')), 'audit MOVED records with keeper');
    result('audit-keeper-remains', filesIn(D5).includes('k.bin'), 'keeper k.bin remains after audit execution');

    result('no-crash', (await body()).includes('Find Duplicates'), 'page responsive');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });

  console.log('M31-EXECUTION COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });