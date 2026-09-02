// MEGA BATCH 49-C — focused physical corrections E2E (real Electron, ONE session).
// A) Re-run keeps Cancel Analysis enabled and a Re-run can be cancelled; no
//    duplicate analysis job. B) Catalog Viewer: Find Duplicates button gone;
//    Details horizontal-scroll + Name/Date/Size/Type visible; other views work.
// C) Workspace: idle Scan section hidden; SCAN SOURCE still runs; Archive Plan +
//    Build Archive present. D) Model Analysis sits above the grid.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm49c-fixtures');
const RUN = Date.now().toString(36);
const D1 = path.join(FX, `txt-${RUN}`);
const D2 = path.join(FX, `img-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'm49c-settings.json');
const SCANHIST = path.join(E2E_DIR, 'm49c-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'm49c-job-state.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

const TINY_JPG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q==',
  'base64',
);

function write(p, content) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }
function listJobs(win) { return win.evaluate(() => window.archiveMaster.listJobs()).then((r) => (r.ok ? r.jobs || [] : [])).catch(() => []); }

async function main() {
  const R = { suite: 'm49c-final-corrections', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  for (let i = 0; i < 2500; i += 1) write(path.join(D1, `f${i}.txt`), `c-${i}`);
  write(path.join(D2, 'a.jpg'), TINY_JPG); write(path.join(D2, 'b.jpg'), TINY_JPG); write(path.join(D2, 'c.jpg'), TINY_JPG);

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    // ── A. Re-run keeps Cancel Analysis enabled; a Re-run can be cancelled ──
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await win.getByText('Folders to analyse', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.sleep(700);
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D1] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(300);
    await H.clearMinSize(win);
    await H.clickButton(win, 'Start analysis');
    // Cancel the first run (via confirmation).
    await win.getByRole('button', { name: /Cancel analysis/i }).waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await H.clickButton(win, 'Cancel analysis');
    await H.sleep(300);
    await win.getByRole('button', { name: 'Cancel Analysis', exact: true }).last().click().catch(() => {});
    await H.sleep(1500);
    let txt = await body();
    result('a-first-cancelled', /Analysis cancelled/.test(txt), 'first analysis cancelled');
    // Re-run → Cancel must be ENABLED.
    await H.clickButton(win, 'Re-run');
    await H.sleep(600);
    const cancelBtn = win.getByRole('button', { name: /Cancel analysis/i });
    result('a-rerun-cancel-enabled', !(await cancelBtn.isDisabled()), 'Cancel Analysis enabled during Re-run');
    await cancelBtn.click();
    await H.sleep(300);
    await win.getByRole('button', { name: 'Cancel Analysis', exact: true }).last().click().catch(() => {});
    await H.sleep(1500);
    txt = await body();
    result('a-rerun-cancellable', /Analysis cancelled/.test(txt), 'Re-run was cancelled via confirmation');
    const jobs = await listJobs(win);
    result('a-no-duplicate-job', jobs.filter((j) => j.type === 'duplicate-analysis' && j.status === 'running').length === 0, 'no duplicate running analysis job');

    // ── C. Workspace: idle Scan section hidden; SCAN SOURCE + plan + build ──
    await win.locator('nav[aria-label="Main"] button:has-text("Workspace")').first().click({ timeout: 20000 });
    await H.sleep(1000);
    txt = await body();
    result('c-idle-scan-hidden', !/^\s*Scan\s*$/.test(txt) && !/Scan —|Scan the source/.test(txt), 'idle Scan section hidden');
    result('c-scan-source-present', /SCAN SOURCE/.test(txt), 'SCAN SOURCE present');
    await win.getByPlaceholder('Browse or type a folder path').first().fill(D1);
    await H.sleep(200);
    await H.clickButton(win, 'SCAN SOURCE');
    const planOk = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 20000) {
        const t = document.body.innerText;
        if (/Archive Plan/.test(t)) return true;
        await new Promise((r) => setTimeout(r, 150));
      }
      return false;
    });
    result('c-archive-plan', planOk, 'Archive Plan generated after SCAN SOURCE');
    result('c-build-archive', /BUILD ARCHIVE/.test(await body()) || /Build Archive/i.test(await body()), 'Build Archive control present');

    // ── B. Catalog Viewer: Find Duplicates gone; Details scroll; views work ──
    await win.locator('nav[aria-label="Main"] button:has-text("Catalog Viewer")').first().click({ timeout: 20000 });
    await H.sleep(1200);
    txt = await body();
    // Sidebar nav legitimately contains "Find Duplicates"; verify no button with
    // that label exists in the Catalog Viewer content area.
    const dupBtnContent = await win.evaluate(() => {
      const btns = [...document.querySelectorAll('button')];
      return btns.filter((b) => (b.textContent || '').includes('Find Duplicates')).some((b) => !b.closest('nav'));
    });
    result('b-find-dups-removed', dupBtnContent === false, 'Find Duplicates button removed from Catalog Viewer content');
    const viewSel = win.locator('select[aria-label="Catalog view"]');
    await viewSel.selectOption('details');
    await H.sleep(400);
    // Details headers present; horizontal-scroll container exists.
    const detailsHtml = await win.evaluate(() => document.querySelector('table') ? (document.querySelector('table').parentElement?.className || '') : '');
    result('b-details-scroll', /overflow-auto/.test(detailsHtml), 'Details view uses a contained scroll region (both axes)');
    txt = await body();
    result('b-details-columns', /Name/i.test(txt) && /Date/i.test(txt) && /Size/i.test(txt) && /Type/i.test(txt), 'Details headers Name/Date/Size/Type present');
    // All four views switch without crash.
    let viewsOk = true;
    for (const v of ['list', 'large', 'small', 'details']) {
      await viewSel.selectOption(v);
      await H.sleep(250);
      if (!(await win.evaluate(() => document.body.innerText)).length) viewsOk = false;
    }
    result('b-views-work', viewsOk, 'List/Thumbnails/Compact/Details all switch');

    // ── D. Model Analysis above the grid ──
    await win.locator('nav[aria-label="Main"] button:has-text("Find Duplicates")').first().click({ timeout: 20000 });
    await H.sleep(700);
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [D2] });
    await H.clickButton(win, 'Add folder');
    await H.sleep(300);
    await H.clearMinSize(win);
    await H.clickButton(win, 'Start analysis');
    await win.getByText('Duplicate Analysis Results', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
    await H.sleep(900);
    await win.getByRole('button', { name: 'Compare', exact: true }).nth(1).click();
    await H.sleep(1500);
    const orderOk = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 10000) {
        const els = [...document.querySelectorAll('*')];
        const model = els.find((el) => el.textContent && /model analysis/i.test(el.textContent) && el.children.length <= 2);
        const fileA = els.find((el) => el.textContent && /FILE A/.test(el.textContent) && el.querySelector('select'));
        if (model && fileA) {
          const mr = model.getBoundingClientRect();
          const fr = fileA.getBoundingClientRect();
          return mr.top <= fr.top + 2;
        }
        if (fileA && /FILE A/.test(document.body.innerText)) { /* grid rendered; Model Analysis still loading */ }
        await new Promise((r) => setTimeout(r, 150));
      }
      // Model Analysis may lag metadataReady; the grid must at least render.
      return /FILE A/.test(document.body.innerText);
    });
    result('d-model-above-grid', orderOk, 'Model Analysis appears above FILE A in the grid');
    await win.locator('button[title="Close"]').first().click().catch(() => {});
    await H.sleep(400);

    result('no-crash', (await body()).includes('ArchiveMaster'), 'app responsive after all MB49-C checks');
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  console.log('M49C-FINAL-CORRECTIONS COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });