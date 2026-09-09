// MB50.04 — real Electron validation of Date / File Classification.
//
// Controlled fixture matrix exercising the SINGLE date-resolution authority
// (electron/dateResolution.cjs) through the real application:
//   EXIF photo (dto.jpg)                  → exif  (2026-06-23)
//   HEIC-like with embedded EXIF          → exif  (2026-06-23)
//   filename date (20260621_123456.bin)   → filename (2026-06-21)
//   filename date x2 (20260622_*_*.bin)   → filename (2026-06-22)
//   filename date (20260623_000001.bin)   → filename (2026-06-23)
//   Modified < Created (transfer.bin)     → modified (2026-06-15)
//   Modified >= Created (plain.bin)       → creation (today)
//
// The Scan Result classification breakdown must reconcile
//   exif(2) + filename(4) + modified(1) + creation(1) + unknown(0) = 8 files.
// A single-disc build then writes the canonical .archive and the file-level
// evidence (archivedDate / dateSource / classification / evidenceConflict /
// exifDate / filenameDate) is verified in the real index. Geral is untouched.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');
const { buildExifJpeg, buildHeicLike } = require('./exifFixtures.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-04-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST = path.join(FX, `dest-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'mb50-04-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-04-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-04-job-state.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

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
  const R = { suite: 'mb50-04-date-classification', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });

  const now = new Date();
  fs.writeFileSync(path.join(SRC, 'dto.jpg'), buildExifJpeg({ dateStr: '2026:06:23 20:30:11', mode: 'dto' }));
  fs.writeFileSync(path.join(SRC, 'real-like.heic'), buildHeicLike({ dateStr: '2026:06:23 20:30:11' }));
  fs.writeFileSync(path.join(SRC, '20260621_123456.bin'), Buffer.from('f21 ' + RUN));
  fs.writeFileSync(path.join(SRC, '20260622_000001.bin'), Buffer.from('f22a ' + RUN));
  fs.writeFileSync(path.join(SRC, '20260622_000002.bin'), Buffer.from('f22b ' + RUN));
  fs.writeFileSync(path.join(SRC, '20260623_000001.bin'), Buffer.from('f23a ' + RUN));
  // Modified < Created (transfer signal): create now, then push mtime back.
  const transferPath = path.join(SRC, 'transfer.bin');
  fs.writeFileSync(transferPath, Buffer.from('transfer ' + RUN));
  fs.utimesSync(transferPath, now, new Date('2026-06-15T10:00:00Z'));
  // Modified >= Created → creation fallback: push mtime forward.
  const plainPath = path.join(SRC, 'plain.bin');
  fs.writeFileSync(plainPath, Buffer.from('plain ' + RUN));
  fs.utimesSync(plainPath, now, new Date('2027-01-01T10:00:00Z'));

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1300);

    // Source + destination.
    await win.locator('input[placeholder="Browse or type a folder path"]').nth(0).fill(SRC);
    await H.clickButton(win, 'Add destination folder');
    await H.sleep(250);
    await win.locator('input[placeholder="Browse or type a destination folder path"]').nth(0).fill(DEST);
    await H.sleep(400);

    // Large Custom profile → single DISC so the build completes in one pass.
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
    const archiveSection = win.locator('section').filter({ hasText: 'Archive Configuration' });
    await archiveSection.locator('label', { hasText: 'Custom Size' }).locator('..').locator('input').fill('10');
    await archiveSection.locator('label', { hasText: 'Custom Size' }).locator('..').locator('select').selectOption('GB');
    await H.sleep(500);

    await H.clickButton(win, 'SCAN SOURCE');
    const summaryReady = await win.evaluate(async () => {
      const start = Date.now();
      while (Date.now() - start < 60000) {
        const el = document.querySelector('[data-testid=scan-result-summary]');
        if (el && /Date classification:/.test(el.innerText)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    });
    result('classification-summary-ready', summaryReady, 'MB50.04 classification summary rendered');

    const summaryText = summaryReady
      ? await win.evaluate(() => (document.querySelector('[data-testid=scan-result-summary]') || {}).innerText || '')
      : '';
    result('summary-files-8', /Files:\s*8/.test(summaryText), `files count 8 (${(summaryText.match(/Files:\s*(\d+)/) || [])[1] || '?'})`);
    const exifCount = (summaryText.match(/EXIF\s+(\d+)/) || [])[1] || '?';
    const filenameCount = (summaryText.match(/Filename\s+(\d+)/) || [])[1] || '?';
    const modifiedCount = (summaryText.match(/Modified\s+(\d+)/) || [])[1] || '?';
    const creationCount = (summaryText.match(/Created\s+(\d+)/) || [])[1] || '?';
    const unknownCount = (summaryText.match(/Unknown\s+(\d+)/) || [])[1] || '?';
    result('classification-exif-2', exifCount === '2', `EXIF classified ${exifCount}`);
    result('classification-filename-4', filenameCount === '4', `Filename classified ${filenameCount}`);
    result('classification-modified-1', modifiedCount === '1', `Modified classified ${modifiedCount}`);
    result('classification-creation-1', creationCount === '1', `Created classified ${creationCount}`);
    result('classification-unknown-0', unknownCount === '0', `Unknown classified ${unknownCount}`);
    // 2 + 4 + 1 + 1 + 0 = 8 → internally reconciled.
    result('classification-reconciled', Number(exifCount) + Number(filenameCount) + Number(modifiedCount) + Number(creationCount) + Number(unknownCount) === 8, 'EXIF+filename+modified+creation+unknown = total');
    result('conflict-flagged', /Conflicts\s+[1-9]/.test(summaryText), `conflict evidence flagged (${(summaryText.match(/Conflicts\s+(\d+)/) || [])[1] || '0'})`);
    result('summary-complete', /complete/.test(summaryText), 'scan result complete');

    // Build (single disc) → verify file-level evidence in the canonical .archive.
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
    result('build-completes', built === 'completed', `single-disc build completed (${built})`);
    await H.sleep(800);

    const allFiles = walkAll(DEST);
    const rootArchivePath = allFiles.find((f) => f.endsWith('.archive') && !/ - DISC_/.test(path.dirname(f))) || null;
    if (rootArchivePath) {
      const idx = JSON.parse(fs.readFileSync(rootArchivePath, 'utf8'));
      const files = idx.files || [];
      result('archive-files-8', files.length === 8, `${files.length} file records in .archive`);
      const dist = files.reduce((m, f) => { m[f.dateSource] = (m[f.dateSource] || 0) + 1; return m; }, {});
      result('archive-dateSource-exif-2', dist.exif === 2, `archive exif=${dist.exif}`);
      result('archive-dateSource-filename-4', dist.filename === 4, `archive filename=${dist.filename}`);
      result('archive-dateSource-modified-1', dist.modified === 1, `archive modified=${dist.modified}`);
      result('archive-dateSource-creation-1', dist.creation === 1, `archive creation=${dist.creation}`);
      result('archive-classification', files.every((f) => f.classification === 'classified'), 'all records classified');
      result('archive-evidence-fields', files.every((f) => 'exifDate' in f && 'filenameDate' in f && 'createdDate' in f && 'modifiedDate' in f && 'evidenceConflict' in f), 'evidence fields present per file');
      const dto = files.find((f) => f.name === 'dto.jpg');
      result('archive-dto-evidence', !!dto && dto.archivedDate === '2026-06-23' && dto.dateSource === 'exif' && dto.exifDate === '2026-06-23' && dto.evidenceConflict === true, `dto.jpg evidence (${dto ? JSON.stringify({ date: dto.archivedDate, src: dto.dateSource, exif: dto.exifDate, conflict: dto.evidenceConflict }) : 'none'})`);
      const transfer = files.find((f) => f.name === 'transfer.bin');
      result('archive-transfer-evidence', !!transfer && transfer.dateSource === 'modified' && transfer.archivedDate === '2026-06-15', `transfer.bin Modified<Created → modified (${transfer ? transfer.archivedDate : 'none'})`);
      const plain = files.find((f) => f.name === 'plain.bin');
      result('archive-plain-evidence', !!plain && plain.dateSource === 'creation', `plain.bin Modified>=Created → creation (${plain ? plain.dateSource : 'none'})`);
      const filenameFile = files.find((f) => f.name === '20260621_123456.bin');
      result('archive-filename-evidence', !!filenameFile && filenameFile.dateSource === 'filename' && filenameFile.filenameDate === '2026-06-21', `20260621 filename → ${filenameFile ? filenameFile.archivedDate : 'none'}`);
    } else {
      result('archive-files-8', false, 'no root .archive');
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

  console.log('MB50-04-DATE-CLASSIFICATION COMPLETE', JSON.stringify(R.items, null, 1));
  if (R.errors.length) process.exit(1);
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });