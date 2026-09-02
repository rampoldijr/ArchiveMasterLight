// MEGA 24 — Full Windows live E2E audit: build + stepper phase sync + logs/scroll.
// Records the exact stepper evolution during a real build and validates logs
// accessibility through the single scroll container (no double scrollbar).
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { SOURCE, DEST_BASE } = require('./config.cjs');

const NAME = 'Mega24';
const OUT = path.join(DEST_BASE, NAME);
const STATE = path.join(OUT, '.archive-state.json');

async function main() {
  const R = { suite: 'm24', items: {}, timeline: [], errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.rmSync(path.join(DEST_BASE, `${NAME}.archive`), { force: true });
  H.setAnswer('project:saveDialog', { canceled: false, filePath: path.join(DEST_BASE, `${NAME}.archive`) });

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
    result('configure', true, 'source/dest/200MB/MB');
    await H.clickButton(win, 'SCAN SOURCE', 10000);
    await win.locator('button:has-text("SAVE PROJECT")').first().waitFor({ state: 'visible', timeout: 600000 });
    await win.locator('text=DISC_001').first().waitFor({ state: 'visible', timeout: 120000 }).catch(() => {});
    const planText = await win.evaluate(() => document.body.innerText).catch(() => '');
    const discs = [...new Set([...planText.matchAll(/DISC_(\d+)/g)].map((m) => `DISC_${m[1]}`))];
    result('scan-plan', discs.length >= 4, `scan+plan, ${discs.length} discs`);

    // ─── BUILD with detailed sampling ───
    await H.clickButton(win, 'BUILD ARCHIVE');
    await win.waitForFunction(() => { const el = document.querySelector('[data-build-status]'); return el && el.getAttribute('data-build-status') === 'running'; }, null, { timeout: 30000 }).catch(() => {});
    const phasesSeen = new Set();
    let logsAutoOpen = false;
    let singleScrollSeen = false;
    let logsReached = false;
    let activeCopy = false;
    const deadline = Date.now() + 6 * 60 * 1000;
    let out = null;
    while (Date.now() < deadline) {
      out = await win.evaluate(() => { const el = document.querySelector('[data-last-build-outcome]'); return el ? el.getAttribute('data-last-build-outcome') : null; }).catch(() => null);
      const s = await win.evaluate(() => {
        const main = document.querySelector('main');
        const details = Array.from(document.querySelectorAll('details')).map((d) => d.open);
        const scrollables = Array.from(document.querySelectorAll('*')).filter((el) => { const st = getComputedStyle(el); return (st.overflowY === 'auto' || st.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1; });
        const segs = Array.from(document.querySelectorAll('main div[title]'));
        const active = segs.find((x) => (x.className || '').includes('animate-pulse'));
        const stepMatch = /Current Step\n([^\n]+)/.exec(document.body.innerText);
        const logsVis = /Archive build completed successfully/.test(document.body.innerText);
        return {
          step: stepMatch ? stepMatch[1] : null,
          activeSeg: active ? active.getAttribute('title') : null,
          detailsOpen: details,
          scrollable: scrollables.length,
          scrollTop: main ? Math.round(main.scrollTop) : null,
          scrollH: main ? main.scrollHeight : null,
          scrollC: main ? main.clientHeight : null,
          logsVis,
        };
      }).catch(() => null);
      if (s) {
        if (s.step) phasesSeen.add(s.step);
        if (s.detailsOpen.includes(true)) logsAutoOpen = true;
        if (s.scrollable === 1) singleScrollSeen = true;
        if (s.scrollTop !== null && s.scrollH !== null && s.scrollTop >= s.scrollH - s.scrollC - 8) logsReached = true;
        if (s.step === 'Copying files') { activeCopy = true; if (s.activeSeg === 'Copy Files') R.items['stepper-copy-active'] = 'PASS'; }
        if (s.step === 'Generating catalog' && s.activeSeg === 'Generate Catalog') R.items['stepper-catalog-active'] = 'PASS';
        R.timeline.push({ t: Math.round((Date.now() - (Date.now() - 0)) / 1000), step: s.step, activeSeg: s.activeSeg, logOpen: s.detailsOpen.join(','), scrollables: s.scrollable });
      }
      if (out === 'completed' || out === 'failed' || out === 'cancelled') break;
      await H.sleep(1200);
    }
    result('build', out === 'completed', `outcome=${out}`);
    // stepper: every recorded step should have a matching active segment (when running)
    const mismatches = R.timeline.filter((t) => t.step && t.step !== 'Complete' && t.step !== 'Canceled' && t.activeSeg === null);
    result('stepper-sync-all-phases', mismatches.length === 0, `phases seen: ${[...phasesSeen].join(' | ')}`);
    result('logs-auto-open', logsAutoOpen, 'Logs details opened automatically');
    result('single-scroll-container', singleScrollSeen, 'one scrollable container during build');
    result('logs-reached-by-scroll', logsReached, 'page scrolled to logs area');
    result('last-log-visible', (await win.evaluate(() => /Archive build completed successfully/.test(document.body.innerText)).catch(() => false)), 'completion log visible');

    // filesystem
    const root = fs.readdirSync(OUT, { withFileTypes: true });
    const files = root.filter((d) => d.isFile()).map((d) => d.name);
    const discDirs = root.filter((d) => d.isDirectory() && / - DISC_\d+$/.test(d.name));
    const report = files.find((f) => /^build-report .*\.json$/i.test(f));
    result('build-report', !!report, report || 'missing');
    result('labels', files.includes('labels.pdf'), 'present');
    result('master-catalog', files.some((f) => /^Catalog .*\.html$/i.test(f) && !/ - DISC_\d+\.html$/.test(f)), 'present');
    result('state-removed', !files.includes('.archive-state.json'), 'removed');
    let temps = 0, dataFiles = 0;
    const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (!/^thumbs$/i.test(e.name)) walk(p); } else if (/\.part$|\.tmp$/.test(e.name)) temps += 1; else if (!/^Catalog /.test(e.name)) dataFiles += 1; } };
    discDirs.forEach((d) => walk(path.join(OUT, d.name)));
    const rep = report ? JSON.parse(fs.readFileSync(path.join(OUT, report), 'utf8')) : null;
    result('physical-files-match', rep ? dataFiles === rep.totalFiles : false, `physical=${dataFiles} report=${rep?.totalFiles}`);
    result('no-temp-leftovers', temps === 0, `${temps} .part/.tmp`);
    result('disc-folders', discDirs.length >= 4, `${discDirs.length} discs`);
  } finally {
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 6));
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }
  console.log('M24 COMPLETE', JSON.stringify(R.items, null, 1));
  console.log('TIMELINE', JSON.stringify(R.timeline));
}
main().catch((e) => { console.error('M24 FAILED:', e.message); process.exit(1); });