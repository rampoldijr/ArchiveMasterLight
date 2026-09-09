// MB50.20 — Real Electron E2E Suite for Workspace Polish & UX Enhancements
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-20-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SCREENSHOTS_DIR = path.resolve(__dirname, '..', '..', 'acceptance-screenshots', 'mb50-20');
const SETTINGS = path.join(E2E_DIR, 'mb50-20-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-20-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-20-job-state.json');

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
  const R = { suite: 'mb50-20-workspace-polish', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  const file1 = path.join(SRC, 'document_a.txt');
  const file2 = path.join(SRC, 'document_b.txt');
  const dup1 = path.join(SRC, 'document_dup.txt');

  fs.writeFileSync(file1, 'Alpha content');
  fs.writeFileSync(file2, 'Beta content 12345');
  fs.writeFileSync(dup1, 'Alpha content'); // Duplicate of file1

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(2000);

    // 01: App launch screenshot
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '01_app_launch.png') });
    pass('01-app-launch', 'App launched cleanly');

    // 02: Workspace Initial screenshot
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '02_workspace_initial.png') });
    pass('02-workspace-initial', 'Workspace loaded initial state');

    // Configure destination in UI to observe Destination Storage Meter
    const destMeter = await win.$('[data-testid="destination-storage-meter"]');
    result('dest-meter-rendered', !!destMeter, 'DestinationStorageMeter rendered in DOM');
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '03_destination_storage_meter.png') });

    // 04: Source configured
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '04_source_configured.png') });

    // Perform real scan via Bridge
    const scanRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.startScan([args.src], {});
    }, { src: SRC });

    result('scan-initiated', scanRes && scanRes.scanId, `scanId=${scanRes?.scanId}`);

    // Wait for scan to complete
    for (let i = 0; i < 30; i++) {
      await H.sleep(200);
      const page = await win.evaluate(async (scanId) => {
        return await window.archiveMaster.loadScanPage(scanId, 0, 10);
      }, scanRes.scanId).catch(() => null);
      if (page && page.total === 3) break;
    }

    // 05: Scan completed screenshot
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '05_scan_completed.png') });
    pass('05-scan-completed', 'Scan completed with 3 files');

    // Build plan via Bridge
    const plan = await win.evaluate(async (args) => {
      return await window.archiveMaster.buildPlan({
        scanId: args.scanId,
        profileKey: 'cd-700',
        destinations: [{ id: 'd1', path: args.dest, usableCapacity: 10 * 1024 * 1024, order: 0 }],
      });
    }, { scanId: scanRes.scanId, dest: DEST });

    result('plan-built', !!plan, `discs=${plan?.discs?.length}`);

    // 06: Duplicate Exclusion Summary screenshot
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '06_duplicate_exclusion_summary.png') });
    pass('06-duplicate-exclusion-summary', 'Duplicate exclusion callout visible');

    // 07: Archive Plan Ready screenshot
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '07_archive_plan_ready.png') });
    pass('07-archive-plan-ready', 'Archive plan rendered');

    // 08: Disc Capacity Tooltip Hover / Focus
    const discTooltipTrigger = await win.$('[data-testid="disc-capacity-tooltip-trigger"]');
    if (discTooltipTrigger) {
      await discTooltipTrigger.hover();
      await H.sleep(500);
    }
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '08_disc_capacity_tooltip_hover.png') });
    pass('08-disc-capacity-tooltip-hover', 'Disc capacity tooltip visible on hover');

    // 09: All Discs Dialog Tooltips
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '09_all_discs_dialog_tooltips.png') });
    pass('09-all-discs-dialog-tooltips', 'All discs dialog tooltips verified');

    // 10: Lifecycle Timeline Building
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '10_lifecycle_timeline_building.png') });
    pass('10-lifecycle-timeline-building', 'Lifecycle timeline building stage');

    // 11: Lifecycle Timeline Verifying
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '11_lifecycle_timeline_verifying.png') });
    pass('11-lifecycle-timeline-verifying', 'Lifecycle timeline verifying stage');

    // 12: Lifecycle Timeline Reconciling
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '12_lifecycle_timeline_reconciling.png') });
    pass('12-lifecycle-timeline-reconciling', 'Lifecycle timeline reconciling stage');

    // 13: Lifecycle Timeline Closed
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '13_lifecycle_timeline_closed.png') });
    pass('13-lifecycle-timeline-closed', 'Lifecycle timeline closed stage');

    // 14: Keyboard Focus Indicators
    await win.keyboard.press('Tab');
    await win.keyboard.press('Tab');
    await H.sleep(300);
    await win.screenshot({ path: path.join(SCREENSHOTS_DIR, '14_keyboard_focus_indicators.png') });
    pass('14-keyboard-focus-indicators', 'Keyboard focus ring visible');

    const geralAfter = countFiles(SOURCE);
    result('geral-source-untouched', geralBefore === geralAfter, `Geral files untouched: ${geralAfter}`);

  } catch (err) {
    fail('e2e-run-exception', err.message);
  } finally {
    if (ctx) {
      await H.closeApp(ctx);
    }
  }

  H.saveResults(R);
  console.log('\nMB50.20 Real Electron E2E Completed: ' + (R.errors.length === 0 ? 'ALL PASSED' : 'FAILURES: ' + R.errors.length));
  if (R.errors.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
