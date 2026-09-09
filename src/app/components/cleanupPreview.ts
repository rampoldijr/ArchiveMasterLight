// Duplicate Cleanup — non-destructive ACTION PREVIEW model.
// PURE: builds a plan from the existing analysis result; performs ZERO filesystem
// mutation. Represents a future operation (recycle-bin / move / delete) only.
export type CleanupClassification = "exact" | "exact_visual" | "near" | "possible";
export type PreviewStatus = "ready" | "warning" | "blocked";
export type CleanupOperationType = "recycle_bin" | "move" | "delete"; // representation only

export interface CleanupPreviewFile {
  path: string;
  name: string;
  size: number;
  mtime?: number;
  sha256?: string;
}

export interface CleanupInputGroup {
  id?: string;
  type?: string;
  classification?: string;
  similarity?: number;
  files: CleanupPreviewFile[];
}

export interface CleanupGroupPreview {
  groupId: string;
  groupNumber: number;
  classification: CleanupClassification;
  similarity?: number;
  files: CleanupPreviewFile[];
  keeper: CleanupPreviewFile | null;
  candidates: CleanupPreviewFile[];
  totalSize: number;
  recoverableSize: number;
  warnings: string[];
  blockers: string[];
  status: PreviewStatus;
  operationType: CleanupOperationType;
}

export interface CleanupActionPreview {
  groups: CleanupGroupPreview[];
  totalGroups: number;
  totalFiles: number;
  totalCandidates: number;
  totalRecoverable: number;
  status: PreviewStatus;
  generatedAt: string;
}

export function classificationOf(group: CleanupInputGroup): CleanupClassification | null {
  const c = group.classification || (group.type === "exact" ? "exact" : (group.similarity || 0) >= 95 ? "near" : "possible");
  return c === "exact" || c === "exact_visual" || c === "near" || c === "possible" ? c : null;
}

export function aggregateStatus(groups: CleanupGroupPreview[]): PreviewStatus {
  if (groups.some((g) => g.status === "blocked")) return "blocked";
  if (groups.some((g) => g.status === "warning")) return "warning";
  return "ready";
}

// Build a deterministic cleanup preview. `keeperByGroup` maps a group id to the
// chosen keeper path (explicit user choice; at most one keeper per group).
export function buildCleanupPreview(
  groups: CleanupInputGroup[],
  keeperByGroup: Map<string, string>,
): CleanupActionPreview {
  const previews: CleanupGroupPreview[] = groups.map((group, i) => {
    const warnings: string[] = [];
    const blockers: string[] = [];
    const files: CleanupPreviewFile[] = (group.files || [])
      .filter((f) => f && typeof f.path === "string" && f.path.length > 0)
      .map((f) => ({ path: f.path, name: f.name, size: f.size, ...(typeof f.mtime === "number" ? { mtime: f.mtime } : {}), ...(f.sha256 ? { sha256: f.sha256 } : {}) }));
    if ((group.files || []).some((f) => !f || !f.path)) blockers.push("Missing file path.");

    const classification = classificationOf(group);
    if (!classification) blockers.push("Unknown classification.");

    const groupId = group.id || `group-${i + 1}`;
    const requestedKeeper = keeperByGroup.get(groupId);
    let keeper: CleanupPreviewFile | null = null;
    if (requestedKeeper) {
      const match = files.find((f) => f.path === requestedKeeper);
      if (match) keeper = match;
      else blockers.push("Keeper is not part of this group (stale selection).");
    } else {
      blockers.push("No keeper selected for this group.");
    }

    const candidates = keeper ? files.filter((f) => f.path !== keeper.path) : files.slice(1);
    if (keeper && candidates.length === 0) blockers.push("No cleanup candidates (keeper is the only file).");
    if (!keeper && files.length <= 1) blockers.push("Group has fewer than two files.");

    if (classification === "exact") {
      if (files.some((f) => !f.sha256)) blockers.push("Missing SHA-256 — exact cleanup eligibility cannot be confirmed.");
    } else if (classification === "near") {
      warnings.push("These files are not confirmed to be identical.");
    } else if (classification === "possible") {
      warnings.push("Possible duplicates — automatic cleanup is unsafe; confirm this selection explicitly.");
    }

    const totalSize = files.reduce((s, f) => s + (Number.isFinite(f.size) ? f.size : 0), 0);
    const recoverableSize = candidates.reduce((s, f) => s + (Number.isFinite(f.size) ? f.size : 0), 0);
    const status: PreviewStatus = blockers.length > 0 ? "blocked" : warnings.length > 0 ? "warning" : "ready";

    return {
      groupId,
      groupNumber: i + 1,
      classification: classification || "possible",
      ...(typeof group.similarity === "number" ? { similarity: group.similarity } : {}),
      files,
      keeper,
      candidates,
      totalSize,
      recoverableSize,
      warnings,
      blockers,
      status,
      operationType: "recycle_bin", // representation only; never executed here
    };
  });

  // Totals describe the prepared plan: only groups with an explicit keeper count
  // toward files/candidates/recoverable space (keeper-less groups are blocked and
  // not part of a valid plan).
  const prepared = previews.filter((g) => g.keeper != null);
  return {
    groups: previews,
    totalGroups: prepared.length,
    totalFiles: prepared.reduce((s, g) => s + g.files.length, 0),
    totalCandidates: prepared.reduce((s, g) => s + g.candidates.length, 0),
    totalRecoverable: prepared.reduce((s, g) => s + g.recoverableSize, 0),
    status: aggregateStatus(previews),
    generatedAt: new Date().toISOString(),
  };
}