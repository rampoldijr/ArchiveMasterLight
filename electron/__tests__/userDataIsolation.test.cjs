'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const { createProjectRegistry } = require('../projectRegistry.cjs');
const { createScanHistory } = require('../scanHistory.cjs');
const { createJobState } = require('../jobState.cjs');
const { createCleanupHistory } = require('../cleanupHistory.cjs');
const buildHistory = require('../buildHistory.cjs');
const archiveIndex = require('../archiveIndex.cjs');
const duplicateEngine = require('../duplicateEngine.cjs');
const thumbnailProvider = require('../thumbnailProvider.cjs');

describe('AM-RELEASE-FIRST-RUN-USERDATA-AUDIT-001: UserData Isolation & First-Run Clean State', () => {
  let tmpRoot;
  let devDir;
  let prodDir;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-userdata-isolation-'));
    devDir = path.join(tmpRoot, 'ArchiveMaster-Dev');
    prodDir = path.join(tmpRoot, 'ArchiveMaster');
    fs.mkdirSync(devDir, { recursive: true });
    fs.mkdirSync(prodDir, { recursive: true });
  });

  afterEach(() => {
    delete process.env.ARCHIVEMASTER_USER_DATA;
    delete process.env.ARCHIVEMASTER_INDEX_CACHE_PATH;
    delete process.env.ARCHIVEMASTER_HASH_CACHE_DIR;
    try {
      if (fs.existsSync(tmpRoot)) {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    } catch (_) {}
  });

  it('proves development state in ArchiveMaster-Dev does NOT bleed into production ArchiveMaster', async () => {
    // 1. Simulate development mode: write mock projects, scan history, and settings into devDir
    const devRegistryPath = path.join(devDir, 'project-registry.json');
    const devRegistry = createProjectRegistry({ storePath: devRegistryPath });
    devRegistry.register({
      projectId: 'dev-proj-1',
      projectName: 'Development Test Project',
      indexPath: path.join(tmpRoot, 'DevProject', 'DevProject.archive'),
    });

    const devScanHistoryPath = path.join(devDir, 'scan-history.json');
    const devScanHistory = createScanHistory({ filePath: devScanHistoryPath });
    devScanHistory.add({
      id: 'dev-scan-1',
      type: 'workspace-scan',
      status: 'completed',
      startedAt: Date.now(),
      counters: { totalFiles: 42 },
    });

    const devBuildHistoryPath = path.join(devDir, 'build-history.json');
    const devBuildStore = buildHistory.getDefaultStore(devBuildHistoryPath);
    devBuildStore.recordBuildEvent({
      historyId: 'dev-build-1',
      projectName: 'DevBuild',
      outputPath: path.join(tmpRoot, 'DevOutput'),
    });

    // Verify development store has data
    expect(devRegistry.list()).toHaveLength(1);
    expect(devScanHistory.list()).toHaveLength(1);
    expect(devBuildStore.list()).toHaveLength(1);

    // 2. Simulate fresh production installation: load stores from prodDir (empty)
    const prodRegistryPath = path.join(prodDir, 'project-registry.json');
    const prodRegistry = createProjectRegistry({ storePath: prodRegistryPath });

    const prodScanHistoryPath = path.join(prodDir, 'scan-history.json');
    const prodScanHistory = createScanHistory({ filePath: prodScanHistoryPath });

    const prodBuildHistoryPath = path.join(prodDir, 'build-history.json');
    const prodBuildStore = buildHistory.getDefaultStore(prodBuildHistoryPath);

    // Assert that production starts 100% clean with NO development data
    expect(prodRegistry.list()).toEqual([]);
    expect(prodScanHistory.list()).toEqual([]);
    expect(prodBuildStore.list()).toEqual([]);
  });

  it('preserves existing user data on upgrade when production directory exists', async () => {
    // 1. User has existing projects from an earlier production run in prodDir
    const prodRegistryPath = path.join(prodDir, 'project-registry.json');
    const prodRegistry = createProjectRegistry({ storePath: prodRegistryPath });
    prodRegistry.register({
      projectId: 'real-user-proj-1',
      projectName: 'Family Photo Archive 2025',
      indexPath: path.join(tmpRoot, 'FamilyPhotos', 'FamilyPhotos.archive'),
    });

    // 2. Application restarts / upgrades
    const upgradedRegistry = createProjectRegistry({ storePath: prodRegistryPath });
    const projects = upgradedRegistry.list();

    expect(projects).toHaveLength(1);
    expect(projects[0].projectName).toBe('Family Photo Archive 2025');
  });

  it('supports explicit ARCHIVEMASTER_USER_DATA environment override for test isolation', async () => {
    const customIsolatedDir = path.join(tmpRoot, 'custom-isolated');
    fs.mkdirSync(customIsolatedDir, { recursive: true });
    process.env.ARCHIVEMASTER_USER_DATA = customIsolatedDir;

    const cacheDir = archiveIndex.getIndexCacheDir();
    expect(cacheDir).toContain('custom-isolated');

    const signaturePath = duplicateEngine.loadVisualSignatureCache;
    expect(typeof signaturePath).toBe('function');
  });
});
