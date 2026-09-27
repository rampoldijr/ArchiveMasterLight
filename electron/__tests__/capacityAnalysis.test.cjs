const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  CAPACITY_STATUS,
  inspectDestinationCapacity,
  classifyCapacityCondition,
  analyzeDestinations,
  aggregateCapacityPreview,
  marginAppliedOnceProof,
} = require('../capacityAnalysis.cjs');

function tmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('MB50.06 — Safety Margin applied exactly once', () => {
  it('usable = min(free, customSize-capped) − ONE reserve; double reduction is never produced', () => {
    const proof = marginAppliedOnceProof({ totalBytes: 1000, freeBytes: 800, customSizeBytes: null, safetyMarginPercent: 10 });
    expect(proof.reserved).toBe(100); // 10% of total, once
    expect(proof.usable).toBe(700);   // 800 − 100 (margin once)
    expect(proof.marginAppliedOnce).toBe(true);
    expect(proof.doubleReduced).toBeLessThanOrEqual(proof.usable);
  });

  it('margin is applied once even with Custom Size capping the planning total', () => {
    const proof = marginAppliedOnceProof({ totalBytes: 1000, freeBytes: 1000, customSizeBytes: 500, safetyMarginPercent: 10 });
    expect(proof.planningTotal).toBe(500); // custom size caps the planning total
    expect(proof.reserved).toBe(50);       // 10% of 500, once
    expect(proof.usable).toBe(450);        // min(1000, 500) − 50
    expect(proof.marginAppliedOnce).toBe(true);
  });

  it('no duplicate margin or per-destination margin override exists', () => {
    // 5% margin on 1000 bytes with 1000 free -> reserved 50, usable 950
    const proof1 = marginAppliedOnceProof({ totalBytes: 1000, freeBytes: 1000, customSizeBytes: null, safetyMarginPercent: 5 });
    expect(proof1.reserved).toBe(50);
    expect(proof1.usable).toBe(950);
  });
});

describe('MB50.06 — inspectDestinationCapacity (per destination, deterministic)', () => {
  let dir;
  beforeAll(() => { dir = tmp('am-mb5006-'); });
  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  it('reports physical total/free, Safety Margin, usable, and status VALID', async () => {
    const a = await inspectDestinationCapacity({ path: dir, safetyMarginPercent: 5 });
    expect(a.ok).toBe(true);
    expect(a.totalBytes).toBeGreaterThan(0);
    expect(a.freeBytes).toBeGreaterThan(0);
    expect(a.safetyMarginPercent).toBe(5);
    expect(a.usableCapacity).toBeGreaterThanOrEqual(0);
    expect(a.usableCapacity).toBeLessThanOrEqual(a.freeBytes);
    expect(a.status).toBe(CAPACITY_STATUS.VALID);
    expect(a.inspectedAt).toBeTruthy();
  });

  it('keeps Custom Size as a SEPARATE dimension (DISC_ logical size), never physical', async () => {
    const a = await inspectDestinationCapacity({ path: dir, safetyMarginPercent: 5, customSizeBytes: 123456 });
    expect(a.ok).toBe(true);
    expect(a.customSizeBytes).toBe(123456); // DISC_ logical size
    expect(a.usableCapacity).toBeLessThanOrEqual(a.freeBytes); // physical still governs usable
  });

  it('surfaces an inspection error honestly for missing path', async () => {
    const a = await inspectDestinationCapacity({ path: path.join(dir, 'does-not-exist-xyz') });
    expect(a.ok).toBe(false);
    expect(a.status).toBe(CAPACITY_STATUS.INSPECTION_ERROR);
    expect(a.error).toMatch(/does not exist/i);
  });

  it('rejects invalid or empty paths', async () => {
    const a1 = await inspectDestinationCapacity({ path: '' });
    expect(a1.ok).toBe(false);
    expect(a1.status).toBe(CAPACITY_STATUS.INSPECTION_ERROR);

    const a2 = await inspectDestinationCapacity({ path: null });
    expect(a2.ok).toBe(false);
  });

  it('handles non-directory paths as inspection errors', async () => {
    const filePath = path.join(dir, 'temp-file.txt');
    fs.writeFileSync(filePath, 'hello');
    try {
      const a = await inspectDestinationCapacity({ path: filePath });
      expect(a.ok).toBe(false);
      expect(a.error).toMatch(/not a directory/i);
    } finally {
      fs.rmSync(filePath, { force: true });
    }
  });
});

describe('MB50.06 — large-file condition classification (CASE A/B/C)', () => {
  it('CASE A boundary: file < Custom Size, file == Custom Size, file > Custom Size', () => {
    const custom = 1000;
    const under = classifyCapacityCondition({ fileSizeBytes: 999, customSizeBytes: custom, destinationUsableCapacity: 5000 });
    expect(under.caseA_fileExceedsCustomSize).toBe(false);

    const exact = classifyCapacityCondition({ fileSizeBytes: 1000, customSizeBytes: custom, destinationUsableCapacity: 5000 });
    expect(exact.caseA_fileExceedsCustomSize).toBe(false);

    const over = classifyCapacityCondition({ fileSizeBytes: 1001, customSizeBytes: custom, destinationUsableCapacity: 5000 });
    expect(over.caseA_fileExceedsCustomSize).toBe(true);
  });

  it('CASE B boundary: file < destination usable, file == destination usable, file > destination usable', () => {
    const usable = 5000;
    const under = classifyCapacityCondition({ fileSizeBytes: 4999, customSizeBytes: 10000, destinationUsableCapacity: usable });
    expect(under.caseB_fileExceedsDestinationUsable).toBe(false);

    const exact = classifyCapacityCondition({ fileSizeBytes: 5000, customSizeBytes: 10000, destinationUsableCapacity: usable });
    expect(exact.caseB_fileExceedsDestinationUsable).toBe(false);

    const over = classifyCapacityCondition({ fileSizeBytes: 5001, customSizeBytes: 10000, destinationUsableCapacity: usable });
    expect(over.caseB_fileExceedsDestinationUsable).toBe(true);
  });

  it('CASE A vs CASE B: planning warning vs genuine physical blocker distinction', () => {
    // Custom size = 1 GB, File = 1.8 GB, Destination Usable = 10 GB
    // Exceeds custom size (CASE A) but physically fits on destination (NOT CASE B)
    const c1 = classifyCapacityCondition({
      fileSizeBytes: 1.8 * 1024 * 1024 * 1024,
      customSizeBytes: 1 * 1024 * 1024 * 1024,
      destinationUsableCapacity: 10 * 1024 * 1024 * 1024,
    });
    expect(c1.caseA_fileExceedsCustomSize).toBe(true);
    expect(c1.caseB_fileExceedsDestinationUsable).toBe(false);

    // Custom size = 10 GB, File = 2 GB, Destination Usable = 1 GB
    // Fits custom size (NOT CASE A) but physically impossible on destination (CASE B)
    const c2 = classifyCapacityCondition({
      fileSizeBytes: 2 * 1024 * 1024 * 1024,
      customSizeBytes: 10 * 1024 * 1024 * 1024,
      destinationUsableCapacity: 1 * 1024 * 1024 * 1024,
    });
    expect(c2.caseA_fileExceedsCustomSize).toBe(false);
    expect(c2.caseB_fileExceedsDestinationUsable).toBe(true);
  });

  it('CASE C — project > current destination is a distribution condition, NOT project failure', () => {
    const c = classifyCapacityCondition({
      fileSizeBytes: 100,
      customSizeBytes: 128,
      destinationUsableCapacity: 1000,
      projectBytes: 3000,
      aggregateUsableCapacity: 16000,
    });
    expect(c.caseC_projectExceedsCurrentDestination).toBe(true);
    expect(c.aggregateSufficient).toBe(true); // aggregate appears sufficient
  });

  it('aggregate insufficient is distinguished from distribution feasibility (MB50.07)', () => {
    const c = classifyCapacityCondition({
      fileSizeBytes: 10,
      customSizeBytes: 128,
      destinationUsableCapacity: 1000,
      projectBytes: 10000,
      aggregateUsableCapacity: 1000,
    });
    expect(c.aggregateSufficient).toBe(false);
  });
});

