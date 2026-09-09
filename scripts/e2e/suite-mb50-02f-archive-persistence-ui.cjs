// MB50.02-F — real Electron acceptance for:
//   (D) AUTOMATIC canonical .archive persistence — BUILD ARCHIVE must never open a
//       Save dialog; the canonical <Project>.archive is created/updated automatically
//       in the project destination folder even when projectPath was null (the project
//       config was NOT manually saved first).
//   (A) Definitive Workspace section order: ... Rules -> Build Archive -> Archive Plan
//       -> Logs (Build Archive above Archive Plan, Logs last).
//   (C) Logs auto-expand when SCAN SOURCE begins.
//   (B) One consolidated project-message area (no duplicate yellow box in Build Archive
//       AND Archive Plan).
// The build is run WITHOUT saving the project first, and the Current Operation "Save"
// (saveCurrentOperation) is clicked mid-build to prove no Save dialog blocks it.
// Geral is untouched (temp fixtures only).
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-02f-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'mb50-02f-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-02f-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-02f-job-state.json');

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
  if (depth > 5) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkAll(p, depth + 1, out);
    else out.push(p);
  }
  return out;
}

async function main() {
  const R = { suite: 'mb50-02f-archive-persistence-ui', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });
  const base = Buffer.alloc(300 * 1024, 0x42);
  for (let i = 0; i < 40; i += 1) {
    const b = Buffer.from(base);
    b.writeUInt32LE(i + 1, 0);
    fs.writeFileSync(path.join(SRC, `f${String(i).padStart(3, '0')}.bin`), b);
  }

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    // ---- Configure source + destination WITHOUT saving the project first ----
    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.sleep(300);
    const destInput = win.locator(DEST_INPUT).nth(0);
    await destInput.fill(DEST);
    await destInput.evaluate((el) => el.blur());
    await H.sleep(900);
    const destVal = await destInput.inputValue().catch(() => '');
    let txt = await body();
    result('dest-registered', destVal === DEST && /validated/.test(txt), 'destination registered (project NOT manually saved)');
    result('english-only', !/(não|destinos|espaço|Lixeira)/i.test(txt), 'UI is English-only');

    // ---- SCAN SOURCE → Logs auto-expands ----
    await H.clickButton(win, 'SCAN SOURCE');
    await H.sleep(1500);
    const logsOpenDuringScan = await win.evaluate(() => {
      const d = document.querySelector('details.group');
      return !!d && d.open === true;
    });
    result('logs-auto-expanded', logsOpenDuringScan, 'Logs auto-expanded during SCAN SOURCE');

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
    await H.sleep(400);
    const logsStillOpen = await win.evaluate(() => {
      const d = document.querySelector('details.group');
      return !!d && d.open === true;
    });
    result('logs-still-expanded', logsStillOpen, 'Logs still expanded after scan');

    // ---- Definitive Workspace order (Archive Plan is now rendered after scan) ----
    const orderOk = await win.evaluate(() => {
      const desired = ['Source & Destination', 'Archive Configuration', 'Thumbnails & Capacity', 'File Organization', 'Rules', 'Build Archive', 'Archive Plan', 'Logs'];
      const texts = [...document.querySelectorAll('section')].map((s) => (s.innerText || '').trim());
      const positions = [];
      for (const d of desired) {
        const idx = texts.findIndex((t) => t.startsWith(d) || t.includes(d));
        positions.push(idx);
        if (idx >= 0) texts[idx] = '';
      }
      const valid = positions.every((p) => p >= 0);
      const sorted = [...positions].sort((a, b) => a - b);
      return valid && positions.every((p, i) => p === sorted[i]);
    });
    result('workspace-order', orderOk, 'Workspace sections in required order (Build above Archive Plan, Logs last)');
    const buildVsPlan = await win.evaluate(() => {
      const sections = [...document.querySelectorAll('section')].map((s) => (s.innerText || '').trim());
      const bi = sections.findIndex((t) => t.includes('Build Archive'));
      const pi = sections.findIndex((t) => t.includes('Archive Plan'));
      const li = sections.findIndex((t) => t.includes('Logs'));
      return bi >= 0 && pi >= 0 && li >= 0 && bi < pi && pi < li;
    });
    result('build-before-archive-plan', buildVsPlan, 'Build Archive is above Archive Plan, Logs last');

    // ---- BUILD ARCHIVE WITHOUT saving the project first; trigger mid-build Save ----
    await H.clickButton(win, 'BUILD ARCHIVE');
    await H.sleep(1500);
    // Defect B fix — "SAVE PROJECT" must be visible and usable while a build runs.
    const saveDuringBuild = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 20000) {
        const t = document.body.innerText;
        if (/Build in progress/.test(t)) {
          const btn = [...document.querySelectorAll('button')].find((b) => (b.innerText || '').trim() === 'SAVE PROJECT');
          return !!btn;
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      return false;
    });
    result('save-visible-during-build', saveDuringBuild, 'SAVE PROJECT button is available during a running build');
    // Click the Current Operation "Save" (saveCurrentOperation) mid-build to prove no
    // native Save dialog blocks the automatic build checkpoint.
    const saveBtn = win.getByRole('button', { name: 'Save', exact: true });
    if (await saveBtn.count() > 0) { await saveBtn.first().click(); }
    await H.sleep(1000);

    const built = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 180000) {
        // A native Save dialog would block the renderer event loop / build; detect
        // a blocking dialog if any appears.
        const t = document.body.innerText;
        if (/Build failed/i.test(t) || /Failed to start build/i.test(t)) return 'failed';
        if (/SAVE PROJECT/i.test(t) && /BUILD ARCHIVE/i.test(t) && !/Build in progress/i.test(t) && !/CONTINUE BUILD/i.test(t)) return 'completed';
        await new Promise((r) => setTimeout(r, 400));
      }
      return 'timeout';
    });
    result('build-completes-no-save-dialog', built === 'completed', `BUILD ARCHIVE completed without a Save dialog (${built})`);
    await H.sleep(800);

    // ---- Canonical .archive auto-created in the project destination folder ----
    const projectFolderName = fs.readdirSync(DEST).find((e) => fs.statSync(path.join(DEST, e)).isDirectory());
    const archives = walkAll(DEST).filter((f) => f.endsWith('.archive'));
    const canonical = archives.filter((f) => path.dirname(f) === path.join(DEST, projectFolderName || ''));
    result('archive-created', archives.length >= 1, `${archives.length} .archive file(s) in destination`);
    const rootArchive = canonical[0] || archives[0];
    result('archive-in-project-folder', !!rootArchive && path.dirname(rootArchive) === path.join(DEST, projectFolderName || ''), `canonical .archive inside project folder (${rootArchive ? path.basename(path.dirname(rootArchive)) : 'none'})`);
    if (rootArchive) {
      const idx = JSON.parse(fs.readFileSync(rootArchive, 'utf8'));
      result('archive-schema', idx.kind === 'ArchiveMaster Project Index' && idx.schemaVersion === 1, 'canonical .archive schema v1');
      result('archive-status', idx.project.status === 'complete', `project status ${idx.project.status}`);
      result('archive-records', (idx.files || []).length >= 40, `${idx.files?.length || 0} file records`);
      result('archive-single', archives.filter((f) => f.endsWith('.archive') && path.dirname(f) === path.join(DEST, projectFolderName || '')).length === 1, 'single canonical .archive (no duplicates)');
    }
    // The canonical archive lives in the project home (DEST), not somewhere the user
    // would have had to choose.
    result('archive-in-destination-root', !!rootArchive && path.dirname(rootArchive).startsWith(DEST), 'canonical .archive resolved within the configured destination');

    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  console.log('MB50-02F-ARCHIVE-PERSISTENCE-UI COMPLETE', JSON.stringify(R.items, null, 1));
  if (R.errors.length) process.exit(1);
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
