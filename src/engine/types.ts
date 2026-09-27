export type ArchiveProfile =
  | "dvd-4.7"
  | "dvd-8.5"
  | "bluray-25"
  | "bluray-50"
  | "mdisc-25"
  | "mdisc-50"
  | "mdisc-100"
  | "custom";

export type OrganizeBy =
  | "original"
  | "year"
  | "year-month"
  | "year-month-day"
  | "extension"
  | "custom-extensions"
  | "category"
  | "category-year";

export type DateSource = "exif" | "creation" | "modified";

export interface ImageHashRecord {
  aHash?: string;
  dHash?: string;
  pHash?: string;
}

export interface FileRecord {
  id: number;
  name: string;
  type: string;
  size: string;
  sizeBytes: number;
  date: string;
  createdAt?: string;
  modifiedAt?: string;
  path: string;
  category: string;
  extension: string;
  sha256?: string;
  dateSourceUsed?: DateSource | null;
  destPath?: string;
  imageHash?: ImageHashRecord;
  thumbnailBytes?: number;
  destinationId?: string;
  destinationPath?: string;
}

export interface PlanDestinationInput {
  id?: string;
  destinationId?: string;
  path?: string;
  destinationPath?: string;
  order?: number;
  usableCapacity?: number;
  usableBytes?: number;
  availableBytes?: number;
  status?: string;
}

export interface PlanDestinationAllocation {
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

export interface OversizedFileItem {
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

export interface PlanConditions {
  caseA_oversizedFiles?: OversizedFileItem[] | boolean;
  oversizedFiles?: OversizedFileItem[];
  caseB_unfittableFiles?: any[] | boolean;
  unfittableFiles?: any[];
  caseC_multiDestination: boolean;
  aggregateStatus: 'AGGREGATE_CAPACITY_SUFFICIENT' | 'AGGREGATE_CAPACITY_INSUFFICIENT';
  distributionFeasible: boolean;
}

export interface DiscPlan {
  id: string;
  label: string;
  destinationId?: string;
  destinationPath?: string;
  files: FileRecord[];
  totalBytes: number;
  estimatedThumbnailBytes: number;
  projectedTotalBytes: number;
  formattedSize: string;
  allocationMode?: "NORMAL" | "OVERSIZED_SINGLE_FILE";
  configuredCapacity?: number;
  effectiveCapacity?: number;
  requiredCapacity?: number;
  warning?: boolean;
}

export interface ArchivePlan {
  profileLabel: string;
  rawCapacityGb: number;
  safetyMarginPercent: number;
  generateThumbnails: boolean;
  thumbnailQuality: number;
  estimatedThumbnailBytes: number;
  projectedTotalBytes: number;
  effectiveCapacityGb: number;
  effectiveCapacityBytes: number;
  totalFiles: number;
  totalBytes: number;
  formattedTotalSize: string;
  duplicateCount: number;
  excludedCount?: number;
  discs: DiscPlan[];
  oversizedFiles?: Array<OversizedFileItem>;
  destinations?: PlanDestinationAllocation[];
  destinationAllocations?: PlanDestinationAllocation[];
  distributionFeasible?: boolean;
  conditions?: PlanConditions;
  unallocatedFiles?: FileRecord[];
  unallocatedBytes?: number;
}

export interface PlanOptions {
  organizeBy: OrganizeBy;
  dateSource: DateSource;
  dateSources?: DateSource[];
  safetyMargin: number;
  generateThumbnails?: boolean;
  thumbnailQuality?: number;
  customSize?: number;
  customSizeUnit?: "GB" | "MB" | "TB" | "B";
  neverSplitDay: boolean;
  customExtensions?: string[];
  sourceRoots?: string[];
  discStartIndex?: number;
  destinations?: PlanDestinationInput[];
}
