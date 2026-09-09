// Pre-Build Validation & Conflict Resolution (MB50.08) - Pure Engine
import type { ArchivePlan, PlanDestinationAllocation, PlanConditions } from './types';

export interface PreBuildValidationInput {
  plan: ArchivePlan | null;
  destinations?: PlanDestinationAllocation[];
  conditions?: PlanConditions;
}

export type ValidationSeverity = 'VALID' | 'WARNING' | 'BLOCKING';
export type ConflictCategory = 'source' | 'destination' | 'capacity' | 'file' | 'duplicate' | 'date' | 'plan';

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
  status: 'VALID' | 'INSUFFICIENT';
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

export const VALIDATION_SEVERITY = {
  VALID: 'VALID' as const,
  WARNING: 'WARNING' as const,
  BLOCKING: 'BLOCKING' as const,
};

export const CONFLICT_CATEGORY = {
  SOURCE: 'source' as const,
  DESTINATION: 'destination' as const,
  CAPACITY: 'capacity' as const,
  FILE: 'file' as const,
  DUPLICATE: 'duplicate' as const,
  DATE: 'date' as const,
  PLAN: 'plan' as const,
};

export const CONFLICT_CODES = {
  SOURCE_MISSING: 'SOURCE_MISSING',
  SOURCE_INACCESSIBLE: 'SOURCE_INACCESSIBLE',
  SOURCE_NOT_A_DIRECTORY: 'SOURCE_NOT_A_DIRECTORY',
  SOURCE_FINGERPRINT_CHANGED: 'SOURCE_FINGERPRINT_CHANGED',
  DESTINATION_MISSING: 'DESTINATION_MISSING',
  DESTINATION_INACCESSIBLE: 'DESTINATION_INACCESSIBLE',
  DESTINATION_OWNERSHIP_MISMATCH: 'DESTINATION_OWNERSHIP_MISMATCH',
  DESTINATION_ORDER_CHANGED: 'DESTINATION_ORDER_CHANGED',
  DESTINATION_REMOVED: 'DESTINATION_REMOVED',
  CAPACITY_INSUFFICIENT: 'CAPACITY_INSUFFICIENT',
  ZERO_USABLE_CAPACITY: 'ZERO_USABLE_CAPACITY',
  AGGREGATE_CAPACITY_INSUFFICIENT: 'AGGREGATE_CAPACITY_INSUFFICIENT',
  CASE_B_EXCEEDS_DESTINATION_CAPACITY: 'CASE_B_EXCEEDS_DESTINATION_CAPACITY',
  CAPACITY_REDUCED_SUFFICIENT: 'CAPACITY_REDUCED_SUFFICIENT',
  FILE_MISSING: 'FILE_MISSING',
  FILE_INACCESSIBLE: 'FILE_INACCESSIBLE',
  FILE_SIZE_CHANGED: 'FILE_SIZE_CHANGED',
  SHA256_MISMATCH: 'SHA256_MISMATCH',
  ZERO_BYTE_FILE: 'ZERO_BYTE_FILE',
  DUPLICATE_STATUS_CHANGED: 'DUPLICATE_STATUS_CHANGED',
  DUPLICATE_EXCLUSION_PRESERVED: 'DUPLICATE_EXCLUSION_PRESERVED',
  DATE_CLASSIFICATION_CHANGED: 'DATE_CLASSIFICATION_CHANGED',
  DATE_CLASSIFICATION_PRESERVED: 'DATE_CLASSIFICATION_PRESERVED',
  PLAN_INFEASIBLE: 'PLAN_INFEASIBLE',
  CASE_A_OVERSIZED_FILE: 'CASE_A_OVERSIZED_FILE',
  CASE_C_MULTI_DESTINATION: 'CASE_C_MULTI_DESTINATION',
  NEVER_SPLIT_DAY_VIOLATION: 'NEVER_SPLIT_DAY_VIOLATION',
};

const CATEGORY_ORDER: Record<string, number> = {
  source: 1,
  destination: 2,
  capacity: 3,
  file: 4,
  duplicate: 5,
  date: 6,
  plan: 7,
};

const SEVERITY_ORDER: Record<string, number> = {
  BLOCKING: 1,
  WARNING: 2,
  INFORMATIONAL: 3,
};

export function formatBytes(bytes: number): string {
  if (typeof bytes !== 'number' || isNaN(bytes) || bytes < 0) return '0 B';
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const val = bytes / Math.pow(k, i);
  return `${val.toFixed(2)} ${sizes[i]}`;
}

export function sortConflicts(conflicts: PreBuildConflict[]): PreBuildConflict[] {
  return [...conflicts].sort((a, b) => {
    const catA = CATEGORY_ORDER[a.category] || 99;
    const catB = CATEGORY_ORDER[b.category] || 99;
    if (catA !== catB) return catA - catB;

    const sevA = SEVERITY_ORDER[a.severity] || 99;
    const sevB = SEVERITY_ORDER[b.severity] || 99;
    if (sevA !== sevB) return sevA - sevB;

    const targetA = String(a.target || '');
    const targetB = String(b.target || '');
    if (targetA !== targetB) return targetA.localeCompare(targetB);

    return String(a.code || '').localeCompare(String(b.code || ''));
  });
}
