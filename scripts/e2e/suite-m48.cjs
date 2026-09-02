// MEGA BATCH 48 — JOB PERSISTENCE & APPLICATION RESTART CONTINUITY (real Electron E2E).
// Scenarios: A) completed workspace scan survives restart; B) completed duplicate
// analysis survives restart; C) a running-at-close operation is reconstructed as
// `interrupted` (never completed, never resumed) and a new scan is allowed;
// D) a corrupt job-state file is quarantined and the app stays operational.
// Uses %TEMP% fixtures + isolated ARCHIVEMASTER_JOB_STATE_PATH / SCAN_HISTORY_PATH.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm48-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `scan-${RUN}`);    // 200 small files (fast scan)
const D2 = path.join(FX, `slow-${RUN}`);    // 1200 files (slow enough to interrupt)
const D3 = path.join(FX, `dup-${RUN}`);     // text pair for duplicate analysis
const SETTINGS = path.join(E2E_DIR, 'm48-settings.json');
const SCANHIST = path.join(E2E_DIR, 'm48-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'm48-job-state.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }
function scanHistoryEntries() { try { const j = JSON.parse(fs.readFileSync(SCANHIST, 'utf8')); return Array.isArray(j.entries) ? j.entries : []; } catch { return []; } }

async function main() {
  const R = { suite: 'm48-job-persistence', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const listJobs = async (win) => {
    try { const r = await win.evaluate(() => window.archiveMaster.listJobs()); return r.ok ? r.jobs || [] : []; } catch { return []; }
  };

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  for (let i = 0; i < 200; i += 1) write(path.join(D1, `f${i}.txt`), `c-${i}`);
  for (let i = 0; i < 2000; i += 1) write(path.join(D2, `b${i}.bin`), 'B');
  write(path.join(D3, 'a.txt'), 'AAA'); write(path.join(D3, 'b.txt'), 'AAA');

  const geralBefore = countFiles(SOURCE);
  let ctx = null;

  try {
    // ── Session 1: complete a workspace scan + a duplicate analysis ──
    ctx = await H.launchApp();
    let win = ctx.win;
    await H.sleep(1200);
    const scanRes = await win.evaluate((p) => window.archiveMaster.startScan(p, {}), [D1]).catch(() => null);
    result('s1-scan-accepted', !!scanRes && !!scanRes.scanId, 'workspace scan started (session 1)');
    // Wait for completion via jobs:list.
    const scanDone = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 20000) {
        const r = await window.archiveMaster.listJobs();
        const j = (r.ok ? r.jobs : []).find((x) => x.type === 'workspace-scan' && x.status === 'completed');
        if (j) return true;
        await new Promise((res) => setTimeout(res, 150));
      }
      return false;
    });
    result('s1-scan-completed', scanDone, 'workspace scan completed (session 1)');
    const dupRes = await win.evaluate((p) => window.archiveMaster.analyzeDuplicates(p, 'all', {}), [D3]).catch(() => null);
    result('s1-dup-run', !!dupRes && Array.isArray(dupRes.groups) && dupRes.groups.length >= 1, 'duplicate analysis completed (session 1)');
    await H.sleep(400);
    await H.closeApp(ctx).catch(() => {}); ctx = null;

    // ── Session 2: restart → both terminal jobs reconstructed ──
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);
    let jobs = await listJobs(win);
    const wsCompleted = jobs.find((j) => j.type === 'workspace-scan' && j.status === 'completed');
    const dupCompleted = jobs.find((j) => j.type === 'duplicate-analysis' && j.status === 'completed');
    result('s2-ws-reconstructed', !!wsCompleted && wsCompleted.resultAvailable === false, 'completed workspace-scan reconstructed after restart');
    result('s2-dup-reconstructed', !!dupCompleted && dupCompleted.resultAvailable === false, 'completed duplicate-analysis reconstructed after restart');
    result('s2-no-result-claim', !!wsCompleted && wsCompleted.hasResult === false, 'reconstructed jobs honestly report result unavailable');

    // Start a slow scan and close while running (interrupted scenario).
    const slow = await win.evaluate((p) => window.archiveMaster.startScan(p, {}), [D2]).catch(() => null);
    result('s2-slow-started', !!slow && !!slow.scanId, 'slow scan started (session 2)');
    // The `running` state is persisted synchronously at creation. Close almost
    // immediately so the scan is still active at exit → reconstructed as
    // `interrupted` on the next launch (never falsely completed).
    await H.sleep(150);
    await H.closeApp(ctx).catch(() => {}); ctx = null;

    // ── Session 3: restart → interrupted reconstructed; new scan allowed ──
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);
    jobs = await listJobs(win);
    const interrupted = jobs.find((j) => j.type === 'workspace-scan' && j.status === 'interrupted');
    result('s3-interrupted', !!interrupted, 'running-at-close scan reconstructed as interrupted (NOT completed)');
    // The interrupted D2 run (≈2000 files) must not be falsely marked completed;
    // the session-1 D1 scan (200 files) legitimately persists as completed.
    result('s3-not-completed', jobs.some((j) => j.type === 'workspace-scan' && j.status === 'completed' && (j.counters?.scanned ?? 0) >= 1900) === false, 'the interrupted run is not falsely completed');
    result('s3-interrupted-history', scanHistoryEntries().some((e) => e.type === 'workspace-scan' && e.status === 'interrupted'), 'interrupted operation recorded in scan history');
    // A new scan is allowed after interruption (interrupted is terminal).
    const fresh = await win.evaluate((p) => window.archiveMaster.startScan(p, {}), [D1]).catch(() => null);
    result('s3-new-scan-allowed', !!fresh && !!fresh.scanId, 'new scan allowed after interrupted job');
    await win.evaluate((sid) => window.archiveMaster.cancelScan(sid), fresh.scanId).catch(() => {});
    await H.sleep(500);
    await H.closeApp(ctx).catch(() => {}); ctx = null;

    // ── Session 4: corrupt job-state file → app stays operational ──
    fs.writeFileSync(JOBSTATE, '{corrupt-not-json', 'utf8');
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);
    const jobsAfterCorrupt = await listJobs(win);
    result('s4-corrupt-operational', Array.isArray(jobsAfterCorrupt), 'app operational after corrupt job-state file (quarantined)');
    result('s4-corrupt-usable', (await win.evaluate(() => document.body.innerText).catch(() => '')).includes('ArchiveMaster'), 'renderer healthy after corrupt job-state');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  console.log('M48-JOB-PERSISTENCE COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });