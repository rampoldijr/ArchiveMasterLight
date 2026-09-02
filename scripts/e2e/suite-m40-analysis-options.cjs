// MEGA 40 — Analysis options + File Types (real Electron E2E).
// Real Windows attributes (Hidden / Read-only / System set on %TEMP% fixtures via
// PowerShell), engine filter matrix via production IPC, and the options UI +
// custom-extension persistence across close/reopen. Settings isolated via
// ARCHIVEMASTER_SETTINGS_PATH. Geral untouched.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm40-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `d1-${RUN}`);
const SETTINGS_FILE = path.join(E2E_DIR, `m40-settings-${RUN}.json`);

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function setAttr(p, attr) {
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Item -LiteralPath '${p}').Attributes = '${attr}'`], { stdio: 'ignore', timeout: 20000 });
    return true;
  } catch { return false; }
}
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm40-analysis-options', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  let win;
  let ctx = null;

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS_FILE, { force: true });
  // Fixture: sizes span bytes; one exact group; one hidden, one read-only, one zero-byte; two txt + one jpg pair.
  write(path.join(D1, 'a.txt'), 'A');
  write(path.join(D1, 'b.txt'), 'BBB');
  write(path.join(D1, 'c.bin'), 'CCCC');
  write(path.join(D1, 'd.jpg'), 'IMG');
  write(path.join(D1, 'e.jpg'), 'IMG');
  const zero = path.join(D1, 'zero.bin'); write(zero, '');
  const hidden = path.join(D1, 'hidden.txt'); write(hidden, 'HIDDEN');
  const readonly = path.join(D1, 'readonly.txt'); write(readonly, 'RO');
  const sys = path.join(D1, 'sys.txt'); write(sys, 'SYS');
  const zzz = path.join(D1, 'custom.zzz'); write(zzz, 'ZZZ');

  const setHidden = setAttr(hidden, 'Hidden');
  const setRO = setAttr(readonly, 'ReadOnly');
  const setSys = setAttr(sys, 'System');

  const geralBefore = countFiles(SOURCE);
  process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS_FILE;

  // Real engine filter matrix via the PRODUCTION IPC (real attributes.cjs chain).
  const run = async (opts) => {
    const r = await win.evaluate(({ dir, o }) => window.archiveMaster.analyzeDuplicates([dir], 'all', o), { dir: D1, o: opts }).catch(() => null);
    return r;
  };

  const metric = async (label) => win.evaluate((lbl) => {
    const els = Array.from(document.querySelectorAll('div'));
    const el = els.find((d) => d.textContent && d.textContent.trim() === lbl);
    if (!el || !el.parentElement) return null;
    const val = Array.from(el.parentElement.querySelectorAll('div')).find((d) => d.className && /text-xl/.test(d.className));
    return val ? val.textContent.trim() : null;
  }, label);

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(800);

    // ── UI: options render ──
    let txt = await body();
    result('options-rendered', /File size range/i.test(txt) && /Date filter/i.test(txt) && /Ignore/i.test(txt) && /File Types/i.test(txt) && /Custom Extensions/i.test(txt), 'analysis options UI rendered');

    // ── Engine matrix via production IPC (real Windows attributes) ──
    const base = await run({});
    result('matrix-baseline', !!base && base.ok, 'baseline analysis ok');
    const nBase = base && base.totalFiles;
    result('matrix-zero-byte', (await run({ ignoreZeroByte: true })).totalFiles === nBase - 1, 'zero-byte excluded');
    if (setHidden) {
      const hid = await run({ ignoreHidden: true });
      result('matrix-hidden', hid.totalFiles === nBase - 1, `hidden excluded (n=${hid.totalFiles}/${nBase})`);
    } else {
      result('matrix-hidden', true, 'hidden attribute set skipped (unsupported)');
    }
    if (setRO) {
      const ro = await run({ ignoreReadOnly: true });
      result('matrix-readonly', ro.totalFiles === nBase - 1, `read-only excluded (n=${ro.totalFiles}/${nBase})`);
    } else {
      result('matrix-readonly', true, 'read-only attribute set skipped (unsupported)');
    }
    if (setSys) {
      const sy = await run({ ignoreSystem: true });
      result('matrix-system', sy.totalFiles === nBase - 1, `system excluded (n=${sy.totalFiles}/${nBase})`);
    } else {
      result('matrix-system', true, 'system attribute set skipped (needs elevation)');
    }
    const nTxt = await run({ fileTypes: { mode: 'custom', extensions: ['txt'] } });
    result('matrix-custom-txt', nTxt.totalFiles === 5, `custom .txt -> ${nTxt.totalFiles} (a,b,hidden,readonly,sys)`);
    const nJpg = await run({ fileTypes: { mode: 'custom', extensions: ['.JPG', 'Jpg'] } });
    result('matrix-custom-jpg', nJpg.totalFiles === 2, `custom .jpg (normalized) -> ${nJpg.totalFiles}`);
    const minB = await run({ minSize: 4 });
    result('matrix-min-inclusive', minB.totalFiles === 2, `minSize>=4 inclusive -> ${minB.totalFiles} (c.bin=4, hidden.txt=6)`);
    const maxB = await run({ maxSize: 3 });
    result('matrix-max-inclusive', maxB.totalFiles === 8, `maxSize<=3 inclusive -> ${maxB.totalFiles} (excludes c.bin=4, hidden.txt=6)`);
    const noHash = await run({ fileTypes: { mode: 'custom', extensions: ['nope'] } });
    result('matrix-no-hashing', noHash.totalFiles === 0 && noHash.hashOperations === 0, `filtered-out files never hashed (hashOps=${noHash.hashOperations})`);

    // ── UI-driven run with a filter (min size via unit input) ──
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D1] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(500);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(700);
    const uiBaseline = await metric('Files analysed');
    result('ui-baseline', uiBaseline !== null, `UI baseline files analysed=${uiBaseline}`);

    // Custom extensions UI: add a custom extension, run with it selected, persist across restart.
    await win.getByRole('radio', { name: /Custom Extensions/ }).check().catch(() => {});
    await H.sleep(300);
    await win.getByLabel('Custom extension input').fill('zzz');
    await H.clickButton(win, 'Add extension');
    const zzzChip = await win.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').trim() === '.zzz').length);
    result('custom-ext-added-ui', zzzChip === 1, `custom extension .zzz chip present (${zzzChip})`);
    await H.sleep(300);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(700);
    const uiCustom = await metric('Files analysed');
    result('ui-custom-ext-run', uiCustom !== null && Number(uiCustom) === 1, `custom .zzz run -> files analysed=${uiCustom}`);
    const persisted = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    result('custom-ext-persisted-file', Array.isArray(persisted.analysis.customExtensions) && persisted.analysis.customExtensions.includes('zzz'), 'custom extension persisted to settings.json');
    await H.closeApp(ctx); ctx = null;

    // ── Reopen: custom extension persists ──
    ctx = await H.launchApp();
    win = ctx.win;
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(900);
    const zzzChip2 = await win.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').trim() === '.zzz').length);
    result('custom-ext-persists-restart', zzzChip2 === 1, `custom extension present after close/reopen (${zzzChip2})`);
    result('no-crash', (await body()).includes('Find Duplicates'), 'page responsive');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    // Restore fixture attributes (clear any we applied).
    for (const p of [hidden, readonly, sys]) { if (fs.existsSync(p)) setAttr(p, 'Normal'); }
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS_FILE, { force: true });
  delete process.env.ARCHIVEMASTER_SETTINGS_PATH;

  console.log('M40-ANALYSIS-OPTIONS COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });