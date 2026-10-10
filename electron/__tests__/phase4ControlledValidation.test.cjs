const test = globalThis.it || globalThis.test || require('node:test').test;
const it = test;
const describe = globalThis.describe || require('node:test').describe;
const beforeEach = globalThis.beforeEach || require('node:test').beforeEach;
const afterEach = globalThis.afterEach || require('node:test').afterEach;
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const { existsSync, statSync, readFileSync } = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { executeBuild, BUILD_ERROR_CODES, copyFileAtomically } = require('../buildExecution.cjs');
const { generateFileId, computePlanFingerprint, computeSourceFingerprint } = require('../buildIdentity.cjs');
const { serializeBuildState, persistBuildState, loadBuildState } = require('../buildState.cjs');
const recoveryEngine = require('../recoveryEngine.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');
const { buildArchivePlan } = require('../plan.cjs');

function computeHash(bufferOrString) {
  return crypto.createHash('sha256').update(bufferOrString).digest('hex');
}

describe('AM-PERSISTENT-RECOVERY-PHASE-4-CONTROLLED-VALIDATION-001 — Validation Suite', () => {
  let tmpRoot;
  let srcDir;
  let destDir1;
  let destDir2;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am-phase4-val-'));
    srcDir = path.join(tmpRoot, 'source');
    destDir1 = path.join(tmpRoot, 'dest1');
    destDir2 = path.join(tmpRoot, 'dest2');
    await fs.mkdir(srcDir, { recursive: true });
    await fs.mkdir(destDir1, { recursive: true });
    await fs.mkdir(destDir2, { recursive: true });
  });

  afterEach(async () => {
    try {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  // =========================================================================
  // SCENARIO GROUP A — NORMAL BUILD
  // =========================================================================
  describe('Group A: Normal Build Lifecycle', () => {
    it('A1-A10: executes full build, verifies physical files, file states, and authority', async () => {
      // Create Dataset A (20 deterministic files)
      const files = [];
      for (let i = 1; i <= 20; i++) {
        const name = `file_${String(i).padStart(3, '0')}.dat`;
        const p = path.join(srcDir, name);
        const content = Buffer.alloc(1024 * i, `DATA_${i}_`);
        await fs.writeFile(p, content);
        const hash = computeHash(content);
        files.push({
          name,
          path: p,
          destPath: `docs/${name}`,
          sizeBytes: content.length,
          sha256: hash,
        });
      }

      const plan = {
        planId: 'plan_group_a',
        projectName: 'NormalBuildProj',
        totalFiles: 20,
        totalBytes: files.reduce((acc, f) => acc + f.sizeBytes, 0),
        discs: [
          {
            label: 'DISC_001',
            number: 1,
            files: files.slice(0, 10),
            totalBytes: files.slice(0, 10).reduce((acc, f) => acc + f.sizeBytes, 0),
          },
          {
            label: 'DISC_002',
            number: 2,
            files: files.slice(10, 20),
            totalBytes: files.slice(10, 20).reduce((acc, f) => acc + f.sizeBytes, 0),
          },
        ],
      };

      const result = await executeBuild({
        plan,
        outputPath: destDir1,
        projectName: 'NormalBuildProj',
        projectId: 'proj_norm_01',
        sourceFolders: [srcDir],
        destinations: [{ id: 'd1', path: destDir1 }],
        options: { checkCapacity: false },
      });

      expect(result.success).toBe(true);
      expect(result.status).toBe('complete');
      expect(result.filesArchived).toBe(20);

      // Verify physical disk evidence
      for (let i = 0; i < 20; i++) {
        const discNum = i < 10 ? 'DISC_001' : 'DISC_002';
        const targetPath = path.join(destDir1, `NormalBuildProj - ${discNum}`, files[i].destPath);
        expect(existsSync(targetPath)).toBe(true);
        const stat = await fs.stat(targetPath);
        expect(stat.size).toBe(files[i].sizeBytes);
        // Verify no .part leftover
        expect(existsSync(`${targetPath}.part`)).toBe(false);
      }

      // Reconcile physical truth
      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        outputPath: destDir1,
        projectName: 'NormalBuildProj',
        options: { checkHashes: true },
      });
      expect(recon.isComplete).toBe(true);
      expect(recon.stats.verifiedFiles).toBe(20);
      expect(recon.stats.pendingFiles).toBe(0);
    });
  });

  // =========================================================================
  // SCENARIO GROUP B — PAUSE / RESUME
  // =========================================================================
  describe('Group B: Pause & Resume Lifecycle', () => {
    it('pauses between discs, persists state, and resumes without re-copying verified files', async () => {
      const f1 = { name: 'f1.dat', path: path.join(srcDir, 'f1.dat'), destPath: 'f1.dat', sizeBytes: 500 };
      const f2 = { name: 'f2.dat', path: path.join(srcDir, 'f2.dat'), destPath: 'f2.dat', sizeBytes: 500 };
      await fs.writeFile(f1.path, Buffer.alloc(500, '1'));
      await fs.writeFile(f2.path, Buffer.alloc(500, '2'));

      const plan = {
        planId: 'plan_pause_01',
        projectName: 'PauseProj',
        totalFiles: 2,
        totalBytes: 1000,
        discs: [
          { label: 'DISC_001', number: 1, files: [f1], totalBytes: 500 },
          { label: 'DISC_002', number: 2, files: [f2], totalBytes: 500 },
        ],
      };

      // Session 1: Stops after Disc 1
      const res1 = await executeBuild({
        plan,
        outputPath: destDir1,
        projectName: 'PauseProj',
        projectId: 'proj_pause_01',
        sourceFolders: [srcDir],
        destinations: [{ id: 'd1', path: destDir1 }],
        options: {
          checkCapacity: false,
          shouldStop: (state) => (state && state.writtenDiscCount >= 1),
        },
      });

      expect(res1.success).toBe(false);
      expect(res1.status).toBe('canceled');
      expect(res1.filesArchived).toBe(1);

      // State checkpoint exists
      const stateFile = path.join(destDir1, '.archive-state.json');
      expect(existsSync(stateFile)).toBe(true);
      const state = await loadBuildState(stateFile);
      expect(state.discStartIndex).toBe(1);
      expect(state.copied.length).toBe(1);

      // Timestamp of f1 before resume
      const f1Target = path.join(destDir1, 'PauseProj - DISC_001', 'f1.dat');
      const stat1Before = await fs.stat(f1Target);

      // Session 2: Resume
      const res2 = await executeBuild({
        plan,
        outputPath: destDir1,
        projectName: 'PauseProj',
        projectId: 'proj_pause_01',
        sourceFolders: [srcDir],
        destinations: [{ id: 'd1', path: destDir1 }],
        options: { checkCapacity: false },
      });

      expect(res2.success).toBe(true);
      expect(res2.status).toBe('complete');
      expect(res2.filesArchived).toBe(2);

      // Verify f1 was NOT touched or rewritten (mtime identical)
      const stat1After = await fs.stat(f1Target);
      expect(stat1After.mtimeMs).toBe(stat1Before.mtimeMs);

      // Verify f2 physically created
      const f2Target = path.join(destDir1, 'PauseProj - DISC_002', 'f2.dat');
      expect(existsSync(f2Target)).toBe(true);
    });
  });

  // =========================================================================
  // SCENARIO GROUP C — CANCEL
  // =========================================================================
  describe('Group C: Cancellation Defense', () => {
    it('distinctly marks status canceled and never reports complete', async () => {
      const f1 = { name: 'f1.dat', path: path.join(srcDir, 'f1.dat'), destPath: 'f1.dat', sizeBytes: 200 };
      const f2 = { name: 'f2.dat', path: path.join(srcDir, 'f2.dat'), destPath: 'f2.dat', sizeBytes: 200 };
      await fs.writeFile(f1.path, Buffer.alloc(200));
      await fs.writeFile(f2.path, Buffer.alloc(200));

      const plan = {
        planId: 'plan_cancel_01',
        projectName: 'CancelProj',
        totalFiles: 2,
        totalBytes: 400,
        discs: [
          { label: 'DISC_001', number: 1, files: [f1], totalBytes: 200 },
          { label: 'DISC_002', number: 2, files: [f2], totalBytes: 200 },
        ],
      };

      const res = await executeBuild({
        plan,
        outputPath: destDir1,
        projectName: 'CancelProj',
        projectId: 'proj_cancel_01',
        sourceFolders: [srcDir],
        destinations: [{ id: 'd1', path: destDir1 }],
        options: {
          checkCapacity: false,
          shouldStop: (state) => (state && state.writtenDiscCount >= 1),
        },
      });

      expect(res.success).toBe(false);
      expect(res.status).toBe('canceled');
      expect(res.canceled).toBe(true);

      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        outputPath: destDir1,
        projectName: 'CancelProj',
      });
      expect(recon.isComplete).toBe(false);
      expect(recon.stats.verifiedFiles).toBe(1);
      expect(recon.stats.pendingFiles).toBe(1);
    });
  });

  // =========================================================================
  // SCENARIO GROUP G, H & I — INTERRUPTION, PROMOTION & .PART PURGING
  // =========================================================================
  describe('Group G, H, I: Interruption, Promotion & .part Cleanup', () => {
    it('purges orphan .part files and promotes physically matching files without checkpoint', async () => {
      const fA = { name: 'a.dat', path: path.join(srcDir, 'a.dat'), destPath: 'a.dat', sizeBytes: 100, sha256: computeHash(Buffer.alloc(100, 'A')) };
      const fB = { name: 'b.dat', path: path.join(srcDir, 'b.dat'), destPath: 'b.dat', sizeBytes: 200, sha256: computeHash(Buffer.alloc(200, 'B')) };
      await fs.writeFile(fA.path, Buffer.alloc(100, 'A'));
      await fs.writeFile(fB.path, Buffer.alloc(200, 'B'));

      const discFolder = path.join(destDir1, 'CrashProj - DISC_001');
      await fs.mkdir(discFolder, { recursive: true });

      // Scenario H: fA was physically copied completely before crash, but NO checkpoint exists
      await fs.writeFile(path.join(discFolder, 'a.dat'), Buffer.alloc(100, 'A'));

      // Scenario I: fB was interrupted mid-stream, leaving an orphan .part file
      await fs.writeFile(path.join(discFolder, 'b.dat.part'), Buffer.alloc(50, 'B_partial'));

      const plan = {
        planId: 'plan_crash_01',
        projectName: 'CrashProj',
        totalFiles: 2,
        totalBytes: 300,
        discs: [
          { label: 'DISC_001', number: 1, files: [fA, fB], totalBytes: 300 },
        ],
      };

      // Physical Reconciliation
      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        outputPath: destDir1,
        projectName: 'CrashProj',
        options: { checkHashes: true },
      });

      // 1. .part must be unlinked
      expect(existsSync(path.join(discFolder, 'b.dat.part'))).toBe(false);

      // 2. fA promoted to VERIFIED by Level 1 physical reality
      expect(recon.stats.verifiedFiles).toBe(1);
      expect(recon.stats.pendingFiles).toBe(1);
      expect(recon.files[generateFileId(fA)].state).toBe('VERIFIED');
      expect(recon.files[generateFileId(fB)].state).toBe('PLANNED');

      // 3. Delta plan generates remaining work
      const delta = recoveryEngine.generateDeltaPlan({ plan, executionState: recon });
      expect(delta.deltaTotalFiles).toBe(1);
      expect(delta.deltaDiscs[0].files[0].name).toBe('b.dat');
    });
  });

  // =========================================================================
  // SCENARIO GROUP J, K, L & M — CORRUPTION, MISSING & WRONG SIZE/HASH
  // =========================================================================
  describe('Group J, K, L, M: Physical Truth Discrepancy & Demotion', () => {
    it('demotes logical VERIFIED state when physical file is missing or corrupted', async () => {
      const f1 = { name: 'f1.dat', path: path.join(srcDir, 'f1.dat'), destPath: 'f1.dat', sizeBytes: 100, sha256: computeHash(Buffer.alloc(100, '1')) };
      const f2 = { name: 'f2.dat', path: path.join(srcDir, 'f2.dat'), destPath: 'f2.dat', sizeBytes: 100, sha256: computeHash(Buffer.alloc(100, '2')) };
      await fs.writeFile(f1.path, Buffer.alloc(100, '1'));
      await fs.writeFile(f2.path, Buffer.alloc(100, '2'));

      const discFolder = path.join(destDir1, 'CorruptProj - DISC_001');
      await fs.mkdir(discFolder, { recursive: true });

      // f1 exists but has WRONG content (wrong SHA-256)
      await fs.writeFile(path.join(discFolder, 'f1.dat'), Buffer.alloc(100, 'MUTATED_DATA'));

      // f2 is completely missing on disk

      // Logical state checkpoint claims both were VERIFIED
      const fid1 = generateFileId(f1);
      const fid2 = generateFileId(f2);
      const falsePersistedState = {
        schemaVersion: 4,
        buildId: 'build_fake',
        projectName: 'CorruptProj',
        status: 'PAUSED',
        discStartIndex: 0,
        files: {
          [fid1]: { fileId: fid1, state: 'VERIFIED', sizeBytes: 100, destinationRelPath: 'f1.dat' },
          [fid2]: { fileId: fid2, state: 'VERIFIED', sizeBytes: 100, destinationRelPath: 'f2.dat' },
        },
        copied: [path.join(discFolder, 'f1.dat'), path.join(discFolder, 'f2.dat')],
      };

      const plan = {
        planId: 'plan_corrupt_01',
        projectName: 'CorruptProj',
        totalFiles: 2,
        totalBytes: 200,
        discs: [
          { label: 'DISC_001', number: 1, files: [f1, f2], totalBytes: 200 },
        ],
      };

      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        persistedState: falsePersistedState,
        outputPath: destDir1,
        projectName: 'CorruptProj',
        options: { checkHashes: true },
      });

      // Physical Truth Dominance: Both must be demoted!
      expect(recon.isComplete).toBe(false);
      expect(recon.stats.verifiedFiles).toBe(0);
      expect(recon.stats.pendingFiles).toBe(2);
      expect(recon.files[fid1].state).toBe('FAILED');
      expect(recon.files[fid2].state).toBe('PLANNED');
    });
  });

  // =========================================================================
  // SCENARIO GROUP N & O — SOURCE MUTATION & MISSING SOURCE
  // =========================================================================
  describe('Group N & O: Source Mutation and Missing Source Defense', () => {
    it('detects source file modification and missing source safely during execution', async () => {
      const fMut = { name: 'mut.dat', path: path.join(srcDir, 'mut.dat'), destPath: 'mut.dat', sizeBytes: 50 };
      const fMiss = { name: 'miss.dat', path: path.join(srcDir, 'miss.dat'), destPath: 'miss.dat', sizeBytes: 50 };

      // Write mutated source with DIFFERENT size (100 bytes vs 50 bytes planned)
      await fs.writeFile(fMut.path, Buffer.alloc(100, 'M'));
      // Do NOT create fMiss.path (source missing)

      const plan = {
        planId: 'plan_src_01',
        projectName: 'SourceTestProj',
        totalFiles: 2,
        totalBytes: 100,
        discs: [
          { label: 'DISC_001', number: 1, files: [fMut, fMiss], totalBytes: 100 },
        ],
      };

      await expect(
        executeBuild({
          plan,
          outputPath: destDir1,
          projectName: 'SourceTestProj',
          projectId: 'proj_src_01',
          sourceFolders: [srcDir],
          destinations: [{ id: 'd1', path: destDir1 }],
          options: { checkCapacity: false },
        })
      ).rejects.toThrow(/Pre-build validation failed/);
    });
  });

  // =========================================================================
  // SCENARIO GROUP R — MULTI-DESTINATION & SPANNING RECONCILIATION
  // =========================================================================
  describe('Group R: Multi-Destination & Spanned Discs', () => {
    it('reconciles files distributed across multiple destination roots accurately', async () => {
      const f1 = { name: 'f1.dat', path: path.join(srcDir, 'f1.dat'), destPath: 'f1.dat', sizeBytes: 200, sha256: computeHash(Buffer.alloc(200, '1')) };
      const f2 = { name: 'f2.dat', path: path.join(srcDir, 'f2.dat'), destPath: 'f2.dat', sizeBytes: 200, sha256: computeHash(Buffer.alloc(200, '2')) };
      await fs.writeFile(f1.path, Buffer.alloc(200, '1'));
      await fs.writeFile(f2.path, Buffer.alloc(200, '2'));

      // Disc 1 on destDir1
      const disc1Folder = path.join(destDir1, 'MultiProj - DISC_001');
      await fs.mkdir(disc1Folder, { recursive: true });
      await fs.writeFile(path.join(disc1Folder, 'f1.dat'), Buffer.alloc(200, '1'));

      // Disc 2 on destDir2
      const disc2Folder = path.join(destDir2, 'MultiProj - DISC_002');
      await fs.mkdir(disc2Folder, { recursive: true });
      await fs.writeFile(path.join(disc2Folder, 'f2.dat'), Buffer.alloc(200, '2'));

      const plan = {
        planId: 'plan_multi_01',
        projectName: 'MultiProj',
        totalFiles: 2,
        totalBytes: 400,
        discs: [
          { label: 'DISC_001', number: 1, files: [f1], totalBytes: 200 },
          { label: 'DISC_002', number: 2, files: [f2], totalBytes: 200 },
        ],
      };

      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        destinationMapping: {
          DISC_001: destDir1,
          DISC_002: destDir2,
        },
        outputPath: destDir1,
        projectName: 'MultiProj',
        options: {
          destinations: [{ path: destDir1 }, { path: destDir2 }],
          checkHashes: true,
        },
      });

      expect(recon.isComplete).toBe(true);
      expect(recon.stats.verifiedFiles).toBe(2);
      expect(recon.volumes[1].destinationRoot).toBe(destDir1);
      expect(recon.volumes[2].destinationRoot).toBe(destDir2);
      expect(recon.volumes[1].isFullyVerified).toBe(true);
      expect(recon.volumes[2].isFullyVerified).toBe(true);
    });
  });

  // =========================================================================
  // SCENARIO GROUP S — COMPLETION FALSE-POSITIVE DEFENSE
  // =========================================================================
  describe('Group S: False-Positive Completion Defenses', () => {
    it('strictly refuses completion when any planned file is missing', async () => {
      const f1 = { name: 'f1.dat', path: path.join(srcDir, 'f1.dat'), destPath: 'f1.dat', sizeBytes: 100 };
      const f2 = { name: 'f2.dat', path: path.join(srcDir, 'f2.dat'), destPath: 'f2.dat', sizeBytes: 100 };
      await fs.writeFile(f1.path, Buffer.alloc(100));
      await fs.writeFile(f2.path, Buffer.alloc(100));

      const plan = {
        planId: 'plan_fc_test',
        projectName: 'FalseCompProj',
        totalFiles: 2,
        totalBytes: 200,
        discs: [
          { label: 'DISC_001', number: 1, files: [f1], totalBytes: 100 },
          { label: 'DISC_002', number: 2, files: [f2], totalBytes: 100 },
        ],
      };

      // Only write DISC_001 physically
      const d1Folder = path.join(destDir1, 'FalseCompProj - DISC_001');
      await fs.mkdir(d1Folder, { recursive: true });
      await fs.writeFile(path.join(d1Folder, 'f1.dat'), Buffer.alloc(100));

      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        outputPath: destDir1,
        projectName: 'FalseCompProj',
      });

      expect(recon.isComplete).toBe(false);
      expect(recon.stats.verifiedFiles).toBe(1);
      expect(recon.stats.pendingFiles).toBe(1);
    });
  });

  // =========================================================================
  // SCENARIO GROUP V — .LENGTH REGRESSION DEFENSE
  // =========================================================================
  describe('Group V: .length Defenses', () => {
    it('safely handles empty, missing, or malformed plan discs and files arrays without crashing', async () => {
      // Missing discs array
      const emptyPlan = { planId: 'empty_plan' };
      await expect(
        recoveryEngine.reconstructExecutionState({
          plan: emptyPlan,
          outputPath: destDir1,
        })
      ).rejects.toThrow();

      // Empty discs array
      const zeroPlan = { planId: 'zero_plan', discs: [] };
      const recon = await recoveryEngine.reconstructExecutionState({
        plan: zeroPlan,
        outputPath: destDir1,
      });
      expect(recon.isComplete).toBe(false);
      expect(recon.stats.totalPlannedFiles).toBe(0);

      // Disc with missing files property
      const malformedDiscPlan = {
        planId: 'malformed_plan',
        discs: [{ label: 'DISC_001', number: 1 }],
      };
      const recon2 = await recoveryEngine.reconstructExecutionState({
        plan: malformedDiscPlan,
        outputPath: destDir1,
      });
      expect(recon2.stats.totalPlannedFiles).toBe(0);
      expect(recon2.isComplete).toBe(false);
    });
  });

  // =========================================================================
  // SCENARIO GROUP W — LEGACY COMPATIBILITY
  // =========================================================================
  describe('Group W: Legacy Schema Compatibility', () => {
    it('hydrates legacy Schema v3 state with copied array cleanly into Schema v4', async () => {
      const legacyState = {
        buildId: 'legacy_build_01',
        outputPath: destDir1,
        projectName: 'LegacyProj',
        status: 'PAUSED',
        discStartIndex: 1,
        copied: [path.join(destDir1, 'LegacyProj - DISC_001', 'f1.dat')],
      };

      const serialized = serializeBuildState(legacyState);
      expect(serialized.schemaVersion).toBe(4);
      expect(serialized.copied).toHaveLength(1);

      const parsed = JSON.parse(JSON.stringify(serialized));
      expect(parsed.schemaVersion).toBe(4);
      expect(parsed.copied).toHaveLength(1);
    });
  });

  // =========================================================================
  // LARGE MANIFEST & RECONCILIATION MATH (DATASET D)
  // =========================================================================
  describe('Dataset D: Large Manifest Scaling & Math Reconciliation', () => {
    it('scales to 1,000 files with exact byte and file count ledger reconciliation', async () => {
      const largeFiles = [];
      let totalBytes = 0;

      for (let i = 1; i <= 1000; i++) {
        const size = (i % 50) + 1; // 1 to 50 bytes
        totalBytes += size;
        largeFiles.push({
          name: `item_${i}.dat`,
          destPath: `folder_${i % 10}/item_${i}.dat`,
          path: `C:/mock_src/item_${i}.dat`,
          sizeBytes: size,
          sha256: `mock_sha_${i}`,
        });
      }

      const plan = {
        planId: 'plan_large_1000',
        projectName: 'LargeManifestProj',
        totalFiles: 1000,
        totalBytes,
        discs: [
          { label: 'DISC_001', number: 1, files: largeFiles.slice(0, 500), totalBytes: largeFiles.slice(0, 500).reduce((a, f) => a + f.sizeBytes, 0) },
          { label: 'DISC_002', number: 2, files: largeFiles.slice(500, 1000), totalBytes: largeFiles.slice(500, 1000).reduce((a, f) => a + f.sizeBytes, 0) },
        ],
      };

      const startTime = Date.now();
      const stateObj = {
        schemaVersion: 4,
        buildId: 'build_large_01',
        projectId: 'proj_large_01',
        projectName: 'LargeManifestProj',
        outputPath: destDir1,
        status: 'PAUSED',
        discStartIndex: 1,
        files: {},
        volumes: {},
      };

      // Populate 500 verified files
      for (let i = 0; i < 500; i++) {
        const fid = generateFileId(largeFiles[i]);
        stateObj.files[fid] = {
          fileId: fid,
          sourcePath: largeFiles[i].path,
          sourceRelPath: largeFiles[i].destPath,
          destinationRelPath: largeFiles[i].destPath,
          sizeBytes: largeFiles[i].sizeBytes,
          state: 'VERIFIED',
          copiedBytes: largeFiles[i].sizeBytes,
          writtenToDiscIndex: 1,
        };
      }

      const delta = recoveryEngine.generateDeltaPlan({ plan, executionState: stateObj });
      const durationMs = Date.now() - startTime;

      // Delta plan calculations
      expect(delta.discStartIndex).toBe(1);
      expect(delta.deltaTotalFiles).toBe(500);
      expect(delta.deltaTotalBytes).toBe(largeFiles.slice(500, 1000).reduce((a, f) => a + f.sizeBytes, 0));
      // Execution must be fast (< 100ms for 1,000 files in memory)
      expect(durationMs).toBeLessThan(100);

      // Reconciliation Math: Planned (1000) == Verified (500) + Pending (500)
      expect(plan.totalFiles).toBe(500 + delta.deltaTotalFiles);
    });
  });
});
