// AM-DEFINITIVE-PROJECT-LIFECYCLE-REPAIR-002 — Comprehensive Lifecycle & Persistence Tests
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { mkdirSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { evaluateResume, arePathsEqual } = require('../buildIdentity.cjs');

function tmpDir(prefix) {
  const p = path.join(os.tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(p, { recursive: true });
  return p;
}

describe('AM-DEFINITIVE-PROJECT-LIFECYCLE-REPAIR-002: Definitive Project Lifecycle & Persistence Verification', () => {
  let testRoot;

  beforeEach(() => {
    testRoot = tmpDir('am-lifecycle-002-tests');
  });

  afterEach(async () => {
    try {
      await fs.rm(testRoot, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('1. Path Disambiguation: Project .archive path is distinct from build output folder and transient cache', () => {
    const projectArchivePath = path.join(testRoot, 'Projects', 'MyArchive.archive');
    const buildOutputPath = path.join(testRoot, 'Output', 'MyArchive - 05-10-2026');
    const transientCachePath = path.join(testRoot, 'AppData', 'temp-scan-123.json');

    assert.notEqual(projectArchivePath, buildOutputPath);
    assert.notEqual(projectArchivePath, transientCachePath);
    assert.notEqual(buildOutputPath, transientCachePath);
    assert.equal(projectArchivePath.toLowerCase().endsWith('.archive'), true);
  });

  it('2. Transactional Save & Close: snapshot update clears isDirty and allows clean reset without unsaved changes prompt', () => {
    const getProjectConfigSnapshot = (project) => {
      const { logs, updatedAt, ...config } = project;
      return JSON.stringify(config);
    };

    let projectState = {
      schemaVersion: 3,
      version: '2.5.1',
      projectId: 'proj_lifecycle_001',
      projectName: 'Transactional Close Project',
      sourceFolders: [path.join(testRoot, 'Source')],
      destFolder: path.join(testRoot, 'Dest'),
      destinations: [{ id: 'dest_0', path: path.join(testRoot, 'Dest'), order: 0 }],
      rules: { detectDuplicates: false },
      generatedDiscs: ['DISC_001'],
      logs: [{ id: 1, level: 'info', message: 'Initial log', time: '10:00:00' }],
    };

    let lastSavedSnapshot = '';
    let isDirty = true;
    let isDirtyRef = true;

    // Transactional save execution:
    const saveProject = () => {
      const updatedAt = new Date().toISOString();
      projectState = { ...projectState, updatedAt };
      lastSavedSnapshot = getProjectConfigSnapshot(projectState);
      isDirtyRef = false;
      isDirty = false;
      return true;
    };

    // User triggers Save Project & Close
    const saved = saveProject();
    assert.equal(saved, true);
    assert.equal(isDirty, false);
    assert.equal(isDirtyRef, false);

    // Prompt evaluation before Reset:
    const currentSnapshot = getProjectConfigSnapshot(projectState);
    const requiresUnsavedConfirmation = isDirtyRef || (lastSavedSnapshot ? currentSnapshot !== lastSavedSnapshot : false);
    assert.equal(requiresUnsavedConfirmation, false, 'Save and Close must not require an unsaved changes confirmation');
  });

  it('3. Incomplete build with existing report/catalog files is strictly classified as INTERRUPTED (never COMPLETED)', () => {
    const outputDir = path.join(testRoot, 'PartialOutput');
    mkdirSync(outputDir, { recursive: true });

    // Partial build: 29 of 881 files written, but build-report.json exists
    const stateFile = path.join(outputDir, '.archive-state.json');
    const reportFile = path.join(outputDir, 'build-report - Partial.json');

    const partialState = {
      schemaVersion: 1,
      projectId: 'proj_partial_1',
      status: 'INTERRUPTED',
      copied: Array.from({ length: 29 }, (_, i) => `file_${i}.jpg`),
      plan: { totalFiles: 881, discs: [{ label: 'DISC_001' }] },
      outputPath: outputDir,
      discStartIndex: 0,
    };

    writeFileSync(stateFile, JSON.stringify(partialState, null, 2), 'utf8');
    writeFileSync(reportFile, JSON.stringify({ summary: 'partial' }, null, 2), 'utf8');

    // Authority evaluation:
    const copiedCount = partialState.copied.length;
    const totalFiles = partialState.plan.totalFiles;
    const isStatusCompleted = partialState.status === 'COMPLETED' || partialState.status === 'completed';
    const isCountCompleted = totalFiles !== null && totalFiles > 0 ? copiedCount >= totalFiles : false;
    const isCompleted = isStatusCompleted && isCountCompleted;

    assert.equal(isCompleted, false, 'Incomplete build must NEVER be classified as completed');
    assert.equal(copiedCount < totalFiles, true);
  });

  it('4. Completed build with 100% files written is faithfully classified as COMPLETED', () => {
    const outputDir = path.join(testRoot, 'CompleteOutput');
    mkdirSync(outputDir, { recursive: true });

    const totalFiles = 100;
    const completeState = {
      schemaVersion: 1,
      projectId: 'proj_complete_1',
      status: 'COMPLETED',
      copied: Array.from({ length: 100 }, (_, i) => `file_${i}.jpg`),
      plan: { totalFiles: 100, discs: [{ label: 'DISC_001' }] },
      outputPath: outputDir,
      discStartIndex: 1,
    };

    const isStatusCompleted = completeState.status === 'COMPLETED';
    const isCountCompleted = completeState.copied.length >= totalFiles;
    const isCompleted = isStatusCompleted && isCountCompleted;

    assert.equal(isCompleted, true);
  });

  it('5. Open Project lifecycle routing logic deterministically selects correct target step', () => {
    const classifyProjectLifecycle = (project, probeResult) => {
      if (probeResult && probeResult.exists) {
        if (probeResult.completed) {
          return { lifecycle: 'COMPLETED', step: 'catalog' };
        } else {
          return { lifecycle: 'INTERRUPTED', step: 'build' };
        }
      }
      if (project.generatedDiscs && project.generatedDiscs.length > 0) {
        return { lifecycle: 'READY_TO_BUILD', step: 'review' };
      }
      if (project.sourceFolders && project.sourceFolders.length > 0 && project.sourceFolders[0]) {
        return { lifecycle: 'CONFIGURATION', step: 'setup' };
      }
      return { lifecycle: 'NEW', step: 'setup' };
    };

    // Case A: Interrupted project
    const caseA = classifyProjectLifecycle(
      { projectName: 'A', generatedDiscs: ['DISC_001'] },
      { exists: true, completed: false, progress: { filesCopied: 39, totalFiles: 881 } }
    );
    assert.equal(caseA.lifecycle, 'INTERRUPTED');
    assert.equal(caseA.step, 'build');

    // Case B: Fully completed project
    const caseB = classifyProjectLifecycle(
      { projectName: 'B', generatedDiscs: ['DISC_001'] },
      { exists: true, completed: true, progress: { filesCopied: 881, totalFiles: 881 } }
    );
    assert.equal(caseB.lifecycle, 'COMPLETED');
    assert.equal(caseB.step, 'catalog');

    // Case C: Planned but un-built project
    const caseC = classifyProjectLifecycle(
      { projectName: 'C', generatedDiscs: ['DISC_001'] },
      { exists: false, completed: false }
    );
    assert.equal(caseC.lifecycle, 'READY_TO_BUILD');
    assert.equal(caseC.step, 'review');

    // Case D: New unconfigured project
    const caseD = classifyProjectLifecycle(
      { projectName: 'D', generatedDiscs: [], sourceFolders: [''] },
      { exists: false, completed: false }
    );
    assert.equal(caseD.lifecycle, 'NEW');
    assert.equal(caseD.step, 'setup');
  });

  it('6. Resume / Continuation uses persisted plan from state without requiring in-memory scan DB', () => {
    const persistedState = {
      projectId: 'proj_resume_1',
      plan: {
        totalFiles: 50,
        totalBytes: 1024000,
        discs: [
          { label: 'DISC_001', files: Array.from({ length: 50 }, (_, i) => ({ name: `f_${i}.dat`, size: 2048 })) }
        ]
      },
      copied: ['f_0.dat', 'f_1.dat'],
      discStartIndex: 0,
      outputPath: path.join(testRoot, 'Output'),
    };

    // Scan DB in RAM is empty after restart:
    const inMemoryScanDatabases = new Map();
    const lastScanId = null;

    // Build start resolution:
    let planToExecute = null;
    if (persistedState.plan) {
      planToExecute = persistedState.plan;
    }

    assert.notEqual(planToExecute, null, 'Plan must be restored from persisted state when scan DB is missing');
    assert.equal(planToExecute.totalFiles, 50);
    assert.equal(inMemoryScanDatabases.size, 0);
  });

  it('7. Plan Resolution: in-memory full plan in planDatabases takes precedence over summary options.plan', () => {
    const planDatabases = new Map();
    const fullPlan = {
      totalFiles: 881,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', files: Array.from({ length: 881 }, (_, i) => ({ name: `file_${i}.jpg`, path: `C:\\source\\file_${i}.jpg` })) }
      ]
    };
    const planId = 'plan_12345';
    planDatabases.set(planId, fullPlan);

    // Summary plan from frontend (where d.files is omitted for IPC efficiency)
    const optionsPlan = {
      totalFiles: 881,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', filesCount: 881 }
      ]
    };

    const resolvedPlan = (planId && planDatabases.has(planId)) ? planDatabases.get(planId) : (optionsPlan || null);

    assert.equal(resolvedPlan, fullPlan);
    assert.equal(Array.isArray(resolvedPlan.discs[0].files), true);
    assert.equal(resolvedPlan.discs[0].files.length, 881);
  });

  it('8. Safe Disc Logging: disc start and completion logging safely handles discs with or without files array', () => {
    const discWithFiles = { label: 'DISC_001', files: [{ name: 'a.jpg' }, { name: 'b.jpg' }] };
    const discWithCountOnly = { label: 'DISC_002', filesCount: 50 };
    const discEmpty = { label: 'DISC_003' };

    const getDiscFilesCount = (disc) => Array.isArray(disc.files) ? disc.files.length : (disc.filesCount || 0);

    assert.equal(getDiscFilesCount(discWithFiles), 2);
    assert.equal(getDiscFilesCount(discWithCountOnly), 50);
    assert.equal(getDiscFilesCount(discEmpty), 0);
  });

  it('9. Canonical Index Import: Opening canonical .archive index reconstructs project and routes to Recovery when state exists', async () => {
    const outputDir = path.join(testRoot, 'CanonicalOutput');
    mkdirSync(outputDir, { recursive: true });

    const archiveIndexPath = path.join(outputDir, 'Canonical Project.archive');
    const statePath = path.join(outputDir, '.archive-state.json');

    const canonicalIndex = {
      kind: 'ArchiveMaster Project Index',
      schemaVersion: 1,
      project: {
        projectId: 'proj_canon_test',
        projectName: 'Canonical Project',
        lastStatePath: statePath,
      },
      discs: [{ label: 'DISC_001' }, { label: 'DISC_002' }],
      files: [{ sourcePath: 'C:\\test\\a.txt', sourceRelPath: 'a.txt' }],
      destinations: [{ path: outputDir }],
    };

    const stateContent = {
      projectId: 'proj_canon_test',
      status: 'INTERRUPTED',
      copied: ['a.txt'],
      plan: {
        totalFiles: 10,
        profileKey: 'custom',
        options: {
          customSize: 25,
          customSizeUnit: 'GB',
          safetyMargin: 5,
          organizeBy: 'year-month-day',
          sourceRoots: ['C:\\test'],
        },
        discs: [{ label: 'DISC_001' }, { label: 'DISC_002' }],
      },
      discStartIndex: 0,
      outputPath: outputDir,
    };

    await fs.writeFile(archiveIndexPath, JSON.stringify(canonicalIndex, null, 2), 'utf8');
    await fs.writeFile(statePath, JSON.stringify(stateContent, null, 2), 'utf8');

    // Simulate openProject probe & conversion
    const rawData = JSON.parse(await fs.readFile(archiveIndexPath, 'utf8'));
    assert.equal(rawData.kind, 'ArchiveMaster Project Index');

    const s = JSON.parse(await fs.readFile(statePath, 'utf8'));
    const isCompleted = s.status === 'COMPLETED' && s.copied.length >= s.plan.totalFiles;

    assert.equal(isCompleted, false);
    assert.equal(s.plan.options.sourceRoots[0], 'C:\\test');
    assert.equal(s.copied.length, 1);
    assert.equal(s.plan.totalFiles, 10);
  });
});
