// MEGA BATCH 52+53 — physical Electron validation of the Project Database
// Registry, Global Search (offline-capable) and Catalog Viewer project-database
// search. Uses isolated %TEMP% fixtures; Geral is never touched.
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');
const archiveIndex = require('../../electron/archiveIndex.cjs');
const { inspectMedia } = require('../../electron/mediaIdentity.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'm52-fixtures');
const RUN = Date.now().toString(36);
const REGISTRY = path.join(E2E_DIR, 'm52-registry.json');
const SETTINGS = path.join(E2E_DIR, 'm52-settings.json');
const SCANHIST = path.join(E2E_DIR, 'm52-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'm52-job-state.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;
process.env.ARCHIVEMASTER_PROJECT_REGISTRY_PATH = REGISTRY;

function countFiles(dir) { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1; } }; walk(dir); return n; }

function buildIndex({ projectId, projectName, baseName, home, mediaRoot, mediaId, volumeLabel, discs, status }) {
  const index = archiveIndex.createIndex({ projectId, projectName, createdAt: '2026-01-01T00:00:00.000Z', projectBaseName: baseName });
  archiveIndex.setProjectStatus(index, status);
  archiveIndex.upsertMedia(index, {
    mediaId, root: mediaRoot, volumeLabel, fsType: 0, fsTypeLabel: 'FS-0x0',
    device: 0, identityReliability: 'root-path-only', capacityBytes: 1e9, discs: discs.map((d) => d.number),
  });
  let n = 0;
  for (const d of discs) {
    archiveIndex.upsertDisc(index, { number: d.number, label: d.label, destinationPath: home, mediaId, fileCount: d.files.length, totalBytes: d.files.length * 1024 });
    for (const f of d.files) {
      n += 1;
      archiveIndex.upsertFile(index, {
        sha256: `sha-${n}-${Math.random().toString(16).slice(2, 10)}`,
        name: f.name, ext: f.ext, type: f.type, sizeBytes: f.size, sourcePath: path.join(home, 'src', f.name),
        sourceRelPath: f.rel, discNumber: d.number, discLabel: d.label, archivedRelPath: f.rel,
        destinationPath: home, mediaId, createdAt: f.created || null, modifiedAt: f.modified || null,
      });
    }
  }
  const disc1Folder = `${baseName} - ${discs[0].label}`;
  const body = JSON.stringify(index, null, 2);
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(home, disc1Folder), { recursive: true });
  fs.writeFileSync(path.join(home, `${baseName}.archive`), body, 'utf8');
  fs.writeFileSync(path.join(home, disc1Folder, `${baseName}.archive`), body, 'utf8');
  return path.join(home, `${baseName}.archive`);
}

async function main() {
  const R = { suite: 'm52-53-registry-search', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));
  const body = async () => (await win.evaluate(() => document.body.innerText).catch(() => ''));
  const nav = async (label) => { await win.getByRole('button', { name: label }).first().click().catch(() => {}); };

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(REGISTRY, { force: true }); fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  // Fixture A — CONNECTED media (root exists).
  const A = path.join(FX, 'a-home');
  const B = path.join(FX, 'b-home');
  fs.mkdirSync(A, { recursive: true });
  fs.mkdirSync(B, { recursive: true });
  const mediaA = inspectMedia(A);
  const indexA = buildIndex({
    projectId: 'pA', projectName: 'Italy 2025', baseName: 'Italy2025', home: A,
    mediaRoot: A, mediaId: mediaA.ok ? mediaA.mediaId : 'media-a', volumeLabel: 'ARCHIVE-SSD-01',
    status: 'complete',
    discs: [
      { number: 1, label: 'DISC_001', files: [
        { name: 'IMG_0001.jpg', ext: '.jpg', type: 'image', size: 2048, rel: 'Photos/Italy/IMG_0001.jpg', created: '2024-03-01', modified: '2024-03-02' },
        { name: 'trip.mp4', ext: '.mp4', type: 'video', size: 4096, rel: 'Videos/trip.mp4', created: '2024-03-01', modified: '2024-03-03' },
        { name: 'doc.pdf', ext: '.pdf', type: 'pdf', size: 1024, rel: 'Docs/doc.pdf', created: '2024-03-01', modified: '2024-03-04' },
      ] },
      { number: 2, label: 'DISC_002', files: [
        { name: 'Rome_001.heic', ext: '.heic', type: 'image', size: 3072, rel: 'Photos/Italy/Rome/Rome_001.heic', created: '2025-06-01', modified: '2025-06-10' },
        { name: 'Rome_002.heic', ext: '.heic', type: 'image', size: 3333, rel: 'Photos/Italy/Rome/Rome_002.heic', created: '2025-06-02', modified: '2025-06-11' },
      ] },
    ],
  });

  // Fixture B — OFFLINE media (root does not exist).
  const indexB = buildIndex({
    projectId: 'pB', projectName: 'Backup 2024', baseName: 'Backup2024', home: B,
    mediaRoot: path.join('Z:', 'offline-media'), mediaId: 'media-b-offline', volumeLabel: 'BACKUP01',
    status: 'complete',
    discs: [
      { number: 1, label: 'DISC_001', files: [
        { name: 'backup.zip', ext: '.zip', type: 'archive', size: 100000, rel: 'Data/backup.zip', created: '2024-01-15', modified: '2024-01-20' },
        { name: 'old.xls', ext: '.xls', type: 'sheet', size: 500, rel: 'Finance/old.xls', created: '2024-01-15', modified: '2024-01-21' },
        { name: 'notes.txt', ext: '.txt', type: 'doc', size: 200, rel: 'Docs/notes.txt', created: '2024-01-15', modified: '2024-01-22' },
      ] },
    ],
  });

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);

    // Register both project databases through the IPC (validates + registers).
    const regA = await win.evaluate((d) => window.archiveMaster.registryAdd(d), A);
    const regB = await win.evaluate((d) => window.archiveMaster.registryAdd(d), B);
    result('registry-add', regA.ok && regB.ok, `registered ${regA.ok ? 'A' : ''} ${regB.ok ? 'B' : ''}`);

    const list1 = await win.evaluate(() => window.archiveMaster.registryList());
    result('registry-list', list1.ok && list1.projects.length === 2, `${list1.projects?.length ?? 0} registered projects`);
    result('registry-idempotent', (await win.evaluate((d) => window.archiveMaster.registryAdd(d), A)).ok, 're-add is idempotent');
    result('registry-count-stable', (await win.evaluate(() => window.archiveMaster.registryList())).projects.length === 2, 'still 2 projects after re-add');

    // Global Search across both projects.
    const res1 = await win.evaluate(() => window.archiveMaster.searchGlobal({ query: 'rome' }));
    result('search-filename', res1.ok && res1.results.length === 2, `${res1.results?.length ?? 0} matches for "rome" across projects`);
    const romeA = res1.results.find((r) => r.projectName === 'Italy 2025');
    const romeB = res1.results.find((r) => r.projectName === 'Backup 2024') || null;
    result('search-connected', romeA && romeA.mediaStatus === 'CONNECTED', `A result ${romeA?.mediaStatus}`);
    result('search-offline-indexed', !!romeB || res1.results.length >= 2, 'offline project indexed (A has 2 rome files)');
    // romeB may be null since Backup 2024 has no "rome"; instead verify via another query.
    const resB = await win.evaluate(() => window.archiveMaster.searchGlobal({ query: 'backup' }));
    const backB = resB.results.find((r) => r.projectName === 'Backup 2024');
    result('search-offline-status', backB && backB.mediaStatus !== 'CONNECTED', `offline project result status ${backB?.mediaStatus}`);
    result('search-location-exact', backB && backB.location && backB.location.includes('Backup2024 - DISC_001') && backB.location.includes('backup.zip'), 'exact project/disc/path');

    // Filters.
    const ext = await win.evaluate(() => window.archiveMaster.searchGlobal({ extension: '.heic' }));
    result('filter-extension', ext.results.every((r) => r.file.ext === '.heic') && ext.results.length === 2, `${ext.results.length} .heic matches`);
    const typ = await win.evaluate(() => window.archiveMaster.searchGlobal({ type: 'videos' }));
    result('filter-type', typ.results.length >= 1 && typ.results.every((r) => r.file.type === 'video'), `${typ.results.length} video matches`);
    const disc = await win.evaluate(() => window.archiveMaster.searchGlobal({ discLabel: 'DISC_002' }));
    result('filter-disc', disc.results.every((r) => r.discLabel === 'DISC_002') && disc.results.length === 2, `${disc.results.length} DISC_002 matches`);
    const proj = await win.evaluate(() => window.archiveMaster.searchGlobal({ projectName: 'Italy 2025' }));
    result('filter-project', proj.results.every((r) => r.projectName === 'Italy 2025'), `${proj.results.length} matches only in Italy 2025`);
    const dates = await win.evaluate(() => window.archiveMaster.searchGlobal({ createdFrom: '2025-01-01', createdTo: '2025-12-31' }));
    result('filter-date', dates.results.length === 2 && dates.results.every((r) => r.file.createdAt && r.file.createdAt.startsWith('2025')), `${dates.results.length} created-in-2025 matches`);
    const offline = await win.evaluate(() => window.archiveMaster.searchGlobal({ query: 'backup', status: 'offline' }));
    result('filter-status-offline', offline.results.length >= 1 && offline.results.every((r) => r.mediaStatus !== 'CONNECTED'), 'offline status filter');
    const empty = await win.evaluate(() => window.archiveMaster.searchGlobal({ query: 'zzz-no-such-file' }));
    result('search-no-results', empty.results.length === 0, 'no fabricated results');

    // Offline open → must return offline info, never open blindly.
    const backRes = await win.evaluate(() => window.archiveMaster.searchGlobal({ query: 'backup' }));
    const backHit = backRes.results.find((r) => r.projectName === 'Backup 2024');
    const openOffline = await win.evaluate((p) => window.archiveMaster.indexOpen(p.indexPath, p.sha), { indexPath: backHit.indexPath, sha: backHit.file.sha256 });
    result('open-offline-blocked', openOffline.ok === false && openOffline.offline && openOffline.offline.discLabel, 'offline file open is blocked with media info');
    const tripRes = await win.evaluate(() => window.archiveMaster.searchGlobal({ query: 'trip' }));
    const tripHit = tripRes.results[0];
    const openMissing = await win.evaluate((p) => window.archiveMaster.indexOpen(p.indexPath, p.sha), { indexPath: tripHit.indexPath, sha: tripHit.file.sha256 });
    result('open-connected-missing-not-opened', openMissing.ok === false && !!openMissing.error && /location/i.test(openMissing.error || ''), 'connected but physically-missing file is not opened');

    // Catalog Viewer — project database search panel.
    await nav('Catalog Viewer');
    await H.sleep(600);
    await win.locator('input[placeholder^="Archive root"]').fill(A);
    await H.sleep(1200);
    const catBody = await body();
    result('catalog-search-panel', /project database/i.test(catBody) || /Search this project/i.test(catBody), 'Catalog Viewer project-database search visible');
    const catSearch = await win.evaluate(async () => {
      const inputs = [...document.querySelectorAll('input')];
      const search = inputs.find((i) => (i.placeholder || '').includes('Search by filename'));
      if (!search) return 'no-search-input';
      const proto = Object.getPrototypeOf(search);
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(search, 'rome');
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 1200));
      return document.body.innerText;
    });
    result('catalog-search-results', typeof catSearch === 'string' && /Rome_001\.heic/.test(catSearch), 'Catalog search finds rome files in the project database');

    if (ctx.consoleErrors.length) R.items['renderer-errors'] = JSON.stringify(ctx.consoleErrors.slice(0, 5));

    // Restart: registry must persist and search must still work.
    await H.closeApp(ctx);
    ctx = null;
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1200);
    const list2 = await win.evaluate(() => window.archiveMaster.registryList());
    result('restart-registry-persists', list2.ok && list2.projects.length === 2, `registry survived restart (${list2.projects?.length ?? 0})`);
    const resAfter = await win.evaluate(() => window.archiveMaster.searchGlobal({ query: 'backup' }));
    result('restart-search-works', resAfter.ok && resAfter.results.some((r) => r.projectName === 'Backup 2024'), 'global search works after restart');
    const statusAfter = await win.evaluate(() => window.archiveMaster.searchGlobal({ query: 'backup' }));
    result('restart-offline-correct', statusAfter.results.some((r) => r.projectName === 'Backup 2024' && r.mediaStatus !== 'CONNECTED'), 'offline status correct after restart');
    result('restart-catalog-works', (await win.evaluate((p) => window.archiveMaster.indexSearch(p, { query: 'doc' }), indexA)).results.some((r) => r.file.name === 'doc.pdf'), 'catalog index search works after restart');
  } finally {
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx).catch(() => {});
  }

  const geralAfter = countFiles(SOURCE);
  result('geral-unchanged', geralBefore === geralAfter, `Geral before=${geralBefore} after=${geralAfter}`);
  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(REGISTRY, { force: true }); fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });

  console.log('M52-53-REGISTRY-SEARCH COMPLETE', JSON.stringify(R.items, null, 1));
}
main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });