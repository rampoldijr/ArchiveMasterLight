// MB50.06 — real Electron validation of deterministic capacity analysis.
//
// A single controlled scan is run through the real application. The source holds
// a "large" file (larger than the simulated per-destination usable capacity) plus
// several normal files. The destination's capacity is SIMULATED small
// (ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES) so the MB50.06 capacity analysis
// panel reports, deterministically:
//   - per-destination usable capacity + status (Safety Margin applied ONCE);
//   - aggregate capacity status INSUFFICIENT (the project exceeds usable);
//   - the "Distribution: MB50.07" marker — i.e. aggregate-sufficient is
//     distinguished from distribution-feasible (feasibility is MB50.07, not here);
//   - CASE B (file > destination usable) and CASE C (project > current
//     destination) warnings, which are CONDITIONS and NOT an automatic block.
//
// Capacity analysis is observational: it never prevents the scan from completing
// and never blocks BUILD ARCHIVE (no false project block). Geral is never touched;
// the suite asserts BEFORE == AFTER.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-06-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'mb50-06-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-06-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-06-job-state.json');

// Simulated destination capacity: 1 MiB. After the 5% Safety Margin the usable
// capacity is ~996 KiB — smaller than the big file (2 MiB) and smaller than the
// whole project, so CASE B, CASE C and aggregate-INSUFFICIENT all hold.
const SIM_CAP = 1 * 1024 * 1024;
const BIG_FILE_BYTES = 2 * 1024 * 1024;

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;
process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(SIM_CAP);

function countFiles(dir) {
  let n = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } };
  walk(dir);
  return n;
}

async function main() {
  const R = { suite: 'mb50-06-capacity-analysis', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });

  // A "large" file (2 MiB — larger than the simulated usable ~996 KiB) plus
  // several normal files, so the whole project (~2.1+ MiB) also exceeds usable.
  const big = Buffer.alloc(BIG_FILE_BYTES);
  for (let i = 0; i < big.length; i += 4096) big[i] = i % 251;
  fs.writeFileSync(path.join(SRC, 'big.bin'), big);
  fs.writeFileSync(path.join(SRC, 'small1.txt'), Buffer.from('small one ' + RUN));
  fs.writeFileSync(path.join(SRC, 'small2.txt'), Buffer.from('small two ' + RUN));
  fs.writeFileSync(path.join(SRC, '20260101_120000.bin'), Buffer.from('dated ' + RUN));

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

    // Wait for the MB50.06 Capacity Analysis panel to render.
    const panelReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) {
        const t = document.body.innerText;
        if (/Capacity Analysis/.test(t) && /Distribution:\s*MB50\.07/.test(t)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    });
    result('capacity-analysis-panel-ready', panelReady, 'Capacity Analysis panel rendered after scan');

    const txt = panelReady ? await win.evaluate(() => document.body.innerText) : '';

    // Per-destination usable + status (Safety Margin applied once) row present.
    result('per-destination-row', /usable ·\s*VALID/.test(txt), 'per-destination usable capacity + VALID status row');
    // Aggregate status INSUFFICIENT (project > usable), distinguishing from
    // distribution feasibility which is owned by MB50.07.
    result('aggregate-insufficient', /Aggregate:\s*INSUFFICIENT/.test(txt), 'aggregate status INSUFFICIENT (project > usable)');
    result('distribution-owner-mb5007', /Distribution:\s*MB50\.07/.test(txt), 'distribution feasibility explicitly owned by MB50.07');
    // CASE B — file larger than destination usable capacity (cannot be stored
    // as a single file). It is a warning, NOT an automatic block.
    result('caseB-warning', /larger than the destination.s usable capacity/.test(txt), 'CASE B warning (file > destination usable)');
    // CASE C — project larger than the current destination; a distribution
    // condition, NOT project failure.
    result('caseC-warning', /larger than the current destination/.test(txt), 'CASE C warning (project > current destination)');
    // The capacity preview insufficiency (MB50.03) is also surfaced.
    result('capacity-preview-warning', /insufficient|do not have enough space/i.test(txt), 'MB50.03 capacity-preview warning present');

    // NO FALSE PROJECT BLOCK: capacity analysis is observational — the scan
    // completes and BUILD ARCHIVE remains available.
    const buildAvailable = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) {
        const t = document.body.innerText;
        if (/BUILD ARCHIVE/i.test(t) && !/Build in progress/i.test(t)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    });
    result('no-false-project-block', buildAvailable, 'BUILD ARCHIVE still available despite insufficiency (observational only)');

    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  delete process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;

  console.log('MB50-06-CAPACITY-ANALYSIS COMPLETE', JSON.stringify(R.items, null, 1));
  if (R.errors.length) process.exit(1);
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
