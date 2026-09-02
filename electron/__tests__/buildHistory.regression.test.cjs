// 14.10 — BUILD HISTORY READ-MODEL REGRESSION
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const {
  listBuildHistory,
  deriveEntry,
  searchHistory,
  filterHistory,
  sortHistory,
} = require('../buildHistory.cjs');

async function mkRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'am-history-'));
}

async function mkBuild(root, name, opts = {}) {
  const {
    projectId = `proj-${name}`, projectName = name, resumed = false,
    errors = [], withState = false, stateCopied = 0,
    reportName = null, malformedReport = false, legacy = false,
    verification = null, thumbnailsEnabled = true, thumbnailQuality = 20,
    detectDuplicates = true, sourceFolders = ['C:/src'], projectPath = null,
    totalFiles = 10, filesCopied = 10, discs = ['DISC_001'],
  } = opts;
  const folder = path.join(root, name);
  await fs.mkdir(path.join(folder, `${name} - DISC_001`), { recursive: true });
  await fs.writeFile(path.join(folder, `${name} - DISC_001`, 'f.txt'), 'data');
  await fs.writeFile(path.join(folder, 'labels.pdf'), '%PDF');
  const report = {
    projectName, generatedAt: new Date('2026-08-25T10:00:00Z').toISOString(),
    outputPath: folder, totalFiles, filesCopied, discs,
    errors, resumed, thumbnailGenerationEnabled: thumbnailsEnabled,
    thumbnailQuality, thumbnailCount: thumbnailsEnabled ? 7 : 0,
    options: { sourceFolders, detectDuplicates, projectId, projectPath },
  };
  if (legacy) delete report.options;
  if (withState) {
    await fs.writeFile(path.join(folder, '.archive-state.json'), JSON.stringify({
      buildId: `build_${name}`, outputPath: folder, projectId, projectName,
      plan: { discs: [{ label: 'DISC_001', files: [] }], totalFiles },
      copied: Array.from({ length: stateCopied }, (_, i) => `f${i}`),
      errors: [], paused: false, sourceFingerprint: 's', planFingerprint: 'p',
    }));
  }
  const finalName = reportName ?? (malformedReport
    ? `build-report - ${name}.json`
    : `build-report - ${projectName}.json`);
  await fs.writeFile(path.join(folder, finalName),
    malformedReport ? '{ broken !!' : JSON.stringify(report));
  if (verification) {
    await fs.writeFile(path.join(folder, `verification - ${projectName}.json`), JSON.stringify({
      status: verification, mode: 'structure',
      summary: { missingFiles: verification === 'ISSUES' ? 1 : 0, unexpectedFiles: 0, temporaryFiles: 0, hashMismatches: 0 },
      timestamp: new Date().toISOString(),
    }));
  }
  return folder;
}

describe('14.10 buildHistory — discovery', () => {
  let root;
  beforeEach(async () => { root = await mkRoot(); });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  it('discovers a valid completed build', async () => {
    await mkBuild(root, 'Alpha');
    const entries = await listBuildHistory({ roots: [root] });
    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe('Completed');
    expect(entries[0].projectName).toBe('Alpha');
    expect(entries[0].filesCopied).toBe(10);
    expect(entries[0].destinationExists).toBe(true);
  });

  it('supports collision-suffixed folders as independent records', async () => {
    await mkBuild(root, 'Alpha');
    await mkBuild(root, 'Alpha-01');
    const entries = await listBuildHistory({ roots: [root] });
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.folderName).sort()).toEqual(['Alpha', 'Alpha-01']);
  });

  it('ignores unrelated JSON and non-archive folders', async () => {
    await fs.writeFile(path.join(root, 'notes.json'), '{}');
    await fs.mkdir(path.join(root, 'random-project'), { recursive: true });
    await fs.writeFile(path.join(root, 'random-project', 'readme.md'), 'x');
    await mkBuild(root, 'Alpha');
    const entries = await listBuildHistory({ roots: [root] });
    expect(entries).toHaveLength(1);
  });

  it('malformed report → Invalid report, dashboard still usable', async () => {
    await mkBuild(root, 'Bad', { malformedReport: true });
    await mkBuild(root, 'Good');
    const entries = await listBuildHistory({ roots: [root] });
    expect(entries).toHaveLength(2);
    const bad = entries.find((e) => e.folderName === 'Bad');
    expect(bad.status).toBe('Invalid report');
    expect(bad.available).toBe(false);
  });

  it('missing report but interrupted state → Interrupted (not crash)', async () => {
    const f = await mkBuild(root, 'Orphan', { withReport: false, withState: true, stateCopied: 42 });
    // remove the labels/pdf marker? not needed; state alone qualifies via prefilter
    const entries = await listBuildHistory({ roots: [root] });
    const e = entries.find((x) => x.folder === f);
    expect(e.status).toBe('Interrupted');
    expect(e.stateFilesCopied).toBe(42);
  });

  it('legacy report without options block degrades to "—", never crashes', async () => {
    await mkBuild(root, 'Legacy', { legacy: true });
    const entries = await listBuildHistory({ roots: [root] });
    const e = entries[0];
    expect(e.sourceFolders).toBeNull();
    expect(e.duplicatesEnabled).toBeNull();
    expect(e.projectId).toBeNull();
  });
});

describe('14.10 buildHistory — identity & statuses', () => {
  let root;
  beforeEach(async () => { root = await mkRoot(); });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  it('same project NAME with different projectId stays distinct via folder+id', async () => {
    await mkBuild(root, 'Same Name', { projectId: 'pA' });
    await mkBuild(root, 'Same Name 2', { projectId: 'pB', projectName: 'Same Name' });
    const entries = await listBuildHistory({ roots: [root] });
    const ids = entries.map((e) => e.projectId).sort();
    expect(ids).toEqual(['pA', 'pB']);
  });

  it('interrupted + resumed pair keeps both facts', async () => {
    // interrupted record (state present, no report)
    const fA = await mkBuild(root, 'ProjX-attempt', { withReport: false, withState: true, stateCopied: 5 });
    void fA;
    // completed resumed record for same logical project
    await mkBuild(root, 'ProjX-final', { projectName: 'ProjX', resumed: true });
    const entries = await listBuildHistory({ roots: [root] });
    const interrupted = entries.find((e) => e.status === 'Interrupted');
    const completed = entries.find((e) => e.status === 'Completed');
    expect(interrupted).toBeTruthy();
    expect(completed.resumed).toBe(true);
  });

  it('errors → Failed; verification overlays Verified/Issues', async () => {
    await mkBuild(root, 'Broken', { errors: [{ file: 'x', error: 'boom' }] });
    await mkBuild(root, 'CheckedOK', { verification: 'HEALTHY' });
    await mkBuild(root, 'CheckedBad', { verification: 'ISSUES' });
    const entries = await listBuildHistory({ roots: [root] });
    const by = (n) => entries.find((e) => e.projectName === n || e.folderName === n);
    expect(by('Broken').status).toBe('Failed');
    expect(by('CheckedOK').status).toBe('Verified');
    expect(by('CheckedBad').status).toBe('Issues');
    expect(by('CheckedBad').verificationSummary.missingFiles).toBe(1);
  });
});

describe('14.10 buildHistory — search / filter / sort (pure)', () => {
  const entries = [
    { projectName: 'Photos', folderName: 'Photos', destination: 'D:/arc/Photos', sourceFolders: ['C:/pics'], buildId: 'b1', projectId: 'p1', status: 'Completed', resumed: false, verified: 'HEALTHY', errorCount: 0, filesCopied: 100, generatedAt: '2026-01-02T00:00:00Z' },
    { projectName: 'Docs', folderName: 'Docs', destination: 'E:/arc/Docs', sourceFolders: ['C:/docs'], buildId: 'b2', projectId: 'p2', status: 'Interrupted', resumed: false, verified: null, errorCount: 0, filesCopied: 5, generatedAt: '2026-03-01T00:00:00Z' },
    { projectName: 'Photos Resume', folderName: 'Photos-01', destination: 'D:/arc/Photos', sourceFolders: ['C:/pics'], buildId: 'b3', projectId: 'p1', status: 'Completed', resumed: true, verified: 'ISSUES', errorCount: 0, filesCopied: 300, generatedAt: '2026-05-05T00:00:00Z' },
  ];

  it('search matches project, destination, source and build id', () => {
    expect(searchHistory(entries, 'photos')).toHaveLength(2);
    expect(searchHistory(entries, 'e:/arc')).toHaveLength(1);
    expect(searchHistory(entries, 'c:/docs')).toHaveLength(1);
    expect(searchHistory(entries, 'b2')).toHaveLength(1);
    expect(searchHistory(entries, 'nothing-here')).toHaveLength(0);
  });

  it.each(['Completed', 'Interrupted', 'Resumed', 'Verified', 'Issues'])('filter %s', (f) => {
    const res = filterHistory(entries, f);
    switch (f) {
      case 'Completed': expect(res).toHaveLength(2); break;
      case 'Interrupted': expect(res.map((e) => e.projectName)).toEqual(['Docs']); break;
      case 'Resumed': expect(res.map((e) => e.projectName)).toEqual(['Photos Resume']); break;
      case 'Verified': expect(res.map((e) => e.projectName)).toEqual(['Photos']); break;
      case 'Issues': expect(res.map((e) => e.projectName)).toEqual(['Photos Resume']); break;
    }
  });

  it('sort: date desc default order, project asc, files asc/desc deterministic', () => {
    expect(sortHistory(entries).map((e) => e.projectName)).toEqual(['Photos Resume', 'Docs', 'Photos']);
    expect(sortHistory(entries, 'date', 'asc').map((e) => e.projectName)).toEqual(['Photos', 'Docs', 'Photos Resume']);
    expect(sortHistory(entries, 'project', 'asc').map((e) => e.projectName)).toEqual(['Docs', 'Photos', 'Photos Resume']);
    expect(sortHistory(entries, 'files', 'desc')[0].filesCopied).toBe(300);
    expect(sortHistory(entries, 'status', 'asc')[0].status).toBe('Completed');
  });
});

describe('14.10 buildHistory — safety shape', () => {
  it('deriveEntry on missing folder → Unavailable without throwing', async () => {
    const e = await deriveEntry(path.join(os.tmpdir(), 'am-hist-missing-zz'));
    expect(e.available).toBe(false);
    expect(e.status).toBe('Unavailable');
  });

  it('listBuildHistory tolerates a non-existent root among valid ones', async () => {
    const root = await mkRoot();
    await mkBuild(root, 'Alpha');
    const entries = await listBuildHistory({ roots: [root, 'Z:\\nope\\missing'] });
    expect(entries).toHaveLength(1);
    await fs.rm(root, { recursive: true, force: true });
  });
});
