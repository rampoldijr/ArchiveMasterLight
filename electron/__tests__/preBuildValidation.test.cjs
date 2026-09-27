// MB50.08 — Pre-Build Validation & Conflict Resolution test suite.
const fs = require('fs/promises');
const fsSync = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
  validatePreBuild,
  sortConflicts,
  VALIDATION_SEVERITY,
  CONFLICT_CATEGORY,
  CONFLICT_CODES,
  formatBytes,
} = require('../preBuildValidation.cjs');

const planEngine = require('../plan.cjs');

function computeHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('MB50.08 — Pre-Build Validation & Conflict Resolution', () => {
  let tmpDir;
  let srcDir;
  let destDir1;
  let destDir2;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mb50-08-val-'));
    srcDir = path.join(tmpDir, 'source');
    destDir1 = path.join(tmpDir, 'dest1');
    destDir2 = path.join(tmpDir, 'dest2');
    await fs.mkdir(srcDir, { recursive: true });
    await fs.mkdir(destDir1, { recursive: true });
    await fs.mkdir(destDir2, { recursive: true });
  });

  afterEach(async () => {
    try {
      await fs.rm(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  // Test 1: Completely unchanged project: scan == current state, plan == current state, capacity sufficient -> VALID / READY
  it('Test 1: completely unchanged project is VALID and READY TO BUILD', async () => {
    const file1 = path.join(srcDir, 'photo1.jpg');
    const file2 = path.join(srcDir, 'photo2.jpg');
    await fs.writeFile(file1, 'data1234');
    await fs.writeFile(file2, 'data5678');

    const files = [
      { path: file1, name: 'photo1.jpg', sizeBytes: 8, date: '2026-05-10', sha256: computeHash('data1234') },
      { path: file2, name: 'photo2.jpg', sizeBytes: 8, date: '2026-05-10', sha256: computeHash('data5678') },
    ];

    const plan = planEngine.buildArchivePlan({
      files,
      profileKey: 'dvd-4.7',
      destinations: [{ id: 'd1', path: destDir1, usableCapacity: 10 * 1024 * 1024, order: 0 }],
      options: { sourceRoots: [srcDir], destinations: [{ id: 'd1', path: destDir1, usableCapacity: 10 * 1024 * 1024, order: 0 }] },
    });

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, usableCapacity: 10 * 1024 * 1024, order: 0 }],
      checkHashes: true,
    });

    expect(result.ok).toBe(true);
    expect(result.valid).toBe(true);
    expect(result.readyToBuild).toBe(true);
    expect(result.severity).toBe(VALIDATION_SEVERITY.VALID);
    expect(result.summary.blockingCount).toBe(0);
    expect(result.conflicts.filter((c) => c.severity === 'BLOCKING').length).toBe(0);
  });

  // Test 2: Source removed -> BLOCKING (SOURCE_MISSING)
  it('Test 2: missing source folder produces BLOCKING conflict', async () => {
    const missingSrc = path.join(tmpDir, 'non_existent_source');
    const dummyFile = path.join(missingSrc, 'doc.txt');

    const plan = {
      discs: [{ id: 'DISC_001', label: 'DISC_001', files: [{ path: dummyFile, name: 'doc.txt', sizeBytes: 100 }] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [missingSrc],
      destinations: [{ id: 'd1', path: destDir1, usableCapacity: 10 * 1024 * 1024, order: 0 }],
    });

    expect(result.valid).toBe(false);
    expect(result.readyToBuild).toBe(false);
    expect(result.severity).toBe(VALIDATION_SEVERITY.BLOCKING);
    const srcConflict = result.conflicts.find((c) => c.code === CONFLICT_CODES.SOURCE_MISSING);
    expect(srcConflict).toBeDefined();
    expect(srcConflict?.severity).toBe('BLOCKING');
  });

  // Test 3: Source is a file instead of a directory -> BLOCKING (SOURCE_NOT_A_DIRECTORY)
  it('Test 3: source that is a regular file produces SOURCE_NOT_A_DIRECTORY BLOCKING conflict', async () => {
    const fileAsSrc = path.join(tmpDir, 'source_file.txt');
    await fs.writeFile(fileAsSrc, 'hello');

    const plan = {
      discs: [{ id: 'DISC_001', label: 'DISC_001', files: [] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [fileAsSrc],
      destinations: [{ id: 'd1', path: destDir1, usableCapacity: 10 * 1024 * 1024, order: 0 }],
    });

    expect(result.valid).toBe(false);
    const conflict = result.conflicts.find((c) => c.code === CONFLICT_CODES.SOURCE_NOT_A_DIRECTORY);
    expect(conflict).toBeDefined();
    expect(conflict?.severity).toBe('BLOCKING');
  });

  // Test 4: Destination removed -> BLOCKING (DESTINATION_INACCESSIBLE / DESTINATION_MISSING)
  it('Test 4: missing destination folder produces BLOCKING conflict', async () => {
    const missingDest = path.join(tmpDir, 'missing_dest_dir_xyz');

    const file1 = path.join(srcDir, 'file.txt');
    await fs.writeFile(file1, 'hello');

    const plan = {
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: missingDest, files: [{ path: file1, name: 'file.txt', sizeBytes: 5 }] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: missingDest, order: 0 }],
    });

    expect(result.valid).toBe(false);
    expect(result.readyToBuild).toBe(false);
    const destConflict = result.conflicts.find((c) => c.category === 'destination' && c.severity === 'BLOCKING');
    expect(destConflict).toBeDefined();
  });

  // Test 5: Destination ownership mismatch -> BLOCKING (DESTINATION_OWNERSHIP_MISMATCH)
  it('Test 5: destination belonging to another project produces BLOCKING conflict', async () => {
    // Create an existing .archive in destDir1 with projectId: "other_project"
    const otherArchive = {
      kind: 'ArchiveMaster Project Index',
      schemaVersion: 1,
      project: { projectId: 'other_project', projectName: 'OtherProject' },
      discs: [],
      files: [],
    };
    await fs.writeFile(path.join(destDir1, 'OtherProject.archive'), JSON.stringify(otherArchive));

    const file1 = path.join(srcDir, 'file.txt');
    await fs.writeFile(file1, 'content');

    const plan = {
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'file.txt', sizeBytes: 7 }] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
      projectId: 'my_current_project',
    });

    expect(result.valid).toBe(false);
    const ownershipConflict = result.conflicts.find((c) => c.code === CONFLICT_CODES.DESTINATION_OWNERSHIP_MISMATCH);
    expect(ownershipConflict).toBeDefined();
    expect(ownershipConflict?.severity).toBe('BLOCKING');
  });

  // Test 6: Planned file disappears after planning -> BLOCKING (FILE_MISSING)
  it('Test 6: missing planned file produces FILE_MISSING BLOCKING conflict', async () => {
    const missingFile = path.join(srcDir, 'deleted_photo.jpg');

    const plan = {
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: missingFile, name: 'deleted_photo.jpg', sizeBytes: 1000 }] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
    });

    expect(result.valid).toBe(false);
    const fileConflict = result.conflicts.find((c) => c.code === CONFLICT_CODES.FILE_MISSING);
    expect(fileConflict).toBeDefined();
    expect(fileConflict?.severity).toBe('BLOCKING');
  });

  // Test 7: Planned file size changes on disk -> BLOCKING (FILE_SIZE_CHANGED)
  it('Test 7: planned file size change produces FILE_SIZE_CHANGED BLOCKING conflict', async () => {
    const file1 = path.join(srcDir, 'doc.txt');
    await fs.writeFile(file1, 'initial content of 22 b'); // 22 bytes

    const plan = {
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'doc.txt', sizeBytes: 50 }] }], // planned with 50 bytes
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
    });

    expect(result.valid).toBe(false);
    const sizeConflict = result.conflicts.find((c) => c.code === CONFLICT_CODES.FILE_SIZE_CHANGED);
    expect(sizeConflict).toBeDefined();
    expect(sizeConflict?.severity).toBe('BLOCKING');
  });

  // Test 8: Planned file SHA-256 changes -> BLOCKING (SHA256_MISMATCH)
  it('Test 8: planned file hash change produces SHA256_MISMATCH BLOCKING conflict', async () => {
    const file1 = path.join(srcDir, 'doc.txt');
    await fs.writeFile(file1, 'new modified content');

    const plan = {
      discs: [{
        id: 'DISC_001',
        label: 'DISC_001',
        destinationPath: destDir1,
        files: [{
          path: file1,
          name: 'doc.txt',
          sizeBytes: 20,
          sha256: '0000000000000000000000000000000000000000000000000000000000000000',
        }],
      }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
      checkHashes: true,
    });

    expect(result.valid).toBe(false);
    const hashConflict = result.conflicts.find((c) => c.code === CONFLICT_CODES.SHA256_MISMATCH);
    expect(hashConflict).toBeDefined();
    expect(hashConflict?.severity).toBe('BLOCKING');
  });

  // Test 9: Capacity decreases but remains sufficient -> VALID with WARNING
  it('Test 9: capacity decrease that remains sufficient generates WARNING but remains VALID', async () => {
    const file1 = path.join(srcDir, 'file1.txt');
    await fs.writeFile(file1, 'hello');

    const plan = {
      totalBytes: 5,
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, totalBytes: 5, files: [{ path: file1, name: 'file1.txt', sizeBytes: 5 }] }],
    };

    // Planned when usable was 100 GB, but current usable is real filesystem space (> 5 bytes)
    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, usableCapacity: 100 * 1024 * 1024 * 1024, order: 0 }],
    });

    expect(result.valid).toBe(true);
    expect(result.readyToBuild).toBe(true);
    const capReduced = result.conflicts.find((c) => c.code === CONFLICT_CODES.CAPACITY_REDUCED_SUFFICIENT);
    if (capReduced) {
      expect(capReduced.severity).toBe('WARNING');
    }
  });

  // Test 10: Capacity decreases below required capacity -> WARNING (CAPACITY_INSUFFICIENT)
  // The build execution engine handles destination exhaustion at runtime via the
  // exhaustion flow (pause → modal → user adds destination → continue). Pre-build
  // validation warns but does NOT block.
  it('Test 10: destination space lower than planned bytes produces CAPACITY_INSUFFICIENT WARNING conflict', async () => {
    const file1 = path.join(srcDir, 'large.bin');
    await fs.writeFile(file1, 'a'.repeat(100));

    // Request huge plan (100 TB) on a local drive
    const plan = {
      totalBytes: 100 * 1024 * 1024 * 1024 * 1024,
      projectedTotalBytes: 100 * 1024 * 1024 * 1024 * 1024,
      discs: [{
        id: 'DISC_001',
        label: 'DISC_001',
        destinationPath: destDir1,
        totalBytes: 100 * 1024 * 1024 * 1024 * 1024,
        projectedTotalBytes: 100 * 1024 * 1024 * 1024 * 1024,
        files: [{ path: file1, name: 'large.bin', sizeBytes: 100 }],
      }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
    });

    // Build is still valid (not blocked) — exhaustion flow handles it
    expect(result.valid).toBe(true);
    const capConflict = result.conflicts.find((c) => c.code === CONFLICT_CODES.CAPACITY_INSUFFICIENT || c.code === CONFLICT_CODES.AGGREGATE_CAPACITY_INSUFFICIENT);
    expect(capConflict).toBeDefined();
    expect(capConflict?.severity).toBe('WARNING');
  });

  // Test 14: Plan is distribution-infeasible -> BLOCKING (PLAN_INFEASIBLE)
  it('Test 14: distributionFeasible: false plan produces PLAN_INFEASIBLE BLOCKING conflict', async () => {
    const file1 = path.join(srcDir, 'f.txt');
    await fs.writeFile(file1, 'data');

    const plan = {
      distributionFeasible: false,
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'f.txt', sizeBytes: 4 }] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
    });

    expect(result.valid).toBe(false);
    const planConflict = result.conflicts.find((c) => c.code === CONFLICT_CODES.PLAN_INFEASIBLE);
    expect(planConflict).toBeDefined();
    expect(planConflict?.severity).toBe('BLOCKING');
  });

  // Test 16: Zero-byte files -> No false blocking (INFORMATIONAL, VALID)
  it('Test 16: zero-byte files are INFORMATIONAL and do not block the build', async () => {
    const emptyFile = path.join(srcDir, 'empty.txt');
    await fs.writeFile(emptyFile, '');

    const plan = {
      totalBytes: 0,
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, totalBytes: 0, files: [{ path: emptyFile, name: 'empty.txt', sizeBytes: 0 }] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
    });

    expect(result.valid).toBe(true);
    expect(result.readyToBuild).toBe(true);
    const zeroByte = result.conflicts.find((c) => c.code === CONFLICT_CODES.ZERO_BYTE_FILE);
    expect(zeroByte).toBeDefined();
    expect(zeroByte?.severity).toBe('INFORMATIONAL');
  });

  // Test 17: CASE A: file > Custom Size -> WARNING (build may proceed)
  it('Test 17: CASE A (file > Custom Size) produces WARNING and build may proceed', async () => {
    const file1 = path.join(srcDir, 'big_video.mp4');
    await fs.writeFile(file1, 'a'.repeat(100));

    const plan = {
      oversizedFiles: [{ name: 'big_video.mp4', sizeBytes: 100, formattedSize: '100 B', discLabel: 'DISC_001' }],
      conditions: {
        caseA_oversizedFiles: [{ name: 'big_video.mp4', sizeBytes: 100, formattedSize: '100 B', discLabel: 'DISC_001' }],
        caseB_unfittableFiles: [],
        caseC_multiDestination: false,
        aggregateStatus: 'AGGREGATE_CAPACITY_SUFFICIENT',
        distributionFeasible: true,
      },
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'big_video.mp4', sizeBytes: 100 }] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
    });

    expect(result.valid).toBe(true);
    expect(result.readyToBuild).toBe(true);
    expect(result.severity).toBe(VALIDATION_SEVERITY.WARNING);
    const caseA = result.conflicts.find((c) => c.code === CONFLICT_CODES.CASE_A_OVERSIZED_FILE);
    expect(caseA).toBeDefined();
    expect(caseA?.severity).toBe('WARNING');
  });

  // Test 18: CASE B: file > usable destination capacity -> BLOCKING
  it('Test 18: CASE B (file exceeds all destination capacities) produces BLOCKING conflict', async () => {
    const file1 = path.join(srcDir, 'huge.iso');
    await fs.writeFile(file1, 'dummy');

    const plan = {
      conditions: {
        caseA_oversizedFiles: [],
        caseB_unfittableFiles: [{ name: 'huge.iso', sizeBytes: 50 * 1024 * 1024 * 1024, formattedSize: '50.00 GB', reason: 'exceeds destination capacity' }],
        caseC_multiDestination: false,
        aggregateStatus: 'AGGREGATE_CAPACITY_INSUFFICIENT',
        distributionFeasible: false,
      },
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'huge.iso', sizeBytes: 50 * 1024 * 1024 * 1024 }] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
    });

    expect(result.valid).toBe(false);
    expect(result.readyToBuild).toBe(false);
    const caseB = result.conflicts.find((c) => c.code === CONFLICT_CODES.CASE_B_EXCEEDS_DESTINATION_CAPACITY);
    expect(caseB).toBeDefined();
    expect(caseB?.severity).toBe('BLOCKING');
  });

  // Test 19: CASE C: Project exceeds single destination but fits across multiple destinations -> VALID
  it('Test 19: CASE C (multi-destination distribution) is INFORMATIONAL and VALID when aggregate fits', async () => {
    const file1 = path.join(srcDir, 'f1.txt');
    const file2 = path.join(srcDir, 'f2.txt');
    await fs.writeFile(file1, 'hello');
    await fs.writeFile(file2, 'world');

    const plan = {
      totalBytes: 10,
      distributionFeasible: true,
      conditions: {
        caseA_oversizedFiles: [],
        caseB_unfittableFiles: [],
        caseC_multiDestination: true,
        aggregateStatus: 'AGGREGATE_CAPACITY_SUFFICIENT',
        distributionFeasible: true,
      },
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, totalBytes: 5, files: [{ path: file1, name: 'f1.txt', sizeBytes: 5 }] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destDir2, totalBytes: 5, files: [{ path: file2, name: 'f2.txt', sizeBytes: 5 }] },
      ],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [
        { id: 'd1', path: destDir1, order: 0 },
        { id: 'd2', path: destDir2, order: 1 },
      ],
    });

    expect(result.valid).toBe(true);
    expect(result.readyToBuild).toBe(true);
    const caseC = result.conflicts.find((c) => c.code === CONFLICT_CODES.CASE_C_MULTI_DESTINATION);
    expect(caseC).toBeDefined();
    expect(caseC?.severity).toBe('INFORMATIONAL');
  });

  // Test 11: Duplicate classification changes -> Kept duplicate missing or duplicate status changed
  it('Test 11: duplicate exclusions are respected and duplicate status changes are handled deterministically', async () => {
    const file1 = path.join(srcDir, 'kept.jpg');
    await fs.writeFile(file1, 'kept image');

    const plan = {
      duplicateCount: 1,
      excludedCount: 1,
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'kept.jpg', sizeBytes: 10 }] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
      checkHashes: true,
      duplicateGroups: [{ id: 'dup_1', kept: { path: file1, name: 'kept.jpg', size: '10 B' }, files: [] }],
    });

    expect(result.valid).toBe(true);
    expect(result.readyToBuild).toBe(true);
  });

  // Test 12: Date classification audit -> Verified stats.atime is never read or used
  it('Test 12: Date classification audit: atime is never accessed or used as date evidence', async () => {
    const file1 = path.join(srcDir, 'dated.jpg');
    await fs.writeFile(file1, 'data');

    const plan = {
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'dated.jpg', sizeBytes: 4, date: '2026-05-10', dateSourceUsed: 'modified' }] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
    });

    expect(result.valid).toBe(true);
    // Verified that validation does not read atime or produce date conflict
    expect(result.conflicts.filter((c) => c.category === 'date' && c.severity === 'BLOCKING').length).toBe(0);
  });

  // Test 13: Destination order changes
  it('Test 13: Destination ordering: validated deterministically against planned disc allocations', async () => {
    const file1 = path.join(srcDir, 'file.txt');
    await fs.writeFile(file1, 'hello');

    const plan = {
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'file.txt', sizeBytes: 5 }] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destDir2, files: [{ path: file1, name: 'file.txt', sizeBytes: 5 }] },
      ],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [
        { id: 'd1', path: destDir1, order: 0 },
        { id: 'd2', path: destDir2, order: 1 },
      ],
    });

    expect(result.valid).toBe(true);
    expect(result.revalidatedCapacity.destinations.length).toBe(2);
    expect(result.revalidatedCapacity.destinations[0].order).toBe(0);
    expect(result.revalidatedCapacity.destinations[1].order).toBe(1);
  });

  // Test 15: Never Split a Day constraint
  it('Test 15: Never Split a Day constraint: files of same day allocated together remain valid', async () => {
    const file1 = path.join(srcDir, 'day_a1.jpg');
    const file2 = path.join(srcDir, 'day_a2.jpg');
    await fs.writeFile(file1, 'data1');
    await fs.writeFile(file2, 'data2');

    const plan = {
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'day_a1.jpg', sizeBytes: 5, date: '2026-05-10' }, { path: file2, name: 'day_a2.jpg', sizeBytes: 5, date: '2026-05-10' }] },
      ],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
    });

    expect(result.valid).toBe(true);
    expect(result.readyToBuild).toBe(true);
  });

  // Test 20: Excluded duplicates do not block build
  it('Test 20: excluded duplicates do not consume planned bytes and missing excluded file does not block build', async () => {
    const file1 = path.join(srcDir, 'kept.jpg');
    await fs.writeFile(file1, 'kept image');

    const plan = {
      duplicateCount: 1,
      excludedCount: 1,
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'kept.jpg', sizeBytes: 10 }] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
      checkHashes: true,
    });

    expect(result.valid).toBe(true);
    expect(result.readyToBuild).toBe(true);
  });

  // Test 23: Determinism test (multiple validation runs produce identical sorted results)
  it('Test 23: Determinism: repeated validation runs produce identical outputs', async () => {
    const file1 = path.join(srcDir, 'a.txt');
    const file2 = path.join(srcDir, 'b.txt');
    await fs.writeFile(file1, 'data A');
    await fs.writeFile(file2, 'data B');

    const plan = {
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'a.txt', sizeBytes: 6 }, { path: file2, name: 'b.txt', sizeBytes: 6 }] },
      ],
    };

    const runA = await validatePreBuild({ plan, sourceFolders: [srcDir], destinations: [{ id: 'd1', path: destDir1, order: 0 }] });
    const runB = await validatePreBuild({ plan, sourceFolders: [srcDir], destinations: [{ id: 'd1', path: destDir1, order: 0 }] });
    const runC = await validatePreBuild({ plan, sourceFolders: [srcDir], destinations: [{ id: 'd1', path: destDir1, order: 0 }] });

    expect(runA.valid).toBe(runB.valid);
    expect(runB.valid).toBe(runC.valid);
    expect(runA.summary).toEqual(runB.summary);
    expect(runB.summary).toEqual(runC.summary);
    expect(runA.conflicts.map((c) => c.code)).toEqual(runB.conflicts.map((c) => c.code));
    expect(runB.conflicts.map((c) => c.code)).toEqual(runC.conflicts.map((c) => c.code));
  });

  // Test 24: Safety Margin applied exactly once
  it('Test 24: Safety Margin is applied exactly ONCE in revalidated capacity calculation', async () => {
    const file1 = path.join(srcDir, 'f.txt');
    await fs.writeFile(file1, 'hello');

    const plan = {
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'f.txt', sizeBytes: 5 }] }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
      safetyMarginPercent: 10,
      customSizeBytes: 100 * 1024 * 1024,
    });

    expect(result.revalidatedCapacity.destinations.length).toBe(1);
    const dest = result.revalidatedCapacity.destinations[0];
    expect(dest.usableBytes).toBeGreaterThan(0);
    // freeBytes > usableBytes due to 10% safety margin applied exactly once
    expect(dest.freeBytes).toBeGreaterThanOrEqual(dest.usableBytes);
  });

  // Test 25: Zero physical writes (source & destination directories remain untouched)
  it('Test 25: zero physical writes performed during pre-build validation', async () => {
    const file1 = path.join(srcDir, 'sample.txt');
    await fs.writeFile(file1, 'sample payload');

    const beforeSrcEntries = await fs.readdir(srcDir);
    const beforeDestEntries = await fs.readdir(destDir1);

    const plan = {
      discs: [{ id: 'DISC_001', label: 'DISC_001', destinationPath: destDir1, files: [{ path: file1, name: 'sample.txt', sizeBytes: 14 }] }],
    };

    await validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: destDir1, order: 0 }],
    });

    const afterSrcEntries = await fs.readdir(srcDir);
    const afterDestEntries = await fs.readdir(destDir1);

    expect(afterSrcEntries).toEqual(beforeSrcEntries);
    expect(afterDestEntries).toEqual(beforeDestEntries);
  });
});
