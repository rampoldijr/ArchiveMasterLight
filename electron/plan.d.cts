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
  thumbnailBytes?: number;
  destinationId?: string;
  destinationPath?: string;
}

export interface PlanDiscLike {
  id: string;
  label: string;
  destinationId?: string;
  destinationPath?: string;
  files: PlanFileLike[];
  totalBytes: number;
  estimatedThumbnailBytes?: number;
  projectedTotalBytes?: number;
  formattedSize: string;
  allocationMode?: 'NORMAL' | 'OVERSIZED_SINGLE_FILE';
  configuredCapacity?: number;
  effectiveCapacity?: number;
  requiredCapacity?: number;
  warning?: boolean;
}

export interface PlanDestinationInputLike {
  id?: string;
  destinationId?: string;
  path?: string;
  destinationPath?: string;
  order?: number;
  usableCapacity?: number;
  usableBytes?: number;
  availableBytes?: number;
}

export interface PlanDestinationAllocationLike {
  destinationId: string;
  path: string;
  order: number;
  usableCapacity: number;
  plannedBytes: number;
  estimatedThumbnailBytes: number;
  projectedTotalBytes: number;
  remainingCapacity: number;
  filesCount: number;
  discs: string[];
  status: string;
}

export interface OversizedFileLike {
  name: string;
  path?: string;
  sizeBytes: number;
  formattedSize: string;
  discLabel: string;
  configuredCapacity?: number;
  formattedConfiguredCapacity?: string;
  requiredCapacity?: number;
  formattedRequiredCapacity?: string;
}

export interface PlanConditionsLike {
  caseA_oversizedFiles: Array<OversizedFileLike>;
  caseB_unfittableFiles: Array<{ name: string; sizeBytes: number; formattedSize: string; reason: string }>;
  caseC_multiDestination: boolean;
  aggregateStatus: 'AGGREGATE_CAPACITY_SUFFICIENT' | 'AGGREGATE_CAPACITY_INSUFFICIENT';
  distributionFeasible: boolean;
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
  discStartIndex?: number;
  generateThumbnails?: boolean;
  thumbnailQuality?: number;
  destinations?: PlanDestinationInputLike[];
}

export interface BuildArchivePlanArgs {
  files: PlanFileLike[];
  profileKey: string;
  profileSizeGb: number;
  options: PlanOptionsLike;
  duplicateCount?: number;
  destinations?: PlanDestinationInputLike[];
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
  generateThumbnails: boolean;
  thumbnailQuality: number;
  estimatedThumbnailBytes: number;
  projectedTotalBytes: number;
  duplicateCount: number;
  excludedCount: number;
  discs: PlanDiscLike[];
  oversizedFiles?: Array<OversizedFileLike>;
  destinations?: PlanDestinationAllocationLike[];
  distributionFeasible?: boolean;
  conditions?: PlanConditionsLike;
  unallocatedFiles?: PlanFileLike[];
  unallocatedBytes?: number;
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
