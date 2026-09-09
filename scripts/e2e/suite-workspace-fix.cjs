// WORKSPACE FLOW CORRECTION — physical Electron validation.
//
// Reproduces the real-world scenario that produced the false
// "Hash mismatch: today / alice.txt.bz2 / data.js / gendata.py" errors:
// a Workspace build over a source whose files have UNIQUE sizes (the workspace
// scan only hashes files whose size occurs more than once, so these files carry
// no scan-time hash). With the corrected verification contract the build must
// complete cleanly: no Hash mismatch, no .archive-state.json left behind,
// build report error-free, canonical .archive index status 'complete' with
// correct per-file hashes, and every archived file byte-identical to its source.
//
// Uses isolated %TEMP% fixtures. Never touches the canonical Geral dataset.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'wsfx');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'wsfx-settings.json');
const SCANHIST = path.join(E2E_DIR, 'wsfx-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'wsfx-job-state.json');
const REGISTRY = path.join(E2E_DIR, 'wsfx-registry.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;
process.env.ARCHIVEMASTER_PROJECT_REGISTRY_PATH = REGISTRY;

// Each file has a UNIQUE size so the workspace scan does not hash it at scan
// time (file.sha256 stays null) — exactly the pre-fix false-mismatch condition.
// Names mirror the previously observed fixture files.
const FILES = [
  { name: 'today', size: 324 },
  { name: 'alice.txt.bz2', size: 48984 },
  { name: 'data.js', size: 95911 },
  { name: 'gendata.py', size: 618 },
  { name: 'photo.jpg', size: 2048 },
  { name: 'notes.md', size: 4096 },
  { name: 'archive.zip', size: 10240 },
  { name: 'video.mp4', size: 65536 },
];

function countFiles(dir) {
  let n = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } };
  walk(dir);
  return n;
}
function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function listFiles(dir) {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else out.push(path.join(d, e.name)); } };
  walk(dir);
  return out;
}

