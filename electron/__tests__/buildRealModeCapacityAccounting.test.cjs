// AM-OPENCODE-009 regression — REAL-mode capacity accounting.
//
// Root cause: in real (non-simulation) mode, getWrittenBytesForDest() returned
// a session-written-bytes ledger. Physical free space (fs.statfs) ALREADY
// reflects those bytes, so subtracting them again double-counted the same
// writes and made `available = safeUsable − sessionWritten` understate the true
// free space. A destination was therefore declared exhausted while real space
// still exceeded the next disc's cost (proven live at DISC_005: usable=276 MB,
// written=264 MB, available=12 MB, required=93 MB, physical free≈277 MB).
//
// This test runs executeBuild in REAL mode (no _writtenBytesByDest) and mocks
// inspectDestination to return physically-decreasing free space (a faithful
// statfs simulation). The second disc fits physically but would be falsely
// rejected if the session ledger were subtracted again.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const { executeBuild } = require('../buildExecution.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');

const FILE_SIZE = 4 * 1024 * 1024; // 4 MiB per file
const PER_DISC_OVERHEAD = 2 * 1024 * 1024; // destinationCapacity.PER_DISC_METADATA_OVERHEAD_BYTES
const BASE_FREE = 12 * 1024 * 1024; // simulated physical free space

function physicalBytes(dir) {
  let sum = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else { try { sum += fs.statSync(f).size; } catch {} }
    }
  };
  walk(dir);
  return sum;
}

function findFile(dir, name) {
  let found = false;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name === name) found = true;
    }
  };
  walk(dir);
  return found;
}

describe('Real-mode capacity accounting — no double deduction (AM-OPENCODE-009)', () => {
  let tmpRoot;
  let srcDir;
  let destDir;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'am009-cap-'));
    srcDir = path.join(tmpRoot, 'src');
    destDir = path.join(tmpRoot, 'dest');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });
  });

  afterEach(async () => {
    try { await fsp.rm(tmpRoot, { recursive: true, force: true }); } catch {}
    vi.restoreAllMocks();
  });

  it('DISC_002 fits when statfs free already reflects the physically-written DISC_001', async () => {
    const makeFile = async (name) => {
      const p = path.join(srcDir, name);
      const fd = await fsp.open(p, 'w');
      await fd.truncate(FILE_SIZE);
      await fd.close();
      return { name, path: p, sizeBytes: FILE_SIZE };
    };
    const f1 = await makeFile('a.bin');
    const f2 = await makeFile('b.bin');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: FILE_SIZE + PER_DISC_OVERHEAD,
      safetyMarginPercent: 0,
      totalFiles: 2,
      totalBytes: FILE_SIZE * 2,
      discs: [
        { label: 'DISC_001', files: [f1], totalBytes: FILE_SIZE, totalFiles: 1, projectedTotalBytes: FILE_SIZE },
        { label: 'DISC_002', files: [f2], totalBytes: FILE_SIZE, totalFiles: 1, projectedTotalBytes: FILE_SIZE },
      ],
    };

    // Faithful statfs simulation: free space physically decreases as files appear.
    vi.spyOn(destinationCapacity, 'inspectDestination').mockImplementation(async () => {
      const free = Math.max(0, BASE_FREE - physicalBytes(destDir));
      return {
        ok: true,
        totalBytes: BASE_FREE,
        freeBytes: free,
        reservedBytes: 0,
        safeUsableBytes: free,
        usableBytes: free,
        safetyMarginPercent: 0,
        fsType: 0,
        fsTypeLabel: 'TEST',
        root: path.parse(destDir).root,
        device: 0,
      };
    });

    // REAL mode — no _writtenBytesByDest ledger anywhere.
    const result = await executeBuild({
      plan,
      outputPath: destDir,
      destinations: [{ id: 'dest_1', path: destDir }],
      sourceFolders: [srcDir],
      options: { checkCapacity: true, safetyMargin: 0, parallelCopies: 1 },
    });

    assert.equal(result.success, true, 'build must complete — DISC_002 must NOT be falsely rejected');
    assert.equal(result.status, 'complete');
    assert.equal(findFile(destDir, 'b.bin'), true, 'DISC_002 file must be physically written');
    assert.ok(physicalBytes(destDir) >= FILE_SIZE * 2, 'both 4 MiB files physically present');
  });
});