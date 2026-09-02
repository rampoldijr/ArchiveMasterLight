export function hammingDistance(hashA: string, hashB: string): number {
  if (hashA.length !== hashB.length) return Number.MAX_SAFE_INTEGER;
  let distance = 0;
  for (let i = 0; i < hashA.length; i++) {
    const a = parseInt(hashA[i], 16);
    const b = parseInt(hashB[i], 16);
    if (isNaN(a) || isNaN(b)) return Number.MAX_SAFE_INTEGER;
    let xor = a ^ b;
    while (xor > 0) {
      distance += xor & 1;
      xor >>= 1;
    }
  }
  return distance;
}

export function hashSimilarityPercent(hashA: string, hashB: string): number {
  if (hashA.length !== hashB.length) return 0;
  const maxBits = hashA.length * 4;
  const distance = hammingDistance(hashA, hashB);
  return Math.max(0, Math.round(((maxBits - distance) / maxBits) * 100));
}
