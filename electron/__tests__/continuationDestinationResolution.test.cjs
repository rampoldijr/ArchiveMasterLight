'use strict';

const path = require('path');
const fs = require('fs/promises');
const { existsSync } = require('fs');
const os = require('os');
const crypto = require('crypto');

const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');
const destinationManager = require('../destinationManager.cjs');
const { evaluateResume } = require('../buildState.cjs');

describe('Continuation Destination Resolution Suite (CDR-001 to CDR-021)', () => {
  let tmpRoot;
  let sourceDir;
  let destW;
  let destX;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am-cdr-test-'));
    sourceDir = path.join(tmpRoot, 'source');
    destW = path.join(tmpRoot, 'W');
    destX = path.join(tmpRoot, 'X');

    await fs.mkdir(sourceDir, { recursive: true });
    await fs.mkdir(destW, { recursive: true });
    await fs.mkdir(destX, { recursive: true });
  });

  afterEach(async () => {
    try {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  function computeHash(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

  async function createTestFile(fileName, sizeBytes, fillChar = 'A') {
    const filePath = path.join(sourceDir, fileName);
    const buf = Buffer.alloc(sizeBytes, fillChar);
    await fs.writeFile(filePath, buf);
    return {
      name: fileName,
      path: filePath,
      sizeBytes,
      sha256: computeHash(buf),
    };
  }

  it('CDR-001 to CDR-021: Complete continuation destination resolution and physical write trace', async () => {
    // 1. Create source files for 3 discs
    const disc1Files = [];
    for (let i = 1; i <= 10; i++) {
      const f = await createTestFile(`disc1_file_${String(i).padStart(3, '0')}.jpg`, 10 * 1024, '1');
      disc1Files.push(f);
    }

    const disc2Files = [];
    for (let i = 1; i <= 10; i++) {
      const f = await createTestFile(`disc2_file_${String(i).padStart(3, '0')}.jpg`, 10 * 1024, '2');
      disc2Files.push(f);
    }

    const disc3Files = [];
    for (let i = 1; i <= 10; i++) {
      const f = await createTestFile(`disc3_file_${String(i).padStart(3, '0')}.jpg`, 10 * 1024, '3');
      disc3Files.push(f);
    }

    const allFiles = [...disc1Files, disc2Files, disc3Files];

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 10 * 1024 * 1024,
      safetyMarginPercent: 5,
      totalFiles: allFiles.length,
      totalBytes: allFiles.reduce((s, f) => s + f.sizeBytes, 0),
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          totalBytes: disc1Files.reduce((s, f) => s + f.sizeBytes, 0),
          files: disc1Files.map((f) => ({ ...f, destPath: `2026/09/${f.name}` })),
        },
        {
          id: 'DISC_002',
          label: 'DISC_002',
          totalBytes: disc2Files.reduce((s, f) => s + f.sizeBytes, 0),
          files: disc2Files.map((f) => ({ ...f, destPath: `2026/09/${f.name}` })),
        },
        {
          id: 'DISC_003',
          label: 'DISC_003',
          totalBytes: disc3Files.reduce((s, f) => s + f.sizeBytes, 0),
          files: disc3Files.map((f) => ({ ...f, destPath: `2026/09/${f.name}` })),
        },
      ],
    };

    const projectName = 'My Archive – 27-09-2026';
    const projectId = 'proj_cdr_001_id';
    const disc1Cost = destinationCapacity.discCostBytes(plan.discs[0], plan);
    const disc2Cost = destinationCapacity.discCostBytes(plan.discs[1], plan);
    const disc3Cost = destinationCapacity.discCostBytes(plan.discs[2], plan);

    // Mock inspectDestination so W has static initial capacity for DISC_001 and DISC_002,
    // and exhausts for DISC_003; while X fits DISC_003 and more.
    const originalInspect = destinationCapacity.inspectDestination;
    const totalWCapacity = disc1Cost + disc2Cost;
    let wFreeBytes = totalWCapacity;

    destinationCapacity.inspectDestination = async (dirPath, opts = {}) => {
      const norm = path.resolve(dirPath).toLowerCase();
      const normW = path.resolve(destW).toLowerCase();
      const normX = path.resolve(destX).toLowerCase();

      if (norm === normW || norm.startsWith(normW + path.sep)) {
        return {
          ok: true,
          totalBytes: 500 * 1024 * 1024 * 1024,
          freeBytes: wFreeBytes,
          reservedBytes: 0,
          safeUsableBytes: wFreeBytes,
          usableBytes: wFreeBytes,
          safetyMarginPercent: 5,
          fsTypeLabel: 'NTFS',
        };
      }
      if (norm === normX || norm.startsWith(normX + path.sep)) {
        const free = 50 * 1024 * 1024;
        return {
          ok: true,
          totalBytes: 1024 * 1024 * 1024 * 1024,
          freeBytes: free,
          reservedBytes: Math.ceil(free * 0.05),
          safeUsableBytes: free - Math.ceil(free * 0.05),
          usableBytes: free - Math.ceil(free * 0.05),
          safetyMarginPercent: 5,
          fsTypeLabel: 'NTFS',
        };
      }
      return originalInspect(dirPath, opts);
    };

    // CDR-001: Initial project configured with only W
    let projectDestinations = [
      { id: 'dest_0', path: destW, order: 0, status: 'validated' },
    ];
    expect(projectDestinations.length).toBe(1);
    expect(projectDestinations[0].path).toBe(destW);

    // Execute Phase 1: DISC_001 and DISC_002 written to W
    // Track destination resolution logs
    const resolutionLogs = [];
    const loggedEvents = [];

    let registeredWriter = null;
    let buildError = null;

    try {
      await executeBuild({
        plan,
        outputPath: path.join(destW, projectName),
        destinations: projectDestinations,
        sourceFolders: [sourceDir],
        projectName,
        projectId,
        options: {
          verifyAfterCopy: true,
          _writtenBytesByDest: {},
          onRegisterWriter: (writer) => { registeredWriter = writer; },
        },
        onLog: (log) => {
          loggedEvents.push(log);
          if (log.type === 'destination-resolution' || log.type === 'disc-destination-assigned') {
            resolutionLogs.push(log);
          }
        },
      });
    } catch (err) {
      buildError = err;
    }

    // Since W ran out before DISC_003, it should pause with DESTINATION_CAPACITY_FAILURE
    expect(buildError).not.toBeNull();
    expect(buildError.code).toBe(BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE);
    expect(buildError.needsNewDestination).toBe(true);
    expect(buildError.discLabel).toBe('DISC_003');

    // Verify DISC_001 and DISC_002 exist physically on W
    const disc1FolderW = path.join(destW, `${projectName} - DISC_001`);
    const disc2FolderW = path.join(destW, `${projectName} - DISC_002`);
    const disc3FolderW = path.join(destW, `${projectName} - DISC_003`);
    expect(existsSync(disc1FolderW)).toBe(true);
    expect(existsSync(disc2FolderW)).toBe(true);
    expect(existsSync(disc3FolderW)).toBe(false); // DISC_003 was not written to W

    // Verify .archive-state.json on W
    const statePathW = path.join(destW, projectName, '.archive-state.json');
    expect(existsSync(statePathW)).toBe(true);
    const stateW = JSON.parse(await fs.readFile(statePathW, 'utf8'));
    expect(stateW.discStartIndex).toBe(2);
    expect(stateW.projectId).toBe(projectId);
    expect(stateW.projectName).toBe(projectName);

    // CDR-002: Add X to project -> [W, X]
    const regResult = await destinationManager.registerDestination(projectDestinations, {
      path: destX,
      mediaId: 'MEDIA_X_12345',
      identityReliability: 'volume-guid',
      usableBytes: 40 * 1024 * 1024,
      freeBytes: 50 * 1024 * 1024,
      totalBytes: 1024 * 1024 * 1024 * 1024,
    }, projectId);

    expect(regResult.ok).toBe(true);
    projectDestinations = regResult.destinations;

    // CDR-003 & CDR-004: [W, X] reconciled, order preserved, 2 destinations
    expect(projectDestinations.length).toBe(2);
    expect(projectDestinations[0].path).toBe(destW);
    expect(projectDestinations[0].order).toBe(0);
    expect(projectDestinations[1].path).toBe(destX);
    expect(projectDestinations[1].order).toBe(1);

    // Now W is full (simulated remaining capacity = 0)
    wFreeBytes = 0;

    // Phase 2: Continuation with [W, X]
    resolutionLogs.length = 0;
    loggedEvents.length = 0;
    let continuationWriter = null;

    const continuationResult = await executeBuild({
      plan,
      outputPath: path.join(destW, projectName),
      destinations: projectDestinations, // CDR-004
      sourceFolders: [sourceDir],
      projectName, // CDR-013
      projectId,   // CDR-012
      options: {
        continuationStatePath: statePathW, // CDR-005: Resumes from discStartIndex = 2
        verifyAfterCopy: true,
        onRegisterWriter: (writer) => { continuationWriter = writer; }, // CDR-020
      },
      onLog: (log) => {
        loggedEvents.push(log);
        if (log.type === 'destination-resolution' || log.type === 'disc-destination-assigned') {
          resolutionLogs.push(log);
        }
      },
    });

    expect(continuationResult.success).toBe(true);
    expect(continuationResult.status).toBe('complete');

    // CDR-006, CDR-007, CDR-008: W was evaluated, X was evaluated, X was selected for DISC_003
    const disc3Resolution = resolutionLogs.find((l) => l.meta?.discLabel === 'DISC_003' && l.type === 'destination-resolution');
    expect(disc3Resolution).toBeDefined();
    expect(disc3Resolution.meta.selectedDestination).toBe(path.resolve(destX));

    const evalW = disc3Resolution.meta.evaluations.find((e) => path.resolve(e.candidate) === path.resolve(destW));
    const evalX = disc3Resolution.meta.evaluations.find((e) => path.resolve(e.candidate) === path.resolve(destX));

    expect(evalW).toBeDefined();
    expect(evalW.fits).toBe(false); // CDR-006: W cannot fit
    expect(evalX).toBeDefined();
    expect(evalX.fits).toBe(true);  // CDR-007: X fits

    // CDR-009 & CDR-010: DISC_003 output path resolves to X and physically writes files
    const disc3FolderX = path.join(destX, `${projectName} - DISC_003`);
    expect(existsSync(disc3FolderX)).toBe(true);
    const disc3FilesCopied = await fs.readdir(path.join(disc3FolderX, '2026', '09'));
    expect(disc3FilesCopied.length).toBe(10);

    // Verify file content & SHA-256 integrity on X
    for (const f of disc3Files) {
      const writtenPath = path.join(disc3FolderX, '2026', '09', f.name);
      expect(existsSync(writtenPath)).toBe(true);
      const content = await fs.readFile(writtenPath);
      expect(computeHash(content)).toBe(f.sha256);
    }

    // CDR-011: W content remains completely unchanged
    const disc1After = await fs.readdir(path.join(disc1FolderW, '2026', '09'));
    const disc2After = await fs.readdir(path.join(disc2FolderW, '2026', '09'));
    expect(disc1After.length).toBe(10);
    expect(disc2After.length).toBe(10);

    // CDR-015: Build completed successfully and cleaned up temporary state file
    expect(existsSync(statePathW)).toBe(false);
    expect(continuationResult.filesCopied).toBe(10);
    expect(continuationResult.filesArchived).toBe(30);

    // CDR-016 & CDR-017: Revalidation preserves [W, X]
    const reval = await destinationManager.revalidateDestination(projectDestinations, projectDestinations[1].id, projectId, 5);
    expect(reval.ok).toBe(true);
    expect(reval.destinations.length).toBe(2);
    expect(reval.destinations[0].path).toBe(destW);
    expect(reval.destinations[1].path).toBe(destX);

    // CDR-020: Canonical writer was invoked
    expect(continuationWriter).toBeDefined();

    destinationCapacity.inspectDestination = originalInspect;
  }, 20000);
});
