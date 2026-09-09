// Client TypeScript interfaces and helper mappings for Build Persistence & Resume (MB50.11)

export const PERSISTENCE_SCHEMA_VERSION = 1;

export const BUILD_LIFECYCLE_STATUS = {
  CREATED: 'CREATED',
  PLANNED: 'PLANNED',
  VALIDATED: 'VALIDATED',
  RUNNING: 'RUNNING',
  PAUSED: 'PAUSED',
  INTERRUPTED: 'INTERRUPTED',
  CANCELLED: 'CANCELLED',
  FAILED: 'FAILED',
  COMPLETED: 'COMPLETED',
  CLOSED: 'CLOSED',
} as const;

export type BuildLifecycleStatus = (typeof BUILD_LIFECYCLE_STATUS)[keyof typeof BUILD_LIFECYCLE_STATUS];

export const RESUME_EVALUATION_STATUS = {
  RESUME_READY: 'RESUME_READY',
  RESUME_REQUIRES_REVALIDATION: 'RESUME_REQUIRES_REVALIDATION',
  RESUME_REQUIRES_REPLAN: 'RESUME_REQUIRES_REPLAN',
  RESUME_BLOCKED: 'RESUME_BLOCKED',
  RESUME_NOT_APPLICABLE: 'RESUME_NOT_APPLICABLE',
} as const;

export type ResumeEvaluationStatus = (typeof RESUME_EVALUATION_STATUS)[keyof typeof RESUME_EVALUATION_STATUS];

export const PERSISTENCE_ERROR_CODES = {
  PERSISTENCE_STATE_MISSING: 'PERSISTENCE_STATE_MISSING',
  PERSISTENCE_STATE_CORRUPT: 'PERSISTENCE_STATE_CORRUPT',
  PERSISTENCE_SCHEMA_UNSUPPORTED: 'PERSISTENCE_SCHEMA_UNSUPPORTED',
  BUILD_IDENTITY_MISMATCH: 'BUILD_IDENTITY_MISMATCH',
  PROJECT_ID_MISMATCH: 'PROJECT_ID_MISMATCH',
  SOURCE_DATASET_CHANGED: 'SOURCE_DATASET_CHANGED',
  DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE',
  DESTINATION_NOT_WRITABLE: 'DESTINATION_NOT_WRITABLE',
  DESTINATION_IDENTITY_CHANGED: 'DESTINATION_IDENTITY_CHANGED',
  DESTINATION_FOREIGN_OWNERSHIP: 'DESTINATION_FOREIGN_OWNERSHIP',
  DESTINATION_CAPACITY_INSUFFICIENT: 'DESTINATION_CAPACITY_INSUFFICIENT',
  FILE_COLLISION: 'FILE_COLLISION',
  BUILD_ALREADY_COMPLETED: 'BUILD_ALREADY_COMPLETED',
  BUILD_ALREADY_RUNNING: 'BUILD_ALREADY_RUNNING',
  PRE_BUILD_VALIDATION_FAILED: 'PRE_BUILD_VALIDATION_FAILED',
} as const;

export type PersistenceErrorCode = (typeof PERSISTENCE_ERROR_CODES)[keyof typeof PERSISTENCE_ERROR_CODES];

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
  lifecycleStatus: BuildLifecycleStatus | string;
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

export interface ResumeEvaluationResult {
  eligible: boolean;
  status: ResumeEvaluationStatus | string;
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
}
