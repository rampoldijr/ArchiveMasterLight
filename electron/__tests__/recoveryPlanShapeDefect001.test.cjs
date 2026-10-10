// DEFECT-001 — Recovery Plan Shape Normalization & Presentation Safety Test
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { mkdirSync, existsSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function tmpDir(prefix) {
  const p = path.join(os.tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(p, { recursive: true });
  return p;
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || isNaN(bytes) || bytes < 0) return '0 B';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const k = 1024;
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const idx = Math.min(i, units.length - 1);
  return `${parseFloat((bytes / Math.pow(k, idx)).toFixed(2))} ${units[idx]}`;
}

function normalizeRestoredPlan(plan) {
  if (!plan || typeof plan !== 'object') return null;
  const rawDiscs = Array.isArray(plan.discs) ? plan.discs : [];
  const normalizedDiscs = rawDiscs.map((d, idx) => {
    if (!d || typeof d !== 'object') return d;
    const files = Array.isArray(d.files) ? d.files : [];
    const filesCount = typeof d.filesCount === 'number' ? d.filesCount : files.length;
    const totalBytes = typeof d.totalBytes === 'number' ? d.totalBytes : (typeof d.sizeBytes === 'number' ? d.sizeBytes : 0);
    return {
      ...d,
      id: d.id || `disc_${idx + 1}`,
      label: d.label || `DISC_${String(idx + 1).padStart(3, '0')}`,
      filesCount,
      totalBytes,
      formattedSize: typeof d.formattedSize === 'string' && d.formattedSize.length > 0 ? d.formattedSize : formatBytes(totalBytes),
    };
  });
  const planTotalFiles = typeof plan.totalFiles === 'number'
    ? plan.totalFiles
    : normalizedDiscs.reduce((acc, d) => acc + (d.filesCount || 0), 0);
  const planTotalBytes = typeof plan.totalBytes === 'number'
    ? plan.totalBytes
    : (typeof plan.projectedTotalBytes === 'number' ? plan.projectedTotalBytes : normalizedDiscs.reduce((acc, d) => acc + (d.totalBytes || 0), 0));
  return {
    ...plan,
    discs: normalizedDiscs,
    totalFiles: planTotalFiles,
    totalBytes: planTotalBytes,
    formattedSize: typeof plan.formattedSize === 'string' && plan.formattedSize.length > 0 ? plan.formattedSize : formatBytes(planTotalBytes),
  };
}

describe('DEFECT-001 — Recovery Plan Shape Normalization', () => {
  let testRoot;

  beforeEach(() => {
    testRoot = tmpDir('am-defect001-tests');
  });

  afterEach(async () => {
    try {
      await fs.rm(testRoot, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('normalizes engine-persisted plan where discs lack filesCount and formattedSize', () => {
    const rawEnginePlan = {
      profileKey: 'dvd_4_7gb',
      capacityBytes: 4700000000,
      discs: [
        {
          id: 'disc_1',
          label: 'DISC_001',
          files: [
            { path: 'C:/data/file1.bin', size: 1048576, sizeBytes: 1048576 },
            { path: 'C:/data/file2.bin', size: 2097152, sizeBytes: 2097152 },
          ],
          totalBytes: 3145728,
        },
        {
          id: 'disc_2',
          label: 'DISC_002',
          files: [
            { path: 'C:/data/file3.bin', size: 524288, sizeBytes: 524288 },
          ],
          totalBytes: 524288,
        },
      ],
    };

    const normalized = normalizeRestoredPlan(rawEnginePlan);

    assert.ok(normalized);
    assert.equal(normalized.discs.length, 2);
    assert.equal(normalized.discs[0].filesCount, 2);
    assert.equal(normalized.discs[0].formattedSize, '3 MB');
    assert.equal(normalized.discs[1].filesCount, 1);
    assert.equal(normalized.discs[1].formattedSize, '512 KB');
    assert.equal(normalized.totalFiles, 3);
    assert.equal(normalized.totalBytes, 3670016);
    assert.equal(normalized.formattedSize, '3.5 MB');
  });

  it('preserves existing filesCount and formattedSize if already present', () => {
    const planWithPresentation = {
      discs: [
        {
          id: 'disc_1',
          label: 'DISC_001',
          files: [{ path: 'C:/data/f.bin', size: 100 }],
          filesCount: 1,
          totalBytes: 100,
          formattedSize: '100 B',
        },
      ],
      totalFiles: 1,
      totalBytes: 100,
      formattedSize: '100 B',
    };

    const normalized = normalizeRestoredPlan(planWithPresentation);
    assert.equal(normalized.discs[0].filesCount, 1);
    assert.equal(normalized.discs[0].formattedSize, '100 B');
    assert.equal(normalized.totalFiles, 1);
    assert.equal(normalized.formattedSize, '100 B');
  });

  it('handles empty discs and null plan safely', () => {
    assert.equal(normalizeRestoredPlan(null), null);
    assert.equal(normalizeRestoredPlan(undefined), null);

    const emptyPlan = { discs: [] };
    const normalized = normalizeRestoredPlan(emptyPlan);
    assert.deepEqual(normalized.discs, []);
    assert.equal(normalized.totalFiles, 0);
    assert.equal(normalized.totalBytes, 0);
    assert.equal(normalized.formattedSize, '0 B');
  });
});
