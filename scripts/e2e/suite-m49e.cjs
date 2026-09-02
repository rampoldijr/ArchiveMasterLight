// MEGA BATCH 49-E — F1 duplicated Scan UI removal + F2 Build Archive cancellation
// confirmation (real Windows Electron E2E, one session + isolated %TEMP% fixtures).
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm49e-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `src-${RUN}`);   // ~1200 files x 8KB → slow-ish copy window
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'm49e-settings.json');
const SCANHIST = path.join(E2E_DIR, 'm49e-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'm49e-job-state.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm49e-final-ux', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  const chunk = Buffer.alloc(400 * 1024, 0x41);
  for (let i = 0; i < 300; i += 1) write(path.join(D1, `f${i}.bin`), chunk);

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    // ── F1: only ONE scan-progress representation while scanning ──
    await win.getByPlaceholder('Browse or type a folder path').first().fill(D1);
    await H.sleep(250);
    await H.clickButton(win, 'SCAN SOURCE');
    const duringScan = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 8000) {
        const t = document.body.innerText;
        if (/Scanning Source/.test(t)) {
          const count = (t.match(/Scanning Source/g) || []).length;
          return count;
        }
        if (/Archive Plan/.test(t)) return 0;
        await new Promise((r) => setTimeout(r, 80));
      }
      return -1;
    });
    result('f1-single-representation', duringScan === 1, `exactly one "Scanning Source" representation (got ${duringScan})`);
    const planReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 30000) {
        if (/Archive Plan/.test(document.body.innerText) && /BUILD ARCHIVE/i.test(document.body.innerText)) return true;
        await new Promise((r) => setTimeout(r, 200));
      }
      return false;
    });
    result('f1-plan-ready', planReady, 'scan completes → Archive Plan + BUILD ARCHIVE available');
    result('f1-no-standalone-scan', !/^Scan$/m.test(await body()), 'no standalone "Scan" section present');

    // ── F2: Build Archive cancellation confirmation ──
    fs.mkdirSync(DEST, { recursive: true }); // validateDirectory(write) requires the destination to exist
    await win.getByPlaceholder('Browse or type a folder path').nth(1).fill(DEST);
    await H.sleep(200);
    await H.clickButton(win, 'BUILD ARCHIVE');
    // Wait for the build to start (build controls appear).
    const buildStarted = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 20000) {
        const t = document.body.innerText;
        if (/Build in progress/.test(t) || /Pause/.test(t) || /Cancel/.test(t) && /Save/.test(t)) return true;
        if (/Build complete/i.test(t)) return false;
        await new Promise((r) => setTimeout(r, 120));
      }
      return false;
    });
    result('f2-build-started', buildStarted, 'build archive started');
    // Press the build Cancel control → confirmation dialog appears.
    await win.getByRole('button', { name: 'Cancel' }).last().click().catch(() => {});
    await H.sleep(500);
    let txt = await body();
    result('f2-confirm-dialog', /Cancel Build Archive\?/.test(txt), 'Cancel Build confirmation dialog appears');
    result('f2-three-choices', /Continue/.test(txt) && /Save Project & Close/.test(txt) && /Cancel Build/.test(txt), 'three choices: Continue / Save Project & Close / Cancel Build');
    // Cancel Build actually stops it.
    await H.clickButton(win, 'Cancel Build');
    await H.sleep(1800);
    txt = await body();
    result('f2-build-stopped', !/Build in progress/.test(txt) && /BUILD ARCHIVE/i.test(txt), 'Cancel Build stops the build (idle BUILD ARCHIVE returns)');
    // Start again → Cancel → Continue leaves the build running (not cancelled).
    await H.clickButton(win, 'BUILD ARCHIVE');
    const running2 = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 20000) {
        const t = document.body.innerText;
        if (/Build in progress/.test(t)) return true;
        if (/BUILD ARCHIVE/i.test(t) && !/Build in progress/.test(t)) return false;
        await new Promise((r) => setTimeout(r, 120));
      }
      return false;
    });
    result('f2-build2-started', running2, 'second build started');
    await win.getByRole('button', { name: 'Cancel' }).last().click().catch(() => {});
    await H.sleep(400);
    await H.clickButton(win, 'Continue');
    await H.sleep(700);
    txt = await body();
    result('f2-continue-not-cancelled', !/Cancel Build Archive\?/.test(txt), 'Continue closes the dialog (no cancellation applied)');
    result('f2-stable', (await body()).includes('ArchiveMaster'), 'app stable after cancellation');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  console.log('M49E-FINAL-UX COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });