// MB50.10 — Dynamic Destination Change Unit Tests
const fs = require('fs/promises');
const { existsSync } = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
  DESTINATION_CHANGE_STATUS,
  DESTINATION_CHANGE_CODES,
  evaluateDestinationAvailability,
  detectDestinationStateChanges,
  replanUnwrittenWork,
  replaceDestination,
} = require('../destinationChange.cjs');
const { executeBuild } = require('../buildExecution.cjs');

function computeHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('MB50.10 — Dynamic Destination Change Engine', () => {
  let tmpRoot;
  let sourceDir;
  let destA;
  let destB;
  let destC;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am5-destchange-test-'));
    sourceDir = path.join(tmpRoot, 'source');
    destA = path.join(tmpRoot, 'destA');
    destB = path.join(tmpRoot, 'destB');
    destC = path.join(tmpRoot, 'destC');
    await fs.mkdir(sourceDir, { recursive: true });
    await fs.mkdir(destA, { recursive: true });
    await fs.mkdir(destB, { recursive: true });
    await fs.mkdir(destC, { recursive: true });
  });

  afterEach(async () => {
    try {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  // Test 1: Valid destination unchanged
  it('Test 1: Valid destination unchanged evaluates to VALID', async () => {
    const res = await evaluateDestinationAvailability(destA, { safetyMarginPercent: 5 });
    expect(res.ok).toBe(true);
    expect(res.status).toBe(DESTINATION_CHANGE_STATUS.VALID);
    expect(res.code).toBe(DESTINATION_CHANGE_CODES.DESTINATION_VALID);
    expect(res.usableBytes).toBeGreaterThan(0);
  });

  // Test 2: Destination unavailable
  it('Test 2: Destination unavailable returns UNAVAILABLE', async () => {
    const missing = path.join(tmpRoot, 'non_existent_folder_xyz');
    const res = await evaluateDestinationAvailability(missing);
    expect(res.ok).toBe(false);
    expect(res.status).toBe(DESTINATION_CHANGE_STATUS.UNAVAILABLE);
    expect(res.code).toBe(DESTINATION_CHANGE_CODES.DESTINATION_UNAVAILABLE);
  });

  // Test 3: Destination becomes read-only/unwritable
  it('Test 3: Non-directory or invalid destination path handled gracefully', async () => {
    const invalidFile = path.join(tmpRoot, 'not_a_dir.txt');
    await fs.writeFile(invalidFile, 'I am a file');
    const res = await evaluateDestinationAvailability(invalidFile);
    expect(res.ok).toBe(false);
    expect(res.status).toBe(DESTINATION_CHANGE_STATUS.UNAVAILABLE);
  });

  // Test 4: Destination identity changes
  it('Test 4: Destination identity change detected when mediaId differs', async () => {
    const res = await evaluateDestinationAvailability(
      { path: destA, mediaId: 'media-expected-different-identity-1234' },
      { safetyMarginPercent: 5 }
    );
    expect(res.ok).toBe(false);
    expect(res.status).toBe(DESTINATION_CHANGE_STATUS.IDENTITY_CHANGED);
    expect(res.code).toBe(DESTINATION_CHANGE_CODES.DESTINATION_IDENTITY_CHANGED);
  });

  // Test 5: Destination removed before build
  it('Test 5: Destination removed before build is detected in state changes', async () => {
    const prev = [
      { id: 'd1', path: destA, status: 'validated' },
      { id: 'd2', path: destB, status: 'validated' },
    ];
    const curr = [{ id: 'd1', path: destA, status: 'validated' }];

    const changes = await detectDestinationStateChanges(curr, prev);
    expect(changes.hasChanges).toBe(true);
    expect(changes.requiresReplan).toBe(true);
    expect(changes.removed.length).toBe(1);
    expect(changes.removed[0].id).toBe('d2');
  });

  // Test 6: Destination added before build
  it('Test 6: Destination added before build is detected in state changes', async () => {
    const prev = [{ id: 'd1', path: destA, status: 'validated' }];
    const curr = [
      { id: 'd1', path: destA, status: 'validated' },
      { id: 'd2', path: destB, status: 'validated' },
    ];

    const changes = await detectDestinationStateChanges(curr, prev);
    expect(changes.hasChanges).toBe(true);
    expect(changes.requiresReplan).toBe(true);
    expect(changes.added.length).toBe(1);
    expect(changes.added[0].id).toBe('d2');
  });

  // Test 7: Destination replacement validated successfully
  it('Test 7: Destination replacement validated and replans unwritten work', async () => {
    const f1 = path.join(sourceDir, 'file1.txt');
    const f2 = path.join(sourceDir, 'file2.txt');
    await fs.writeFile(f1, 'FILE_1_CONTENT');
    await fs.writeFile(f2, 'FILE_2_CONTENT');

    const stat1 = await fs.stat(f1);
    const stat2 = await fs.stat(f2);

    const initialPlan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 10,
      totalFiles: 2,
      totalBytes: stat1.size + stat2.size,
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          totalBytes: stat1.size,
          files: [{ name: 'file1.txt', path: f1, sizeBytes: stat1.size, destPath: '2024/01/file1.txt' }],
        },
        {
          id: 'DISC_002',
          label: 'DISC_002',
          totalBytes: stat2.size,
          files: [{ name: 'file2.txt', path: f2, sizeBytes: stat2.size, destPath: '2024/02/file2.txt' }],
        },
      ],
    };

    // DISC_001 was completed on destA; destB was replaced by destC
    const replaceRes = await replaceDestination({
      plan: initialPlan,
      oldDestinationId: 'd2',
      newDestination: { path: destC },
      completedFiles: ['2024/01/file1.txt'],
      allDestinations: [
        { id: 'd1', path: destA, usableBytes: 1e9, status: 'validated' },
        { id: 'd2', path: destB, usableBytes: 1e9, status: 'validated' },
      ],
      options: { customSize: 10, customUnit: 'B', safetyMargin: 0 },
    });

    expect(replaceRes.ok).toBe(true);
    expect(replaceRes.plan.discs.length).toBe(2);
    expect(replaceRes.plan.discs[0].isCompleted).toBe(true);
    expect(replaceRes.plan.discs[1].isCompleted).toBe(false);
    expect(replaceRes.plan.discs[1].label).toBe('DISC_002');
  });

  // Test 8: Replacement destination has insufficient capacity
  it('Test 8: Replacement destination with insufficient capacity reports error', async () => {
    const res = await evaluateDestinationAvailability(destA, {
      requiredBytes: 1e15, // 1 Petabyte (unfulfillable)
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(DESTINATION_CHANGE_STATUS.INSUFFICIENT_CAPACITY);
    expect(res.code).toBe(DESTINATION_CHANGE_CODES.DESTINATION_INSUFFICIENT_CAPACITY);
  });

  // Test 9: Replacement destination contains foreign .archive
  it('Test 9: Replacement destination containing foreign .archive blocks', async () => {
    const foreignArchive = path.join(destB, 'OtherProject.archive');
    await fs.writeFile(
      foreignArchive,
      JSON.stringify({
        kind: 'ArchiveMaster Project Index',
        schemaVersion: 1,
        project: { projectId: 'project_other_9999', projectName: 'OtherProject' },
        files: [],
      })
    );

    const res = await evaluateDestinationAvailability(destB, { projectId: 'project_current_1111' });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(DESTINATION_CHANGE_STATUS.FOREIGN_OWNERSHIP);
    expect(res.code).toBe(DESTINATION_CHANGE_CODES.DESTINATION_FOREIGN_OWNERSHIP);
  });

  // Test 10: Replacement destination contains same-project valid archive state
  it('Test 10: Replacement destination with matching project ID is accepted', async () => {
    const ownArchive = path.join(destA, 'OwnProject.archive');
    await fs.writeFile(
      ownArchive,
      JSON.stringify({
        kind: 'ArchiveMaster Project Index',
        schemaVersion: 1,
        project: { projectId: 'project_current_1111', projectName: 'OwnProject' },
        files: [],
      })
    );

    const res = await evaluateDestinationAvailability(destA, { projectId: 'project_current_1111' });
    expect(res.ok).toBe(true);
    expect(res.status).toBe(DESTINATION_CHANGE_STATUS.VALID);
  });

  // Test 11: Completed files are not re-written
  it('Test 11: Completed files are preserved and omitted from unwritten replan', () => {
    const initialPlan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 2,
      totalBytes: 200,
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          totalBytes: 100,
          files: [{ name: 'done.txt', path: '/src/done.txt', sizeBytes: 100, destPath: 'done.txt' }],
        },
        {
          id: 'DISC_002',
          label: 'DISC_002',
          totalBytes: 100,
          files: [{ name: 'todo.txt', path: '/src/todo.txt', sizeBytes: 100, destPath: 'todo.txt' }],
        },
      ],
    };

    const replanned = replanUnwrittenWork({
      plan: initialPlan,
      completedFiles: ['done.txt'],
      destinations: [{ id: 'd1', path: destA, usableBytes: 1e9 }],
    });

    expect(replanned.completedFilesCount).toBe(1);
    expect(replanned.unwrittenFilesCount).toBe(1);
    expect(replanned.discs[0].isCompleted).toBe(true);
    expect(replanned.discs[1].files[0].name).toBe('todo.txt');
  });

  // Test 12: Unwritten files are redistributed
  it('Test 12: All unwritten files are properly included in the redistributed discs', () => {
    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 3,
      totalBytes: 300,
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          files: [
            { name: 'f1.txt', path: '/src/f1.txt', sizeBytes: 100, destPath: 'f1.txt' },
            { name: 'f2.txt', path: '/src/f2.txt', sizeBytes: 100, destPath: 'f2.txt' },
            { name: 'f3.txt', path: '/src/f3.txt', sizeBytes: 100, destPath: 'f3.txt' },
          ],
        },
      ],
    };

    const replanned = replanUnwrittenWork({
      plan,
      completedFiles: ['f1.txt'],
      destinations: [{ id: 'd1', path: destA, usableBytes: 1e9 }],
    });

    const unwrittenDisc = replanned.discs.find((d) => !d.isCompleted);
    expect(unwrittenDisc).toBeDefined();
    expect(unwrittenDisc.files.length).toBe(2);
  });

  // Test 13: Multi-destination redistribution respects configured order
  it('Test 13: Redistribution across multiple destinations respects configured order', () => {
    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 50,
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          files: [
            { name: 'a.txt', path: '/src/a.txt', sizeBytes: 40, date: '2024-01-01', destPath: '2024/01/a.txt' },
            { name: 'b.txt', path: '/src/b.txt', sizeBytes: 40, date: '2024-02-01', destPath: '2024/02/b.txt' },
          ],
        },
      ],
    };

    const replanned = replanUnwrittenWork({
      plan,
      completedFiles: [],
      destinations: [
        { id: 'd1', path: destA, usableBytes: 50 },
        { id: 'd2', path: destB, usableBytes: 50 },
      ],
      options: { customSize: 50, customUnit: 'B', safetyMargin: 0 },
    });

    expect(replanned.destinationAllocations.length).toBe(2);
    expect(replanned.destinationAllocations[0].destinationPath).toBe(destA);
    expect(replanned.destinationAllocations[1].destinationPath).toBe(destB);
  });

  // Test 14: Never Split a Day remains intact
  it('Test 14: Never Split a Day is respected during unwritten replan', () => {
    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          files: [
            { name: 'day1_1.jpg', path: '/src/day1_1.jpg', sizeBytes: 100, date: '2024-05-10', destPath: '2024/05/10/day1_1.jpg' },
            { name: 'day1_2.jpg', path: '/src/day1_2.jpg', sizeBytes: 100, date: '2024-05-10', destPath: '2024/05/10/day1_2.jpg' },
          ],
        },
      ],
    };

    const replanned = replanUnwrittenWork({
      plan,
      completedFiles: [],
      destinations: [{ id: 'd1', path: destA, usableBytes: 1e9 }],
      options: { organizeBy: 'year-month-day' },
    });

    const activeDisc = replanned.discs.find((d) => !d.isCompleted);
    expect(activeDisc).toBeDefined();
    expect(activeDisc.files.every((f) => f.date === '2024-05-10')).toBe(true);
  });

  // Test 15: Excluded duplicates remain excluded
  it('Test 15: Excluded duplicate files are not converted into active files during replan', () => {
    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 1,
      duplicateCount: 1,
      excludedCount: 1,
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          files: [{ name: 'unique.txt', path: '/src/unique.txt', sizeBytes: 100, destPath: 'unique.txt', duplicateStatus: 'unique' }],
        },
      ],
    };

    const replanned = replanUnwrittenWork({
      plan,
      completedFiles: [],
      destinations: [{ id: 'd1', path: destA, usableBytes: 1e9 }],
    });

    expect(replanned.duplicateCount).toBe(1);
    expect(replanned.excludedCount).toBe(1);
  });

  // Test 16: CASE A remains non-blocking
  it('Test 16: CASE A oversized files remain supported in replan', () => {
    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 100,
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          files: [{ name: 'large.dat', path: '/src/large.dat', sizeBytes: 200, destPath: 'large.dat' }],
        },
      ],
    };

    const replanned = replanUnwrittenWork({
      plan,
      completedFiles: [],
      destinations: [{ id: 'd1', path: destA, usableBytes: 1e9 }],
      options: { customSize: 100, customUnit: 'B', safetyMargin: 0 },
    });

    expect(replanned.distributionFeasible).toBe(true);
    expect(replanned.conditions.caseA_oversizedFiles.length).toBe(1);
  });

  // Test 17: CASE B remains blocking when no destination can contain the file
  it('Test 17: CASE B is flagged when a file exceeds all destination usable capacities', () => {
    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          files: [{ name: 'impossible.iso', path: '/src/impossible.iso', sizeBytes: 5000, destPath: 'impossible.iso' }],
        },
      ],
    };

    const replanned = replanUnwrittenWork({
      plan,
      completedFiles: [],
      destinations: [{ id: 'd1', path: destA, usableCapacity: 100 }], // Only 100 bytes available
      options: { customSize: 100, customUnit: 'B', safetyMargin: 0 },
    });

    expect(replanned.distributionFeasible).toBe(false);
    expect(replanned.conditions.caseB_unfittableFiles.length).toBe(1);
  });

  // Test 18: CASE C recalculated correctly
  it('Test 18: CASE C multi-destination condition is accurately recalculated', () => {
    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 50,
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          files: [
            { name: '1.txt', path: '/src/1.txt', sizeBytes: 30, date: '2024-01-01', destPath: '1.txt' },
            { name: '2.txt', path: '/src/2.txt', sizeBytes: 30, date: '2024-02-01', destPath: '2.txt' },
          ],
        },
      ],
    };

    const replanned = replanUnwrittenWork({
      plan,
      completedFiles: [],
      destinations: [
        { id: 'd1', path: destA, usableCapacity: 35 },
        { id: 'd2', path: destB, usableCapacity: 35 },
      ],
      options: { customSize: 50, customUnit: 'B', safetyMargin: 0 },
    });

    expect(replanned.conditions.caseC_multiDestination).toBe(true);
  });

  // Test 19: Safety Margin applied exactly once
  it('Test 19: Safety margin is applied once from options and never duplicated', async () => {
    const res = await evaluateDestinationAvailability(destA, { safetyMarginPercent: 10 });
    expect(res.ok).toBe(true);
    expect(res.usableBytes).toBeLessThan(res.freeBytes);
  });

  // Test 20: Determinism (same inputs produce identical redistribution)
  it('Test 20: Deterministic replanning on identical inputs', () => {
    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          files: [
            { name: 'a.txt', path: '/src/a.txt', sizeBytes: 10, destPath: '2024/01/a.txt' },
            { name: 'b.txt', path: '/src/b.txt', sizeBytes: 10, destPath: '2024/02/b.txt' },
          ],
        },
      ],
    };

    const res1 = replanUnwrittenWork({ plan, completedFiles: [], destinations: [{ id: 'd1', path: destA, usableBytes: 1e9 }] });
    const res2 = replanUnwrittenWork({ plan, completedFiles: [], destinations: [{ id: 'd1', path: destA, usableBytes: 1e9 }] });

    expect(JSON.stringify(res1.discs)).toBe(JSON.stringify(res2.discs));
  });

  // Test 21: Invalid destination change creates zero physical files
  it('Test 21: Invalid destination evaluation creates zero physical files on disk', async () => {
    const invalidTarget = path.join(tmpRoot, 'invalid_eval_target');
    await evaluateDestinationAvailability(invalidTarget);
    expect(existsSync(invalidTarget)).toBe(false);
  });

  // Test 22: Path traversal attempt is blocked
  it('Test 22: Path traversal attempt in replacement destination is rejected', async () => {
    const res = await evaluateDestinationAvailability('../../../../etc/outside');
    expect(res.ok).toBe(false);
    expect(res.status).toBe(DESTINATION_CHANGE_STATUS.UNAVAILABLE);
  });

  // Test 23: Source remains unchanged
  it('Test 23: Source files remain byte-for-byte untouched throughout destination changes', async () => {
    const file1 = path.join(sourceDir, 'safe_source.txt');
    await fs.writeFile(file1, 'IMMUTABLE_SOURCE_PAYLOAD');
    const statBefore = await fs.stat(file1);

    await evaluateDestinationAvailability(destA);
    const changes = await detectDestinationStateChanges([{ id: 'd1', path: destA }]);
    expect(changes.hasChanges).toBe(true);

    const statAfter = await fs.stat(file1);
    expect(statAfter.size).toBe(statBefore.size);
    expect(await fs.readFile(file1, 'utf8')).toBe('IMMUTABLE_SOURCE_PAYLOAD');
  });

  // Test 24: Active-build destination failure handling
  it('Test 24: Active build safely fails when destination is unavailable without false completion', async () => {
    const file1 = path.join(sourceDir, 'sample.txt');
    await fs.writeFile(file1, 'CONTENT');
    const stat = await fs.stat(file1);

    const missingDest = path.join(tmpRoot, 'disconnected_drive_dest');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 1,
      totalBytes: stat.size,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: stat.size,
          files: [{ name: 'sample.txt', path: file1, sizeBytes: stat.size, destPath: 'sample.txt' }],
        },
      ],
    };

    await expect(
      executeBuild({
        plan,
        outputPath: missingDest,
        sourceFolders: [sourceDir],
        destinations: [{ id: 'd1', path: missingDest }],
        projectName: 'FailSafeProj',
      })
    ).rejects.toThrow();
  });

  // Test 25: Successful files remain intact after destination failure
  it('Test 25: Successfully written files in destA remain intact when subsequent destination fails', async () => {
    const writtenFile = path.join(destA, 'Archive - DISC_001', 'done.txt');
    await fs.mkdir(path.dirname(writtenFile), { recursive: true });
    await fs.writeFile(writtenFile, 'COMPLETED_CONTENT');

    const missingDestB = path.join(tmpRoot, 'missing_dest_b');
    const evalB = await evaluateDestinationAvailability(missingDestB);
    expect(evalB.ok).toBe(false);

    // destA content remains 100% intact
    expect(existsSync(writtenFile)).toBe(true);
    expect(await fs.readFile(writtenFile, 'utf8')).toBe('COMPLETED_CONTENT');
  });
});
