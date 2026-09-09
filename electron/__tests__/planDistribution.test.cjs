// MB50.07 — Plan / Distribution Engine test suite.
const { buildArchivePlan, formatBytes } = require('../plan.cjs');

function makeFile(id, name, sizeBytes, date = '2024-03-15', ext = '.jpg') {
  return {
    id,
    name,
    type: 'image',
    size: formatBytes(sizeBytes),
    sizeBytes,
    date,
    path: `C:\\src\\${name}`,
    category: 'Photos',
    extension: ext,
  };
}

const DEFAULT_OPTIONS = {
  organizeBy: 'year-month-day',
  dateSource: 'modified',
  safetyMargin: 5,
  neverSplitDay: false,
  customSize: 100,
  customSizeUnit: 'MB',
  generateThumbnails: false,
};

describe('MB50.07 — Plan / Distribution Engine', () => {
  it('1 — Single destination with sufficient capacity: allocates all discs and files', () => {
    const files = [
      makeFile(1, 'img1.jpg', 20 * 1024 * 1024),
      makeFile(2, 'img2.jpg', 30 * 1024 * 1024),
      makeFile(3, 'img3.jpg', 40 * 1024 * 1024),
    ];
    const destinations = [
      { id: 'dest-1', path: 'D:\\Archive1', order: 0, usableCapacity: 500 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: DEFAULT_OPTIONS,
      destinations,
    });

    expect(plan.totalFiles).toBe(3);
    expect(plan.totalBytes).toBe(90 * 1024 * 1024);
    expect(plan.destinations.length).toBe(1);

    const d1 = plan.destinations[0];
    expect(d1.destinationId).toBe('dest-1');
    expect(d1.path).toBe('D:\\Archive1');
    expect(d1.plannedBytes).toBe(90 * 1024 * 1024);
    expect(d1.remainingCapacity).toBe(410 * 1024 * 1024);
    expect(d1.filesCount).toBe(3);
    expect(d1.discs.length).toBeGreaterThanOrEqual(1);
    expect(d1.status).toBe('VALID');

    expect(plan.distributionFeasible).toBe(true);
    expect(plan.conditions.caseC_multiDestination).toBe(false);
    expect(plan.conditions.aggregateStatus).toBe('AGGREGATE_CAPACITY_SUFFICIENT');
    expect(plan.unallocatedFiles.length).toBe(0);
    expect(plan.unallocatedBytes).toBe(0);
  });

  it('2 — Multi-destination distribution in Destination Manager order (CASE C)', () => {
    const files = [
      makeFile(1, 'a.jpg', 40 * 1024 * 1024),
      makeFile(2, 'b.jpg', 40 * 1024 * 1024),
      makeFile(3, 'c.jpg', 40 * 1024 * 1024),
    ];
    const destinations = [
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 50 * 1024 * 1024 },
      { id: 'dest-2', path: 'E:\\Disk2', order: 1, usableCapacity: 50 * 1024 * 1024 },
      { id: 'dest-3', path: 'F:\\Disk3', order: 2, usableCapacity: 50 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: { ...DEFAULT_OPTIONS, customSize: 50, customSizeUnit: 'MB' },
      destinations,
    });

    expect(plan.totalFiles).toBe(3);
    expect(plan.distributionFeasible).toBe(true);
    expect(plan.conditions.caseC_multiDestination).toBe(true);

    const [d1, d2, d3] = plan.destinations;
    expect(d1.plannedBytes).toBe(40 * 1024 * 1024);
    expect(d1.filesCount).toBe(1);
    expect(d1.remainingCapacity).toBe(10 * 1024 * 1024);

    expect(d2.plannedBytes).toBe(40 * 1024 * 1024);
    expect(d2.filesCount).toBe(1);
    expect(d2.remainingCapacity).toBe(10 * 1024 * 1024);

    expect(d3.plannedBytes).toBe(40 * 1024 * 1024);
    expect(d3.filesCount).toBe(1);
    expect(d3.remainingCapacity).toBe(10 * 1024 * 1024);

    const allFiles = plan.discs.flatMap((d) => d.files);
    expect(allFiles.find((f) => f.id === 1).destinationId).toBe('dest-1');
    expect(allFiles.find((f) => f.id === 2).destinationId).toBe('dest-2');
    expect(allFiles.find((f) => f.id === 3).destinationId).toBe('dest-3');
  });

  it('3 — Respects Destination Manager configured order', () => {
    const files = [
      makeFile(1, 'a.jpg', 30 * 1024 * 1024),
      makeFile(2, 'b.jpg', 30 * 1024 * 1024),
    ];
    const destinations = [
      { id: 'dest-3', path: 'F:\\Disk3', order: 2, usableCapacity: 100 * 1024 * 1024 },
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 35 * 1024 * 1024 },
      { id: 'dest-2', path: 'E:\\Disk2', order: 1, usableCapacity: 100 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: DEFAULT_OPTIONS,
      destinations,
    });

    expect(plan.destinations[0].destinationId).toBe('dest-1');
    expect(plan.destinations[1].destinationId).toBe('dest-2');
    expect(plan.destinations[2].destinationId).toBe('dest-3');

    expect(plan.destinations[0].plannedBytes).toBe(30 * 1024 * 1024);
    expect(plan.destinations[1].plannedBytes).toBe(30 * 1024 * 1024);
    expect(plan.destinations[2].plannedBytes).toBe(0);
  });

  it('4 — Aggregate insufficient: flags distributionFeasible = false and records unallocated files', () => {
    const files = [
      makeFile(1, 'a.jpg', 60 * 1024 * 1024),
      makeFile(2, 'b.jpg', 60 * 1024 * 1024),
    ];
    const destinations = [
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 80 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: DEFAULT_OPTIONS,
      destinations,
    });

    expect(plan.distributionFeasible).toBe(false);
    expect(plan.conditions.aggregateStatus).toBe('AGGREGATE_CAPACITY_INSUFFICIENT');
    expect(plan.unallocatedFiles.length).toBe(1);
    expect(plan.unallocatedFiles[0].name).toBe('b.jpg');
    expect(plan.unallocatedBytes).toBe(60 * 1024 * 1024);
    expect(plan.destinations[0].plannedBytes).toBe(60 * 1024 * 1024);
  });

  it('5 — Never Split a Day: keeps entire day intact on the same destination', () => {
    const files = [
      makeFile(1, 'd1_1.jpg', 20 * 1024 * 1024, '2024-01-01'),
      makeFile(2, 'd1_2.jpg', 20 * 1024 * 1024, '2024-01-01'),
      makeFile(3, 'd2_1.jpg', 20 * 1024 * 1024, '2024-01-02'),
      makeFile(4, 'd2_2.jpg', 20 * 1024 * 1024, '2024-01-02'),
    ];
    const destinations = [
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 50 * 1024 * 1024 },
      { id: 'dest-2', path: 'E:\\Disk2', order: 1, usableCapacity: 50 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: { ...DEFAULT_OPTIONS, neverSplitDay: true, customSize: 50, customSizeUnit: 'MB' },
      destinations,
    });

    expect(plan.distributionFeasible).toBe(true);

    const [d1, d2] = plan.destinations;
    expect(d1.plannedBytes).toBe(40 * 1024 * 1024);
    expect(d1.filesCount).toBe(2);

    expect(d2.plannedBytes).toBe(40 * 1024 * 1024);
    expect(d2.filesCount).toBe(2);

    const allFiles = plan.discs.flatMap((d) => d.files);
    const day1DestIds = allFiles.filter((f) => f.date === '2024-01-01').map((f) => f.destinationId);
    const day2DestIds = allFiles.filter((f) => f.date === '2024-01-02').map((f) => f.destinationId);

    expect(day1DestIds).toEqual(['dest-1', 'dest-1']);
    expect(day2DestIds).toEqual(['dest-2', 'dest-2']);
  });

  it('6 — CASE A (file > Custom Size) is a planning condition and not an automatic blocker', () => {
    const files = [
      makeFile(1, 'oversized.mp4', 150 * 1024 * 1024, '2024-01-01', '.mp4'),
      makeFile(2, 'normal.jpg', 10 * 1024 * 1024, '2024-01-01', '.jpg'),
    ];
    const destinations = [
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 1024 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: { ...DEFAULT_OPTIONS, customSize: 100, customSizeUnit: 'MB' },
      destinations,
    });

    expect(plan.oversizedFiles.length).toBe(1);
    expect(plan.oversizedFiles[0].name).toBe('oversized.mp4');
    expect(plan.conditions.caseA_oversizedFiles.length).toBe(1);
    expect(plan.conditions.caseB_unfittableFiles.length).toBe(0);
    expect(plan.distributionFeasible).toBe(true);
    expect(plan.destinations[0].plannedBytes).toBe(160 * 1024 * 1024);
  });

  it('7 — CASE B (file > usable destination capacity) is detected as unfittable', () => {
    const files = [
      makeFile(1, 'huge.iso', 500 * 1024 * 1024, '2024-01-01', '.iso'),
    ];
    const destinations = [
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 200 * 1024 * 1024 },
      { id: 'dest-2', path: 'E:\\Disk2', order: 1, usableCapacity: 150 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: DEFAULT_OPTIONS,
      destinations,
    });

    expect(plan.conditions.caseB_unfittableFiles.length).toBe(1);
    expect(plan.conditions.caseB_unfittableFiles[0].name).toBe('huge.iso');
    expect(plan.distributionFeasible).toBe(false);
  });

  it('8 — Duplicate exclusion in planned bytes', () => {
    const files = [
      makeFile(1, 'a.jpg', 10 * 1024 * 1024),
      makeFile(2, 'b.jpg', 20 * 1024 * 1024),
    ];
    const destinations = [
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 100 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: DEFAULT_OPTIONS,
      destinations,
      duplicateCount: 5,
    });

    expect(plan.duplicateCount).toBe(5);
    expect(plan.totalFiles).toBe(2);
    expect(plan.totalBytes).toBe(30 * 1024 * 1024);
    expect(plan.destinations[0].plannedBytes).toBe(30 * 1024 * 1024);
  });

  it('9 — Determinism: identical inputs produce identical distribution', () => {
    const files = Array.from({ length: 10 }, (_, i) =>
      makeFile(i + 1, `file_${i + 1}.bin`, 25 * 1024 * 1024, `2024-01-0${(i % 5) + 1}`, '.bin')
    );
    const destinations = [
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 100 * 1024 * 1024 },
      { id: 'dest-2', path: 'E:\\Disk2', order: 1, usableCapacity: 200 * 1024 * 1024 },
    ];

    const plan1 = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: { ...DEFAULT_OPTIONS, customSize: 50, customSizeUnit: 'MB' },
      destinations,
    });

    const plan2 = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: { ...DEFAULT_OPTIONS, customSize: 50, customSizeUnit: 'MB' },
      destinations,
    });

    expect(plan1.discs.length).toBe(plan2.discs.length);
    expect(plan1.destinations).toEqual(plan2.destinations);
    expect(plan1.discs.map((d) => d.files.map((f) => f.destPath))).toEqual(
      plan2.discs.map((d) => d.files.map((f) => f.destPath))
    );
  });

  it('10 — Zero-byte files handling: placed deterministically without errors', () => {
    const files = [
      makeFile(1, 'empty.txt', 0, '2024-01-01', '.txt'),
      makeFile(2, 'normal.txt', 1024, '2024-01-01', '.txt'),
    ];
    const destinations = [
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 10 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: DEFAULT_OPTIONS,
      destinations,
    });

    expect(plan.totalFiles).toBe(2);
    expect(plan.totalBytes).toBe(1024);
    expect(plan.distributionFeasible).toBe(true);
    expect(plan.destinations[0].filesCount).toBe(2);
  });

  it('11 — Zero usable capacity destination is skipped for file allocation', () => {
    const files = [makeFile(1, 'file.jpg', 10 * 1024 * 1024)];
    const destinations = [
      { id: 'dest-0', path: 'D:\\FullDisk', order: 0, usableCapacity: 0 },
      { id: 'dest-1', path: 'E:\\GoodDisk', order: 1, usableCapacity: 100 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: DEFAULT_OPTIONS,
      destinations,
    });

    expect(plan.destinations[0].status).toBe('ZERO_USABLE_CAPACITY');
    expect(plan.destinations[0].plannedBytes).toBe(0);
    expect(plan.destinations[1].status).toBe('VALID');
    expect(plan.destinations[1].plannedBytes).toBe(10 * 1024 * 1024);
    expect(plan.distributionFeasible).toBe(true);
  });

  it('12 — Backward compatibility: works identically when no destinations are supplied', () => {
    const files = Array.from({ length: 5 }, (_, i) =>
      makeFile(i + 1, 'f' + i + '.jpg', 30 * 1024 * 1024)
    );

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: { ...DEFAULT_OPTIONS, customSize: 50, customSizeUnit: 'MB' },
    });

    expect(plan.discs.length).toBeGreaterThanOrEqual(3);
    expect(plan.totalFiles).toBe(5);
    expect(plan.totalBytes).toBe(150 * 1024 * 1024);
    expect(plan.destinations).toEqual([]);
    expect(plan.distributionFeasible).toBe(true);
  });

  it('13 — Custom extensions filtering: only matching files are planned and distributed', () => {
    const files = [
      makeFile(1, 'a.jpg', 10 * 1024 * 1024, '2024-01-01', '.jpg'),
      makeFile(2, 'b.mp4', 50 * 1024 * 1024, '2024-01-01', '.mp4'),
      makeFile(3, 'c.pdf', 30 * 1024 * 1024, '2024-01-01', '.pdf'),
    ];
    const destinations = [
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 100 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: { ...DEFAULT_OPTIONS, customExtensions: ['.jpg', '.mp4'] },
      destinations,
    });

    expect(plan.totalFiles).toBe(2);
    expect(plan.excludedCount).toBe(1);
    expect(plan.totalBytes).toBe(60 * 1024 * 1024);
    expect(plan.destinations[0].filesCount).toBe(2);
    expect(plan.destinations[0].plannedBytes).toBe(60 * 1024 * 1024);
  });

  it('14 — discStartIndex is respected across multi-destination distribution', () => {
    const files = [
      makeFile(1, 'a.jpg', 40 * 1024 * 1024),
      makeFile(2, 'b.jpg', 40 * 1024 * 1024),
    ];
    const destinations = [
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 50 * 1024 * 1024 },
      { id: 'dest-2', path: 'E:\\Disk2', order: 1, usableCapacity: 50 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: { ...DEFAULT_OPTIONS, customSize: 50, customSizeUnit: 'MB', discStartIndex: 4 },
      destinations,
    });

    expect(plan.discs[0].label).toBe('DISC_005');
    expect(plan.discs[1].label).toBe('DISC_006');
    expect(plan.destinations[0].discs).toContain('DISC_005');
    expect(plan.destinations[1].discs).toContain('DISC_006');
  });

  it('15 — Thumbnail estimation consumes destination capacity accurately', () => {
    const files = [
      makeFile(1, 'photo.jpg', 10 * 1024 * 1024, '2024-01-01', '.jpg'),
    ];
    const destinations = [
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 100 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: { ...DEFAULT_OPTIONS, generateThumbnails: true, thumbnailQuality: 50 },
      destinations,
    });

    expect(plan.generateThumbnails).toBe(true);
    expect(plan.estimatedThumbnailBytes).toBeGreaterThan(0);
    expect(plan.projectedTotalBytes).toBe(plan.totalBytes + plan.estimatedThumbnailBytes);
    expect(plan.destinations[0].projectedTotalBytes).toBe(plan.projectedTotalBytes);
  });

  it('16 — Interspersed invalid destinations are bypassed deterministically', () => {
    const files = [
      makeFile(1, 'a.jpg', 30 * 1024 * 1024),
      makeFile(2, 'b.jpg', 30 * 1024 * 1024),
    ];
    const destinations = [
      { id: 'dest-1', path: 'D:\\Disk1', order: 0, usableCapacity: 40 * 1024 * 1024 },
      { id: 'dest-invalid', path: 'E:\\Full', order: 1, usableCapacity: 0 },
      { id: 'dest-2', path: 'F:\\Disk2', order: 2, usableCapacity: 100 * 1024 * 1024 },
    ];

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      profileSizeGb: 0,
      options: DEFAULT_OPTIONS,
      destinations,
    });

    expect(plan.distributionFeasible).toBe(true);
    expect(plan.destinations.find((d) => d.destinationId === 'dest-1').plannedBytes).toBe(30 * 1024 * 1024);
    expect(plan.destinations.find((d) => d.destinationId === 'dest-invalid').plannedBytes).toBe(0);
    expect(plan.destinations.find((d) => d.destinationId === 'dest-2').plannedBytes).toBe(30 * 1024 * 1024);
  });
});
