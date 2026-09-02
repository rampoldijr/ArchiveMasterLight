import type { FileRecord } from "./types";

export interface DuplicateGroup {
  key: string;
  files: FileRecord[];
  kept: FileRecord;
  removed: FileRecord[];
}

export interface DeduplicateResult {
  uniqueFiles: FileRecord[];
  duplicates: DuplicateGroup[];
  removedCount: number;
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase().trim();
}

function buildStrictKey(file: FileRecord): string {
  const parts = [
    file.sizeBytes,
    file.extension.toLowerCase(),
    file.createdAt || "unknown",
    file.modifiedAt || "unknown",
  ];
  return parts.join("|");
}

function buildHashKey(file: FileRecord): string {
  return file.sha256 ? `sha256:${file.sha256}` : "";
}

function areFilesDuplicate(a: FileRecord, b: FileRecord): boolean {
  if (a.sizeBytes !== b.sizeBytes) return false;
  if (a.extension.toLowerCase() !== b.extension.toLowerCase()) return false;

  const aCreated = a.createdAt || "unknown";
  const bCreated = b.createdAt || "unknown";
  const aModified = a.modifiedAt || "unknown";
  const bModified = b.modifiedAt || "unknown";

  const datesMatch = aCreated === bCreated && aModified === bModified;
  const oneDateMatches = aCreated === bCreated || aModified === bModified;

  if (a.sha256 && b.sha256) {
    return a.sha256 === b.sha256 && (datesMatch || oneDateMatches);
  }

  if (datesMatch) return true;

  if (oneDateMatches) {
    const aName = a.name.toLowerCase().replace(/\.[^/.]+$/, "");
    const bName = b.name.toLowerCase().replace(/\.[^/.]+$/, "");
    return aName === bName;
  }

  return false;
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

export function deduplicateFiles(
  files: FileRecord[],
  options: { useHash?: boolean } = {}
): DeduplicateResult {
  const uniqueFiles: FileRecord[] = [];
  const duplicateGroups: DuplicateGroup[] = [];

  const groups = new Map<string, FileRecord[]>();

  for (const file of files) {
    const key = options.useHash && file.sha256 ? buildHashKey(file) : buildStrictKey(file);
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key)!.push(file);
  }

  for (const [key, candidates] of groups.entries()) {
    if (candidates.length === 1) {
      uniqueFiles.push(candidates[0]);
      continue;
    }

    const subsets: FileRecord[][] = [];
    for (const candidate of candidates) {
      let matched = false;
      for (const subset of subsets) {
        if (subset.some((member) => areFilesDuplicate(member, candidate))) {
          subset.push(candidate);
          matched = true;
          break;
        }
      }
      if (!matched) {
        subsets.push([candidate]);
      }
    }

    for (const subset of subsets) {
      if (subset.length === 1) {
        uniqueFiles.push(subset[0]);
        continue;
      }

      const keeper = selectKeeper(subset);
      const removed = subset.filter((f) => f.path !== keeper.path);
      uniqueFiles.push(keeper);
      duplicateGroups.push({
        key,
        files: subset,
        kept: keeper,
        removed,
      });
    }
  }

  const removedCount = duplicateGroups.reduce((sum, g) => sum + g.removed.length, 0);

  return {
    uniqueFiles,
    duplicates: duplicateGroups,
    removedCount,
  };
}
