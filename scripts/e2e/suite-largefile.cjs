// E2E — Large-file capacity guard (50 MB). Verifies the build is BLOCKED BEFORE
// copying with a clear message, instead of copying everything and failing late.
// Usage: node scripts/e2e/suite-largefile.cjs
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { SOURCE, DEST_BASE } = require('./config.cjs');

const PROJ = 'Diag LargeFile';
const OUTPUT = path.join(DEST_BASE, PROJ);

async function main() {
  const R = { suite: 'F-largefile', steps: {}, errors: [] };
  const step = async (name, fn) => {
    try {
      const out = await fn();
      R.steps[name] = out === undefined ? 'OK' : out;
      console.log(`[PASS] ${name}`, typeof out === 'object' ? JSON.stringify(out).slice(0, 400) : (out ?? ''));
    } catch (e) {
      R.steps[name] = `FAIL: ${e.message}`;
      R.errors.push(`${name}: ${e.message}`);
      console.error(`[FAIL] ${name} :: ${e.message}`);
      throw e;
    }
  };

  fs.rmSync(OUTPUT, { recursive: true, force: true });
  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
    await step('new-project', async () => {
      await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
      await H.clickButton(win, 'File', 15000);
      await win.getByText('New Project', { exact: true }).first().click();
      await H.sleep(600);
    });
    await step('configure-50mb', async () => {
      const inputs = win.locator('input');
      const n = await inputs.count();
      let named = false;
      for (let i = 0; i < n; i++) {
        const el = inputs.nth(i);
        const val = await el.inputValue().catch(() => null);
        if (typeof val === 'string' && /^My Archive . \d{2}-\d{2}-\d{4}$/.test(val)) { await el.fill(PROJ); named = true; break; }
      }
      if (!named) throw new Error('project name input not found');
      await win.locator('input[placeholder*="Browse"]').first().fill(SOURCE);
      await win.locator('input[placeholder*="Browse"]').nth(1).fill(DEST_BASE);
      const nums = win.locator('input[type=number]');
      for (let i = 0; i < await nums.count(); i++) {
        const el = nums.nth(i);
        const val = await el.inputValue().catch(() => null);
        if (val === '25' && await el.isVisible()) { await el.fill('50'); break; }
      }
      const unitSelect = win.locator('select').first();
      if (await unitSelect.isVisible()) await unitSelect.selectOption('MB');
    });
    await step('scan', async () => {
      await H.clickButton(win, 'Scan Source', 10000);
      await win.locator('button:has-text("SAVE PROJECT")').first().waitFor({ state: 'visible', timeout: 600000 });
      await H.sleep(800);
    });
    await step('plan-shows-oversized-warning', async () => {
      await win.locator('text=DISC_001').first().waitFor({ state: 'visible', timeout: 120000 });
      const txt = await win.evaluate(() => document.body.innerText);
      if (!/larger than the effective DISC capacity/.test(txt)) {
        throw new Error('plan did not surface an oversized-file warning');
      }
      return /larger than the effective DISC capacity/.exec(txt)[0].slice(0, 120);
    });
    await step('build-blocked-before-copy', async () => {
      await H.clickButton(win, 'BUILD ARCHIVE');
      await win.waitForFunction(() => {
        const el = document.querySelector('[data-last-build-outcome]');
        return el && el.getAttribute('data-last-build-outcome') === 'failed';
      }, null, { timeout: 30000 }).catch(() => {});
      const outcome = await win.evaluate(() => {
        const el = document.querySelector('[data-last-build-outcome]');
        return el ? el.getAttribute('data-last-build-outcome') : null;
      });
      const txt = await win.evaluate(() => document.body.innerText);
      if (outcome !== 'failed') throw new Error(`build outcome = ${outcome}; expected failed`);
      if (!/larger than the effective DISC capacity/.test(txt)) throw new Error('capacity alert message not visible');
      if (fs.existsSync(OUTPUT) && fs.readdirSync(OUTPUT).length > 0) {
        throw new Error('output dir has content — files were copied before the guard');
      }
      return { outcome, message: /([^\n]*larger than the effective DISC capacity[^\n]*)/.exec(txt)?.[0] || '' };
    });
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx);
  }
  console.log('\nSUITE F COMPLETE (large-file guard verified)');
}

main().catch((e) => { console.error('SUITE F FAILED:', e.message); process.exit(1); });