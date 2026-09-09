// MB43 — Duplicate engine ignore filter (unit). The Ignore List must be a cheap
// pre-hash filter: membership is an O(1) lookup that runs FIRST, so ignored
// files are excluded before any size/date/attribute work. Empty list = no-op
// (analysis behaviour unchanged).
const { buildAnalysisFilter, applySensitivityFilter } = require('../duplicateEngine.cjs');

const passes = (filter, f) => filter(f);

describe('duplicateEngine — ignorePaths pre-hash filter', () => {
  const base = { path: 'C:\\fx\\a.txt', size: 100, mtime: 1000 };

  it('excludes paths on the ignore list (case-insensitive, absolute)', async () => {
    const filter = buildAnalysisFilter({ ignorePaths: new Set(['C:\\FX\\A.TXT']) }, async () => ({}));
    expect(await passes(filter, base)).toBe(false);
    expect(await passes(filter, { path: 'C:\\fx\\b.txt', size: 100, mtime: 1000 })).toBe(true);
  });

  it('accepts an array form', async () => {
    const filter = buildAnalysisFilter({ ignorePaths: ['C:\\fx\\a.txt'] }, async () => ({}));
    expect(await passes(filter, base)).toBe(false);
  });

  it('empty/absent ignore set is a complete no-op', async () => {
    const filter = buildAnalysisFilter({}, async () => ({}));
    expect(await passes(filter, base)).toBe(true);
    const filterEmpty = buildAnalysisFilter({ ignorePaths: [] }, async () => ({}));
    expect(await passes(filterEmpty, base)).toBe(true);
  });

  it('ignored files are never passed to attribute reads', async () => {
    let attrCalls = 0;
    const filter = buildAnalysisFilter(
      { ignorePaths: new Set(['C:\\fx\\a.txt']), ignoreReadOnly: true, ignoreHidden: true, ignoreSystem: true },
      async () => { attrCalls += 1; return {}; },
    );
    await passes(filter, base);
    expect(attrCalls).toBe(0);
  });
});

describe('duplicateEngine — MB46 P4 sensitivity threshold (pure)', () => {
  const groups = [
    { id: 'g1', type: 'similar', similarity: 95, files: [] },
    { id: 'g2', type: 'similar', similarity: 70, files: [] },
    { id: 'g3', type: 'similar', similarity: 40, files: [] },
    { id: 'g4', type: 'similar', files: [] }, // no similarity → 0
  ];

  it('null/undefined sensitivity keeps everything (existing behaviour)', () => {
    expect(applySensitivityFilter(groups, null)).toHaveLength(4);
    expect(applySensitivityFilter(groups, undefined)).toHaveLength(4);
  });

  it('100% keeps only confirmed duplicates (drops all similarity groups)', () => {
    expect(applySensitivityFilter(groups, 100)).toEqual([]);
  });

  it('90% keeps only ≥90 groups (very similar)', () => {
    const kept = applySensitivityFilter(groups, 90).map((g) => g.id);
    expect(kept).toEqual(['g1']);
  });

  it('50% keeps probably-duplicate groups (≥50)', () => {
    const kept = applySensitivityFilter(groups, 50).map((g) => g.id);
    expect(kept).toEqual(['g1', 'g2']);
  });

  it('10% keeps related/visually similar candidates (≥10)', () => {
    const kept = applySensitivityFilter(groups, 10).map((g) => g.id);
    expect(kept).toEqual(['g1', 'g2', 'g3']);
  });

  it('clamps out-of-range sensitivity and never fabricates scores', () => {
    expect(applySensitivityFilter(groups, -5)).toHaveLength(3); // clamped to 10 (threshold 20)
    expect(applySensitivityFilter(groups, 150)).toEqual([]);    // clamps to 100 → exact-only
  });

  it('never changes classification of kept groups (near/possible stay as reported)', () => {
    const kept = applySensitivityFilter(groups, 90);
    expect(kept[0].type).toBe('similar'); // still similar, never relabelled exact
    expect(kept[0].classification).toBeUndefined();
  });
});