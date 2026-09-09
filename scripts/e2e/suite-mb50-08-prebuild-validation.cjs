// MB50.08 — Real Electron validation of Pre-Build Validation & Conflict Resolution engine.
//
// Verifies:
//   - Live pre-build validation through window.archiveMaster.validatePreBuild;
//   - Unchanged project is VALID and READY TO BUILD (blockingCount === 0);
//   - Missing source produces SOURCE_MISSING (BLOCKING);
//   - Missing destination produces BLOCKING conflict;
//   - Modified file produces FILE_SIZE_CHANGED / SHA256_MISMATCH (BLOCKING);
//   - Zero-byte files remain INFORMATIONAL and VALID;
//   - Zero physical writes to destinations during validation;
//   - Geral dataset remains 100% untouched (before == after).
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-08-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'mb50-08-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-08-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-08-job-state.json');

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
  const R = { suite: 'mb50-08-prebuild-validation', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });

  const file1 = path.join(SRC, 'file1.txt');
  const file2 = path.join(SRC, 'photo2.jpg');
  const file3 = path.join(SRC, 'empty.bin');
  fs.writeFileSync(file1, Buffer.from('file 1 payload ' + RUN));
  fs.writeFileSync(file2, Buffer.from('photo 2 payload ' + RUN));
  fs.writeFileSync(file3, Buffer.alloc(0)); // zero-byte file

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    // Register Destination
    const destInput = win.locator('input[placeholder="Browse or type a destination folder path"]');
    await destInput.nth(0).fill(DEST);
    await destInput.nth(0).evaluate((el) => el.blur());
    await H.sleep(900);

    // Register Source
    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.sleep(500);

    // Scan
    await H.clickButton(win, 'SCAN SOURCE');
    const planReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) {
        const t = document.body.innerText;
        if (/Archive Plan/i.test(t) && /Discs Required/i.test(t)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    });
    result('archive-plan-ready-after-scan', planReady, 'Archive Plan rendered after scan');
    await H.sleep(1200);

    // 1. Validate unchanged state via real preload bridge
    const file1Size = fs.statSync(file1).size;
    const file2Size = fs.statSync(file2).size;
    const file3Size = fs.statSync(file3).size;

    const validationUnchanged = await win.evaluate(async (args) => {
      const plan = {
        totalBytes: args.f1Size + args.f2Size + args.f3Size,
        distributionFeasible: true,
        discs: [{
          id: 'DISC_001',
          label: 'DISC_001',
          destinationPath: args.dest,
          totalBytes: args.f1Size + args.f2Size + args.f3Size,
          files: [
            { path: args.file1, name: 'file1.txt', sizeBytes: args.f1Size },
            { path: args.file2, name: 'photo2.jpg', sizeBytes: args.f2Size },
            { path: args.file3, name: 'empty.bin', sizeBytes: args.f3Size },
          ],
        }],
      };

      return await window.archiveMaster.validatePreBuild({
        plan,
        sourceFolders: [args.src],
        destinations: [{ id: 'd1', path: args.dest, order: 0 }],
      });
    }, { src: SRC, dest: DEST, file1, file2, file3, f1Size: file1Size, f2Size: file2Size, f3Size: file3Size });

    result(
      'prebuild-validate-unchanged-project',
      validationUnchanged && validationUnchanged.valid === true && validationUnchanged.readyToBuild === true,
      `valid=${validationUnchanged?.valid}, blocking=${validationUnchanged?.summary?.blockingCount}`
    );

    // 2. Validate missing source conflict
    const validationMissingSrc = await win.evaluate(async (args) => {
      const missingPath = args.dest + '_missing_source_path';
      return await window.archiveMaster.validatePreBuild({
        plan: { discs: [{ id: 'DISC_001', label: 'DISC_001', files: [] }] },
        sourceFolders: [missingPath],
        destinations: [{ id: 'd1', path: args.dest, order: 0 }],
      });
    }, { dest: DEST });

    result(
      'prebuild-validate-missing-source-blocking',
      validationMissingSrc && validationMissingSrc.valid === false && validationMissingSrc.conflicts.some((c) => c.code === 'SOURCE_MISSING' && c.severity === 'BLOCKING'),
      'SOURCE_MISSING correctly flagged as BLOCKING'
    );

    // 3. Validate missing destination conflict
    const validationMissingDest = await win.evaluate(async (args) => {
      const missingDestPath = args.dest + '_missing_dest_path';
      return await window.archiveMaster.validatePreBuild({
        plan: { discs: [{ id: 'DISC_001', label: 'DISC_001', files: [] }] },
        sourceFolders: [args.src],
        destinations: [{ id: 'd1', path: missingDestPath, order: 0 }],
      });
    }, { src: SRC, dest: DEST });

    result(
      'prebuild-validate-missing-dest-blocking',
      validationMissingDest && validationMissingDest.valid === false && validationMissingDest.conflicts.some((c) => c.category === 'destination' && c.severity === 'BLOCKING'),
      'Destination missing correctly flagged as BLOCKING'
    );

    // 4. Validate file size change detection
    const validationFileSize = await win.evaluate(async (args) => {
      const dummyPlan = {
        discs: [{
          id: 'DISC_001',
          label: 'DISC_001',
          files: [{ path: args.file1, name: 'file1.txt', sizeBytes: 99999 }], // Expected 99999 bytes
        }],
      };
      return await window.archiveMaster.validatePreBuild({
        plan: dummyPlan,
        sourceFolders: [args.src],
        destinations: [{ id: 'd1', path: args.dest, order: 0 }],
      });
    }, { src: SRC, dest: DEST, file1 });

    result(
      'prebuild-validate-file-size-changed',
      validationFileSize && validationFileSize.valid === false && validationFileSize.conflicts.some((c) => c.code === 'FILE_SIZE_CHANGED' && c.severity === 'BLOCKING'),
      'FILE_SIZE_CHANGED correctly detected as BLOCKING'
    );

    // 5. Validate zero-byte file handling (informational, not blocking)
    const validationZeroByte = await win.evaluate(async (args) => {
      const dummyPlan = {
        discs: [{
          id: 'DISC_001',
          label: 'DISC_001',
          files: [{ path: args.file3, name: 'empty.bin', sizeBytes: 0 }],
        }],
      };
      return await window.archiveMaster.validatePreBuild({
        plan: dummyPlan,
        sourceFolders: [args.src],
        destinations: [{ id: 'd1', path: args.dest, order: 0 }],
      });
    }, { src: SRC, dest: DEST, file3 });

    result(
      'prebuild-validate-zero-byte-file-allowed',
      validationZeroByte && validationZeroByte.valid === true && validationZeroByte.conflicts.some((c) => c.code === 'ZERO_BYTE_FILE' && c.severity === 'INFORMATIONAL'),
      'ZERO_BYTE_FILE correctly recorded as INFORMATIONAL without blocking'
    );

    // 6. Verify zero physical writes were performed to destination folder
    const destFilesAfter = fs.readdirSync(DEST).filter((f) => !f.startsWith('.'));
    result('prebuild-validate-zero-physical-writes', destFilesAfter.length === 0, `destination file count=${destFilesAfter.length}`);

    // 7. Verify Geral dataset untouched
    const geralAfter = countFiles(SOURCE);
    result('geral-dataset-untouched', geralBefore === geralAfter, `before=${geralBefore} after=${geralAfter}`);

  } catch (err) {
    fail('fatal-e2e-error', err instanceof Error ? err.stack || err.message : String(err));
  } finally {
    if (ctx) {
      try { await ctx.app.close(); } catch { /* ignore */ }
    }
    fs.rmSync(FX, { recursive: true, force: true });
    fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  }

  console.log(JSON.stringify(R, null, 2));
  if (R.errors.length > 0) process.exit(1);
}

main();
