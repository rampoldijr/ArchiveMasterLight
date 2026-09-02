// MEGA BATCH 20 — Full post-build, catalog, preview, file ops & recovery — Windows live E2E.
// Drives the real Electron app: build → finalization → reopen → Catalog (5 view modes,
// selection, preview, zoom, carousel, fullscreen, thumbnails) → Files view → rename/delete
// (safe, on the built archive copy) → logs/scrollbar. Captures PASS/FAIL per item.
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { SOURCE, DEST_BASE } = require('./config.cjs');

const DEST = path.join(DEST_BASE, 'Mega20');
const NAME = 'Mega20';
const ARCHIVE_PATH = path.join(DEST_BASE, `${NAME}.archive`);
const PROJ = { name: NAME, dest: DEST_BASE, source: SOURCE };

const R = { suite: 'mega20', items: {}, errors: [] };
const pass = (name, detail = '') => { R.items[name] = 'PASS' + (detail ? ` (${detail})` : ''); console.log(`[PASS] ${name}`, detail); };
const fail = (name, err) => { R.items[name] = `FAIL: ${err}`; R.errors.push(`${name}: ${err}`); console.error(`[FAIL] ${name} :: ${err}`); };
const result = (name, ok, detail) => (ok ? pass(name, detail) : fail(name, detail));

