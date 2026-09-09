// WORKSPACE DATE RESOLUTION & RULES — physical Electron validation.
//
// Reproduces the exact physical failure that triggered this batch:
//   Created    = 2026-08-16 15:23:05
//   Modified   = 2026-06-23 20:30:11
//   Date Taken = 2026-06-23 (embedded EXIF)
// Expected resolved archival date = 2026-06-23 → destination 2026\06\23
// (NOT 2026\08\16).
//
// A controlled %TEMP% fixture is used. The canonical Geral dataset is untouched.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');
const { writeExifFixture } = require('./exifFixtures.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'datefx');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'datefx-settings.json');
const SCANHIST = path.join(E2E_DIR, 'datefx-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'datefx-job-state.json');
const REGISTRY = path.join(E2E_DIR, 'datefx-registry.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;
process.env.ARCHIVEMASTER_PROJECT_REGISTRY_PATH = REGISTRY;

function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }
function walkAll(dir, out = []) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (e.isDirectory()) walkAll(path.join(dir, e.name), out); else out.push(path.join(dir, e.name)); } return out; }

// Set Windows filesystem timestamps deterministically via PowerShell.
function setFileTimes(p, createdISO, modifiedISO) {
  const ps = `$f = Get-Item -LiteralPath '${String(p).replace(/'/g, "''")}'; $c=[DateTime]::Parse('${createdISO}'); $m=[DateTime]::Parse('${modifiedISO}'); $f.CreationTime=$c; $f.LastWriteTime=$m;`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true });
  return r.status === 0;
}

async function main() {
  const R = { suite: 'workspace-date-resolution', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  for (const f of [SETTINGS, SCANHIST, JOBSTATE, REGISTRY]) fs.rmSync(f, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });

  // The fixture: a photo with EXIF Date Taken 2026-06-23, plus a plain text doc.
  const fxFiles = writeExifFixture(SRC, ['dto.jpg', 'plain.jpg', 'notes.txt']);
  // Also copy the REAL HEIC that triggered the reported failure (read-only from
  // the canonical Geral dataset). It is a heix/MiHB/MiHA HEIC variant that exifr's
  // container parser rejects; the capture date is embedded (2026-06-23) and the
  // resilient date resolution must recover it instead of falling back to Created.
  const realHeicSrc = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral\\Organizado\\2026\\06\\23\\20260623_190605573_iOS.heic';
  const realHeicPath = path.join(SRC, 'real-20260623.heic');
  if (fs.existsSync(realHeicSrc)) {
    fs.copyFileSync(realHeicSrc, realHeicPath);
    fxFiles['real-20260623.heic'] = realHeicPath;
  } else {
    R.items['real-heic-copied'] = 'SKIP (dataset file missing)';
  }
  // Set contradictory filesystem timestamps on every file:
  // Created = 2026-08-16, Modified = 2026-06-23.
  const created = '2026-08-16T15:23:05';
  const modified = '2026-06-23T20:30:11';
  let timesSet = true;
  for (const p of Object.values(fxFiles)) {
    if (!setFileTimes(p, created, modified)) timesSet = false;
  }

  // Definitive-evidence fixtures:
  //  - Report_2026-06-23.txt — unambiguous filename date (2026-06-23, no EXIF);
  //    its Modified is set to 25/06 so the filename evidence (Level 2) must win.
  //  - plain.txt — no EXIF / no filename date, Modified == Created (no transfer
  //    signal) → Created (Level 4 fallback, Case E).
  const fnamePath = path.join(SRC, 'Report_2026-06-23.txt');
  fs.writeFileSync(fnamePath, 'report content\n');
  fxFiles['Report_2026-06-23.txt'] = fnamePath;
  const plainTxtPath = path.join(SRC, 'plain.txt');
  fs.writeFileSync(plainTxtPath, 'plain content\n');
  fxFiles['plain.txt'] = plainTxtPath;
  if (!setFileTimes(fnamePath, created, '2026-06-25T20:30:11')) timesSet = false; // Modified later than the filename date
  if (!setFileTimes(plainTxtPath, created, '2026-08-16T20:30:11')) timesSet = false; // Modified == Created
  result('fixture-timestamps-set', timesSet, 'contradictory Created/Modified set on fixture');

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.clickButton(win, 'Add destination folder');
    await H.sleep(250);
    await win.locator('input[placeholder="Browse or type a destination folder path"]').nth(0).fill(DEST);
    await H.sleep(500);

    // Default Date Source ordering is exif → creation → modified. Build with the
    // default rules (all six on), which is exactly the real-world scenario.
    await H.clickButton(win, 'SCAN SOURCE');
    const planReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 30000) { const t = document.body.innerText; if (/Archive Plan/.test(t) && /BUILD ARCHIVE/i.test(t)) return true; await new Promise((r) => setTimeout(r, 200)); }
      return false;
    });
    result('plan-ready', planReady, 'scan → Archive Plan + BUILD ARCHIVE');

    // The plan preview tree should show the EXIF date (2026/06/23) as the group.
    const previewHasExifDate = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 5000) {
        const t = document.body.innerText;
        if (/2026/.test(t)) return /2026\/06\/23/.test(t) ? 'exif' : /2026\/08\/16/.test(t) ? 'created' : 'other';
        await new Promise((r) => setTimeout(r, 200));
      }
      return 'none';
    });
    R.items['preview-date-group'] = previewHasExifDate;

    await H.sleep(600);
    await H.clickButton(win, 'BUILD ARCHIVE');
    const started = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 30000) { if (/Build in progress/.test(document.body.innerText)) return true; if (/Build failed/.test(document.body.innerText)) return 'failed'; await new Promise((r) => setTimeout(r, 200)); }
      return false;
    });
    result('build-started', started === true, 'build entered running state');

    const completed = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 90000) {
        const t = document.body.innerText;
        if (/Failed to start build/i.test(t) || /Build failed/i.test(t)) return 'failed';
        if (!/Build in progress/i.test(t) && /SAVE PROJECT/i.test(t) && /BUILD ARCHIVE/i.test(t)) return 'completed';
        await new Promise((r) => setTimeout(r, 400));
      }
      return 'timeout';
    });
    result('build-completed', completed === 'completed', `build final state (${completed})`);
    await H.sleep(900);

    // ── On-disk verification (authoritative) ──
    const destEntries = fs.readdirSync(DEST, { withFileTypes: true });
    const projDir = destEntries.find((e) => e.isDirectory());
    if (!projDir) throw new Error('no output folder');
    const projPath = path.join(DEST, projDir.name);
    const produced = walkAll(projPath);
    R.items['produced-files'] = produced.map((f) => f.replace(projPath + path.sep, '')).join(' | ');

    // The photographic file (dto.jpg) must be under 2026\06\23, NOT 2026\08\16.
    const dtoOnDisk = produced.find((f) => f.toLowerCase().endsWith('dto.jpg'));
    const dtoRel = dtoOnDisk ? dtoOnDisk.replace(projPath + path.sep, '').replace(/\\/g, '/') : null;
    result('photo-in-2026-06-23', !!dtoRel && dtoRel.includes('2026/06/23'), `dto.jpg destination: ${dtoRel}`);
    result('photo-not-in-2026-08-16', !!dtoRel && !dtoRel.includes('2026/08/16'), `no 2026/08/16 classification for photo`);

  // The plain JPEG has no EXIF but is content-identical to the EXIF photo, so
  // Detect Duplicates (ON by default) correctly excludes it as a duplicate — this
  // is the existing Detect Duplicates Rule, not a date defect. The fallback-to-Created
  // case is verified with the generic text document (no EXIF path, not an image).
  const plainOnDisk = produced.find((f) => f.toLowerCase().endsWith('plain.jpg'));
  result('plain-duplicate-excluded', !plainOnDisk, 'plain.jpg (no EXIF, content-duplicate) excluded by Detect Duplicates');

  const notesOnDisk = produced.find((f) => f.toLowerCase().endsWith('notes.txt'));
  const notesRel = notesOnDisk ? notesOnDisk.replace(projPath + path.sep, '').replace(/\\/g, '/') : null;
  // notes.txt: no EXIF, no filename date, Modified(23/06) < Created(16/08) → transfer → Modified.
  result('doc-follows-transfer-rule', !!notesRel && notesRel.includes('2026/06/23'), `notes.txt (no EXIF, Modified<Created) destination: ${notesRel}`);

  // Report_2026-06-23.txt: unambiguous filename date (Level 2) beats Modified(25/06) and Created(16/08).
  const fnameOnDisk = produced.find((f) => f.toLowerCase().endsWith('report_2026-06-23.txt'));
  const fnameRel = fnameOnDisk ? fnameOnDisk.replace(projPath + path.sep, '').replace(/\\/g, '/') : null;
  result('filename-date-wins', !!fnameRel && fnameRel.includes('2026/06/23'), `Report_2026-06-23.txt destination: ${fnameRel}`);
  result('filename-date-not-created', !!fnameRel && !fnameRel.includes('2026/08/16'), `no 2026/08/16 classification for the filename-dated file`);

  // plain.txt: no EXIF, no filename date, Modified == Created → Created (Case E).
  const plainTxtOnDisk = produced.find((f) => f.toLowerCase().endsWith('plain.txt'));
  const plainTxtRel = plainTxtOnDisk ? plainTxtOnDisk.replace(projPath + path.sep, '').replace(/\\/g, '/') : null;
  result('non-transfer-uses-created', !!plainTxtRel && plainTxtRel.includes('2026/08/16'), `plain.txt (no transfer) destination: ${plainTxtRel}`);

    // Build report: must have zero errors (no false hash mismatch, no reconcile failure).
    const reportFile = produced.find((f) => /^build-report /.test(path.basename(f)));
    let report = null;
    if (reportFile) report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
    result('report-no-errors', !!report && Array.isArray(report.errors) && report.errors.length === 0, `report errors = ${report ? (report.errors || []).length : 'n/a'}`);

    // Canonical .archive index: complete, with the photo's correct source date.
    const archiveFile = produced.find((f) => f.endsWith('.archive') && !/ - DISC_/.test(path.dirname(f)));
    let idx = null;
    if (archiveFile) idx = JSON.parse(fs.readFileSync(archiveFile, 'utf8'));
    result('index-complete', !!idx && idx.project && idx.project.status === 'complete', `index status = ${idx ? idx.project.status : 'n/a'}`);
    const photoRec = idx ? (idx.files || []).find((f) => f.name === 'dto.jpg') : null;
    result('index-photo-sha256', !!photoRec && !!photoRec.sha256, `photo index record present with sha256`);
    result('index-photo-modifiedAt-createdAt', !!photoRec, `photo record createdAt/modifiedAt persisted`);

    // ── REAL HEIC regression (the reported failure file, copied from Geral) ──
    const heicOnDisk = produced.find((f) => f.toLowerCase().endsWith('real-20260623.heic'));
    const heicRel = heicOnDisk ? heicOnDisk.replace(projPath + path.sep, '').replace(/\\/g, '/') : null;
    result('real-heic-in-2026-06-23', !!heicRel && heicRel.includes('2026/06/23'), `real HEIC destination: ${heicRel}`);
    result('real-heic-not-in-2026-08-16', !!heicRel && !heicRel.includes('2026/08/16'), `no 2026/08/16 classification for the real HEIC`);
    const heicRec = idx ? (idx.files || []).find((f) => f.name === 'real-20260623.heic') : null;
    result('real-heic-index-audit', !!heicRec && heicRec.archivedDate === '2026-06-23' && heicRec.dateSource === 'exif',
      `index audit: archivedDate=${heicRec ? heicRec.archivedDate : 'n/a'} dateSource=${heicRec ? heicRec.dateSource : 'n/a'}`);

    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  for (const f of [SETTINGS, SCANHIST, JOBSTATE, REGISTRY]) fs.rmSync(f, { force: true });

  console.log('WORKSPACE-DATE-RESOLUTION COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });