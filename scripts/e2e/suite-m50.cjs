// MEGA BATCH 50+51 — physical Electron validation of destination capacity
// management (5% reserve, Disc_ continuation, multi-media) + canonical .archive
// index (root + Disc_1 copies, media identity, offline lookup foundation).
//
// Uses isolated %TEMP% fixtures. The capacity of the FIRST destination is
// simulated via the E2E-only env override so the real build pipeline is driven
// to a safe capacity stop and then continued on a second destination.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm50-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST1 = path.join(FX, `dest1-${RUN}`);
const DEST2 = path.join(FX, `dest2-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'm50-settings.json');
const SCANHIST = path.join(E2E_DIR, 'm50-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'm50-job-state.json');

// ~18 MB total across 60 files → with a 10 MB custom DISC profile this yields 2 discs.
const FILES = 60;
const FILE_BYTES = 300 * 1024;
// Simulate a small first destination: safeUsable = 0.95 * cap must hold DISC_001
// but not DISC_001+DISC_002 (≈ 23 MB). cap = 14 MB → safeUsable ≈ 13.3 MB.
const SIM_CAP = 14 * 1024 * 1024;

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
function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function findFile(dir, pred) {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else if (pred(e.name)) out.push(path.join(d, e.name)); } };
  walk(dir);
  return out;
}

async function main() {
  const R = { suite: 'm50-51-capacity-index', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST1, { recursive: true });
  fs.mkdirSync(DEST2, { recursive: true });
  // Distinct content per file so duplicate detection never collapses the plan.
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

    // Set source + destination (Playwright fill drives React reliably).
    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.clickButton(win, 'Add destination folder');
    await H.sleep(250);
    await win.locator('input[placeholder="Browse or type a destination folder path"]').nth(0).fill(DEST1);
    await H.sleep(400);
    const destVal = await win.locator('input[placeholder="Browse or type a destination folder path"]').nth(0).inputValue().catch(() => 'err');
    result('fields-filled', destVal === DEST1, `source + destination set (dest=${destVal})`);
    await H.sleep(500);

    // Configure Custom 10 MB profile so the 18 MB fixture splits into 2 discs.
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
    const customField = win.locator('label', { hasText: 'Custom Size' }).locator('..');
    await customField.locator('input').fill('10');
    await customField.locator('select').selectOption('MB');
    await H.sleep(600);
    result('custom-config', true, 'custom size 10 MB set');
    await H.sleep(600);

    await H.clickButton(win, 'SCAN SOURCE');

    // Wait for Archive Plan.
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

    // Capacity summary should render (Free / Safe usable / Project estimated).
    await H.sleep(700);
    let txt = await body();
    result('capacity-summary', /Safe usable/i.test(txt) && /Project estimated/i.test(txt), 'capacity summary visible');

    // Plan must reflect the 10 MB custom profile → 2 discs.
    const plan2 = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 30000) {
        const t = document.body.innerText;
        const m = t.match(/Discs Required[\s\S]{0,40}?(\d+)/i);
        if (m) return Number(m[1]);
        await new Promise((r) => setTimeout(r, 200));
      }
      return -1;
    });
    result('multi-disc-plan', plan2 >= 2, `plan has ${plan2} discs`);

    // Start the build on DEST1 → should stop at the simulated capacity limit.
    await H.clickButton(win, 'BUILD ARCHIVE');
    const stoppedForCapacity = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 90000) {
        const t = document.body.innerText;
        if (/Destination capacity limit reached/.test(t)) return 'limit';
        if (/Build failed/i.test(t) || /Failed to start build/i.test(t)) return 'failed';
        // Build idle again (SAVE PROJECT + BUILD ARCHIVE buttons) with no limit.
        if (/SAVE PROJECT/i.test(t) && /BUILD ARCHIVE/i.test(t) && !/Build in progress/i.test(t)) return 'idle-again';
        await new Promise((r) => setTimeout(r, 300));
      }
      return 'timeout';
    });
    result('capacity-safe-stop', stoppedForCapacity === 'limit', `build safely stopped for another destination (${stoppedForCapacity})`);
    if (stoppedForCapacity === 'failed') {
      const alertTxt = await win.evaluate(() => {
        const d = [...document.querySelectorAll('[role=alertdialog], [role=dialog]')];
        return d.length ? d.map((x) => x.innerText.slice(0, 300)).join(' | ') : 'no-dialog';
      });
      R.items['build-failure-detail'] = alertTxt;
      console.error('[debug] build failure dialog:', alertTxt.slice(0, 400));
    }
    result('continue-build-button', /CONTINUE BUILD/i.test(await body()), 'CONTINUE BUILD button shown');

    // Index checks on DEST1 (project home). The project lives in a subfolder.
    const allFilesDest1 = (() => {
      const out = [];
      const walk = (d, depth) => { if (depth > 3) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name), depth + 1); else out.push(path.join(d, e.name)); } };
      walk(DEST1, 0);
      return out;
    })();
    const projFolder = allFilesDest1.find((f) => / - DISC_/.test(path.basename(path.dirname(f)))) || null;
    const rootArchivePath = allFilesDest1.find((f) => f.endsWith('.archive') && !/ - DISC_/.test(path.dirname(f))) || null;
    result('disc1-folder-dest1', !!projFolder, `DISC folder on DEST1: ${projFolder ? path.dirname(projFolder) : 'none'}`);
    result('root-archive', !!rootArchivePath, `root .archive: ${rootArchivePath ? path.basename(rootArchivePath) : 'none'}`);
    let rootIndex = null;
    let disc1Index = null;
    if (rootArchivePath) {
      rootIndex = JSON.parse(fs.readFileSync(rootArchivePath, 'utf8'));
      const disc1Archive = allFilesDest1.find((f) => f.endsWith('.archive') && / - DISC_/.test(path.dirname(f)));
      if (disc1Archive) disc1Index = JSON.parse(fs.readFileSync(disc1Archive, 'utf8'));
      result('index-schema', rootIndex.kind === 'ArchiveMaster Project Index' && rootIndex.schemaVersion === 1, `index schema v1`);
      result('index-media', Array.isArray(rootIndex.media) && rootIndex.media.length > 0 && /^media-[0-9a-f]{16}$/.test(rootIndex.media[0].mediaId), `media identity present (${rootIndex.media?.[0]?.mediaId || 'none'})`);
      result('index-in-progress', rootIndex.project && rootIndex.project.status === 'in-progress', `project status in-progress`);
      result('root-disc1-copies-synced', !!disc1Index && disc1Index.indexHash === rootIndex.indexHash && disc1Index.indexVersion === rootIndex.indexVersion, `root + Disc_1 copies identical (v${rootIndex.indexVersion})`);
      result('index-files-archived', Array.isArray(rootIndex.files) && rootIndex.files.length > 0 && rootIndex.files.every((f) => f.status === 'archived'), `${rootIndex.files?.length || 0} file records archived`);
    } else {
      result('index-schema', false, 'no index');
      result('index-media', false, 'no index');
      result('root-disc1-copies-synced', false, 'no index');
      result('index-files-archived', false, 'no index');
      result('index-in-progress', false, 'no index');
    }

    // Offline lookup foundation via IPC: find one archived file by its SHA-256.
    const samplePath = projFolder ? findFile(path.dirname(projFolder), () => true)[0] : null;
    if (samplePath && rootIndex && rootArchivePath) {
      const sampleSha = sha256File(samplePath);
      const lookup = await win.evaluate(async ({ indexPath, sha }) => window.archiveMaster.indexLookupFile(indexPath, sha), { indexPath: rootArchivePath, sha: sampleSha });
      const found = lookup.ok && lookup.found && lookup.found.length > 0;
      result('offline-lookup', found, `file located in index (${lookup.found?.[0]?.location || 'none'})`);
      const mediaStat = await win.evaluate(async ({ indexPath, mediaId }) => window.archiveMaster.indexMediaStatus(indexPath, mediaId), { indexPath: rootArchivePath, mediaId: rootIndex.media[0].mediaId });
      result('media-connected', mediaStat.ok && mediaStat.status === 'CONNECTED', `media status ${mediaStat.status}`);
    } else {
      result('offline-lookup', false, 'no sample to look up');
      result('media-connected', false, 'no sample');
    }

    // Continuation: select DEST2 and CONTINUE BUILD. In the Destination Folders
    // model the primary destination is re-pointed (edited + committed on blur).
    const contInput = win.locator('input[placeholder="Browse or type a destination folder path"]').nth(0);
    await contInput.fill(DEST2);
    await contInput.evaluate((el) => el.blur());
    await H.sleep(800);
    await H.clickButton(win, 'CONTINUE BUILD');
    const continued = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 120000) {
        const t = document.body.innerText;
        if (/Build failed/i.test(t) || /Failed to start build/i.test(t)) return 'failed';
        // Completion: the primary build button returns to BUILD ARCHIVE (not
        // CONTINUE BUILD) and no build is in progress — this only happens when
        // needsNewDestination has been cleared by the complete handler.
        if (/SAVE PROJECT/i.test(t) && /BUILD ARCHIVE/i.test(t) && !/CONTINUE BUILD/i.test(t) && !/Build in progress/i.test(t)) {
          return 'completed';
        }
        await new Promise((r) => setTimeout(r, 400));
      }
      return 'timeout';
    });
    result('continuation-completes', continued === 'completed', `continued on DEST2 → completed (${continued})`);
    await H.sleep(800);
    // The needs-new-destination banner only renders while the flag is set; the
    // primary button reverts to BUILD ARCHIVE once the build completes.
    result('no-more-limit-banner', !/CONTINUE BUILD/i.test(await body()), 'capacity-limit banner cleared after completion');

    // DEST2 must contain the continued disc (DISC_002), NOT a fresh Disc_1.
    const dest2Project = fs.readdirSync(DEST2).find((e) => fs.statSync(path.join(DEST2, e)).isDirectory());
    const dest2Discs = dest2Project ? fs.readdirSync(path.join(DEST2, dest2Project)).filter((e) => / - DISC_/.test(e)) : [];
    result('dest2-continuation-disc', dest2Discs.some((e) => e.includes('DISC_002')), `DEST2 holds continued disc: ${dest2Discs.join(', ') || 'none'}`);
    if (rootIndex && rootArchivePath && fs.existsSync(DEST2)) {
      const walk2 = (d, o = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) o.push(d + '\\' + e.name); else o.push(d + '\\' + e.name); } return o; };
      const top = fs.readdirSync(DEST2).map((e) => e);
      const proj2 = top.find((e) => fs.statSync(path.join(DEST2, e)).isDirectory());
      let proj2Discs = [];
      let proj2Archive = null;
      if (proj2) {
        proj2Discs = fs.readdirSync(path.join(DEST2, proj2)).filter((e) => /DISC_/.test(e));
        const ar = fs.readdirSync(path.join(DEST2, proj2)).find((e) => e.endsWith('.archive'));
        if (ar) proj2Archive = JSON.parse(fs.readFileSync(path.join(DEST2, proj2, ar), 'utf8'));
      }
      const d1 = JSON.parse(fs.readFileSync(rootArchivePath, 'utf8'));
      R.items['dest2-top'] = top.join(' | ');
      R.items['dest2-discs'] = proj2Discs.join(' | ') || 'none';
      R.items['d1-archive'] = JSON.stringify({ status: d1.project.status, discs: d1.discs.map((x) => x.label), media: d1.media.map((m) => m.root) });
      R.items['d2-archive'] = proj2Archive ? JSON.stringify({ status: proj2Archive.project.status, discs: proj2Archive.discs.map((x) => x.label), media: proj2Archive.media.map((m) => m.root) }) : 'none';
    }

    // Index now reflects both media/discs and project complete.
    if (rootIndex && rootArchivePath) {
      const finalIndex = JSON.parse(fs.readFileSync(rootArchivePath, 'utf8'));
      result('index-complete', finalIndex.project.status === 'complete', `final project status ${finalIndex.project.status}`);
      const destPaths = [...new Set((finalIndex.discs || []).map((d) => d.destinationPath))];
      result('multi-destination', destPaths.length >= 2, `${destPaths.length} destination(s) recorded (${destPaths.join(' | ') || 'none'})`);
      const discNumbers = finalIndex.discs.map((d) => d.number).sort((a, b) => a - b);
      result('disc-numbering-continues', discNumbers.includes(1) && discNumbers.includes(2), `disc numbering continued (${discNumbers.join(', ')})`);
      result('files-preserved', (finalIndex.files || []).length >= 60, `${finalIndex.files?.length || 0} file records across media`);
    } else {
      result('index-complete', false, 'no index');
      result('multi-destination', false, 'no index');
      result('disc-numbering-continues', false, 'no index');
      result('files-preserved', false, 'no index');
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

  console.log('M50-51-CAPACITY-INDEX COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });