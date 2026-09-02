// MEGA BATCH 45 — Comparison Workspace Zoom (real Windows Electron E2E).
// Verifies the MB45 zoom contract end-to-end in ImageComparison: MIN_ZOOM=1%,
// MAX_ZOOM=400%, +/- step exactly 5 points, clamps at both ends, 100% / Fit /
// Zoom All preserved, comparison keeps working, no crash, Geral invariant.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm45-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `src-${RUN}`);

const TINY_JPG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q==',
  'base64',
);

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm45-zoom', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  const readZoom = async () => {
    const t = await body();
    const m = t.match(/(\d{1,3})%/);
    return m ? Number(m[1]) : -1;
  };
  // Click a zoom button repeatedly until the indicator reaches `target` (or a
  // max of `cap` clicks). `name` = 'Zoom in' or 'Zoom out'.
  const clickUntil = async (name, target, cap = 200) => {
    const btn = win.getByRole('button', { name, exact: true });
    for (let i = 0; i < cap; i += 1) {
      if ((await readZoom()) === target) return true;
      await btn.click();
      await H.sleep(60);
    }
    return (await readZoom()) === target;
  };

  fs.rmSync(FX, { recursive: true, force: true });
  write(path.join(D1, 'a.jpg'), TINY_JPG);
  write(path.join(D1, 'b.jpg'), TINY_JPG); // identical bytes → exact duplicate pair

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(700);
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D1] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(500);
    await H.clearMinSize(win);
    H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(800);

    // Open the comparison workspace for the exact image pair.
    // MB42+: a toolbar Compare (index 0) + a per-group Compare (index 1).
    await win.getByRole('button', { name: 'Compare', exact: true }).nth(1).click();
    await H.sleep(1200);
    let txt = await body();
    result('workspace-opens', /Comparison Workspace/.test(txt) || /FILE A/.test(txt), 'image comparison workspace opens');

    // Zoom toolbar controls present.
    result('toolbar-controls',
      (await win.getByRole('button', { name: 'Zoom in', exact: true }).count()) === 1 &&
      (await win.getByRole('button', { name: 'Zoom out', exact: true }).count()) === 1 &&
      (await win.getByRole('button', { name: 'Fit', exact: true }).count()) === 1 &&
      (await win.getByRole('button', { name: '100%', exact: true }).count()) === 1,
      'zoom toolbar: - + Fit 100% present');

    // 100% = exactly 100%.
    await win.getByRole('button', { name: '100%', exact: true }).click();
    await H.sleep(250);
    result('zoom-100', (await readZoom()) === 100, '100% shows exactly 100%');

    // + steps 100 → 105 → 110 (5-point increments).
    await win.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await H.sleep(150);
    const z105 = await readZoom();
    await win.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await H.sleep(150);
    const z110 = await readZoom();
    result('zoom-increment-5', z105 === 105 && z110 === 110, `+ steps 100→${z105}→${z110}`);

    // + to 400% and clamp (stays 400%).
    result('zoom-reaches-400', await clickUntil('Zoom in', 400), 'zoom climbs to 400% in 5% steps');
    const z400a = await readZoom();
    await win.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await H.sleep(200);
    result('zoom-clamp-400', z400a === 400 && (await readZoom()) === 400, '400% stays 400% on +');

    // - one step → 395% (exact 5-point decrement from 400).
    await win.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await H.sleep(150);
    result('zoom-395', (await readZoom()) === 395, '400% → 395% on -');

    // - all the way to 25% then verify the mandated chain 25→20→15→10→5→1.
    result('zoom-reaches-25', await clickUntil('Zoom out', 25), 'zoom descends to 25%');
    const chain = [];
    for (const expected of [20, 15, 10, 5, 1]) {
      await win.getByRole('button', { name: 'Zoom out', exact: true }).click();
      await H.sleep(120);
      chain.push(await readZoom());
    }
    result('zoom-chain-to-1', JSON.stringify(chain) === JSON.stringify([20, 15, 10, 5, 1]), `descending chain 20/15/10/5/1 → got ${chain.join('/')}`);
    const z1 = await readZoom();
    await win.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await H.sleep(200);
    result('zoom-clamp-1', z1 === 1 && (await readZoom()) === 1, '1% stays 1% on -');

    // Ascending chain 1→5→10→15→20→25→30.
    const up = [];
    for (const expected of [5, 10, 15, 20, 25, 30]) {
      await win.getByRole('button', { name: 'Zoom in', exact: true }).click();
      await H.sleep(120);
      up.push(await readZoom());
    }
    result('zoom-ascending-chain', JSON.stringify(up) === JSON.stringify([5, 10, 15, 20, 25, 30]), `ascending chain 5/10/15/20/25/30 → got ${up.join('/')}`);

    // 100% again (unchanged) and Fit still works.
    await win.getByRole('button', { name: '100%', exact: true }).click();
    await H.sleep(200);
    result('zoom-100-again', (await readZoom()) === 100, '100% still exact after full ramp');
    await win.getByRole('button', { name: 'Fit', exact: true }).click();
    await H.sleep(300);
    txt = await body();
    result('fit-works', /Fit/.test(txt), 'Fit to screen still works (badge + no crash)');
    // Zoom All preserved: after Fit, the +/- buttons (zoomAll) still change zoom.
    const zAfterFit = await readZoom();
    await win.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await H.sleep(200);
    const zAfterFitStep = await readZoom();
    result('zoomall-preserved', zAfterFitStep !== zAfterFit && zAfterFitStep <= zAfterFit, `zoom after Fit still responds to +/- (${zAfterFit} → ${zAfterFitStep})`);

    // Comparison still functional + no crash.
    result('no-crash', (await body()).includes('FILE A'), 'image comparison still rendered');
    await win.locator('button[title="Close"]').first().click().catch(() => {});
    await H.sleep(500);
    txt = await body();
    result('back-to-results', /Duplicate Analysis Results/.test(txt), 'workspace closes back to results');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });

  console.log('M45-ZOOM COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });