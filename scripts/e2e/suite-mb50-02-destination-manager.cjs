// MB50.02-C — real Electron validation of the Destination Manager correction:
// single source of truth for Safety Margin (Archive Configuration).
//
// The user provides destination folders only. The Destination Manager UI has NO
// independent "Safety Margin %" or "Size Cap" controls — the Archive Configuration
// Safety Margin is the single value the DM consumes for capacity/usable/planning/
// authoritative write protection.
//
// Scenario: 2 destinations registered path-only; Archive Configuration Safety
// Margin set to 30%; simulated first-destination capacity so the 30% margin
// makes the authoritative guard stop after DISC_001 (usable ≈ 12.95 MB holds
// DISC_001 ≈ 12 MB but not both ≈ 22 MB); continuation on DEST2 (real capacity)
// completes; the canonical .archive records the applied (Archive Configuration)
// Safety Margin and the physical destination identity. Geral is never touched.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-02c-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST1 = path.join(FX, `dest1-${RUN}`);
const DEST2 = path.join(FX, `dest2-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'mb50-02c-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-02c-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-02c-job-state.json');

const FILES = 60;
const FILE_BYTES = 300 * 1024;
// ~18 MB across 60 files → 10 MB custom DISC profile, Safety Margin 10% →
// effective ≈ 9 MB → 2 discs. Simulated DEST1 usable = 0.90 × 15 MB ≈ 13.5 MB
// (holds DISC_001 ≈ 11 MB but not both ≈ 22 MB).
const SIM_CAP = 15000000;
// Archive Configuration Safety Margin (the SINGLE configurable margin). 10% is
// used so a real C:\\ continuation destination (82% full) retains usable capacity
// (free 18% − 10% reserve ≈ 19 GB) — proving the DM consumes the Archive value.
const SAFETY_MARGIN = 10;

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;
process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(SIM_CAP);
process.env.ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS = DEST2;

function countFiles(dir) {
  let n = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } };
  walk(dir);
  return n;
}
function walkAll(dir, depth = 0, out = []) {
  if (depth > 4) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkAll(p, depth + 1, out);
    else out.push(p);
  }
  return out;
}

async function main() {
  const R = { suite: 'mb50-02c-destination-manager-correction', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST1, { recursive: true });
  fs.mkdirSync(DEST2, { recursive: true });
  const base = Buffer.alloc(FILE_BYTES, 0x42);
  for (let i = 0; i < FILES; i += 1) {
    const b = Buffer.from(base);
    b.writeUInt32LE(i + 1, 0);
    b.writeUInt32LE(i + 1, FILE_BYTES - 4);
    fs.writeFileSync(path.join(SRC, `f${String(i).padStart(3, '0')}.bin`), b);
  }

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    // ---- Archive Configuration Safety Margin = (single source of truth) ----
    const customSelected = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 10000) {
        const card = [...document.querySelectorAll('button')].find((b) => (b.innerText || '').trim() === 'Custom');
        if (card) { card.click(); return true; }
        await new Promise((r) => setTimeout(r, 150));
      }
      return false;
    });
    result('custom-profile', customSelected, 'Custom profile selected');
    await H.sleep(300);
    const archiveSection = win.locator('section').filter({ hasText: 'Archive Configuration' });
    await archiveSection.locator('label', { hasText: 'Custom Size' }).locator('..').locator('input').fill('10');
    await archiveSection.locator('label', { hasText: 'Custom Size' }).locator('..').locator('select').selectOption('MB');
    await H.sleep(300);
    await archiveSection.locator('label', { hasText: 'Safety Margin' }).locator('..').locator('input').fill(String(SAFETY_MARGIN));
    await H.sleep(500);

    // ---- Destination Folders is the single surface; the DM is internal ----
    let txt = await body();
    result('no-dm-panel', !/Destination Manager/.test(txt), 'no visible "Destination Manager" panel');
    result('no-dm-size-cap', !/Size Cap/.test(txt), 'no per-destination Size Cap');
    result('no-dm-margin-input', !/dm-margin/.test(txt) && !/Safety Margin %/.test(txt), 'no independent Safety Margin control');
    result('single-safety-margin-present', /Safety Margin/.test(txt), 'Archive Configuration Safety Margin is present (the single source)');

    const DEST_INPUT = 'input[placeholder="Browse or type a destination folder path"]';
    const destValues = () => win.locator(DEST_INPUT).evaluateAll((els) => els.map((e) => e.value));
    // Add a destination via the simplified Destination Folders interaction.
    // The first destination input is visible by default; "+ Add destination folder"
    // adds further inputs.
    const addDest = async (destPath, idx) => {
      if (idx > 0) {
        await H.clickButton(win, 'Add destination folder');
        await H.sleep(300);
      }
      const input = win.locator(DEST_INPUT).nth(idx);
      await input.fill(destPath);
      await input.blur();
      await H.sleep(800);
    };

    // ---- Register one destination (DEST1) path-only via the simplified interface ----
    await addDest(DEST1, 0);
    await H.sleep(500);
    txt = await body();
    const dv0 = await destValues();
    result('dest1-registered', dv0[0] === DEST1 && /validated/.test(txt), 'DEST1 registered + validated');
    result('primary-synced', dv0[0] === DEST1, 'primary destination synced to destinations[0]');
    // The destination row shows informational capacity (never a per-destination margin).
    result('capacity-informational', /Capacity: /.test(txt), 'destination row shows informational capacity');

    // ---- Invalid destination still rejected (honest, no silent substitution) ----
    const badPath = path.join(FX, 'does-not-exist-xyz');
    await H.clickButton(win, 'Add destination folder');
    await H.sleep(300);
    const badInput = win.locator(DEST_INPUT).last();
    await badInput.fill(badPath);
    await badInput.blur();
    await H.sleep(500);
    await win.evaluate(() => {
      const s = [...document.querySelectorAll('summary')].find((x) => /Show log/.test(x.textContent || ''));
      if (s && !(s.parentElement || {}).open) s.click();
    });
    const rejected = await win.evaluate(async (text) => {
      const start = Date.now();
      while (Date.now() - start < 10000) {
        if (document.body.innerText.includes(text)) return true;
        await new Promise((r) => setTimeout(r, 200));
      }
      return false;
    }, 'Destination rejected');
    result('invalid-rejected', rejected, 'invalid destination rejected');

    // ---- Source → SCAN ----
    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.sleep(400);
    await H.clickButton(win, 'SCAN SOURCE');
    const planReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 30000) {
        const t = document.body.innerText;
        if (/Archive Plan/.test(t) && /BUILD ARCHIVE/i.test(t)) return true;
        await new Promise((r) => setTimeout(r, 200));
      }
      return false;
    });
    result('plan-ready', planReady, 'scan → Archive Plan + BUILD ARCHIVE');

    // ---- BUILD on DEST1 → stops at the authoritative (single-source margin) usable limit ----
    await H.clickButton(win, 'BUILD ARCHIVE');
    const stoppedForCapacity = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 90000) {
        const t = document.body.innerText;
        if (/Destination capacity limit reached/.test(t)) return 'limit';
        if (/Build failed/i.test(t) || /Failed to start build/i.test(t)) return 'failed';
        if (/SAVE PROJECT/i.test(t) && /BUILD ARCHIVE/i.test(t) && !/Build in progress/i.test(t)) return 'idle-again';
        await new Promise((r) => setTimeout(r, 300));
      }
      return 'timeout';
    });
    result('authoritative-margin-stop', stoppedForCapacity === 'limit', `build safely stopped at the ${SAFETY_MARGIN}% Archive-Config-margin usable limit (${stoppedForCapacity})`);
    result('continue-button', /CONTINUE BUILD/i.test(await body()), 'CONTINUE BUILD shown');

    // DEST1 wrote DISC_001 before the authoritative stop.
    const dest1Files = walkAll(DEST1);
    result('disc1-written', dest1Files.some((f) => / - DISC_001/.test(path.dirname(f))), 'DISC_001 written on DEST1');

    // ---- Continue on DEST2 (real/exempt capacity) → complete ----
    // Re-point the primary destination (row 0) to DEST2 through Destination Folders.
    const dest0Input = win.locator('input[placeholder="Browse or type a destination folder path"]').nth(0);
    await dest0Input.fill(DEST2);
    await dest0Input.evaluate((el) => el.blur());
    await H.sleep(1200);
    const afterRepoint = await destValues();
    R.items['repoint-values'] = afterRepoint.join(' | ');
    if (afterRepoint[0] !== DEST2) {
      result('repoint-committed', false, `primary destination re-point did not commit (${afterRepoint.join(' | ')})`);
    } else {
      result('repoint-committed', true, 'primary destination re-pointed to DEST2');
      await H.clickButton(win, 'CONTINUE BUILD');
    await H.sleep(1000);
    const continued = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 240000) {
        // Capture an alert/dialog if the continuation build rejected.
        const dlg = [...document.querySelectorAll('[role=alertdialog], [role=dialog]')].map((x) => x.innerText.slice(0, 300));
        if (dlg.length) return `dialog: ${dlg.join(' | ')}`;
        const t = document.body.innerText;
        if (/Build failed/i.test(t) || /Failed to start build/i.test(t)) return 'failed';
        if (/SAVE PROJECT/i.test(t) && /BUILD ARCHIVE/i.test(t) && !/CONTINUE BUILD/i.test(t) && !/Build in progress/i.test(t)) return 'completed';
        await new Promise((r) => setTimeout(r, 400));
      }
      return 'timeout';
    });
    if (String(continued).startsWith('dialog')) {
      R.items['continuation-dialog'] = String(continued);
      console.log('[diag] continuation dialog:', String(continued));
    }
    result('continuation-completes', continued === 'completed', `continued on DEST2 → completed (${continued})`);
    await H.sleep(800);
    }

    // ---- Canonical .archive: destination records carry the applied Archive Config margin + identity ----
    const allFiles = walkAll(DEST1);
    const rootArchivePath = allFiles.find((f) => f.endsWith('.archive') && !/ - DISC_/.test(path.dirname(f))) || null;
    if (rootArchivePath) {
      const idx = JSON.parse(fs.readFileSync(rootArchivePath, 'utf8'));
      result('index-complete', idx.project.status === 'complete', `project status ${idx.project.status}`);
      const dests = Array.isArray(idx.destinations) ? idx.destinations : [];
      result('archive-destinations', dests.length >= 2, `${dests.length} destination records`);
      const dest1Rec = dests.find((d) => d.path && d.path.startsWith(DEST1));
      const dest2Rec = dests.find((d) => d.path && d.path.startsWith(DEST2));
      result('dest1-identity', !!(dest1Rec && dest1Rec.mediaId && /^media-/.test(dest1Rec.mediaId)), 'DEST1 physical identity recorded');
      // The applied margin is the Archive Configuration value (single source).
      result('dest1-margin-single', dest1Rec && dest1Rec.safetyMarginPercent === SAFETY_MARGIN, `.archive records the single source margin (${dest1Rec?.safetyMarginPercent})`);
      result('dest2-identity', !!(dest2Rec && dest2Rec.mediaId && /^media-/.test(dest2Rec.mediaId)), 'DEST2 physical identity recorded');
      result('files-preserved', (idx.files || []).length >= FILES, `${idx.files?.length || 0} file records`);
      result('daypart-null', (idx.files || []).every((f) => f.dayPart === null), 'file-level dayPart preserved (null)');
    } else {
      result('index-complete', false, 'no root .archive');
    }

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
  delete process.env.ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS;

  console.log('MB50-02C-DESTINATION-MANAGER-CORRECTION COMPLETE', JSON.stringify(R.items, null, 1));
  if (R.errors.length) process.exit(1);
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
