export type ValidationSeverity = "VALID" | "WARNING" | "BLOCKING";
export type ConflictCategory = "source" | "destination" | "capacity" | "file" | "duplicate" | "date" | "plan";

export interface PreBuildConflict {
  category: ConflictCategory;
  severity: ValidationSeverity;
  code: string;
  message: string;
  target?: string;
  details?: Record<string, unknown>;
}

export interface DestinationCapacityRevalidation {
  destinationId: string;
  path: string;
  order: number;
  totalBytes: number | null;
  freeBytes: number | null;
  usableBytes: number;
  plannedBytes: number;
  discs: string[];
  status: "VALID" | "INSUFFICIENT";
}

export interface PreBuildValidationResult {
  ok: boolean;
  valid: boolean;
  readyToBuild: boolean;
  severity: ValidationSeverity;
  summary: {
    totalConflicts: number;
    blockingCount: number;
    warningCount: number;
    informationalCount: number;
  };
  conflicts: PreBuildConflict[];
  revalidatedCapacity: {
    destinations: DestinationCapacityRevalidation[];
    aggregatePlannedBytes: number;
    aggregateUsableBytes: number;
    aggregateSufficient: boolean;
  };
  recommendations: string[];
  validatedAt: string;
}

export interface ValidatePreBuildOptions {
  plan: any;
  sourceFolders?: string[];
  destinations?: any[];
  projectId?: string | null;
  safetyMarginPercent?: number;
  customSizeBytes?: number | null;
  checkHashes?: boolean;
  duplicateGroups?: any[];
}

export declare const VALIDATION_SEVERITY: {
  readonly VALID: "VALID";
  readonly WARNING: "WARNING";
  readonly BLOCKING: "BLOCKING";
};

export declare const CONFLICT_CATEGORY: {
  readonly SOURCE: "source";
  readonly DESTINATION: "destination";
  readonly CAPACITY: "capacity";
  readonly FILE: "file";
  readonly DUPLICATE: "duplicate";
  readonly DATE: "date";
  readonly PLAN: "plan";
};

export declare const CONFLICT_CODES: Record<string, string>;

export declare function validatePreBuild(options?: ValidatePreBuildOptions): Promise<PreBuildValidationResult>;
export declare function sortConflicts(conflicts: PreBuildConflict[]): PreBuildConflict[];
export declare function formatBytes(bytes: number): string;