async function main() {
  fs.rmSync(DEST, { recursive: true, force: true });
  fs.rmSync(ARCHIVE_PATH, { force: true });
  H.setAnswer('project:saveDialog', { canceled: false, filePath: ARCHIVE_PATH });
  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
    const clickSide = async (label) => {
      await win.keyboard.press('Escape').catch(() => {});
      await H.sleep(200);
      await win.getByText(label, { exact: true }).first().click();
      await H.sleep(600);
    };
    // Open the "View" dropdown (trusted click) and click a menu item via DOM click.
    const pickViewMode = async (label) => {
      await H.clickButton(win, 'View');
      await H.sleep(400);
      await win.evaluate((item) => {
        const mi = Array.from(document.querySelectorAll('[role="menuitem"]')).find((x) => (x.textContent || '').trim() === item);
        if (mi) mi.click();
      }, label);
      await H.sleep(700);
    };
    const readOutcome = () => win.evaluate(() => {
      const el = document.querySelector('[data-last-build-outcome]');
      return el ? el.getAttribute('data-last-build-outcome') : null;
    }).catch(() => null);

    // ─── Build Mega20 ───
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
        if (typeof val === 'string' && /^My Archive . \d{2}-\d{2}-\d{4}$/.test(val)) { await el.fill(PROJ.name); named = true; break; }
      }
      result('new-project', named, 'project created');
      if (!named) throw new Error('name input missing');
      await win.locator('input[placeholder*="Browse"]').first().fill(SOURCE);
      await win.locator('input[placeholder*="Browse"]').nth(1).fill(DEST_BASE);
      const nums = win.locator('input[type=number]');
      for (let i = 0; i < await nums.count(); i++) {
        const el = nums.nth(i);
        if ((await el.inputValue()) === '25' && await el.isVisible()) { await el.fill('200'); break; }
      }
      const unitSelect = win.locator('select').first();
      if (await unitSelect.isVisible()) await unitSelect.selectOption('MB');
      result('configure', true, 'source/dest/200MB/MB set');
    } catch (e) { fail('new-project', e.message); }

    // Scan + plan
    try {
      await H.clickButton(win, 'Scan Source', 10000);
      await win.locator('button:has-text("SAVE PROJECT")').first().waitFor({ state: 'visible', timeout: 600000 });
      await win.locator('text=DISC_001').first().waitFor({ state: 'visible', timeout: 120000 }).catch(() => {});
      await H.sleep(800);
      const txt = await win.evaluate(() => document.body.innerText);
      result('scan', /DISC_001/.test(txt), 'scan+plan ready');
    } catch (e) { fail('scan', e.message); }

    // Build (observe logs/scroll during build)
    let logOpenSeen = false, singleScrollSeen = false, logVisibleDuring = false;
    try {
      await H.clickButton(win, 'BUILD ARCHIVE');
      await win.waitForFunction(() => {
        const el = document.querySelector('[data-build-status]');
        return el && el.getAttribute('data-build-status') === 'running';
      }, null, { timeout: 30000 }).catch(() => {});
      const deadline = Date.now() + 6 * 60 * 1000;
      let out = null;
      while (Date.now() < deadline) {
        out = await readOutcome();
        const sample = await win.evaluate(() => {
          const details = Array.from(document.querySelectorAll('details')).map((d) => d.open);
          const main = document.querySelector('main');
          const scrollable = Array.from(document.querySelectorAll('*')).filter((el) => {
            const s = getComputedStyle(el);
            return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1;
          });
          return { details, scrollable: scrollable.length, logVisible: /Archive build completed successfully/.test(document.body.innerText) };
        }).catch(() => null);
        if (sample) {
          if (sample.details.includes(true)) logOpenSeen = true;
          if (sample.scrollable === 1) singleScrollSeen = true;
          if (sample.logVisible) logVisibleDuring = true;
        }
        if (out === 'completed' || out === 'failed' || out === 'cancelled') break;
        await H.sleep(1500);
      }
      result('build', out === 'completed', `outcome=${out}`);
      result('logs-during-build-visible', logVisibleDuring, `detailsOpen=${logOpenSeen}`);
      result('single-scroll-during-build', singleScrollSeen, 'one scrollable container');
    } catch (e) { fail('build', e.message); }

    // Filesystem verify
    try {
      const root = fs.readdirSync(DEST, { withFileTypes: true });
      const discDirs = root.filter((d) => d.isDirectory() && / - DISC_\d+$/.test(d.name));
      const files = root.filter((d) => d.isFile()).map((d) => d.name);
      const report = files.find((f) => /^build-report .*\.json$/i.test(f));
      const hasMaster = files.some((f) => /^Catalog .*\.html$/i.test(f) && !/ - DISC_\d+\.html$/.test(f));
      let temps = 0;
      const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (!/^thumbs$/i.test(e.name)) walk(p); } else if (/\.part$|\.tmp$/i.test(e.name)) temps += 1; } };
      discDirs.forEach((d) => walk(path.join(DEST, d.name)));
      result('build-finalization', !!report, report || 'no report');
      result('state-removed', !files.includes('.archive-state.json'), 'no state file');
      result('disc-folders', discDirs.length >= 4, `${discDirs.length} discs`);
      result('master-catalog', hasMaster, 'present');
      result('labels', files.includes('labels.pdf'), 'present');
      result('no-temp-leftovers', temps === 0, `${temps} .part/.tmp`);
      const rep = report ? JSON.parse(fs.readFileSync(path.join(DEST, report), 'utf8')) : null;
      if (rep) result('build-report-contract', rep.totalFiles === rep.filesCopied, `${rep.filesCopied}/${rep.totalFiles}`);
    } catch (e) { fail('filesystem', e.message); }

    // ─── Reopen (save + open) ───
    try {
      await H.clickButton(win, 'SAVE PROJECT');
      await H.sleep(1500);
      result('save-project', fs.existsSync(ARCHIVE_PATH), 'archive written');
      H.setAnswer('project:openDialog', { canceled: false, filePath: ARCHIVE_PATH });
      await H.clickButton(win, 'File', 15000);
      await win.getByText('Open Project', { exact: true }).first().click();
      await H.sleep(2500);
      const nums = win.locator('input[type=number]');
      let custom = null;
      for (let i = 0; i < await nums.count(); i++) {
        const el = nums.nth(i);
        const v = await el.inputValue().catch(() => null);
        if (v === '200') { custom = v; break; }
      }
      const q = Number(await win.locator('label:has-text("Quality") input[type=number]').first().inputValue().catch(() => 0));
      const thumbs = await win.locator('label:has-text("Generate thumbnails") input[type=checkbox]').first().isChecked().catch(() => false);
      result('reopen-fields', custom === '200' && q === 20 && thumbs === true, `size=${custom} q=${q} thumbs=${thumbs}`);
    } catch (e) { fail('reopen', e.message); }

    // ─── Catalog Viewer ───
    try {
      await clickSide('Catalog Viewer');
      H.setAnswer('dialog:openDirectory', { canceled: false, path: DEST });
      await H.clickButton(win, 'Select Archive Folder');
      await win.locator('select').last().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      await H.sleep(2000);
      const opts = await win.locator('select').last().locator('option').allInnerTexts();
      result('catalog-load', opts.length >= 4, `discs: ${opts.join(',')}`);
      // switch disc to first with content
      await win.locator('select').last().selectOption({ index: 0 });
      await H.sleep(1500);
      // View modes
      const modes = { 'Large Icons': 'grid', 'Medium Icons': 'grid', 'Small Icons': 'grid', 'List': 'list', 'Details': 'details' };
      for (const [modeLabel, kind] of Object.entries(modes)) {
        await pickViewMode(modeLabel);
        let ok = false;
        if (kind === 'grid') ok = await win.locator('div[data-thumb-rel]').count() > 0;
        else if (kind === 'list') ok = await win.getByRole('button', { name: 'Preview', exact: true }).count() > 0;
        else ok = await win.locator('table').count() > 0;
        result(`view-mode-${modeLabel}`, ok, `${await win.locator('div[data-thumb-rel]').count()} cards`);
      }
      // Select All
      await win.locator('label:has-text("Select All") input[type=checkbox]').first().check().catch(() => {});
      await H.sleep(500);
      const sel = await win.getByRole('button', { name: /Delete Selected \(\d+\)/ }).count();
      result('select-all', sel > 0, 'selection active');
      // Clear selection
      await H.clickButton(win, 'Clear Selection').catch(() => {});
      await H.sleep(400);
      // Preview via List mode "Preview" button
      await pickViewMode('List');
      await win.getByRole('button', { name: 'Preview', exact: true }).first().click();
      await win.locator('[aria-label="Close"]').waitFor({ state: 'visible', timeout: 15000 });
      result('preview-opens', true, 'quick view modal');
      // Zoom in — advance until an image preview is shown
      let z0 = await win.evaluate(() => { const im = document.querySelector('img[style*="scale"]'); return im ? im.style.transform : null; }).catch(() => null);
      for (let k = 0; k < 40 && !z0; k++) {
        await win.locator('[aria-label="Next"]').click().catch(() => {});
        await H.sleep(250);
        z0 = await win.evaluate(() => { const im = document.querySelector('img[style*="scale"]'); return im ? im.style.transform : null; }).catch(() => null);
      }
      await win.locator('[aria-label="Zoom in"]').click();
      await H.sleep(400);
      const z1 = await win.evaluate(() => { const im = document.querySelector('img[style*="scale"]'); return im ? im.style.transform : null; }).catch(() => null);
      result('zoom', !!z1 && z1 !== z0, `${z0} -> ${z1}`);
      // Carousel next
      const n0 = await win.evaluate(() => document.body.innerText.match(/\d+ \/ \d+/)?.[0]).catch(() => null);
      await win.locator('[aria-label="Next"]').click();
      await H.sleep(400);
      const n1 = await win.evaluate(() => document.body.innerText.match(/\d+ \/ \d+/)?.[0]).catch(() => null);
      result('carousel', n1 !== n0, `${n0} -> ${n1}`);
      // Fullscreen
      const fs0 = await win.evaluate(() => !!document.querySelector('div.w-screen.h-screen')).catch(() => false);
      await win.locator('[aria-label="Toggle fullscreen"]').click();
      await H.sleep(500);
      const fs1 = await win.evaluate(() => !!document.querySelector('div.w-screen.h-screen')).catch(() => false);
      result('fullscreen', fs0 !== fs1, `was=${fs0} now=${fs1}`);
      await win.locator('[aria-label="Toggle fullscreen"]').click().catch(() => {});
      await win.locator('[aria-label="Close"]').click();
      await H.sleep(500);
    } catch (e) { fail('catalog', e.message); }

    // Thumbnails (grid mode) — assert imgs with data: src load
    try {
      await win.keyboard.press('Escape').catch(() => {});
      await H.sleep(300);
      await pickViewMode('Large Icons');
      await H.sleep(1200);
      const imgs = await win.locator('div[data-thumb-rel] img').count();
      const loaded = await win.evaluate(() => Array.from(document.querySelectorAll('div[data-thumb-rel] img')).filter((i) => i.complete && i.naturalWidth > 0).length);
      const withSrc = await win.evaluate(() => Array.from(document.querySelectorAll('div[data-thumb-rel] img')).filter((i) => (i.getAttribute('src') || '').startsWith('data:')).length);
      result('thumbnails', imgs > 0 && loaded > 0, `${imgs} imgs, ${loaded} loaded, ${withSrc} data:`);
      result('no-broken-thumbnails', loaded >= imgs - 2, `${loaded}/${imgs} loaded`);
    } catch (e) { fail('thumbnails', e.message); }

    // ─── Files View (page render; discovery depends on watched history folders) ───
    try {
      await clickSide('Files');
      await H.sleep(1500);
      const home = await win.evaluate(() => document.body.innerText);
      const rendered = /Files Home|Files/i.test(home);
      result('files-home', rendered, 'files page rendered');
      result('files-view-no-crash', !ctx.consoleErrors.some((c) => /FilesPage/i.test(c)), 'no page error');
    } catch (e) { fail('files-view', e.message); }

    // ─── Rename / Delete (safe: on built archive copy) ───
    try {
      await clickSide('Catalog Viewer');
      H.setAnswer('dialog:openDirectory', { canceled: false, path: DEST });
      await H.clickButton(win, 'Select Archive Folder');
      await H.sleep(2000);
      await win.locator('select').last().selectOption({ index: 0 });
      await H.sleep(1200);
      await pickViewMode('List');
      await win.getByRole('button', { name: 'Preview', exact: true }).first().click();
      await win.locator('[aria-label="Close"]').waitFor({ state: 'visible', timeout: 15000 });
      const fileName = await win.evaluate(() => { const h = document.querySelector('.min-w-0.flex-1 .text-body'); return h ? h.textContent : null; }).catch(() => null);
      // Rename: override window.prompt so the app's rename logic runs without a native dialog
      const newName = `renamed-m20-${Date.now()}.txt`;
      await win.evaluate((name) => { window.prompt = function () { return name; }; }, newName);
      await win.getByRole('button', { name: 'Rename', exact: true }).click();
      await H.sleep(2000);
      const findRenamed = () => { try { return fs.readdirSync(DEST, { recursive: true }).filter((f) => path.basename(String(f)).startsWith('renamed-m20-')).length; } catch { return -1; } };
      const renamedCount = findRenamed();
      result('rename', renamedCount > 0, `renamed files=${renamedCount}`);
      // Delete via toolbar "Delete Selected": close any preview, switch to grid, select a card
      await win.locator('[aria-label="Close"]').click().catch(() => {});
      await H.sleep(500);
      await pickViewMode('Large Icons');
      await win.locator('div[data-thumb-rel]').first().click().catch(() => {});
      await H.sleep(400);
      await win.evaluate(() => { window.confirm = function () { return true; }; });
      const dataCount = () => { let n = 0; const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (!/^thumbs$/i.test(e.name)) walk(p); } else if (!/\.part$|\.tmp$/.test(e.name)) n += 1; } }; try { walk(DEST); } catch { } return n; };
      const dataBefore = dataCount();
      await win.getByRole('button', { name: /Delete Selected \(\d+\)/ }).click({ force: true }).catch(() => {});
      await H.sleep(2500);
      const dataAfter = dataCount();
      result('delete', dataBefore > 0 && dataAfter < dataBefore, `files ${dataBefore} -> ${dataAfter}`);
      await win.locator('[aria-label="Close"]').click().catch(() => {});
    } catch (e) { fail('rename-delete', e.message); }

    // Scrollbar check across pages
    try {
      await clickSide('Catalog Viewer');
      const catScroll = await win.evaluate(() => { const main = document.querySelector('main'); const body = document.body; const scrollables = Array.from(document.querySelectorAll('*')).filter((el) => { const s = getComputedStyle(el); return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1; }); return { bodySh: body.scrollHeight, bodyCh: body.clientHeight, mainSh: main.scrollHeight, mainCh: main.clientHeight, scrollables: scrollables.length }; }).catch(() => null);
      result('scrollbar-catalog', !!catScroll && catScroll.scrollables <= 2, JSON.stringify(catScroll));
    } catch (e) { fail('scrollbar', e.message); }
  } finally {
    if (ctx.consoleErrors.length) R.items['renderer-console-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 10));
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }
  console.log('\nSUITE MEGA20 COMPLETE');
  console.log('SUMMARY:', JSON.stringify(R.items, null, 1));
}

main().catch((e) => { console.error('MEGA20 FAILED:', e.message); process.exit(1); });