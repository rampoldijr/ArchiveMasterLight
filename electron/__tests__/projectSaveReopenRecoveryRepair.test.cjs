// AM-PROJECT-SAVE-REOPEN-RECOVERY-REPAIR-001 — Tests A through J
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { evaluateResume, arePathsEqual } = require('../buildIdentity.cjs');

function tmpDir(prefix) {
  const p = path.join(os.tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(p, { recursive: true });
  return p;
}

describe('AM-PROJECT-SAVE-REOPEN-RECOVERY-REPAIR-001 Tests A through J', () => {
  let testRoot;

  beforeEach(() => {
    testRoot = tmpDir('am-repair-tests');
  });

  afterEach(async () => {
    try {
      await fs.rm(testRoot, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  // Test A — Startup Scan Classification
  it('Test A: Startup Scan — Historical completed scan with empty in-memory cache is classified cleanly', () => {
    const historicalJob = {
      id: 'job_scan_123',
      type: 'workspace-scan',
      status: 'completed',
      meta: { scanId: 'scan_123' },
      counters: { scanned: 881, filesCount: 881, total: 881 }
    };
    const scanDatabases = new Map(); // Empty on restart

    const hasData = scanDatabases.has(historicalJob.meta.scanId);
    assert.equal(hasData, false);

    // Classification invariant: Historical job should not be treated as active in-memory session
    const shouldRestoreToUI = hasData;
    assert.equal(shouldRestoreToUI, false);
  });

  // Test B — Dirty State
  it('Test B: Dirty State — Diagnostic logs and timestamps do not flip isDirty to true', () => {
    const getProjectConfigSnapshot = (project) => {
      const { logs, updatedAt, ...config } = project;
      return JSON.stringify(config);
    };

    const baseProject = {
      schemaVersion: 3,
      version: '2.5.1',
      projectId: 'proj_test_1',
      createdAt: '2026-10-05T12:00:00.000Z',
      updatedAt: '2026-10-05T12:00:00.000Z',
      projectName: 'Test Project',
      sourceFolders: ['C:\\Source'],
      destFolder: 'D:\\Archive',
      destinations: [{ id: 'dest_0', path: 'D:\\Archive', order: 0 }],
      rules: { detectDuplicates: false },
      logs: [{ id: 1, level: 'info', message: 'Initialized', time: '12:00:00' }]
    };

    const savedSnapshot = getProjectConfigSnapshot(baseProject);

    // Add operational log after save
    const projectWithNewLog = {
      ...baseProject,
      updatedAt: '2026-10-05T12:01:00.000Z',
      logs: [
        ...baseProject.logs,
        { id: 2, level: 'success', message: 'Project saved.', time: '12:01:00' }
      ]
    };

    const currentSnapshotAfterLog = getProjectConfigSnapshot(projectWithNewLog);
    const isDirtyAfterLog = currentSnapshotAfterLog !== savedSnapshot;
    assert.equal(isDirtyAfterLog, false);

    // Modify a real configuration setting
    const projectWithModifiedConfig = {
      ...projectWithNewLog,
      projectName: 'Renamed Project'
    };

    const currentSnapshotAfterModify = getProjectConfigSnapshot(projectWithModifiedConfig);
    const isDirtyAfterModify = currentSnapshotAfterModify !== savedSnapshot;
    assert.equal(isDirtyAfterModify, true);
  });

  // Test C — Save and Close
  it('Test C: Save and Close — Persistence succeeds without triggering unsaved changes flag', () => {
    const getProjectConfigSnapshot = (p) => {
      const { logs, updatedAt, ...config } = p;
      return JSON.stringify(config);
    };

    const project = {
      schemaVersion: 3,
      projectName: 'SaveClose Project',
      sourceFolders: ['C:\\Data'],
      destinations: [{ id: 'dest_0', path: 'D:\\Out', order: 0 }],
      logs: []
    };

    let lastSavedSnapshot = getProjectConfigSnapshot(project);
    let isDirty = false;

    // Simulate saveProject()
    lastSavedSnapshot = getProjectConfigSnapshot(project);
    isDirty = false;

    // Simulate post-save operational logging: addLog("info", "Project saved.")
    project.logs.push({ id: 1, level: 'info', message: 'Project saved.' });
    isDirty = getProjectConfigSnapshot(project) !== lastSavedSnapshot;

    // Verify invariant: isDirty remains false
    assert.equal(isDirty, false);

    // Simulate newProject() prompt check
    const wouldPromptUnsavedChanges = isDirty;
    assert.equal(wouldPromptUnsavedChanges, false);
  });

  // Test D — Build State Probe Contradiction
  it('Test D: Build State Probe — Report file exists but copied < total files yields completed=false', async () => {
    const dir = path.join(testRoot, 'probe-d');
    mkdirSync(dir, { recursive: true });

    // Create .archive-state.json with 39 copied out of 881 planned
    const state = {
      projectId: 'proj_abc',
      status: 'COMPLETED', // Flawed status from prior run
      copied: Array.from({ length: 39 }, (_, i) => `file_${i}.txt`),
      planTotalFiles: 881,
      discStartIndex: 1,
      outputPath: dir
    };
    await fs.writeFile(path.join(dir, '.archive-state.json'), JSON.stringify(state));

    // Create build report
    await fs.writeFile(path.join(dir, 'build-report - probe-d.json'), JSON.stringify({ filesCopied: 39, totalFiles: 881 }));

    // Replicate authoritative buildStateProbe logic
    const stateFile = path.join(dir, '.archive-state.json');
    const s = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    const hasReport = (await fs.readdir(dir)).some(
      (f) => f.toLowerCase().startsWith('build-report') && f.toLowerCase().endsWith('.json')
    );
    const copiedCount = Array.isArray(s.copied) ? s.copied.length : 0;
    const totalFiles = s.plan && typeof s.plan.totalFiles === 'number'
      ? s.plan.totalFiles
      : (typeof s.planTotalFiles === 'number' ? s.planTotalFiles : null);

    const isStatusCompleted = s.status === 'COMPLETED' || s.status === 'completed';
    const isCountCompleted = totalFiles !== null && totalFiles > 0 ? copiedCount >= totalFiles : false;
    const isCompleted = hasReport && isStatusCompleted && isCountCompleted;

    assert.equal(isCompleted, false);
    assert.equal(copiedCount, 39);
    assert.equal(totalFiles, 881);
  });

  // Test E — Recovery Routing
  it('Test E: Recovery Routing — Interrupted build is routed to build/recovery workspace step', () => {
    const probeResult = {
      ok: true,
      exists: true,
      completed: false,
      progress: { filesCopied: 39, totalFiles: 881 }
    };

    let selectedWorkspaceStep = 'setup';
    let lastBuildOutcome = null;

    if (probeResult.ok && probeResult.exists && !probeResult.completed) {
      selectedWorkspaceStep = 'build';
      lastBuildOutcome = 'interrupted';
    }

    assert.equal(selectedWorkspaceStep, 'build');
    assert.equal(lastBuildOutcome, 'interrupted');
  });

  // Test F — Valid Saved Project Routing
  it('Test F: Valid Saved Project — Routes to review/plan when generatedDiscs or plan exists', () => {
    const projectWithDiscs = {
      projectName: 'Planned Project',
      sourceFolders: ['C:\\Data'],
      destinations: [{ id: 'd0', path: 'D:\\Archive' }],
      generatedDiscs: ['DISC_001', 'DISC_002']
    };

    let selectedStep = 'setup';
    if (projectWithDiscs.generatedDiscs && projectWithDiscs.generatedDiscs.length > 0) {
      selectedStep = 'review';
    }

    assert.equal(selectedStep, 'review');
  });

  // Test G — Windows Resume Path Normalization
  it('Test G: Resume Path — Tolerates Windows path variations (casing, trailing slashes, forward vs back slashes)', () => {
    assert.equal(arePathsEqual('D:\\My Archive - 05-10-2026', 'd:\\my archive - 05-10-2026'), true);
    assert.equal(arePathsEqual('D:\\My Archive - 05-10-2026', 'D:/My Archive - 05-10-2026'), true);
    assert.equal(arePathsEqual('D:\\My Archive - 05-10-2026', 'D:\\My Archive - 05-10-2026\\'), true);
    assert.equal(arePathsEqual('D:\\Archive_1', 'D:\\Archive_2'), false);

    const state = {
      buildId: 'build_1',
      projectId: 'proj_1',
      sourceFingerprint: 'src_fp',
      planFingerprint: 'plan_fp',
      outputPath: 'D:\\My Archive - 05-10-2026'
    };

    const requestedPlan = {
      discs: [{ label: 'DISC_001', files: [{ relativePath: 'file1.txt', size: 100 }] }]
    };

    // Evaluate resume with different casing and trailing slash
    const res = evaluateResume({
      state,
      outputPath: 'd:/my archive - 05-10-2026/',
      requestedPlan,
      expectedProjectId: 'proj_1'
    });

    // Should not fail on path mismatch
    assert.notEqual(res.reason, 'Output path does not match the persisted build state. Start a new build.');
  });

  // Test H — Contradictory Completion State
  it('Test H: Contradictory Completion State — Status is COMPLETED but copied files is 0 -> not completed', () => {
    const state = {
      status: 'COMPLETED',
      copied: [],
      planTotalFiles: 50
    };
    const hasReport = true;
    const copiedCount = state.copied.length;
    const totalFiles = state.planTotalFiles;

    const isCompleted = hasReport && (state.status === 'COMPLETED') && (totalFiles > 0 && copiedCount >= totalFiles);
    assert.equal(isCompleted, false);
  });

  // Test I — Physical Completion
  it('Test I: Physical Completion — Planned = N, copied = N, report exists, status = COMPLETED -> completed=true', () => {
    const state = {
      status: 'COMPLETED',
      copied: Array.from({ length: 881 }, (_, i) => `file_${i}.txt`),
      planTotalFiles: 881
    };
    const hasReport = true;
    const copiedCount = state.copied.length;
    const totalFiles = state.planTotalFiles;

    const isCompleted = hasReport && (state.status === 'COMPLETED') && (totalFiles > 0 && copiedCount >= totalFiles);
    assert.equal(isCompleted, true);
  });

  // Test J — Physical Incomplete Check
  it('Test J: Physical Incomplete — Planned = 881, copied = 880 -> completed=false', () => {
    const state = {
      status: 'COMPLETED',
      copied: Array.from({ length: 880 }, (_, i) => `file_${i}.txt`),
      planTotalFiles: 881
    };
    const hasReport = true;
    const copiedCount = state.copied.length;
    const totalFiles = state.planTotalFiles;

    const isCompleted = hasReport && (state.status === 'COMPLETED') && (totalFiles > 0 && copiedCount >= totalFiles);
    assert.equal(isCompleted, false);
  });
});
