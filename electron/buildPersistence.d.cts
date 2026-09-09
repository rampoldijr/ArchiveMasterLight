export const PERSISTENCE_SCHEMA_VERSION: number;

export const BUILD_LIFECYCLE_STATUS: {
  readonly CREATED: 'CREATED';
  readonly PLANNED: 'PLANNED';
  readonly VALIDATED: 'VALIDATED';
  readonly RUNNING: 'RUNNING';
  readonly PAUSED: 'PAUSED';
  readonly INTERRUPTED: 'INTERRUPTED';
  readonly CANCELLED: 'CANCELLED';
  readonly FAILED: 'FAILED';
  readonly COMPLETED: 'COMPLETED';
};

export const RESUME_EVALUATION_STATUS: {
  readonly RESUME_READY: 'RESUME_READY';
  readonly RESUME_REQUIRES_REVALIDATION: 'RESUME_REQUIRES_REVALIDATION';
  readonly RESUME_REQUIRES_REPLAN: 'RESUME_REQUIRES_REPLAN';
  readonly RESUME_BLOCKED: 'RESUME_BLOCKED';
  readonly RESUME_NOT_APPLICABLE: 'RESUME_NOT_APPLICABLE';
};

export const PERSISTENCE_ERROR_CODES: {
  readonly PERSISTENCE_STATE_MISSING: 'PERSISTENCE_STATE_MISSING';
  readonly PERSISTENCE_STATE_CORRUPT: 'PERSISTENCE_STATE_CORRUPT';
  readonly PERSISTENCE_SCHEMA_UNSUPPORTED: 'PERSISTENCE_SCHEMA_UNSUPPORTED';
  readonly BUILD_IDENTITY_MISMATCH: 'BUILD_IDENTITY_MISMATCH';
  readonly PROJECT_ID_MISMATCH: 'PROJECT_ID_MISMATCH';
  readonly SOURCE_DATASET_CHANGED: 'SOURCE_DATASET_CHANGED';
  readonly DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE';
  readonly DESTINATION_NOT_WRITABLE: 'DESTINATION_NOT_WRITABLE';
  readonly DESTINATION_IDENTITY_CHANGED: 'DESTINATION_IDENTITY_CHANGED';
  readonly DESTINATION_FOREIGN_OWNERSHIP: 'DESTINATION_FOREIGN_OWNERSHIP';
  readonly DESTINATION_CAPACITY_INSUFFICIENT: 'DESTINATION_CAPACITY_INSUFFICIENT';
  readonly FILE_COLLISION: 'FILE_COLLISION';
  readonly BUILD_ALREADY_COMPLETED: 'BUILD_ALREADY_COMPLETED';
  readonly BUILD_ALREADY_RUNNING: 'BUILD_ALREADY_RUNNING';
  readonly PRE_BUILD_VALIDATION_FAILED: 'PRE_BUILD_VALIDATION_FAILED';
};

export interface CompletedFileRecord {
  sourcePath: string;
  destPath: string;
  sizeBytes: number;
  sha256?: string | null;
  discLabel: string;
  completedAt: number;
}

export interface CompletedDiscRecord {
  id: string;
  label: string;
  destinationId?: string;
  destinationPath?: string;
  filesCount: number;
  totalBytes: number;
}

export interface CanonicalBuildState {
  schemaVersion: number;
  buildId: string;
  lifecycleStatus: string;
  outputPath: string;
  projectId: string | null;
  projectName: string | null;
  plan: any;
  sourceFingerprint: string | null;
  planFingerprint: string | null;
  destinations: Array<{
    id: string;
    path: string;
    mediaId?: string | null;
    order: number;
    usableCapacity?: number;
    status?: string;
  }>;
  copied: string[];
  completedFiles: CompletedFileRecord[];
  completedDiscs: CompletedDiscRecord[];
  totalFiles: number;
  completedFilesCount: number;
  unwrittenFilesCount: number;
  completedBytes: number;
  errors: any[];
  paused: boolean;
  discStartIndex: number;
  indexRootPath: string | null;
  indexDisc1Path: string | null;
  createdAt: string;
  updatedAt: number;
  checksum?: string;
}

export function serializeCanonicalState(args: any): CanonicalBuildState;
export function deserializeCanonicalState(content: string): CanonicalBuildState;
export function persistState(statePath: string, stateObject: any): Promise<void>;
export function loadState(statePath: string): Promise<CanonicalBuildState | null>;
export function removeState(statePath: string): Promise<void>;
export function evaluateResumeEligibility(params: any): Promise<{
  eligible: boolean;
  status: string;
  code: string;
  reason?: string;
  state?: CanonicalBuildState | null;
  verifiedCompletedCount?: number;
  invalidatedCount?: number;
  unwrittenFilesCount?: number;
  destinations?: any[];
  requiresReplan?: boolean;
  collisions?: any[];
  preBuildValidation?: any;
}>;
export function listResumableBuilds(searchRoots: string[] | string): Promise<Array<{
  statePath: string;
  buildId: string;
  projectId: string | null;
  projectName: string;
  outputPath: string;
  lifecycleStatus: string;
  totalFiles: number;
  completedFilesCount: number;
  unwrittenFilesCount: number;
  updatedAt: number;
}>>;
