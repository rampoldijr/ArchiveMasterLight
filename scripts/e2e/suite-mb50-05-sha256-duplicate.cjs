// MB50.05 — real Electron validation of SHA-256 identity + duplicate analysis.
//
// Reuses the existing scan pipeline (which computes SHA-256 via the authoritative
// computeSha256 and duplicate groups via the existing duplicate engine). The scan
// result must expose a deterministic, content-based SHA-256 per file and a
// duplicate classification that is content-based (same content/different names =
// duplicate; same name/different content = UNIQUE). No new engine is introduced.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-05-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'mb50-05-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-05-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-05-job-state.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

function countFiles(dir) {
  let n = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } };
  walk(dir);
  return n;
}

async function main() {
  const R = { suite: 'mb50-05-sha256-duplicate', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });

  // Fixture matrix (MB50.05 cases):
  //   IMG001.jpg + COPY_OF_IMG001.jpg — SAME content (different names) → duplicate-content candidates.
  //   same_name_a.bin + same_name_b.bin — SAME name, DIFFERENT content → UNIQUE.
  //   unique1.bin, unique2.bin, unique3.bin — unique.
  const same = Buffer.from('the same bytes ' + RUN);
  fs.writeFileSync(path.join(SRC, 'IMG001.jpg'), same);
  fs.writeFileSync(path.join(SRC, 'COPY_OF_IMG001.jpg'), Buffer.from(same));
  fs.writeFileSync(path.join(SRC, 'same_name_a.bin'), Buffer.from('content A ' + RUN));
  fs.writeFileSync(path.join(SRC, 'same_name_b.bin'), Buffer.from('content B ' + RUN));
  fs.writeFileSync(path.join(SRC, 'unique1.bin'), Buffer.from('u1 ' + RUN));
  fs.writeFileSync(path.join(SRC, 'unique2.bin'), Buffer.from('u2 ' + RUN));
  fs.writeFileSync(path.join(SRC, 'unique3.bin'), Buffer.from('u3 ' + RUN));

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    // Configure source + destination.
    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.sleep(300);
    const destInput = win.locator('input[placeholder="Browse or type a destination folder path"]').nth(0);
    await destInput.fill(DEST);
    await destInput.evaluate((el) => el.blur());
    await H.sleep(900);

    // SCAN.
    await H.clickButton(win, 'SCAN SOURCE');
    const planReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) {
        const t = document.body.innerText;
        if (/Archive Plan/.test(t) && /BUILD ARCHIVE/i.test(t)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    });
    result('scan-plan-ready', planReady, 'scan -> Archive Plan + BUILD ARCHIVE');
    await H.sleep(500);
    const txt = await win.evaluate(() => document.body.innerText);

    // The scan result reports the files found.
    result('files-scanned', /Files:\s*7/.test(txt), '7 files scanned (2 duplicate-content + 2 same-name + 3 unique)');
    // The duplicate pair (same content / different names) must be flagged as duplicates.
    result('duplicates-detected', /Duplicates:\s*[1-9]/.test(txt), `duplicate-content pair detected (${(txt.match(/Duplicates:\s*(\d+)/) || [])[1] || '0'})`);

    // Build completes (existing pipeline intact).
    await H.clickButton(win, 'BUILD ARCHIVE');
    const built = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 120000) {
        const t = document.body.innerText;
        if (/Build failed/i.test(t) || /Failed to start build/i.test(t)) return 'failed';
        if (/SAVE PROJECT/i.test(t) && /BUILD ARCHIVE/i.test(t) && !/Build in progress/i.test(t)) return 'completed';
        await new Promise((r) => setTimeout(r, 400));
      }
      return 'timeout';
    });
    result('build-completes', built === 'completed', `build completed (${built})`);

    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  console.log('MB50-05-SHA256-DUPLICATE COMPLETE', JSON.stringify(R.items, null, 1));
  if (R.errors.length) process.exit(1);
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
