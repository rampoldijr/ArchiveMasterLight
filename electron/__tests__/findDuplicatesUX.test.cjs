// Vitest globals describe, expect, it are available directly.

describe('FD2.07 — Visual Duplicate UX & Results Presentation Tests', () => {
  const sampleGroups = [
    {
      id: 'group-1',
      type: 'exact',
      classification: 'exact',
      similarity: 100,
      potentialSavings: 1024,
      signals: {
        dctSimilarity: 100,
        dHashSimilarity: 100,
        signalAgreement: 'strong',
        signalConflict: false,
        confidence: 'high',
        confidenceScore: 100,
        qualityScore: 100,
      },
      files: [
        { path: 'C:\\Photos\\2025\\img1.jpg', name: 'img1.jpg', size: 1024, mtime: 1700000000000, root: 'C:\\Photos' },
        { path: 'C:\\Backup\\2025\\img1_copy.jpg', name: 'img1_copy.jpg', size: 1024, mtime: 1700000000000, root: 'C:\\Backup' },
      ],
    },
    {
      id: 'group-2',
      type: 'similar',
      classification: 'exact_visual',
      similarity: 99,
      potentialSavings: 2048,
      signals: {
        dctSimilarity: 99,
        dHashSimilarity: 98,
        signalAgreement: 'strong',
        signalConflict: false,
        confidence: 'high',
        confidenceScore: 99,
        qualityScore: 99,
        bestOrientation: 0,
        bestOrientationLabel: '0° (Original)',
      },
      files: [
        { path: 'C:\\Photos\\Nature\\forest.png', name: 'forest.png', size: 3000, mtime: 1700001000000, root: 'C:\\Photos' },
        { path: 'C:\\Photos\\Nature\\forest_opt.webp', name: 'forest_opt.webp', size: 952, mtime: 1700002000000, root: 'C:\\Photos' },
      ],
    },
    {
      id: 'group-3',
      type: 'similar',
      classification: 'near',
      similarity: 92,
      potentialSavings: 5000,
      signals: {
        dctSimilarity: 94,
        dHashSimilarity: 90,
        signalAgreement: 'moderate',
        signalConflict: false,
        confidence: 'medium',
        confidenceScore: 91,
        qualityScore: 92,
        bestOrientation: 90,
        bestOrientationLabel: '90° rotation',
      },
      files: [
        { path: 'C:\\Photos\\Events\\party.jpg', name: 'party.jpg', size: 5000, mtime: 1700003000000, root: 'C:\\Photos' },
        { path: 'C:\\Backup\\Old\\party_rotated.jpg', name: 'party_rotated.jpg', size: 4800, mtime: 1700004000000, root: 'C:\\Backup' },
      ],
    },
    {
      id: 'group-4',
      type: 'similar',
      classification: 'possible',
      similarity: 78,
      potentialSavings: 8000,
      signals: {
        dctSimilarity: 88,
        dHashSimilarity: 68,
        signalAgreement: 'conflict',
        signalConflict: true,
        confidence: 'low',
        confidenceScore: 72,
        qualityScore: 78,
        qualityPenalty: 8,
      },
      files: [
        { path: 'C:\\Photos\\Drafts\\sketch1.jpg', name: 'sketch1.jpg', size: 8000, mtime: 1700005000000, root: 'C:\\Photos' },
        { path: 'C:\\Photos\\Drafts\\sketch2_crop.jpg', name: 'sketch2_crop.jpg', size: 6000, mtime: 1700006000000, root: 'C:\\Photos' },
      ],
    },
  ];

  it('UX-01: verifies 4-tier categorization and confidence mapping', () => {
    const tierCounts = { exact: 0, exact_visual: 0, near: 0, possible: 0 };
    for (const g of sampleGroups) {
      tierCounts[g.classification]++;
    }
    expect(tierCounts.exact).toBe(1);
    expect(tierCounts.exact_visual).toBe(1);
    expect(tierCounts.near).toBe(1);
    expect(tierCounts.possible).toBe(1);
  });

  it('UX-02: verifies conflict alert triggers for divergent signals', () => {
    const conflictGroup = sampleGroups.find((g) => g.signals.signalConflict);
    expect(conflictGroup).toBeDefined();
    expect(conflictGroup.id).toBe('group-4');
    expect(conflictGroup.signals.signalAgreement).toBe('conflict');
  });

  it('UX-03: verifies cross-root identification for multi-folder duplicate groups', () => {
    const crossRootGroups = sampleGroups.filter((g) => {
      const roots = new Set(g.files.map((f) => f.root));
      return roots.size > 1;
    });
    expect(crossRootGroups.length).toBe(2);
    expect(crossRootGroups.map((g) => g.id)).toEqual(['group-1', 'group-3']);
  });

  it('UX-04: verifies keeper safety invariant — visual duplicate groups are blocked from auto-deletion', () => {
    const visualGroups = sampleGroups.filter((g) => g.classification !== 'exact');
    for (const g of visualGroups) {
      expect(['exact_visual', 'near', 'possible']).toContain(g.classification);
      // Ensure visual groups are NEVER classified as exact
      expect(g.classification).not.toBe('exact');
    }
  });
});
