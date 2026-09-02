export interface PlanFileLike {
  path?: string;
  name?: string;
  sizeBytes?: number;
  date?: string;
  extension?: string;
  type?: string;
  category?: string;
  modifiedAt?: string;
  sha256?: string | null;
  destPath?: string;
  groupKey?: string;
}

export interface PlanDiscLike {
  id: string;
  label: string;
  files: PlanFileLike[];
  totalBytes: number;
  formattedSize: string;
}

export interface PlanOptionsLike {
  organizeBy?: string;
  customExtensions?: string[];
  sourceRoots?: string[];
  safetyMargin?: number;
  customSize?: number;
  customSizeUnit?: string;
  dateSource?: string;
  neverSplitDay?: boolean;
}

export interface BuildArchivePlanArgs {
  files: PlanFileLike[];
  profileKey: string;
  profileSizeGb: number;
  options: PlanOptionsLike;
  duplicateCount?: number;
}

export interface ArchivePlanLike {
  profileLabel: string;
  rawCapacityGb: number;
  safetyMarginPercent: number;
  effectiveCapacityGb: number;
  effectiveCapacityBytes: number;
  totalFiles: number;
  totalBytes: number;
  formattedTotalSize: string;
  duplicateCount: number;
  excludedCount: number;
  discs: PlanDiscLike[];
  oversizedFiles?: { name: string; sizeBytes: number; formattedSize: string; discLabel: string }[];
}

export declare function buildArchivePlan(input: BuildArchivePlanArgs): ArchivePlanLike;

export declare function previewTree(
  files: PlanFileLike[],
  organizeBy: string,
  customExtensions?: string[]
): { text: string; style: string }[];

export declare function resolveGroupKey(file: PlanFileLike, organizeBy: string, customExtensions?: string[]): string;

export declare function buildDestinationPath(
  file: PlanFileLike,
  organizeBy: string,
  customExtensions?: string[],
  sourceRoots?: string[]
): string;

export declare function matchesCustomExtensions(file: PlanFileLike, customExtensions?: string[]): boolean;

export declare function formatBytes(bytes: number): string;
