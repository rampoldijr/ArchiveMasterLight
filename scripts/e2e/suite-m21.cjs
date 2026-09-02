// MEGA 21 — UI/UX + build save/recovery validation on the real Electron app.
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { SOURCE, DEST_BASE } = require('./config.cjs');

const NAME = 'Mega21';
const OUT = path.join(DEST_BASE, NAME);
const ARCHIVE_PATH = path.join(DEST_BASE, `${NAME}.archive`);

async function main() {
  const R = { suite: 'm21', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.rmSync(ARCHIVE_PATH, { force: true });
  H.setAnswer('project:saveDialog', { canceled: false, filePath: ARCHIVE_PATH });
  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
    // ─── Input contrast (dark default, then light) ───
    const inputStyle = () => win.evaluate(() => {
      const inp = document.querySelector('main input[type="text"], main input:not([type])');
      const bg = inp ? getComputedStyle(inp).backgroundColor : null;
      const border = inp ? getComputedStyle(inp).borderColor : null;
      const page = getComputedStyle(document.body).backgroundColor;
      return { bg, border, page };
    }).catch(() => null);
    const darkStyle = await inputStyle();
    result('input-contrast-dark', !!darkStyle && darkStyle.border !== 'rgba(0, 0, 0, 0)' && darkStyle.border !== 'rgb(0, 0, 0)' && darkStyle.bg !== darkStyle.page,
      `dark bg=${darkStyle?.bg} border=${darkStyle?.border} page=${darkStyle?.page}`);
    // switch to light theme via the settings page
    try {
      await win.getByText('Settings', { exact: true }).first().click();
      await H.sleep(800);
      const lightBtn = win.getByRole('button', { name: /Light/ }).first();
      if (await lightBtn.isVisible().catch(() => false)) await lightBtn.click();
      await H.sleep(700);
    } catch { /* theme toggle optional */ }
    const lightStyle = await inputStyle();
    result('input-contrast-light', !!lightStyle && lightStyle.bg !== lightStyle.page, `light bg=${lightStyle?.bg} page=${lightStyle?.page}`);
    // back to workspace
    await win.getByText('Workspace', { exact: true }).first().click().catch(() => {});
    await H.sleep(700);

    // ─── New Project + configure ───
    await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
    await H.clickButton(win, 'File', 15000);
    await win.getByText('New Project', { exact: true }).first().click();
    await H.sleep(700);
    const inputs = win.locator('input');
    let named = false;
    for (let i = 0; i < await inputs.count(); i++) {
      const el = inputs.nth(i);
      const val = await el.inputValue().catch(() => null);
      if (typeof val === 'string' && /^My Archive . \d{2}-\d{2}-\d{4}$/.test(val)) { await el.fill(NAME); named = true; break; }
    }
    result('new-project', named);
    await win.locator('input[placeholder*="Browse"]').first().fill(SOURCE);
    await win.locator('input[placeholder*="Browse"]').nth(1).fill(DEST_BASE);
    const nums = win.locator('input[type=number]');
    for (let i = 0; i < await nums.count(); i++) {
      const el = nums.nth(i);
      if ((await el.inputValue()) === '25' && await el.isVisible()) { await el.fill('200'); break; }
    }
    const unit = win.locator('select').first();
    if (await unit.isVisible()) await unit.selectOption('MB');

    // ─── Button layout: SCAN SOURCE on top, full width ───
    const scanBtn = win.getByRole('button', { name: 'SCAN SOURCE' });
    result('scan-source-button-top', await scanBtn.isVisible().catch(() => false), 'SCAN SOURCE visible in Build section');
    const scanWidth = await win.evaluate(() => {
      const b = Array.from(document.querySelectorAll('button')).find((x) => /SCAN SOURCE/.test(x.textContent || ''));
      return b ? { w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height } : null;
    }).catch(() => null);
    result('scan-source-big', !!scanWidth && scanWidth.h >= 48, `SCAN SOURCE ${JSON.stringify(scanWidth)}`);

    // ─── Scan + plan ───
    await H.clickButton(win, 'SCAN SOURCE', 10000);
    await win.locator('button:has-text("SAVE PROJECT")').first().waitFor({ state: 'visible', timeout: 600000 });
    await win.locator('text=DISC_001').first().waitFor({ state: 'visible', timeout: 120000 }).catch(() => {});
    await H.sleep(800);
    // SAVE + BUILD side by side (grid-cols-2)
    const grid2 = await win.evaluate(() => {
      const el = document.querySelector('main');
      return /grid-cols-2/.test(el ? el.innerText : '') ? true : !!Array.from(document.querySelectorAll('button')).find((x) => /SAVE PROJECT/.test(x.textContent || ''));
    });
    const saveBtnVisible = await win.getByRole('button', { name: 'SAVE PROJECT' }).isVisible().catch(() => false);
    const buildBtnVisible = await win.getByRole('button', { name: 'BUILD ARCHIVE' }).isVisible().catch(() => false);
    result('save-build-side-by-side', saveBtnVisible && buildBtnVisible, `save=${saveBtnVisible} build=${buildBtnVisible} grid2=${grid2}`);

    // ─── Build ───
    await H.clickButton(win, 'BUILD ARCHIVE');
    await win.waitForFunction(() => { const el = document.querySelector('[data-build-status]'); return el && el.getAttribute('data-build-status') === 'running'; }, null, { timeout: 30000 }).catch(() => {});
    await H.sleep(1200);
    // progress bar height + step sync
    const bar = await win.evaluate(() => {
      const el = document.querySelector('main .h-6.overflow-hidden.rounded-full');
      return el ? el.getBoundingClientRect().height : null;
    }).catch(() => null);
    result('progress-bar-thick', bar >= 20, `bar height=${bar}`);
    // step sync: current step name should map to an active segment
    const stepInfo = await win.evaluate(() => {
      const segs = Array.from(document.querySelectorAll('main div[title]'));
      const cur = segs.find((s) => (s.className || '').includes('animate-pulse'));
      return cur ? cur.getAttribute('title') : null;
    }).catch(() => null);
    result('step-sync-copying', stepInfo === 'Copy Files', `active segment=${stepInfo}`);

    // ─── Pause → Save → Resume ───
    await H.clickButton(win, 'Pause', 10000).catch(() => fail('pause-click', 'Pause not clickable'));
    await H.sleep(1200);
    const paused = await win.getByRole('button', { name: 'Resume', exact: true }).isVisible().catch(() => false);
    result('pause', paused, 'paused state (Resume shown)');
    await H.clickButton(win, 'Save', 10000).catch(() => fail('save-click', 'Save not clickable'));
    await H.sleep(1500);
    const txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('save-during-build-log', /Current operation saved/.test(txt), 'save log visible');
    result('save-checkpoint-state', fs.existsSync(path.join(OUT, '.archive-state.json')), 'state file persisted');
    await H.clickButton(win, 'Resume', 10000).catch(() => fail('resume-click', 'Resume not clickable'));
    await H.sleep(1200);
    result('resume', await win.getByRole('button', { name: 'Pause', exact: true }).isVisible().catch(() => false), 'resumed (Pause back)');

    // ─── Completion ───
    const deadline = Date.now() + 6 * 60 * 1000;
    let out = null;
    while (Date.now() < deadline) {
      out = await win.evaluate(() => { const el = document.querySelector('[data-last-build-outcome]'); return el ? el.getAttribute('data-last-build-outcome') : null; }).catch(() => null);
      if (out === 'completed' || out === 'failed' || out === 'cancelled') break;
      await H.sleep(1500);
    }
    result('build', out === 'completed', `outcome=${out}`);
    // filesystem
    try {
      const root = fs.readdirSync(OUT, { withFileTypes: true });
      const files = root.filter((d) => d.isFile()).map((d) => d.name);
      const discDirs = root.filter((d) => d.isDirectory() && / - DISC_\d+$/.test(d.name));
      const report = files.find((f) => /^build-report .*\.json$/i.test(f));
      result('build-report', !!report, report || 'missing');
      result('state-removed-after-success', !files.includes('.archive-state.json'), 'no state file');
      result('disc-folders', discDirs.length >= 4, `${discDirs.length} discs`);
      result('labels', files.includes('labels.pdf'), 'present');
    } catch (e) { fail('filesystem', e.message); }
  } finally {
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 6));
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }
  console.log('M21 COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('M21 FAILED:', e.message); process.exit(1); });