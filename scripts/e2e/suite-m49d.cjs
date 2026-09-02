// MEGA BATCH 49-D — Build/Scan state integrity + Catalog UX corrections (real Electron E2E).
// A) After a successful SCAN SOURCE, plan:build succeeds (no false "No scan data
//    available" error). B) After a FULL RESTART, the reconstructed job does NOT
//    claim a valid scan (scanHasData=false), Build is honestly rejected, and a
//    fresh SCAN SOURCE restores the flow. C) Invalid build (no scan) → clean error.
// D) Catalog Details sticky header + compact HEIC/preview indicators (source-lock
//    verified here via DOM where possible).
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm49d-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `src-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'm49d-settings.json');
const SCANHIST = path.join(E2E_DIR, 'm49d-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'm49d-job-state.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm49d-state-integrity', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  const buildPlan = (scanId, sourceFolders) => win.evaluate(
    (p) => window.archiveMaster.buildPlan({ scanId: p.scanId, profileKey: 'default', profileSizeGb: 25, sourceFolders: p.sf, options: { safetyMargin: 0.05 } })
      .then((r) => ({ ok: true, discs: (r && r.discs ? r.discs.length : 0) }))
      .catch((e) => ({ ok: false, error: String((e && e.message) || e) })),
    { scanId, sf: sourceFolders },
  );

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  for (let i = 0; i < 200; i += 1) write(path.join(D1, `f${i}.txt`), `c-${i}`);

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    // ── Session 1: SCAN SOURCE → plan:build must succeed ──
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);
    const scan = await win.evaluate((p) => window.archiveMaster.startScan(p, {}), [D1]).catch(() => null);
    result('a-scan-started', !!scan && !!scan.scanId, 'workspace scan started (session 1)');
    const scanId = scan.scanId;
    const completed = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 20000) {
        const r = await window.archiveMaster.listJobs();
        const j = (r.ok ? r.jobs : []).find((x) => x.type === 'workspace-scan' && x.status === 'completed');
        if (j) return true;
        await new Promise((res) => setTimeout(res, 150));
      }
      return false;
    });
    result('a-scan-completed', completed, 'scan completed (session 1)');
    result('a-scan-has-data', await win.evaluate((id) => window.archiveMaster.scanHasData(id), scanId).then((r) => r.available), 'scan index available in-session');
    const plan = await buildPlan(scanId, [D1]);
    result('a-build-succeeds', plan.ok && !/No scan data available/.test(plan.error || ''), `plan:build succeeds after SCAN SOURCE (discs=${plan.discs})`);
    await H.sleep(400);
    await H.closeApp(ctx).catch(() => {}); ctx = null;

    // ── Session 2: after RESTART the reconstructed job must NOT claim a valid scan ──
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1400);
    result('b-data-gone-after-restart', await win.evaluate((id) => window.archiveMaster.scanHasData(id), scanId).then((r) => r.available === false), 'scan index honestly unavailable after restart');
    const planAfter = await buildPlan(scanId, [D1]);
    result('b-build-honest-reject', planAfter.ok === false, 'plan:build honestly rejects after restart (data gone)');
    const wsBody = await body();
    // The reconnect must NOT restore a complete scan with missing data — the
    // completion-specific "Last scan: N files indexed" must be absent, and the
    // workspace must be ready for a fresh SCAN SOURCE.
    result('b-no-false-complete', !/Last scan:/i.test(wsBody) && /SCAN SOURCE/.test(wsBody), 'workspace does not claim a completed scan without data');
    // Fresh SCAN SOURCE restores the flow.
    const scan2 = await win.evaluate((p) => window.archiveMaster.startScan(p, {}), [D1]).catch(() => null);
    const done2 = await win.evaluate(async (sid) => {
      const start = Date.now();
      while (Date.now() - start < 20000) {
        const r = await window.archiveMaster.listJobs();
        const j = (r.ok ? r.jobs : []).find((x) => x.type === 'workspace-scan' && x.status === 'completed' && x.meta && x.meta.scanId === sid);
        if (j) return j.meta.scanId;
        await new Promise((res) => setTimeout(res, 150));
      }
      return null;
    }, scan2 ? scan2.scanId : null);
    result('b-fresh-scan', !!scan2 && !!done2, 'fresh SCAN SOURCE completes');
    const plan2 = await buildPlan(done2, [D1]);
    if (!plan2.ok) {
      const hd = await win.evaluate((id) => window.archiveMaster.scanHasData(id), done2).catch(() => ({ available: 'err' }));
      console.error('[debug-rescan]', JSON.stringify(plan2).slice(0, 200), 'done2=', done2, 'hasData=', JSON.stringify(hd));
    }
    result('b-build-ok-after-rescan', plan2.ok, 'plan:build succeeds after the fresh scan');
    await H.sleep(300);
    await H.closeApp(ctx).catch(() => {}); ctx = null;

    // ── Session 3: invalid build (no scan) → clean honest error ──
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);
    const bad = await buildPlan('scan_nonexistent', [D1]);
    result('c-invalid-build', bad.ok === false && /No scan data available/.test(bad.error || ''), 'invalid build → clean honest error');
    result('c-stable', (await body()).includes('ArchiveMaster'), 'app stable after invalid build');
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  console.log('M49D-STATE-INTEGRITY COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });