'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const {
  BuildHistoryStore,
  listBuildHistory,
  deriveEntry,
  searchHistory,
  filterHistory,
  sortHistory,
  STATUS_FILTERS,
} = require('../buildHistory.cjs');

describe('BH1.00 — BUILD HISTORY & ARCHIVE LIFECYCLE (BH1-01 to BH1-50)', () => {
  let tempDir;
  let storeFile;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-bh1-test-'));
    storeFile = path.join(tempDir, 'build-history.json');
  });

  afterEach(() => {
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {}
  });

  // Helper to create test archive structure
  async function createMockArchive(root, name, opts = {}) {
    const {
      projectId = 'proj-' + name,
      projectName = name,
      resumed = false,
      errors = [],
      withState = false,
      stateCopied = 0,
      reportName = null,
      malformedReport = false,
      verification = null,
      thumbnailsEnabled = true,
      thumbnailQuality = 20,
      detectDuplicates = true,
      sourceFolders = ['C:/src'],
      projectPath = null,
      totalFiles = 10,
      filesCopied = 10,
      discs = ['DISC_001'],
    } = opts;

    const folder = path.join(root, name);
    await fsp.mkdir(path.join(folder, name + ' - DISC_001'), { recursive: true });
    await fsp.writeFile(path.join(folder, name + ' - DISC_001', 'sample.txt'), 'content');
    await fsp.writeFile(path.join(folder, 'labels.pdf'), '%PDF-1.4');

    const report = {
      projectName,
      generatedAt: new Date('2026-09-01T12:00:00Z').toISOString(),
      startedAt: new Date('2026-09-01T11:55:00Z').toISOString(),
      outputPath: folder,
      totalFiles,
      filesCopied,
      discs,
      errors,
      resumed,
      thumbnailGenerationEnabled: thumbnailsEnabled,
      thumbnailQuality,
      thumbnailCount: thumbnailsEnabled ? 5 : 0,
      options: { sourceFolders, detectDuplicates, projectId, projectPath },
    };

    if (withState) {
      await fsp.writeFile(path.join(folder, '.archive-state.json'), JSON.stringify({
        buildId: 'build_' + name,
        outputPath: folder,
        projectId,
        projectName,
        plan: { discs: [{ label: 'DISC_001', files: [] }], totalFiles },
        copied: Array.from({ length: stateCopied }, (_, i) => 'f' + i),
        errors: [],
        paused: false,
      }));
    }

    const finalReportName = reportName ?? (malformedReport ? 'build-report - ' + name + '.json' : 'build-report - ' + projectName + '.json');
    await fsp.writeFile(path.join(folder, finalReportName), malformedReport ? '{ corrupt json' : JSON.stringify(report));

    if (verification) {
      await fsp.writeFile(path.join(folder, 'verification - ' + projectName + '.json'), JSON.stringify({
        status: verification,
        mode: 'structure',
        summary: { missingFiles: verification === 'ISSUES' ? 2 : 0, unexpectedFiles: 0, temporaryFiles: 0, hashMismatches: 0 },
        timestamp: new Date().toISOString(),
      }));
    }

    return folder;
  }

  // ─── 01-10: Persistent Store, Schema & Corruption Recovery ──────────────────
  describe('Store Persistence & Resilience (BH1-01 to BH1-10)', () => {
    it('BH1-01: initializes clean store when file does not exist', () => {
      const store = new BuildHistoryStore({ storePath: storeFile });
      expect(store.list()).toEqual([]);
    });

    it('BH1-02: records a complete build event and writes atomically', () => {
      const store = new BuildHistoryStore({ storePath: storeFile });
      const rec = store.recordBuildEvent({
        projectName: 'Family Photos 2026',
        buildId: 'b_001',
        outputPath: 'D:/Archives/FamilyPhotos',
        totalFiles: 150,
        filesCopied: 150,
      });
      expect(rec).not.toBeNull();
      expect(rec.projectName).toBe('Family Photos 2026');
      expect(fs.existsSync(storeFile)).toBe(true);

      const reloaded = new BuildHistoryStore({ storePath: storeFile });
      expect(reloaded.list()).toHaveLength(1);
      expect(reloaded.list()[0].projectName).toBe('Family Photos 2026');
    });

    it('BH1-03: quarantines corrupted JSON file and starts with clean store', () => {
      fs.writeFileSync(storeFile, '{ malformed json content...', 'utf8');
      const store = new BuildHistoryStore({ storePath: storeFile });
      expect(store.list()).toEqual([]);

      const files = fs.readdirSync(tempDir);
      const corruptFile = files.find(f => f.includes('corrupt'));
      expect(corruptFile).toBeDefined();
    });

    it('BH1-04: ignores invalid schema versions or bad records gracefully', () => {
      fs.writeFileSync(storeFile, JSON.stringify({ schemaVersion: 999, records: 'not an array' }), 'utf8');
      const store = new BuildHistoryStore({ storePath: storeFile });
      expect(store.list()).toEqual([]);
    });

    it('BH1-05: updates existing record when recording same buildId or outputPath', () => {
      const store = new BuildHistoryStore({ storePath: storeFile });
      store.recordBuildEvent({ buildId: 'b_100', projectName: 'Initial', status: 'In Progress', outputPath: 'D:/Arc1' });
      store.recordBuildEvent({ buildId: 'b_100', projectName: 'Final', status: 'Completed', outputPath: 'D:/Arc1' });

      expect(store.list()).toHaveLength(1);
      expect(store.list()[0].projectName).toBe('Final');
      expect(store.list()[0].status).toBe('Completed');
    });

    it('BH1-06: non-destructive record removal deletes metadata only', () => {
      const store = new BuildHistoryStore({ storePath: storeFile });
      const rec = store.recordBuildEvent({ buildId: 'b_200', projectName: 'Test Del', outputPath: 'D:/ArcTest' });
      expect(store.list()).toHaveLength(1);

      const removed = store.remove(rec.historyId);
      expect(removed).toBe(true);
      expect(store.list()).toHaveLength(0);

      const reloaded = new BuildHistoryStore({ storePath: storeFile });
      expect(reloaded.list()).toHaveLength(0);
    });

    it('BH1-07: clear() removes all history records from store', () => {
      const store = new BuildHistoryStore({ storePath: storeFile });
      store.recordBuildEvent({ buildId: 'b_1' });
      store.recordBuildEvent({ buildId: 'b_2' });
      expect(store.list()).toHaveLength(2);

      store.clear();
      expect(store.list()).toHaveLength(0);
    });

    it('BH1-08: preserves timestamps (createdAt, startedAt, completedAt, durationMs)', () => {
      const store = new BuildHistoryStore({ storePath: storeFile });
      const rec = store.recordBuildEvent({
        startedAt: '2026-09-01T10:00:00Z',
        completedAt: '2026-09-01T10:05:00Z',
        durationMs: 300000,
      });
      expect(rec.startedAt).toBe('2026-09-01T10:00:00Z');
      expect(rec.completedAt).toBe('2026-09-01T10:05:00Z');
      expect(rec.durationMs).toBe(300000);
    });

    it('BH1-09: handles store without pre-existing folder', () => {
      const deepPath = path.join(tempDir, 'sub1', 'sub2', 'history.json');
      const store = new BuildHistoryStore({ storePath: deepPath });
      store.recordBuildEvent({ projectName: 'Nested Store' });
      expect(fs.existsSync(deepPath)).toBe(true);
    });

    it('BH1-10: sanitizes invalid fields to safe defaults', () => {
      const store = new BuildHistoryStore({ storePath: storeFile });
      const rec = store.recordBuildEvent({
        projectName: 12345,
        totalFiles: 'not a number',
        discLabels: 'single disc',
        errors: 'error string',
      });
      expect(typeof rec.projectName).toBe('string');
      expect(rec.totalFiles).toBeNull();
      expect(Array.isArray(rec.discLabels)).toBe(true);
      expect(Array.isArray(rec.errors)).toBe(true);
    });
  });

  // ─── 11-20: Historical Truth Principle & Live Availability ──────────────────
  describe('Historical Truth Principle & Availability (BH1-11 to BH1-20)', () => {
    it('BH1-11: marks existing archive folder as AVAILABLE', async () => {
      const archiveDir = await createMockArchive(tempDir, 'ArcAvail');
      const store = new BuildHistoryStore({ storePath: storeFile });
      store.recordBuildEvent({ projectName: 'ArcAvail', outputPath: archiveDir, status: 'Completed' });

      const list = await listBuildHistory({ roots: [tempDir], storePath: storeFile });
      const item = list.find(e => e.projectName === 'ArcAvail');
      expect(item).toBeDefined();
      expect(item.available).toBe(true);
      expect(item.availability).toBe('AVAILABLE');
      expect(item.destinationExists).toBe(true);
    });

    it('BH1-12: preserves historical record when archive folder is deleted/missing (MISSING)', async () => {
      const missingPath = path.join(tempDir, 'DeletedArc');
      const store = new BuildHistoryStore({ storePath: storeFile });
      store.recordBuildEvent({ projectName: 'DeletedArc', outputPath: missingPath, status: 'Completed' });

      const list = await listBuildHistory({ roots: [tempDir], storePath: storeFile });
      const item = list.find(e => e.projectName === 'DeletedArc');
      expect(item).toBeDefined();
      expect(item.available).toBe(false);
      expect(item.availability).toBe('MISSING');
      expect(item.status).toBe('Unavailable');
    });

    it('BH1-13: marks unmounted drive as DESTINATION_UNAVAILABLE without losing history', async () => {
      const unmountedDrivePath = 'Q:\\UnmountedBackupDrive\\Archive2026';
      const store = new BuildHistoryStore({ storePath: storeFile });
      store.recordBuildEvent({ projectName: 'DriveArc', outputPath: unmountedDrivePath, status: 'Completed' });

      const list = await listBuildHistory({ roots: [], storePath: storeFile });
      const item = list.find(e => e.projectName === 'DriveArc');
      expect(item).toBeDefined();
      expect(item.available).toBe(false);
      expect(item.availability).toBe('DESTINATION_UNAVAILABLE');
    });

    it('BH1-14: marks folder with missing/corrupted report as INACCESSIBLE in deriveEntry', async () => {
      const corruptedDir = await createMockArchive(tempDir, 'CorruptArc', { malformedReport: true });
      const derived = await deriveEntry(corruptedDir);
      expect(derived.available).toBe(false);
      expect(derived.availability).toBe('INACCESSIBLE');
      expect(derived.status).toBe('Invalid report');
    });

    it('BH1-15: detects live running build dynamically from activeOutputDirs', async () => {
      const liveDir = await createMockArchive(tempDir, 'LiveArc', { withState: true, stateCopied: 5 });
      const statePath = path.join(liveDir, '.archive-state.json');

      const list = await listBuildHistory({ roots: [tempDir], activeOutputDirs: [statePath], storePath: storeFile });
      const item = list.find(e => e.folderName === 'LiveArc' || e.projectName === 'LiveArc');
      expect(item).toBeDefined();
      expect(item.live).toBe(true);
      expect(item.status).toBe('In Progress');
    });

    it('BH1-16: detects interrupted build without active run state', async () => {
      const interruptedDir = await createMockArchive(tempDir, 'InterruptedArc', { withState: true, stateCopied: 3, reportName: 'none' });
      const reportFile = path.join(interruptedDir, 'build-report - InterruptedArc.json');
      if (fs.existsSync(reportFile)) fs.unlinkSync(reportFile);

      const derived = await deriveEntry(interruptedDir);
      expect(derived.interrupted).toBe(true);
      expect(derived.status).toBe('Interrupted');
      expect(derived.stateFilesCopied).toBe(3);
    });

    it('BH1-17: overlays verification status HEALTHY when verification file exists', async () => {
      const verifiedDir = await createMockArchive(tempDir, 'HealthyArc', { verification: 'HEALTHY' });
      const list = await listBuildHistory({ roots: [tempDir], storePath: storeFile });
      const item = list.find(e => e.projectName === 'HealthyArc');
      expect(item.verified).toBe('HEALTHY');
      expect(item.status).toBe('Verified');
    });

    it('BH1-18: overlays verification status ISSUES and populates summary counts', async () => {
      const issueDir = await createMockArchive(tempDir, 'IssueArc', { verification: 'ISSUES' });
      const list = await listBuildHistory({ roots: [tempDir], storePath: storeFile });
      const item = list.find(e => e.projectName === 'IssueArc');
      expect(item.verified).toBe('ISSUES');
      expect(item.status).toBe('Issues');
      expect(item.verificationSummary.missingFiles).toBe(2);
    });

    it('BH1-19: deduplicates between store record and watched folder discovery', async () => {
      const arcDir = await createMockArchive(tempDir, 'DupWatch');
      const store = new BuildHistoryStore({ storePath: storeFile });
      store.recordBuildEvent({ projectName: 'DupWatch', outputPath: arcDir });

      const list = await listBuildHistory({ roots: [tempDir], storePath: storeFile });
      const matches = list.filter(e => e.projectName === 'DupWatch');
      expect(matches).toHaveLength(1);
    });

    it('BH1-20: gracefully skips non-archive directories in watched roots', async () => {
      const nonArcDir = path.join(tempDir, 'JustSomeRandomDir');
      fs.mkdirSync(nonArcDir);
      fs.writeFileSync(path.join(nonArcDir, 'random.txt'), 'hello');

      const list = await listBuildHistory({ roots: [tempDir], storePath: storeFile });
      expect(list.find(e => e.folderName === 'JustSomeRandomDir')).toBeUndefined();
    });
  });

  // ─── 21-30: Non-Destructive Invariant & Multi-Destination ───────────────────
  describe('Non-Destructive Invariant & Multi-Disc (BH1-21 to BH1-30)', () => {
    it('BH1-21: removing record from history NEVER deletes physical files on disk', async () => {
      const arcDir = await createMockArchive(tempDir, 'SafeDeleteArc');
      const testFile = path.join(arcDir, 'SafeDeleteArc - DISC_001', 'sample.txt');
      expect(fs.existsSync(testFile)).toBe(true);

      const store = new BuildHistoryStore({ storePath: storeFile });
      const rec = store.recordBuildEvent({ projectName: 'SafeDeleteArc', outputPath: arcDir });

      store.remove(rec.historyId);

      expect(fs.existsSync(testFile)).toBe(true);
      expect(fs.existsSync(arcDir)).toBe(true);
    });

    it('BH1-22: clearAllHistory NEVER touches physical archive folders', async () => {
      const arcDir = await createMockArchive(tempDir, 'ClearArc');
      const store = new BuildHistoryStore({ storePath: storeFile });
      store.recordBuildEvent({ projectName: 'ClearArc', outputPath: arcDir });

      store.clear();
      expect(fs.existsSync(arcDir)).toBe(true);
    });

    it('BH1-23: correctly represents multi-disc archive with discCount and discLabels', async () => {
      const arcDir = await createMockArchive(tempDir, 'MultiDiscArc', {
        discs: ['DISC_001', 'DISC_002', 'DISC_003'],
      });
      const derived = await deriveEntry(arcDir);
      expect(derived.discCount).toBe(3);
      expect(derived.discLabels).toEqual(['DISC_001', 'DISC_002', 'DISC_003']);
    });

    it('BH1-24: records multiple destination paths in destinations array', () => {
      const store = new BuildHistoryStore({ storePath: storeFile });
      const rec = store.recordBuildEvent({
        projectName: 'MultiDest',
        outputPath: 'D:/Dest1',
        destinations: ['D:/Dest1', 'E:/Dest2'],
      });
      expect(rec.destinations).toEqual(['D:/Dest1', 'E:/Dest2']);
    });

    it('BH1-25: handles resume lifecycle flag correctly', async () => {
      const arcDir = await createMockArchive(tempDir, 'ResumedArc', { resumed: true });
      const derived = await deriveEntry(arcDir);
      expect(derived.resumed).toBe(true);
    });

    it('BH1-26: records thumbnail and duplicate settings in report and store', async () => {
      const arcDir = await createMockArchive(tempDir, 'ThumbsArc', {
        thumbnailsEnabled: true,
        thumbnailQuality: 30,
        detectDuplicates: true,
      });
      const derived = await deriveEntry(arcDir);
      expect(derived.thumbnailsEnabled).toBe(true);
      expect(derived.thumbnailQuality).toBe(30);
      expect(derived.duplicatesEnabled).toBe(true);
    });

    it('BH1-27: records errors array and errorCount correctly on failure', async () => {
      const arcDir = await createMockArchive(tempDir, 'ErrArc', {
        errors: [{ file: 'bad.jpg', error: 'EACCES permission denied' }],
      });
      const derived = await deriveEntry(arcDir);
      expect(derived.errorCount).toBe(1);
      expect(derived.errors[0].file).toBe('bad.jpg');
      expect(derived.status).toBe('Failed');
    });

    it('BH1-28: checks if associated project file path exists on disk', async () => {
      const projFile = path.join(tempDir, 'myproject.amp');
      fs.writeFileSync(projFile, '{}');
      const arcDir = await createMockArchive(tempDir, 'ProjArc', { projectPath: projFile });

      const derived = await deriveEntry(arcDir);
      expect(derived.projectPath).toBe(projFile);
      expect(derived.projectPathExists).toBe(true);
    });

    it('BH1-29: detects non-existent project file path without throwing', async () => {
      const arcDir = await createMockArchive(tempDir, 'GhostProjArc', { projectPath: 'X:/NonExistent/proj.amp' });
      const derived = await deriveEntry(arcDir);
      expect(derived.projectPathExists).toBe(false);
    });

    it('BH1-30: respects maximum 4MB report size ceiling to prevent OOM', async () => {
      const bigReportDir = path.join(tempDir, 'BigReportArc');
      fs.mkdirSync(bigReportDir);
      const bigFile = path.join(bigReportDir, 'build-report - BigReportArc.json');
      const fd = fs.openSync(bigFile, 'w');
      fs.writeSync(fd, Buffer.alloc(10), 0, 10, 5 * 1024 * 1024);
      fs.closeSync(fd);

      const derived = await deriveEntry(bigReportDir);
      expect(derived.available).toBe(false);
      expect(derived.availability).toBe('INACCESSIBLE');
    });
  });

  // ─── 31-40: Search, Filter & Deterministic Sorting ───────────────────────────
  describe('Search, Filter & Deterministic Sort (BH1-31 to BH1-40)', () => {
    const dataset = [
      { historyId: 'h1', projectName: 'Vacation 2025', folderName: 'Vacation 2025', outputPath: 'D:/Arc/Vacation', sourceFolders: ['C:/Photos/2025'], buildId: 'b_01', projectId: 'p_01', status: 'Completed', resumed: false, verified: 'HEALTHY', errorCount: 0, filesCopied: 500, totalBytes: 5000000, completedAt: '2025-08-01T10:00:00Z' },
      { historyId: 'h2', projectName: 'Work Documents', folderName: 'Work Docs', outputPath: 'E:/Arc/Docs', sourceFolders: ['C:/Docs'], buildId: 'b_02', projectId: 'p_02', status: 'Interrupted', resumed: false, verified: null, errorCount: 0, filesCopied: 50, totalBytes: 500000, completedAt: '2026-01-15T12:00:00Z' },
      { historyId: 'h3', projectName: 'Music Archive', folderName: 'Music', outputPath: 'F:/Arc/Music', sourceFolders: ['C:/Music'], buildId: 'b_03', projectId: 'p_03', status: 'Failed', resumed: false, verified: null, errorCount: 3, filesCopied: 120, totalBytes: 12000000, completedAt: '2026-03-10T15:00:00Z' },
      { historyId: 'h4', projectName: 'Vacation 2025 Resume', folderName: 'Vacation-Resumed', outputPath: 'D:/Arc/Vacation', sourceFolders: ['C:/Photos/2025'], buildId: 'b_04', projectId: 'p_01', status: 'Completed', resumed: true, verified: 'ISSUES', errorCount: 0, filesCopied: 1200, totalBytes: 15000000, completedAt: '2026-04-01T18:00:00Z' },
      { historyId: 'h5', projectName: 'Offline Backup', folderName: 'Offline', outputPath: 'Z:/Arc/Offline', availability: 'DESTINATION_UNAVAILABLE', available: false, status: 'Unavailable', resumed: false, verified: null, errorCount: 0, filesCopied: 300, totalBytes: 3000000, completedAt: '2026-05-01T08:00:00Z' },
    ];

    it('BH1-31: search by project name is case-insensitive', () => {
      const res = searchHistory(dataset, 'vacation');
      expect(res).toHaveLength(2);
    });

    it('BH1-32: search by destination path finds matching entries', () => {
      const res = searchHistory(dataset, 'e:/arc/docs');
      expect(res).toHaveLength(1);
      expect(res[0].projectName).toBe('Work Documents');
    });

    it('BH1-33: search by source folder finds matching entries', () => {
      const res = searchHistory(dataset, 'c:/music');
      expect(res).toHaveLength(1);
      expect(res[0].projectName).toBe('Music Archive');
    });

    it('BH1-34: search by buildId or projectId', () => {
      expect(searchHistory(dataset, 'b_02')).toHaveLength(1);
      expect(searchHistory(dataset, 'p_01')).toHaveLength(2);
    });

    it('BH1-35: filter by Completed status', () => {
      const res = filterHistory(dataset, 'Completed');
      expect(res).toHaveLength(2);
    });

    it('BH1-36: filter by Interrupted / Resumed / Verified / Issues', () => {
      expect(filterHistory(dataset, 'Interrupted')).toHaveLength(1);
      expect(filterHistory(dataset, 'Resumed')).toHaveLength(1);
      expect(filterHistory(dataset, 'Verified')).toHaveLength(1);
      expect(filterHistory(dataset, 'Issues')).toHaveLength(2);
    });

    it('BH1-37: filter by Unavailable destination', () => {
      const res = filterHistory(dataset, 'Unavailable');
      expect(res).toHaveLength(1);
      expect(res[0].projectName).toBe('Offline Backup');
    });

    it('BH1-38: sorts by date desc by default', () => {
      const res = sortHistory(dataset, 'date', 'desc');
      expect(res[0].projectName).toBe('Offline Backup');
      expect(res[res.length - 1].projectName).toBe('Vacation 2025');
    });

    it('BH1-39: sorts by project name asc deterministically', () => {
      const res = sortHistory(dataset, 'project', 'asc');
      expect(res[0].projectName).toBe('Music Archive');
      expect(res[res.length - 1].projectName).toBe('Work Documents');
    });

    it('BH1-40: sorts by files copied desc and size desc', () => {
      const byFiles = sortHistory(dataset, 'files', 'desc');
      expect(byFiles[0].filesCopied).toBe(1200);

      const bySize = sortHistory(dataset, 'size', 'desc');
      expect(bySize[0].totalBytes).toBe(15000000);
    });
  });

  // ─── 41-50: Performance Scaling & System Invariants ──────────────────────────
  describe('Performance Scaling & Invariants (BH1-41 to BH1-50)', () => {
    it('BH1-41: handles 1,000 history entries without performance degradation (< 300ms)', () => {
      const records = [];
      const t0 = Date.now();

      for (let i = 0; i < 1000; i++) {
        records.push({
          historyId: 'h_' + i,
          projectName: 'Project ' + i,
          outputPath: 'D:/Archives/Project_' + i,
          filesCopied: i * 10,
          totalFiles: i * 10,
          status: i % 10 === 0 ? 'Failed' : 'Completed',
          completedAt: new Date(Date.now() - i * 3600000).toISOString(),
        });
      }

      fs.writeFileSync(storeFile, JSON.stringify({ schemaVersion: 1, records }), 'utf8');
      const loaded = new BuildHistoryStore({ storePath: storeFile });
      const list = loaded.list();
      const duration = Date.now() - t0;

      expect(list).toHaveLength(1000);
      expect(duration).toBeLessThan(300);
    });

    it('BH1-42: search across 1,000 records completes in under 50ms', () => {
      const records = Array.from({ length: 1000 }, (_, i) => ({
        projectName: 'Archive Number ' + i,
        outputPath: 'D:/Archives/Path_' + i,
        sourceFolders: ['C:/Source/' + i],
        status: 'Completed',
      }));

      const t0 = Date.now();
      const hits = searchHistory(records, 'Number 500');
      const elapsed = Date.now() - t0;

      expect(hits).toHaveLength(1);
      expect(elapsed).toBeLessThan(50);
    });

    it('BH1-43: STATUS_FILTERS constant contains all certified filter options', () => {
      expect(STATUS_FILTERS).toContain('All');
      expect(STATUS_FILTERS).toContain('Completed');
      expect(STATUS_FILTERS).toContain('In Progress');
      expect(STATUS_FILTERS).toContain('Interrupted');
      expect(STATUS_FILTERS).toContain('Failed');
      expect(STATUS_FILTERS).toContain('Unavailable');
      expect(STATUS_FILTERS).toContain('Verified');
      expect(STATUS_FILTERS).toContain('Issues');
    });

    it('BH1-44: deriveEntry handles invalid arguments without throwing', async () => {
      const nullEntry = await deriveEntry(null);
      expect(nullEntry.available).toBe(false);

      const emptyEntry = await deriveEntry('');
      expect(emptyEntry.available).toBe(false);
    });

    it('BH1-45: listBuildHistory handles empty/null roots safely', async () => {
      const res = await listBuildHistory({ roots: null, storePath: storeFile });
      expect(Array.isArray(res)).toBe(true);
    });

    it('BH1-46: verify zero backup terminology in buildHistory strings and schema', () => {
      const bhSource = fs.readFileSync(path.join(__dirname, '../buildHistory.cjs'), 'utf8');
      expect(bhSource).not.toMatch(/make backup/i);
      expect(bhSource).not.toMatch(/backup system/i);
    });

    it('BH1-47: Exact duplicate algorithm remains 100% SHA-256 bitwise authoritative', () => {
      const dupCleanupSource = fs.readFileSync(path.join(__dirname, '../duplicateCleanup.cjs'), 'utf8');
      expect(dupCleanupSource).toContain('sha256Of');
      expect(dupCleanupSource).toContain('Candidate content does not match keeper content');
      expect(dupCleanupSource).toContain('BLOCKED');
    });

    it('BH1-48: Visual duplicate automated deletion remains strictly blocked', () => {
      const dupCleanupSource = fs.readFileSync(path.join(__dirname, '../duplicateCleanup.cjs'), 'utf8');
      expect(dupCleanupSource).toContain('group.classification !== \'exact\'');
      expect(dupCleanupSource).toContain('duplicates are not executable under the default safety policy.');
    });

    it('BH1-49: i18n dictionary contains build history keys across all languages', () => {
      const i18nSource = fs.readFileSync(path.join(__dirname, '../../src/app/i18n/index.ts'), 'utf8');
      for (const k of ['buildHistory:', 'removeHistoryRecord:', 'totalArchives:', 'statusVerified:']) {
        expect(i18nSource).toContain(k);
      }
    });

    it('BH1-50: BuildHistoryDashboard component structure enforces non-destructive removal modal', () => {
      const dashboardSource = fs.readFileSync(path.join(__dirname, '../../src/app/components/BuildHistoryDashboard.tsx'), 'utf8');
      expect(dashboardSource).toContain('removeHistoryConfirmTitle');
      expect(dashboardSource).toContain('removeBuildHistoryRecord');
      expect(dashboardSource).toContain('destinationUnavailable');
    });
  });
});
