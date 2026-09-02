const { finalizeBuild } = require('../buildFinalization.cjs');

describe('buildFinalization', () => {
  it('reconciles, writes one report, removes state, then completes', async () => {
    const events = [];
    let reports = 0;
    let removed = 0;
    const errors = [];
    const result = await finalizeBuild({
      onPhase: (phase) => events.push(phase),
      reconcile: async () => [],
      buildReport: (finalErrors) => ({ totalFiles: 2, filesCopied: 2, errors: finalErrors }),
      writeReport: async () => { reports += 1; },
      removeState: async () => { removed += 1; },
      errors,
    });
    expect(result).toEqual({ success: true, reportWritten: true });
    expect(reports).toBe(1);
    expect(removed).toBe(1);
    expect(events).toEqual(['Reconciling', 'Finalizing', 'Complete']);
  });

  it('preserves state and does not complete when reconciliation fails', async () => {
    const errors = [];
    let removed = 0;
    const result = await finalizeBuild({
      reconcile: async () => [{ file: 'DISC_001', error: 'missing file' }],
      buildReport: (finalErrors) => ({ errors: finalErrors }),
      writeReport: async () => {},
      removeState: async () => { removed += 1; },
      errors,
    });
    expect(result.success).toBe(false);
    expect(result.reportWritten).toBe(true);
    expect(errors).toEqual([{ file: 'DISC_001', error: 'missing file' }]);
    expect(removed).toBe(0);
  });

  it('preserves state and does not complete when report writing fails', async () => {
    const errors = [];
    let removed = 0;
    const result = await finalizeBuild({
      reconcile: async () => [],
      buildReport: () => ({ errors: [] }),
      writeReport: async () => { throw new Error('disk full'); },
      removeState: async () => { removed += 1; },
      errors,
    });
    expect(result).toEqual({ success: false, reportWritten: false });
    expect(errors).toEqual([{ file: 'build-report.json', error: 'disk full' }]);
    expect(removed).toBe(0);
  });
});
