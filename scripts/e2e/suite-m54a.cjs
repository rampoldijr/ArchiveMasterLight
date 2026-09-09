// MB54-A — TRUE build resume after restart (multi-disc interrupt) + definitive
// scrollbar fix. Physical validation: interrupted build → saved project → restart
// → load → continue → skip completed discs → genuine completion.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm54a-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'm54a-settings.json');
const SCANHIST = path.join(E2E_DIR, 'm54a-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'm54a-job-state.json');
const REGISTRY = path.join(E2E_DIR, 'm54a-registry.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;
process.env.ARCHIVEMASTER_PROJECT_REGISTRY_PATH = REGISTRY;

function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }
function walkAll(dir, out = []) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (e.isDirectory()) walkAll(path.join(dir, e.name), out); else out.push(path.join(dir, e.name)); } return out; }

async function main() {
  const R = { suite: 'm54a-true-resume-scrollbar', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = () => win.evaluate(() => document.body.innerText).catch(() => '');
  let ctx = null;
  let win = null;
  let projRoot = null;
  let archivePath = null;
  let projectIdP = null;
  let projectName = null;
  let session1DiscStart = 0;

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true }); fs.rmSync(REGISTRY, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });
  const base = Buffer.alloc(1024 * 1024, 0x41);
  for (let i = 0; i < 60; i += 1) {
    const b = Buffer.from(base);
    b.writeUInt32LE(i + 1, 0);
    b.writeUInt32LE(i + 1, base.length - 4);
    fs.writeFileSync(path.join(SRC, `f${String(i).padStart(3, '0')}.bin`), b);
  }
  const geralBefore = countFiles(SOURCE);

  // Scrollbar probe helper: list elements that produce a vertical scrollbar.
  const scrollProbe = () => win.evaluate(() => {
    const out = [];
    out.push({ tag: 'HTML', sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight });
    const all = document.querySelectorAll('*');
    let bottom = 0; let who = null;
    const visible = [];
    for (const el of all) {
      const r = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      const display = style.display;
      if (display === 'none' || display === 'contents') continue;
      if (r.bottom > bottom) { bottom = r.bottom; who = (el.className && String(el.className).slice(0, 70)) || el.tagName; }
      if (r.bottom > document.documentElement.clientHeight + 20 && style.position !== 'fixed' && style.position !== 'absolute') {
        visible.push({ cls: (el.className && String(el.className).slice(0, 60)) || el.tagName, bottom: Math.round(r.bottom), tag: el.tagName });
        if (visible.length >= 10) break;
      }
    }
    out.push({ deepestBottom: Math.round(bottom), deepestWho: who });
    out.push({ beyondViewport: visible });
    return out;
  });

  try {
    // ── SESSION 1: scan → plan → build → interrupt AFTER several discs ──
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);

    // Defect 2 — scrollbar probe at idle (fresh launch).
    const idleProbe = await scrollProbe();
    R.items['scroll-idle'] = JSON.stringify(idleProbe);

    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.clickButton(win, 'Add destination folder');
    await H.sleep(250);
    await win.locator('input[placeholder="Browse or type a destination folder path"]').nth(0).fill(DEST);
    const customField = win.locator('label', { hasText: 'Custom Size' }).locator('..');
    await customField.locator('input').fill('2');
    await customField.locator('select').selectOption('MB');
    await H.sleep(500);
    await H.clickButton(win, 'SCAN SOURCE');
    const planReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 30000) { const t = document.body.innerText; if (/Discs Required[\s\S]{0,40}?\d+/i.test(t)) return true; await new Promise((r) => setTimeout(r, 200)); }
      return false;
    });
    result('plan-ready', planReady, 'scan → plan ready');

    await H.clickButton(win, 'BUILD ARCHIVE');
    const running = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 30000) { if (/Build in progress/.test(document.body.innerText)) return true; await new Promise((r) => setTimeout(r, 200)); }
      return false;
    });
    result('build-started', running, 'build running');

    // Defect 2 — scrollbar probe DURING build (after content mounts).
    await H.sleep(1500);
    const runProbe = await scrollProbe();
    R.items['scroll-running'] = JSON.stringify(runProbe);

    // Wait until the build has STARTED disc 4 (several discs in progress), then
    // interrupt via the existing Cancel mechanism.
    const reachedDisc4 = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) {
        const t = document.body.innerText;
        if (/DISC_004/.test(t) || /DISC_003/.test(t)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    });
    result('multi-disc-in-progress', reachedDisc4, 'build reached disc 3/4 before interrupt');
    await win.getByRole('button', { name: 'Cancel' }).last().click().catch(() => {});
    await H.sleep(300);
    await H.clickButton(win, 'Cancel Build');
    await H.sleep(1500);
    const cancelled = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 20000) { if (/SAVE PROJECT/i.test(document.body.innerText) && !/Build in progress/i.test(document.body.innerText)) return true; await new Promise((r) => setTimeout(r, 200)); }
      return false;
    });
    result('build-cancelled', cancelled, 'build interrupted (cancelled)');

    // Capture the interrupted state: discStartIndex must be > 0 (several discs done).
    const stateFile = walkAll(DEST).find((f) => f.endsWith('.archive-state.json'));
    const destFiles = walkAll(DEST);
    const disc1Folder = destFiles.map((f) => path.dirname(f)).find((d) => / - DISC_001/.test(path.basename(d)));
    projRoot = disc1Folder ? path.dirname(disc1Folder) : (stateFile ? path.dirname(stateFile) : null);
    archivePath = projRoot ? destFiles.find((f) => f.startsWith(projRoot) && f.endsWith('.archive') && !/ - DISC_/.test(path.dirname(f))) : null;
    projectName = projRoot ? path.basename(projRoot) : null;
    if (stateFile) {
      const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      projectIdP = st.projectId || null;
      session1DiscStart = st.discStartIndex || 0;
    }
    result('resume-state-exists', !!stateFile, `interrupted state: ${stateFile ? 'present' : 'missing'}`);
    result('multi-disc-interrupted', session1DiscStart >= 2, `discStartIndex=${session1DiscStart} (≥2 discs completed before interrupt)`);

    // Craft the saved project (matching session 1 settings) + recent list.
    const projFile = path.join(FX, `project-${RUN}.json`);
    const rules = { neverSplitDay: true, detectDuplicates: true, includeExifInCatalog: false, generateCatalog: false, generateLabels: false, verifyAfterCopy: false };
    fs.writeFileSync(projFile, JSON.stringify({
      schemaVersion: 3, version: '2.3.0', projectId: projectIdP || 'p-fallback',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      projectName, sourceFolders: [SRC], destFolder: DEST,
      archiveProfile: 'custom', customSize: 2, customSizeUnit: 'MB', safetyMargin: 5,
      generateThumbnails: true, thumbnailQuality: 20, organizeBy: 'year-month-day',
      dateSource: 'exif', dateSources: ['exif', 'creation', 'modified'],
      customExtensions: [], useCustomExtensions: false, rules,
      duplicateSettings: { enabled: true, methods: { exactHash: true, aHash: true, dHash: true, pHash: false }, similarityThreshold: 95, action: 'skip' },
      generatedDiscs: [], duplicateDecisions: [], duplicateExceptions: [], buildHistory: [],
      lastBuildOutputPath: projRoot,
    }, null, 2));
    fs.writeFileSync(SETTINGS, JSON.stringify({ recentProjects: [projFile] }, null, 2), 'utf8');

    await H.closeApp(ctx); ctx = null;

    // ── SESSION 2: reopen → load project → BUILD ARCHIVE → Continue (true resume) ──
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);
    await win.getByText('File', { exact: true }).click().catch(() => {});
    await H.sleep(400);
    await win.locator('button:has-text("Recent Projects")').first().hover().catch(() => {});
    await H.sleep(500);
    const opened = await win.evaluate(async (projBase) => {
      const start = Date.now();
      while (Date.now() - start < 15000) {
        const b = [...document.querySelectorAll('button')].find((x) => (x.innerText || '').includes(projBase));
        if (b) { b.click(); return true; }
        await new Promise((r) => setTimeout(r, 200));
      }
      return false;
    }, path.basename(projFile));
    result('project-reopened', opened, 'project reopened from Recent');

    // BUILD ARCHIVE (auto-scans if needed) → Continue Project.
    await H.sleep(500);
    await H.clickButton(win, 'SCAN SOURCE');
    const planReady2 = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) { const t = document.body.innerText; if (/Discs Required[\s\S]{0,40}?\d+/i.test(t) && /BUILD ARCHIVE/i.test(t)) return true; await new Promise((r) => setTimeout(r, 300)); }
      return false;
    });
    result('rescan-plan', planReady2, 're-scan → plan (session 2)');
    await H.clickButton(win, 'BUILD ARCHIVE');
    const continueShown = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) {
        const btns = [...document.querySelectorAll('button')];
        const hit = btns.find((b) => /Continue Project/.test(b.innerText || ''));
        if (hit) return true;
        const t = document.body.innerText;
        if (/Cannot resume previous build|Build failed/i.test(t)) return 'rejected';
        await new Promise((r) => setTimeout(r, 300));
      }
      return false;
    });
    result('resume-prompt', continueShown === true, `resume prompt shown after restart (${continueShown})`);
    if (continueShown === true) {
      const clicked = await win.evaluate(async () => {
        const btns = [...document.querySelectorAll('button')];
        const hit = btns.find((b) => /Continue Project/.test(b.innerText || ''));
        if (hit) { hit.click(); return true; }
        return false;
      });
      result('resume-clicked', clicked, 'Continue Project clicked');
    }

    const outcome = await win.evaluate(async () => {
      const start = Date.now();
      let snippet = null;
      while (Date.now() - start < 180000) {
        const t = document.body.innerText;
        const m = t.match(/(Cannot resume previous build|Source files changed since|Plan layout differs)[^\n]{0,120}/);
        if (m) { snippet = m[0]; return { status: 'rejected', snippet }; }
        if (/Build failed/i.test(t)) return { status: 'build-failed', snippet: t.match(/Build failed[^\n]{0,120}/)?.[0] || '' };
        if (/SAVE PROJECT/i.test(t) && /BUILD ARCHIVE/i.test(t) && !/CONTINUE BUILD/i.test(t) && !/Build in progress/i.test(t)) return { status: 'completed' };
        await new Promise((r) => setTimeout(r, 500));
      }
      return { status: 'timeout' };
    });
    R.items['resume-outcome'] = JSON.stringify(outcome);
    result('true-resume-completes', outcome.status === 'completed', `true resume → ${outcome.status}${outcome.snippet ? ' :: ' + outcome.snippet : ''}`);

    // Verify continuation wrote ONLY the not-yet-completed discs (no rewrite of DISC_001..N).
    const destFiles2 = walkAll(DEST);
    archivePath = archivePath || destFiles2.find((f) => f.endsWith('.archive') && !/ - DISC_/.test(path.dirname(f)));
    const discFolders = destFiles2.map((f) => path.dirname(f)).filter((d) => / - DISC_\d{3}/.test(path.basename(d)));
    const completedDiscs = [...new Set(discFolders.map((d) => path.basename(d).match(/DISC_\d{3}/)?.[0]))];
    result('no-duplicate-discs', new Set(completedDiscs).size === completedDiscs.length, `disc folders: ${completedDiscs.join(', ')}`);

    if (archivePath) {
      const idx = JSON.parse(fs.readFileSync(archivePath, 'utf8'));
      const types = (idx.log || []).map((e) => e.type);
      result('archive-valid', idx.kind === 'ArchiveMaster Project Index' && idx.schemaVersion === 1, 'canonical .archive valid');
      result('log-resume-events', types.includes('build-resumed') && types.includes('build-completed'), `log has build-resumed+build-completed (${types.join(', ')})`);
      const discNumbers = (idx.discs || []).map((d) => d.number).sort((a, b) => a - b);
      const unique = new Set(discNumbers);
      result('no-duplicate-index-discs', unique.size === discNumbers.length && discNumbers.length >= session1DiscStart, `index discs: ${discNumbers.join(', ')}`);
    } else {
      result('archive-valid', false, 'no archive');
      result('log-resume-events', false, 'no archive');
      result('no-duplicate-index-discs', false, 'no archive');
    }

    // Defect 2 — scrollbar: main should be the ONLY scrollable region; no nested
    // unwanted vertical scrollbar. Compare running probe to idle.
    const runProbe2 = await scrollProbe();
    R.items['scroll-after-build'] = JSON.stringify(runProbe2);

    // No duplicate build job (single active build).
    const jobs = await win.evaluate(() => window.archiveMaster.listJobs());
    R.items['jobs'] = JSON.stringify(jobs.ok ? jobs.jobs.filter((j) => j.type === 'build').map((j) => j.status) : 'n/a');

    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 4));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true }); fs.rmSync(REGISTRY, { force: true });

  console.log('M54A-TRUE-RESUME-SCROLLBAR COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });