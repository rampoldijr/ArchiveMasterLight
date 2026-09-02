// MEGA 23 — Catalog Viewer clipboard: Copy / Cut / Paste with physical filesystem verification.
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { DEST_BASE } = require('./config.cjs');

const ARCHIVE = path.join(DEST_BASE, 'Mega22 Recovery');

const dataCount = (dir) => { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!/^thumbs$/i.test(e.name)) walk(p); } else if (!/\.part$|\.tmp$/.test(e.name) && !/^Catalog /.test(e.name) && !/^build-report/.test(e.name)) n += 1; } }; try { walk(dir); } catch { } return n; };

async function main() {
  const R = { items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  if (!fs.existsSync(ARCHIVE)) { fail('archive', `${ARCHIVE} missing`); console.log('CLIPBOARD COMPLETE', JSON.stringify(R.items)); return; }
  const ctx = await H.launchApp();
  const win = ctx.win;
  const pickMode = async (label) => {
    await H.clickButton(win, 'View').catch(() => {});
    await H.sleep(400);
    await win.evaluate((item) => { const mi = Array.from(document.querySelectorAll('[role="menuitem"]')).find((x) => (x.textContent || '').trim() === item); if (mi) mi.click(); }, label);
    await H.sleep(700);
  };
  try {
    await win.getByText('Catalog Viewer', { exact: true }).first().click();
    await H.sleep(700);
    H.setAnswer('dialog:openDirectory', { canceled: false, path: ARCHIVE });
    await H.clickButton(win, 'Select Archive Folder');
    await H.sleep(2500);
    const discSel = win.locator('select').last();
    const opts = await discSel.locator('option').allInnerTexts();
    result('catalog-load', opts.length >= 4, `discs: ${opts.length}`);
    await discSel.selectOption(opts[0]);
    await win.waitForFunction(() => { const grid = document.querySelectorAll('div[data-thumb-rel]').length; const pre = Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').trim() === 'Preview').length; return grid > 0 || pre > 0; }, null, { timeout: 30000 }).catch(() => {});
    await pickMode('List');
    await H.sleep(600);

    const getFirstName = () => win.evaluate(() => {
      const row = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === 'Preview');
      return row ? (row.closest('div[class*="rounded border"]')?.querySelector('span[class*="truncate"]')?.textContent || '') : '';
    }).catch(() => '');
    const firstName = await getFirstName();
    result('files-listed', !!firstName, `first file: ${firstName}`);
    const disc0Path = path.join(ARCHIVE, opts[0]);
    const disc1Path = path.join(ARCHIVE, opts[1]);
    const disc2Path = path.join(ARCHIVE, opts[2]);

    // ── COPY: select first file, Copy, switch to disc 2, Paste ──
    await win.getByRole('button', { name: 'Preview', exact: true }).first().click({ timeout: 5000 }).catch(() => {});
    await win.locator('[aria-label="Close"]').waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
    await win.locator('[aria-label="Close"]').click({ timeout: 4000 }).catch(() => {});
    await H.sleep(400);
    await win.evaluate(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => /Preview/.test(x.textContent || '') && (x.textContent || '').trim() === 'Preview'); if (b) b.closest('div[class*="rounded border"]')?.click(); });
    await H.sleep(400);
    // select via the row's checkbox (first list row)
    await win.evaluate(() => { const boxes = Array.from(document.querySelectorAll('input[type=checkbox]')); if (boxes[0]) boxes[0].click(); });
    await H.sleep(400);
    const copyBtn = win.getByRole('button', { name: 'Copy', exact: true });
    result('copy-button', await copyBtn.isVisible().catch(() => false), 'Copy button in toolbar');
    await copyBtn.click().catch(() => fail('copy-click', 'Copy not clickable'));
    await H.sleep(400);
    await discSel.selectOption(opts[1]);
    await H.sleep(1200);
    const pasteBtn = win.getByRole('button', { name: 'Paste', exact: true });
    result('paste-button', await pasteBtn.isVisible().catch(() => false), 'Paste button in toolbar');
    const countBefore = dataCount(disc1Path);
    await pasteBtn.click().catch(() => fail('paste-click', 'Paste not clickable'));
    await H.sleep(2000);
    const countAfter = dataCount(disc1Path);
    const copiedHere = fs.readdirSync(disc1Path).some((n) => n.includes(firstName) || countAfter > countBefore);
    result('copy-paste-physical', copiedHere, `disc2 files ${countBefore} -> ${countAfter} (name match ${!!firstName})`);

    // ── CUT: select a file in disc 1, Cut, switch to disc 3, Paste ──
    await discSel.selectOption(opts[0]);
    await H.sleep(1200);
    await win.evaluate(() => { const boxes = Array.from(document.querySelectorAll('input[type=checkbox]')); if (boxes[0]) boxes[0].click(); });
    await H.sleep(400);
    const cutBtn = win.getByRole('button', { name: 'Cut', exact: true });
    result('cut-button', await cutBtn.isVisible().catch(() => false), 'Cut button in toolbar');
    await cutBtn.click().catch(() => fail('cut-click', 'Cut not clickable'));
    await H.sleep(400);
    const srcCountBefore = dataCount(disc0Path);
    await discSel.selectOption(opts[2]);
    await H.sleep(1200);
    const dstCountBefore = dataCount(disc2Path);
    await pasteBtn.click().catch(() => fail('cut-paste-click', 'Paste not clickable'));
    await H.sleep(2000);
    const srcCountAfter = dataCount(disc0Path);
    const dstCountAfter = dataCount(disc2Path);
    result('cut-paste-source-removed', srcCountAfter < srcCountBefore, `disc1 files ${srcCountBefore} -> ${srcCountAfter}`);
    result('cut-paste-dest-added', dstCountAfter > dstCountBefore, `disc3 files ${dstCountBefore} -> ${dstCountAfter}`);

    // ── Select All ──
    await discSel.selectOption(opts[0]);
    await H.sleep(1000);
    await win.locator('label:has-text("Select All") input[type=checkbox]').first().check().catch(() => {});
    await H.sleep(500);
    const selBtn = await win.getByRole('button', { name: /Delete Selected \(\d+\)/ }).count();
    result('select-all', selBtn > 0, 'selection active after Select All');
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }
  console.log('M23-CLIPBOARD COMPLETE', JSON.stringify(R.items));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });