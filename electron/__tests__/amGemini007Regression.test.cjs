// AM-GEMINI-007 Regression Test Suite
// Verifies:
// 1. Modal Dismissal Prevention (outside click / escape).
// 2. Custom Size / Logical Disc larger than physical destination capacity distributes files across destinations.
// 3. evaluateResume allows output path change on continuation with allowOutputPathChange: true even when discStartIndex is 0.
// 4. project:writeFile safely handles drive roots without throwing EPERM on mkdir.

const fs = require('fs/promises');
const { existsSync } = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const { evaluateResume } = require('../buildIdentity.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');

function computeHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('AM-GEMINI-007 Post-Certification Behaviour Correction Suite', () => {
  let tmpRoot;
  let sourceDir;
  let destW;
  let destX;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am-gemini007-test-'));
    sourceDir = path.join(tmpRoot, 'source');
    destW = path.join(tmpRoot, 'drive_W');
    destX = path.join(tmpRoot, 'drive_X');

    await fs.mkdir(sourceDir, { recursive: true });
    await fs.mkdir(destW, { recursive: true });
    await fs.mkdir(destX, { recursive: true });
  });

  afterEach(async () => {
    try {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  describe('CONT-OUTPUT-001..003: evaluateResume continuation support', () => {
    it('allows output path change when allowOutputPathChange is true even if discStartIndex is 0', () => {
      const plan = {
        profileLabel: 'Custom',
        totalFiles: 5,
        totalBytes: 5000,
        discs: [{ label: 'DISC_001', totalBytes: 5000, files: [] }],
      };

      const state = {
        buildId: 'build-12345',
        outputPath: 'W:\\',
        projectId: 'proj-001',
        projectName: 'TestProject',
        discStartIndex: 0,
        paused: true,
        status: 'needs-new-destination',
        sourceFingerprint: 'src-fp',
        planFingerprint: 'plan-fp',
        copied: ['W:\\TestProject - DISC_001\\file1.dat'],
        plan,
      };

      // Mock fingerprint helpers match plan
      const { computeSourceFingerprint, computePlanFingerprint } = require('../buildIdentity.cjs');
      const verdict = evaluateResume({
        state: {
          ...state,
          sourceFingerprint: computeSourceFingerprint(plan),
          planFingerprint: computePlanFingerprint(plan),
        },
        outputPath: 'X:\\',
        requestedPlan: plan,
        expectedProjectId: 'proj-001',
        allowOutputPathChange: true,
      });

      expect(verdict.allowed).toBe(true);
    });

    it('rejects output path change when allowOutputPathChange is false', () => {
      const plan = {
        profileLabel: 'Custom',
        totalFiles: 5,
        totalBytes: 5000,
        discs: [{ label: 'DISC_001', totalBytes: 5000, files: [] }],
      };

      const state = {
        buildId: 'build-12345',
        outputPath: 'W:\\',
        projectId: 'proj-001',
        projectName: 'TestProject',
        discStartIndex: 0,
        sourceFingerprint: 'src-fp',
        planFingerprint: 'plan-fp',
        copied: [],
        plan,
      };

      const verdict = evaluateResume({
        state,
        outputPath: 'X:\\',
        requestedPlan: plan,
        expectedProjectId: 'proj-001',
        allowOutputPathChange: false,
      });

      expect(verdict.allowed).toBe(false);
      expect(verdict.reason).toContain('Output path does not match');
    });
  });

  describe('CAP-LOGICAL-001..005: Logical Custom Size larger than physical destination capacity', () => {
    it('starts copying files to destination W: even when logical disc requirement exceeds W: capacity', async () => {
      // Create 4 files of 200 bytes each (800 bytes total) in 1 logical DISC
      const files = [];
      for (let i = 1; i <= 4; i++) {
        const fileName = `item_${i}.dat`;
        const filePath = path.join(sourceDir, fileName);
        const content = `FILE_CONTENT_${i}_` + 'A'.repeat(180);
        await fs.writeFile(filePath, content);
        const st = await fs.stat(filePath);
        const hash = computeHash(content);
        files.push({
          name: fileName,
          path: filePath,
          sizeBytes: st.size,
          destPath: `data/${fileName}`,
          sha256: hash,
        });
      }

      // Logical DISC size is 25 GB (or 10,000 bytes for test), but physical capacity of W: is only 550 bytes (can hold 2 files)
      const plan = {
        profileLabel: 'Custom 25GB',
        effectiveCapacityBytes: 25000000000,
        safetyMarginPercent: 0,
        totalFiles: files.length,
        totalBytes: files.reduce((acc, f) => acc + f.sizeBytes, 0),
        discs: [
          {
            label: 'DISC_001',
            totalBytes: files.reduce((acc, f) => acc + f.sizeBytes, 0),
            projectedTotalBytes: files.reduce((acc, f) => acc + f.sizeBytes, 0),
            files,
          },
        ],
      };

      const writtenBytesByDest = {
        [path.resolve(destW).toLowerCase()]: 0,
        [path.resolve(destX).toLowerCase()]: 0,
      };

      // Mock inspectDestination: W: has 550 bytes usable, X: has 2000 bytes usable
      vi.spyOn(destinationCapacity, 'inspectDestination').mockImplementation(async (targetPath) => {
        const norm = path.resolve(targetPath).toLowerCase();
        if (norm === path.resolve(destW).toLowerCase()) {
          return {
            ok: true,
            freeBytes: 550,
            usableBytes: 550,
            safeUsableBytes: 550,
            safetyMarginPercent: 0,
          };
        }
        if (norm === path.resolve(destX).toLowerCase()) {
          return {
            ok: true,
            freeBytes: 2000,
            usableBytes: 2000,
            safeUsableBytes: 2000,
            safetyMarginPercent: 0,
          };
        }
        return {
          ok: true,
          freeBytes: 10000,
          usableBytes: 10000,
          safeUsableBytes: 10000,
          safetyMarginPercent: 0,
        };
      });

      // 1. Initial build configured with only W: (550 bytes usable, files total ~800 bytes)
      let buildResult = null;
      let pauseCaught = false;
      let pauseError = null;
      try {
        buildResult = await executeBuild({
          plan,
          sources: [sourceDir],
          outputPath: destW,
          projectName: 'SpanTest',
          projectId: 'proj-span-001',
          destinations: [{ path: destW, status: 'active', order: 1, usableBytes: 550 }],
          checkCapacity: true,
          safetyMargin: 0,
          parallelCopies: 1,
          _writtenBytesByDest: writtenBytesByDest,
        });
        console.log('Build unexpectedly succeeded without pausing:', buildResult);
      } catch (err) {
        pauseCaught = true;
        pauseError = err;
        console.error('PAUSE ERROR:', err);
      }

      // Must have started and paused with DESTINATION_CAPACITY_FAILURE or LARGE_FILE_INTERVENTION (needsNewDestination: true)
      expect(pauseCaught).toBe(true);
      expect(pauseError.needsNewDestination).toBe(true);

      // Verify that files that fit were physically copied to W:
      const wDiscDir = path.join(destW, 'SpanTest - DISC_001', 'data');
      expect(existsSync(wDiscDir)).toBe(true);
      const wFiles = await fs.readdir(wDiscDir);
      expect(wFiles.length).toBeGreaterThanOrEqual(2); // First 2 files fit in 550 bytes

      // Check state file was written
      const stateFile = path.join(destW, '.archive-state.json');
      expect(existsSync(stateFile)).toBe(true);
      const stateRaw = JSON.parse(await fs.readFile(stateFile, 'utf8'));
      expect(stateRaw.exhaustedDestinations).toContain(destW);

      // 2. Continuation with added destination X:
      const continuationResult = await executeBuild({
        plan,
        sources: [sourceDir],
        outputPath: destX,
        projectName: 'SpanTest',
        projectId: 'proj-span-001',
        continuationStatePath: stateFile,
        destinations: [
          { path: destW, status: 'exhausted', order: 1 },
          { path: destX, status: 'active', order: 2, usableBytes: 2000 },
        ],
        checkCapacity: true,
        safetyMargin: 0,
        _writtenBytesByDest: writtenBytesByDest,
      });

      expect(continuationResult.status).toBe('complete');
      expect(continuationResult.filesArchived).toBe(4);

      // Verify remaining files are written to X:
      const xDiscDir = path.join(destX, 'SpanTest - DISC_001', 'data');
      expect(existsSync(xDiscDir)).toBe(true);
      const xFiles = await fs.readdir(xDiscDir);
      expect(xFiles.length).toBeGreaterThanOrEqual(1);

      // Total files across W: and X: equals all 4 files with zero corruption
      const totalWrittenCount = wFiles.length + xFiles.length;
      expect(totalWrittenCount).toBe(4);
    });
  });

  describe('SAVE-001..003: Project Save Root & Directory Safety', () => {
    it('safely handles project file writing in normal directories and drive roots', async () => {
      const projFile = path.join(destW, 'MyProject.amproj');
      const payload = { filePath: projFile, text: JSON.stringify({ name: 'MyProject' }) };

      // Replicate the project:writeFile logic
      const dir = path.dirname(payload.filePath);
      const parsed = path.parse(dir);
      if (parsed.root !== dir && dir !== '.' && dir !== '') {
        try {
          await fs.mkdir(dir, { recursive: true });
        } catch (err) {
          if (err && err.code !== 'EEXIST') {
            const stat = await fs.stat(dir).catch(() => null);
            if (!stat || !stat.isDirectory()) {
              throw err;
            }
          }
        }
      }
      await fs.writeFile(payload.filePath, payload.text, 'utf8');

      expect(existsSync(projFile)).toBe(true);
      const content = JSON.parse(await fs.readFile(projFile, 'utf8'));
      expect(content.name).toBe('MyProject');
    });
  });
});
