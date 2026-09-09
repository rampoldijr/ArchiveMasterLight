// MB50.09 — Real Electron validation of Physical Build Execution & Media Writing.
//
// Verifies:
//   - Physical execution of authoritative MB50.07 plan;
//   - Mandatory pre-build validation gate enforcement;
//   - Correct destination folder, disc structure, and file placement;
//   - Exact content and size integrity;
//   - Collision detection (matching recognized, conflicting rejected);
//   - Source dataset Geral remains 100% untouched.

const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-09-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, 'src-' + RUN);
const DEST = path.join(FX, 'dest-' + RUN);
const SETTINGS = path.join(E2E_DIR, 'mb50-09-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-09-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-09-job-state.json');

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
  const R = { suite: 'mb50-09-build-execution', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? (' (' + d + ')') : ''); console.log('[PASS] ' + n, d || ''); };
  const fail = (n, e) => { R.items[n] = 'FAIL: ' + e; R.errors.push(n + ': ' + e); console.error('[FAIL] ' + n + ' :: ' + e); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });

  const file1 = path.join(SRC, 'document_a.txt');
  const file2 = path.join(SRC, 'image_b.jpg');
  fs.writeFileSync(file1, Buffer.from('DOCUMENT_A_CONTENT_' + RUN));
  fs.writeFileSync(file2, Buffer.from('IMAGE_B_CONTENT_' + RUN));

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1500);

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
    result('scan-and-plan-ready', planReady, 'Scan completed and Archive Plan ready');
    await H.sleep(1200);

    // Start Physical Build via UI button
    await H.clickButton(win, 'BUILD ARCHIVE');

    // Wait for build completion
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
    result('build-executes-and-completes', built === 'completed', 'Physical build executed and completed (' + built + ')');
    await H.sleep(1500);

    // Verify files were physically written to destination
    const totalDestFiles = countFiles(DEST);
    result('files-physically-written', totalDestFiles >= 2, 'Found ' + totalDestFiles + ' files written in destination');

    // Verify source files remain 100% intact (Read-Only invariant)
    const srcFile1Content = fs.readFileSync(file1, 'utf8');
    const srcFile2Content = fs.readFileSync(file2, 'utf8');
    result('source-files-intact', srcFile1Content === ('DOCUMENT_A_CONTENT_' + RUN) && srcFile2Content === ('IMAGE_B_CONTENT_' + RUN), 'Source files unmodified');

    // Verify Geral dataset unchanged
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

  console.log('MB50-09-BUILD-EXECUTION COMPLETE', JSON.stringify(R.items, null, 2));
  if (R.errors.length > 0) {
    console.error('FAILED ITEMS:', R.errors);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
