// MEGA BATCH 47 — Workspace Scan job continuity (real Windows Electron E2E).
// Demonstrates the user journey: START scan → observe running → NAVIGATE AWAY →
// scan continues (app-level job) → RETURN → reconnect/restore → verify NO second
// scan was started → explicit cancellation is preserved and never resurrected.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm47-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `src-${RUN}`);   // small multi-file fixture
const D2 = path.join(FX, `big-${RUN}`);   // larger fixture for a cancellable run
const SETTINGS = path.join(E2E_DIR, 'm47-settings.json');
const JOBSTATE = path.join(E2E_DIR, 'm47-job-state.json');
const SCANHIST = path.join(E2E_DIR, 'm47-scan-history.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }
function scanHistoryEntries() { try { const j = JSON.parse(fs.readFileSync(SCANHIST, 'utf8')); return Array.isArray(j.entries) ? j.entries : []; } catch { return []; } }

async function main() {
  const R = { suite: 'm47-workspace-scan', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  const listJobs = async () => {
    try {
      const r = await win.evaluate(() => window.archiveMaster.listJobs());
      return r.ok ? r.jobs || [] : [];
    } catch { return []; }
  };

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  for (let i = 0; i < 500; i += 1) write(path.join(D1, `f${i}.txt`), `content-${i}`);
  for (let i = 0; i < 2000; i += 1) write(path.join(D2, `b${i}.bin`), 'B');

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    // App opens on the Workspace page. Fresh launch → no jobs.
    await H.sleep(1200);
    let txt = await body();
    result('m47-fresh-no-jobs', (await listJobs()).filter((j) => j.type === 'workspace-scan').length === 0, 'no workspace-scan jobs on fresh launch');

    // Fill the source folder and start the scan.
    await win.getByPlaceholder('Browse or type a folder path').first().fill(D1);
    await H.sleep(300);
    await H.clickButton(win, 'SCAN SOURCE');
    // Observe the scan running (poll; the 500-file scan takes a moment).
    const running = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 4000) {
        const t = document.body.innerText;
        if (/Scanning Source/i.test(t) || /files, \d+ folders/.test(t)) return true;
        if (/Scan complete/i.test(t)) return false; // finished too fast to observe
        await new Promise((r) => setTimeout(r, 50));
      }
      return false;
    });
    result('m47-scan-running', running, 'scan observed running');

    // Navigate away mid-scan (Files page) — the app-level job must continue.
    await win.locator('nav[aria-label="Main"] button:has-text("Files")').first().click({ timeout: 20000 });
    await H.sleep(1200);
    // Return to Workspace → reconnected / completed.
    await win.locator('nav[aria-label="Main"] button:has-text("Workspace")').first().click({ timeout: 20000 });
    const done = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 8000) {
        const t = document.body.innerText;
        if (/files indexed/i.test(t)) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    });
    result('m47-reconnect-complete', done, 'returned → scan completed and result visible');

    // Exactly ONE workspace-scan job (no duplicate scan started).
    const wsJobs = (await listJobs()).filter((j) => j.type === 'workspace-scan');
    result('m47-one-job', wsJobs.length === 1, `exactly one workspace-scan job (got ${wsJobs.length})`);
    result('m47-job-completed', wsJobs[0] && wsJobs[0].status === 'completed', `job status completed (${wsJobs[0] && wsJobs[0].status})`);
    result('m47-job-meta-scanId', wsJobs[0] && !!wsJobs[0].meta && !!wsJobs[0].meta.scanId, 'job carries meta.scanId for reconnection');
    result('m47-history-record', scanHistoryEntries().some((e) => e.type === 'workspace-scan' && e.status === 'completed'), 'workspace-scan persisted in scan history');

    // Explicit cancellation: start a larger (2000-file) scan and cancel it.
    await win.getByPlaceholder('Browse or type a folder path').first().fill(D2);
    await H.sleep(200);
    await H.clickButton(win, 'SCAN SOURCE');
    const cancelShown = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 5000) {
        const t = document.body.innerText;
        if (/Cancel Scan/i.test(t)) return true;
        if (/Scan complete/i.test(t)) return false;
        await new Promise((r) => setTimeout(r, 50));
      }
      return false;
    });
    result('m47-cancel-visible', cancelShown, 'Cancel Scan button visible while running');
    await H.clickButton(win, 'Cancel Scan');
    // Cancellation reflected: the running state is cleared (idle SCAN SOURCE again).
    const canceled = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 6000) {
        const t = document.body.innerText;
        if (!/Scanning Source/i.test(t) && !/Cancel Scan/i.test(t) && /SCAN SOURCE/i.test(t)) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    });
    result('m47-canceled', canceled, 'explicit cancel reflected (running state cleared)');
    const wsAfter = (await listJobs()).filter((j) => j.type === 'workspace-scan');
    const cancelledJob = wsAfter.find((j) => j.status === 'cancelled');
    result('m47-cancelled-job', !!cancelledJob, 'a cancelled workspace-scan job exists');
    result('m47-cancelled-history', scanHistoryEntries().some((e) => e.type === 'workspace-scan' && e.status === 'cancelled'), 'cancelled scan persisted in history');

    // Cancelled job is NOT resurrected by navigation.
    await win.locator('nav[aria-label="Main"] button:has-text("Files")').first().click({ timeout: 20000 });
    await H.sleep(800);
    await win.locator('nav[aria-label="Main"] button:has-text("Workspace")').first().click({ timeout: 20000 });
    await H.sleep(1200);
    txt = await body();
    result('m47-not-resurrected', /SCAN SOURCE/i.test(txt) && !/Scanning Source/i.test(txt), 'cancelled scan is not resurrected after navigation');

    result('no-crash', (await body()).includes('Workspace'), 'page responsive');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  console.log('M47-WORKSPACE-SCAN COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });