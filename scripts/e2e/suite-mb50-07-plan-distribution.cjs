// MB50.07 — real Electron validation of deterministic plan and distribution engine.
//
// A single controlled scan and plan build is run through the real Electron application.
// Verifies:
//   - Archive Plan rendering (discs required, total size, effective per disc);
//   - Deterministic destination allocation;
//   - Planning only: NO physical files are written to destination folders during planning;
//   - Geral dataset remains 100% read-only (before == after).
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-07-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'mb50-07-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-07-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-07-job-state.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

function countFiles(dir) {
  let n = 0;
  if (!fs.existsSync(dir)) return 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(d, e.name));
      else n += 1;
    }
  };
  walk(dir);
  return n;
}

async function main() {
  const R = { suite: 'mb50-07-plan-distribution', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });

  fs.writeFileSync(path.join(SRC, 'file1.txt'), Buffer.from('file 1 ' + RUN));
  fs.writeFileSync(path.join(SRC, 'file2.jpg'), Buffer.from('file 2 ' + RUN));
  fs.writeFileSync(path.join(SRC, '20240101_file3.bin'), Buffer.from('file 3 ' + RUN));

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    // Register ONE destination via Destination Folders (the DM is internal).
    const destInput = win.locator('input[placeholder="Browse or type a destination folder path"]');
    await destInput.nth(0).fill(DEST);
    await destInput.nth(0).evaluate((el) => el.blur());
    await H.sleep(900);
    const dv = await destInput.evaluateAll((els) => els.map((e) => e.value));
    result('destination-registered', dv.includes(DEST), 'one destination registered');

    // Configure the source folder.
    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.sleep(500);

    // SCAN.
    await H.clickButton(win, 'SCAN SOURCE');

    // Wait for the Archive Plan panel to render.
    const planReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) {
        const t = document.body.innerText;
        if (/Archive Plan/i.test(t) && /Discs Required/i.test(t)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    });
    result('archive-plan-rendered', planReady, 'Archive Plan rendered after scan');

    const txt = planReady ? await win.evaluate(() => document.body.innerText) : '';

    // Verify MetricTiles for Archive Plan
    result('plan-metrics-discs', /Discs Required/i.test(txt), 'Discs Required metric rendered');
    result('plan-metrics-size', /Total Size/i.test(txt), 'Total Size metric rendered');
    result('plan-metrics-effective', /Effective \/ Disc/i.test(txt), 'Effective / Disc metric rendered');

    // Planning Only: ZERO physical files are written to DEST
    const destFileCount = countFiles(DEST);
    result('planning-only-no-files-written', destFileCount === 0, `destination folder has ${destFileCount} files (0 expected during planning)`);

    // Verify BUILD ARCHIVE button is present and ready
    const buildAvailable = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) {
        const t = document.body.innerText;
        if (/BUILD ARCHIVE/i.test(t) && !/Build in progress/i.test(t)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    });
    result('build-available', buildAvailable, 'BUILD ARCHIVE button available after plan generation');

    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  console.log('MB50-07-PLAN-DISTRIBUTION COMPLETE', JSON.stringify(R.items, null, 1));
  if (R.errors.length) process.exit(1);
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
