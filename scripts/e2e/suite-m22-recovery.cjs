// MEGA 22 — TESTE 3/4: Save during build → close → reopen → resume → complete.
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { SOURCE, DEST_BASE } = require('./config.cjs');

const NAME = 'Mega22 Recovery';
const OUT = path.join(DEST_BASE, NAME);
const ARCHIVE = path.join(DEST_BASE, `${NAME}.archive`);
const STATE = path.join(OUT, '.archive-state.json');

const R = { suite: 'm22-recovery', items: {}, errors: [] };
const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

async function configure(ctx, win) {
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
}

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.rmSync(ARCHIVE, { force: true });
  H.setAnswer('project:saveDialog', { canceled: false, filePath: ARCHIVE });

  // ─── Session 1: build → pause → save (current operation) → graceful close ───
  let ctx = await H.launchApp();
  let win = ctx.win;
  try {
    await configure(ctx, win);
    await H.clickButton(win, 'SAVE PROJECT');
    await H.sleep(1500);
    await H.clickButton(win, 'BUILD ARCHIVE');
    await win.waitForFunction(() => { const el = document.querySelector('[data-build-status]'); return el && el.getAttribute('data-build-status') === 'running'; }, null, { timeout: 30000 }).catch(() => {});
    // wait for real progress then pause
    const deadline0 = Date.now() + 60000;
    while (Date.now() < deadline0) {
      const st = (() => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')).copied.length; } catch { return 0; } })();
      if (st >= 40) break;
      await H.sleep(500);
    }
    await H.clickButton(win, 'Pause', 10000).catch(() => {});
    await H.sleep(1000);
    result('pause', await win.getByRole('button', { name: 'Resume', exact: true }).isVisible().catch(() => false), 'paused');
    // Save (current operation) — persists checkpoint + project
    await H.clickButton(win, 'Save', 10000).catch(() => fail('save', 'Save not clickable'));
    await H.sleep(1500);
    const txt = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('save-current-operation-log', /Current operation saved/.test(txt), 'save log visible');
    const st = (() => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return null; } })();
    result('checkpoint-persisted', !!st && st.buildId && st.projectId, `buildId=${!!st?.buildId} projectId=${!!st?.projectId}`);
    result('saved-copies-counted', st && st.copied.length >= 40, `copied=${st?.copied?.length}`);
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }

  // ─── Session 2: reopen → resume dialog → continue → completion ───
  H.setAnswer('project:openDialog', { canceled: false, filePath: ARCHIVE });
  ctx = await H.launchApp();
  win = ctx.win;
  try {
    await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
    await H.clickButton(win, 'File', 15000);
    await win.getByText('Open Project', { exact: true }).first().click();
    await H.sleep(2500);
    // Re-scan the source to regenerate the plan (open clears scan state), then build.
    await H.clickButton(win, 'SCAN SOURCE', 10000).catch(() => {});
    await win.locator('button:has-text("SAVE PROJECT")').first().waitFor({ state: 'visible', timeout: 600000 });
    await win.locator('text=DISC_001').first().waitFor({ state: 'visible', timeout: 120000 }).catch(() => {});
    await H.sleep(800);
    await H.clickButton(win, 'BUILD ARCHIVE', 20000);
    const contBtn = win.getByRole('button', { name: 'Continue Project', exact: true });
    result('resume-dialog', await contBtn.isVisible({ timeout: 40000 }).catch(() => false), 'resume offered (not silent restart)');
    await contBtn.click();
    const deadline = Date.now() + 6 * 60 * 1000;
    let out = null;
    while (Date.now() < deadline) {
      out = await win.evaluate(() => { const el = document.querySelector('[data-last-build-outcome]'); return el ? el.getAttribute('data-last-build-outcome') : null; }).catch(() => null);
      if (out === 'completed' || out === 'failed') break;
      await H.sleep(1500);
    }
    result('resumed-build-completes', out === 'completed', `outcome=${out}`);
    // physical verification: no duplication, report, state removed
    const repFile = fs.existsSync(OUT) ? fs.readdirSync(OUT).find((f) => /^build-report .*\.json$/i.test(f)) : null;
    const rep = repFile ? JSON.parse(fs.readFileSync(path.join(OUT, repFile), 'utf8')) : null;
    result('build-report-written', !!rep, repFile || 'missing');
    result('resumed-flag', rep?.resumed === true, `resumed=${rep?.resumed}`);
    result('no-duplication-copied-eq-total', rep && rep.filesCopied === rep.totalFiles, `${rep?.filesCopied}/${rep?.totalFiles}`);
    result('state-removed-after-success', !fs.existsSync(STATE), 'state removed after completion');
    const discDirs = fs.existsSync(OUT) ? fs.readdirSync(OUT, { withFileTypes: true }).filter((d) => d.isDirectory() && / - DISC_\d+$/.test(d.name)).length : 0;
    result('disc-folders', discDirs >= 4, `${discDirs} discs`);
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }
  console.log('M22-RECOVERY COMPLETE', JSON.stringify(R.items));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });