const fs = require('fs');
const path = require('path');
const os = require('os');
const { inspectDestinationCapacity, analyzeDestinations, classifyCapacityCondition, aggregateCapacityPreview, CAPACITY_STATUS } = require('../capacityAnalysis.cjs');
const { validatePreBuild } = require('../preBuildValidation.cjs');
const { buildArchivePlan } = require('../plan.cjs');
const { executeBuild } = require('../buildExecution.cjs');

function tmp(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), name || 'am-test-multidest-'));
}

describe('ArchiveMaster — Definitive Multi-Destination Flow Suite', () => {
  let tempDirs = [];

  afterEach(() => {
    delete process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;
    delete process.env.ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS;
    for (const d of tempDirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {}
    }
    tempDirs = [];
  });

  it('MT-001: inspectDestinationCapacity keeps Custom Size as DISC logical size without capping physical usable capacity', async () => {
    const dir = tmp('am-mt001-');
    tempDirs.push(dir);

    const margin = 5;
    const customDiscSize = 100 * 1024 * 1024; // 100 MB DISC Profile
    const insp = await inspectDestinationCapacity({
      path: dir,
      customSizeBytes: customDiscSize,
      safetyMarginPercent: margin,
    });

    expect(insp.ok).toBe(true);
    expect(insp.status).toBe(CAPACITY_STATUS.VALID);
    expect(insp.customSizeBytes).toBe(customDiscSize);
    // Usable capacity must be the physical drive usable capacity (much larger than 100 MB)
    expect(insp.usableCapacity).toBeGreaterThan(customDiscSize);
    expect(insp.usableCapacity).toBeLessThanOrEqual(insp.freeBytes);
  });

  it('MT-002: analyzeDestinations calculates true aggregate usable capacity across distinct destinations', async () => {
    const d1 = tmp('am-mt002-d1-');
    const d2 = tmp('am-mt002-d2-');
    const d3 = tmp('am-mt002-d3-');
    tempDirs.push(d1, d2, d3);

    const customDiscSize = 50 * 1024 * 1024; // 50 MB
    const res = await analyzeDestinations([
      { id: 'dest-1', path: d1, order: 0 },
      { id: 'dest-2', path: d2, order: 1 },
      { id: 'dest-3', path: '', order: 2 }, // blank placeholder
      { id: 'dest-4', path: d3, order: 3 },
    ], {
      safetyMarginPercent: 5,
      customSizeBytes: customDiscSize,
    });

    expect(res.perDestination).toHaveLength(3);
    for (const d of res.perDestination) {
      expect(d.ok).toBe(true);
      expect(d.customSizeBytes).toBe(customDiscSize);
      expect(d.usableCapacity).toBeGreaterThan(customDiscSize);
    }
    expect(res.aggregateUsableCapacity).toBe(
      res.perDestination.reduce((sum, d) => sum + d.usableCapacity, 0)
    );
  });

  it('MT-003: preBuildValidation aggregates usable capacity across multiple destinations without DISC custom size cap', async () => {
    const src = tmp('am-mt003-src-');
    const d1 = tmp('am-mt003-d1-');
    const d2 = tmp('am-mt003-d2-');
    tempDirs.push(src, d1, d2);

    const f1 = path.join(src, 'f1.txt');
    const f2 = path.join(src, 'f2.txt');
    fs.writeFileSync(f1, 'content-1');
    fs.writeFileSync(f2, 'content-2');

    const dummyPlan = {
      planId: 'plan-mt003',
      totalFiles: 2,
      totalBytes: 18,
      projectedTotalBytes: 18,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', files: [{ path: f1, name: 'f1.txt', sizeBytes: 9, sha256: null }] },
        { id: 'DISC_002', label: 'DISC_002', files: [{ path: f2, name: 'f2.txt', sizeBytes: 9, sha256: null }] },
      ],
      destinations: [
        { id: 'dest-1', destinationId: 'dest-1', path: d1, usableCapacity: 1000000000 },
        { id: 'dest-2', destinationId: 'dest-2', path: d2, usableCapacity: 1000000000 },
      ],
    };

    const validation = await validatePreBuild({
      plan: dummyPlan,
      sourceFolders: [src],
      destinations: [
        { id: 'dest-1', path: d1, order: 0 },
        { id: 'dest-2', path: d2, order: 1 },
      ],
      projectId: 'proj-mt003',
      safetyMarginPercent: 5,
      customSizeBytes: 100 * 1024 * 1024,
      checkHashes: false,
    });

    expect(validation.canProceed).toBe(true);
    const blocking = validation.conflicts.filter((c) => c.severity === 'BLOCKING');
    expect(blocking.length).toBe(0);
  });

  it('MT-004: multi-destination planning assigns discs across configured destinations according to capacity', () => {
    const files = [];
    for (let i = 0; i < 10; i++) {
      files.push({
        path: 'C:/source/file_' + i + '.dat',
        name: 'file_' + i + '.dat',
        extension: 'dat',
        sizeBytes: 80 * 1024 * 1024, // 80 MB each -> 1 file per disc
        thumbnailBytes: 0,
      });
    }

    const destinations = [
      { id: 'dest-w', destinationId: 'dest-w', path: 'W:/Archive', usableCapacity: 250 * 1024 * 1024 }, // Holds ~2 discs
      { id: 'dest-x', destinationId: 'dest-x', path: 'X:/Archive', usableCapacity: 250 * 1024 * 1024 }, // Holds ~2 discs
      { id: 'dest-e', destinationId: 'dest-e', path: 'E:/Archive', usableCapacity: 1000 * 1024 * 1024 }, // Holds ~10 discs
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations,
      },
      destinations,
    });

    expect(plan.discs.length).toBe(10);
    expect(plan.distributionFeasible).toBe(true);
    expect(plan.destinationAllocations.length).toBeGreaterThanOrEqual(2);

    // Verify discs are distributed across destinations
    const destPathsUsed = new Set(plan.discs.map((d) => d.destinationPath));
    expect(destPathsUsed.has('W:/Archive')).toBe(true);
    expect(destPathsUsed.has('X:/Archive')).toBe(true);
    expect(destPathsUsed.has('E:/Archive')).toBe(true);
  });

  it('MT-005: build execution performs automatic destination rollover seamlessly across configured drives', async () => {
    const srcDir = tmp('am-mt005-src-');
    const dest1 = tmp('am-mt005-d1-');
    const dest2 = tmp('am-mt005-d2-');
    const dest3 = tmp('am-mt005-d3-');
    tempDirs.push(srcDir, dest1, dest2, dest3);

    // Create 4 source files
    const file1 = path.join(srcDir, 'file1.bin');
    const file2 = path.join(srcDir, 'file2.bin');
    const file3 = path.join(srcDir, 'file3.bin');
    const file4 = path.join(srcDir, 'file4.bin');
    fs.writeFileSync(file1, Buffer.alloc(1000, 1));
    fs.writeFileSync(file2, Buffer.alloc(1000, 2));
    fs.writeFileSync(file3, Buffer.alloc(1000, 3));
    fs.writeFileSync(file4, Buffer.alloc(1000, 4));

    const plan = {
      planId: 'plan-mt005',
      totalFiles: 4,
      totalBytes: 4000,
      projectedTotalBytes: 4000,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest1, files: [{ path: file1, name: 'file1.bin', sizeBytes: 1000, destPath: 'file1.bin' }] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest1, files: [{ path: file2, name: 'file2.bin', sizeBytes: 1000, destPath: 'file2.bin' }] },
        { id: 'DISC_003', label: 'DISC_003', destinationPath: dest1, files: [{ path: file3, name: 'file3.bin', sizeBytes: 1000, destPath: 'file3.bin' }] },
        { id: 'DISC_004', label: 'DISC_004', destinationPath: dest1, files: [{ path: file4, name: 'file4.bin', sizeBytes: 1000, destPath: 'file4.bin' }] },
      ],
      destinations: [
        { id: 'dest-1', destinationId: 'dest-1', path: dest1 },
        { id: 'dest-2', destinationId: 'dest-2', path: dest2 },
        { id: 'dest-3', destinationId: 'dest-3', path: dest3 },
      ],
    };

    const logs = [];
    const onLog = (l) => logs.push(l);
    const progressList = [];
    const onProgress = (p) => progressList.push(p);

    const result = await executeBuild({
      plan,
      outputPath: dest1,
      sourceFolders: [srcDir],
      destinations: [
        { id: 'dest-1', path: dest1, order: 0 },
        { id: 'dest-2', path: dest2, order: 1 },
        { id: 'dest-3', path: dest3, order: 2 },
      ],
      checkCapacity: false,
      onLog,
      onProgress,
    });

    expect(result.status).toBe('complete');
    expect(result.filesCopied).toBe(4);
    expect(result.errors).toHaveLength(0);
    const entries = fs.readdirSync(dest1);
    expect(entries.some((e) => e.includes('DISC_001'))).toBe(true);
    expect(entries.some((e) => e.includes('DISC_002'))).toBe(true);
    expect(entries.some((e) => e.includes('DISC_003'))).toBe(true);
    expect(entries.some((e) => e.includes('DISC_004'))).toBe(true);
  });
});