async function main() {
  const R = { suite: 'workspace-flow-correction', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  for (const f of [SETTINGS, SCANHIST, JOBSTATE, REGISTRY]) fs.rmSync(f, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });

  const sourceHashes = {};
  for (let i = 0; i < FILES.length; i += 1) {
    const f = FILES[i];
    const buf = Buffer.alloc(f.size, 0x40 + i);
    buf.write(f.name, 0, 'utf8');
    fs.writeFileSync(path.join(SRC, f.name), buf);
    sourceHashes[f.name] = sha256File(path.join(SRC, f.name));
  }

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;
  const mainLog = [];

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    const proc = ctx.app.process();
    proc.stdout.on('data', (d) => { mainLog.push(String(d)); });
    proc.stderr.on('data', (d) => { mainLog.push(String(d)); });
    await H.sleep(1300);

    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.clickButton(win, 'Add destination folder');
    await H.sleep(250);
    await win.locator('input[placeholder="Browse or type a destination folder path"]').nth(0).fill(DEST);
    await H.sleep(500);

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

    await H.sleep(700);
    await H.clickButton(win, 'BUILD ARCHIVE');

    const started = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 30000) {
        const t = document.body.innerText;
        if (/Build in progress/i.test(t)) return true;
        if (/Build failed/i.test(t) || /Failed to start build/i.test(t)) return 'failed';
        await new Promise((r) => setTimeout(r, 200));
      }
      return false;
    });
    result('build-started', started === true, 'build entered running state');

    const completed = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 120000) {
        const t = document.body.innerText;
        if (/Failed to start build/i.test(t) || /Build failed/i.test(t)) return 'failed';
        if (!/Build in progress/i.test(t) && /SAVE PROJECT/i.test(t) && /BUILD ARCHIVE/i.test(t)) return 'completed';
        await new Promise((r) => setTimeout(r, 400));
      }
      return 'timeout';
    });
    result('build-completed', completed === 'completed', `build final state (${completed})`);

    await H.sleep(1000);

    // Open the Logs panel and verify the app log.
    await win.locator('summary', { hasText: /Show log/ }).first().click().catch(() => {});
    await H.sleep(500);
    const logText = await win.evaluate(() => document.body.innerText).catch(() => '');
    result('log-no-hash-mismatch', !/Hash mismatch/.test(logText), 'no "Hash mismatch" in application log');
    result('log-completed', /Archive build completed successfully/.test(logText), '"Archive build completed successfully" in log');

    // ── On-disk verification (authoritative) ──
    const destEntries = fs.readdirSync(DEST, { withFileTypes: true });
    const projDir = destEntries.find((e) => e.isDirectory());
    result('output-folder', !!projDir, `output folder: ${projDir ? projDir.name : 'none'}`);
    if (!projDir) throw new Error('no output folder created');
    const projPath = path.join(DEST, projDir.name);
    const produced = listFiles(projPath);
    R.items['produced-files'] = produced.map((f) => f.replace(projPath + path.sep, '')).join(' | ');

    const stateFile = produced.find((f) => path.basename(f).toLowerCase() === '.archive-state.json');
    result('no-state-file', !stateFile, 'no .archive-state.json after clean success');

    const reportFile = produced.find((f) => /^build-report /.test(path.basename(f)));
    result('report-exists', !!reportFile, `build report: ${reportFile ? path.basename(reportFile) : 'none'}`);
    let report = null;
    if (reportFile) report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
    result('report-no-errors', !!report && Array.isArray(report.errors) && report.errors.length === 0, `report errors = ${report ? (report.errors || []).length : 'n/a'}`);

    const archiveFile = produced.find((f) => f.endsWith('.archive') && !/ - DISC_/.test(path.dirname(f)));
    result('archive-exists', !!archiveFile, `canonical .archive: ${archiveFile ? path.basename(archiveFile) : 'none'}`);
    let idx = null;
    if (archiveFile) idx = JSON.parse(fs.readFileSync(archiveFile, 'utf8'));
    result('index-complete', !!idx && idx.project && idx.project.status === 'complete', `index project.status = ${idx ? idx.project.status : 'n/a'}`);
    result('index-all-files-hashed', !!idx && Array.isArray(idx.files) && idx.files.length === FILES.length && idx.files.every((f) => !!f.sha256), `index file records = ${idx ? (idx.files || []).length : 'n/a'}, all with sha256`);

    // Physical integrity: every index file record must match the bytes on disc
    // AND the original source file.
    let allMatch = true;
    const mismatches = [];
    if (idx) {
      for (const rec of idx.files) {
        const base = idx.project.projectBaseName;
        const p = path.join(rec.destinationPath, `${base} - ${rec.discLabel}`, ...String(rec.archivedRelPath).split('/'));
        if (!fs.existsSync(p)) { allMatch = false; mismatches.push(`${rec.name}: missing`); continue; }
        const h = sha256File(p);
        if (h !== rec.sha256) { allMatch = false; mismatches.push(`${rec.name}: index ${rec.sha256} != disc ${h}`); }
        if (sourceHashes[rec.name] && h !== sourceHashes[rec.name]) { allMatch = false; mismatches.push(`${rec.name}: disc != source`); }
      }
    }
    result('physical-hash-integrity', allMatch, allMatch ? 'all archived files match index + source hashes' : mismatches.slice(0, 5).join(' | '));

    const observed = ['today', 'alice.txt.bz2', 'data.js', 'gendata.py'];
    result('observed-files-archived', !!idx && observed.every((n) => idx.files.some((f) => f.name === n)), 'all 4 previously-mismatched files archived without error');

    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));
  } finally {
    H.saveResults(R);
    const logFile = path.join(E2E_DIR, 'wsfx-main.log');
    fs.writeFileSync(logFile, mainLog.join('\n'), 'utf8');
    if (R.errors.length) {
      console.error('=== MAIN PROCESS LOG (tail 80) ===');
      console.error(mainLog.join('').split('\n').filter(Boolean).slice(-80).join('\n'));
    }
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  for (const f of [SETTINGS, SCANHIST, JOBSTATE, REGISTRY]) fs.rmSync(f, { force: true });

  console.log('WORKSPACE-FLOW-CORRECTION COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });