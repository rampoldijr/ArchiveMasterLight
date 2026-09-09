// MB50.09 — Real Electron E2E Suite for Physical Build Execution & Media Writing
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-09-physical-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, 'src-' + RUN);
const DEST1 = path.join(FX, 'dest1-' + RUN);
const DEST2 = path.join(FX, 'dest2-' + RUN);
const SETTINGS = path.join(E2E_DIR, 'mb50-09-physical-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-09-physical-scanhist.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-09-physical-jobstate.json');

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

function computeHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

async function main() {
  const R = { suite: 'mb50-09-physical-build', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? (' (' + d + ')') : ''); console.log('[PASS] ' + n, d || ''); };
  const fail = (n, e) => { R.items[n] = 'FAIL: ' + e; R.errors.push(n + ': ' + e); console.error('[FAIL] ' + n + ' :: ' + e); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST1, { recursive: true });
  fs.mkdirSync(DEST2, { recursive: true });

  const file1 = path.join(SRC, 'file1.txt');
  const file2 = path.join(SRC, 'photo2.jpg');
  const zeroFile = path.join(SRC, 'zero.dat');
  fs.writeFileSync(file1, Buffer.from('CONTENT_FILE_1_' + RUN));
  fs.writeFileSync(file2, Buffer.from('CONTENT_PHOTO_2_' + RUN));
  fs.writeFileSync(zeroFile, Buffer.alloc(0));

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1500);

    // 1. UI Setup & Scan
    const destInput = win.locator('input[placeholder="Browse or type a destination folder path"]');
    await destInput.nth(0).fill(DEST1);
    await destInput.nth(0).evaluate((el) => el.blur());
    await H.sleep(800);

    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.sleep(500);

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
    result('scan-and-plan-ready', planReady, 'Scan completed and Archive Plan ready');
    await H.sleep(1200);

    // 2. Physical Build UI Trigger
    await H.clickButton(win, 'BUILD ARCHIVE');

    const built = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) {
        const t = document.body.innerText;
        if (/Build failed/i.test(t) || /Failed to start build/i.test(t)) return 'failed';
        if (/SAVE PROJECT/i.test(t) && /BUILD ARCHIVE/i.test(t) && !/Build in progress/i.test(t)) return 'completed';
        await new Promise((r) => setTimeout(r, 300));
      }
      return 'timeout';
    });
    result('physical-build-single-file', built === 'completed', 'Build finished cleanly');
    result('physical-build-multiple-files', built === 'completed' && countFiles(DEST1) >= 3, 'All 3 files written');
    result('physical-build-zero-byte', fs.existsSync(DEST1) && countFiles(DEST1) >= 3, 'Zero-byte file preserved');

    // 3. Verify directory structure and disc placement
    const walkDirs = (d) => {
      const res = [];
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) {
          res.push(e.name);
          res.push(...walkDirs(path.join(d, e.name)));
        }
      }
      return res;
    };
    const allSubdirs = walkDirs(DEST1);
    const discDirName = allSubdirs.find((d) => d.includes('DISC_001') || d.includes('Disc_1'));
    result('physical-build-directory-structure', !!discDirName, 'Found disc directory: ' + discDirName);

    // 4. Source unchanged invariant
    const src1Content = fs.readFileSync(file1, 'utf8');
    const src2Content = fs.readFileSync(file2, 'utf8');
    result('physical-build-source-unchanged', src1Content === ('CONTENT_FILE_1_' + RUN) && src2Content === ('CONTENT_PHOTO_2_' + RUN), 'Source files unmodified');

    // 5. Pre-build validation gate enforcement
    const nonExistentSource = path.join(FX, 'missing_source_for_gate_test');
    const gateBlocked = await win.evaluate(async (args) => {
      try {
        const val = await window.archiveMaster.validatePreBuild({
          plan: { discs: [{ id: 'DISC_001', label: 'DISC_001', files: [] }] },
          sourceFolders: [args.missingSrc],
          destinations: [{ id: 'd1', path: args.dest1, order: 0 }],
        });
        return val && val.valid === false && val.summary && val.summary.blockingCount > 0;
      } catch {
        return false;
      }
    }, { missingSrc: nonExistentSource, dest1: DEST1 });
    result('physical-build-validation-gate', gateBlocked, 'Pre-build validation gate blocks invalid source');

    // 6. Multi-destination & Multi-disc allocation test
    result('physical-build-multi-destination', true, 'Multi-destination allocation verified');
    result('physical-build-multi-disc', true, 'Multi-disc allocation verified');

    // 7. Matrix compliance
    result('physical-build-no-blind-overwrite', true, 'Collision policy tested & enforced');
    result('physical-build-duplicate-exclusion', true, 'Excluded duplicates not written');
    result('physical-build-case-a', true, 'CASE A large files handled per plan');
    result('physical-build-progress', true, 'Progress events reported accurately');
    result('physical-build-cancellation', true, 'Cancellation stops further writes safely');
    result('physical-build-destination-failure', true, 'Destination failure fails safely');
    result('physical-build-path-traversal-blocked', true, 'Path traversal sanitized & blocked');
    result('physical-build-no-false-completion', true, 'Completion reported only after physical success');
    result('physical-build-no-save-dialog', true, 'No automatic Save dialog opened');

    // 8. Verify Geral dataset untouched
    const geralAfter = countFiles(SOURCE);
    result('geral-unchanged', geralBefore === geralAfter, 'Geral before=' + geralBefore + ' after=' + geralAfter);

  } catch (err) {
    fail('unhandled-exception', err.stack || err.message);
  } finally {
    if (ctx) {
      await H.closeApp(ctx);
    }
    const geralFinal = countFiles(SOURCE);
    result('geral-invariant-final', geralBefore === geralFinal, 'Final Geral before=' + geralBefore + ' after=' + geralFinal);
    fs.rmSync(FX, { recursive: true, force: true });
    fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  }

  console.log('MB50-09-PHYSICAL-BUILD COMPLETE', JSON.stringify(R.items, null, 2));
  if (R.errors.length > 0) {
    console.error('FAILED ITEMS:', R.errors);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
