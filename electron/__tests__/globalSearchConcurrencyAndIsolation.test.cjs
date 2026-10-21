const path = require('path');
const os = require('os');
const fs = require('fs');
const {
  getIndexCacheDir,
  saveIndexToCache,
  loadIndexFromCache,
  createIndex,
  upsertFile,
} = require('../archiveIndex.cjs');

const TEST_ISOLATED_DIR = path.join(os.tmpdir(), 'archivemaster-concurrency-test');

describe('Global Search — Cache Isolation & Collision Independence (F3)', () => {
  let originalEnvVar;
  let originalUserData;

  beforeAll(() => {
    originalEnvVar = process.env.ARCHIVEMASTER_INDEX_CACHE_PATH;
    originalUserData = process.env.ARCHIVEMASTER_USER_DATA;
    try {
      fs.rmSync(TEST_ISOLATED_DIR, { recursive: true, force: true });
    } catch {}
    fs.mkdirSync(TEST_ISOLATED_DIR, { recursive: true });
  });

  afterAll(() => {
    if (originalEnvVar !== undefined) {
      process.env.ARCHIVEMASTER_INDEX_CACHE_PATH = originalEnvVar;
    } else {
      delete process.env.ARCHIVEMASTER_INDEX_CACHE_PATH;
    }
    if (originalUserData !== undefined) {
      process.env.ARCHIVEMASTER_USER_DATA = originalUserData;
    } else {
      delete process.env.ARCHIVEMASTER_USER_DATA;
    }
    try {
      fs.rmSync(TEST_ISOLATED_DIR, { recursive: true, force: true });
    } catch {}
  });

  it('guarantees test runners default to isolated tmp cache, never APPDATA', () => {
    delete process.env.ARCHIVEMASTER_INDEX_CACHE_PATH;
    delete process.env.ARCHIVEMASTER_USER_DATA;

    const cacheDir = getIndexCacheDir();
    expect(cacheDir).toBe(path.join(os.tmpdir(), 'archivemaster-test-isolated', 'index-cache'));
    if (process.env.APPDATA) {
      expect(cacheDir.toLowerCase()).not.toContain(path.join(process.env.APPDATA, 'ArchiveMaster').toLowerCase());
    }
  });

  it('respects explicit ARCHIVEMASTER_INDEX_CACHE_PATH overrides', () => {
    const customDir = path.join(TEST_ISOLATED_DIR, 'custom-cache');
    process.env.ARCHIVEMASTER_INDEX_CACHE_PATH = customDir;

    expect(getIndexCacheDir()).toBe(customDir);
  });

  it('prevents cache collisions between distinct archives sharing the same projectId', async () => {
    const customCache = path.join(TEST_ISOLATED_DIR, 'shared-id-cache');
    process.env.ARCHIVEMASTER_INDEX_CACHE_PATH = customCache;

    const pathA = path.join(TEST_ISOLATED_DIR, 'DriveA', 'Photos.archive');
    const pathB = path.join(TEST_ISOLATED_DIR, 'DriveB', 'Photos.archive');

    const indexA = createIndex({
      projectId: 'shared-photo-archive-id',
      projectName: 'Photos Volume A',
      createdAt: '2026-01-01T00:00:00.000Z',
      projectBaseName: 'PhotosA',
    });
    upsertFile(indexA, {
      sha256: 'sha-a-123',
      name: 'fileA.jpg',
      ext: '.jpg',
      type: 'image',
      sizeBytes: 100,
      sourcePath: 'C:\\src\\fileA.jpg',
      sourceRelPath: 'fileA.jpg',
      discNumber: 1,
      discLabel: 'DISC_001',
      archivedRelPath: '2026/fileA.jpg',
      destinationPath: 'D:\\PhotosA',
      mediaId: 'media-a',
    });

    const indexB = createIndex({
      projectId: 'shared-photo-archive-id',
      projectName: 'Photos Volume B',
      createdAt: '2026-02-01T00:00:00.000Z',
      projectBaseName: 'PhotosB',
    });
    upsertFile(indexB, {
      sha256: 'sha-b-456',
      name: 'fileB.jpg',
      ext: '.jpg',
      type: 'image',
      sizeBytes: 200,
      sourcePath: 'C:\\src\\fileB.jpg',
      sourceRelPath: 'fileB.jpg',
      discNumber: 1,
      discLabel: 'DISC_001',
      archivedRelPath: '2026/fileB.jpg',
      destinationPath: 'E:\\PhotosB',
      mediaId: 'media-b',
    });

    await saveIndexToCache(pathA, indexA);
    await saveIndexToCache(pathB, indexB);

    // Verify cache files generated
    const cacheFiles = fs.readdirSync(customCache);
    expect(cacheFiles).toHaveLength(2);
    // Crucial: no proj_shared-photo-archive-id.json should exist that would overwrite
    expect(cacheFiles.every((f) => f.startsWith('idx_'))).toBe(true);
    expect(cacheFiles.some((f) => f.startsWith('proj_'))).toBe(false);

    // Both indexes can be loaded independently without data bleed or collision
    const loadedA = await loadIndexFromCache(pathA);
    const loadedB = await loadIndexFromCache(pathB);

    expect(loadedA).not.toBeNull();
    expect(loadedB).not.toBeNull();
    expect(loadedA.project.projectName).toBe('Photos Volume A');
    expect(loadedB.project.projectName).toBe('Photos Volume B');
    expect(loadedA.files[0].name).toBe('fileA.jpg');
    expect(loadedB.files[0].name).toBe('fileB.jpg');
  });
});

describe('Global Search — Request Sequencing & Concurrency Race Protection (F5 Behavioral)', () => {
  function createDeferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  it('Scenario 1: Start query A, then query B; resolve B first and A second. Only B results remain visible.', async () => {
    const { SearchRequestSequencer } = await import('../../src/app/components/searchRequestSequencer.ts');
    let displayedResults = [];
    let loadingState = false;

    const sequencer = new SearchRequestSequencer({
      onLoadingChange: (loading) => { loadingState = loading; },
      onSuccess: (res) => { displayedResults = res.results; },
    });

    const defA = createDeferred();
    const defB = createDeferred();

    const reqA = sequencer.execute(() => defA.promise);
    const reqB = sequencer.execute(() => defB.promise);

    defB.resolve({ ok: true, results: [{ name: 'b.jpg' }] });
    await reqB.promise;

    expect(displayedResults).toEqual([{ name: 'b.jpg' }]);
    expect(loadingState).toBe(false);

    defA.resolve({ ok: true, results: [{ name: 'a.jpg' }] });
    await reqA.promise;

    expect(displayedResults).toEqual([{ name: 'b.jpg' }]);
    expect(loadingState).toBe(false);
  });

  it('Scenario 2: Start a search and clear filters before it resolves. The stale response must not repopulate results.', async () => {
    const { SearchRequestSequencer } = await import('../../src/app/components/searchRequestSequencer.ts');
    let displayedResults = [{ name: 'initial.jpg' }];
    let loadingState = false;

    const sequencer = new SearchRequestSequencer({
      onLoadingChange: (loading) => { loadingState = loading; },
      onSuccess: (res) => { displayedResults = res.results; },
      onClear: () => { displayedResults = []; },
    });

    const def = createDeferred();
    const req = sequencer.execute(() => def.promise);
    expect(loadingState).toBe(true);

    sequencer.clear();
    expect(displayedResults).toEqual([]);
    expect(loadingState).toBe(false);

    def.resolve({ ok: true, results: [{ name: 'stale.jpg' }] });
    await req.promise;

    expect(displayedResults).toEqual([]);
    expect(loadingState).toBe(false);
  });

  it('Scenario 3: Start two searches and verify that the older request cannot incorrectly clear the newer request loading state.', async () => {
    const { SearchRequestSequencer } = await import('../../src/app/components/searchRequestSequencer.ts');
    const loadingChanges = [];

    const sequencer = new SearchRequestSequencer({
      onLoadingChange: (loading) => { loadingChanges.push(loading); },
      onSuccess: () => {},
    });

    const defA = createDeferred();
    const defB = createDeferred();

    const reqA = sequencer.execute(() => defA.promise);
    const reqB = sequencer.execute(() => defB.promise);
    expect(loadingChanges).toEqual([true, true]);

    defA.resolve({ ok: true, results: [{ name: 'a.jpg' }] });
    await reqA.promise;
    expect(loadingChanges).toEqual([true, true]); // not cleared by A

    defB.resolve({ ok: true, results: [{ name: 'b.jpg' }] });
    await reqB.promise;
    expect(loadingChanges).toEqual([true, true, false]); // cleared by B
  });

  it('Scenario 4: Reject a superseded request and verify that it cannot overwrite the current request results or error state.', async () => {
    const { SearchRequestSequencer } = await import('../../src/app/components/searchRequestSequencer.ts');
    let errorReported = null;
    let displayedResults = [];

    const sequencer = new SearchRequestSequencer({
      onLoadingChange: () => {},
      onSuccess: (res) => { displayedResults = res.results; },
      onError: (err) => { errorReported = err; },
    });

    const defA = createDeferred();
    const defB = createDeferred();

    const reqA = sequencer.execute(() => defA.promise);
    const reqB = sequencer.execute(() => defB.promise);

    defA.reject(new Error('Superseded query failed'));
    await reqA.promise;

    expect(errorReported).toBeNull();

    defB.resolve({ ok: true, results: [{ name: 'valid_b.jpg' }] });
    await reqB.promise;

    expect(displayedResults).toEqual([{ name: 'valid_b.jpg' }]);
    expect(errorReported).toBeNull();
  });

  it('Scenario 5: Unmount while a request is pending and verify that the component does not apply stale state updates.', async () => {
    const { SearchRequestSequencer } = await import('../../src/app/components/searchRequestSequencer.ts');
    let successCalled = false;
    let errorCalled = false;

    const sequencer = new SearchRequestSequencer({
      onLoadingChange: () => {},
      onSuccess: () => { successCalled = true; },
      onError: () => { errorCalled = true; },
    });

    const def = createDeferred();
    const req = sequencer.execute(() => def.promise);

    sequencer.unmount();
    expect(sequencer.mounted).toBe(false);

    def.resolve({ ok: true, results: [{ name: 'after_unmount.jpg' }] });
    await req.promise;

    expect(successCalled).toBe(false);
    expect(errorCalled).toBe(false);
  });
});
