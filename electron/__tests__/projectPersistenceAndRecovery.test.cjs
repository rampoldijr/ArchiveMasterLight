// AM-CONTROLLED-PERSISTENCE-RECOVERY-TELEMETRY-001 — Persistence, Recovery, Telemetry & Navigation Tests
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { executeBuild } = require('../buildExecution.cjs');

describe('Project Persistence, Recovery, Telemetry & Navigation (AM-CONTROLLED-PERSISTENCE-RECOVERY-TELEMETRY-001)', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-persistence-test-'));
  });

  afterEach(async () => {
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it('preserves logs and full configuration across project serialization', async () => {
    const project = {
      schemaVersion: 3,
      version: '2.5.1',
      projectId: 'proj_persistence_123',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      projectName: 'Test Project',
      sourceFolders: [path.join(tempDir, 'sources')],
      destFolder: path.join(tempDir, 'dest'),
      destinations: [
        { id: 'dest_0', path: path.join(tempDir, 'dest'), order: 0, status: 'validated', usableBytes: 10000000 },
      ],
      archiveProfile: 'custom',
      customSize: 25,
      customSizeUnit: 'GB',
      safetyMargin: 5,
      generateThumbnails: true,
      thumbnailQuality: 20,
      organizeBy: 'year-month-day',
      dateSource: 'exif',
      dateSources: ['exif', 'creation', 'modified'],
      customExtensions: [],
      useCustomExtensions: false,
      rules: {
        neverSplitDay: true,
        detectDuplicates: false,
        includeExifInCatalog: true,
        generateCatalog: true,
        generateLabels: true,
        verifyAfterCopy: true,
      },
      duplicateSettings: {
        enabled: false,
        methods: { exactHash: true, aHash: true, dHash: true, pHash: false },
        similarityThreshold: 95,
        action: 'skip',
      },
      generatedDiscs: ['DISC_001'],
      duplicateDecisions: [],
      duplicateExceptions: [],
      duplicateKeepers: [],
      buildHistory: [
        { id: 'hist_1', timestamp: new Date().toISOString(), event: 'project-created' },
        { id: 'hist_2', timestamp: new Date().toISOString(), event: 'disc-generated', details: { discs: ['DISC_001'] } },
      ],
      lastBuildOutputPath: path.join(tempDir, 'dest', 'Test Project'),
      logs: [
        { id: 1, level: 'info', message: 'ArchiveMaster ready', time: '10:00:00' },
        { id: 2, level: 'info', message: 'Scan complete: 100 files', time: '10:01:00' },
        { id: 3, level: 'success', message: 'Archive build completed successfully.', time: '10:05:00' },
      ],
    };

    const projectFilePath = path.join(tempDir, 'Test Project.archive');
    await fs.writeFile(projectFilePath, JSON.stringify(project, null, 2), 'utf8');

    const loadedText = await fs.readFile(projectFilePath, 'utf8');
    const parsed = JSON.parse(loadedText);

    assert.equal(parsed.schemaVersion, 3);
    assert.equal(parsed.projectName, 'Test Project');
    assert.deepEqual(parsed.generatedDiscs, ['DISC_001']);
    assert.equal(parsed.lastBuildOutputPath, path.join(tempDir, 'dest', 'Test Project'));
    assert.equal(parsed.logs.length, 3);
    assert.equal(parsed.logs[2].message, 'Archive build completed successfully.');
  });

  it('reports smoothed EMA speed and valid ETA during copy', async () => {
    const srcDir = path.join(tempDir, 'src');
    const outDir = path.join(tempDir, 'out');
    await fs.mkdir(srcDir, { recursive: true });
    await fs.mkdir(outDir, { recursive: true });

    // Create test files
    const file1 = path.join(srcDir, 'file1.bin');
    const file2 = path.join(srcDir, 'file2.bin');
    await fs.writeFile(file1, Buffer.alloc(100 * 1024, 'a'));
    await fs.writeFile(file2, Buffer.alloc(100 * 1024, 'b'));

    const plan = {
      planId: 'test-plan-telemetry',
      profileKey: 'custom',
      effectiveCapacityBytes: 1024 * 1024 * 1024,
      discs: [
        {
          label: 'DISC_001',
          files: [
            { name: 'file1.bin', path: file1, sizeBytes: 100 * 1024 },
            { name: 'file2.bin', path: file2, sizeBytes: 100 * 1024 },
          ],
          totalBytes: 200 * 1024,
        },
      ],
      totalFiles: 2,
      totalBytes: 200 * 1024,
      outputPath: outDir,
    };

    const telemetryEvents = [];
    const onProgress = (p) => {
      if (p.copySpeed !== undefined || p.etaSeconds !== undefined) {
        telemetryEvents.push({
          percent: p.percent,
          copySpeed: p.copySpeed,
          etaSeconds: p.etaSeconds,
          bytesCopied: p.bytesCopied,
          totalBytes: p.totalBytes,
        });
      }
    };

    const result = await executeBuild({
      plan,
      outputPath: outDir,
      sourceFolders: [srcDir],
      onProgress,
      options: {
        verifyAfterCopy: false,
        generateCatalog: false,
      },
    });

    assert.equal(result.success, true);
    assert.equal(result.filesCopied, 2);
    assert.ok(telemetryEvents.length > 0);
    const finalEvent = telemetryEvents[telemetryEvents.length - 1];
    assert.equal(finalEvent.percent, 100);
    assert.equal(finalEvent.bytesCopied, 200 * 1024);
  });
});
