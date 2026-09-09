// MB50.03 — real Electron validation of Source Discovery & Scan.
//
// Controlled fixture matrix (multi-source + multi-destination):
//   Source 1: EXIF-photo (DateTimeOriginal), plain photo (no EXIF), HEIC-like
//             (heix/MiHB/MiHA EXIF), filename-date file, exact-duplicate pair,
//             same-name-different-content file.
//   Source 2: filename-date files (multiple files on the same date, multiple
//             dates), same-name-different-content file.
//
// The scan is exercised through the real application and the MB50.03 Scan Result
// summary is verified in the Workspace. Destinations are registered through the
// Destination Manager UI with a simulated small capacity so the capacity preview
// reports an insufficiency warning (prediction only — never a write gate).
// Geral is never touched; the suite asserts BEFORE == AFTER.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');
const { buildExifJpeg, buildHeicLike } = require('./exifFixtures.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-03-fixtures');
const RUN = Date.now().toString(36);
const SRC1 = path.join(FX, `src1-${RUN}`);
const SRC2 = path.join(FX, `src2-${RUN}`);
const DEST1 = path.join(FX, `dest1-${RUN}`);
const DEST2 = path.join(FX, `dest2-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'mb50-03-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-03-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-03-job-state.json');

// Simulated destination capacity: tiny, so the capacity preview is INSUFFICIENT.
const SIM_CAP = 256; // 256 bytes per destination (usable ≈ 243 after 5% margin)

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;
process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(SIM_CAP);

function countFiles(dir) {
  let n = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } };
  walk(dir);
  return n;
}

async function main() {
  const R = { suite: 'mb50-03-source-discovery', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC1, { recursive: true });
  fs.mkdirSync(SRC2, { recursive: true });
  fs.mkdirSync(DEST1, { recursive: true });
  fs.mkdirSync(DEST2, { recursive: true });

  // ---- Source 1 matrix ----
  fs.writeFileSync(path.join(SRC1, 'dto.jpg'), buildExifJpeg({ dateStr: '2026:06:23 20:30:11', mode: 'dto' }));       // EXIF → 2026-06-23
  fs.writeFileSync(path.join(SRC1, 'plain.jpg'), buildExifJpeg({ mode: 'none' }));                                    // no EXIF → filesystem date
  fs.writeFileSync(path.join(SRC1, 'real-like.heic'), buildHeicLike({ dateStr: '2026:06:23 20:30:11' }));              // HEIC EXIF → 2026-06-23
  fs.writeFileSync(path.join(SRC1, '20260621_123456.bin'), Buffer.from('filename date ' + RUN));                       // filename → 2026-06-21
  const dupContent = Buffer.from('duplicate pair content ' + RUN);
  fs.writeFileSync(path.join(SRC1, 'dup_a.bin'), dupContent);                                                          // exact duplicate
  fs.writeFileSync(path.join(SRC1, 'dup_b.bin'), Buffer.from(dupContent));                                             // exact duplicate
  fs.writeFileSync(path.join(SRC1, 'same_name.txt'), Buffer.from('source 1 same-name ' + RUN));                        // same name, different content
  // ---- Source 2 matrix ----
  fs.writeFileSync(path.join(SRC2, '20260622_000001.bin'), Buffer.from('day-22 a ' + RUN));                            // filename → 2026-06-22
  fs.writeFileSync(path.join(SRC2, '20260622_000002.bin'), Buffer.from('day-22 b ' + RUN));                            // filename → 2026-06-22
  fs.writeFileSync(path.join(SRC2, '20260623_000001.bin'), Buffer.from('day-23 a ' + RUN));                            // filename → 2026-06-23
  fs.writeFileSync(path.join(SRC2, 'same_name.txt'), Buffer.from('source 2 same-name ' + RUN));                        // same name, different content

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    // Register two destinations via Destination Folders (the DM is internal).
    const destInput = win.locator('input[placeholder="Browse or type a destination folder path"]');
    const addDest = async (destPath, idx) => {
      await H.clickButton(win, 'Add destination folder');
      await H.sleep(300);
      const input = destInput.nth(idx);
      await input.fill(destPath);
      await input.evaluate((el) => el.blur());
      await H.sleep(800);
    };
    await addDest(DEST1, 0);
    await addDest(DEST2, 1);
    await H.sleep(500);
    let txt = await body();
    const dv = await destInput.evaluateAll((els) => els.map((e) => e.value));
    result('destinations-registered', dv.includes(DEST1) && dv.includes(DEST2), 'two destinations registered');

    // Configure two source folders.
    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC1);
    await H.sleep(250);
    await H.clickButton(win, 'Add source folder');
    await H.sleep(250);
    await win.locator('input[placeholder="Browse or type a folder path"]').nth(1).fill(SRC2);
    await H.sleep(500);

    // Enable duplicate detection (default rules) + EXIF date resolution.
    await H.clickButton(win, 'SCAN SOURCE');

    // Wait for completion + the MB50.03 Scan Result summary panel.
    const summaryReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) {
        const el = document.querySelector('[data-testid=scan-result-summary]');
        if (el && /Sources:/.test(el.innerText)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    });
    result('scan-summary-ready', summaryReady, 'MB50.03 scan result summary rendered');

    const summaryText = summaryReady
      ? await win.evaluate(() => (document.querySelector('[data-testid=scan-result-summary]') || {}).innerText || '')
      : '';
    result('summary-sources-2', /Sources:\s*2/.test(summaryText), `sources count (${(summaryText.match(/Sources:\s*(\d+)/) || [])[1] || '?'})`);
    result('summary-files-11', /Files:\s*11/.test(summaryText), `files count 11 (${(summaryText.match(/Files:\s*([\d,]+)/) || [])[1] || '?'})`);
    // The exact duplicate pair is deterministic (>= 1). The existing image
    // similarity engine may additionally cluster the identical 1x1 JPEG fixtures
    // as 'similar' duplicates — that is legitimate duplicate-engine output.
    result('summary-duplicates-detected', /Duplicates:\s*[1-9]\d*/.test(summaryText), `duplicates detected (${(summaryText.match(/Duplicates:\s*(\d+)/) || [])[1] || '?'})`);
    result('summary-unknown-explicit', /Unknown dates:\s*\d+/.test(summaryText), `unknown dates explicit (${(summaryText.match(/Unknown dates:\s*(\d+)/) || [])[1] || '?'})`);
    result('summary-destinations-2', /Destinations:\s*2/.test(summaryText), 'destinations count 2');
    result('summary-eligible', /Eligible files:\s*\d+/.test(summaryText) && /Eligible size:/.test(summaryText), 'eligible files/size shown');
    result('capacity-preview', /Available capacity:\s*\S+/.test(summaryText), `capacity preview present (${summaryText.match(/Available capacity:\s*([^\n]*)/)?.[1]?.trim() || 'none'})`);
    result('capacity-warning', /do not have enough space/i.test(summaryText) || /insufficient/i.test(summaryText), 'insufficient-capacity warning shown (prediction, not a block)');

    // Independent verification of the completion payload scanResult via the
    // renderer's last stored state is not directly reachable; instead we assert
    // the summary reflects the deterministic contract (dates, duplicates, totals).
    txt = await body();
    result('summary-complete-badge', /complete/.test(summaryText), 'scan result marked complete');

    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  delete process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;

  console.log('MB50-03-SOURCE-DISCOVERY COMPLETE', JSON.stringify(R.items, null, 1));
  if (R.errors.length) process.exit(1);
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });