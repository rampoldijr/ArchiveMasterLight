const path = require('path');
const os = require('os');
const fs = require('fs');
const {
  SAFETY_MARGIN_PERCENT,
  inspectDestination,
  estimateProjectBytes,
  fitDiscsToCapacity,
  nextDiscFits,
  discCostBytes,
} = require('../destinationCapacity.cjs');

function makePlan(discs, opts = {}) {
  const totalBytes = discs.reduce((s, d) => s + d.totalBytes, 0);
  return {
    totalBytes,
    estimatedThumbnailBytes: opts.thumbnails || 0,
    discs: discs.map((d, i) => ({
      label: `DISC_${String(i + 1).padStart(3, '0')}`,
      totalBytes: d.totalBytes,
      files: Array.isArray(d.files) ? d.files : new Array(d.count || 0).fill(null).map((_, j) => ({ name: `f${j}` })),
    })),
  };
}

describe('destinationCapacity — inspectDestination', () => {
  it('rejects invalid/empty/missing paths', async () => {
    expect((await inspectDestination('')).ok).toBe(false);
    expect((await inspectDestination(path.join(os.tmpdir(), 'does-not-exist-xyz'))).ok).toBe(false);
  });

  it('returns total/free/safeUsable with a 5% reserve on a real directory', async () => {
    const r = await inspectDestination(os.tmpdir());
    expect(r.ok).toBe(true);
    expect(r.totalBytes).toBeGreaterThan(0);
    expect(r.freeBytes).toBeGreaterThan(0);
    expect(r.safeUsableBytes).toBeGreaterThanOrEqual(0);
    expect(r.reservedBytes).toBeGreaterThan(0);
    expect(r.safetyMarginPercent).toBe(5);
    // safe usable = free minus the 5% reserve of TOTAL capacity
    expect(r.safeUsableBytes).toBe(Math.max(0, r.freeBytes - Math.ceil(r.totalBytes * 0.05)));
    expect(r.fsTypeLabel).toMatch(/^(NTFS|exFAT|FS-0x[0-9A-F]+)$/);
  });

  it('never exposes negative safe capacity', async () => {
    // Simulate a nearly-full volume by asking for an absurd margin factor via a
    // tiny safeUsable: the module clamps to 0.
    const plan = makePlan([{ totalBytes: 10, files: [{ name: 'a' }] }]);
    const fit = fitDiscsToCapacity(plan, 0, 0);
    expect(fit.fitCount).toBe(0);
    expect(fit.fitBytes).toBe(0);
  });
});

describe('destinationCapacity — 5% safety margin', () => {
  it('SAFETY_MARGIN_PERCENT is 5', () => {
    expect(SAFETY_MARGIN_PERCENT).toBe(5);
  });

  it('fitDiscsToCapacity stops before consuming the final 5%', () => {
    // Capacity is exactly 5 discs of 10MB + overhead, safe usable == 5 discs
    const plan = makePlan(Array.from({ length: 6 }, () => ({ totalBytes: 10, files: [{ name: 'x' }] })));
    const safe = 5 * discCostBytes(plan.discs[0], plan);
    const fit = fitDiscsToCapacity(plan, 0, safe);
    expect(fit.fitCount).toBe(5);
    expect(fit.allFit).toBe(false);
  });
});

describe('destinationCapacity — fit calculation', () => {
  it('fits every disc when safe capacity is sufficient', () => {
    const plan = makePlan(Array.from({ length: 3 }, () => ({ totalBytes: 100, files: [{ name: 'x' }] })));
    const fit = fitDiscsToCapacity(plan, 0, 10 * 1024 * 1024 * 1024);
    expect(fit.allFit).toBe(true);
    expect(fit.fitCount).toBe(3);
    expect(fit.fitFiles).toBe(3);
  });

  it('fits nothing when the next disc exceeds safe capacity', () => {
    const plan = makePlan([{ totalBytes: 50 * 1024 * 1024, files: [{ name: 'big' }] }]);
    const fit = fitDiscsToCapacity(plan, 0, 1);
    expect(fit.fitCount).toBe(0);
    expect(nextDiscFits(plan, 0, 1)).toBe(false);
  });

  it('nextDiscFits returns true for an empty remainder', () => {
    const plan = makePlan([{ totalBytes: 10, files: [{ name: 'x' }] }]);
    expect(nextDiscFits(plan, 1, 0)).toBe(true);
  });

  it('respects fromIndex (continuation offset)', () => {
    const plan = makePlan([
      { totalBytes: 10, files: [{ name: 'a' }] },
      { totalBytes: 10, files: [{ name: 'b' }] },
      { totalBytes: 10, files: [{ name: 'c' }] },
    ]);
    const safe = 2 * discCostBytes(plan.discs[0], plan);
    const fit = fitDiscsToCapacity(plan, 1, safe);
    expect(fit.fitCount).toBe(2); // discs 2 and 3 fit; disc 1 is already written
    expect(fit.allFit).toBe(true);
  });
});

describe('destinationCapacity — estimateProjectBytes', () => {
  it('includes data + thumbnails + metadata overhead', () => {
    const plan = makePlan([{ totalBytes: 1000, files: [{ name: 'a' }] }], { thumbnails: 500 });
    const est = estimateProjectBytes(plan);
    expect(est.projectEstimateBytes).toBeGreaterThanOrEqual(1000 + 500);
    expect(est.thumbnailBytes).toBe(500);
    expect(est.metadataOverheadBytes).toBeGreaterThan(0);
  });
});

describe('destinationCapacity — MB50.02-A per-destination Custom Size + Safety Margin', () => {
  it('is backward compatible: no opts behaves exactly like the legacy 5% model', async () => {
    const r = await inspectDestination(os.tmpdir());
    expect(r.ok).toBe(true);
    expect(r.safetyMarginPercent).toBe(5);
    expect(r.customSizeBytes).toBeNull();
    expect(r.usableBytes).toBe(r.safeUsableBytes);
    expect(r.usableBytes).toBe(Math.max(0, r.freeBytes - Math.ceil(r.totalBytes * 0.05)));
  });

  it('applies a per-destination Custom Size cap on usable capacity', async () => {
    const cap = 2 * 1024 * 1024 * 1024; // 2 GiB
    const r = await inspectDestination(os.tmpdir(), { customSizeBytes: cap });
    expect(r.ok).toBe(true);
    expect(r.customSizeBytes).toBe(cap);
    // usable never exceeds the Custom Size (planning total = min(total, customSize))
    expect(r.usableBytes).toBeLessThanOrEqual(cap);
    // reserve is derived from the Custom Size planning total, not the physical total
    expect(r.reservedBytes).toBe(Math.ceil(Math.min(r.totalBytes, cap) * 0.05));
  });

  it('applies a per-destination Safety Margin on usable capacity', async () => {
    const r = await inspectDestination(os.tmpdir(), { safetyMarginPercent: 10 });
    expect(r.ok).toBe(true);
    expect(r.safetyMarginPercent).toBe(10);
    expect(r.reservedBytes).toBe(Math.ceil(r.totalBytes * 0.10));
    expect(r.usableBytes).toBe(Math.max(0, r.freeBytes - r.reservedBytes));
  });

  it('combines Custom Size + Safety Margin (usable = min(free, customSize) − reserved)', async () => {
    const cap = 4 * 1024 * 1024 * 1024;
    const r = await inspectDestination(os.tmpdir(), { customSizeBytes: cap, safetyMarginPercent: 8 });
    expect(r.ok).toBe(true);
    const planningTotal = Math.min(r.totalBytes, cap);
    const reserved = Math.ceil(planningTotal * 0.08);
    expect(r.reservedBytes).toBe(reserved);
    expect(r.usableBytes).toBe(Math.max(0, Math.min(r.freeBytes, planningTotal) - reserved));
  });

  it('clamps invalid margins to [0,100] and ignores non-positive Custom Size', async () => {
    const r = await inspectDestination(os.tmpdir(), { customSizeBytes: -1, safetyMarginPercent: 150 });
    expect(r.ok).toBe(true);
    expect(r.safetyMarginPercent).toBe(100);
    expect(r.customSizeBytes).toBeNull();
    expect(r.usableBytes).toBe(Math.max(0, r.freeBytes - Math.ceil(r.totalBytes * 1.0)));
  });
});