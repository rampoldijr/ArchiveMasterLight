// MB50.02-D — real Electron validation of Destination Folders UI /
// Destination Manager internalization.
//
// The user-facing destination surface is now a single "Destination Folders"
// list (mirroring Source Folders). There is NO visible "Destination Manager"
// configuration panel, NO destination-level Safety Margin / Size Cap. The
// Destination Manager (electron/destinationManager.cjs) remains the internal
// authority that validates, identifies, measures capacity and registers each
// destination. This suite drives the real application through the simplified
// UI and confirms: single surface, N destinations (add/validate/identity/
// capacity), ordering, revalidate, remove, scan discovery, and that no
// destination-level margin/size-cap controls exist. Geral is untouched.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-02d-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST1 = path.join(FX, `dest1-${RUN}`);
const DEST2 = path.join(FX, `dest2-${RUN}`);
const DEST3 = path.join(FX, `dest3-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'mb50-02d-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-02d-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-02d-job-state.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

const DEST_INPUT = 'input[placeholder="Browse or type a destination folder path"]';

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
  const R = { suite: 'mb50-02d-destination-folders-ui', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));

  // Add a destination row through the simplified UI: the first destination input
  // is visible by default; "+ Add destination folder" adds further inputs. Fill a
  // row's path, then blur to commit (which registers it via the Destination Manager).
  const addDestination = async (destPath, idx) => {
    if (idx > 0) {
      await H.clickButton(win, 'Add destination folder');
      await H.sleep(300);
    }
    const input = win.locator(DEST_INPUT).nth(idx);
    await input.fill(destPath);
    await input.blur();
    await H.sleep(800);
  };

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST1, { recursive: true });
  fs.mkdirSync(DEST2, { recursive: true });
  fs.mkdirSync(DEST3, { recursive: true });
  for (let i = 0; i < 30; i += 1) {
    const b = Buffer.from(`mb50-02d fixture ${RUN} ${i}`);
    fs.writeFileSync(path.join(SRC, `f${String(i).padStart(3, '0')}.bin`), b);
  }

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;
  const destValues = () => win.locator(DEST_INPUT).evaluateAll((els) => els.map((e) => e.value));
  const ROW = (i) => win.locator(DEST_INPUT).nth(i).locator('xpath=ancestor::div[contains(@class,"rounded-md")]');

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    // ---- Single user-facing destination surface ----
    let txt = await body();
    result('dest-folders-label', /Destination Folders/.test(txt), 'Destination Folders is the destination surface');
    result('no-dm-panel', !/Destination Manager/.test(txt), 'no visible "Destination Manager" configuration panel');
    result('no-dm-size-cap', !/Size Cap/.test(txt), 'no destination-level Size Cap');
    result('no-dm-margin', !/Safety Margin %/.test(txt) && !/Destination Safety Margin/.test(txt) && !/Margin per Destination/.test(txt), 'no destination-level Safety Margin');
    result('add-dest-button', /Add destination folder/.test(txt), '"+ Add destination folder" action present');
    result('source-folders-present', /Source Folders/.test(txt), 'Source Folders surface present');

    // ---- Add three destinations (path-only) ----
    await addDestination(DEST1, 0);
    await addDestination(DEST2, 1);
    await addDestination(DEST3, 2);
    await H.sleep(500);
    txt = await body();
    const three = await destValues();
    result('three-registered', three.includes(DEST1) && three.includes(DEST2) && three.includes(DEST3), 'three destination folders registered');
    result('dest1-validated', /validated/.test(txt), 'destinations validated');

    // ---- Ordering ----
    const order0 = await destValues();
    result('order-init', order0[0] === DEST1 && order0[1] === DEST2 && order0[2] === DEST3, `initial order correct (${order0.map((p) => path.basename(p)).join(', ')})`);
    // Move DEST3 (row 2) up → [DEST1, DEST3, DEST2].
    await ROW(2).getByRole('button', { name: 'Up' }).click();
    await H.sleep(600);
    const order1 = await destValues();
    result('order-reordered', order1[0] === DEST1 && order1[1] === DEST3 && order1[2] === DEST2, `reorder worked (${order1.map((p) => path.basename(p)).join(', ')})`);

    // ---- Revalidate ----
    await ROW(0).getByRole('button', { name: 'Revalidate' }).click();
    await H.sleep(700);
    txt = await body();
    const reval = await destValues();
    result('revalidate-ok', reval[0] === DEST1 && /validated/.test(txt), 'revalidate keeps the destination validated');

    // ---- Remove DEST2 (row 2) via the row remove (X) control ----
    // FolderInput row buttons: 0=Browse, 1=X(remove), 2=Up, 3=Down, 4=Revalidate.
    await ROW(2).locator('button').nth(1).click();
    await H.sleep(600);
    const order2 = await destValues();
    result('remove-works', order2.length === 2 && order2.includes(DEST1) && order2.includes(DEST3), `remove works (${order2.length} remain: ${order2.map((p) => path.basename(p)).join(', ')})`);

    // ---- Physical identity + capacity via the DM authority ----
    txt = await body();
    result('identity-shown', /Identity: media-/.test(txt) || /Identity: —/.test(txt), 'physical identity surfaced (informational)');
    result('capacity-shown', /Capacity: /.test(txt), 'capacity surfaced (informational)');

    // ---- SCAN discovers the configured destinations ----
    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.sleep(300);
    await H.clickButton(win, 'SCAN SOURCE');
    const scanReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) {
        const el = document.querySelector('[data-testid=scan-result-summary]');
        if (el && /Sources:/.test(el.innerText)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    });
    result('scan-completes', scanReady, 'scan completes with the Destination Folders configured');

    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  console.log('MB50-02D-DESTINATION-FOLDERS-UI COMPLETE', JSON.stringify(R.items, null, 1));
  if (R.errors.length) process.exit(1);
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
