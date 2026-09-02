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
}

export interface DiscPlan {
  id: string;
  label: string;
  files: FileRecord[];
  totalBytes: number;
  estimatedThumbnailBytes: number;
  projectedTotalBytes: number;
  formattedSize: string;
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
}

export interface PlanOptions {
  organizeBy: OrganizeBy;
  dateSource: DateSource;
  dateSources?: DateSource[];
  safetyMargin: number;
  generateThumbnails?: boolean;
  thumbnailQuality?: number;
  customSize?: number;
  customSizeUnit?: "GB" | "MB" | "TB";
  neverSplitDay: boolean;
  customExtensions?: string[];
  sourceRoots?: string[];
}
