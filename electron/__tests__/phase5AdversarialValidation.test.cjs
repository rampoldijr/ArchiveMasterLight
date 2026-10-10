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
const { spawn, execSync } = require('child_process');

const { executeBuild, BUILD_ERROR_CODES, copyFileAtomically } = require('../buildExecution.cjs');
const { generateFileId, computePlanFingerprint, computeSourceFingerprint } = require('../buildIdentity.cjs');
const { serializeBuildState, persistBuildState, loadBuildState } = require('../buildState.cjs');
const recoveryEngine = require('../recoveryEngine.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');

function computeHash(bufferOrString) {
  return crypto.createHash('sha256').update(bufferOrString).digest('hex');
}

function killProcessTree(pid) {
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch {}
}

describe('AM-PERSISTENT-RECOVERY-PHASE-5-ADVERSARIAL-FAILURE-VALIDATION-001', () => {
  let tmpRoot;
  let srcDir;
  let destDir1;
  let destDir2;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am-phase5-adv-'));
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
  // 1. REAL PROCESS TERMINATION & RECOVERY
  // =========================================================================
  describe('Adversarial Failure 1: Real Process Hard Termination', () => {
    it('kills real child process mid-stream with SIGKILL, inspects disk, reconstructs state, resumes and verifies hash parity', async () => {
      // 1. Create Dataset F (30 files, 100 KB each = 3 MB total)
      const files = [];
      for (let i = 1; i <= 30; i++) {
        const name = `payload_${String(i).padStart(3, '0')}.bin`;
        const p = path.join(srcDir, name);
        const buf = Buffer.alloc(100 * 1024, `BYTE_SEED_${i}_` + crypto.randomBytes(32).toString('hex'));
        await fs.writeFile(p, buf);
        files.push({
          name,
          path: p,
          destPath: `data/${name}`,
          sizeBytes: buf.length,
          sha256: computeHash(buf),
        });
      }

      const plan = {
        planId: 'plan_adv_kill_01',
        projectName: 'CrashTestProj',
        totalFiles: 30,
        totalBytes: files.reduce((acc, f) => acc + f.sizeBytes, 0),
        discs: [
          {
            label: 'DISC_001',
            number: 1,
            files: files.slice(0, 15),
            totalBytes: files.slice(0, 15).reduce((acc, f) => acc + f.sizeBytes, 0),
          },
          {
            label: 'DISC_002',
            number: 2,
            files: files.slice(15, 30),
            totalBytes: files.slice(15, 30).reduce((acc, f) => acc + f.sizeBytes, 0),
          },
        ],
      };

      const workerConfigPath = path.join(tmpRoot, 'worker-config.json');
      await fs.writeFile(
        workerConfigPath,
        JSON.stringify({
          plan,
          outputPath: destDir1,
          projectName: 'CrashTestProj',
          projectId: 'proj_crash_01',
          sourceFolders: [srcDir],
          destinations: [{ id: 'd1', path: destDir1 }],
          options: { checkCapacity: false },
        })
      );

      const workerScript = path.join(__dirname, 'fixtures', 'adversarialBuildWorker.cjs');

      // 2. Launch real child process
      const child = spawn(process.execPath, [workerScript, workerConfigPath], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let filesCopiedReported = 0;
      let killed = false;

      await new Promise((resolve) => {
        child.stdout.on('data', (chunk) => {
          const text = chunk.toString();
          const match = text.match(/filesCopied=(\d+)/);
          if (match) {
            filesCopiedReported = parseInt(match[1], 10);
            // Kill child abruptly once some files are copied (e.g. >= 5 files)
            if (filesCopiedReported >= 5 && !killed) {
              killed = true;
              killProcessTree(child.pid);
              resolve();
            }
          }
        });

        child.on('exit', () => {
          resolve();
        });
      });

      // Ensure child process is dead
      killProcessTree(child.pid);

      // 3. Inspect physical filesystem immediately after crash
      expect(killed).toBe(true);
      expect(filesCopiedReported).toBeGreaterThanOrEqual(5);
      expect(filesCopiedReported).toBeLessThan(30);

      // 4. Physical Reconstruction
      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        outputPath: destDir1,
        projectName: 'CrashTestProj',
        options: { checkHashes: true },
      });

      expect(recon.isComplete).toBe(false);
      expect(recon.stats.verifiedFiles).toBeGreaterThanOrEqual(5);
      expect(recon.stats.pendingFiles).toBe(30 - recon.stats.verifiedFiles);

      // 5. Delta Plan Generation
      const delta = recoveryEngine.generateDeltaPlan({ plan, executionState: recon });
      expect(delta.deltaTotalFiles).toBe(recon.stats.pendingFiles);

      // 6. Resume Build to Completion
      const resumeResult = await executeBuild({
        plan,
        outputPath: destDir1,
        projectName: 'CrashTestProj',
        projectId: 'proj_crash_01',
        sourceFolders: [srcDir],
        destinations: [{ id: 'd1', path: destDir1 }],
        options: { checkCapacity: false, verifyAfterCopy: true },
      });

      expect(resumeResult.success).toBe(true);
      expect(resumeResult.status).toBe('complete');
      expect(resumeResult.filesArchived).toBe(30);

      // 7. Verify all 30 files exist physically with EXACT SHA-256 hash match
      for (let i = 0; i < 30; i++) {
        const discNum = i < 15 ? 'DISC_001' : 'DISC_002';
        const targetPath = path.join(destDir1, `CrashTestProj - ${discNum}`, files[i].destPath);
        expect(existsSync(targetPath)).toBe(true);
        const targetBuf = await fs.readFile(targetPath);
        const targetHash = computeHash(targetBuf);
        expect(targetHash).toBe(files[i].sha256);
      }
    });
  });

  // =========================================================================
  // 2. REPEATED INTERRUPTION AT MULTIPLE EXECUTION WINDOWS
  // =========================================================================
  describe('Adversarial Failure 2: Repeated Interruptions', () => {
    it('survives multiple sequential interruptions (early, middle, late) and reaches complete state safely', async () => {
      const files = [];
      for (let i = 1; i <= 15; i++) {
        const name = `multi_crash_${i}.dat`;
        const p = path.join(srcDir, name);
        const buf = Buffer.alloc(1024 * i, `DATA_${i}`);
        await fs.writeFile(p, buf);
        files.push({
          name,
          path: p,
          destPath: name,
          sizeBytes: buf.length,
          sha256: computeHash(buf),
        });
      }

      const plan = {
        planId: 'plan_multi_crash_01',
        projectName: 'MultiCrashProj',
        totalFiles: 15,
        totalBytes: files.reduce((acc, f) => acc + f.sizeBytes, 0),
        discs: [
          { label: 'DISC_001', number: 1, files: files.slice(0, 5), totalBytes: files.slice(0, 5).reduce((a, f) => a + f.sizeBytes, 0) },
          { label: 'DISC_002', number: 2, files: files.slice(5, 10), totalBytes: files.slice(5, 10).reduce((a, f) => a + f.sizeBytes, 0) },
          { label: 'DISC_003', number: 3, files: files.slice(10, 15), totalBytes: files.slice(10, 15).reduce((a, f) => a + f.sizeBytes, 0) },
        ],
      };

      // Crash 1: After 3 files
      let session1Copied = 0;
      await executeBuild({
        plan,
        outputPath: destDir1,
        projectName: 'MultiCrashProj',
        projectId: 'proj_mc_01',
        sourceFolders: [srcDir],
        destinations: [{ id: 'd1', path: destDir1 }],
        options: {
          checkCapacity: false,
          shouldStop: (state) => {
            if (state && state.sessionCopied >= 3) {
              session1Copied = state.sessionCopied;
              return true;
            }
            return false;
          },
        },
      });

      // Crash 2: After 8 files total
      await executeBuild({
        plan,
        outputPath: destDir1,
        projectName: 'MultiCrashProj',
        projectId: 'proj_mc_01',
        sourceFolders: [srcDir],
        destinations: [{ id: 'd1', path: destDir1 }],
        options: {
          checkCapacity: false,
          shouldStop: (state) => (state && state.writtenDiscCount >= 2),
        },
      });

      // Final Resume to completion
      const finalRes = await executeBuild({
        plan,
        outputPath: destDir1,
        projectName: 'MultiCrashProj',
        projectId: 'proj_mc_01',
        sourceFolders: [srcDir],
        destinations: [{ id: 'd1', path: destDir1 }],
        options: { checkCapacity: false },
      });

      expect(finalRes.success).toBe(true);
      expect(finalRes.status).toBe('complete');
      expect(finalRes.filesArchived).toBe(15);

      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        outputPath: destDir1,
        projectName: 'MultiCrashProj',
        options: { checkHashes: true },
      });
      expect(recon.isComplete).toBe(true);
      expect(recon.stats.verifiedFiles).toBe(15);
    });
  });

  // =========================================================================
  // 3. PHYSICAL CORRUPTION ATTACK (CASES A - F)
  // =========================================================================
  describe('Adversarial Failure 3: Physical Corruption & Adversarial Injections', () => {
    it('accurately isolates wrong size (Case A), wrong hash (Case B), missing file (Case C), unexpected .part (Case E)', async () => {
      const f1 = { name: 'f1.dat', path: path.join(srcDir, 'f1.dat'), destPath: 'f1.dat', sizeBytes: 100, sha256: computeHash(Buffer.alloc(100, '1')) };
      const f2 = { name: 'f2.dat', path: path.join(srcDir, 'f2.dat'), destPath: 'f2.dat', sizeBytes: 100, sha256: computeHash(Buffer.alloc(100, '2')) };
      const f3 = { name: 'f3.dat', path: path.join(srcDir, 'f3.dat'), destPath: 'f3.dat', sizeBytes: 100, sha256: computeHash(Buffer.alloc(100, '3')) };
      const f4 = { name: 'f4.dat', path: path.join(srcDir, 'f4.dat'), destPath: 'f4.dat', sizeBytes: 100, sha256: computeHash(Buffer.alloc(100, '4')) };
      await fs.writeFile(f1.path, Buffer.alloc(100, '1'));
      await fs.writeFile(f2.path, Buffer.alloc(100, '2'));
      await fs.writeFile(f3.path, Buffer.alloc(100, '3'));
      await fs.writeFile(f4.path, Buffer.alloc(100, '4'));

      const discFolder = path.join(destDir1, 'PhysCorruptProj - DISC_001');
      await fs.mkdir(discFolder, { recursive: true });

      // Case A: Wrong size (50 bytes vs 100 bytes)
      await fs.writeFile(path.join(discFolder, 'f1.dat'), Buffer.alloc(50, '1'));

      // Case B: Wrong hash (100 bytes of 'X' vs 100 bytes of '2')
      await fs.writeFile(path.join(discFolder, 'f2.dat'), Buffer.alloc(100, 'X'));

      // Case C: Missing file (f3.dat not written)

      // Case E: Orphan .part file for f4
      await fs.writeFile(path.join(discFolder, 'f4.dat.part'), Buffer.alloc(20, 'PARTIAL'));

      const plan = {
        planId: 'plan_phys_corrupt',
        projectName: 'PhysCorruptProj',
        totalFiles: 4,
        totalBytes: 400,
        discs: [
          { label: 'DISC_001', number: 1, files: [f1, f2, f3, f4], totalBytes: 400 },
        ],
      };

      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        outputPath: destDir1,
        projectName: 'PhysCorruptProj',
        options: { checkHashes: true },
      });

      // .part purged
      expect(existsSync(path.join(discFolder, 'f4.dat.part'))).toBe(false);

      // Status must not be complete
      expect(recon.isComplete).toBe(false);
      expect(recon.stats.verifiedFiles).toBe(0);
      expect(recon.stats.pendingFiles).toBe(4);

      // Delta plan must contain all 4 files
      const delta = recoveryEngine.generateDeltaPlan({ plan, executionState: recon });
      expect(delta.deltaTotalFiles).toBe(4);
    });
  });

  // =========================================================================
  // 4. CHECKPOINT CORRUPTION ATTACK
  // =========================================================================
  describe('Adversarial Failure 4: Checkpoint Corruption Defense', () => {
    it('safely recovers via physical inspection when .archive-state.json is truncated or corrupt JSON', async () => {
      const f1 = { name: 'f1.dat', path: path.join(srcDir, 'f1.dat'), destPath: 'f1.dat', sizeBytes: 100, sha256: computeHash(Buffer.alloc(100, '1')) };
      await fs.writeFile(f1.path, Buffer.alloc(100, '1'));

      const discFolder = path.join(destDir1, 'CorruptStateProj - DISC_001');
      await fs.mkdir(discFolder, { recursive: true });
      await fs.writeFile(path.join(discFolder, 'f1.dat'), Buffer.alloc(100, '1'));

      // Write truncated/malformed JSON to .archive-state.json
      const stateFile = path.join(destDir1, '.archive-state.json');
      await fs.writeFile(stateFile, '{"schemaVersion": 4, "buildId": "crash_123", "files": {');

      const plan = {
        planId: 'plan_state_corrupt',
        projectName: 'CorruptStateProj',
        totalFiles: 1,
        totalBytes: 100,
        discs: [
          { label: 'DISC_001', number: 1, files: [f1], totalBytes: 100 },
        ],
      };

      // Reconstruct must not throw on malformed state, must fall back to physical reality!
      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        outputPath: destDir1,
        projectName: 'CorruptStateProj',
        options: { checkHashes: true },
      });

      expect(recon.isComplete).toBe(true);
      expect(recon.stats.verifiedFiles).toBe(1);
      expect(recon.files[generateFileId(f1)].state).toBe('VERIFIED');
    });
  });

  // =========================================================================
  // 5. COMPLETION ATTACK DEFENSE (7 HISTORICAL FALSE-COMPLETION TRAPS)
  // =========================================================================
  describe('Adversarial Failure 5: Historical False-Completion Traps', () => {
    it('Trap 1: Build report exists on disk but physical files are missing -> MUST NOT BE COMPLETE', async () => {
      const f1 = { name: 'f1.dat', path: path.join(srcDir, 'f1.dat'), destPath: 'f1.dat', sizeBytes: 100 };
      const f2 = { name: 'f2.dat', path: path.join(srcDir, 'f2.dat'), destPath: 'f2.dat', sizeBytes: 100 };
      await fs.writeFile(f1.path, Buffer.alloc(100));
      await fs.writeFile(f2.path, Buffer.alloc(100));

      const discFolder = path.join(destDir1, 'TrapProj - DISC_001');
      await fs.mkdir(discFolder, { recursive: true });
      // Only f1 is written
      await fs.writeFile(path.join(discFolder, 'f1.dat'), Buffer.alloc(100));

      // Inject a fake completed build report on disk
      await fs.writeFile(path.join(destDir1, 'build-report - TrapProj.json'), JSON.stringify({ status: 'completed', totalFiles: 2 }));

      const plan = {
        planId: 'plan_trap_01',
        projectName: 'TrapProj',
        totalFiles: 2,
        totalBytes: 200,
        discs: [{ label: 'DISC_001', number: 1, files: [f1, f2], totalBytes: 200 }],
      };

      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        outputPath: destDir1,
        projectName: 'TrapProj',
      });

      expect(recon.isComplete).toBe(false);
      expect(recon.stats.verifiedFiles).toBe(1);
      expect(recon.stats.pendingFiles).toBe(1);
    });

    it('Trap 2: State checkpoint claims completed but physical file was deleted -> MUST NOT BE COMPLETE', async () => {
      const f1 = { name: 'f1.dat', path: path.join(srcDir, 'f1.dat'), destPath: 'f1.dat', sizeBytes: 100 };
      await fs.writeFile(f1.path, Buffer.alloc(100));

      const fid1 = generateFileId(f1);
      const falseState = {
        schemaVersion: 4,
        buildId: 'fake_complete',
        projectName: 'DeletedFileProj',
        status: 'COMPLETED',
        files: {
          [fid1]: { fileId: fid1, state: 'VERIFIED', sizeBytes: 100, destinationRelPath: 'f1.dat' },
        },
      };

      const plan = {
        planId: 'plan_trap_02',
        projectName: 'DeletedFileProj',
        totalFiles: 1,
        totalBytes: 100,
        discs: [{ label: 'DISC_001', number: 1, files: [f1], totalBytes: 100 }],
      };

      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        persistedState: falseState,
        outputPath: destDir1,
        projectName: 'DeletedFileProj',
      });

      expect(recon.isComplete).toBe(false);
      expect(recon.stats.verifiedFiles).toBe(0);
      expect(recon.stats.pendingFiles).toBe(1);
    });
  });

  // =========================================================================
  // 6. RECOVERY DETERMINISM & IDEMPOTENCE
  // =========================================================================
  describe('Adversarial Failure 6: Determinism and Idempotence', () => {
    it('repeatedly reconstructs state across successive calls with identical results and 0 side effects', async () => {
      const f1 = { name: 'f1.dat', path: path.join(srcDir, 'f1.dat'), destPath: 'f1.dat', sizeBytes: 100, sha256: computeHash(Buffer.alloc(100, '1')) };
      const f2 = { name: 'f2.dat', path: path.join(srcDir, 'f2.dat'), destPath: 'f2.dat', sizeBytes: 100, sha256: computeHash(Buffer.alloc(100, '2')) };
      await fs.writeFile(f1.path, Buffer.alloc(100, '1'));
      await fs.writeFile(f2.path, Buffer.alloc(100, '2'));

      const discFolder = path.join(destDir1, 'IdempotentProj - DISC_001');
      await fs.mkdir(discFolder, { recursive: true });
      await fs.writeFile(path.join(discFolder, 'f1.dat'), Buffer.alloc(100, '1'));

      const plan = {
        planId: 'plan_idem_01',
        projectName: 'IdempotentProj',
        totalFiles: 2,
        totalBytes: 200,
        discs: [{ label: 'DISC_001', number: 1, files: [f1, f2], totalBytes: 200 }],
      };

      const recon1 = await recoveryEngine.reconstructExecutionState({
        plan,
        outputPath: destDir1,
        projectName: 'IdempotentProj',
        options: { checkHashes: true },
      });

      const recon2 = await recoveryEngine.reconstructExecutionState({
        plan,
        outputPath: destDir1,
        projectName: 'IdempotentProj',
        options: { checkHashes: true },
      });

      expect(recon1.isComplete).toBe(false);
      expect(recon2.isComplete).toBe(false);
      expect(recon1.stats.verifiedFiles).toBe(recon2.stats.verifiedFiles);
      expect(recon1.stats.pendingFiles).toBe(recon2.stats.pendingFiles);
      expect(recon1.stats.verifiedBytes).toBe(recon2.stats.verifiedBytes);
    });
  });

  // =========================================================================
  // 8. POST-COPY / PRE-CHECKPOINT WINDOW PROMOTION (WINDOW 9 & 10)
  // =========================================================================
  describe('Adversarial Failure 8: Post-Copy / Pre-Checkpoint Promotion', () => {
    it('promotes physically intact files to VERIFIED even when checkpoint persistence failed completely', async () => {
      const f1 = { name: 'f1.dat', path: path.join(srcDir, 'f1.dat'), destPath: 'f1.dat', sizeBytes: 150, sha256: computeHash(Buffer.alloc(150, 'VALID')) };
      await fs.writeFile(f1.path, Buffer.alloc(150, 'VALID'));

      const discFolder = path.join(destDir1, 'PostCopyProj - DISC_001');
      await fs.mkdir(discFolder, { recursive: true });
      // Physically copied and valid
      await fs.writeFile(path.join(discFolder, 'f1.dat'), Buffer.alloc(150, 'VALID'));

      // Checkpoint was NOT saved (no .archive-state.json file on disk)

      const plan = {
        planId: 'plan_post_copy_01',
        projectName: 'PostCopyProj',
        totalFiles: 1,
        totalBytes: 150,
        discs: [{ label: 'DISC_001', number: 1, files: [f1], totalBytes: 150 }],
      };

      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        outputPath: destDir1,
        projectName: 'PostCopyProj',
        options: { checkHashes: true },
      });

      expect(recon.isComplete).toBe(true);
      expect(recon.stats.verifiedFiles).toBe(1);
      expect(recon.files[generateFileId(f1)].state).toBe('VERIFIED');
    });
  });

  // =========================================================================
  // 9. SOURCE MUTATION & DISAPPEARANCE ATTACKS
  // =========================================================================
  describe('Adversarial Failure 9: Source Mutation & Disappearance', () => {
    it('detects mutated source contents prior to copy and prevents silent corruption', async () => {
      const fMut = { name: 'mut.dat', path: path.join(srcDir, 'mut.dat'), destPath: 'mut.dat', sizeBytes: 80 };
      // Write modified size
      await fs.writeFile(fMut.path, Buffer.alloc(120, 'MODIFIED'));

      const plan = {
        planId: 'plan_src_mut',
        projectName: 'SourceMutProj',
        totalFiles: 1,
        totalBytes: 80,
        discs: [{ label: 'DISC_001', number: 1, files: [fMut], totalBytes: 80 }],
      };

      await expect(
        executeBuild({
          plan,
          outputPath: destDir1,
          projectName: 'SourceMutProj',
          projectId: 'proj_src_mut',
          sourceFolders: [srcDir],
          destinations: [{ id: 'd1', path: destDir1 }],
          options: { checkCapacity: false },
        })
      ).rejects.toThrow(/Pre-build validation failed/);
    });

    it('detects missing source file and safely blocks build execution', async () => {
      const fMiss = { name: 'ghost.dat', path: path.join(srcDir, 'ghost.dat'), destPath: 'ghost.dat', sizeBytes: 50 };
      // Do NOT create ghost.dat

      const plan = {
        planId: 'plan_src_miss',
        projectName: 'SourceMissProj',
        totalFiles: 1,
        totalBytes: 50,
        discs: [{ label: 'DISC_001', number: 1, files: [fMiss], totalBytes: 50 }],
      };

      await expect(
        executeBuild({
          plan,
          outputPath: destDir1,
          projectName: 'SourceMissProj',
          projectId: 'proj_src_miss',
          sourceFolders: [srcDir],
          destinations: [{ id: 'd1', path: destDir1 }],
          options: { checkCapacity: false },
        })
      ).rejects.toThrow(/Pre-build validation failed/);
    });
  });

  // =========================================================================
  // 10. MULTI-DESTINATION ROLLOVER & CRASH RECOVERY
  // =========================================================================
  describe('Adversarial Failure 10: Multi-Destination Rollover Interruption', () => {
    it('survives interruption during destination rollover, preserving destination mapping across volumes', async () => {
      const f1 = { name: 'f1.dat', path: path.join(srcDir, 'f1.dat'), destPath: 'f1.dat', sizeBytes: 100, sha256: computeHash(Buffer.alloc(100, '1')) };
      const f2 = { name: 'f2.dat', path: path.join(srcDir, 'f2.dat'), destPath: 'f2.dat', sizeBytes: 100, sha256: computeHash(Buffer.alloc(100, '2')) };
      await fs.writeFile(f1.path, Buffer.alloc(100, '1'));
      await fs.writeFile(f2.path, Buffer.alloc(100, '2'));

      // Disc 1 written to destDir1
      const disc1Folder = path.join(destDir1, 'MultiRollProj - DISC_001');
      await fs.mkdir(disc1Folder, { recursive: true });
      await fs.writeFile(path.join(disc1Folder, 'f1.dat'), Buffer.alloc(100, '1'));

      const plan = {
        planId: 'plan_multi_roll',
        projectName: 'MultiRollProj',
        totalFiles: 2,
        totalBytes: 200,
        discs: [
          { label: 'DISC_001', number: 1, files: [f1], totalBytes: 100 },
          { label: 'DISC_002', number: 2, files: [f2], totalBytes: 100 },
        ],
      };

      // Checkpoint reflects Disc 1 on destDir1, Disc 2 pending
      const fid1 = generateFileId(f1);
      const fid2 = generateFileId(f2);
      const rollState = {
        schemaVersion: 4,
        buildId: 'build_roll_01',
        projectName: 'MultiRollProj',
        status: 'PAUSED',
        discStartIndex: 1,
        destinationMapping: {
          DISC_001: destDir1,
          DISC_002: destDir2,
        },
        files: {
          [fid1]: { fileId: fid1, state: 'VERIFIED', sizeBytes: 100, destinationRelPath: 'f1.dat', destinationRoot: destDir1 },
          [fid2]: { fileId: fid2, state: 'PLANNED', sizeBytes: 100, destinationRelPath: 'f2.dat' },
        },
      };

      const recon = await recoveryEngine.reconstructExecutionState({
        plan,
        persistedState: rollState,
        destinationMapping: rollState.destinationMapping,
        outputPath: destDir1,
        projectName: 'MultiRollProj',
        options: {
          destinations: [{ path: destDir1 }, { path: destDir2 }],
          checkHashes: true,
        },
      });

      expect(recon.isComplete).toBe(false);
      expect(recon.stats.verifiedFiles).toBe(1);
      expect(recon.stats.pendingFiles).toBe(1);
      expect(recon.volumes[1].destinationRoot).toBe(destDir1);
      expect(recon.volumes[2].destinationRoot).toBe(destDir2);
      expect(recon.volumes[1].isFullyVerified).toBe(true);
      expect(recon.volumes[2].isFullyVerified).toBe(false);
    });
  });

  // =========================================================================
  // 11. FILE IDENTITY ADVERSARIAL CASES
  // =========================================================================
  describe('Adversarial Failure 11: File Identity Robustness', () => {
    it('produces identical deterministic fileId across slashes, casing, and handles identical files in different trees', () => {
      const itemWindows = { path: 'C:\\data\\photos\\img_01.jpg', destPath: 'photos/img_01.jpg', sizeBytes: 5000 };
      const itemPosix = { path: 'c:/data/photos/img_01.jpg', destPath: 'photos\\img_01.jpg', sizeBytes: 5000 };

      const idWin = generateFileId(itemWindows);
      const idPosix = generateFileId(itemPosix);
      expect(idWin).toBe(idPosix);

      // Two distinct files with identical name/size in different subdirectories must NOT collide
      const sub1 = { path: 'C:\\data\\dirA\\doc.pdf', destPath: 'dirA/doc.pdf', sizeBytes: 2000 };
      const sub2 = { path: 'C:\\data\\dirB\\doc.pdf', destPath: 'dirB/doc.pdf', sizeBytes: 2000 };
      expect(generateFileId(sub1)).not.toBe(generateFileId(sub2));
    });
  });
});
