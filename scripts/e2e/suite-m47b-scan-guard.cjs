// MEGA BATCH 47-B — F1: SINGLE ACTIVE WORKSPACE SCAN IPC GUARD (real Electron E2E).
// Drives scan:start directly through the IPC bridge (bypassing the renderer's
// disabled-button UX) to prove the MAIN PROCESS is the authoritative concurrency
// control: a second start while active is rejected, creates no scan/job, the
// original scan is unaffected, and completion/cancellation release the guard.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm47b-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `src-${RUN}`);    // ~200 files (fast)
const D2 = path.join(FX, `big-${RUN}`);    // ~1200 files (slow enough to cancel)
const SETTINGS = path.join(E2E_DIR, 'm47b-settings.json');
const JOBSTATE = path.join(E2E_DIR, 'm47b-job-state.json');
const SCANHIST = path.join(E2E_DIR, 'm47b-scan-history.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm47b-scan-guard', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const listJobs = async () => {
    try { const r = await win.evaluate(() => window.archiveMaster.listJobs()); return r.ok ? r.jobs || [] : []; } catch { return []; }
  };
  // Direct IPC start; returns { accepted, scanId, error } (never throws outward).
  const rawStart = (paths) => win.evaluate((p) => window.archiveMaster.startScan(p, {}).then((r) => ({ accepted: true, scanId: r.scanId })).catch((e) => ({ accepted: false, error: String((e && e.message) || e) })), paths);
  const waitTerminal = async (pred, timeout = 20000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const jobs = await listJobs();
      if (pred(jobs)) return true;
      await H.sleep(120);
    }
    return false;
  };

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  for (let i = 0; i < 200; i += 1) write(path.join(D1, `f${i}.txt`), `c-${i}`);
  for (let i = 0; i < 1200; i += 1) write(path.join(D2, `b${i}.bin`), 'B');

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);

    // Test 1 — first scan accepted.
    const first = await rawStart([D1]);
    result('f1-first-accepted', first.accepted && !!first.scanId, `first scan accepted (${first.scanId})`);

    // Test 2 — second scan rejected while active; no second job/scanId.
    const second = await rawStart([D1]);
    result('f1-second-rejected', !second.accepted && /already running/i.test(second.error || ''), `second scan rejected: ${second.error || ''}`);
    let jobs = await listJobs();
    const ws = jobs.filter((j) => j.type === 'workspace-scan');
    result('f1-no-second-job', ws.length === 1 && ws[0].status === 'running', `exactly one running workspace-scan job (got ${ws.length})`);

    // Test 3 — original scan continues and completes normally.
    result('f1-original-completes', await waitTerminal((js) => js.some((j) => j.type === 'workspace-scan' && j.status === 'completed')), 'original scan completed after rejection');

    // Test 4 — new scan allowed after completion.
    const afterDone = await rawStart([D1]);
    result('f1-accepted-after-completion', afterDone.accepted, 'new scan accepted after completion');
    // Clean up: cancel the second accepted scan.
    await win.evaluate((sid) => window.archiveMaster.cancelScan(sid), afterDone.scanId).catch(() => {});
    await waitTerminal((js) => js.some((j) => j.type === 'workspace-scan' && j.status === 'cancelled'), 15000);

    // Test 5 — new scan allowed after explicit cancellation.
    const third = await rawStart([D2]);
    result('f1-accepted-after-cancel', third.accepted, 'new scan accepted after explicit cancellation');
    await H.sleep(300);
    const cancelRes = await win.evaluate((sid) => window.archiveMaster.cancelScan(sid), third.scanId).catch(() => ({ ok: false }));
    result('f1-cancel-issued', cancelRes.ok !== false, 'explicit cancel issued for the running scan');
    result('f1-cancel-terminal', await waitTerminal((js) => js.some((j) => j.type === 'workspace-scan' && j.status === 'cancelled'), 15000), 'cancelled job reached terminal state');

    // Release after cancellation → a fresh scan is accepted.
    const afterCancel = await rawStart([D1]);
    result('f1-release-after-cancel', afterCancel.accepted, 'guard released after cancellation (new scan accepted)');
    // Leave a clean state: cancel the final scan.
    await win.evaluate((sid) => window.archiveMaster.cancelScan(sid), afterCancel.scanId).catch(() => {});
    await H.sleep(800);

    result('no-crash', (await win.evaluate(() => document.body.innerText).catch(() => '')).length > 0, 'app responsive');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  console.log('M47B-SCAN-GUARD COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });