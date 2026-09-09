// MB50.18 — Real Electron E2E Suite for Oversized File / Capacity Exception Handling
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-18-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'mb50-18-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-18-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-18-job-state.json');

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

function findFile(dir, fileName) {
  if (!fs.existsSync(dir)) return null;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const found = findFile(full, fileName);
      if (found) return found;
    } else if (e.name === fileName) {
      return full;
    }
  }
  return null;
}

async function main() {
  const R = { suite: 'mb50-18-oversized-files', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });

  const projectOutputPath = path.join(DEST, 'Oversized E2E Project');
  fs.mkdirSync(projectOutputPath, { recursive: true });

  const normal1Path = path.join(SRC, 'normal_doc1.bin');
  const normal2Path = path.join(SRC, 'normal_doc2.bin');
  const oversized1Path = path.join(SRC, 'large_video.bin');

  fs.writeFileSync(normal1Path, Buffer.alloc(200 * 1024, 1));
  fs.writeFileSync(normal2Path, Buffer.alloc(300 * 1024, 2));
  fs.writeFileSync(oversized1Path, Buffer.alloc(2500 * 1024, 3)); // ~2.5 MB

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1500);

    // 1. Start scan via Bridge API
    const scanRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.startScan([args.src], {});
    }, { src: SRC });

    result('scan-start-success', scanRes && scanRes.scanId, `scanId=${scanRes?.scanId}`);

    // Wait for scan data to populate
    for (let i = 0; i < 30; i++) {
      await H.sleep(200);
      const page = await win.evaluate(async (scanId) => {
        return await window.archiveMaster.loadScanPage(scanId, 0, 10);
      }, scanRes.scanId).catch(() => null);
      if (page && page.total === 3) break;
    }

    // 2. Build Plan via Bridge API with 1 MB Custom Capacity
    const bridgePlan = await win.evaluate(async (args) => {
      return await window.archiveMaster.buildPlan({
        scanId: args.scanId,
        profileKey: 'custom',
        sourceFolders: [args.src],
        destinations: [{ id: 'd1', path: args.dest, order: 0, usableCapacity: 10 * 1024 * 1024 * 1024 }],
        options: {
          customSize: 1,
          customSizeUnit: 'MB',
          safetyMargin: 5,
          destinations: [{ id: 'd1', path: args.dest, order: 0, usableCapacity: 10 * 1024 * 1024 * 1024 }]
        }
      });
    }, { scanId: scanRes.scanId, src: SRC, dest: DEST });

    const isFeasible = bridgePlan && bridgePlan.distributionFeasible === true;
    const caseAVal = bridgePlan?.conditions?.caseA_oversizedFiles;
    const hasCaseA = (caseAVal === true) || (Array.isArray(caseAVal) && caseAVal.length > 0) || (Array.isArray(bridgePlan?.conditions?.oversizedFiles) && bridgePlan.conditions.oversizedFiles.length > 0);
    const oversizedDiscs = bridgePlan?.discs?.filter(d => d.allocationMode === 'OVERSIZED_SINGLE_FILE') || [];
    const normalDiscs = bridgePlan?.discs?.filter(d => d.allocationMode === 'NORMAL') || [];

    result('bridge-plan-oversized-feasible', isFeasible, `distributionFeasible=${bridgePlan?.distributionFeasible}`);
    result('bridge-plan-conditions-case-a', hasCaseA, `hasCaseA=${hasCaseA}, count=${bridgePlan?.conditions?.oversizedFiles?.length || caseAVal?.length}`);
    result('bridge-plan-dedicated-oversized-disc', oversizedDiscs.length === 1 && oversizedDiscs[0].warning === true, `oversizedDiscs=${oversizedDiscs.length}`);
    result('bridge-plan-normal-discs-normal', normalDiscs.length >= 1 && normalDiscs.every(d => d.warning === false), `normalDiscs=${normalDiscs.length}`);

    // 3. Register Destination & Source in UI
    const destInput = win.locator('input[placeholder="Browse or type a destination folder path"]');
    await destInput.nth(0).fill(DEST);
    await destInput.nth(0).evaluate((el) => el.blur());
    await H.sleep(600);

    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.sleep(500);

    // Scan Source via UI button
    await H.clickButton(win, 'SCAN SOURCE');
    const planReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 30000) {
        const t = document.body.innerText;
        if (/Archive Plan/i.test(t) && /Discs Required/i.test(t)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    });
    result('ui-scan-completed', planReady, 'Scan completed and plan rendered in UI');
    await H.sleep(1000);

    // 4. Test Pre-Build Validation on Oversized Plan (Non-blocking warning)
    const valResult = await win.evaluate(async (args) => {
      return await window.archiveMaster.validatePreBuild({
        planId: args.planId,
        sourceFolders: [args.src],
        destinations: [{ id: 'd1', path: args.dest, order: 0, usableCapacity: 10 * 1024 * 1024 * 1024 }]
      });
    }, { planId: bridgePlan.planId, src: SRC, dest: DEST });

    const valOk = valResult && valResult.ok === true && valResult.canProceed === true && valResult.summary?.blockingCount === 0;
    const hasCaseAWarning = valResult?.conflicts?.some(c => c.code === 'CASE_A_OVERSIZED_FILE' && c.severity === 'WARNING');
    result('prebuild-validation-oversized-nonblocking', valOk, `canProceed=${valResult?.canProceed}, blockingCount=${valResult?.summary?.blockingCount}`);
    result('prebuild-validation-warning-reported', hasCaseAWarning, 'CASE_A_OVERSIZED_FILE reported as WARNING');

    // 5. Register build progress listener in window
    await win.evaluate(() => {
      window.__lastBuildProgress = null;
      window.__allBuildProgress = [];
      window.archiveMaster.onBuildProgress((payload) => {
        window.__lastBuildProgress = payload;
        window.__allBuildProgress.push(payload);
      });
    });

    // 6. Test Physical Build Execution with Oversized Plan
    const buildRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.startBuild(args.planId, {
        outputPath: args.projectOutputPath,
        projectPath: args.projectOutputPath,
        destFolder: args.dest,
        destinations: [{ id: 'd1', path: args.dest, order: 0 }],
        statePath: args.statePath,
        verifyAfterCopy: false,
        generateCatalog: true,
        generateLabels: false,
        includeExifInCatalog: false,
        generateThumbnails: false,
        sourceFolders: [args.src],
        projectId: 'proj-oversized-e2e',
        projectName: 'Oversized E2E Project',
        safetyMargin: 5,
        parallelCopies: 1
      });
    }, { planId: bridgePlan.planId, dest: DEST, projectOutputPath, statePath: path.join(projectOutputPath, '.archive-state.json'), src: SRC });

    result('start-build-initiated', buildRes && buildRes.buildId, `buildId=${buildRes?.buildId}`);

    // Wait for physical copy to complete
    let completed = false;
    for (let i = 0; i < 40; i++) {
      await H.sleep(500);
      const prog = await win.evaluate(() => window.__lastBuildProgress);
      if (prog && (prog.status === 'complete' || prog.status === 'error' || prog.status === 'canceled')) {
        completed = (prog.status === 'complete');
        break;
      }
    }

    result('physical-build-oversized-success', completed, 'Build progress reached status complete');

    // Verify written physical files on disk
    const foundOversized = findFile(DEST, 'large_video.bin');
    const foundDoc1 = findFile(DEST, 'normal_doc1.bin');
    const foundDoc2 = findFile(DEST, 'normal_doc2.bin');
    const filesExist = !!(foundOversized && foundDoc1 && foundDoc2);
    const disc1Size = foundOversized ? fs.statSync(foundOversized).size : 0;
    result('physical-discs-created', filesExist && disc1Size === 2500 * 1024, `disc1Size=${disc1Size}, path=${foundOversized}`);

    // 7. Post-Build Verification on Oversized Output
    const targetDestPath = path.dirname(path.dirname(foundOversized));
    const verifyRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.verifyPostBuild({
        outputPath: args.projectOutputPath,
        destinations: [{ id: 'd1', path: args.projectOutputPath, order: 0 }],
        planId: args.planId,
        mode: 'FULL'
      });
    }, { projectOutputPath, planId: bridgePlan.planId });

    const verifyOk = verifyRes && verifyRes.ok === true && verifyRes.result?.verified === true && verifyRes.result?.missingFilesCount === 0 && verifyRes.result?.hashMismatchesCount === 0;
    result('post-build-verification-pass', verifyOk, `verified=${verifyRes?.result?.verified}, missing=${verifyRes?.result?.missingFilesCount}`);

    // 8. Reconciliation on Oversized Output
    const reconRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        outputPath: args.projectOutputPath,
        destinations: [{ id: 'd1', path: args.projectOutputPath, order: 0 }],
        planId: args.planId
      });
    }, { projectOutputPath, planId: bridgePlan.planId });

    const reconOk = reconRes && reconRes.ok === true && reconRes.result?.reconciled === true && reconRes.result?.canProceed === true;
    result('reconciliation-oversized-pass', reconOk, `reconciled=${reconRes?.result?.reconciled}, status=${reconRes?.result?.status}`);

    // 9. Final Closure on Oversized Output
    const closureRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.closeArchive({
        plan: args.plan,
        destinations: [{ id: 'd1', path: args.projectOutputPath, order: 0 }],
        postBuildVerificationResult: { verified: true, missingFilesCount: 0, hashMismatchesCount: 0 },
        reconciliationResult: { reconciled: true, canProceed: true, status: 'RECONCILED' }
      });
    }, { projectOutputPath, plan: bridgePlan });

    const closureOk = closureRes && closureRes.ok === true && closureRes.result?.status === 'CLOSED' && closureRes.result?.sealed === true;
    result('final-closure-oversized-pass', closureOk, `status=${closureRes?.result?.status}, sealed=${closureRes?.result?.sealed}`);

    // 10. Verify Geral immutability
    const geralAfter = countFiles(SOURCE);
    result('geral-immutability-preserved', geralBefore === geralAfter && geralBefore === 1468, `geralBefore=${geralBefore}, geralAfter=${geralAfter}`);

  } catch (err) {
    fail('unhandled-exception', err.message);
  } finally {
    if (ctx) {
      await H.closeApp(ctx);
    }
    fs.rmSync(FX, { recursive: true, force: true });
    fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  }

  const passCount = Object.values(R.items).filter(s => s.startsWith('PASS')).length;
  const totalCount = Object.keys(R.items).length;
  console.log(`\nMB50.18 E2E Results: ${passCount}/${totalCount} Passed`);
  if (R.errors.length > 0) {
    console.error('Failures:', R.errors);
    process.exit(1);
  }
}

main().catch(err => {
  console.error('Fatal E2E Error:', err);
  process.exit(1);
});
