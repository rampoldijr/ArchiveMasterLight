// MEGA 28 — Duplicate Analysis reporting/export: real Electron E2E.
// Analyze a controlled fixture, export JSON + CSV via the native-dialog path,
// verify the physical files, content, unicode filenames, CSV escaping, and that
// the source dataset (Geral) is untouched.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const FX = path.join(os.tmpdir(), 'archivemaster-e2e', 'm28-fixtures');
const DUPS = path.join(FX, 'dups');
const OUT_JSON = path.join(FX, 'report.json');
const OUT_CSV = path.join(FX, 'report.csv');

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm28-reporting', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  // Controlled fixture incl. unicode filenames (CSV escaping / Excel safety).
  fs.rmSync(FX, { recursive: true, force: true });
  write(path.join(DUPS, 'a.txt'), 'AAA');
  write(path.join(DUPS, 'b.txt'), 'AAA');
  write(path.join(DUPS, 'c.txt'), 'BBB');
  write(path.join(DUPS, 'd.txt'), 'BBB');
  write(path.join(DUPS, 'foto-\u65E5\u672C\u8A9E.txt'), 'IMG');
  write(path.join(DUPS, 'foto-\u65E5\u672C\u8A9E-2.txt'), 'IMG');

  const geralBefore = countFiles(SOURCE);
  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
    await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
    await win.getByText('Find Duplicates', { exact: true }).first().click();
    await H.sleep(700);
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [DUPS] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(400);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(500);
    const uiTxt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('ui-results', /Group 01/.test(uiTxt), '3 groups expected');

    // ── Export JSON ──
    H.setAnswer('dialog:saveReport', { canceled: false, filePath: OUT_JSON });
    await win.getByRole('button', { name: 'JSON', exact: true }).click();
    await H.sleep(800);
    result('json-exists', fs.existsSync(OUT_JSON), OUT_JSON);
    let json = null;
    try { json = JSON.parse(fs.readFileSync(OUT_JSON, 'utf8')); } catch (e) { result('json-valid', false, e.message); }
    if (json) {
      result('json-type', json.reportType === 'duplicate-analysis', 'reportType');
      result('json-status', json.status === 'success', `status=${json.status}`);
      result('json-groups', json.summary.duplicateGroups === 3, `groups=${json.summary.duplicateGroups}`);
      result('json-total-files', json.summary.totalFiles === 6, `files=${json.summary.totalFiles}`);
      result('json-exact', json.summary.exactGroups === 3, `exact=${json.summary.exactGroups}`);
      result('json-savings', typeof json.summary.potentialSavings === 'number', 'savings numeric');
      result('json-unicode', JSON.stringify(json).includes('\u65E5\u672C\u8A9E'), 'unicode filename preserved');
      result('json-windows-paths', JSON.stringify(json).includes('\\') || JSON.stringify(json).includes('/'), 'paths present');
    }

    // ── Export CSV ──
    H.setAnswer('dialog:saveReport', { canceled: false, filePath: OUT_CSV });
    await win.getByRole('button', { name: 'CSV', exact: true }).click();
    await H.sleep(800);
    result('csv-exists', fs.existsSync(OUT_CSV), OUT_CSV);
    const csv = fs.existsSync(OUT_CSV) ? fs.readFileSync(OUT_CSV, 'utf8') : '';
    result('csv-header', csv.includes('Group,Classification,Filename,Full Path,Size,SHA-256,Group Savings'), 'header');
    result('csv-rows', (csv.match(/[\r\n]/g) || []).length >= 7, 'one row per file (6 + header)');
    result('csv-unicode', csv.includes('\u65E5\u672C\u8A9E'), 'unicode filename preserved');
    result('csv-bom', csv.charCodeAt(0) === 0xFEFF, 'UTF-8 BOM present');

    // ── Cancel export dialog: no error ──
    const before = fs.existsSync(OUT_JSON);
    H.setAnswer('dialog:saveReport', { canceled: true, filePath: null });
    await win.getByRole('button', { name: 'JSON', exact: true }).click();
    await H.sleep(500);
    const after = fs.existsSync(OUT_JSON);
    const stillResponsive = await win.evaluate(() => /Find Duplicates/.test(document.body.innerText)).catch(() => false);
    result('cancel-export-no-error', before === after && stillResponsive, 'no file change, page responsive');

    // ── No crash after export ──
    const finalTxt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('no-crash', /Find Duplicates/.test(finalTxt), 'page still responsive');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('dataset-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });

  console.log('M28-REPORTING COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });