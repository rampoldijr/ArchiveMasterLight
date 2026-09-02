export type ImageHashMethod = "aHash" | "dHash" | "pHash";

export interface ImageHashes {
  aHash?: string;
  dHash?: string;
  pHash?: string;
}

const HASH_SIZE = 8;
const SMALL_SIZE = HASH_SIZE + 1; // 9x9 for dHash, 8x8 for aHash, 32x32 for pHash

function bitsToHex(bits: number[]): string {
  let hex = "";
  for (let i = 0; i < bits.length; i += 4) {
    const nibble =
      (bits[i] << 3) |
      ((bits[i + 1] ?? 0) << 2) |
      ((bits[i + 2] ?? 0) << 1) |
      (bits[i + 3] ?? 0);
    hex += nibble.toString(16);
  }
  return hex;
}

async function getGrayScalePixels(path: string, size: number): Promise<number[]> {
  const response = await fetch(path);
  const bitmap = await createImageBitmap(await response.blob());
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas 2D context unavailable.");
  context.drawImage(bitmap, 0, 0, size, size);
  bitmap.close();
  const rgba = context.getImageData(0, 0, size, size).data;
  const pixels: number[] = [];
  for (let i = 0; i < rgba.length; i += 4) {
    pixels.push(Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]));
  }
  return pixels;
}

export async function computeImageHashes(path: string, methods: ImageHashMethod[] = ["aHash", "dHash"]): Promise<ImageHashes> {
  const result: ImageHashes = {};

  if (methods.includes("aHash")) {
    const pixels = await getGrayScalePixels(path, HASH_SIZE);
    const mean = pixels.reduce((a, b) => a + b, 0) / pixels.length;
    const bits = pixels.map((p) => (p >= mean ? 1 : 0));
    result.aHash = bitsToHex(bits);
  }

  if (methods.includes("dHash")) {
    const pixels = await getGrayScalePixels(path, SMALL_SIZE);
    const bits: number[] = [];
    for (let y = 0; y < SMALL_SIZE; y++) {
      for (let x = 0; x < SMALL_SIZE - 1; x++) {
        const left = pixels[y * SMALL_SIZE + x];
        const right = pixels[y * SMALL_SIZE + x + 1];
        bits.push(left > right ? 1 : 0);
      }
    }
    result.dHash = bitsToHex(bits);
  }

  if (methods.includes("pHash")) {
    result.pHash = await computePHash(path);
  }

  return result;
}

async function computePHash(path: string): Promise<string> {
  const size = 32;
  const pixels = await getGrayScalePixels(path, size);

  // Apply 2D DCT
  const dct = applyDCT(pixels, size);

  // Use top-left 8x8 (low frequencies), skip DC coefficient
  const lowFreq: number[] = [];
  for (let y = 0; y < HASH_SIZE; y++) {
    for (let x = 0; x < HASH_SIZE; x++) {
      if (x === 0 && y === 0) continue;
      lowFreq.push(dct[y * size + x]);
    }
  }

  const mean = lowFreq.reduce((a, b) => a + b, 0) / lowFreq.length;
  const bits = lowFreq.map((v) => (v >= mean ? 1 : 0));
  return bitsToHex(bits);
}

function applyDCT(pixels: number[], size: number): number[] {
  const output = new Array(size * size).fill(0);
  const c = new Array(size).fill(1);
  c[0] = 1 / Math.sqrt(2);

  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      let sum = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const pixel = pixels[y * size + x] - 128;
          sum +=
            pixel *
            Math.cos(((2 * x + 1) * u * Math.PI) / (2 * size)) *
            Math.cos(((2 * y + 1) * v * Math.PI) / (2 * size));
        }
      }
      output[v * size + u] = (2 / size) * c[u] * c[v] * sum;
    }
  }

  return output;
}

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
