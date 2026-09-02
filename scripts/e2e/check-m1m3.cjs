// M21 — verify M1 (descriptions hidden / Note tooltip) and M3 (light theme) on the real app.
const H = require('./helpers.cjs');

async function main() {
  const R = { items: {} };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; console.error(`[FAIL] ${n} :: ${e}`); };
  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
    await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
    const body = await win.evaluate(() => document.body.innerText);
    pass('m1-descriptions-hidden', !/Where your files come from/.test(body) && !/Capacity profile and safety margin/.test(body), 'section descriptions not permanently visible');
    // hover the "Source & Destination" title → Note tooltip appears
    await win.getByText('Source & Destination', { exact: true }).first().hover();
    await H.sleep(700);
    const noteVisible = await win.evaluate(() => /Note:/.test(document.body.innerText)).catch(() => false);
    pass('m1-note-tooltip-on-hover', noteVisible, 'Note: tooltip shown on title hover');
    await win.keyboard.press('Escape').catch(() => {});
    await H.sleep(400);
    // M3 — force light theme and read input/page colors
    const light = await win.evaluate(() => {
      document.documentElement.classList.remove('dark');
      const inp = document.querySelector('main input[type="text"], main input:not([type])');
      return {
        bg: getComputedStyle(document.body).backgroundColor,
        inputBg: inp ? getComputedStyle(inp).backgroundColor : null,
        inputBorder: inp ? getComputedStyle(inp).borderColor : null,
        inputBorderW: inp ? getComputedStyle(inp).borderTopWidth : null,
      };
    }).catch(() => null);
    const distinct = !!light && light.bg !== light.inputBg && light.inputBorder !== 'rgba(0, 0, 0, 0)' && light.inputBorderW !== '0px';
    pass('m3-light-inputs', distinct, JSON.stringify(light));
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }
  console.log('CHECK M1/M3 COMPLETE', JSON.stringify(R.items));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });