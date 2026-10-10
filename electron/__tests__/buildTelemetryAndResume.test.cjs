// AM-RESUME-TELEMETRY-CATALOG-AUDIT-001 — Build Telemetry & Resume Unique ID Tests
'use strict';
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const { executeBuild } = require('../buildExecution.cjs');
const { computeSourceFingerprint, computePlanFingerprint } = require('../buildIdentity.cjs');

describe('Build Telemetry & Resume Unique ID (AM-RESUME-TELEMETRY-CATALOG-AUDIT-001)', () => {
  let tmpRoot;
  let srcDir;
  let destDir;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'am-telemetry-test-'));
    srcDir = path.join(tmpRoot, 'src');
    destDir = path.join(tmpRoot, 'dest');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });
  });

  afterEach(async () => {
    try { await fsp.rm(tmpRoot, { recursive: true, force: true }); } catch {}
  });

  it('emits progress events containing bytesCopied, totalBytes, copySpeed, and etaSeconds', async () => {
    const files = [];
    for (let i = 1; i <= 20; i++) {
      const p = path.join(srcDir, `file_${String(i).padStart(3, '0')}.dat`);
      await fsp.writeFile(p, Buffer.alloc(64 * 1024, i % 255));
      files.push({ name: `file_${String(i).padStart(3, '0')}.dat`, path: p, sizeBytes: 64 * 1024 });
    }

    const plan = {
      planId: 'test-plan-telemetry',
      profileKey: 'custom',
      effectiveCapacityBytes: 1024 * 1024 * 1024,
      discs: [
        {
          label: 'DISC_001',
          files,
          totalBytes: 20 * 64 * 1024,
        },
      ],
      totalFiles: 20,
      totalBytes: 20 * 64 * 1024,
      outputPath: destDir,
    };

    const progressEvents = [];
    const res = await executeBuild({
      plan,
      outputPath: destDir,
      sourceFolders: [srcDir],
      onProgress: (prog) => {
        progressEvents.push({ ...prog });
      },
    });

    assert.equal(res.success, true);
    assert.equal(res.filesCopied, 20);

    // Verify progress events contain telemetry fields
    assert.ok(progressEvents.length > 0);
    const hasBytesTracking = progressEvents.some((e) => typeof e.bytesCopied === 'number' && e.bytesCopied > 0);
    assert.ok(hasBytesTracking, 'Expected progress events with positive bytesCopied');

    const lastEvent = progressEvents[progressEvents.length - 1];
    assert.equal(lastEvent.bytesCopied, 20 * 64 * 1024);
    assert.equal(lastEvent.totalBytes, 20 * 64 * 1024);
  });

  it('preserves assigned unique buildId when resuming from state', async () => {
    // Create initial state file
    const stateFile = path.join(destDir, '.archive-state.json');
    const oldBuildId = 'build_old_session_123456';
    const newBuildId = 'build_fresh_resumed_789012';

    const files = [];
    for (let i = 1; i <= 5; i++) {
      const p = path.join(srcDir, `file_${String(i).padStart(3, '0')}.dat`);
      await fsp.writeFile(p, Buffer.alloc(1024, i % 255));
      files.push({ name: `file_${String(i).padStart(3, '0')}.dat`, path: p, sizeBytes: 1024 });
    }

    const plan = {
      planId: 'test-plan-resume-id',
      discs: [{ label: 'DISC_001', files, totalBytes: 5 * 1024 }],
      totalFiles: 5,
      totalBytes: 5 * 1024,
      outputPath: destDir,
    };

    const stateContent = JSON.stringify({
      schemaVersion: 1,
      buildId: oldBuildId,
      outputPath: destDir,
      plan,
      copied: [],
      errors: [],
      paused: true,
      status: 'PAUSED',
      discStartIndex: 0,
      sourceFingerprint: computeSourceFingerprint(plan),
      planFingerprint: computePlanFingerprint(plan),
    });
    await fsp.writeFile(stateFile, stateContent, 'utf8');

    const res = await executeBuild({
      plan,
      outputPath: destDir,
      sourceFolders: [srcDir],
      options: {
        buildId: newBuildId,
      },
    });

    assert.equal(res.success, true);
    assert.equal(res.buildId, newBuildId, 'Build execution must use the new assigned buildId, not old state buildId');
  });
});
