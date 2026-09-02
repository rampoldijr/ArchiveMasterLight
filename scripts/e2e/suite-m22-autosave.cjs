// MEGA 22 — TESTE 2 (fixed): REAL auto-save during build (1-minute interval).
// The build's own 3s state timer also writes .archive-state.json, so the ONLY
// clean auto-save signal is the project file: auto-save calls saveProject().
// Flow: set autoSaveInterval=1 → manual-save project (sets projectPath) → build →
// pause early → record .archive mtime → wait past the 60s auto-save tick → verify
// the project file mtime advanced and the checkpoint carries progress.
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { SOURCE, DEST_BASE } = require('./config.cjs');

const SETTINGS = path.join(process.env.APPDATA, 'archivemaster', 'settings.json');
const NAME = 'Mega22 Auto';
const OUT = path.join(DEST_BASE, NAME);
const ARCHIVE = path.join(DEST_BASE, `${NAME}.archive`);
const STATE = path.join(OUT, '.archive-state.json');

async function main() {
  const R = { suite: 'm22-autosave', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  const backup = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : null;
  try {
    const s = backup ? JSON.parse(backup) : {};
    s.autoSaveEnabled = true;
    s.autoSaveInterval = 1;
    fs.writeFileSync(SETTINGS, JSON.stringify(s, null, 2), 'utf8');
  } catch (e) { fail('settings-write', e.message); }

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.rmSync(ARCHIVE, { force: true });
  H.setAnswer('project:saveDialog', { canceled: false, filePath: ARCHIVE });

  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
    await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
    await H.clickButton(win, 'File', 15000);
    await win.getByText('New Project', { exact: true }).first().click();
    await H.sleep(700);
    const inputs = win.locator('input');
    for (let i = 0; i < await inputs.count(); i++) {
      const el = inputs.nth(i);
      const val = await el.inputValue().catch(() => null);
      if (typeof val === 'string' && /^My Archive . \d{2}-\d{2}-\d{4}$/.test(val)) { await el.fill(NAME); break; }
    }
    await win.locator('input[placeholder*="Browse"]').first().fill(SOURCE);
    await win.locator('input[placeholder*="Browse"]').nth(1).fill(DEST_BASE);
    const nums = win.locator('input[type=number]');
    for (let i = 0; i < await nums.count(); i++) {
      const el = nums.nth(i);
      if ((await el.inputValue()) === '25' && await el.isVisible()) { await el.fill('200'); break; }
    }
    const unit = win.locator('select').first();
    if (await unit.isVisible()) await unit.selectOption('MB');
    await H.clickButton(win, 'SCAN SOURCE', 10000);
    await win.locator('button:has-text("SAVE PROJECT")').first().waitFor({ state: 'visible', timeout: 600000 });
    await win.locator('text=DISC_001').first().waitFor({ state: 'visible', timeout: 120000 }).catch(() => {});
    // manual save → sets projectPath so auto-save saveProject() writes to ARCHIVE
    await H.clickButton(win, 'SAVE PROJECT');
    await H.sleep(1500);
    result('manual-save-first', fs.existsSync(ARCHIVE), 'project file exists');

    await H.clickButton(win, 'BUILD ARCHIVE');
    await win.waitForFunction(() => { const el = document.querySelector('[data-build-status]'); return el && el.getAttribute('data-build-status') === 'running'; }, null, { timeout: 30000 }).catch(() => {});
    const deadline0 = Date.now() + 60000;
    while (Date.now() < deadline0 && !fs.existsSync(STATE)) await H.sleep(400);
    // pause early so the build cannot complete before the 60s auto-save tick
    await H.clickButton(win, 'Pause', 10000).catch(() => {});
    await H.sleep(1000);
    const paused = await win.getByRole('button', { name: 'Resume', exact: true }).isVisible().catch(() => false);
    result('paused-for-autosave-window', paused, 'paused before 60s tick');

    const m0 = fs.statSync(ARCHIVE).mtimeMs;
    const c0 = (() => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')).copied.length; } catch { return 0; } })();
    console.log(`[harness] paused at auto-save window: archiveMtime=${m0} stateCopied=${c0}`);

    // wait past the 60s auto-save tick (timer started at build start)
    await H.sleep(72000);
    const m1 = fs.statSync(ARCHIVE).mtimeMs;
    const st = (() => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return null; } })();
    const c1 = st ? (st.copied || []).length : 0;
    result('autosave-fired-project-write', m1 > m0, `project mtime advanced by ${Math.round(m1 - m0)}ms`);
    result('autosave-checkpoint-has-progress', st && c1 > 0, `state copied=${c1} files, buildId=${st?.buildId ? 'yes' : 'no'}`);

    await H.clickButton(win, 'Resume', 10000).catch(() => {});
    const deadline = Date.now() + 5 * 60 * 1000;
    let out = null;
    while (Date.now() < deadline) {
      out = await win.evaluate(() => { const el = document.querySelector('[data-last-build-outcome]'); return el ? el.getAttribute('data-last-build-outcome') : null; }).catch(() => null);
      if (out === 'completed' || out === 'failed') break;
      await H.sleep(1500);
    }
    result('build-completes-after-autosave', out === 'completed', `outcome=${out}`);
    result('state-removed-after-success', !fs.existsSync(STATE), 'state removed after completion');
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
    if (backup) { try { fs.writeFileSync(SETTINGS, backup, 'utf8'); } catch { } }
  }
  console.log('M22-AUTOSAVE COMPLETE', JSON.stringify(R.items));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });