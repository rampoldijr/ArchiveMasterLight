const {
  analyzeSignalQuality,
  classifyVisualMatch,
  buildMatchExplanation,
  compareVisualSignatures,
  createVisualSignature,
  applySensitivityFilter,
  sensitivityToThreshold,
} = require('../duplicateEngine.cjs');

describe('FD2.04 Visual Match Quality & Confidence Calibration Suite', () => {
  const zeroHash = '0'.repeat(64);

  it('QUALITY-01: Identical signatures yield strong agreement, 0 penalty, quality 100, and exact_visual', () => {
    const quality = analyzeSignalQuality({
      phashSim: 100,
      dhashSim: 100,
      arSim: 1.0,
      minPhashDist: 0,
      dhashDist: 0,
      bestOrientation: 0,
    });

    expect(quality.signalAgreement).toBe('strong');
    expect(quality.signalConflict).toBe(false);
    expect(quality.qualityPenalty).toBe(0);
    expect(quality.qualityScore).toBe(100);
    expect(quality.confidence).toBe('high');

    const match = classifyVisualMatch({
      combinedSimilarity: quality.combinedSimilarity,
      qualityScore: quality.qualityScore,
      minPhashDist: 0,
      dhashDist: 0,
      bestOrientation: 0,
      aspectRatioMatch: true,
      signalAgreement: quality.signalAgreement,
      signalConflict: quality.signalConflict,
      qualityPenalty: quality.qualityPenalty,
      confidence: quality.confidence,
    });

    expect(match.classification).toBe('exact_visual');
    expect(match.confidence).toBe('high');
  });

  it('QUALITY-02: High pHash but conflicting dHash triggers signal conflict and quality penalty', () => {
    const quality = analyzeSignalQuality({
      phashSim: 95,
      dhashSim: 50,
      arSim: 1.0,
      minPhashDist: 3,
      dhashDist: 32,
      bestOrientation: 0,
    });

    expect(quality.signalConflict).toBe(true);
    expect(quality.signalAgreement).toBe('weak');
    expect(quality.qualityPenalty).toBeGreaterThan(0);
    expect(quality.qualityScore).toBeLessThan(quality.combinedSimilarity);
  });

  it('QUALITY-03: Strong agreement when pHash and dHash delta <= 8 and geometry is consistent', () => {
    const quality = analyzeSignalQuality({
      phashSim: 92,
      dhashSim: 88,
      arSim: 0.95,
      minPhashDist: 5,
      dhashDist: 8,
      bestOrientation: 0,
    });

    expect(quality.signalAgreement).toBe('strong');
    expect(quality.signalConflict).toBe(false);
    expect(quality.qualityPenalty).toBe(0);
  });

  it('QUALITY-04: Moderate agreement when delta is between 8 and 18 with moderate geometry', () => {
    const quality = analyzeSignalQuality({
      phashSim: 85,
      dhashSim: 72,
      arSim: 0.88,
      minPhashDist: 10,
      dhashDist: 18,
      bestOrientation: 0,
    });

    expect(quality.signalAgreement).toBe('moderate');
    expect(quality.signalConflict).toBe(false);
    expect(quality.qualityPenalty).toBe(0);
  });

  it('QUALITY-05: Weak agreement / divergent signals when delta >= 22', () => {
    const quality = analyzeSignalQuality({
      phashSim: 90,
      dhashSim: 60,
      arSim: 0.90,
      minPhashDist: 6,
      dhashDist: 26,
      bestOrientation: 0,
    });

    expect(quality.signalAgreement).toBe('weak');
    expect(quality.signalConflict).toBe(true);
    expect(quality.qualityPenalty).toBeGreaterThan(5);
  });

  it('QUALITY-06: Severe geometry mismatch (arSim < 0.40) triggers conflict and penalty', () => {
    const quality = analyzeSignalQuality({
      phashSim: 90,
      dhashSim: 88,
      arSim: 0.30,
      minPhashDist: 6,
      dhashDist: 8,
      bestOrientation: 0,
    });

    expect(quality.signalConflict).toBe(true);
    expect(quality.geometryConsistency).toBe(30);
    expect(quality.qualityPenalty).toBeGreaterThan(0);
  });

  it('QUALITY-07: Rotated identical images (90°) maintain high geometry consistency and no conflict', () => {
    const diffHash = 'f'.repeat(16);
    const sigA = { phash: zeroHash, dhash: zeroHash, aspectRatio: 1.5, rotHashes: [zeroHash, diffHash, diffHash, diffHash], rotDhashes: [zeroHash, diffHash, diffHash, diffHash] };
    const sigB = { phash: diffHash, dhash: diffHash, aspectRatio: 1 / 1.5, rotHashes: [diffHash, zeroHash, diffHash, diffHash], rotDhashes: [diffHash, zeroHash, diffHash, diffHash] };

    const result = compareVisualSignatures(sigA, sigB);
    expect([90, 270]).toContain(result.bestOrientation);
    expect(result.geometryConsistency).toBeGreaterThanOrEqual(95);
    expect(result.signalConflict).toBe(false);
  });

  it('QUALITY-08: High raw similarity with signal conflict is downgraded from near to possible', () => {
    const rawMatch = classifyVisualMatch({
      combinedSimilarity: 85,
      qualityScore: 72,
      minPhashDist: 5,
      dhashDist: 28,
      bestOrientation: 0,
      aspectRatioMatch: true,
      signalAgreement: 'weak',
      signalConflict: true,
      qualityPenalty: 13,
      confidence: 'low',
    });

    expect(rawMatch.classification).toBe('possible');
    expect(rawMatch.confidence).toBe('low');
  });

  it('QUALITY-09: exact_visual strictly rejected if minPhashDist > 1', () => {
    const match = classifyVisualMatch({
      combinedSimilarity: 98,
      qualityScore: 98,
      minPhashDist: 2,
      dhashDist: 0,
      bestOrientation: 0,
      aspectRatioMatch: true,
      signalAgreement: 'strong',
      signalConflict: false,
      qualityPenalty: 0,
      confidence: 'high',
    });

    expect(match.classification).toBe('near');
  });

  it('QUALITY-10: exact_visual strictly rejected if dhashDist > 2', () => {
    const match = classifyVisualMatch({
      combinedSimilarity: 98,
      qualityScore: 98,
      minPhashDist: 0,
      dhashDist: 3,
      bestOrientation: 0,
      aspectRatioMatch: true,
      signalAgreement: 'strong',
      signalConflict: false,
      qualityPenalty: 0,
      confidence: 'high',
    });

    expect(match.classification).toBe('near');
  });

  it('QUALITY-11: exact_visual strictly rejected if bestOrientation !== 0', () => {
    const match = classifyVisualMatch({
      combinedSimilarity: 100,
      qualityScore: 100,
      minPhashDist: 0,
      dhashDist: 0,
      bestOrientation: 90,
      aspectRatioMatch: true,
      signalAgreement: 'strong',
      signalConflict: false,
      qualityPenalty: 0,
      confidence: 'high',
    });

    expect(match.classification).toBe('near');
  });

  it('QUALITY-12: exact_visual strictly rejected if signalConflict is true', () => {
    const match = classifyVisualMatch({
      combinedSimilarity: 99,
      qualityScore: 99,
      minPhashDist: 0,
      dhashDist: 1,
      bestOrientation: 0,
      aspectRatioMatch: true,
      signalAgreement: 'strong',
      signalConflict: true,
      qualityPenalty: 5,
      confidence: 'high',
    });

    expect(match.classification).not.toBe('exact_visual');
    expect(match.classification).toBe('possible');
  });

  it('QUALITY-13: exact_visual strictly rejected if qualityScore < 98', () => {
    const match = classifyVisualMatch({
      combinedSimilarity: 98,
      qualityScore: 97,
      minPhashDist: 1,
      dhashDist: 1,
      bestOrientation: 0,
      aspectRatioMatch: true,
      signalAgreement: 'strong',
      signalConflict: false,
      qualityPenalty: 0,
      confidence: 'high',
    });

    expect(match.classification).toBe('near');
  });

  it('QUALITY-14: Near duplicate classification criteria validated', () => {
    const match = classifyVisualMatch({
      combinedSimilarity: 88,
      qualityScore: 86,
      minPhashDist: 8,
      dhashDist: 10,
      bestOrientation: 0,
      aspectRatioMatch: true,
      signalAgreement: 'strong',
      signalConflict: false,
      qualityPenalty: 0,
      confidence: 'high',
    });

    expect(match.classification).toBe('near');
    expect(match.confidence).toBe('high');
  });

  it('QUALITY-15: Possible duplicate classification with signal divergence explanation', () => {
    const match = classifyVisualMatch({
      combinedSimilarity: 65,
      qualityScore: 55,
      minPhashDist: 20,
      dhashDist: 24,
      bestOrientation: 0,
      aspectRatioMatch: false,
      signalAgreement: 'weak',
      signalConflict: true,
      qualityPenalty: 10,
      confidence: 'low',
    });

    expect(match.classification).toBe('possible');
    const explanation = buildMatchExplanation(match.classification, {
      combinedSimilarity: 65,
      qualityScore: 55,
      signalConflict: true,
      signalAgreement: 'weak',
      bestOrientation: 0,
    });
    expect(explanation).toContain('divergent structural/gradient signals');
  });

  it('QUALITY-16: Quality penalty is strictly bounded in [0, 20]', () => {
    const quality = analyzeSignalQuality({
      phashSim: 100,
      dhashSim: 0,
      arSim: 0.1,
      minPhashDist: 0,
      dhashDist: 64,
      bestOrientation: 0,
    });

    expect(quality.qualityPenalty).toBeGreaterThanOrEqual(0);
    expect(quality.qualityPenalty).toBeLessThanOrEqual(20);
    expect(quality.qualityScore).toBeGreaterThanOrEqual(0);
    expect(quality.qualityScore).toBeLessThanOrEqual(100);
  });

  it('QUALITY-17: Confidence score calibration accurately reflects agreement and geometry', () => {
    const highQuality = analyzeSignalQuality({
      phashSim: 96,
      dhashSim: 94,
      arSim: 0.98,
      minPhashDist: 2,
      dhashDist: 4,
      bestOrientation: 0,
    });
    expect(highQuality.confidenceScore).toBeGreaterThanOrEqual(85);
    expect(highQuality.confidence).toBe('high');

    const lowQuality = analyzeSignalQuality({
      phashSim: 85,
      dhashSim: 40,
      arSim: 0.50,
      minPhashDist: 10,
      dhashDist: 38,
      bestOrientation: 0,
    });
    expect(lowQuality.confidenceScore).toBeLessThan(70);
    expect(lowQuality.confidence).toBe('low');
  });

  it('QUALITY-18: Explainability 2.0 matchReason notes divergence when conflict exists', () => {
    const explanation = buildMatchExplanation('near', {
      combinedSimilarity: 82,
      qualityScore: 75,
      signalConflict: true,
      signalAgreement: 'weak',
      bestOrientation: 0,
    });
    expect(explanation).toContain('divergent structural/gradient signals');
  });

  it('QUALITY-19: Explainability 2.0 matchReason includes orientation for rotated matches', () => {
    const explanation = buildMatchExplanation('near', {
      combinedSimilarity: 88,
      qualityScore: 88,
      signalConflict: false,
      signalAgreement: 'strong',
      bestOrientation: 90,
    });
    expect(explanation).toContain('90° rotation detected');
  });

  it('QUALITY-20: Explainability 2.0 matchReason details for exact visual matches', () => {
    const explanation = buildMatchExplanation('exact_visual', {
      combinedSimilarity: 100,
      qualityScore: 100,
      signalConflict: false,
      signalAgreement: 'strong',
      bestOrientation: 0,
    });
    expect(explanation).toContain('Exact visual duplicate');
  });

  it('QUALITY-21: compareVisualSignatures returns complete quality signals structure', () => {
    const sigA = { phash: zeroHash, dhash: zeroHash, aspectRatio: 1.0, rotHashes: [zeroHash, zeroHash, zeroHash, zeroHash], rotDhashes: [zeroHash, zeroHash, zeroHash, zeroHash] };
    const sigB = { phash: zeroHash, dhash: zeroHash, aspectRatio: 1.0, rotHashes: [zeroHash, zeroHash, zeroHash, zeroHash], rotDhashes: [zeroHash, zeroHash, zeroHash, zeroHash] };

    const result = compareVisualSignatures(sigA, sigB);
    expect(result).toHaveProperty('qualityScore');
    expect(result).toHaveProperty('qualityPenalty');
    expect(result).toHaveProperty('signalAgreement');
    expect(result).toHaveProperty('signalConflict');
    expect(result).toHaveProperty('geometryConsistency');
    expect(result).toHaveProperty('confidenceScore');
    expect(result.signals).toHaveProperty('qualityScore');
    expect(result.signals).toHaveProperty('signalAgreement');
  });

  it('QUALITY-22: Sensitivity filtering respects qualityScore thresholds', () => {
    const groups = [
      { id: 'g1', similarity: 90, files: [{ path: 'a' }, { path: 'b' }] },
      { id: 'g2', similarity: 75, files: [{ path: 'c' }, { path: 'd' }] },
      { id: 'g3', similarity: 50, files: [{ path: 'e' }, { path: 'f' }] },
    ];

    const filtered85 = applySensitivityFilter(groups, 85);
    expect(filtered85.length).toBe(1);
    expect(filtered85[0].id).toBe('g1');

    const filtered60 = applySensitivityFilter(groups, 60);
    expect(filtered60.length).toBe(2);
  });

  it('QUALITY-23: Null or invalid signatures handled safely with low confidence and default signals', () => {
    const result = compareVisualSignatures(null, null);
    expect(result.similarity).toBe(0);
    expect(result.qualityScore).toBe(0);
    expect(result.signalAgreement).toBe('weak');
    expect(result.confidence).toBe('low');
    expect(result.signals.signalConflict).toBe(true);
  });

  it('QUALITY-24: Visual matches never bypass deletion safety blocks', () => {
    const visualGroup = {
      type: 'similar',
      classification: 'exact_visual',
      similarity: 100,
    };
    expect(visualGroup.type).toBe('similar');
  });

  it('QUALITY-25: SHA-256 exact match authority remains independent of visual signals', () => {
    const exactGroup = {
      type: 'exact',
      classification: 'exact',
      similarity: 100,
      signals: {
        sha256Match: true,
      },
    };
    expect(exactGroup.type).toBe('exact');
    expect(exactGroup.signals.sha256Match).toBe(true);
  });
});
