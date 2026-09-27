const fs = require('fs/promises');
const path = require('path');
const os = require('os');

const planEngine = require('../plan.cjs');
const preBuildValidation = require('../preBuildValidation.cjs');
const buildExecution = require('../buildExecution.cjs');

describe('Destination Capacity & Multi-Destination Continuation (CT-DestinationSpace)', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-multidest-test-'));
  });

  afterEach(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('CT-DestinationSpace-001: plans multi-destination distribution across small destinations when aggregate capacity is sufficient', () => {
    // 5 files of 400 MB each = 2,000 MB total payload
    // Destination 1: 996 MB usable
    // Destination 2: 996 MB usable
    // Destination 3: 996 MB usable
    // Total aggregate usable = 2,988 MB > 2,000 MB
    const files = [
      { id: 1, name: 'video1.mp4', path: '/src/video1.mp4', sizeBytes: 400 * 1024 * 1024, date: '2024-01-01', extension: 'mp4', type: 'video' },
      { id: 2, name: 'video2.mp4', path: '/src/video2.mp4', sizeBytes: 400 * 1024 * 1024, date: '2024-01-02', extension: 'mp4', type: 'video' },
      { id: 3, name: 'video3.mp4', path: '/src/video3.mp4', sizeBytes: 400 * 1024 * 1024, date: '2024-01-03', extension: 'mp4', type: 'video' },
      { id: 4, name: 'video4.mp4', path: '/src/video4.mp4', sizeBytes: 400 * 1024 * 1024, date: '2024-01-04', extension: 'mp4', type: 'video' },
      { id: 5, name: 'video5.mp4', path: '/src/video5.mp4', sizeBytes: 400 * 1024 * 1024, date: '2024-01-05', extension: 'mp4', type: 'video' },
    ];

    const destinations = [
      { id: 'dest_1', destinationId: 'dest_1', path: 'W:\\', order: 0, usableCapacity: 996 * 1024 * 1024, usableBytes: 996 * 1024 * 1024 },
      { id: 'dest_2', destinationId: 'dest_2', path: 'X:\\', order: 1, usableCapacity: 996 * 1024 * 1024, usableBytes: 996 * 1024 * 1024 },
      { id: 'dest_3', destinationId: 'dest_3', path: 'Y:\\', order: 2, usableCapacity: 996 * 1024 * 1024, usableBytes: 996 * 1024 * 1024 },
    ];

    // Disc profile: 500 MB per disc (custom profile)
    const plan = planEngine.buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 500 / 1024,
      destinations,
      options: {
        customSize: 500,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations,
      },
    });

    expect(plan.distributionFeasible).toBe(true);
    expect(plan.conditions.aggregateStatus).toBe('AGGREGATE_CAPACITY_SUFFICIENT');
    expect(plan.discs.length).toBeGreaterThanOrEqual(4);

    // Verify discs are distributed across multiple destinations
    const assignedDests = new Set(plan.discs.map((d) => d.destinationPath));
    expect(assignedDests.size).toBeGreaterThan(1);
    expect(assignedDests.has('W:\\')).toBe(true);
    expect(assignedDests.has('X:\\')).toBe(true);
  });

  it('CT-DestinationSpace-002: reports AGGREGATE_CAPACITY_INSUFFICIENT and distributionFeasible=false when total payload exceeds sum of all destinations', () => {
    const files = [
      { id: 1, name: 'large1.dat', path: '/src/large1.dat', sizeBytes: 800 * 1024 * 1024, date: '2024-01-01', extension: 'dat', type: 'data' },
      { id: 2, name: 'large2.dat', path: '/src/large2.dat', sizeBytes: 800 * 1024 * 1024, date: '2024-01-02', extension: 'dat', type: 'data' },
    ];

    const destinations = [
      { id: 'dest_1', destinationId: 'dest_1', path: 'W:\\', order: 0, usableCapacity: 500 * 1024 * 1024, usableBytes: 500 * 1024 * 1024 },
      { id: 'dest_2', destinationId: 'dest_2', path: 'X:\\', order: 1, usableCapacity: 500 * 1024 * 1024, usableBytes: 500 * 1024 * 1024 },
    ];

    const plan = planEngine.buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 900 / 1024,
      destinations,
      options: {
        customSize: 900,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations,
      },
    });

    expect(plan.distributionFeasible).toBe(false);
    expect(plan.conditions.aggregateStatus).toBe('AGGREGATE_CAPACITY_INSUFFICIENT');
    expect(plan.unallocatedFiles.length).toBeGreaterThan(0);
  });

  it('CT-DestinationSpace-003: PreBuildValidation succeeds for multi-destination plan when aggregate space is sufficient even if dest 1 alone is insufficient', async () => {
    const srcDir = path.join(tempDir, 'src');
    const dest1 = path.join(tempDir, 'dest1');
    const dest2 = path.join(tempDir, 'dest2');
    await fs.mkdir(srcDir, { recursive: true });
    await fs.mkdir(dest1, { recursive: true });
    await fs.mkdir(dest2, { recursive: true });

    // Create real test files
    const file1Path = path.join(srcDir, 'file1.bin');
    const file2Path = path.join(srcDir, 'file2.bin');
    const content1 = Buffer.alloc(1024 * 64, 0x41); // 64 KB
    const content2 = Buffer.alloc(1024 * 64, 0x42); // 64 KB
    await fs.writeFile(file1Path, content1);
    await fs.writeFile(file2Path, content2);

    const files = [
      { id: 1, name: 'file1.bin', path: file1Path, sizeBytes: content1.length, date: '2024-01-01', extension: 'bin', type: 'data' },
      { id: 2, name: 'file2.bin', path: file2Path, sizeBytes: content2.length, date: '2024-01-02', extension: 'bin', type: 'data' },
    ];

    const destinations = [
      { id: 'dest_1', destinationId: 'dest_1', path: dest1, order: 0, usableCapacity: 1024 * 1024, usableBytes: 1024 * 1024 },
      { id: 'dest_2', destinationId: 'dest_2', path: dest2, order: 1, usableCapacity: 1024 * 1024, usableBytes: 1024 * 1024 },
    ];

    const plan = planEngine.buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 70 / (1024 * 1024),
      destinations,
      options: {
        customSize: 70 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations,
      },
    });

    const validation = await preBuildValidation.validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations,
      projectId: 'proj_multidest_test',
      safetyMarginPercent: 0,
    });

    expect(validation.canProceed).toBe(true);
    expect(validation.summary.blockingCount).toBe(0);
    expect(validation.revalidatedCapacity.destinations.length).toBe(2);
  });

  it('CT-DestinationSpace-004: buildExecution writes discs across multiple destination paths accurately', async () => {
    const srcDir = path.join(tempDir, 'src');
    const dest1 = path.join(tempDir, 'dest1');
    const dest2 = path.join(tempDir, 'dest2');
    await fs.mkdir(srcDir, { recursive: true });
    await fs.mkdir(dest1, { recursive: true });
    await fs.mkdir(dest2, { recursive: true });

    const f1Path = path.join(srcDir, 'doc1.txt');
    const f2Path = path.join(srcDir, 'doc2.txt');
    await fs.writeFile(f1Path, 'Content of doc 1');
    await fs.writeFile(f2Path, 'Content of doc 2');

    const f1Stat = await fs.stat(f1Path);
    const f2Stat = await fs.stat(f2Path);

    const plan = {
      planId: 'plan_test_multi',
      totalFiles: 2,
      totalBytes: f1Stat.size + f2Stat.size,
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          destinationId: 'dest_1',
          destinationPath: dest1,
          files: [{ name: 'doc1.txt', path: f1Path, sizeBytes: f1Stat.size, destPath: 'doc1.txt' }],
          totalBytes: f1Stat.size,
        },
        {
          id: 'DISC_002',
          label: 'DISC_002',
          destinationId: 'dest_2',
          destinationPath: dest2,
          files: [{ name: 'doc2.txt', path: f2Path, sizeBytes: f2Stat.size, destPath: 'doc2.txt' }],
          totalBytes: f2Stat.size,
        },
      ],
      destinationAllocations: [
        { destinationId: 'dest_1', destinationPath: dest1, discs: ['DISC_001'] },
        { destinationId: 'dest_2', destinationPath: dest2, discs: ['DISC_002'] },
      ],
    };

    const statePath = path.join(dest1, '.archive-state.json');
    const result = await buildExecution.executeBuild({
      plan,
      outputPath: dest1,
      statePath,
      sourceFolders: [srcDir],
      destinations: [
        { id: 'dest_1', path: dest1 },
        { id: 'dest_2', path: dest2 },
      ],
      options: {
        parallelCopies: 2,
        projectName: 'MultiDestProject',
        sourceFolders: [srcDir],
        destinations: [
          { id: 'dest_1', path: dest1 },
          { id: 'dest_2', path: dest2 },
        ],
      },
    });

    expect(result.success).toBe(true);
    expect(result.filesCopied).toBe(2);

    // Verify DISC_001 was written in dest1
    const disc1Written = path.join(dest1, 'MultiDestProject - DISC_001', 'doc1.txt');
    const disc1Exists = await fs.stat(disc1Written).then(() => true).catch(() => false);
    expect(disc1Exists).toBe(true);

    // Verify DISC_002 was written in dest2
    const disc2Written = path.join(dest2, 'MultiDestProject - DISC_002', 'doc2.txt');
    const disc2Exists = await fs.stat(disc2Written).then(() => true).catch(() => false);
    expect(disc2Exists).toBe(true);
  });

  it('CT-DestinationSpace-005: exact real-world scenario (1.56 GB payload, 5 destinations: W, X, Y, Z, E totaling 45.4 GB)', () => {
    // 1.56 GB total payload distributed across 5 destinations
    // W: 996 MB, X: 996 MB, Y: 996 MB, Z: 11.67 GB, E: 34.13 GB
    const files = [];
    for (let i = 1; i <= 156; i++) {
      files.push({
        id: i,
        name: `file_${i}.dat`,
        path: `/src/file_${i}.dat`,
        sizeBytes: 10 * 1024 * 1024, // 10 MB each = 1,560 MB total (~1.52 GB)
        date: '2024-01-01',
        extension: 'dat',
        type: 'data',
      });
    }

    const destinations = [
      { id: 'dest_1', destinationId: 'dest_1', path: 'W:\\', order: 0, usableCapacity: 996 * 1024 * 1024, usableBytes: 996 * 1024 * 1024 },
      { id: 'dest_2', destinationId: 'dest_2', path: 'X:\\', order: 1, usableCapacity: 996 * 1024 * 1024, usableBytes: 996 * 1024 * 1024 },
      { id: 'dest_3', destinationId: 'dest_3', path: 'Y:\\', order: 2, usableCapacity: 996 * 1024 * 1024, usableBytes: 996 * 1024 * 1024 },
      { id: 'dest_4', destinationId: 'dest_4', path: 'Z:\\', order: 3, usableCapacity: Math.round(11.67 * 1024 * 1024 * 1024), usableBytes: Math.round(11.67 * 1024 * 1024 * 1024) },
      { id: 'dest_5', destinationId: 'dest_5', path: 'E:\\Teste apagar', order: 4, usableCapacity: Math.round(34.13 * 1024 * 1024 * 1024), usableBytes: Math.round(34.13 * 1024 * 1024 * 1024) },
    ];

    // Profile: DVD 4.7 GB (effective ~4.46 GB per disc) or Custom Size 500 MB
    const plan = planEngine.buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 500 / 1024,
      destinations,
      options: {
        customSize: 500,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations,
      },
    });

    expect(plan.distributionFeasible).toBe(true);
    expect(plan.unallocatedFiles.length).toBe(0);
    expect(plan.conditions.aggregateStatus).toBe('AGGREGATE_CAPACITY_SUFFICIENT');

    // W: holds up to ~996 MB (Discs 1 and 2 = ~950 MB)
    // X: holds Disc 3 (~500 MB)
    const disc1 = plan.discs[0];
    const disc2 = plan.discs[1];
    const disc3 = plan.discs[2];

    expect(disc1.destinationPath).toBe('W:\\');
    expect(disc2.destinationPath).toBe('W:\\');
    expect(disc3.destinationPath).toBe('W:\\');
    expect(plan.discs[3].destinationPath).toBe('X:\\');
    expect(plan.destinations[0].plannedBytes).toBeLessThanOrEqual(996 * 1024 * 1024);
    expect(plan.destinations[1].plannedBytes).toBeGreaterThan(0);
  });
});
