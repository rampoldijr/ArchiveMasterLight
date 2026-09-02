// Selection model for Duplicate Analysis Results (MEGA BATCH 41). Pure renderer
// helpers. Selection is UI intent, never authority: destructive execution always
// goes through the existing cleanup pipeline (duplicateCleanup → Recycle Bin →
// Cleanup History → Recovery). Keepers are never selected as candidates.

export interface SelFile { path: string; }
export interface SelGroup {
  id?: string;
  type?: string;
  classification?: string;
  similarity?: number;
  files: SelFile[];
}

// Resolve the group classification the same way the Cleanup Preview and the
// duplicate engine do (MB44 #11 — the UI and the authority must agree):
// explicit `classification` wins; otherwise exact groups carry `type: "exact"`,
// and similarity drives near (≥95) vs possible.
export function groupClassificationOf(g: SelGroup): "exact" | "near" | "possible" | null {
  const c = g.classification || (g.type === "exact" ? "exact" : (g.similarity || 0) >= 95 ? "near" : "possible");
  return c === "exact" || c === "near" || c === "possible" ? c : null;
}

// Keeper-aware "possible duplicates": for each group that has a chosen keeper,
// select every file except the keeper. Groups WITHOUT a keeper contribute nothing
// (conservative: without a keeper there is no protected file, so we never
// auto-mark files for removal). Deterministic and deduplicated.
export function selectPossibleDuplicates(groups: SelGroup[], keeperByGroup: Map<string, string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    const keeper = g.id ? keeperByGroup.get(g.id) : undefined;
    if (!keeper) continue;
    for (const f of g.files) {
      if (f.path === keeper) continue;
      if (seen.has(f.path)) continue;
      seen.add(f.path);
      out.push(f.path);
    }
  }
  return out;
}

// From a raw (possibly stale / manual) selection, the paths that are actually
// cleanable candidates: files that are NOT the keeper inside a group that HAS a
// chosen keeper AND is an EXACT duplicate group. Near/Possible groups and
// keeper-less groups contribute nothing here (matching the Cleanup Preview's
// `executableGroups` rule and the main engine, which BLOCKs non-exact groups),
// so the UI never offers a destructive command the authority would reject.
// Anything else (keepers, missing files) is excluded here and re-validated by
// the main cleanup pipeline anyway.
export function cleanableCandidates(groups: SelGroup[], keeperByGroup: Map<string, string>, selected: Iterable<string>): string[] {
  const sel = new Set(selected);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    if (groupClassificationOf(g) !== "exact") continue;
    const keeper = g.id ? keeperByGroup.get(g.id) : undefined;
    if (!keeper) continue;
    for (const f of g.files) {
      if (f.path === keeper) continue;
      if (!sel.has(f.path)) continue;
      if (seen.has(f.path)) continue;
      seen.add(f.path);
      out.push(f.path);
    }
  }
  return out;
}