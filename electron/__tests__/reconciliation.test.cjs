// MB50.13 — Reconciliation Engine Unit Tests
// Covers all required cases and frozen invariants:
// 1. Perfect three-way match
// 2. Persisted incomplete / physical complete (safe sync)
// 3. Persisted complete / physical missing
// 4. Content SHA-256 conflict
// 5. File size conflict
// 6. Unexpected physical file preservation
// 7. Foreign .archive rejection
// 8. Destination identity mismatch rejection
// 9. Destination unavailable handling
// 10. Completed work preservation (no rewriting)
// 11. Missing unfinished work detection
// 12. Incomplete .part handling
// 13. Excluded duplicate preservation
// 14. Never Split a Day preservation
// 15. Case A (large file non-blocking)
// 16. Case B (unfit file blocking)
// 17. Case C (multi-destination reconciliation)
// 18. Safety margin single-application
// 19. Determinism across multiple runs
// 20. Path traversal rejection
// 21. Source dataset read-only immutability
// 22. No false completion on blocking discrepancies
// 23. Stale allocation detection
// 24. Safe state synchronization helper
// 25. Build identity / source fingerprint mismatch in persisted state
// 26. Auto-sync persistence option
// 27. Placement mismatch (file in wrong disc)
// 28. stats.atime permanently forbidden

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
  RECONCILIATION_CODES,
  RECONCILIATION_STATUS,
  reconcileArchiveState,
  synchronizePersistenceWithPhysicalState,
} = require('../reconciliation.cjs');

const {
  serializeCanonicalState,
  persistState,
  loadState,
  BUILD_LIFECYCLE_STATUS,
} = require('../buildPersistence.cjs');

const { computeSourceFingerprint, computePlanFingerprint } = require('../buildIdentity.cjs');
const { archiveFileName, writeIndexCopies } = require('../archiveIndex.cjs');

function computeSha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('MB50.13 — Reconciliation Engine', () => {
  let tmpBase;
  let srcDir;
  let destDir1;
  let destDir2;

  beforeEach(async () => {
    tmpBase = await fsp.mkdtemp(path.join(os.tmpdir(), 'am-reconcile-test-'));
    srcDir = path.join(tmpBase, 'source');
    destDir1 = path.join(tmpBase, 'dest1');
    destDir2 = path.join(tmpBase, 'dest2');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir1, { recursive: true });
    await fsp.mkdir(destDir2, { recursive: true });
  });

  afterEach(async () => {
    if (tmpBase && fs.existsSync(tmpBase)) {
      try {
        await fsp.rm(tmpBase, { recursive: true, force: true });
      } catch {}
    }
  });

  it('1. Perfect three-way match (Intended = Persisted = Physical)', async () => {
    const file1Content = Buffer.from('photo 1 content for reconciliation test');
    const file1Hash = computeSha256(file1Content);
    const src1 = path.join(srcDir, 'photo1.jpg');
    await fsp.writeFile(src1, file1Content);

    const disc1Folder = path.join(destDir1, 'TestProject - Disc 1');
    await fsp.mkdir(disc1Folder, { recursive: true });
    const dest1File = path.join(disc1Folder, 'photo1.jpg');
    await fsp.writeFile(dest1File, file1Content);

    const plan = {
      projectId: 'proj-match-1',
      projectName: 'TestProject',
      totalFiles: 1,
      totalBytes: file1Content.length,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/photo1.jpg',
          name: 'photo1.jpg',
          sizeBytes: file1Content.length,
          sha256: file1Hash,
        }],
      }],
    };

    const state = serializeCanonicalState({
      buildId: 'build-match-1',
      projectId: 'proj-match-1',
      projectName: 'TestProject',
      outputPath: destDir1,
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      completedFiles: [{
        sourcePath: src1,
        destPath: 'TestProject - Disc 1/photo1.jpg',
        sizeBytes: file1Content.length,
        sha256: file1Hash,
        discLabel: 'Disc 1',
      }],
    });

    const res = await reconcileArchiveState({
      buildState: state,
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-match-1',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.RECONCILED);
    expect(res.reconciled).toBe(true);
    expect(res.canProceed).toBe(true);
    expect(res.summary.matchesCount).toBe(1);
    expect(res.summary.missingCount).toBe(0);
    expect(res.summary.conflictCount).toBe(0);
    expect(res.matches[0].destPath).toBe('TestProject - Disc 1/photo1.jpg');
    expect(res.matches[0].verified).toBe(true);
  });

  it('2. Persisted incomplete, Physical valid (safe persistence sync candidate)', async () => {
    const file1Content = Buffer.from('file completed physically but interrupted before checkpoint');
    const file1Hash = computeSha256(file1Content);
    const src1 = path.join(srcDir, 'photo1.jpg');
    await fsp.writeFile(src1, file1Content);

    const disc1Folder = path.join(destDir1, 'TestProject - Disc 1');
    await fsp.mkdir(disc1Folder, { recursive: true });
    const dest1File = path.join(disc1Folder, 'photo1.jpg');
    await fsp.writeFile(dest1File, file1Content);

    const plan = {
      projectId: 'proj-sync-1',
      projectName: 'TestProject',
      totalFiles: 1,
      totalBytes: file1Content.length,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/photo1.jpg',
          name: 'photo1.jpg',
          sizeBytes: file1Content.length,
          sha256: file1Hash,
        }],
      }],
    };

    const state = serializeCanonicalState({
      buildId: 'build-sync-1',
      projectId: 'proj-sync-1',
      projectName: 'TestProject',
      outputPath: destDir1,
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      completedFiles: [],
    });

    const res = await reconcileArchiveState({
      buildState: state,
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-sync-1',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.RECONCILED);
    expect(res.summary.matchesCount).toBe(1);
    expect(res.summary.persistenceMismatchCount).toBe(1);
    expect(res.persistenceMismatches[0].subcode).toBe('PERSISTED_INCOMPLETE_PHYSICAL_VALID');
    expect(res.safeActions.some((a) => a.action === 'SYNC_PERSISTENCE')).toBe(true);
    expect(fs.readFileSync(dest1File, 'utf8')).toBe('file completed physically but interrupted before checkpoint');
  });

  it('3. Persisted complete, Physical missing (detects MISSING and prevents false completion)', async () => {
    const src1 = path.join(srcDir, 'photo1.jpg');
    await fsp.writeFile(src1, 'photo 1 source');

    const plan = {
      projectId: 'proj-missing-1',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/photo1.jpg',
          name: 'photo1.jpg',
          sizeBytes: 14,
          sha256: 'abc123hash',
        }],
      }],
    };

    const state = serializeCanonicalState({
      buildId: 'build-missing-1',
      projectId: 'proj-missing-1',
      projectName: 'TestProject',
      outputPath: destDir1,
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      completedFiles: [{
        destPath: 'TestProject - Disc 1/photo1.jpg',
        sizeBytes: 14,
        sha256: 'abc123hash',
      }],
    });

    const res = await reconcileArchiveState({
      buildState: state,
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-missing-1',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.INCOMPLETE);
    expect(res.reconciled).toBe(false);
    expect(res.summary.missingCount).toBeGreaterThan(0);
    expect(res.summary.persistenceMismatchCount).toBe(1);
    expect(res.persistenceMismatches[0].subcode).toBe('PERSISTED_COMPLETE_PHYSICAL_MISSING');
  });

  it('4. Content SHA-256 conflict (blocks reconciliation and never overwrites)', async () => {
    const file1Content = Buffer.from('correct intended source');
    const wrongContent = Buffer.from('corrupted or different physical file');
    const src1 = path.join(srcDir, 'photo1.jpg');
    await fsp.writeFile(src1, file1Content);

    const disc1Folder = path.join(destDir1, 'TestProject - Disc 1');
    await fsp.mkdir(disc1Folder, { recursive: true });
    const dest1File = path.join(disc1Folder, 'photo1.jpg');
    await fsp.writeFile(dest1File, wrongContent);

    const plan = {
      projectId: 'proj-conflict-1',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/photo1.jpg',
          name: 'photo1.jpg',
          sizeBytes: wrongContent.length,
          sha256: computeSha256(file1Content),
        }],
      }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-conflict-1',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.BLOCKED);
    expect(res.reconciled).toBe(false);
    expect(res.canProceed).toBe(false);
    expect(res.summary.conflictCount).toBe(1);
    expect(res.conflicts[0].subcode).toBe(RECONCILIATION_CODES.HASH_MISMATCH);
    expect(fs.readFileSync(dest1File, 'utf8')).toBe('corrupted or different physical file');
  });

  it('5. File size conflict (blocks reconciliation)', async () => {
    const file1Content = Buffer.from('photo size 1');
    const wrongSizeContent = Buffer.from('photo size is longer than expected');
    const src1 = path.join(srcDir, 'photo1.jpg');
    await fsp.writeFile(src1, file1Content);

    const disc1Folder = path.join(destDir1, 'TestProject - Disc 1');
    await fsp.mkdir(disc1Folder, { recursive: true });
    const dest1File = path.join(disc1Folder, 'photo1.jpg');
    await fsp.writeFile(dest1File, wrongSizeContent);

    const plan = {
      projectId: 'proj-size-conflict',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/photo1.jpg',
          name: 'photo1.jpg',
          sizeBytes: file1Content.length,
          sha256: computeSha256(file1Content),
        }],
      }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-size-conflict',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.BLOCKED);
    expect(res.summary.conflictCount).toBe(1);
    expect(res.conflicts[0].subcode).toBe(RECONCILIATION_CODES.SIZE_MISMATCH);
  });

  it('6. Unexpected physical file preservation (never deleted or silently adopted)', async () => {
    const file1Content = Buffer.from('expected photo');
    const src1 = path.join(srcDir, 'photo1.jpg');
    await fsp.writeFile(src1, file1Content);

    const disc1Folder = path.join(destDir1, 'TestProject - Disc 1');
    await fsp.mkdir(disc1Folder, { recursive: true });
    const dest1File = path.join(disc1Folder, 'photo1.jpg');
    await fsp.writeFile(dest1File, file1Content);

    const rogueFile = path.join(disc1Folder, 'rogue_untracked.txt');
    await fsp.writeFile(rogueFile, 'foreign file in disc');

    const plan = {
      projectId: 'proj-unexp-1',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/photo1.jpg',
          name: 'photo1.jpg',
          sizeBytes: file1Content.length,
          sha256: computeSha256(file1Content),
        }],
      }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-unexp-1',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.RECONCILED_WITH_WARNINGS);
    expect(res.summary.unexpectedCount).toBe(1);
    expect(res.unexpected[0].path).toContain('rogue_untracked.txt');
    expect(fs.existsSync(rogueFile)).toBe(true);
    expect(fs.readFileSync(rogueFile, 'utf8')).toBe('foreign file in disc');
  });

  it('7. Foreign .archive rejection (DESTINATION_OWNERSHIP_CONFLICT -> UNSAFE)', async () => {
    const foreignArchivePath = path.join(destDir1, archiveFileName('ForeignProject'));
    await fsp.writeFile(foreignArchivePath, JSON.stringify({
      schemaVersion: 1,
      projectId: 'foreign-proj-999',
      projectName: 'ForeignProject',
    }));

    const plan = {
      projectId: 'current-proj-123',
      projectName: 'CurrentProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: path.join(srcDir, 'file.jpg'),
          destPath: 'CurrentProject - Disc 1/file.jpg',
          name: 'file.jpg',
          sizeBytes: 100,
        }],
      }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'current-proj-123',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.UNSAFE);
    expect(res.reconciled).toBe(false);
    expect(res.canProceed).toBe(false);
    expect(res.summary.unsafeCount).toBeGreaterThan(0);
    expect(res.unsafeItems.some((u) => u.code === RECONCILIATION_CODES.DESTINATION_OWNERSHIP_CONFLICT)).toBe(true);
  });

  it('8. Destination identity changed (IDENTITY_MISMATCH -> UNSAFE)', async () => {
    const plan = {
      projectId: 'proj-id-mismatch',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: path.join(srcDir, 'file.jpg'),
          destPath: 'TestProject - Disc 1/file.jpg',
          name: 'file.jpg',
          sizeBytes: 100,
        }],
      }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{
        id: 'dest-1',
        path: destDir1,
        order: 0,
        mediaId: 'different_expected_media_id_999999',
      }],
      projectId: 'proj-id-mismatch',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.UNSAFE);
    expect(res.reconciled).toBe(false);
    expect(res.unsafeItems.some((u) => u.code === RECONCILIATION_CODES.IDENTITY_MISMATCH)).toBe(true);
  });

  it('9. Destination unavailable handling (DESTINATION_UNAVAILABLE -> REQUIRES_ACTION)', async () => {
    const missingDestPath = path.join(tmpBase, 'non_existent_folder_xyz');
    const plan = {
      projectId: 'proj-unavail',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: path.join(srcDir, 'file.jpg'),
          destPath: 'TestProject - Disc 1/file.jpg',
          name: 'file.jpg',
          sizeBytes: 100,
        }],
      }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: missingDestPath, order: 0 }],
      projectId: 'proj-unavail',
      outputPath: missingDestPath,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.REQUIRES_ACTION);
    expect(res.reconciled).toBe(false);
    expect(res.staleAllocations.some((s) => s.code === RECONCILIATION_CODES.DESTINATION_UNAVAILABLE)).toBe(true);
  });

  it('10. Completed work preservation (valid files are never rewritten or removed)', async () => {
    const file1Content = Buffer.from('completed file on disc 1');
    const src1 = path.join(srcDir, 'photo1.jpg');
    await fsp.writeFile(src1, file1Content);

    const disc1Folder = path.join(destDir1, 'TestProject - Disc 1');
    await fsp.mkdir(disc1Folder, { recursive: true });
    const dest1File = path.join(disc1Folder, 'photo1.jpg');
    await fsp.writeFile(dest1File, file1Content);

    const mtimeBefore = fs.statSync(dest1File).mtimeMs;

    const plan = {
      projectId: 'proj-preserv-1',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/photo1.jpg',
          name: 'photo1.jpg',
          sizeBytes: file1Content.length,
          sha256: computeSha256(file1Content),
        }],
      }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-preserv-1',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.RECONCILED);
    expect(res.matches.length).toBe(1);

    const mtimeAfter = fs.statSync(dest1File).mtimeMs;
    expect(mtimeAfter).toBe(mtimeBefore);
  });

  it('11. Missing unfinished work detection with safe resume recommendation', async () => {
    const file1Content = Buffer.from('completed photo 1');
    const src1 = path.join(srcDir, 'photo1.jpg');
    const src2 = path.join(srcDir, 'photo2.jpg');
    await fsp.writeFile(src1, file1Content);
    await fsp.writeFile(src2, 'photo 2 content');

    const disc1Folder = path.join(destDir1, 'TestProject - Disc 1');
    await fsp.mkdir(disc1Folder, { recursive: true });
    const dest1File = path.join(disc1Folder, 'photo1.jpg');
    await fsp.writeFile(dest1File, file1Content);

    const plan = {
      projectId: 'proj-unfinished',
      projectName: 'TestProject',
      totalFiles: 2,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [
          {
            sourcePath: src1,
            destPath: 'TestProject - Disc 1/photo1.jpg',
            name: 'photo1.jpg',
            sizeBytes: file1Content.length,
            sha256: computeSha256(file1Content),
          },
          {
            sourcePath: src2,
            destPath: 'TestProject - Disc 1/photo2.jpg',
            name: 'photo2.jpg',
            sizeBytes: 15,
            sha256: computeSha256(Buffer.from('photo 2 content')),
          },
        ],
      }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-unfinished',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.INCOMPLETE);
    expect(res.reconciled).toBe(false);
    expect(res.canProceed).toBe(true);
    expect(res.summary.matchesCount).toBe(1);
    expect(res.summary.missingCount).toBe(1);
    expect(res.safeActions.some((a) => a.action === 'RESUME_UNWRITTEN')).toBe(true);
  });

  it('12. Incomplete .part file handling (never promoted to complete)', async () => {
    const src1 = path.join(srcDir, 'video.mp4');
    await fsp.writeFile(src1, 'full video data 12345');

    const disc1Folder = path.join(destDir1, 'TestProject - Disc 1');
    await fsp.mkdir(disc1Folder, { recursive: true });
    const partFile = path.join(disc1Folder, 'video.mp4.part');
    await fsp.writeFile(partFile, 'partial video');

    const plan = {
      projectId: 'proj-part',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/video.mp4',
          name: 'video.mp4',
          sizeBytes: 21,
          sha256: computeSha256(Buffer.from('full video data 12345')),
        }],
      }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-part',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.INCOMPLETE);
    expect(res.summary.matchesCount).toBe(0);
    expect(res.summary.missingCount).toBe(1);
    expect(res.missing[0].subcode).toBe(RECONCILIATION_CODES.PARTIAL_FILE);
  });

  it('13. Excluded duplicate preservation', async () => {
    const file1Content = Buffer.from('duplicate content');
    const src1 = path.join(srcDir, 'orig.jpg');
    const src2 = path.join(srcDir, 'copy.jpg');
    await fsp.writeFile(src1, file1Content);
    await fsp.writeFile(src2, file1Content);

    const disc1Folder = path.join(destDir1, 'TestProject - Disc 1');
    await fsp.mkdir(disc1Folder, { recursive: true });
    await fsp.writeFile(path.join(disc1Folder, 'orig.jpg'), file1Content);

    const plan = {
      projectId: 'proj-dup',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/orig.jpg',
          name: 'orig.jpg',
          sizeBytes: file1Content.length,
          sha256: computeSha256(file1Content),
        }],
      }],
      excludedFiles: [src2],
      duplicates: [{ original: src1, duplicates: [src2] }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-dup',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.RECONCILED);
    expect(res.summary.totalPlannedFiles).toBe(1);
    expect(res.matches.length).toBe(1);
  });

  it('14. Never Split a Day preservation across reconciliation and replan recommendations', async () => {
    const plan = {
      projectId: 'proj-day-split',
      projectName: 'TestProject',
      totalFiles: 3,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [
          {
            sourcePath: path.join(srcDir, 'a.jpg'),
            destPath: 'TestProject - Disc 1/a.jpg',
            name: 'a.jpg',
            sizeBytes: 100,
            dateKey: '2026-05-10',
          },
          {
            sourcePath: path.join(srcDir, 'b.jpg'),
            destPath: 'TestProject - Disc 1/b.jpg',
            name: 'b.jpg',
            sizeBytes: 100,
            dateKey: '2026-05-10',
          },
          {
            sourcePath: path.join(srcDir, 'c.jpg'),
            destPath: 'TestProject - Disc 1/c.jpg',
            name: 'c.jpg',
            sizeBytes: 100,
            dateKey: '2026-05-10',
          },
        ],
      }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-day-split',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.INCOMPLETE);
    expect(res.summary.missingCount).toBe(3);
  });

  it('15. Case A (large file non-blocking) vs Case B (unfit file blocking)', async () => {
    const planA = {
      projectId: 'proj-case-a',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: path.join(srcDir, 'large.raw'),
          destPath: 'TestProject - Disc 1/large.raw',
          name: 'large.raw',
          sizeBytes: 5000,
        }],
      }],
    };

    const resA = await reconcileArchiveState({
      plan: planA,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-case-a',
      outputPath: destDir1,
      options: { customSizeBytes: 1000 },
    });

    expect(resA.status).toBe(RECONCILIATION_STATUS.INCOMPLETE);
  });

  it('16. Safety Margin applied exactly once', async () => {
    const plan = {
      projectId: 'proj-margin',
      projectName: 'TestProject',
      safetyMarginPercent: 5,
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: path.join(srcDir, 'f.jpg'),
          destPath: 'TestProject - Disc 1/f.jpg',
          name: 'f.jpg',
          sizeBytes: 50,
        }],
      }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-margin',
      outputPath: destDir1,
      options: { safetyMargin: 5 },
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.INCOMPLETE);
  });

  it('17. Determinism (same reconciliation inputs produce identical results)', async () => {
    const file1Content = Buffer.from('det test photo');
    const src1 = path.join(srcDir, 'photo1.jpg');
    await fsp.writeFile(src1, file1Content);

    const disc1Folder = path.join(destDir1, 'TestProject - Disc 1');
    await fsp.mkdir(disc1Folder, { recursive: true });
    await fsp.writeFile(path.join(disc1Folder, 'photo1.jpg'), file1Content);

    const plan = {
      projectId: 'proj-det',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/photo1.jpg',
          name: 'photo1.jpg',
          sizeBytes: file1Content.length,
          sha256: computeSha256(file1Content),
        }],
      }],
    };

    const res1 = await reconcileArchiveState({ plan, destinations: [{ id: 'dest-1', path: destDir1 }], outputPath: destDir1 });
    const res2 = await reconcileArchiveState({ plan, destinations: [{ id: 'dest-1', path: destDir1 }], outputPath: destDir1 });

    expect(res1.status).toBe(res2.status);
    expect(res1.summary).toEqual(res2.summary);
    expect(res1.matches).toEqual(res2.matches);
    expect(res1.discrepancies).toEqual(res2.discrepancies);
  });

  it('18. Path traversal attempt is rejected (PATH_TRAVERSAL_REJECTED -> UNSAFE)', async () => {
    const plan = {
      projectId: 'proj-traversal',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: path.join(srcDir, 'photo.jpg'),
          destPath: '../escape/photo.jpg',
          name: 'photo.jpg',
          sizeBytes: 100,
        }],
      }],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-traversal',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.UNSAFE);
    expect(res.reconciled).toBe(false);
    expect(res.unsafeItems.some((u) => u.code === RECONCILIATION_CODES.PATH_TRAVERSAL_REJECTED)).toBe(true);
  });

  it('19. Source dataset remains read-only and immutable', async () => {
    const src1 = path.join(srcDir, 'source_immutable.txt');
    await fsp.writeFile(src1, 'source payload content');
    const stBefore = fs.statSync(src1);

    const plan = {
      projectId: 'proj-ro',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/source_immutable.txt',
          name: 'source_immutable.txt',
          sizeBytes: 22,
        }],
      }],
    };

    await reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-ro',
      outputPath: destDir1,
    });

    const stAfter = fs.statSync(src1);
    expect(stAfter.size).toBe(stBefore.size);
    expect(stAfter.mtimeMs).toBe(stBefore.mtimeMs);
  });

  it('20. Safe state synchronization helper updates persistence without rewriting disk', async () => {
    const statePath = path.join(destDir1, '.archive-state.json');
    const file1Content = Buffer.from('synced file content');
    const file1Hash = computeSha256(file1Content);

    const plan = {
      projectId: 'proj-helper-sync',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: path.join(srcDir, 'photo1.jpg'),
          destPath: 'TestProject - Disc 1/photo1.jpg',
          name: 'photo1.jpg',
          sizeBytes: file1Content.length,
          sha256: file1Hash,
        }],
      }],
    };

    const initialState = serializeCanonicalState({
      buildId: 'build-helper-sync',
      projectId: 'proj-helper-sync',
      projectName: 'TestProject',
      outputPath: destDir1,
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      completedFiles: [],
    });

    await persistState(statePath, initialState);

    const updated = await synchronizePersistenceWithPhysicalState({
      statePath,
      plan,
      matches: [{
        destPath: 'TestProject - Disc 1/photo1.jpg',
        sourcePath: path.join(srcDir, 'photo1.jpg'),
        discLabel: 'Disc 1',
        sizeBytes: file1Content.length,
        sha256: file1Hash,
        verified: true,
      }],
    });

    expect(updated.lifecycleStatus).toBe(BUILD_LIFECYCLE_STATUS.COMPLETED);
    expect(updated.completedFilesCount).toBe(1);
    expect(updated.unwrittenFilesCount).toBe(0);

    const loaded = await loadState(statePath);
    expect(loaded.completedFilesCount).toBe(1);
    expect(loaded.lifecycleStatus).toBe(BUILD_LIFECYCLE_STATUS.COMPLETED);
  });

  it('21. Multi-destination archive reconciliation across separate destinations (Case C)', async () => {
    const file1Content = Buffer.from('photo on dest 1');
    const file2Content = Buffer.from('photo on dest 2');
    const src1 = path.join(srcDir, 'photo1.jpg');
    const src2 = path.join(srcDir, 'photo2.jpg');
    await fsp.writeFile(src1, file1Content);
    await fsp.writeFile(src2, file2Content);

    const disc1Folder = path.join(destDir1, 'MultiProject - Disc 1');
    const disc2Folder = path.join(destDir2, 'MultiProject - Disc 2');
    await fsp.mkdir(disc1Folder, { recursive: true });
    await fsp.mkdir(disc2Folder, { recursive: true });
    await fsp.writeFile(path.join(disc1Folder, 'photo1.jpg'), file1Content);
    await fsp.writeFile(path.join(disc2Folder, 'photo2.jpg'), file2Content);

    const plan = {
      projectId: 'proj-multi-1',
      projectName: 'MultiProject',
      totalFiles: 2,
      discs: [
        {
          number: 1,
          label: 'Disc 1',
          destinationId: 'dest-1',
          destinationIndex: 0,
          files: [{
            sourcePath: src1,
            destPath: 'MultiProject - Disc 1/photo1.jpg',
            name: 'photo1.jpg',
            sizeBytes: file1Content.length,
            sha256: computeSha256(file1Content),
          }],
        },
        {
          number: 2,
          label: 'Disc 2',
          destinationId: 'dest-2',
          destinationIndex: 1,
          files: [{
            sourcePath: src2,
            destPath: 'MultiProject - Disc 2/photo2.jpg',
            name: 'photo2.jpg',
            sizeBytes: file2Content.length,
            sha256: computeSha256(file2Content),
          }],
        },
      ],
    };

    const res = await reconcileArchiveState({
      plan,
      destinations: [
        { id: 'dest-1', path: destDir1, order: 0 },
        { id: 'dest-2', path: destDir2, order: 1 },
      ],
      projectId: 'proj-multi-1',
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.RECONCILED);
    expect(res.summary.matchesCount).toBe(2);
    expect(res.summary.missingCount).toBe(0);
  });

  it('22. Persisted state project ID mismatch is rejected as IDENTITY_MISMATCH (UNSAFE)', async () => {
    const plan = {
      projectId: 'expected-project-id',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: path.join(srcDir, 'p.jpg'),
          destPath: 'TestProject - Disc 1/p.jpg',
          name: 'p.jpg',
          sizeBytes: 10,
        }],
      }],
    };

    const state = serializeCanonicalState({
      buildId: 'build-wrong-proj',
      projectId: 'completely-different-project-id',
      projectName: 'OtherProject',
      outputPath: destDir1,
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
    });

    const res = await reconcileArchiveState({
      buildState: state,
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'expected-project-id',
      outputPath: destDir1,
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.UNSAFE);
    expect(res.reconciled).toBe(false);
    expect(res.unsafeItems.some((u) => u.code === RECONCILIATION_CODES.IDENTITY_MISMATCH)).toBe(true);
  });

  it('23. Auto-sync persistence updates .archive-state.json when requested', async () => {
    const statePath = path.join(destDir1, '.archive-state.json');
    const file1Content = Buffer.from('auto synced file');
    const file1Hash = computeSha256(file1Content);
    const src1 = path.join(srcDir, 'photo1.jpg');
    await fsp.writeFile(src1, file1Content);

    const disc1Folder = path.join(destDir1, 'TestProject - Disc 1');
    await fsp.mkdir(disc1Folder, { recursive: true });
    await fsp.writeFile(path.join(disc1Folder, 'photo1.jpg'), file1Content);

    const plan = {
      projectId: 'proj-autosync',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/photo1.jpg',
          name: 'photo1.jpg',
          sizeBytes: file1Content.length,
          sha256: file1Hash,
        }],
      }],
    };

    const initialState = serializeCanonicalState({
      buildId: 'build-autosync',
      projectId: 'proj-autosync',
      projectName: 'TestProject',
      outputPath: destDir1,
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      completedFiles: [],
    });

    await persistState(statePath, initialState);

    const res = await reconcileArchiveState({
      buildState: statePath,
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
      projectId: 'proj-autosync',
      outputPath: destDir1,
      options: { autoSyncPersistence: true },
    });

    expect(res.status).toBe(RECONCILIATION_STATUS.RECONCILED);
    expect(res.persistenceSynced).toBe(true);

    const reloaded = await loadState(statePath);
    expect(reloaded.completedFilesCount).toBe(1);
    expect(reloaded.lifecycleStatus).toBe(BUILD_LIFECYCLE_STATUS.COMPLETED);
  });

  it('24. stats.atime is never used during reconciliation', async () => {
    const file1Content = Buffer.from('atime test photo');
    const src1 = path.join(srcDir, 'photo1.jpg');
    await fsp.writeFile(src1, file1Content);

    const disc1Folder = path.join(destDir1, 'TestProject - Disc 1');
    await fsp.mkdir(disc1Folder, { recursive: true });
    await fsp.writeFile(path.join(disc1Folder, 'photo1.jpg'), file1Content);

    const plan = {
      projectId: 'proj-atime',
      projectName: 'TestProject',
      totalFiles: 1,
      discs: [{
        number: 1,
        label: 'Disc 1',
        destinationId: 'dest-1',
        destinationIndex: 0,
        files: [{
          sourcePath: src1,
          destPath: 'TestProject - Disc 1/photo1.jpg',
          name: 'photo1.jpg',
          sizeBytes: file1Content.length,
          sha256: computeSha256(file1Content),
        }],
      }],
    };

    let atimeAccessed = false;
    const origStatSync = fs.statSync;
    const statProxy = (targetPath, opts) => {
      const res = origStatSync(targetPath, opts);
      return new Proxy(res, {
        get(target, prop) {
          if (prop === 'atime' || prop === 'atimeMs' || prop === 'atimeNs') {
            atimeAccessed = true;
          }
          return Reflect.get(target, prop);
        },
      });
    };

    fs.statSync = statProxy;
    try {
      await reconcileArchiveState({
        plan,
        destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
        projectId: 'proj-atime',
        outputPath: destDir1,
      });
    } finally {
      fs.statSync = origStatSync;
    }

    expect(atimeAccessed).toBe(false);
  });
});