describe('MB50.06 — analyzeDestinations + aggregate preview', () => {
  it('skips blank placeholder rows and sums usable capacity of real destinations', async () => {
    const d1 = tmp('am-mb5006-d1-');
    const d2 = tmp('am-mb5006-d2-');
    try {
      const res = await analyzeDestinations([
        { id: 'a', path: d1, order: 0 },
        { id: 'b', path: '', order: 1 }, // blank placeholder — skipped
        { id: 'c', path: d2, order: 2 },
      ], { safetyMarginPercent: 5 });
      expect(res.perDestination).toHaveLength(2);
      expect(res.aggregateUsableCapacity).toBeGreaterThan(0);
    } finally {
      fs.rmSync(d1, { recursive: true, force: true });
      fs.rmSync(d2, { recursive: true, force: true });
    }
  });

  it('multi-destination scenario (1 GB + 1 GB + 14 GB = 16 GB aggregate)', () => {
    // Project = 3 GB, aggregate = 16 GB. Destination 1 (1 GB) is insufficient for the whole
    // project, but aggregate is sufficient.
    const p = aggregateCapacityPreview({
      plannedBytes: 3 * 1024 * 1024 * 1024,
      aggregateUsableCapacity: 16 * 1024 * 1024 * 1024,
    });
    expect(p.aggregateStatus).toBe(CAPACITY_STATUS.AGGREGATE_CAPACITY_SUFFICIENT);
    expect(p.surplusBytes).toBe(13 * 1024 * 1024 * 1024);
    expect(p.deficitBytes).toBe(0);
    expect(p.distributionFeasible).toBeNull(); // MB50.07 owns feasibility
    expect(p.authoritative).toBe(false);
  });

  it('aggregate insufficient status when usable < project', () => {
    const p = aggregateCapacityPreview({ projectBytes: 10000, aggregateUsableCapacity: 1000 });
    expect(p.aggregateStatus).toBe(CAPACITY_STATUS.AGGREGATE_CAPACITY_INSUFFICIENT);
    expect(p.deficitBytes).toBe(9000);
    expect(p.warning).toMatch(/do not have enough usable space/i);
  });

  it('duplicate exclusion: excluded duplicates do not inflate planned bytes', () => {
    // Source: 2 GB total, 1 GB duplicate -> planned: 1 GB.
    // Usable: 1.5 GB. If duplicates were counted, 2 GB > 1.5 GB (insufficient).
    // With duplicate exclusion: 1 GB <= 1.5 GB (sufficient).
    const p = aggregateCapacityPreview({
      totalSourceBytes: 2 * 1024 * 1024 * 1024,
      plannedBytes: 1 * 1024 * 1024 * 1024,
      aggregateUsableCapacity: 1.5 * 1024 * 1024 * 1024,
    });
    expect(p.totalSourceBytes).toBe(2 * 1024 * 1024 * 1024);
    expect(p.plannedBytes).toBe(1 * 1024 * 1024 * 1024);
    expect(p.duplicateExcludedBytes).toBe(1 * 1024 * 1024 * 1024);
    expect(p.aggregateStatus).toBe(CAPACITY_STATUS.AGGREGATE_CAPACITY_SUFFICIENT);
    expect(p.surplusBytes).toBe(0.5 * 1024 * 1024 * 1024);
  });
});

describe('MB50.06 — determinism', () => {
  it('the same destination + margin yields identical usable capacity across calls', async () => {
    const dir = tmp('am-mb5006-det-');
    try {
      const a = await inspectDestinationCapacity({ path: dir, safetyMarginPercent: 5 });
      const b = await inspectDestinationCapacity({ path: dir, safetyMarginPercent: 5 });
      expect(Math.abs(a.usableCapacity - b.usableCapacity)).toBeLessThanOrEqual(1024 * 1024);
      expect(a.status).toBe(b.status);
      expect(Math.abs(a.reservedBytes - b.reservedBytes)).toBeLessThanOrEqual(1024 * 1024);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});