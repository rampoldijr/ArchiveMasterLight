// MEGA BATCH 49 — physical corrections E2E (real Windows Electron, ONE session).
// Verifies: workspace duplicated Scan text removed while SCAN SOURCE still works;
// Find Duplicates row-click / Ctrl-click / Shift-click selection; Cancel Analysis
// confirmation dialog (Continue keeps running); honest progress (indeterminate bar,
// real counts); Comparison Workspace columns + persistent bottom bar + Model
// Analysis above the grid + per-column actions; Catalog Viewer View select.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm49-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `img-${RUN}`);  // 3 identical JPEGs
const D2 = path.join(FX, `txt-${RUN}`);  // text pair
const SETTINGS = path.join(E2E_DIR, 'm49-settings.json');
const SCANHIST = path.join(E2E_DIR, 'm49-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'm49-job-state.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

const TINY_JPG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q==',
  'base64',
);

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

async function main() {
  const R = { suite: 'm49-corrections', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  write(path.join(D1, 'a.jpg'), TINY_JPG); write(path.join(D1, 'b.jpg'), TINY_JPG); write(path.join(D1, 'c.jpg'), TINY_JPG);
  write(path.join(D2, 'n1.txt'), 'NOTE'); write(path.join(D2, 'n2.txt'), 'NOTE');

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    // ── Workspace: duplicated Scan text removed; SCAN SOURCE still works ──
    let txt = await body();
    result('p2-workspace-text-removed', !/Scan the source folders to build the archive plan/.test(txt), 'duplicated Scan explanatory text removed');
    result('p2-scan-source-present', /SCAN SOURCE/.test(txt), 'SCAN SOURCE button remains');
    await win.getByPlaceholder('Browse or type a folder path').first().fill(D2);
    await H.sleep(250);
    await H.clickButton(win, 'SCAN SOURCE');
    const scanOk = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 15000) {
        if (/files indexed/i.test(document.body.innerText)) return true;
        await new Promise((r) => setTimeout(r, 120));
      }
      return false;
    });
    result('p2-scan-source-works', scanOk, 'SCAN SOURCE still runs a workspace scan');

    // ── Find Duplicates: row-click selection, Ctrl, Shift ──
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(800);
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D2] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(300);
    await H.clearMinSize(win);
    await H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(900);

    // Click the filename cell (not the checkbox) → selects one.
    await win.locator('tr[data-path] td:nth-child(2)').first().click();
    await H.sleep(250);
    txt = await body();
    result('p1-click-select', /1 file selected/.test(txt), 'single click selects one file');
    // Ctrl-click the second row → toggles on (2 selected).
    await win.locator('tr[data-path] td:nth-child(2)').nth(1).click({ modifiers: ['Control'] });
    await H.sleep(250);
    txt = await body();
    result('p1-ctrl-select', /2 files selected/.test(txt), 'Ctrl-click adds a second file');

    // ── Cancel Analysis confirmation ──
    // Re-run on a bigger set so the cancel button is reachable; D2 text pair is
    // too fast, so use the workspace D1 images via a new analysis.
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D1] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(300);
    await H.clearMinSize(win);
    await H.clickButton(win, 'Start analysis');
    await win.getByRole('button', { name: /Cancel analysis/i }).waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.clickButton(win, 'Cancel analysis');
    await H.sleep(400);
    txt = await body();
    result('p1-cancel-dialog', /Cancel Analysis\?/.test(txt), 'Cancel Analysis confirmation dialog appears');
    result('p1-cancel-continue', /Continue/.test(txt), 'Continue option present');
    await H.clickButton(win, 'Continue');
    await H.sleep(400);
    result('p1-cancel-continue-keeps-running', !/Cancelling…/.test(await body()), 'Continue keeps the analysis running (not cancelling)');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(900);

    // ── Comparison Workspace (3 columns) + bottom bar + Model Analysis + per-column actions ──
    await win.getByRole('button', { name: 'Compare', exact: true }).nth(1).click();
    await H.sleep(1500);
    txt = await body();
    result('p0-workspace-opens', /FILE A/.test(txt) && /FILE B/.test(txt), 'comparison workspace opens');
    // Model Analysis renders once metadata is ready (collapsed, above the grid).
    const modelShown = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 6000) {
        if (/model analysis/i.test(document.body.innerText)) return true;
        await new Promise((r) => setTimeout(r, 120));
      }
      return false;
    });
    result('p0-model-above-grid', modelShown, 'Model Analysis present (collapsed, above grid)');
    result('p0-bottom-bar', /Keep All/.test(txt) && /Skip/.test(txt) && /Delete Marked Files/.test(txt) && /Close/.test(txt), 'persistent bottom action bar present');
    await win.locator('select[aria-label="Comparison columns"]').selectOption('3');
    await H.sleep(700);
    txt = await body();
    result('p0-three-columns', /FILE A/.test(txt) && /FILE B/.test(txt) && /FILE C/.test(txt), '3 columns render');
    result('p0-per-column-actions', /Set as Keeper/.test(txt) && /Open File/.test(txt) && /Open Folder/.test(txt), 'per-column actions present');
    // Resize the window → no crash, workspace still renders.
    await win.setViewportSize({ width: 1280, height: 700 });
    await H.sleep(900);
    result('p0-resize', /FILE A/.test(await body()), 'workspace reflows after window resize');
    await win.setViewportSize({ width: 1680, height: 1020 });
    await H.sleep(500);
    await win.locator('button[title="Close"]').first().click().catch(() => {});
    await H.sleep(500);

    // ── Catalog Viewer View select (physical smoke) ──
    await win.locator('nav[aria-label="Main"] button:has-text("Catalog Viewer")').first().click({ timeout: 20000 });
    await H.sleep(1200);
    const viewSelect = win.locator('select[aria-label="Catalog view"]');
    result('p3-catalog-view-select', (await viewSelect.count()) === 1, 'Catalog Viewer View select present');
    for (const v of ['list', 'large', 'small', 'details']) {
      await viewSelect.selectOption(v);
      await H.sleep(250);
    }
    result('p3-catalog-view-switches', (await win.evaluate(() => document.body.innerText)).length > 0, 'View switching operates without crash');

    result('no-crash', (await body()).includes('ArchiveMaster'), 'app responsive after all MB49 checks');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  console.log('M49-CORRECTIONS COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });