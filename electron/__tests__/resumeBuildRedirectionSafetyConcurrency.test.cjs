const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { executeBuild, BUILD_ERROR_CODES, createCapacityMutex } = require('../buildExecution.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');
const destinationManager = require('../destinationManager.cjs');

describe('ArchiveMaster 3.0 — Joint Remediation N-1, N-2, N-3 (Redirection, Safety Margin, Concurrency)', () => {
  let tempDirs = [];

  const tmp = (prefix) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  const createSourceFile = async (dir, name, sizeBytes, fillByte = 0x55) => {
    const p = path.join(dir, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const buf = Buffer.alloc(sizeBytes, fillByte);
    fs.writeFileSync(p, buf);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    return { name, path: p, sizeBytes, sha256: hash };
  };

  afterEach(() => {
    for (const d of tempDirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {}
    }
    tempDirs = [];
  });

  // =========================================================================
  // N-1: AUTHORITATIVE EFFECTIVE DESTINATION & REDIRECTION ARCHITECTURE
  // =========================================================================
  describe('N-1: Authoritative Effective Destination and Copy Redirection', () => {
    it('N-1.1 (Mandatory 3-File Reproduction): Following redirection from d1 to d2, subsequent file f3 writes to d2 and NEVER to d1', async () => {
      const src = tmp('am-n1-1-src-');
      const d1 = tmp('am-n1-1-d1-');
      const d2 = tmp('am-n1-1-d2-');

      // Create 3 files of 10KB each
      const f1 = await createSourceFile(src, 'f1.dat', 10 * 1024, 0x11);
      const f2 = await createSourceFile(src, 'f2.dat', 10 * 1024, 0x22);
      const f3 = await createSourceFile(src, 'f3.dat', 10 * 1024, 0x33);

      const plan = {
        planId: 'plan_n1_1',
        totalFiles: 3,
        totalBytes: 30 * 1024,
        discs: [
          {
            id: 'DISC_001',
            label: 'DISC_001',
            destinationPath: d1,
            totalBytes: 30 * 1024,
            files: [f1, f2, f3],
          },
        ],
      };

      // Configure deterministic capacity map:
      // d1 has safe usable capacity = 2,107,392 bytes: exactly enough for DISC overhead (2MB = 2,097,152) + f1 (10,240).
      // When f1 completes, d1 has 0 bytes left.
      // f2 MUST redirect to d2.
      // f3 MUST write to d2 (and NOT attempt to write to d1).
      const discOverhead = 2 * 1024 * 1024;
      const d1Usable = discOverhead + (10 * 1024); // fits f1, exhausts d1 for f2 and f3
      const d1PlanningTotal = Math.ceil(d1Usable / 0.95);
      const d2PlanningTotal = 100 * 1024 * 1024;

      const capacityMap = {
        [d1]: { totalBytes: 50 * 1024 * 1024, freeBytes: 50 * 1024 * 1024, safetyMarginPercent: 5 },
        [d2]: { totalBytes: 50 * 1024 * 1024, freeBytes: 50 * 1024 * 1024, safetyMarginPercent: 5 },
      };

      let f1Copied = false;
      const writtenMap = { [d1]: 0, [d2]: 0 };
      const writtenProxy = new Proxy(writtenMap, {
        get(target, prop) {
          if (typeof prop === 'string' && path.resolve(prop).toLowerCase() === path.resolve(d1).toLowerCase() && f1Copied) {
            return 60 * 1024 * 1024; // d1 exhausted after f1 completes
          }
          return target[prop];
        },
      });

      const loggedEvents = [];
      const result = await executeBuild({
        plan,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n1_1',
        projectName: 'N1ReproProject',
        parallelCopies: 1,
        _destinationCapacityMap: capacityMap,
        _writtenBytesByDest: writtenProxy,
        destinations: [
          { id: 'dest_1', path: d1 },
          { id: 'dest_2', path: d2 },
        ],
        onProgress: (p) => {
          if (p.filesCopied >= 1) f1Copied = true;
        },
        onLog: (l) => loggedEvents.push(l),
      });

      expect(result.success).toBe(true);
      expect(result.filesCopied).toBe(3);

      // Verify redirection logged for f2
      const routedLog = loggedEvents.find((l) => l.type === 'file-destination-routed');
      expect(routedLog).toBeDefined();
      expect(routedLog.meta.fileName).toBe('f2.dat');
      expect(path.resolve(routedLog.meta.destinationPath).toLowerCase()).toBe(path.resolve(d2).toLowerCase());

      const discFolder = 'N1ReproProject - DISC_001';

      // 1. f1 must be in d1, NOT in d2
      const f1InD1 = path.join(d1, discFolder, 'f1.dat');
      const f1InD2 = path.join(d2, discFolder, 'f1.dat');
      expect(fs.existsSync(f1InD1)).toBe(true);
      expect(fs.statSync(f1InD1).size).toBe(10 * 1024);
      expect(fs.existsSync(f1InD2)).toBe(false);

      // 2. f2 must be in d2, NOT in d1
      const f2InD1 = path.join(d1, discFolder, 'f2.dat');
      const f2InD2 = path.join(d2, discFolder, 'f2.dat');
      expect(fs.existsSync(f2InD2)).toBe(true);
      expect(fs.statSync(f2InD2).size).toBe(10 * 1024);
      expect(fs.existsSync(f2InD1)).toBe(false);

      // 3. CRITICAL BUG REPRO CHECK:
      // In the defective candidate, f3 was written to d1 because destFile was pre-bound to d1.
      // Under the Authoritative Effective Destination fix:
      // f3 MUST be in d2, and MUST NEVER be in d1!
      const f3InD1 = path.join(d1, discFolder, 'f3.dat');
      const f3InD2 = path.join(d2, discFolder, 'f3.dat');
      expect(fs.existsSync(f3InD2)).toBe(true);
      expect(fs.statSync(f3InD2).size).toBe(10 * 1024);
      expect(fs.existsSync(f3InD1)).toBe(false); // ABSOLUTE INVARIANT: f3 is NOT in d1!

      // 4. destinationMapping reflects d2
      expect(path.resolve(result.destinationMapping['DISC_001']).toLowerCase()).toBe(path.resolve(d2).toLowerCase());
    });

    it('N-1.2: Redirection updates destinationMapping, in-flight reservations, and ledger coherently', async () => {
      const src = tmp('am-n1-2-src-');
      const d1 = tmp('am-n1-2-d1-');
      const d2 = tmp('am-n1-2-d2-');

      const f1 = await createSourceFile(src, 'data1.bin', 10 * 1024, 0xAA);
      const f2 = await createSourceFile(src, 'data2.bin', 10 * 1024, 0xBB);

      const plan = {
        planId: 'plan_n1_2',
        totalFiles: 2,
        totalBytes: 20 * 1024,
        discs: [
          {
            id: 'DISC_001',
            label: 'DISC_001',
            destinationPath: d1,
            totalBytes: 20 * 1024,
            files: [f1, f2],
          },
        ],
      };

      const capacityMap = {
        [d1]: { totalBytes: 50 * 1024 * 1024, freeBytes: 50 * 1024 * 1024, safetyMarginPercent: 5 },
        [d2]: { totalBytes: 50 * 1024 * 1024, freeBytes: 50 * 1024 * 1024, safetyMarginPercent: 5 },
      };

      let f1Copied = false;
      const writtenMap = { [d1]: 0, [d2]: 0 };
      const writtenProxy = new Proxy(writtenMap, {
        get(target, prop) {
          if (typeof prop === 'string' && path.resolve(prop).toLowerCase() === path.resolve(d1).toLowerCase() && f1Copied) {
            return 60 * 1024 * 1024;
          }
          return target[prop];
        },
      });

      const inFlightEvents = [];
      const inFlightRef = {};

      const result = await executeBuild({
        plan,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n1_2',
        projectName: 'N1MappingProject',
        parallelCopies: 1,
        _destinationCapacityMap: capacityMap,
        _writtenBytesByDest: writtenProxy,
        _inFlightRef: inFlightRef,
        _onInFlightChange: (ev) => inFlightEvents.push(ev),
        destinations: [
          { id: 'dest_1', path: d1 },
          { id: 'dest_2', path: d2 },
        ],
        onProgress: (p) => {
          if (p.filesCopied >= 1) f1Copied = true;
        },
      });

      expect(result.success).toBe(true);
      expect(result.filesCopied).toBe(2);

      // Verify in-flight events occurred on d1 for f1 and on d2 for f2
      const d1Reserves = inFlightEvents.filter((e) => e.action === 'reserve' && path.resolve(e.destPath).toLowerCase() === path.resolve(d1).toLowerCase());
      const d2Reserves = inFlightEvents.filter((e) => e.action === 'reserve' && path.resolve(e.destPath).toLowerCase() === path.resolve(d2).toLowerCase());
      expect(d1Reserves.length).toBe(1);
      expect(d2Reserves.length).toBe(1);

      // Verify zero leak after completion
      expect(inFlightRef.getInFlightBytes(d1)).toBe(0);
      expect(inFlightRef.getInFlightBytes(d2)).toBe(0);

      // DISC_001 mapping was updated to d2
      expect(path.resolve(result.destinationMapping['DISC_001']).toLowerCase()).toBe(path.resolve(d2).toLowerCase());
    });

    it('N-1.3: Collision / Idempotency on redirected destination skips already verified matching file', async () => {
      const src = tmp('am-n1-3-src-');
      const d1 = tmp('am-n1-3-d1-');
      const d2 = tmp('am-n1-3-d2-');

      const f1 = await createSourceFile(src, 'f1.dat', 10 * 1024, 0x11);
      const f2 = await createSourceFile(src, 'f2.dat', 10 * 1024, 0x22);

      // Pre-seed f2.dat in d2 with identical content (e.g. from an earlier interrupted run)
      const d2DiscDir = path.join(d2, 'N1IdempotentProject - DISC_001');
      fs.mkdirSync(d2DiscDir, { recursive: true });
      fs.writeFileSync(path.join(d2DiscDir, 'f2.dat'), Buffer.alloc(10 * 1024, 0x22));

      const plan = {
        planId: 'plan_n1_3',
        totalFiles: 2,
        totalBytes: 20 * 1024,
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: 20 * 1024, files: [f1, f2] },
        ],
      };

      const capacityMap = {
        [d1]: { totalBytes: 50 * 1024 * 1024, freeBytes: 50 * 1024 * 1024, safetyMarginPercent: 5 },
        [d2]: { totalBytes: 50 * 1024 * 1024, freeBytes: 50 * 1024 * 1024, safetyMarginPercent: 5 },
      };

      let f1Copied = false;
      const writtenMap = { [d1]: 0, [d2]: 0 };
      const writtenProxy = new Proxy(writtenMap, {
        get(target, prop) {
          if (typeof prop === 'string' && path.resolve(prop).toLowerCase() === path.resolve(d1).toLowerCase() && f1Copied) {
            return 60 * 1024 * 1024;
          }
          return target[prop];
        },
      });

      const result = await executeBuild({
        plan,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n1_3',
        projectName: 'N1IdempotentProject',
        parallelCopies: 1,
        _destinationCapacityMap: capacityMap,
        _writtenBytesByDest: writtenProxy,
        destinations: [{ id: 'dest_1', path: d1 }, { id: 'dest_2', path: d2 }],
        onProgress: (p) => {
          if (p.filesCopied >= 1) f1Copied = true;
        },
      });

      expect(result.success).toBe(true);
      expect(result.filesCopied).toBe(2);
      expect(fs.existsSync(path.join(d1, 'N1IdempotentProject - DISC_001', 'f1.dat'))).toBe(true);
      expect(fs.existsSync(path.join(d2, 'N1IdempotentProject - DISC_001', 'f2.dat'))).toBe(true);
    });

    it('N-1.4: Collision with different content on redirected destination is detected as BLOCKING conflict', async () => {
      const src = tmp('am-n1-4-src-');
      const d1 = tmp('am-n1-4-d1-');
      const d2 = tmp('am-n1-4-d2-');

      const f1 = await createSourceFile(src, 'f1.dat', 10 * 1024, 0x11);
      const f2 = await createSourceFile(src, 'f2.dat', 10 * 1024, 0x22);

      // Pre-seed f2.dat on d2 with DIFFERENT content (collision on redirected destination!)
      const d2DiscDir = path.join(d2, 'N1CollisionProject - DISC_001');
      fs.mkdirSync(d2DiscDir, { recursive: true });
      fs.writeFileSync(path.join(d2DiscDir, 'f2.dat'), Buffer.alloc(10 * 1024, 0x99));

      const plan = {
        planId: 'plan_n1_4',
        totalFiles: 2,
        totalBytes: 20 * 1024,
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: 20 * 1024, files: [f1, f2] },
        ],
      };

      const capacityMap = {
        [d1]: { totalBytes: 50 * 1024 * 1024, freeBytes: 50 * 1024 * 1024, safetyMarginPercent: 5 },
        [d2]: { totalBytes: 50 * 1024 * 1024, freeBytes: 50 * 1024 * 1024, safetyMarginPercent: 5 },
      };

      let f1Copied = false;
      const writtenMap = { [d1]: 0, [d2]: 0 };
      const writtenProxy = new Proxy(writtenMap, {
        get(target, prop) {
          if (typeof prop === 'string' && path.resolve(prop).toLowerCase() === path.resolve(d1).toLowerCase() && f1Copied) {
            return 60 * 1024 * 1024; // d1 exhausted after f1 completes
          }
          return target[prop];
        },
      });

      const loggedEvents = [];
      const result = await executeBuild({
        plan,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n1_4',
        projectName: 'N1CollisionProject',
        parallelCopies: 1,
        _destinationCapacityMap: capacityMap,
        _writtenBytesByDest: writtenProxy,
        destinations: [{ id: 'dest_1', path: d1 }, { id: 'dest_2', path: d2 }],
        onProgress: (p) => {
          if (p.filesCopied >= 1) f1Copied = true;
        },
        onLog: (l) => loggedEvents.push(l),
      });

      // 1. Verify DISC_001 was initially assigned to d1
      const discAssignedLog = loggedEvents.find((l) => l.type === 'disc-destination-assigned');
      expect(discAssignedLog).toBeDefined();
      expect(path.resolve(discAssignedLog.meta.destination).toLowerCase()).toBe(path.resolve(d1).toLowerCase());

      // 2. Verify f1 was written to d1, NOT d2
      const f1OnD1 = path.join(d1, 'N1CollisionProject - DISC_001', 'f1.dat');
      const f1OnD2 = path.join(d2, 'N1CollisionProject - DISC_001', 'f1.dat');
      expect(fs.existsSync(f1OnD1)).toBe(true);
      expect(fs.statSync(f1OnD1).size).toBe(10 * 1024);
      expect(fs.existsSync(f1OnD2)).toBe(false);

      // 3. Verify redirection was triggered for f2 to d2
      const routedLog = loggedEvents.find((l) => l.type === 'file-destination-routed');
      expect(routedLog).toBeDefined();
      expect(routedLog.meta.fileName).toBe('f2.dat');
      expect(path.resolve(routedLog.meta.destinationPath).toLowerCase()).toBe(path.resolve(d2).toLowerCase());

      // 4. Verify collision on d2 was detected as BLOCKING conflict
      expect(result.errors.length).toBeGreaterThan(0);
      const collisionErr = result.errors.find((e) => e.code === BUILD_ERROR_CODES.FILE_COLLISION);
      expect(collisionErr).toBeDefined();
      expect(collisionErr.file).toBe(f2.path);

      // 5. Verify pre-existing colliding file on d2 was NOT overwritten
      const f2OnD2 = path.join(d2, 'N1CollisionProject - DISC_001', 'f2.dat');
      expect(fs.existsSync(f2OnD2)).toBe(true);
      const content = fs.readFileSync(f2OnD2);
      expect(content[0]).toBe(0x99); // Still original colliding byte

      // 6. Verify f2 was never written to d1
      const f2OnD1 = path.join(d1, 'N1CollisionProject - DISC_001', 'f2.dat');
      expect(fs.existsSync(f2OnD1)).toBe(false);
    });

    it('N-1.5: Large file exceeding usable space on all configured destinations pauses safely', async () => {
      const src = tmp('am-n1-5-src-');
      const d1 = tmp('am-n1-5-d1-');
      const d2 = tmp('am-n1-5-d2-');

      const f1 = await createSourceFile(src, 'f1.dat', 10 * 1024, 0x11);
      const f2 = await createSourceFile(src, 'f2_huge.dat', 50 * 1024 * 1024, 0x22);

      const plan = {
        planId: 'plan_n1_5',
        totalFiles: 2,
        totalBytes: (10 * 1024) + (50 * 1024 * 1024),
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: 60 * 1024 * 1024, files: [f1, f2] },
        ],
      };

      // Both d1 and d2 have safe capacity smaller than f2_huge (50MB)
      const capacityMap = {
        [d1]: { totalBytes: 30 * 1024 * 1024, freeBytes: 30 * 1024 * 1024, safetyMarginPercent: 5 },
        [d2]: { totalBytes: 30 * 1024 * 1024, freeBytes: 30 * 1024 * 1024, safetyMarginPercent: 5 },
      };

      let progressEvent = null;
      let errorThrown = null;
      try {
        await executeBuild({
          plan,
          outputPath: d1,
          sourceFolders: [src],
          projectId: 'proj_n1_5',
          projectName: 'N1PauseProject',
          parallelCopies: 1,
          _destinationCapacityMap: capacityMap,
          destinations: [{ id: 'dest_1', path: d1 }, { id: 'dest_2', path: d2 }],
          onProgress: (p) => {
            if (p.needsNewDestination) progressEvent = p;
          },
        });
      } catch (err) {
        errorThrown = err;
      }

      expect(errorThrown).toBeDefined();
      expect(errorThrown.code).toBe(BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE);
      expect(progressEvent).toBeDefined();
      expect(progressEvent.status).toBe('needs-new-destination');
      expect(progressEvent.largeFile).toBeDefined();
      expect(progressEvent.largeFile.name).toBe('f2_huge.dat');
    });
  });

  // =========================================================================
  // N-2: END-TO-END SAFETY MARGIN COVERAGE (Exact Usable Capacity Limits)
  // =========================================================================
  describe('N-2: End-to-End Safety Margin Enforcement', () => {
    it('N-2.1: Exactly on the safe usable limit (inclusive rule) — SUCCEEDS', async () => {
      const src = tmp('am-n2-1-src-');
      const d1 = tmp('am-n2-1-d1-');

      // Given planning total = 3,000,000 bytes with 5% safety margin:
      // reservedBytes = Math.ceil(3,000,000 * 0.05) = 150,000
      // safeUsableBytes = 3,000,000 - 150,000 = 2,850,000 bytes.
      // Disc overhead = 2 * 1024 * 1024 = 2,097,152 bytes.
      // Remaining usable space for planned file = 2,850,000 - 2,097,152 = 752,848 bytes.
      const discOverhead = 2 * 1024 * 1024;
      const exactFileSize = 752848;
      const f1 = await createSourceFile(src, 'exact_limit.dat', exactFileSize, 0x44);

      const plan = {
        planId: 'plan_n2_1',
        totalFiles: 1,
        totalBytes: exactFileSize,
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: exactFileSize, files: [f1] },
        ],
      };

      const capacityMap = {
        [d1]: { totalBytes: 3000000, freeBytes: 3000000, safetyMarginPercent: 5 },
      };

      const result = await executeBuild({
        plan,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n2_1',
        projectName: 'ExactLimitProject',
        safetyMargin: 5,
        _destinationCapacityMap: capacityMap,
        destinations: [{ id: 'dest_1', path: d1 }],
      });

      expect(result.success).toBe(true);
      expect(result.filesCopied).toBe(1);
      const writtenPath = path.join(d1, 'ExactLimitProject - DISC_001', 'exact_limit.dat');
      expect(fs.existsSync(writtenPath)).toBe(true);
      expect(fs.statSync(writtenPath).size).toBe(exactFileSize);
    });

    it('N-2.2: Exactly 1 byte above the safe usable limit — BLOCKED / REDIRECTED to alternative destination', async () => {
      const src = tmp('am-n2-2-src-');
      const d1 = tmp('am-n2-2-d1-');
      const d2 = tmp('am-n2-2-d2-');

      // Remaining usable space on d1 is 752,848 bytes.
      // File size is 752,849 bytes: EXACTLY 1 byte above the limit!
      const overLimitSize = 752849;
      const f1 = await createSourceFile(src, 'over_limit.dat', overLimitSize, 0x55);

      const plan = {
        planId: 'plan_n2_2',
        totalFiles: 1,
        totalBytes: overLimitSize,
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: overLimitSize, files: [f1] },
        ],
      };

      const capacityMap = {
        [d1]: { totalBytes: 3000000, freeBytes: 3000000, safetyMarginPercent: 5 },
        [d2]: { totalBytes: 50000000, freeBytes: 50000000, safetyMarginPercent: 5 },
      };

      const result = await executeBuild({
        plan,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n2_2',
        projectName: 'OverLimitProject',
        safetyMargin: 5,
        _destinationCapacityMap: capacityMap,
        destinations: [{ id: 'dest_1', path: d1 }, { id: 'dest_2', path: d2 }],
      });

      expect(result.success).toBe(true);
      expect(result.filesCopied).toBe(1);

      // File was redirected to d2 because d1 lacked that single byte!
      const onD1 = path.join(d1, 'OverLimitProject - DISC_001', 'over_limit.dat');
      const onD2 = path.join(d2, 'OverLimitProject - DISC_001', 'over_limit.dat');
      expect(fs.existsSync(onD2)).toBe(true);
      expect(fs.statSync(onD2).size).toBe(overLimitSize);
      expect(fs.existsSync(onD1)).toBe(false);
    });

    it('N-2.3: Strictly 1 byte below safe usable limit — SUCCEEDS on primary destination', async () => {
      const src = tmp('am-n2-3-src-');
      const d1 = tmp('am-n2-3-d1-');

      // 1 byte below exact limit: 752,847 bytes
      const belowLimitSize = 752847;
      const f1 = await createSourceFile(src, 'below_limit.dat', belowLimitSize, 0x66);

      const plan = {
        planId: 'plan_n2_3',
        totalFiles: 1,
        totalBytes: belowLimitSize,
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: belowLimitSize, files: [f1] },
        ],
      };

      const capacityMap = {
        [d1]: { totalBytes: 3000000, freeBytes: 3000000, safetyMarginPercent: 5 },
      };

      const result = await executeBuild({
        plan,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n2_3',
        projectName: 'BelowLimitProject',
        safetyMargin: 5,
        _destinationCapacityMap: capacityMap,
        destinations: [{ id: 'dest_1', path: d1 }],
      });

      expect(result.success).toBe(true);
      expect(result.filesCopied).toBe(1);
      const onD1 = path.join(d1, 'BelowLimitProject - DISC_001', 'below_limit.dat');
      expect(fs.existsSync(onD1)).toBe(true);
      expect(fs.statSync(onD1).size).toBe(belowLimitSize);
    });

    it('N-2.4: Custom Size + Safety Margin interaction tested deterministically', async () => {
      const src = tmp('am-n2-4-src-');
      const d1 = tmp('am-n2-4-d1-');

      // Physical free = 10,000,000 bytes, but Custom Size = 3,000,000 bytes.
      // 5% Safety Margin applies to the Custom Size cap:
      // planningTotal = 3,000,000
      // reserved = 150,000
      // safeUsable = 2,850,000
      // Disc overhead = 2,097,152
      // Usable file budget = 752,848 bytes.
      const exactFileSize = 752848;
      const f1 = await createSourceFile(src, 'custom_size_fit.dat', exactFileSize, 0x77);

      const plan = {
        planId: 'plan_n2_4',
        totalFiles: 1,
        totalBytes: exactFileSize,
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: exactFileSize, files: [f1] },
        ],
      };

      const capacityMap = {
        [d1]: {
          totalBytes: 10000000,
          freeBytes: 10000000,
          customSizeBytes: 3000000,
          safetyMarginPercent: 5,
        },
      };

      const result = await executeBuild({
        plan,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n2_4',
        projectName: 'CustomSizeProject',
        safetyMargin: 5,
        _destinationCapacityMap: capacityMap,
        destinations: [{ id: 'dest_1', path: d1 }],
      });

      expect(result.success).toBe(true);
      expect(result.filesCopied).toBe(1);
    });

    it('N-2.5: Safety Margin is applied exactly once end-to-end without double-discounting or live statfs reliance', async () => {
      const src = tmp('am-n2-5-src-');
      const d1 = tmp('am-n2-5-d1-');
      const d2 = tmp('am-n2-5-d2-');

      // Total planning free space = 10,000,000 bytes.
      // Safety margin: 10% (safetyMargin: 10).
      // Configured 10% reserve = 1,000,000 bytes.
      // Safe usable capacity = 10,000,000 - 1,000,000 = 9,000,000 bytes.
      // Disc metadata overhead = 2 * 1024 * 1024 = 2,097,152 bytes (PER_DISC_METADATA_OVERHEAD_BYTES).
      // Remaining exact usable file budget on d1 = 9,000,000 - 2,097,152 = 6,902,848 bytes.
      const exactFitSize = 6902848;
      const f1 = await createSourceFile(src, 'exact_margin_fit.dat', exactFitSize, 0x88);

      const planFit = {
        planId: 'plan_n2_5_fit',
        totalFiles: 1,
        totalBytes: exactFitSize,
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: exactFitSize, files: [f1] },
        ],
      };

      const capacityMap = {
        [d1]: { totalBytes: 10000000, freeBytes: 10000000, safetyMarginPercent: 10 },
        [d2]: { totalBytes: 50000000, freeBytes: 50000000, safetyMarginPercent: 10 },
      };

      // Sub-test 1: File of exact fit size SUCCEEDS and writes physically to d1
      // If Safety Margin had been double-discounted (e.g. 10% then 10% again = 8.1MB, or 10% deducted twice),
      // safe usable would be only ~6.0MB and this 6.9MB file would fail.
      const resultFit = await executeBuild({
        plan: planFit,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n2_5_fit',
        projectName: 'MarginExactFitProject',
        safetyMargin: 10,
        _destinationCapacityMap: capacityMap,
        destinations: [{ id: 'dest_1', path: d1 }, { id: 'dest_2', path: d2 }],
      });

      expect(resultFit.success).toBe(true);
      expect(resultFit.filesCopied).toBe(1);
      const fileOnD1 = path.join(d1, 'MarginExactFitProject - DISC_001', 'exact_margin_fit.dat');
      expect(fs.existsSync(fileOnD1)).toBe(true);
      expect(fs.statSync(fileOnD1).size).toBe(exactFitSize);

      // Sub-test 2: File of exactly 1 byte over the safe usable limit (6,902,849 bytes)
      // penetrates into the 10% safety reserve (1,000,000 bytes).
      // Primary destination d1 MUST reject the file and redirect to d2, proving strict boundary enforcement.
      const overMarginSize = 6902849;
      const f2 = await createSourceFile(src, 'over_margin.dat', overMarginSize, 0x99);

      const planOver = {
        planId: 'plan_n2_5_over',
        totalFiles: 1,
        totalBytes: overMarginSize,
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: overMarginSize, files: [f2] },
        ],
      };

      const resultOver = await executeBuild({
        plan: planOver,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n2_5_over',
        projectName: 'MarginOverProject',
        safetyMargin: 10,
        _destinationCapacityMap: capacityMap,
        destinations: [{ id: 'dest_1', path: d1 }, { id: 'dest_2', path: d2 }],
      });

      expect(resultOver.success).toBe(true);
      expect(resultOver.filesCopied).toBe(1);

      // d1 must NOT contain over_margin.dat (10% safety reserve remained untouched)
      const overOnD1 = path.join(d1, 'MarginOverProject - DISC_001', 'over_margin.dat');
      expect(fs.existsSync(overOnD1)).toBe(false);

      // d2 MUST contain over_margin.dat (redirected destination)
      const overOnD2 = path.join(d2, 'MarginOverProject - DISC_001', 'over_margin.dat');
      expect(fs.existsSync(overOnD2)).toBe(true);
      expect(fs.statSync(overOnD2).size).toBe(overMarginSize);
    });
  });

  // =========================================================================
  // N-3: CONCURRENCY, FIFO MUTEX & IN-FLIGHT RESERVATION LEDGER
  // =========================================================================
  describe('N-3: Concurrency, FIFO Mutex and In-Flight Ledger', () => {
    it('N-3.1: Strict FIFO Lock Order Proof with Promise Barriers', async () => {
      const mutex = createCapacityMutex();
      const executionOrder = [];
      const holdBarriers = [];

      // Create 4 asynchronous workers contending for the mutex
      const createWorker = (id) => {
        let releaseHold;
        const holdPromise = new Promise((resolve) => {
          releaseHold = resolve;
        });
        holdBarriers.push(releaseHold);

        return (async () => {
          const unlock = await mutex.acquire();
          executionOrder.push(`enter_${id}`);
          await holdPromise;
          executionOrder.push(`exit_${id}`);
          unlock();
        })();
      };

      // Launch workers 1, 2, 3, 4 sequentially to establish FIFO queue
      const w1 = createWorker(1);
      const w2 = createWorker(2);
      const w3 = createWorker(3);
      const w4 = createWorker(4);

      // Microtask tick: worker 1 must have acquired
      await new Promise((r) => setImmediate(r));
      expect(executionOrder).toEqual(['enter_1']);

      // Release worker 1 hold -> worker 2 enters
      holdBarriers[0]();
      await new Promise((r) => setImmediate(r));
      expect(executionOrder).toEqual(['enter_1', 'exit_1', 'enter_2']);

      // Release worker 2 hold -> worker 3 enters
      holdBarriers[1]();
      await new Promise((r) => setImmediate(r));
      expect(executionOrder).toEqual(['enter_1', 'exit_1', 'enter_2', 'exit_2', 'enter_3']);

      // Release worker 3 hold -> worker 4 enters
      holdBarriers[2]();
      await new Promise((r) => setImmediate(r));
      expect(executionOrder).toEqual(['enter_1', 'exit_1', 'enter_2', 'exit_2', 'enter_3', 'exit_3', 'enter_4']);

      // Release worker 4 hold -> all complete
      holdBarriers[3]();
      await Promise.all([w1, w2, w3, w4]);
      expect(executionOrder).toEqual([
        'enter_1', 'exit_1',
        'enter_2', 'exit_2',
        'enter_3', 'exit_3',
        'enter_4', 'exit_4',
      ]);
    });

    it('N-3.2: Genuine ENOSPC Simulation releases reservation in finally block and marks destination exhausted (Non-Tautological)', async () => {
      const src = tmp('am-n3-2-src-');
      const d1 = tmp('am-n3-2-d1-');

      const f1 = await createSourceFile(src, 'enospc_target.dat', 15 * 1024, 0xEE);
      const plan = {
        planId: 'plan_n3_2',
        totalFiles: 1,
        totalBytes: 15 * 1024,
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: 15 * 1024, files: [f1] },
        ],
      };

      const inFlightRef = {};
      let caughtErr = null;

      try {
        await executeBuild({
          plan,
          outputPath: d1,
          sourceFolders: [src],
          projectId: 'proj_n3_2',
          projectName: 'TrueENOSPCProject',
          parallelCopies: 2,
          _inFlightRef: inFlightRef,
          // Genuine ENOSPC injection hook in copyOne atomic write (NO EISDIR substitute)
          _simulateCopyError: {
            '*': { code: 'ENOSPC', message: 'No space left on device (simulated ENOSPC)' },
          },
          destinations: [{ id: 'dest_1', path: d1 }],
        });
      } catch (err) {
        caughtErr = err;
      }

      // Assert real values without tautologies:
      expect(caughtErr).toBeDefined();
      expect(caughtErr.code).toBe(BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE);
      expect(caughtErr.message).toMatch(/ENOSPC/i);
      expect(caughtErr.needsNewDestination).toBe(true);

      // Verify destination was marked exhausted
      const d1Norm = path.resolve(d1).toLowerCase();
      const exhausted = caughtErr.exhaustedDestinations.map((p) => path.resolve(p).toLowerCase());
      expect(exhausted.some((p) => p === d1Norm || p.startsWith(d1Norm) || d1Norm.startsWith(p))).toBe(true);

      // Verify in-flight reservation was released in the finally block (leak-free)
      expect(inFlightRef.getInFlightBytes(d1)).toBe(0);
    });

    it('N-3.3: In-Flight Reservation Ledger Observability during Active Concurrent Writes', async () => {
      const src = tmp('am-n3-3-src-');
      const d1 = tmp('am-n3-3-d1-');

      const files = [];
      for (let i = 0; i < 6; i++) {
        files.push(await createSourceFile(src, `ledger_${i}.dat`, 10 * 1024, i));
      }

      const plan = {
        planId: 'plan_n3_3',
        totalFiles: 6,
        totalBytes: 60 * 1024,
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: 60 * 1024, files },
        ],
      };

      const inFlightChanges = [];
      const inFlightRef = {};

      const result = await executeBuild({
        plan,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n3_3',
        projectName: 'LedgerProject',
        parallelCopies: 4,
        _inFlightRef: inFlightRef,
        _onInFlightChange: (ev) => inFlightChanges.push(ev),
        destinations: [{ id: 'dest_1', path: d1 }],
      });

      expect(result.success).toBe(true);
      expect(result.filesCopied).toBe(6);

      // Verify reservations occurred
      const reserves = inFlightChanges.filter((e) => e.action === 'reserve');
      const releases = inFlightChanges.filter((e) => e.action === 'release');
      expect(reserves.length).toBe(6);
      expect(releases.length).toBe(6);

      // Each reservation reserved 10KB
      for (const r of reserves) {
        expect(r.bytes).toBe(10 * 1024);
      }

      // Verify final in-flight bytes is strictly 0
      expect(inFlightRef.getInFlightBytes(d1)).toBe(0);
    });

    it('N-3.4: Cancellation during active multi-worker write releases all reservations and allows clean restart', async () => {
      const src = tmp('am-n3-4-src-');
      const d1 = tmp('am-n3-4-d1-');

      const files = [];
      for (let i = 0; i < 6; i++) {
        files.push(await createSourceFile(src, `cancel_${i}.dat`, 10 * 1024, i));
      }

      const plan = {
        planId: 'plan_n3_4',
        totalFiles: 6,
        totalBytes: 60 * 1024,
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: 60 * 1024, files },
        ],
      };

      const inFlightRef = {};

      // Stop after 2 files copied
      const cancelRes = await executeBuild({
        plan,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n3_4',
        projectName: 'CancelProject',
        parallelCopies: 3,
        _inFlightRef: inFlightRef,
        shouldStop: ({ cumulativeCopied }) => cumulativeCopied >= 2,
        destinations: [{ id: 'dest_1', path: d1 }],
      });

      expect(cancelRes.canceled).toBe(true);

      // In-flight bytes must be 0 immediately after cancellation
      expect(inFlightRef.getInFlightBytes(d1)).toBe(0);

      // Clean restart / resume must succeed and complete all 6 files
      const resumeRes = await executeBuild({
        plan,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n3_4',
        projectName: 'CancelProject',
        parallelCopies: 3,
        _inFlightRef: inFlightRef,
        destinations: [{ id: 'dest_1', path: d1 }],
      });

      expect(resumeRes.success).toBe(true);
      expect(resumeRes.filesArchived).toBe(6);
      expect(inFlightRef.getInFlightBytes(d1)).toBe(0);
    });

    it('N-3.5: Concurrent Overcommit Prevention Under High Parallelism (parallelCopies = 4)', async () => {
      const src = tmp('am-n3-5-src-');
      const d1 = tmp('am-n3-5-d1-');
      const d2 = tmp('am-n3-5-d2-');

      // 4 files of 10KB each (total 40KB)
      const files = [];
      for (let i = 0; i < 4; i++) {
        files.push(await createSourceFile(src, `compete_${i}.dat`, 10 * 1024, 0x10 + i));
      }

      const plan = {
        planId: 'plan_n3_5',
        totalFiles: 4,
        totalBytes: 40 * 1024,
        discs: [
          { id: 'DISC_001', label: 'DISC_001', destinationPath: d1, totalBytes: 40 * 1024, files },
        ],
      };

      // Both d1 and d2 initially have 50MB safe usable space.
      // This ensures d1 easily passes initial disc selection (discCost = 40KB + 2MB overhead).
      const capacityMap = {
        [d1]: { totalBytes: 50 * 1024 * 1024, freeBytes: 50 * 1024 * 1024, safetyMarginPercent: 5 },
        [d2]: { totalBytes: 50 * 1024 * 1024, freeBytes: 50 * 1024 * 1024, safetyMarginPercent: 5 },
      };

      const normD1 = path.resolve(d1).toLowerCase();
      const normD2 = path.resolve(d2).toLowerCase();
      const writtenMap = { [normD1]: 0, [normD2]: 0 };

      // In-flight tracking to observe peak reservations on d1 under concurrency
      let currentInFlightD1 = 0;
      let peakInFlightD1 = 0;
      const inFlightRef = {};
      const loggedEvents = [];

      const result = await executeBuild({
        plan,
        outputPath: d1,
        sourceFolders: [src],
        projectId: 'proj_n3_5',
        projectName: 'NoOvercommitConcurrentProject',
        parallelCopies: 4,
        _destinationCapacityMap: capacityMap,
        _writtenBytesByDest: writtenMap,
        _inFlightRef: inFlightRef,
        _onInFlightChange: (ev) => {
          if (path.resolve(ev.destPath).toLowerCase() === normD1) {
            if (ev.action === 'reserve') {
              currentInFlightD1 += ev.bytes;
              if (currentInFlightD1 > peakInFlightD1) {
                peakInFlightD1 = currentInFlightD1;
              }
            } else if (ev.action === 'release') {
              currentInFlightD1 -= ev.bytes;
            }
          }
        },
        destinations: [
          { id: 'dest_1', path: d1 },
          { id: 'dest_2', path: d2 },
        ],
        onLog: (l) => {
          loggedEvents.push(l);
          // When DISC_001 starts, establish an exact file budget of 25KB on d1
          if (l.type === 'disc-started') {
            const safeUsableD1 = Math.floor(50 * 1024 * 1024 * 0.95);
            const budgetD1 = 25 * 1024; // Exactly 25KB usable budget on d1
            writtenMap[normD1] = safeUsableD1 - budgetD1;
          }
        },
      });

      expect(result.success).toBe(true);
      expect(result.filesCopied).toBe(4);

      // 1. Verify DISC_001 was initially selected and assigned to d1
      const discAssignedLog = loggedEvents.find((l) => l.type === 'disc-destination-assigned');
      expect(discAssignedLog).toBeDefined();
      expect(path.resolve(discAssignedLog.meta.destination).toLowerCase()).toBe(normD1);

      // 2. Verify file-destination-routed events occurred for redirected files
      const routedLogs = loggedEvents.filter((l) => l.type === 'file-destination-routed');
      expect(routedLogs.length).toBeGreaterThan(0);
      for (const rl of routedLogs) {
        expect(path.resolve(rl.meta.destinationPath).toLowerCase()).toBe(normD2);
      }

      // 3. Verify exact distribution: d1 has exactly 2 files (20KB <= 25KB budget), d2 has exactly 2 files
      const discFolder = 'NoOvercommitConcurrentProject - DISC_001';
      const onD1 = files.filter((f) => fs.existsSync(path.join(d1, discFolder, f.name)));
      const onD2 = files.filter((f) => fs.existsSync(path.join(d2, discFolder, f.name)));

      expect(onD1.length).toBe(2);
      expect(onD2.length).toBe(2);
      expect(onD1.length).toBeGreaterThan(0);
      expect(onD2.length).toBeGreaterThan(0);
      expect(onD1.length + onD2.length).toBe(4);

      // 4. Verify peak in-flight reservations on d1 never exceeded the 25KB budget
      expect(peakInFlightD1).toBeLessThanOrEqual(25 * 1024);
      expect(peakInFlightD1).toBeGreaterThanOrEqual(10 * 1024);

      // 5. Verify total bytes written to d1 strictly respect the 25KB limit
      const bytesOnD1 = onD1.reduce((sum, f) => sum + f.sizeBytes, 0);
      expect(bytesOnD1).toBe(20 * 1024);
      expect(bytesOnD1).toBeLessThanOrEqual(25 * 1024);

      // 6. Verify zero leak on all destinations
      expect(inFlightRef.getInFlightBytes(d1)).toBe(0);
      expect(inFlightRef.getInFlightBytes(d2)).toBe(0);
    });
  });
});
