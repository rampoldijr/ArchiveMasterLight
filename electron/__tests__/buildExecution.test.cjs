// MB50.09 — Physical Build Execution & Media Writing Unit Tests
const fs = require('fs/promises');
const { existsSync } = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
  executeBuild,
  copyFileAtomically,
  computeSha256,
  BUILD_ERROR_CODES,
} = require('../buildExecution.cjs');

function computeHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('MB50.09 — Physical Build Execution Engine', () => {
  let tmpRoot;
  let sourceDir;
  let destDir1;
  let destDir2;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am5-build-test-'));
    sourceDir = path.join(tmpRoot, 'source');
    destDir1 = path.join(tmpRoot, 'dest1');
    destDir2 = path.join(tmpRoot, 'dest2');
    await fs.mkdir(sourceDir, { recursive: true });
    await fs.mkdir(destDir1, { recursive: true });
    await fs.mkdir(destDir2, { recursive: true });
  });

  afterEach(async () => {
    try {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  it('E2E-01 / Basic: copies planned files to expected destination with exact path structure', async () => {
    const file1 = path.join(sourceDir, 'photo1.jpg');
    const file2 = path.join(sourceDir, 'doc1.pdf');
    await fs.writeFile(file1, 'PHOTO_CONTENT_1');
    await fs.writeFile(file2, 'DOC_CONTENT_2');

    const stat1 = await fs.stat(file1);
    const stat2 = await fs.stat(file2);
    const hash1 = computeHash('PHOTO_CONTENT_1');
    const hash2 = computeHash('DOC_CONTENT_2');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      safetyMarginPercent: 5,
      totalFiles: 2,
      totalBytes: stat1.size + stat2.size,
      duplicateCount: 0,
      excludedCount: 0,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: stat1.size + stat2.size,
          files: [
            {
              name: 'photo1.jpg',
              path: file1,
              sizeBytes: stat1.size,
              destPath: '2024/05/10/photo1.jpg',
              sha256: hash1,
              date: '2024-05-10',
            },
            {
              name: 'doc1.pdf',
              path: file2,
              sizeBytes: stat2.size,
              destPath: '2024/05/11/doc1.pdf',
              sha256: hash2,
              date: '2024-05-11',
            },
          ],
        },
      ],
    };

    const result = await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destDir1 }],
      projectName: 'TestArchive',
      options: { verifyAfterCopy: true },
    });

    expect(result.success).toBe(true);
    expect(result.filesCopied).toBe(2);
    expect(result.errors.length).toBe(0);

    const written1 = path.join(destDir1, 'TestArchive - DISC_001', '2024', '05', '10', 'photo1.jpg');
    const written2 = path.join(destDir1, 'TestArchive - DISC_001', '2024', '05', '11', 'doc1.pdf');

    expect(existsSync(written1)).toBe(true);
    expect(existsSync(written2)).toBe(true);
    expect(await fs.readFile(written1, 'utf8')).toBe('PHOTO_CONTENT_1');
    expect(await fs.readFile(written2, 'utf8')).toBe('DOC_CONTENT_2');
  });

  it('Safety / Read-Only Source: source files remain 100% untouched', async () => {
    const file1 = path.join(sourceDir, 'original.jpg');
    await fs.writeFile(file1, 'ORIGINAL_DATA');
    const statBefore = await fs.stat(file1);

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      safetyMarginPercent: 5,
      totalFiles: 1,
      totalBytes: statBefore.size,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: statBefore.size,
          files: [
            {
              name: 'original.jpg',
              path: file1,
              sizeBytes: statBefore.size,
              destPath: '2024/01/01/original.jpg',
              sha256: computeHash('ORIGINAL_DATA'),
            },
          ],
        },
      ],
    };

    await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destDir1 }],
      projectName: 'ReadOnlyTest',
    });

    expect(existsSync(file1)).toBe(true);
    const statAfter = await fs.stat(file1);
    expect(statAfter.size).toBe(statBefore.size);
    expect(await fs.readFile(file1, 'utf8')).toBe('ORIGINAL_DATA');
  });

  it('MB50.08 Gate: blocks build when pre-build validation fails', async () => {
    const nonExistentSource = path.join(tmpRoot, 'does_not_exist');
    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 1,
      totalBytes: 100,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: 100,
          files: [{ name: 'ghost.jpg', path: path.join(nonExistentSource, 'ghost.jpg'), sizeBytes: 100, destPath: 'ghost.jpg' }],
        },
      ],
    };

    await expect(
      executeBuild({
        plan,
        outputPath: destDir1,
        sourceFolders: [nonExistentSource],
        destinations: [{ id: 'd1', path: destDir1 }],
      })
    ).rejects.toThrow(/Pre-build validation failed/);

    const filesInDest = await fs.readdir(destDir1);
    expect(filesInDest.length).toBe(true ? 0 : 1);
  });

  it('Duplicates: excluded duplicate file is not physically copied', async () => {
    const uniqueFile = path.join(sourceDir, 'unique.txt');
    await fs.writeFile(uniqueFile, 'UNIQUE_DATA');
    const stat = await fs.stat(uniqueFile);

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 1,
      totalBytes: stat.size,
      duplicateCount: 1,
      excludedCount: 1,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: stat.size,
          files: [
            {
              name: 'unique.txt',
              path: uniqueFile,
              sizeBytes: stat.size,
              destPath: '2024/01/01/unique.txt',
              sha256: computeHash('UNIQUE_DATA'),
            },
          ],
        },
      ],
    };

    const result = await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destDir1 }],
      projectName: 'DupTest',
    });

    expect(result.success).toBe(true);
    expect(result.filesCopied).toBe(1);
  });

  it('Collision: existing matching destination file is safely recognized and skipped', async () => {
    const file1 = path.join(sourceDir, 'resume.pdf');
    await fs.writeFile(file1, 'RESUME_CONTENT');
    const stat = await fs.stat(file1);
    const hash = computeHash('RESUME_CONTENT');

    const destFile = path.join(destDir1, 'Project - DISC_001', '2024', '01', '01', 'resume.pdf');
    await fs.mkdir(path.dirname(destFile), { recursive: true });
    await fs.writeFile(destFile, 'RESUME_CONTENT');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 1,
      totalBytes: stat.size,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: stat.size,
          files: [
            {
              name: 'resume.pdf',
              path: file1,
              sizeBytes: stat.size,
              destPath: '2024/01/01/resume.pdf',
              sha256: hash,
            },
          ],
        },
      ],
    };

    const result = await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destDir1 }],
      projectName: 'Project',
    });

    expect(result.success).toBe(true);
    expect(result.errors.length).toBe(true ? 0 : 1);
  });

  it('Collision: existing differing destination file blocks and reports FILE_COLLISION', async () => {
    const file1 = path.join(sourceDir, 'clash.pdf');
    await fs.writeFile(file1, 'SOURCE_CONTENT_V1');
    const stat = await fs.stat(file1);
    const hash = computeHash('SOURCE_CONTENT_V1');

    const destFile = path.join(destDir1, 'Project - DISC_001', '2024', '01', '01', 'clash.pdf');
    await fs.mkdir(path.dirname(destFile), { recursive: true });
    await fs.writeFile(destFile, 'DIFFERENT_EXISTING_DATA_XYZ');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 1,
      totalBytes: stat.size,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: stat.size,
          files: [
            {
              name: 'clash.pdf',
              path: file1,
              sizeBytes: stat.size,
              destPath: '2024/01/01/clash.pdf',
              sha256: hash,
            },
          ],
        },
      ],
    };

    const result = await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destDir1 }],
      projectName: 'Project',
    });

    expect(result.success).toBe(false);
    expect(result.errors.some((e) => e.code === BUILD_ERROR_CODES.FILE_COLLISION || e.error.includes('collision'))).toBe(true);
    expect(await fs.readFile(destFile, 'utf8')).toBe('DIFFERENT_EXISTING_DATA_XYZ');
  });

  it('Source Changed: reports error and prevents false completion when source file modified after scan', async () => {
    const file1 = path.join(sourceDir, 'mutated.jpg');
    await fs.writeFile(file1, 'INITIAL_DATA');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 1,
      totalBytes: 12,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: 12,
          files: [
            {
              name: 'mutated.jpg',
              path: file1,
              sizeBytes: 12,
              destPath: '2024/01/01/mutated.jpg',
            },
          ],
        },
      ],
    };

    await fs.writeFile(file1, 'MUTATED_NEW_LONGER_DATA_XYZ');

    await expect(
      executeBuild({
        plan,
        outputPath: destDir1,
        sourceFolders: [sourceDir],
        destinations: [{ id: 'd1', path: destDir1 }],
        projectName: 'MutateTest',
      })
    ).rejects.toThrow(/size changed on disk|modified after scan/i);
  });

  it('Multi-Destination: distributes discs across destinations as planned in MB50.07', async () => {
    const file1 = path.join(sourceDir, 'f1.txt');
    const file2 = path.join(sourceDir, 'f2.txt');
    await fs.writeFile(file1, 'DISC1_FILE');
    await fs.writeFile(file2, 'DISC2_FILE');
    const stat1 = await fs.stat(file1);
    const stat2 = await fs.stat(file2);

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 2,
      totalBytes: stat1.size + stat2.size,
      destinationAllocations: [
        {
          destinationId: 'd1',
          destinationPath: destDir1,
          discs: ['DISC_001'],
          discCount: 1,
          totalBytes: stat1.size,
        },
        {
          destinationId: 'd2',
          destinationPath: destDir2,
          discs: ['DISC_002'],
          discCount: 1,
          totalBytes: stat2.size,
        },
      ],
      discs: [
        {
          label: 'DISC_001',
          totalBytes: stat1.size,
          files: [{ name: 'f1.txt', path: file1, sizeBytes: stat1.size, destPath: '2024/01/01/f1.txt' }],
        },
        {
          label: 'DISC_002',
          totalBytes: stat2.size,
          files: [{ name: 'f2.txt', path: file2, sizeBytes: stat2.size, destPath: '2024/01/02/f2.txt' }],
        },
      ],
    };

    const result = await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [
        { id: 'd1', path: destDir1 },
        { id: 'd2', path: destDir2 },
      ],
      projectName: 'MultiDestArchive',
    });

    expect(result.success).toBe(true);
    expect(existsSync(path.join(destDir1, 'MultiDestArchive - DISC_001', '2024', '01', '01', 'f1.txt'))).toBe(true);
    expect(existsSync(path.join(destDir2, 'MultiDestArchive - DISC_002', '2024', '01', '02', 'f2.txt'))).toBe(true);
  });

  it('Cancellation: stops cleanly and marks build status as canceled', async () => {
    const file1 = path.join(sourceDir, 'cancel.txt');
    await fs.writeFile(file1, 'DATA');
    const stat = await fs.stat(file1);

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 1,
      totalBytes: stat.size,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: stat.size,
          files: [{ name: 'cancel.txt', path: file1, sizeBytes: stat.size, destPath: 'cancel.txt' }],
        },
      ],
    };

    const result = await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destDir1 }],
      projectName: 'CancelTest',
      shouldStop: () => true,
    });

    expect(result.success).toBe(false);
    expect(result.status).toBe('canceled');
  });

  it('copyFileAtomically: copies content cleanly and cleans up .part file on failure', async () => {
    const srcFile = path.join(sourceDir, 'atomic.txt');
    const targetFile = path.join(destDir1, 'atomic_copied.txt');
    await fs.writeFile(srcFile, 'ATOMIC_TEST_PAYLOAD');

    await copyFileAtomically(srcFile, targetFile);
    expect(existsSync(targetFile)).toBe(true);
    expect(await fs.readFile(targetFile, 'utf8')).toBe('ATOMIC_TEST_PAYLOAD');
    expect(existsSync(targetFile + '.part')).toBe(false);

    // Invalid source fails and cleans up
    const nonExistent = path.join(sourceDir, 'none.txt');
    await expect(copyFileAtomically(nonExistent, path.join(destDir1, 'fail.txt'))).rejects.toThrow();
    expect(existsSync(path.join(destDir1, 'fail.txt.part'))).toBe(false);
  });

  it('computeSha256: returns deterministic SHA-256 hex string', async () => {
    const testFile = path.join(sourceDir, 'sha_test.bin');
    await fs.writeFile(testFile, Buffer.from('TEST_BINARY_12345', 'utf8'));

    const calculated = await computeSha256(testFile);
    const expected = crypto.createHash('sha256').update('TEST_BINARY_12345').digest('hex');
    expect(calculated).toBe(expected);
  });

  it('Resume: skips already copied files and archives remaining files', async () => {
    const file1 = path.join(sourceDir, 'part1.txt');
    const file2 = path.join(sourceDir, 'part2.txt');
    await fs.writeFile(file1, 'PART_1_DATA');
    await fs.writeFile(file2, 'PART_2_DATA');

    const stat1 = await fs.stat(file1);
    const stat2 = await fs.stat(file2);
    const hash1 = computeHash('PART_1_DATA');
    const hash2 = computeHash('PART_2_DATA');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 2,
      totalBytes: stat1.size + stat2.size,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: stat1.size + stat2.size,
          files: [
            { name: 'part1.txt', path: file1, sizeBytes: stat1.size, destPath: 'part1.txt', sha256: hash1 },
            { name: 'part2.txt', path: file2, sizeBytes: stat2.size, destPath: 'part2.txt', sha256: hash2 },
          ],
        },
      ],
    };

    // Pre-create file1 on destination to simulate partial progress
    const dest1 = path.join(destDir1, 'ResumeProj - DISC_001', 'part1.txt');
    await fs.mkdir(path.dirname(dest1), { recursive: true });
    await fs.writeFile(dest1, 'PART_1_DATA');

    const result = await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destDir1 }],
      projectName: 'ResumeProj',
    });

    expect(result.success).toBe(true);
    expect(existsSync(dest1)).toBe(true);
    expect(existsSync(path.join(destDir1, 'ResumeProj - DISC_001', 'part2.txt'))).toBe(true);
  });

  it('Directory Collision: fails safely when a regular file occupies expected directory path', async () => {
    const file1 = path.join(sourceDir, 'doc.pdf');
    await fs.writeFile(file1, 'DATA');
    const stat = await fs.stat(file1);

    // Create a regular file where the disc directory or subdirectory is expected
    const blocker = path.join(destDir1, 'DirBlockProj - DISC_001');
    await fs.writeFile(blocker, 'I_AM_A_FILE_NOT_A_DIR');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 1,
      totalBytes: stat.size,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: stat.size,
          files: [{ name: 'doc.pdf', path: file1, sizeBytes: stat.size, destPath: '2024/01/01/doc.pdf' }],
        },
      ],
    };

    const result = await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destDir1 }],
      projectName: 'DirBlockProj',
    });

    expect(result.success).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it('Zero-Byte File: correctly creates and archives 0-byte files without error', async () => {
    const zeroFile = path.join(sourceDir, 'empty.txt');
    await fs.writeFile(zeroFile, '');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 1,
      totalBytes: 0,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: 0,
          files: [{ name: 'empty.txt', path: zeroFile, sizeBytes: 0, destPath: '2024/01/01/empty.txt', sha256: computeHash('') }],
        },
      ],
    };

    const result = await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destDir1 }],
      projectName: 'ZeroByteProj',
    });

    expect(result.success).toBe(true);
    const destEmpty = path.join(destDir1, 'ZeroByteProj - DISC_001', '2024', '01', '01', 'empty.txt');
    expect(existsSync(destEmpty)).toBe(true);
    expect((await fs.stat(destEmpty)).size).toBe(0);
  });

  it('CASE A: Large file exceeding nominal Custom Size is written when plan allocated it', async () => {
    const largeFile = path.join(sourceDir, 'large.dat');
    const largeData = Buffer.alloc(1024 * 100, 'X'); // 100KB
    await fs.writeFile(largeFile, largeData);

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 1,
      totalBytes: largeData.length,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: largeData.length,
          files: [{ name: 'large.dat', path: largeFile, sizeBytes: largeData.length, destPath: 'large.dat' }],
        },
      ],
    };

    const result = await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destDir1 }],
      projectName: 'CaseAProj',
    });

    expect(result.success).toBe(true);
    const written = path.join(destDir1, 'CaseAProj - DISC_001', 'large.dat');
    expect(existsSync(written)).toBe(true);
    expect((await fs.stat(written)).size).toBe(largeData.length);
  });

  it('Path Traversal: prevents files with path traversal components from escaping disc root', async () => {
    const file1 = path.join(sourceDir, 'exploit.txt');
    await fs.writeFile(file1, 'EXPLOIT_PAYLOAD');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 1,
      totalBytes: 15,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: 15,
          files: [{ name: 'exploit.txt', path: file1, sizeBytes: 15, destPath: '../../../../outside_exploit.txt' }],
        },
      ],
    };

    const result = await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destDir1 }],
      projectName: 'TraversalProj',
    });

    expect(result.success).toBe(true);
    // The relative path was sanitized, so it stays inside the disc folder
    const insideDisc = path.join(destDir1, 'TraversalProj - DISC_001', 'outside_exploit.txt');
    const outside = path.join(tmpRoot, 'outside_exploit.txt');
    expect(existsSync(insideDisc)).toBe(true);
    expect(existsSync(outside)).toBe(false);
  });

  it('Determinism: identical plan produces identical output structure and content', async () => {
    const f1 = path.join(sourceDir, 'det1.txt');
    const f2 = path.join(sourceDir, 'det2.txt');
    await fs.writeFile(f1, 'DET_DATA_1');
    await fs.writeFile(f2, 'DET_DATA_2');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 1e9,
      totalFiles: 2,
      totalBytes: 20,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: 20,
          files: [
            { name: 'det1.txt', path: f1, sizeBytes: 10, destPath: '2024/01/det1.txt', sha256: computeHash('DET_DATA_1') },
            { name: 'det2.txt', path: f2, sizeBytes: 10, destPath: '2024/02/det2.txt', sha256: computeHash('DET_DATA_2') },
          ],
        },
      ],
    };

    const res1 = await executeBuild({
      plan,
      outputPath: destDir1,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destDir1 }],
      projectName: 'DetProj',
    });

    const res2 = await executeBuild({
      plan,
      outputPath: destDir2,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd2', path: destDir2 }],
      projectName: 'DetProj',
    });

    expect(res1.success).toBe(true);
    expect(res2.success).toBe(true);

    const out1_f1 = await fs.readFile(path.join(destDir1, 'DetProj - DISC_001', '2024', '01', 'det1.txt'), 'utf8');
    const out2_f1 = await fs.readFile(path.join(destDir2, 'DetProj - DISC_001', '2024', '01', 'det1.txt'), 'utf8');
    expect(out1_f1).toBe(out2_f1);
  });
});
