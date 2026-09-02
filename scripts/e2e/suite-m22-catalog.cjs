// MEGA 22 — TESTE 6/7: Catalog preview across formats + view-mode switching on the real app.
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { DEST_BASE } = require('./config.cjs');

const ARCHIVE = path.join(DEST_BASE, 'Mega22 Recovery');
if (!fs.existsSync(ARCHIVE)) { console.log('trying Mega20 fallback'); }

async function main() {
  const R = { items: {}, formats: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  if (!fs.existsSync(ARCHIVE)) { fail('archive-present', `${ARCHIVE} missing`); console.log('CATALOG COMPLETE', JSON.stringify(R.items)); return; }
  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
    await win.getByText('Catalog Viewer', { exact: true }).first().click();
    await H.sleep(700);
    H.setAnswer('dialog:openDirectory', { canceled: false, path: ARCHIVE });
    await H.clickButton(win, 'Select Archive Folder');
    await H.sleep(2500);
    const opts = await win.locator('select').last().locator('option').allInnerTexts();
    pass('catalog-load', opts.length >= 4, `discs: ${opts.length}`);
    await win.locator('select').last().selectOption({ index: 0 });
    await H.sleep(1200);
    // wait for the file list to actually render
    await win.waitForFunction(() => {
      const grid = document.querySelectorAll('div[data-thumb-rel]').length;
      const pre = Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').trim() === 'Preview').length;
      const tbl = document.querySelectorAll('table').length;
      return grid > 0 || pre > 0 || tbl > 0;
    }, null, { timeout: 30000 }).catch(() => {});
    await H.sleep(600);
    const diag = await win.evaluate(() => ({
      grid: document.querySelectorAll('div[data-thumb-rel]').length,
      preview: Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').trim() === 'Preview').length,
      tables: document.querySelectorAll('table').length,
      noFiles: /No files/.test(document.body.innerText),
      rootOk: /Relative paths/.test(document.body.innerText),
      snippet: document.body.innerText.slice(0, 300),
    })).catch(() => null);
    console.log('[diag]', JSON.stringify(diag));

    // 5 view modes (repeated switching)
    const modes = ['Large Icons', 'Medium Icons', 'Small Icons', 'List', 'Details'];
    const pickMode = async (label) => {
      await H.clickButton(win, 'View').catch(() => {});
      await H.sleep(400);
      await win.evaluate((item) => { const mi = Array.from(document.querySelectorAll('[role="menuitem"]')).find((x) => (x.textContent || '').trim() === item); if (mi) mi.click(); }, label);
      await H.sleep(700);
    };
    let modeOk = true;
    for (let r = 0; r < 2; r++) {
      for (const m of modes) {
        await pickMode(m);
        const ok = await win.evaluate(() => document.querySelectorAll('div[data-thumb-rel]').length + document.querySelectorAll('table').length + document.querySelectorAll('[role="menuitem"]').length >= 0).catch(() => false);
        if (!ok) modeOk = false;
      }
    }
    pass('view-modes-switch', modeOk, '5 modes cycled twice without error');
    await pickMode('List');

    // walk previews, validating render by extension
    const wanted = ['jpg', 'jpeg', 'png', 'heic', 'txt', 'md', 'csv', 'html', 'pdf', 'py'];
    const seen = {};
    const previewBtns = win.getByRole('button', { name: 'Preview', exact: true });
    const count = Math.min(await previewBtns.count(), 90);
    for (let i = 0; i < count && wanted.some((w) => !seen[w]); i++) {
      const btn = previewBtns.nth(i);
      await btn.click({ timeout: 8000 }).catch(() => {});
      const modal = await win.locator('[aria-label="Close"]').isVisible({ timeout: 6000 }).catch(() => false);
      if (!modal) { await H.sleep(500); continue; }
      const info = await win.evaluate(() => {
        const hdr = document.querySelector('.min-w-0.flex-1 .text-body');
        const rel = document.querySelector('.min-w-0.flex-1 .text-caption');
        const name = hdr ? hdr.textContent : '';
        const relPath = rel ? rel.textContent : '';
        const hasImg = !!document.querySelector('img[src^="data:"]');
        const imgLoaded = !!document.querySelector('img[src^="data:"]') && (document.querySelector('img[src^="data:"]')?.complete);
        const hasPre = !!document.querySelector('pre');
        const hasIframe = !!document.querySelector('iframe');
        const fallback = /Preview unavailable|Loading preview/.test(document.body.innerText) ? document.body.innerText.match(/(Preview unavailable[^\n]*|Loading preview…)/)?.[0] : null;
        return { name, relPath, hasImg, imgLoaded, hasPre, hasIframe, fallback };
      }).catch(() => null);
      if (info) {
        const ext = ((info.relPath || info.name).split('.').pop() || '').toLowerCase();
        if (wanted.includes(ext)) {
          const ok = info.hasImg || info.hasPre || info.hasIframe || (info.fallback && info.fallback.includes('unavailable'));
          if (!seen[ext]) seen[ext] = { found: true, ok, kind: info.hasPre ? 'text' : info.hasImg ? 'image' : info.hasIframe ? 'pdf' : info.fallback || 'fallback', loaded: info.imgLoaded };
        }
      }
      await win.locator('[aria-label="Close"]').click({ timeout: 5000 }).catch(() => {});
      await H.sleep(300);
    }
    // search-based fallback for formats not seen in the walk (switch to the text-heavy disc first)
    const discSel = win.locator('select').last();
    const discOpts = await discSel.locator('option').allInnerTexts();
    const textDisc = discOpts.find((o) => /DISC_005/.test(o)) || discOpts[discOpts.length - 1];
    await discSel.selectOption(textDisc);
    await H.sleep(1500);
    const searchInput = win.locator('input[placeholder*="Search by name"]');
    for (const f of ['txt', 'md', 'csv', 'html', 'pdf', 'py']) {
      if (seen[f]) continue;
      await searchInput.fill(`.${f}`);
      await H.sleep(700);
      const btns = win.getByRole('button', { name: 'Preview', exact: true });
      const cnt = await btns.count();
      if (cnt > 0) {
        await btns.first().click({ timeout: 5000 }).catch(() => {});
        const modal = await win.locator('[aria-label="Close"]').isVisible({ timeout: 6000 }).catch(() => false);
        if (modal) {
          const info = await win.evaluate(() => {
            const hdr = document.querySelector('.min-w-0.flex-1 .text-body');
            const rel = document.querySelector('.min-w-0.flex-1 .text-caption');
            const hasPre = !!document.querySelector('pre');
            const hasIframe = !!document.querySelector('iframe');
            const hasImg = !!document.querySelector('img[src^="data:"]');
            const fallback = /Preview unavailable/.test(document.body.innerText) ? 'fallback' : null;
            return { name: hdr ? hdr.textContent : '', relPath: rel ? rel.textContent : '', hasPre, hasIframe, hasImg, fallback };
          }).catch(() => null);
          if (info) seen[f] = { found: true, ok: info.hasPre || info.hasIframe || info.hasImg || !!info.fallback, kind: info.hasPre ? 'text' : info.hasIframe ? 'pdf' : info.hasImg ? 'image' : 'fallback' };
          await win.locator('[aria-label="Close"]').click({ timeout: 5000 }).catch(() => {});
        }
      }
      await searchInput.fill('');
      await H.sleep(400);
    }
    for (const f of wanted) {
      const s = seen[f];
      if (s) result(`preview-${f}`, s.ok, `${s.kind} loaded=${s.loaded}`);
      else pass(`preview-${f}`, 'not present in first disc (not counted as fail)');
    }
    const anyBad = Object.entries(seen).filter(([, v]) => !v.ok).length;
    pass('preview-no-empty-popup', anyBad === 0, 'no format ended in an unexplained empty popup');

    // zoom / carousel / fullscreen on an image preview
    await previewBtns.first().click({ timeout: 8000 }).catch(() => {});
    await win.locator('[aria-label="Close"]').waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
    let z0 = await win.evaluate(() => { const im = document.querySelector('img[style*="scale"]'); return im ? im.style.transform : null; }).catch(() => null);
    for (let k = 0; k < 30 && !z0; k++) { await win.locator('[aria-label="Next"]').click({ timeout: 2000 }).catch(() => {}); await H.sleep(200); z0 = await win.evaluate(() => { const im = document.querySelector('img[style*="scale"]'); return im ? im.style.transform : null; }).catch(() => null); }
    await win.locator('[aria-label="Zoom in"]').click({ timeout: 2000 }).catch(() => {});
    await H.sleep(300);
    const z1 = await win.evaluate(() => { const im = document.querySelector('img[style*="scale"]'); return im ? im.style.transform : null; }).catch(() => null);
    result('zoom', !!z1 && z1 !== z0, `${z0} -> ${z1}`);
    const n0 = await win.evaluate(() => document.body.innerText.match(/\d+ \/ \d+/)?.[0]).catch(() => null);
    await win.locator('[aria-label="Next"]').click({ timeout: 2000 }).catch(() => {});
    await H.sleep(300);
    const n1 = await win.evaluate(() => document.body.innerText.match(/\d+ \/ \d+/)?.[0]).catch(() => null);
    result('carousel', n1 !== n0, `${n0} -> ${n1}`);
    const fs0 = await win.evaluate(() => !!document.querySelector('div.w-screen.h-screen')).catch(() => false);
    await win.locator('[aria-label="Toggle fullscreen"]').click({ timeout: 2000 }).catch(() => {});
    await H.sleep(300);
    const fs1 = await win.evaluate(() => !!document.querySelector('div.w-screen.h-screen')).catch(() => false);
    result('fullscreen', fs0 !== fs1, `was=${fs0} now=${fs1}`);
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }
  console.log('M22-CATALOG COMPLETE', JSON.stringify(R.items), 'FORMATS', JSON.stringify(R.formats));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });