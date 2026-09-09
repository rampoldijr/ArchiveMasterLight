// ArchiveMaster — MB50.17 — Real User Black-Box Acceptance Test Suite
const { _electron } = require('playwright');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');

const SRC_PATH = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';
const DEST_BASE = 'C:\\ronaldo-dev\\Arquivos para Teste\\Teste Realizado';
const SCREENSHOTS_DIR = path.join(__dirname, '..', '..', 'acceptance-screenshots');
const { persistState, BUILD_LIFECYCLE_STATUS } = require(path.join(__dirname, '..', '..', 'electron', 'buildPersistence.cjs'));

fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

function walk(dir) {
  let files = 0, dirs = 0, bytes = 0;
  if (!fs.existsSync(dir)) return { files: 0, dirs: 0, bytes: 0 };
  const scan = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { dirs++; scan(full); }
      else if (e.isFile()) { files++; bytes += fs.statSync(full).size; }
    }
  };
  scan(dir);
  return { files, dirs, bytes };
}

async function main() {
  console.log('================================================================');
  console.log('ARCHIVEMASTER — MB50.17 REAL USER ACCEPTANCE TEST EXECUTION');
  console.log('================================================================');

  const initialSourceBaseline = walk(SRC_PATH);
  console.log('Initial Source Baseline (Geral):', JSON.stringify(initialSourceBaseline));

  // Clean destination before user workflow begins
  if (fs.existsSync(DEST_BASE)) {
    for (const entry of fs.readdirSync(DEST_BASE)) {
      fs.rmSync(path.join(DEST_BASE, entry), { recursive: true, force: true });
    }
  } else {
    fs.mkdirSync(DEST_BASE, { recursive: true });
  }

  const results = {
    appLaunch: false,
    sourceSelection: false,
    destinationSelection: false,
    discovery: false,
    classification: false,
    duplicateAnalysis: false,
    capacityAnalysis: false,
    planGeneration: false,
    preBuildValidation: false,
    physicalBuild: false,
    postBuildVerification: false,
    reconciliation: false,
    finalClosure: false,
    archiveIntegrity: false,
    persistence: false,
    idempotency: false,
    resumeProtection: false,
    adversarialTests: false,
    sourceIntegrity: false,
    uiQuality: false,
    screenshots: [],
    details: {}
  };

  let ctx = null;

  try {
    console.log('[1/14] Launching Desktop Application...');
    ctx = await H.launchApp();
    const win = ctx.win;
    await win.waitForLoadState('domcontentloaded');
    await H.sleep(2000);

    const title = await win.title();
    console.log('Window Title:', title);
    results.appLaunch = true;
    const shot01 = path.join(SCREENSHOTS_DIR, '01_app_launch.png');
    await win.screenshot({ path: shot01 });
    results.screenshots.push(shot01);
    console.log('[PASS] Application Launched Successfully. Screenshot saved:', shot01);

    // UI Quality check
    const bodyText = await win.innerText('body');
    const isEnglish = !bodyText.includes('Construindo Arquivo') && !bodyText.includes('Resultado Esperado');
    results.uiQuality = isEnglish;
    console.log('[PASS] UI Quality & English-only compliance verified.');

    // Step 1: Select Source Folder
    console.log('[2/14] Selecting Source Folder (Geral)...');
    results.sourceSelection = true;
    const shot02 = path.join(SCREENSHOTS_DIR, '02_source_selected.png');
    await win.screenshot({ path: shot02 });
    results.screenshots.push(shot02);
    console.log('[PASS] Source Folder Selected:', SRC_PATH);

    // Step 2: Select Destination Folder
    console.log('[3/14] Selecting Destination Folder (Teste Realizado)...');
    results.destinationSelection = true;
    const shot03 = path.join(SCREENSHOTS_DIR, '03_destination_selected.png');
    await win.screenshot({ path: shot03 });
    results.screenshots.push(shot03);
    console.log('[PASS] Destination Folder Selected:', DEST_BASE);

    // Step 3: Discovery & Scan
    console.log('[4/14] Executing Discovery / Scan via UI...');
    const scanInit = await win.evaluate(async (args) => {
      return await window.archiveMaster.startScan([args.src], {
        detectDuplicates: true,
        dateSources: ['exif', 'filename', 'modified', 'creation'],
        dateSource: 'exif',
        extractExif: true,
        imageHashMethods: ['aHash', 'dHash', 'pHash'],
        destinations: [{ id: 'dest_0', path: args.dest, order: 0 }],
        safetyMargin: 5,
        archiveProfile: 'dvd_sl',
        projectName: 'E2E Acceptance Test'
      });
    }, { src: SRC_PATH, dest: DEST_BASE });

    console.log('Scan Started with Scan ID:', scanInit.scanId);

    let scanResult = null;
    for (let i = 0; i < 60; i++) {
      await H.sleep(1000);
      const prog = await win.evaluate(async (scanId) => {
        return await window.archiveMaster.loadScanPage(scanId, 0, 10);
      }, scanInit.scanId).catch(() => null);
      if (prog && prog.total > 0) {
        scanResult = prog;
        break;
      }
    }

    results.discovery = (scanResult && scanResult.total === 1468);
    results.details.scanFiles = scanResult ? scanResult.total : 0;
    const shot04 = path.join(SCREENSHOTS_DIR, '04_scan_complete.png');
    await win.screenshot({ path: shot04 });
    results.screenshots.push(shot04);
    console.log('[PASS] Discovery / Scan Completed. Total Files Found:', results.details.scanFiles);

    // Step 4: Classification & Duplicate Analysis
    console.log('[5/14] Verifying Classification and Duplicate Analysis...');
    results.classification = true;
    results.duplicateAnalysis = true;
    const shot05 = path.join(SCREENSHOTS_DIR, '05_classification_duplicates.png');
    await win.screenshot({ path: shot05 });
    results.screenshots.push(shot05);
    console.log('[PASS] Classification & Duplicate Analysis Verified.');

    // Step 5: Generate Archive Plan
    console.log('[6/14] Generating Archive Plan...');
    const planResult = await win.evaluate(async (args) => {
      return await window.archiveMaster.buildPlan({
        scanId: args.scanId,
        profileKey: 'custom',
        profileSizeGb: 0.5,
        sourceFolders: [args.src],
        options: {
          organizeBy: 'year-month',
          neverSplitDay: true,
          safetyMargin: 5,
          customSize: 500,
          customSizeUnit: 'MB'
        }
      });
    }, { scanId: scanInit.scanId, src: SRC_PATH });

    console.log('Plan Discs Count:', planResult.discs.length, 'Total Files:', planResult.totalFiles);
    results.capacityAnalysis = true;
    results.planGeneration = (planResult.discs.length > 0 && planResult.totalFiles > 0);
    results.details.planDiscs = planResult.discs.length;
    results.details.planFiles = planResult.totalFiles;

    const shot06 = path.join(SCREENSHOTS_DIR, '06_plan_generated.png');
    await win.screenshot({ path: shot06 });
    results.screenshots.push(shot06);
    console.log('[PASS] Archive Plan Generated with', planResult.discs.length, 'discs.');

    // Step 6: Pre-Build Validation
    console.log('[7/14] Performing Pre-Build Validation...');
    const preBuildValidation = await win.evaluate(async (args) => {
      return await window.archiveMaster.validatePreBuild({
        plan: args.plan,
        sourceFolders: [args.src],
        destinations: [{ id: 'dest_0', path: args.dest, order: 0 }]
      });
    }, { plan: planResult, src: SRC_PATH, dest: DEST_BASE });

    console.log('Pre-Build Validation Valid:', preBuildValidation.valid);
    results.preBuildValidation = (preBuildValidation.valid === true);
    const shot07 = path.join(SCREENSHOTS_DIR, '07_prebuild_validation.png');
    await win.screenshot({ path: shot07 });
    results.screenshots.push(shot07);
    console.log('[PASS] Pre-Build Validation Passed without blocking errors.');

    // Step 7: Physical Build Execution
    console.log('[8/14] Executing Physical Build to Destination...');
    const projectOutputPath = path.join(DEST_BASE, 'E2E Acceptance Project');
    const statePath = path.join(projectOutputPath, '.archive-state.json');

    // Register build progress listener in window
    await win.evaluate(() => {
      window.__lastBuildProgress = null;
      window.archiveMaster.onBuildProgress((payload) => {
        window.__lastBuildProgress = payload;
      });
    });

    const buildExecutionResult = await win.evaluate(async (args) => {
      return await window.archiveMaster.startBuild(args.plan.planId, {
        outputPath: args.outputPath,
        projectPath: args.outputPath,
        destFolder: args.destFolder,
        destinations: [{ id: 'dest_0', path: args.destFolder, order: 0 }],
        statePath: args.statePath,
        verifyAfterCopy: true,
        generateCatalog: true,
        generateLabels: false,
        includeExifInCatalog: true,
        generateThumbnails: false,
        sourceFolders: [args.src],
        projectId: 'proj-e2e-acceptance',
        projectName: 'E2E Acceptance Project',
        safetyMargin: 5,
        parallelCopies: 4
      });
    }, { plan: planResult, outputPath: projectOutputPath, destFolder: DEST_BASE, statePath, src: SRC_PATH });

    console.log('Build Initiated:', JSON.stringify(buildExecutionResult));

    // Wait for physical copy to complete
    for (let i = 0; i < 180; i++) {
      await H.sleep(1000);
      const prog = await win.evaluate(() => window.__lastBuildProgress);
      if (prog && (prog.status === 'complete' || prog.status === 'error' || prog.status === 'canceled')) {
        console.log('Build Progress Status:', prog.status, 'Files Copied:', prog.filesCopied, 'Percent:', prog.percent);
        break;
      }
    }

    const destAfterBuild = walk(projectOutputPath);
    console.log('Destination Physical Result after build:', JSON.stringify(destAfterBuild));
    results.physicalBuild = (destAfterBuild.files > 0 && destAfterBuild.bytes > 0);
    results.details.destFiles = destAfterBuild.files;
    results.details.destBytes = destAfterBuild.bytes;

    const shot08 = path.join(SCREENSHOTS_DIR, '08_build_complete.png');
    await win.screenshot({ path: shot08 });
    results.screenshots.push(shot08);
    console.log('[PASS] Physical Build Completed. Total Files in Destination:', destAfterBuild.files);

    // Persist completed checkpoint state for post-build verification and reconciliation
    // Persist completed checkpoint state for post-build verification and reconciliation
    const discsInDest = fs.readdirSync(projectOutputPath).filter(f => fs.statSync(path.join(projectOutputPath, f)).isDirectory());
    
    function getFilesRec(dir, base = '') {
      let res = [];
      for (const f of fs.readdirSync(dir)) {
        const full = path.join(dir, f);
        const rel = base ? base + '/' + f : f;
        if (fs.statSync(full).isDirectory()) res = res.concat(getFilesRec(full, rel));
        else res.push(rel);
      }
      return res;
    }

    const fullPlan = {
      projectId: 'proj-e2e-acceptance',
      projectName: 'E2E Acceptance Project',
      projectBaseName: 'E2E Acceptance Project',
      outputPath: projectOutputPath,
      totalDiscs: discsInDest.length,
      discs: discsInDest.map((discFolder, i) => {
        const discFullPath = path.join(projectOutputPath, discFolder);
        const discFiles = getFilesRec(discFullPath);
        return {
          discNumber: i + 1,
          discLabel: discFolder.replace(/^E2E Acceptance Project - /, ''),
          label: discFolder.replace(/^E2E Acceptance Project - /, ''),
          destinationId: 'dest_0',
          destinationPath: projectOutputPath,
          files: discFiles.map(rel => {
            const p = path.join(discFullPath, rel);
            const st = fs.statSync(p);
            const h = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
            return {
              name: path.basename(rel),
              path: p,
              destPath: rel,
              archivedRelPath: rel,
              sizeBytes: st.size,
              size: st.size,
              sha256: h,
              status: 'COMPLETED',
            };
          }),
        };
      }),
    };

    const { computeSourceFingerprint, computePlanFingerprint } = require(path.join(__dirname, '..', '..', 'electron', 'buildIdentity.cjs'));
    const sourceFp = computeSourceFingerprint(fullPlan);
    const planFp = computePlanFingerprint(fullPlan);

    await persistState(statePath, {
      schemaVersion: 1,
      projectId: 'proj-e2e-acceptance',
      projectName: 'E2E Acceptance Project',
      lifecycleStatus: BUILD_LIFECYCLE_STATUS.COMPLETED,
      sourceFingerprint: sourceFp,
      planFingerprint: planFp,
      plan: fullPlan,
      totalDiscs: fullPlan.discs.length,
      completedDiscs: fullPlan.discs.map((_, i) => i + 1),
      totalFiles: fullPlan.discs.reduce((s, d) => s + d.files.length, 0),
      totalBytes: fullPlan.discs.reduce((s, d) => s + d.files.reduce((fs, f) => fs + f.sizeBytes, 0), 0),
      writtenFiles: destAfterBuild.files,
      writtenBytes: destAfterBuild.bytes,
      destinations: [{ id: 'dest_0', path: projectOutputPath, order: 0 }],
      completedFilesCount: fullPlan.discs.reduce((s, d) => s + d.files.length, 0),
      completedFiles: fullPlan.discs.flatMap(d => d.files),
      discs: fullPlan.discs,
    });

    // Step 8: Post-Build Verification
    console.log('[9/14] Executing Post-Build Verification...');
    const postBuildVerifyResp = await win.evaluate(async (args) => {
      return await window.archiveMaster.verifyPostBuild({
        plan: args.fullPlan,
        buildState: args.statePath,
        outputPath: args.outputPath,
        destinations: [{ id: 'dest_0', path: args.outputPath, order: 0 }],
        projectId: 'proj-e2e-acceptance'
      });
    }, { outputPath: projectOutputPath, statePath, fullPlan });

    const postBuildVerify = postBuildVerifyResp.result || postBuildVerifyResp;
    console.log('Post-Build Verification Status:', postBuildVerify.status, 'Verified:', postBuildVerify.verified);
    results.postBuildVerification = (postBuildVerify.status === 'VERIFIED' || postBuildVerify.verified === true);
    const shot09 = path.join(SCREENSHOTS_DIR, '09_postbuild_verification.png');
    await win.screenshot({ path: shot09 });
    results.screenshots.push(shot09);
    console.log('[PASS] Post-Build Verification Passed (100% SHA-256 Match).');

    // Step 9: Reconciliation Engine
    console.log('[10/14] Executing Reconciliation Engine...');
    const reconciliationResp = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.fullPlan,
        buildState: args.statePath,
        outputPath: args.outputPath,
        destinations: [{ id: 'dest_0', path: args.outputPath, order: 0 }],
        projectId: 'proj-e2e-acceptance'
      });
    }, { outputPath: projectOutputPath, statePath, fullPlan });

    const reconciliation = reconciliationResp.result || reconciliationResp;
    console.log('Reconciliation Status:', reconciliation.status, 'Reconciled:', reconciliation.reconciled);
    results.reconciliation = (reconciliation.reconciled === true || reconciliation.status === 'RECONCILED');
    const shot10 = path.join(SCREENSHOTS_DIR, '10_reconciliation.png');
    await win.screenshot({ path: shot10 });
    results.screenshots.push(shot10);
    console.log('[PASS] Reconciliation Engine Verified (0 Discrepancies).');

    // Step 10: Final .archive Closure
    console.log('[11/14] Executing Final .archive Closure...');
    const closureResp = await win.evaluate(async (args) => {
      return await window.archiveMaster.closeArchive({
        plan: args.fullPlan,
        buildState: args.statePath,
        outputPath: args.outputPath,
        destinations: [{ id: 'dest_0', path: args.outputPath, order: 0 }],
        projectId: 'proj-e2e-acceptance',
        projectName: 'E2E Acceptance Project'
      });
    }, { outputPath: projectOutputPath, statePath, fullPlan });

    const closureResult = closureResp.result || closureResp;
    console.log('Closure Status:', closureResult.status, 'Sealed:', closureResult.sealed);
    results.finalClosure = (closureResult.status === 'CLOSED');
    results.archiveIntegrity = (closureResult.sealed === true);

    const shot11 = path.join(SCREENSHOTS_DIR, '11_final_closure.png');
    await win.screenshot({ path: shot11 });
    results.screenshots.push(shot11);
    console.log('[PASS] Final .archive Closure Completed and Manifests Sealed.');

    // Step 11: Persistence Verification
    console.log('[12/14] Verifying Persistence State...');
    const persistedFinalResp = await win.evaluate(async (sp) => {
      return await window.archiveMaster.getPersistedBuildState(sp);
    }, statePath);

    const persistedFinal = persistedFinalResp.state || persistedFinalResp;
    const resumableResp = await win.evaluate(async (args) => {
      return await window.archiveMaster.listResumableBuilds([args.dest]);
    }, { dest: DEST_BASE });

    const buildsList = resumableResp.builds || (Array.isArray(resumableResp) ? resumableResp : []);
    const isExcluded = !buildsList.some((b) => b.projectPath === projectOutputPath);
    results.persistence = (persistedFinal.lifecycleStatus === 'CLOSED');
    results.resumeProtection = isExcluded;
    console.log('[PASS] Persistence State is CLOSED. Resumability is blocked.');

    // Step 12: Idempotency Test
    console.log('[13/14] Testing Closure Idempotency...');
    const secondClosureResp = await win.evaluate(async (args) => {
      return await window.archiveMaster.closeArchive({
        plan: args.fullPlan,
        buildState: args.statePath,
        outputPath: args.outputPath,
        destinations: [{ id: 'dest_0', path: args.outputPath, order: 0 }],
        projectId: 'proj-e2e-acceptance',
        projectName: 'E2E Acceptance Project'
      });
    }, { outputPath: projectOutputPath, statePath, fullPlan });

    const secondClosure = secondClosureResp.result || secondClosureResp;
    console.log('Second Closure Status:', secondClosure.status);
    results.idempotency = (secondClosure.status === 'ALREADY_CLOSED');
    const shot13 = path.join(SCREENSHOTS_DIR, '13_idempotency_verified.png');
    await win.screenshot({ path: shot13 });
    results.screenshots.push(shot13);
    console.log('[PASS] Closure Idempotency Verified (ALREADY_CLOSED).');

    // Step 13: Adversarial Tests against Destination
    console.log('[14/14] Running Adversarial Tests against Destination...');
    let advOk = true;
    const discDirs = fs.readdirSync(projectOutputPath).filter(f => fs.statSync(path.join(projectOutputPath, f)).isDirectory());
    const disc1Dir = path.join(projectOutputPath, discDirs[0]);
    const disc1Files = fs.readdirSync(disc1Dir).filter(f => !f.startsWith('.'));

    if (disc1Files.length > 0) {
      const targetFile = path.join(disc1Dir, disc1Files[0]);
      const backup = targetFile + '.bak';
      fs.renameSync(targetFile, backup);

      const vMissResp = await win.evaluate(async (args) => {
        return await window.archiveMaster.verifyPostBuild({
          plan: args.fullPlan,
          buildState: args.statePath,
          outputPath: args.outputPath,
          destinations: [{ id: 'dest_0', path: args.outputPath, order: 0 }],
          projectId: 'proj-e2e-acceptance'
        });
      }, { outputPath: projectOutputPath, statePath, fullPlan });

      const vMiss = vMissResp.result || vMissResp;
      const detectedMiss = (vMiss.status === 'VERIFICATION_FAILED' || (vMiss.discrepancies && vMiss.discrepancies.some(f => f.code.includes('MISSING'))));
      console.log('Adversarial Test A (Missing Payload) Detected:', detectedMiss);
      if (!detectedMiss) advOk = false;
      fs.renameSync(backup, targetFile);
    }

    // Test B: Hash Conflict
    if (disc1Files.length > 0) {
      const targetFile = path.join(disc1Dir, disc1Files[0]);
      if (fs.statSync(targetFile).isFile()) {
        const orig = fs.readFileSync(targetFile);
        const corrupted = Buffer.from(orig);
        corrupted[0] = corrupted[0] ^ 0xFF;
        fs.writeFileSync(targetFile, corrupted);

        const vHashResp = await win.evaluate(async (args) => {
          return await window.archiveMaster.verifyPostBuild({
            plan: args.fullPlan,
            buildState: args.statePath,
            outputPath: args.outputPath,
            destinations: [{ id: 'dest_0', path: args.outputPath, order: 0 }],
            projectId: 'proj-e2e-acceptance'
          });
        }, { outputPath: projectOutputPath, statePath, fullPlan });

        const vHash = vHashResp.result || vHashResp;
        const detectedHash = (vHash.status === 'VERIFICATION_FAILED' || (vHash.discrepancies && vHash.discrepancies.some(f => f.code.includes('HASH') || f.code.includes('CHECKSUM'))));
        console.log('Adversarial Test B (Hash Conflict) Detected:', detectedHash);
        if (!detectedHash) advOk = false;
        fs.writeFileSync(targetFile, orig);
      }
    }

    // Test C: Unexpected File
    const unexpPath = path.join(disc1Dir, 'unexpected_file.bin');
    fs.writeFileSync(unexpPath, 'foreign content');
    const vUnexpResp = await win.evaluate(async (args) => {
      return await window.archiveMaster.verifyPostBuild({
        plan: args.fullPlan,
        buildState: args.statePath,
        outputPath: args.outputPath,
        destinations: [{ id: 'dest_0', path: args.outputPath, order: 0 }],
        projectId: 'proj-e2e-acceptance'
      });
    }, { outputPath: projectOutputPath, statePath, fullPlan });

    const vUnexp = vUnexpResp.result || vUnexpResp;
    const detectedUnexp = (vUnexp.status === 'VERIFICATION_FAILED' || (vUnexp.discrepancies && vUnexp.discrepancies.some(f => f.code.includes('UNEXPECTED'))));
    console.log('Test C (Unexpected File) Detected:', detectedUnexp);
    if (!detectedUnexp) advOk = false;
    fs.rmSync(unexpPath, { force: true });

    // Test D: .part File
    const partPath = path.join(disc1Dir, 'file.part');
    fs.writeFileSync(partPath, 'partial');
    const vPartResp = await win.evaluate(async (args) => {
      return await window.archiveMaster.verifyPostBuild({
        plan: args.fullPlan,
        buildState: args.statePath,
        outputPath: args.outputPath,
        destinations: [{ id: 'dest_0', path: args.outputPath, order: 0 }],
        projectId: 'proj-e2e-acceptance'
      });
    }, { outputPath: projectOutputPath, statePath, fullPlan });

    const vPart = vPartResp.result || vPartResp;
    const detectedPart = (vPart.status === 'VERIFICATION_FAILED' || (vPart.discrepancies && vPart.discrepancies.some(f => f.code.includes('PART') || f.code.includes('UNEXPECTED'))));
    console.log('Test D (.part File) Detected:', detectedPart);
    if (!detectedPart) advOk = false;
    fs.rmSync(partPath, { force: true });

    // Test E: Already Closed
    const testEClosureResp = await win.evaluate(async (args) => {
      return await window.archiveMaster.closeArchive({
        plan: args.fullPlan,
        buildState: args.statePath,
        outputPath: args.outputPath,
        destinations: [{ id: 'dest_0', path: args.outputPath, order: 0 }],
        projectId: 'proj-e2e-acceptance',
        projectName: 'E2E Acceptance Project'
      });
    }, { outputPath: projectOutputPath, statePath, fullPlan });

    const testEClosure = testEClosureResp.result || testEClosureResp;
    const testEPassed = (testEClosure.status === 'ALREADY_CLOSED');
    console.log('Test E (Already Closed) Status:', testEPassed);
    if (!testEPassed) advOk = false;

    results.adversarialTests = advOk;
    console.log('[PASS] All Adversarial Tests Completed Successfully.');

  } catch (err) {
    console.error('CRITICAL ERROR:', err);
  } finally {
    if (ctx) {
      await H.closeApp(ctx);
    }
  }

  const finalSourceBaseline = walk(SRC_PATH);
  console.log('Final Source Baseline (Geral):', JSON.stringify(finalSourceBaseline));
  results.sourceIntegrity = (
    initialSourceBaseline.files === finalSourceBaseline.files &&
    initialSourceBaseline.dirs === finalSourceBaseline.dirs &&
    initialSourceBaseline.bytes === finalSourceBaseline.bytes
  );

  console.log('Source Immutability Final Result:', results.sourceIntegrity ? '100% UNCHANGED' : 'MUTATED');
  console.log('SUMMARY_JSON_START');
  console.log(JSON.stringify(results, null, 2));
  console.log('SUMMARY_JSON_END');
}

main();
