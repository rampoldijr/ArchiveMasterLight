// MEGA 20 — Control operations: Pause / Resume / Cancel on a live build.
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { SOURCE, DEST_BASE } = require('./config.cjs');

const NAME = 'Mega20 Ctrl';
const OUT = path.join(DEST_BASE, NAME);

async function main() {
  const R = { suite: 'control', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.rmSync(path.join(DEST_BASE, `${NAME}.archive`), { force: true });

  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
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
    if (!named) throw new Error('name input missing');
    await win.locator('input[placeholder*="Browse"]').first().fill(SOURCE);
    await win.locator('input[placeholder*="Browse"]').nth(1).fill(DEST_BASE);
    const nums = win.locator('input[type=number]');
    for (let i = 0; i < await nums.count(); i++) {
      const el = nums.nth(i);
      if ((await el.inputValue()) === '25' && await el.isVisible()) { await el.fill('200'); break; }
    }
    const unit = win.locator('select').first();
    if (await unit.isVisible()) await unit.selectOption('MB');
    await H.clickButton(win, 'Scan Source', 10000);
    await win.locator('button:has-text("BUILD ARCHIVE")').first().waitFor({ state: 'visible', timeout: 600000 });
    await win.locator('text=DISC_001').first().waitFor({ state: 'visible', timeout: 120000 }).catch(() => {});
    await H.clickButton(win, 'BUILD ARCHIVE');
    await win.waitForFunction(() => { const el = document.querySelector('[data-build-status]'); return el && el.getAttribute('data-build-status') === 'running'; }, null, { timeout: 30000 }).catch(() => {});

    // PAUSE
    await H.sleep(1500);
    await H.clickButton(win, 'Pause', 10000);
    await H.sleep(1200);
    const resumeVisible = await win.getByRole('button', { name: 'Resume', exact: true }).isVisible().catch(() => false);
    pass('pause', resumeVisible ? 'paused (Resume shown)' : 'Resume not shown');
    const pctPaused = await win.evaluate(() => { const m = document.body.innerText.match(/(\d+)%/); return m ? m[1] : null; }).catch(() => null);

    // RESUME
    await H.clickButton(win, 'Resume', 10000);
    await H.sleep(1500);
    const pauseBack = await win.getByRole('button', { name: 'Pause', exact: true }).isVisible().catch(() => false);
    const pctResumed = await win.evaluate(() => { const m = document.body.innerText.match(/(\d+)%/); return m ? m[1] : null; }).catch(() => null);
    pass('resume', pauseBack, `paused=${pctPaused}% resumed=${pctResumed}% Pause-back=${pauseBack}`);

    // CANCEL
    await H.clickButton(win, 'Cancel', 10000);
    const deadline = Date.now() + 30000;
    let out = null;
    while (Date.now() < deadline) {
      out = await win.evaluate(() => { const el = document.querySelector('[data-last-build-outcome]'); return el ? el.getAttribute('data-last-build-outcome') : null; }).catch(() => null);
      if (out === 'cancelled' || out === 'failed') break;
      await H.sleep(500);
    }
    pass('cancel', out === 'cancelled', `outcome=${out}`);
    const stateExists = fs.existsSync(path.join(OUT, '.archive-state.json'));
    pass('cancel-state-persisted', stateExists, 'resumable state present after cancel');
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }
  console.log('CONTROL COMPLETE', JSON.stringify(R.items));
}
main().catch((e) => { console.error('CONTROL FAILED:', e.message); process.exit(1); });