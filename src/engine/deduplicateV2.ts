import type { FileRecord } from "./types";
import { hashSimilarityPercent } from "./imageHashesBrowser";

export interface DuplicateGroupV2 {
  id: string;
  files: FileRecord[];
  kept: FileRecord;
  removed: FileRecord[];
  reason: "exact" | "similar";
  similarity?: number;
}

export interface DeduplicateV2Result {
  uniqueFiles: FileRecord[];
  groups: DuplicateGroupV2[];
  removedCount: number;
}

export interface DeduplicateV2Options {
  exactHash?: boolean;
  aHash?: boolean;
  dHash?: boolean;
  pHash?: boolean;
  similarityThreshold?: number; // 0-100
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").toLowerCase().trim();
}

function selectKeeper(candidates: FileRecord[]): FileRecord {
  return candidates.reduce((best, current) => {
    const bestHasHash = !!best.sha256;
    const curHasHash = !!current.sha256;
    if (curHasHash && !bestHasHash) return current;
    if (bestHasHash && !curHasHash) return best;
    if ((current.createdAt ?? "") < (best.createdAt ?? "")) return current;
    if ((current.modifiedAt ?? "") < (best.modifiedAt ?? "")) return current;
    if (normalizePath(current.path).length < normalizePath(best.path).length) return current;
    return best;
  });
}

function groupByExactHash(files: FileRecord[]): DuplicateGroupV2[] {
  const map = new Map<string, FileRecord[]>();
  for (const file of files) {
    if (!file.sha256) continue;
    const key = `${file.sizeBytes}|${file.sha256}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(file);
  }

  const groups: DuplicateGroupV2[] = [];
  for (const candidates of map.values()) {
    if (candidates.length < 2) continue;
    const keeper = selectKeeper(candidates);
    groups.push({
      id: `exact-${keeper.sha256}`,
      files: candidates,
      kept: keeper,
      removed: candidates.filter((f) => f.path !== keeper.path),
      reason: "exact",
      similarity: 100,
    });
  }
  return groups;
}

function findBestSimilarity(a: FileRecord, b: FileRecord): number {
  const hashesA = [a.imageHash?.aHash, a.imageHash?.dHash, a.imageHash?.pHash].filter(Boolean) as string[];
  const hashesB = [b.imageHash?.aHash, b.imageHash?.dHash, b.imageHash?.pHash].filter(Boolean) as string[];
  let best = 0;
  for (const ha of hashesA) {
    for (const hb of hashesB) {
      best = Math.max(best, hashSimilarityPercent(ha, hb));
    }
  }
  return best;
}

function groupByImageHashes(files: FileRecord[], threshold: number): DuplicateGroupV2[] {
  const imageFiles = files.filter((f) => f.imageHash && (f.imageHash.aHash || f.imageHash.dHash || f.imageHash.pHash));

  // Union-Find (Disjoint Set Union) for transitive similarity clustering
  const parent = new Map<number, number>();
  const rank = new Map<number, number>();

  function find(x: number): number {
    if (!parent.has(x)) { parent.set(x, x); rank.set(x, 0); }
    if (parent.get(x) !== x) parent.set(x, find(parent.get(x)!));
    return parent.get(x)!;
  }

  function union(x: number, y: number): void {
    const rx = find(x), ry = find(y);
    if (rx === ry) return;
    const rr = rank.get(rx) || 0, ryRank = rank.get(ry) || 0;
    if (rr < ryRank) { parent.set(rx, ry); }
    else if (rr > ryRank) { parent.set(ry, rx); }
    else { parent.set(ry, rx); rank.set(rx, rr + 1); }
  }

  for (let i = 0; i < imageFiles.length; i++) {
    for (let j = i + 1; j < imageFiles.length; j++) {
      const similarity = findBestSimilarity(imageFiles[i], imageFiles[j]);
      if (similarity >= threshold) {
        union(i, j);
      }
    }
  }

  // Collect clusters
  const clusterMap = new Map<number, FileRecord[]>();
  for (let i = 0; i < imageFiles.length; i++) {
    const root = find(i);
    if (!clusterMap.has(root)) clusterMap.set(root, []);
    clusterMap.get(root)!.push(imageFiles[i]);
  }

  const groups: DuplicateGroupV2[] = [];
  for (const cluster of clusterMap.values()) {
    if (cluster.length < 2) continue;
    const keeper = selectKeeper(cluster);
    let minSimilarity = Infinity;
    for (let i = 0; i < cluster.length; i++) {
      for (let j = i + 1; j < cluster.length; j++) {
        const sim = findBestSimilarity(cluster[i], cluster[j]);
        if (sim < minSimilarity) minSimilarity = sim;
      }
    }
    groups.push({
      id: `similar-${keeper.path}`,
      files: cluster,
      kept: keeper,
      removed: cluster.filter((f) => f.path !== keeper.path),
      reason: "similar",
      similarity: minSimilarity === Infinity ? threshold : minSimilarity,
    });
  }

  return groups;
}

export function deduplicateFilesV2(
  files: FileRecord[],
  options: DeduplicateV2Options = {}
): DeduplicateV2Result {
  const { exactHash = true, aHash = false, dHash = false, pHash = false, similarityThreshold = 95 } = options;

  const usedPaths = new Set<string>();
  const groups: DuplicateGroupV2[] = [];

  if (exactHash) {
    const exactGroups = groupByExactHash(files);
    for (const g of exactGroups) {
      for (const f of g.files) usedPaths.add(f.path);
      groups.push(g);
    }
  }

  const enableSimilarity = aHash || dHash || pHash;
  if (enableSimilarity) {
    const candidates = files.filter((f) => !usedPaths.has(f.path));
    const similarGroups = groupByImageHashes(candidates, similarityThreshold);
    for (const g of similarGroups) {
      for (const f of g.files) usedPaths.add(f.path);
      groups.push(g);
    }
  }

  const uniqueFiles = files.filter((f) => !usedPaths.has(f.path));
  const removedCount = groups.reduce((sum, g) => sum + g.removed.length, 0);

  return { uniqueFiles, groups, removedCount };
}
