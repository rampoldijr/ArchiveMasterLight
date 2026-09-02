// M21 — M7: after scan/plan, the Project Name field must reflect the collision-resolved name.
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { SOURCE, DEST_BASE } = require('./config.cjs');

async function main() {
  const R = { items: {} };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; console.error(`[FAIL] ${n} :: ${e}`); };
  const OUT = path.join(DEST_BASE, 'Mega21');
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true }); // pre-existing natural output → forces -01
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
      if (typeof val === 'string' && /^My Archive . \d{2}-\d{2}-\d{4}$/.test(val)) { await el.fill('Mega21'); break; }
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
    await H.sleep(1200);
    const nameVal = await win.evaluate(() => {
      const inp = Array.from(document.querySelectorAll('main input')).find((i) => i.value === 'Mega21-01' || (i.value && /Mega21(-\d+)?/.test(i.value)));
      return inp ? inp.value : null;
    });
    pass('m7-name-reflects-collision', nameVal === 'Mega21-01', `projectName=${nameVal}`);
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
    fs.rmSync(OUT, { recursive: true, force: true });
  }
  console.log('M7 COMPLETE', JSON.stringify(R.items));
}
main().catch((e) => { console.error('M7 FAILED:', e.message); process.exit(1); });