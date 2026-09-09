// MB50.02-E — real Electron validation of the UI + language + Archive Plan
// corrections. Verifies:
//   - English is the only UI language (no Portuguese/Spanish UI strings).
//   - The first Destination Folder input is visible immediately (no "+ Add" first).
//   - "+ Add destination folder" adds further inputs (source/destination symmetry).
//   - There is NO "No destination folders registered." empty message.
//   - There is NO visible "Destination Manager" configuration panel.
//   - The Archive Configuration Safety Margin is the only Safety Margin.
//   - Archive Plan centralizes the Scan Result / planning information.
//   - Scan + build still work.
// Geral is untouched.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-02e-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'mb50-02e-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-02e-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-02e-job-state.json');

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

async function main() {
  const R = { suite: 'mb50-02e-ui-language-archiveplan', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });
  for (let i = 0; i < 20; i += 1) {
    fs.writeFileSync(path.join(SRC, `f${String(i).padStart(3, '0')}.bin`), Buffer.from(`mb50-02e fixture ${RUN} ${i}`));
  }

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    // ---- English-only UI ----
    let txt = await body();
    // Portuguese / Spanish / German / French UI tokens must not appear.
    const nonEnglish = /(não|destinos|configurados|espaço|suficiente|Lixeira|Pastas de Origem|Pasta de Destino|Arquivos|Português|Español|Deutsch|Français)/i;
    result('english-only', !nonEnglish.test(txt), 'application UI is English-only (no non-English user-facing text)');

    // ---- Destination Folders: first input visible by default ----
    const destInputCount = await win.locator(DEST_INPUT).count();
    result('first-dest-visible', destInputCount >= 1, `first destination input visible immediately (${destInputCount})`);
    result('dest-folders-label', /Destination Folders/.test(txt), 'Destination Folders is the destination surface');
    result('no-dm-panel', !/Destination Manager/.test(txt), 'no visible "Destination Manager" configuration panel');
    result('no-empty-message', !/No destination folders registered\./.test(txt), 'no "No destination folders registered." message');
    result('add-dest-button', /Add destination folder/.test(txt), '"+ Add destination folder" present');
    result('source-dest-symmetric', /Source Folders/.test(txt) && /\+ Add source folder/.test(txt), 'Source + Destination Folders symmetric');

    // ---- Add a destination (fills the visible first input) ----
    const destInput = win.locator(DEST_INPUT).nth(0);
    await destInput.fill(DEST);
    await destInput.evaluate((el) => el.blur());
    await H.sleep(900);
    const destVal = await destInput.inputValue().catch(() => '');
    txt = await body();
    result('dest-registered', destVal === DEST && /validated/.test(txt), 'destination registered + validated');

    // ---- Single Safety Margin (Archive Configuration) ----
    result('safety-margin-present', /Safety Margin/.test(txt), 'Archive Configuration Safety Margin is present');
    result('no-dest-margin', !/Safety Margin %/.test(txt) && !/Margin per Destination/.test(txt), 'no destination-level Safety Margin control');

    // ---- Source → SCAN → Archive Plan centralization ----
    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.sleep(300);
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
    result('plan-ready', planReady, 'scan → Archive Plan + BUILD ARCHIVE');
    await H.sleep(500);
    txt = await body();

    // The scan/planning information is centralized in the Archive Plan section.
    result('archive-plan-section', /Archive Plan/.test(txt), 'Archive Plan section present');
    result('scan-info-in-plan', /Scan Result/.test(txt) && /Sources:/.test(txt) && /Total size:/.test(txt), 'Scan Result info incorporated into Archive Plan');
    result('classification-in-plan', /Date classification:/.test(txt), 'date classification info in Archive Plan');
    result('capacity-in-plan', /Available capacity:/.test(txt), 'capacity preview in Archive Plan');
    result('no-redundant-section1-scan', !/Ready to scan source folder/.test(txt), 'no redundant standalone scan status in Section 1');

    // ---- Build completes (existing behavior preserved) ----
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

  console.log('MB50-02E-UI-LANGUAGE-ARCHIVEPLAN COMPLETE', JSON.stringify(R.items, null, 1));
  if (R.errors.length) process.exit(1);
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
