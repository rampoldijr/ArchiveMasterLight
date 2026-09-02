// MEGA 22 — TESTE 5: REAL Cancel — verify copying physically stops after cancel.
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { SOURCE, DEST_BASE } = require('./config.cjs');

const NAME = 'Mega22 Cancel';
const OUT = path.join(DEST_BASE, NAME);
const STATE = path.join(OUT, '.archive-state.json');

async function main() {
  const R = { suite: 'm22-cancel', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const countData = () => { let n = 0; const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (!/^thumbs$/i.test(e.name)) walk(p); } else if (!/\.part$|\.tmp$/.test(e.name)) n += 1; } }; try { walk(OUT); } catch { } return n; };

  fs.rmSync(OUT, { recursive: true, force: true });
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
    await H.clickButton(win, 'BUILD ARCHIVE');
    await win.waitForFunction(() => { const el = document.querySelector('[data-build-status]'); return el && el.getAttribute('data-build-status') === 'running'; }, null, { timeout: 30000 }).catch(() => {});
    // wait until real copying is underway
    const deadline0 = Date.now() + 60000;
    let copied = 0;
    while (Date.now() < deadline0) {
      copied = (() => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')).copied.length; } catch { return 0; } })();
      if (copied >= 50) break;
      await H.sleep(400);
    }
    result('copying-in-progress', copied >= 50, `copied before cancel=${copied}`);
    // CANCEL
    await H.clickButton(win, 'Cancel', 10000);
    const deadline = Date.now() + 30000;
    let out = null;
    while (Date.now() < deadline) {
      out = await win.evaluate(() => { const el = document.querySelector('[data-last-build-outcome]'); return el ? el.getAttribute('data-last-build-outcome') : null; }).catch(() => null);
      if (out === 'cancelled' || out === 'failed') break;
      await H.sleep(500);
    }
    result('cancel-detected', out === 'cancelled', `outcome=${out}`);
    // physical: filesystem must STOP growing after cancel
    const a0 = countData();
    const st0 = (() => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')).copied.length; } catch { return -1; } })();
    await H.sleep(5000);
    const a1 = countData();
    const st1 = (() => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')).copied.length; } catch { return -1; } })();
    await H.sleep(5000);
    const a2 = countData();
    const st2 = (() => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')).copied.length; } catch { return -1; } })();
    result('copy-stops-after-cancel', a1 === a0 && a2 === a1, `data files ${a0} -> ${a1} -> ${a2}`);
    result('checkpoint-stops-after-cancel', st1 === st0 && st2 === st1, `checkpoint copied ${st0} -> ${st1} -> ${st2}`);
    result('state-resumable', fs.existsSync(STATE), 'state file present (resumable)');
    result('no-99-stuck', st2 > 0 && st2 < 816, `copied=${st2}/816 (not stuck at 99%)`);
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }
  console.log('M22-CANCEL COMPLETE', JSON.stringify(R.items));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });