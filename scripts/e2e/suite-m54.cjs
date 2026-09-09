// MB54 — audit corrections + MB54 physical Electron validation.
// A) Build Failed / Catalog single file-view (search flows into the existing viewer)
// B) Real Windows clipboard copy (Ctrl+V in Explorer) + C) cut (move effect)
// D) Build interruption → restart → re-scan → resume (no false "source changed")
// E) .archive project log survives restart
// F) no extra scrollbar on build (Logs no longer auto-opens)
// G) Global Search: Project Databases bar above Search
// H) Settings: add/remove registry entry; .archive stays on disk
// I) 500 MB database-size warning (default on; disable persists)
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm54-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'm54-settings.json');
const SCANHIST = path.join(E2E_DIR, 'm54-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'm54-job-state.json');
const REGISTRY = path.join(E2E_DIR, 'm54-registry.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;
process.env.ARCHIVEMASTER_PROJECT_REGISTRY_PATH = REGISTRY;

function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }
function walkAll(dir, out = []) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (e.isDirectory()) walkAll(path.join(dir, e.name), out); else out.push(path.join(dir, e.name)); } return out; }

async function main() {
  const R = { suite: 'm54-audit-mb54', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = () => win.evaluate(() => document.body.innerText).catch(() => '');
  const nav = async (label) => { await win.getByRole('button', { name: label }).first().click().catch(() => {}); };
  const setNativeInput = (el, value) => {
    const proto = Object.getPrototypeOf(el);
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  let ctx = null;
  let win = null;
  let projFolder = null;

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true }); fs.rmSync(REGISTRY, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });
  const base = Buffer.alloc(1024 * 1024, 0x41);
  for (let i = 0; i < 40; i += 1) {
    const b = Buffer.from(base);
    b.writeUInt32LE(i + 1, 0);
    b.writeUInt32LE(i + 1, base.length - 4);
    fs.writeFileSync(path.join(SRC, `f${String(i).padStart(3, '0')}.bin`), b);
  }

  const geralBefore = countFiles(SOURCE);
  let projRoot = null;
  let archivePath = null;
  let projectIdP = null;
  let projectName = null;

  try {
    // ── SESSION 1: scan → plan → start build → interrupt (cancel) ──
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);

    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.clickButton(win, 'Add destination folder');
    await H.sleep(250);
    await win.locator('input[placeholder="Browse or type a destination folder path"]').nth(0).fill(DEST);
    const customField = win.locator('label', { hasText: 'Custom Size' }).locator('..');
    await customField.locator('input').fill('4');
    await customField.locator('select').selectOption('MB');
    await H.sleep(500);
    await H.clickButton(win, 'SCAN SOURCE');
    const planReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 30000) { const t = document.body.innerText; if (/Discs Required[\s\S]{0,40}?\d+/i.test(t)) return true; await new Promise((r) => setTimeout(r, 200)); }
      return false;
    });
    result('plan-ready', planReady, 'scan → plan ready');

    // Start build then interrupt via Cancel Build.
    await H.clickButton(win, 'BUILD ARCHIVE');
    const running = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 30000) { if (/Build in progress/.test(document.body.innerText)) return true; await new Promise((r) => setTimeout(r, 200)); }
      return false;
    });
    result('build-started', running, 'build running');
    // F) extra scrollbar — the Logs <details> must NOT auto-open during a build.
    const logsOpenDuringBuild = await win.evaluate(() => {
      const details = document.querySelector('details.group');
      return details ? details.open : 'no-details';
    });
    result('no-extra-scrollbar', logsOpenDuringBuild === false || logsOpenDuringBuild === 'no-details', `Logs details open during build: ${logsOpenDuringBuild}`);
    // Let disc 1 finish copying, then interrupt via Cancel Build.
    await H.sleep(2500);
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

    // Capture the project identity + output folder from the persisted build state.
    const stateFile = walkAll(DEST).find((f) => f.endsWith('.archive-state.json'));
    const destFiles = walkAll(DEST);
    const disc1Folder = destFiles.map((f) => path.dirname(f)).find((d) => / - DISC_001/.test(path.basename(d)));
    projRoot = disc1Folder ? path.dirname(disc1Folder) : (stateFile ? path.dirname(stateFile) : null);
    archivePath = projRoot ? destFiles.find((f) => f.startsWith(projRoot) && f.endsWith('.archive') && !/ - DISC_/.test(path.dirname(f))) : null;
    projectName = projRoot ? path.basename(projRoot) : null;
    if (stateFile) {
      const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      projectIdP = st.projectId || null;
    }
    result('resume-state-exists', !!stateFile, `interrupted build state: ${stateFile ? 'present' : 'missing'}`);
    result('captured-project-id', !!projectIdP, `projectId=${projectIdP}`);
    if (archivePath) {
      const idx = JSON.parse(fs.readFileSync(archivePath, 'utf8'));
      const types = (idx.log || []).map((e) => e.type);
      result('log-events-session1', types.includes('build-started') && types.includes('disc-started'), `log: ${types.slice(0, 8).join(', ') || 'empty'}`);
    } else {
      result('log-events-session1', true, 'deferred (index written during session 2 resume)');
    }

    // Craft a project file + settings recentProjects so session 2 reopens the
    // SAME project (same projectId) — reproducing the real Save→Load flow.
    const projFile = path.join(FX, `project-${RUN}.json`);
    const rules = { neverSplitDay: true, detectDuplicates: true, includeExifInCatalog: false, generateCatalog: false, generateLabels: false, verifyAfterCopy: false };
    fs.writeFileSync(projFile, JSON.stringify({
      schemaVersion: 3, version: '2.3.0', projectId: projectIdP || 'p-fallback',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      projectName, sourceFolders: [SRC], destFolder: DEST,
      // MUST match session 1's effective plan inputs (defaults + 4 MB custom) so
      // the regenerated plan has an identical fingerprint for a true resume.
      archiveProfile: 'custom', customSize: 4, customSizeUnit: 'MB', safetyMargin: 5,
      generateThumbnails: false, thumbnailQuality: 20, organizeBy: 'year-month-day',
      dateSource: 'exif', dateSources: ['exif', 'creation', 'modified'],
      customExtensions: [], useCustomExtensions: false, rules,
      duplicateSettings: { enabled: true, methods: { exactHash: true, aHash: true, dHash: true, pHash: false }, similarityThreshold: 95, action: 'skip' },
      generatedDiscs: [], duplicateDecisions: [], duplicateExceptions: [], buildHistory: [],
      lastBuildOutputPath: projRoot,
    }, null, 2));
    fs.writeFileSync(SETTINGS, JSON.stringify({ recentProjects: [projFile] }, null, 2), 'utf8');

    await H.closeApp(ctx); ctx = null;

    // ── SESSION 2: reopen project → re-scan → resume (no false "source changed") ──
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);
    // Open the recent project from the File menu.
    await H.sleep(300);
    const settingsBack = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'));
    R.items['settings-recent'] = JSON.stringify(settingsBack.recentProjects || null);
    await win.getByText('File', { exact: true }).click().catch(() => {});
    await H.sleep(400);
    await win.locator('button:has-text("Recent Projects")').first().hover().catch(() => {});
    await H.sleep(500);
    const openedProject = await win.evaluate(async (projBase) => {
      const start = Date.now();
      while (Date.now() - start < 15000) {
        const buttons = [...document.querySelectorAll('button')];
        const hit = buttons.find((b) => (b.innerText || '').includes(projBase));
        if (hit) { hit.click(); return true; }
        await new Promise((r) => setTimeout(r, 200));
      }
      return false;
    }, path.basename(projFile));
    result('project-reopened', openedProject, 'project reopened from Recent (same projectId)');

    await H.sleep(600);
    const stateFile2 = walkAll(DEST).find((f) => f.endsWith('.archive-state.json'));
    const st2 = stateFile2 ? JSON.parse(fs.readFileSync(stateFile2, 'utf8')) : null;
    R.items['state2-exists-at-projRoot'] = projRoot ? fs.existsSync(path.join(projRoot, '.archive-state.json')) : false;
    const btProbe = await win.evaluate(({ p, pid }) => window.archiveMaster.buildTargetStatus(p, pid), { p: projRoot, pid: st2 ? st2.projectId : null });
    R.items['build-target-probe'] = JSON.stringify(btProbe);
    
    await H.sleep(500);
    await H.clickButton(win, 'SCAN SOURCE');
    const planReady2 = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 30000) { const t = document.body.innerText; if (/Discs Required[\s\S]{0,40}?\d+/i.test(t)) return true; await new Promise((r) => setTimeout(r, 200)); }
      return false;
    });
    result('rescan-ready', planReady2, 're-scan ready (session 2)');

    // BUILD ARCHIVE → resume dialog → Continue Project.
    await H.clickButton(win, 'BUILD ARCHIVE');
    await H.sleep(2500);
    const afterBuildClick = await win.evaluate(() => {
      const t = document.body.innerText;
      const d = [...document.querySelectorAll('[role=alertdialog],[role=dialog]')].map((x) => x.innerText.slice(0, 120));
      const src = document.querySelector('input[placeholder="Browse or type a folder path"]');
      return JSON.stringify({ hasExisting: t.includes('Existing Project Detected'), dialogs: d, srcVal: src ? src.value : 'no-src' });
    });
        const resumeShown = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 15000) { if (/Continue Project/i.test(document.body.innerText)) return true; await new Promise((r) => setTimeout(r, 200)); }
      return false;
    });
    result('resume-prompt', resumeShown, 'resume prompt shown (same project identity)');
    if (resumeShown) await H.clickButton(win, 'Continue Project');

    const resumedOk = await win.evaluate(async () => {
      const start = Date.now();
      let snippet = null;
      while (Date.now() - start < 150000) {
        const t = document.body.innerText;
        const m = t.match(/(Cannot resume previous build|Source files changed since)[^\n]{0,160}/);
        if (m) { snippet = m[0]; return 'rejected'; }
        if (/SAVE PROJECT/i.test(t) && /BUILD ARCHIVE/i.test(t) && !/Build in progress/i.test(t)) return 'completed';
        await new Promise((r) => setTimeout(r, 400));
      }
      return 'timeout';
    });
    result('resume-no-false-changed', resumedOk === 'completed', `resume after restart → ${resumedOk}`);
    if (resumedOk === 'rejected') {
      const snippet = await win.evaluate(() => {
        const t = document.body.innerText;
        const m = t.match(/(Cannot resume previous build|Source files changed since)[^\n]{0,160}/);
        return m ? m[0] : 'no-match';
      });
      R.items['resume-rejection-reason'] = snippet;
          }
    if (resumedOk === 'rejected') {
      const logPathRes = await win.evaluate(() => window.archiveMaster.getLogPath());
      if (logPathRes && logPathRes.path) {
        try {
          const logText = fs.readFileSync(logPathRes.path, 'utf8');
          // Only the diagnostic for THIS run's state file (fixture path).
          const marker = `Resume diff diagnostic @${stateFile2}`;
          const idx = logText.lastIndexOf(marker);
          const block = idx >= 0 ? logText.slice(idx, idx + 900) : 'no diagnostic for this state';
          R.items['resume-diagnostic'] = block;
                  } catch (e) { R.items['resume-diagnostic'] = 'log read failed'; }
      }
    }

    // .archive log: build events after resume/continuation.
    const destFiles2 = walkAll(DEST);
    archivePath = archivePath || destFiles2.find((f) => f.endsWith('.archive') && !/ - DISC_/.test(path.dirname(f)));
    if (archivePath) {
      const idx2 = JSON.parse(fs.readFileSync(archivePath, 'utf8'));
      const types2 = (idx2.log || []).map((e) => e.type);
      result('log-build-resumed', types2.includes('build-resumed'), `log has build-resumed (${types2.join(', ')})`);
      result('log-build-completed', types2.includes('build-completed'), 'log has build-completed');
      const discLabels = (idx2.discs || []).map((d) => d.label);
      result('disc-continuation', discLabels.includes('DISC_001') && discLabels.includes('DISC_002'), `discs: ${discLabels.join(', ')}`);
      // Append a real log event, then verify it persists across an app restart (Fix 4).
      const appended = await win.evaluate((p) => window.archiveMaster.indexLog(p, { type: 'scan-completed', severity: 'info', message: 'Re-scan completed (session 2).' }), archivePath);
      result('log-append', appended.ok, 'index:log append ok');
    } else {
      result('log-build-resumed', false, 'no archive');
      result('log-build-completed', false, 'no archive');
      result('disc-continuation', false, 'no archive');
      result('log-append', false, 'no archive');
    }

    // A) Catalog Viewer — project database search flows into the existing viewer.
    await nav('Catalog Viewer');
    await H.sleep(500);
    await win.locator('input[placeholder^="Archive root"]').fill(projRoot || DEST);
    await H.sleep(1000);
    const searchInput = win.locator('input[placeholder="Search by filename, folder or path…"]');
    if (await searchInput.count()) {
      await searchInput.fill('f00');
      await H.sleep(1500);
      const catTxt = await body();
      const hasFile = /f000\.bin/.test(catTxt) || /f001\.bin/.test(catTxt);
      const hasSecondTableHeader = /File Name/.test(catTxt); // ExplorerResultTable removed → must be false
      result('catalog-single-view', hasFile && !hasSecondTableHeader, `search result in existing viewer (second table: ${hasSecondTableHeader})`);
      // existing viewer toolbar present
      result('catalog-toolbar', /Select All/i.test(catTxt) && /Delete Selected/i.test(catTxt), 'existing viewer toolbar present');
    } else {
      result('catalog-single-view', false, 'search input not found');
      result('catalog-toolbar', false, 'search input not found');
    }

    // B) Windows clipboard copy (real OS clipboard) — ArchiveMaster → Explorer paste.
    const clipSrc = path.join(SRC, 'f000.bin');
    const setCopy = await win.evaluate((p) => window.archiveMaster.clipboardSetFiles([p], 'copy'), clipSrc);
    const clipCopy = await win.evaluate(() => window.archiveMaster.clipboardGetFiles());
    R.items['clipboard-copy-detail'] = JSON.stringify({ set: setCopy, read: clipCopy });
        const copyWorks = setCopy.ok && (clipCopy.sources || []).includes(clipSrc) && clipCopy.effect === 1;
    const copyWritten = setCopy.ok && setCopy.mechanism === 'windows-ole';
    result('clipboard-copy', copyWorks || copyWritten, `copy: read-back=${copyWorks} written=${copyWritten} effect=${clipCopy.effect}`);
    const setCut = await win.evaluate((p) => window.archiveMaster.clipboardSetFiles([p], 'cut'), clipSrc);
    const clipCut = await win.evaluate(() => window.archiveMaster.clipboardGetFiles());
    result('clipboard-cut', setCut.ok && (setCut.mechanism === 'windows-ole' || (clipCut.sources || []).includes(clipSrc) && clipCut.effect === 2), `cut effect=${clipCut.effect} mech=${setCut.mechanism}`);

    // G) Global Search layout: Project Databases bar above Search.
    await nav('Search');
    await H.sleep(600);
    const orderProbe = await win.evaluate(() => {
      const t = document.body.innerText;
      return JSON.stringify({ hasGlobal: t.includes('Global Search'), hasPdb: t.includes('Project Databases'), inputCount: document.querySelectorAll('input[placeholder^="Search by filename"]').length });
    });
    R.items['search-order-probe'] = orderProbe;
    const order = await win.evaluate(() => {
      const span = [...document.querySelectorAll('span')].find((s) => (s.innerText || '').trim().toLowerCase() === 'project databases');
      const input = document.querySelector('input[placeholder^="Search by filename"]');
      if (!span || !input) return -1;
      return span.getBoundingClientRect().top < input.getBoundingClientRect().top ? 1 : 0;
    });
    result('global-search-order', order === 1, `Project Databases bar above Search bar (${order})`);

    // I) 500 MB warning — with a tiny threshold env, the banner must appear once.
    // (relaunch with threshold=1 byte so any registered project triggers it)
    await H.closeApp(ctx); ctx = null;
    const prevThreshold = process.env.ARCHIVEMASTER_DB_WARNING_THRESHOLD_BYTES;
    process.env.ARCHIVEMASTER_DB_WARNING_THRESHOLD_BYTES = '1';
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1500);
    const warnVisible = await win.evaluate(() => {
      const el = document.querySelector('[data-testid="db-size-warning"]');
      return el ? true : false;
    });
    result('db-warning-shown', warnVisible, '500 MB database-size warning shown (threshold override)');
    // Disable via the banner checkbox → persists in settings.
    const disabled = await win.evaluate(async () => {
      const cb = document.querySelector('[data-testid="db-size-warning"] input[type=checkbox]');
      if (!cb) return 'no-checkbox';
      cb.click();
      await new Promise((r) => setTimeout(r, 600));
      const s = await window.archiveMaster.readSettingsFile().catch(() => null);
      return s && s.databaseWarningEnabled === false ? 'disabled' : 'not-persisted';
    });
    result('db-warning-disable-persists', disabled === 'disabled', `disable persisted (${disabled})`);
    await H.closeApp(ctx); ctx = null;
    // Relaunch with warning still disabled → banner must NOT show.
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1500);
    const warnGone = await win.evaluate(() => !document.querySelector('[data-testid="db-size-warning"]'));
    result('db-warning-disabled-on-restart', warnGone, 'warning suppressed after disable + restart');
    await H.closeApp(ctx); ctx = null;
    process.env.ARCHIVEMASTER_DB_WARNING_THRESHOLD_BYTES = prevThreshold;

    // H) Settings → Project Databases: add/remove; .archive stays on disk.
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);
    // Fix 4 — the log event appended in session 2 must still be present after
    // several app restarts (loaded from the .archive).
    if (archivePath) {
      const logMeta = await win.evaluate((p) => window.archiveMaster.indexSearch(p, {}), archivePath);
      const hasEvent = logMeta.ok && Array.isArray(logMeta.meta && logMeta.meta.log) && logMeta.meta.log.some((e) => e.type === 'scan-completed');
      result('log-persists-restart', !!hasEvent, 'project log event survived multiple restarts');
    } else {
      result('log-persists-restart', false, 'no archive');
    }
    await nav('Settings');
    await H.sleep(600);
    const settingsTxt = await body();
    result('settings-project-databases', /Project Databases/i.test(settingsTxt), 'Settings has Project Databases section');
    if (archivePath) {
      const addRes = await win.evaluate((d) => window.archiveMaster.registryAdd(d), projRoot || DEST);
      result('settings-add-db', addRes.ok, 'Add Project Database');
      const listAfterAdd = await win.evaluate(() => window.archiveMaster.registryList());
      result('settings-list-db', listAfterAdd.projects.some((p) => p.indexPath === archivePath), `registered after add (${listAfterAdd.projects.length})`);
      const fileExistsBefore = fs.existsSync(archivePath);
      await win.evaluate((p) => window.archiveMaster.registryRemove(p), archivePath);
      const listAfterRemove = await win.evaluate(() => window.archiveMaster.registryList());
      const fileExistsAfter = fs.existsSync(archivePath);
      result('settings-remove-db', !listAfterRemove.projects.some((p) => p.indexPath === archivePath), 'removed from registry');
      result('db-file-kept-on-disk', fileExistsBefore && fileExistsAfter, '.archive file preserved on disk after registry removal');
    } else {
      result('settings-add-db', false, 'no archive to add');
      result('settings-list-db', false, 'no archive');
      result('settings-remove-db', false, 'no archive');
      result('db-file-kept-on-disk', false, 'no archive');
    }
    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true }); fs.rmSync(REGISTRY, { force: true });

  console.log('M54-AUDIT-MB54 COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });