// MB50.12 — Unit Tests for Post-Build Physical Verification Engine
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
  POST_BUILD_VERIFICATION_CODES,
  POST_BUILD_VERIFICATION_STATUS,
  verifyPostBuild,
  sha256File,
} = require('../postBuildVerification.cjs');
const { serializeCanonicalState } = require('../buildPersistence.cjs');
const { createIndex, writeIndexCopies } = require('../archiveIndex.cjs');

function hashContent(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function countFilesInTree(dir) {
  let count = 0;
  if (!fs.existsSync(dir)) return 0;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) count += countFilesInTree(full);
    else count++;
  }
  return count;
}

describe('MB50.12 Post-Build Verification Engine', () => {
  let tmpRoot;
  let srcDir;
  let destDir1;
  let destDir2;

  beforeEach(() => {
    tmpRoot = path.join(os.tmpdir(), 'archivemaster-mb50-12-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
    srcDir = path.join(tmpRoot, 'source');
    destDir1 = path.join(tmpRoot, 'dest1');
    destDir2 = path.join(tmpRoot, 'dest2');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(destDir1, { recursive: true });
    fs.mkdirSync(destDir2, { recursive: true });
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  function createTestFile(dir, relPath, content) {
    const full = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    fs.writeFileSync(full, buf);
    return {
      path: full,
      relativePath: relPath,
      name: path.basename(relPath),
      sizeBytes: buf.length,
      size: buf.length,
      sha256: hashContent(buf),
    };
  }

  // Test 1: Complete valid build verifies successfully
  it('Test 1: complete valid build verifies successfully', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const f2 = createTestFile(srcDir, 'b.txt', 'BBB');
    const discDir = path.join(destDir1, 'Project1 - DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'AAA');
    const out2 = createTestFile(discDir, 'b.txt', 'BBB');

    const plan = {
      projectId: 'proj-1',
      projectName: 'Project1',
      totalFiles: 2,
      totalBytes: 6,
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          destinationId: 'dest-1',
          destinationPath: destDir1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 3, size: 3, sha256: f1.sha256 },
            { name: 'b.txt', path: f2.path, destPath: out2.path, sizeBytes: 3, size: 3, sha256: f2.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      projectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(true);
    expect(res.status).toBe(POST_BUILD_VERIFICATION_STATUS.VERIFIED);
    expect(res.verifiedFilesCount).toBe(2);
    expect(res.discrepanciesCount).toBe(0);
  });

  // Test 2: Single valid file verifies by size + SHA-256
  it('Test 2: single valid file verifies by size + SHA-256', async () => {
    const f1 = createTestFile(srcDir, 'data.bin', Buffer.from([1, 2, 3, 4, 5]));
    const discDir = path.join(destDir1, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'data.bin', Buffer.from([1, 2, 3, 4, 5]));

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'data.bin', path: f1.path, destPath: out1.path, sizeBytes: 5, size: 5, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(true);
    expect(res.verifiedFilesCount).toBe(1);
    expect(res.verifiedFiles[0].sha256).toBe(f1.sha256);
  });

  // Test 3: Missing expected file
  it('Test 3: detects missing expected file', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir = path.join(destDir1, 'Project1 - DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    // Do NOT create destination file

    const plan = {
      projectId: 'proj-1',
      projectName: 'Project1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: path.join(discDir, 'a.txt'), sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.status).toBe(POST_BUILD_VERIFICATION_STATUS.VERIFICATION_FAILED);
    expect(res.missingFilesCount).toBe(1);
    expect(res.missingFiles[0].code).toBe(POST_BUILD_VERIFICATION_CODES.MISSING_FILE);
  });

  // Test 4: Unexpected payload file
  it('Test 4: detects unexpected payload file in disc directory', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir = path.join(destDir1, 'Project1 - DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'AAA');
    // Create extra unexpected file
    createTestFile(discDir, 'unexpected.jpg', 'IMAGE_BYTES');

    const plan = {
      projectId: 'proj-1',
      projectName: 'Project1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.status).toBe(POST_BUILD_VERIFICATION_STATUS.VERIFICATION_FAILED);
    expect(res.unexpectedFilesCount).toBe(1);
    expect(res.unexpectedFiles[0].code).toBe(POST_BUILD_VERIFICATION_CODES.UNEXPECTED_FILE);
  });

  // Test 5: Size mismatch
  it('Test 5: detects size mismatch', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir = path.join(destDir1, 'Project1 - DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'TRUNCATED_OR_DIFFERENT_SIZE');

    const plan = {
      projectId: 'proj-1',
      projectName: 'Project1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.sizeMismatchesCount).toBe(1);
    expect(res.sizeMismatches[0].code).toBe(POST_BUILD_VERIFICATION_CODES.SIZE_MISMATCH);
  });

  // Test 6: SHA-256 mismatch
  it('Test 6: detects SHA-256 content mismatch', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir = path.join(destDir1, 'Project1 - DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'BBB'); // Same size (3 bytes), different content!

    const plan = {
      projectId: 'proj-1',
      projectName: 'Project1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.hashMismatchesCount).toBe(1);
    expect(res.hashMismatches[0].code).toBe(POST_BUILD_VERIFICATION_CODES.HASH_MISMATCH);
  });

  // Test 7: Wrong destination
  it('Test 7: detects when file is missing from expected destination', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir1 = path.join(destDir1, 'DISC_001');
    const discDir2 = path.join(destDir2, 'DISC_001');
    fs.mkdirSync(discDir2, { recursive: true });
    // Write file to destDir2 instead of destDir1
    createTestFile(discDir2, 'a.txt', 'AAA');

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          destinationId: 'dest-1',
          destinationPath: destDir1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: path.join(discDir1, 'a.txt'), sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [
        { id: 'dest-1', path: destDir1 },
        { id: 'dest-2', path: destDir2 },
      ],
    });

    expect(res.verified).toBe(false);
    expect(res.missingFilesCount).toBe(1);
  });

  // Test 8: Wrong disc membership
  it('Test 8: detects when file is placed in wrong disc folder', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir1 = path.join(destDir1, 'Project1 - DISC_001');
    const discDir2 = path.join(destDir1, 'Project1 - DISC_002');
    fs.mkdirSync(discDir1, { recursive: true });
    fs.mkdirSync(discDir2, { recursive: true });
    // File written to DISC_002 instead of DISC_001
    createTestFile(discDir2, 'a.txt', 'AAA');

    const plan = {
      projectId: 'proj-1',
      projectName: 'Project1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: path.join(discDir1, 'a.txt'), sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.missingFilesCount).toBe(1);
    expect(res.unexpectedFilesCount).toBe(1);
  });

  // Test 9: Unexpected directory
  it('Test 9: detects when expected file path is a directory', async () => {
    const f1 = createTestFile(srcDir, 'folder_as_file.txt', 'AAA');
    const discDir = path.join(destDir1, 'DISC_001');
    const fakeFileAsDir = path.join(discDir, 'folder_as_file.txt');
    fs.mkdirSync(fakeFileAsDir, { recursive: true });

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'folder_as_file.txt', path: f1.path, destPath: fakeFileAsDir, sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.structuralMismatches.some((s) => s.code === POST_BUILD_VERIFICATION_CODES.UNEXPECTED_DIRECTORY)).toBe(true);
  });

  // Test 10: Valid zero-byte file
  it('Test 10: valid zero-byte file verifies as VERIFIED', async () => {
    const f1 = createTestFile(srcDir, 'empty.dat', Buffer.alloc(0));
    const discDir = path.join(destDir1, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'empty.dat', Buffer.alloc(0));

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'empty.dat', path: f1.path, destPath: out1.path, sizeBytes: 0, size: 0, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(true);
    expect(res.status).toBe(POST_BUILD_VERIFICATION_STATUS.VERIFIED);
    expect(res.verifiedFilesCount).toBe(1);
  });

  // Test 11: .part file is rejected
  it('Test 11: leftover .part file is flagged as PARTIAL_FILE and fails verification', async () => {
    const f1 = createTestFile(srcDir, 'large.dat', 'COMPLETE_DATA');
    const discDir = path.join(destDir1, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    // Write partial file
    fs.writeFileSync(path.join(discDir, 'large.dat.part'), 'PARTIAL');

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'large.dat', path: f1.path, destPath: path.join(discDir, 'large.dat'), sizeBytes: 13, size: 13, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.partialFilesCount).toBeGreaterThanOrEqual(1);
    expect(res.partialFiles[0].code).toBe(POST_BUILD_VERIFICATION_CODES.PARTIAL_FILE);
  });

  // Test 12: Canonical .archive consistency
  it('Test 12: canonical .archive index consistent with expected project', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir = path.join(destDir1, 'Project1 - DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'AAA');

    const index = createIndex({ projectId: 'proj-1', projectName: 'Project1' });
    await writeIndexCopies({ index, rootPath: destDir1, disc1Path: discDir, projectName: 'Project1' });

    const plan = {
      projectId: 'proj-1',
      projectName: 'Project1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      projectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
      outputPath: destDir1,
    });

    expect(res.verified).toBe(true);
    expect(res.status).toBe(POST_BUILD_VERIFICATION_STATUS.VERIFIED);
  });

  // Test 13: Canonical .archive discrepancy detected
  it('Test 13: canonical .archive mismatch is detected', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir = path.join(destDir1, 'Project1 - DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'AAA');

    // Create .archive with conflicting project ID
    const index = createIndex({ projectId: 'FOREIGN_PROJ_999', projectName: 'Project1' });
    await writeIndexCopies({ index, rootPath: destDir1, disc1Path: discDir, projectName: 'Project1' });

    const plan = {
      projectId: 'proj-1',
      projectName: 'Project1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      projectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
      outputPath: destDir1,
    });

    expect(res.verified).toBe(false);
    expect(res.structuralMismatches.some((s) => s.code === POST_BUILD_VERIFICATION_CODES.ARCHIVE_INDEX_MISMATCH)).toBe(true);
  });

  // Test 14: Build identity mismatch
  it('Test 14: rejects verification when state projectId mismatches expectedProjectId', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir = path.join(destDir1, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'AAA');

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const buildState = serializeCanonicalState({
      buildId: 'b-999',
      projectId: 'WRONG_PROJECT_ID',
      plan,
      outputPath: destDir1,
    });

    const res = await verifyPostBuild({
      buildState,
      plan,
      projectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.identityMismatches.some((i) => i.code === POST_BUILD_VERIFICATION_CODES.BUILD_IDENTITY_MISMATCH)).toBe(true);
  });

  // Test 15: Source identity mismatch
  it('Test 15: detects source identity mismatch against persisted fingerprint', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir = path.join(destDir1, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'AAA');

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const buildState = serializeCanonicalState({
      buildId: 'b-999',
      projectId: 'proj-1',
      sourceFingerprint: 'TAMPERED_FINGERPRINT_HASH',
      plan,
      outputPath: destDir1,
    });

    const res = await verifyPostBuild({
      buildState,
      plan,
      projectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.identityMismatches.some((i) => i.code === POST_BUILD_VERIFICATION_CODES.SOURCE_IDENTITY_MISMATCH)).toBe(true);
  });

  // Test 16: Destination identity mismatch / traversal
  it('Test 16: blocks destination path traversal attempt', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir = path.join(destDir1, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: path.join(destDir1, '..', '..', 'escaped.txt'), sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.structuralMismatches.some((s) => s.code === POST_BUILD_VERIFICATION_CODES.PATH_TRAVERSAL_REJECTED)).toBe(true);
  });

  // Test 17: Destination unavailable
  it('Test 17: detects missing / unmounted destination', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const missingDest = path.join(tmpRoot, 'unmounted_dest');

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          destinationId: 'dest-1',
          destinationPath: missingDest,
          files: [
            { name: 'a.txt', path: f1.path, destPath: path.join(missingDest, 'a.txt'), sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: missingDest }],
    });

    expect(res.verified).toBe(false);
    expect(res.unavailableDestinations.length).toBeGreaterThanOrEqual(1);
    expect(res.unavailableDestinations[0].code).toBe(POST_BUILD_VERIFICATION_CODES.DESTINATION_UNAVAILABLE);
  });

  // Test 18: Foreign archive ownership conflict
  it('Test 18: detects foreign project ownership conflict on destination', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    // Write foreign project .archive in destDir1
    const foreignIndex = createIndex({ projectId: 'FOREIGN_PROJ_XYZ', projectName: 'Foreign' });
    await writeIndexCopies({ index: foreignIndex, rootPath: destDir1, disc1Path: null, projectName: 'Foreign' });

    const plan = {
      projectId: 'proj-1',
      projectName: 'MyProject',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: path.join(destDir1, 'a.txt'), sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      projectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.ownershipIssues.length).toBeGreaterThanOrEqual(1);
    expect(res.ownershipIssues[0].code).toBe(POST_BUILD_VERIFICATION_CODES.DESTINATION_OWNERSHIP_CONFLICT);
  });

  // Test 19: Excluded duplicate remains excluded
  it('Test 19: excluded duplicates are not expected in physical archive', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'ORIGINAL');
    // f2 is duplicate of f1 and excluded from plan
    const discDir = path.join(destDir1, 'Project1 - DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'ORIGINAL');

    const plan = {
      projectId: 'proj-1',
      projectName: 'Project1',
      totalFiles: 1,
      duplicateCount: 1,
      excludedCount: 1,
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 8, size: 8, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(true);
    expect(res.verifiedFilesCount).toBe(1);
    expect(res.unexpectedFilesCount).toBe(0);
  });

  // Test 20: Never Split a Day physical structure verified
  it('Test 20: preserves day grouping physical structure across discs', async () => {
    const f1 = createTestFile(srcDir, '2026-01-01_1.txt', 'DAY1_A');
    const f2 = createTestFile(srcDir, '2026-01-01_2.txt', 'DAY1_B');
    const f3 = createTestFile(srcDir, '2026-01-02_1.txt', 'DAY2_A');

    const discDir1 = path.join(destDir1, 'Project1 - DISC_001');
    const discDir2 = path.join(destDir2, 'Project1 - DISC_002');
    fs.mkdirSync(discDir1, { recursive: true });
    fs.mkdirSync(discDir2, { recursive: true });

    const out1 = createTestFile(discDir1, '2026-01-01_1.txt', 'DAY1_A');
    const out2 = createTestFile(discDir1, '2026-01-01_2.txt', 'DAY1_B');
    const out3 = createTestFile(discDir2, '2026-01-02_1.txt', 'DAY2_A');

    const plan = {
      projectId: 'proj-1',
      projectName: 'Project1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          destinationId: 'dest-1',
          destinationPath: destDir1,
          files: [
            { name: '2026-01-01_1.txt', path: f1.path, destPath: out1.path, sizeBytes: 6, size: 6, sha256: f1.sha256 },
            { name: '2026-01-01_2.txt', path: f2.path, destPath: out2.path, sizeBytes: 6, size: 6, sha256: f2.sha256 },
          ],
        },
        {
          discLabel: 'DISC_002',
          discNumber: 2,
          destinationId: 'dest-2',
          destinationPath: destDir2,
          files: [
            { name: '2026-01-02_1.txt', path: f3.path, destPath: out3.path, sizeBytes: 6, size: 6, sha256: f3.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [
        { id: 'dest-1', path: destDir1 },
        { id: 'dest-2', path: destDir2 },
      ],
    });

    expect(res.verified).toBe(true);
    expect(res.discs.length).toBe(2);
    expect(res.discs[0].status).toBe('VERIFIED');
    expect(res.discs[1].status).toBe('VERIFIED');
  });

  // Test 21: Completed files are not modified by verification
  it('Test 21: completed files are not modified by verification (read-only)', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'ORIGINAL_DATA');
    const discDir = path.join(destDir1, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'ORIGINAL_DATA');

    const beforeMtime = fs.statSync(out1.path).mtimeMs;

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 13, size: 13, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(true);
    const afterMtime = fs.statSync(out1.path).mtimeMs;
    const afterContent = fs.readFileSync(out1.path, 'utf8');
    expect(afterMtime).toBe(beforeMtime);
    expect(afterContent).toBe('ORIGINAL_DATA');
  });

  // Test 22: Verification is strictly read-only
  it('Test 22: verification never creates, modifies or deletes any filesystem entries', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'ORIGINAL');
    const discDir = path.join(destDir1, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'CORRUPT_CONTENT');

    const totalBefore = countFilesInTree(tmpRoot);

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 8, size: 8, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    const totalAfter = countFilesInTree(tmpRoot);
    expect(totalAfter).toBe(totalBefore); // Exact same number of files on disk!
  });

  // Test 23: Deterministic ordering of discrepancies
  it('Test 23: returns discrepancies in deterministic order', async () => {
    const discDir = path.join(destDir1, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    // Three unexpected files
    createTestFile(discDir, 'z.txt', 'Z');
    createTestFile(discDir, 'a.txt', 'A');
    createTestFile(discDir, 'm.txt', 'M');

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.unexpectedFiles.length).toBe(3);
    const names = res.unexpectedFiles.map((u) => u.fileName);
    expect(names).toEqual(['a.txt', 'm.txt', 'z.txt']); // Alphabetical sort!
  });

  // Test 24: Same inputs produce identical verification result
  it('Test 24: repeated verification produces identical result object', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir = path.join(destDir1, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'AAA');

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const res1 = await verifyPostBuild({ plan, destinations: [{ id: 'dest-1', path: destDir1 }] });
    const res2 = await verifyPostBuild({ plan, destinations: [{ id: 'dest-1', path: destDir1 }] });

    expect(res1.status).toBe(res2.status);
    expect(res1.verifiedFilesCount).toBe(res2.verifiedFilesCount);
    expect(res1.discrepanciesCount).toBe(res2.discrepanciesCount);
  });

  // Test 25: Multiple destinations verify independently
  it('Test 25: multi-destination plans verify all destinations', async () => {
    const f1 = createTestFile(srcDir, 'f1.txt', 'F1');
    const f2 = createTestFile(srcDir, 'f2.txt', 'F2');
    const discDir1 = path.join(destDir1, 'DISC_001');
    const discDir2 = path.join(destDir2, 'DISC_002');
    fs.mkdirSync(discDir1, { recursive: true });
    fs.mkdirSync(discDir2, { recursive: true });
    const out1 = createTestFile(discDir1, 'f1.txt', 'F1');
    const out2 = createTestFile(discDir2, 'f2.txt', 'F2');

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          destinationId: 'dest-1',
          destinationPath: destDir1,
          files: [{ name: 'f1.txt', path: f1.path, destPath: out1.path, sizeBytes: 2, size: 2, sha256: f1.sha256 }],
        },
        {
          discLabel: 'DISC_002',
          discNumber: 2,
          destinationId: 'dest-2',
          destinationPath: destDir2,
          files: [{ name: 'f2.txt', path: f2.path, destPath: out2.path, sizeBytes: 2, size: 2, sha256: f2.sha256 }],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [
        { id: 'dest-1', path: destDir1 },
        { id: 'dest-2', path: destDir2 },
      ],
    });

    expect(res.verified).toBe(true);
    expect(res.destinations.length).toBe(2);
    expect(res.verifiedFilesCount).toBe(2);
  });

  // Test 26: Multiple discs verify independently
  it('Test 26: multiple discs on same destination verify independently', async () => {
    const f1 = createTestFile(srcDir, 'f1.txt', 'F1');
    const f2 = createTestFile(srcDir, 'f2.txt', 'F2');
    const discDir1 = path.join(destDir1, 'Project1 - DISC_001');
    const discDir2 = path.join(destDir1, 'Project1 - DISC_002');
    fs.mkdirSync(discDir1, { recursive: true });
    fs.mkdirSync(discDir2, { recursive: true });
    const out1 = createTestFile(discDir1, 'f1.txt', 'F1');
    const out2 = createTestFile(discDir2, 'f2.txt', 'F2');

    const plan = {
      projectId: 'proj-1',
      projectName: 'Project1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [{ name: 'f1.txt', path: f1.path, destPath: out1.path, sizeBytes: 2, size: 2, sha256: f1.sha256 }],
        },
        {
          discLabel: 'DISC_002',
          discNumber: 2,
          files: [{ name: 'f2.txt', path: f2.path, destPath: out2.path, sizeBytes: 2, size: 2, sha256: f2.sha256 }],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(true);
    expect(res.discs.length).toBe(2);
    expect(res.discs[0].status).toBe('VERIFIED');
    expect(res.discs[1].status).toBe('VERIFIED');
  });

  // Test 27: One failed disc prevents overall VERIFIED status
  it('Test 27: one failed disc prevents overall VERIFIED status', async () => {
    const f1 = createTestFile(srcDir, 'f1.txt', 'F1');
    const f2 = createTestFile(srcDir, 'f2.txt', 'F2');
    const discDir1 = path.join(destDir1, 'Project1 - DISC_001');
    const discDir2 = path.join(destDir1, 'Project1 - DISC_002');
    fs.mkdirSync(discDir1, { recursive: true });
    fs.mkdirSync(discDir2, { recursive: true });
    const out1 = createTestFile(discDir1, 'f1.txt', 'F1');
    // Disc 2 has corrupt file!
    const out2 = createTestFile(discDir2, 'f2.txt', 'CORRUPT_F2');

    const plan = {
      projectId: 'proj-1',
      projectName: 'Project1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [{ name: 'f1.txt', path: f1.path, destPath: out1.path, sizeBytes: 2, size: 2, sha256: f1.sha256 }],
        },
        {
          discLabel: 'DISC_002',
          discNumber: 2,
          files: [{ name: 'f2.txt', path: f2.path, destPath: out2.path, sizeBytes: 2, size: 2, sha256: f2.sha256 }],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.status).toBe(POST_BUILD_VERIFICATION_STATUS.VERIFICATION_FAILED);
    expect(res.discs[0].status).toBe('VERIFIED');
    expect(res.discs[1].status).toBe('FAILED');
  });

  // Test 28: One hash mismatch prevents overall VERIFIED status
  it('Test 28: one hash mismatch prevents overall VERIFIED status', async () => {
    const f1 = createTestFile(srcDir, 'f1.txt', 'AAA');
    const f2 = createTestFile(srcDir, 'f2.txt', 'BBB');
    const discDir = path.join(destDir1, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'f1.txt', 'AAA');
    const out2 = createTestFile(discDir, 'f2.txt', 'CCC'); // Same 3 bytes, wrong hash!

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'f1.txt', path: f1.path, destPath: out1.path, sizeBytes: 3, size: 3, sha256: f1.sha256 },
            { name: 'f2.txt', path: f2.path, destPath: out2.path, sizeBytes: 3, size: 3, sha256: f2.sha256 },
          ],
        },
      ],
    };

    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.hashMismatchesCount).toBe(1);
    expect(res.status).toBe(POST_BUILD_VERIFICATION_STATUS.VERIFICATION_FAILED);
  });

  // Test 29: Partial verification cannot report VERIFIED
  it('Test 29: build with missing plan state fails with EXPECTED_STATE_MISSING', async () => {
    const res = await verifyPostBuild({
      plan: null,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res.verified).toBe(false);
    expect(res.status).toBe(POST_BUILD_VERIFICATION_STATUS.VERIFICATION_FAILED);
    expect(res.discrepancies[0].code).toBe(POST_BUILD_VERIFICATION_CODES.EXPECTED_STATE_MISSING);
  });

  // Test 30: Cancellation returns VERIFICATION_CANCELLED
  it('Test 30: cancellation returns VERIFICATION_CANCELLED and not VERIFIED', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const discDir = path.join(destDir1, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });
    const out1 = createTestFile(discDir, 'a.txt', 'AAA');

    const plan = {
      projectId: 'proj-1',
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          files: [
            { name: 'a.txt', path: f1.path, destPath: out1.path, sizeBytes: 3, size: 3, sha256: f1.sha256 },
          ],
        },
      ],
    };

    const signal = { cancelled: true };
    const res = await verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
      options: { signal },
    });

    expect(res.verified).toBe(false);
    expect(res.status).toBe(POST_BUILD_VERIFICATION_STATUS.VERIFICATION_CANCELLED);
  });
});
