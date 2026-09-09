// Isomorphic Reconciliation Engine interfaces and taxonomy (MB50.13)

export const RECONCILIATION_CODES = {
  MATCH: 'MATCH',
  MISSING: 'MISSING',
  UNEXPECTED: 'UNEXPECTED',
  CONFLICT: 'CONFLICT',
  DUPLICATE: 'DUPLICATE',
  STALE_ALLOCATION: 'STALE_ALLOCATION',
  PERSISTENCE_MISMATCH: 'PERSISTENCE_MISMATCH',
  PHYSICAL_MISMATCH: 'PHYSICAL_MISMATCH',
  DESTINATION_MISMATCH: 'DESTINATION_MISMATCH',
  IDENTITY_MISMATCH: 'IDENTITY_MISMATCH',
  INCOMPLETE: 'INCOMPLETE',
  UNSAFE_TO_RECONCILE: 'UNSAFE_TO_RECONCILE',
  DESTINATION_OWNERSHIP_CONFLICT: 'DESTINATION_OWNERSHIP_CONFLICT',
  DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE',
  PATH_TRAVERSAL_REJECTED: 'PATH_TRAVERSAL_REJECTED',
  FILE_COLLISION: 'FILE_COLLISION',
  HASH_MISMATCH: 'HASH_MISMATCH',
  SIZE_MISMATCH: 'SIZE_MISMATCH',
  PARTIAL_FILE: 'PARTIAL_FILE',
  DISC_FOLDER_MISSING: 'DISC_FOLDER_MISSING',
} as const;

export type ReconciliationCode = typeof RECONCILIATION_CODES[keyof typeof RECONCILIATION_CODES];

export const RECONCILIATION_STATUS = {
  RECONCILED: 'RECONCILED',
  RECONCILED_WITH_WARNINGS: 'RECONCILED_WITH_WARNINGS',
  INCOMPLETE: 'INCOMPLETE',
  REQUIRES_ACTION: 'REQUIRES_ACTION',
  BLOCKED: 'BLOCKED',
  UNSAFE: 'UNSAFE',
  CANCELLED: 'CANCELLED',
} as const;

export type ReconciliationStatus = typeof RECONCILIATION_STATUS[keyof typeof RECONCILIATION_STATUS];

export interface ReconciliationDiscrepancy {
  code: string;
  subcode?: string;
  message: string;
  target?: string;
  destPath?: string;
  sourcePath?: string;
  discLabel?: string;
  expectedSha256?: string;
  actualSha256?: string;
  expectedSizeBytes?: number;
  actualSizeBytes?: number;
  severity?: 'INFO' | 'WARNING' | 'ACTIONABLE' | 'BLOCKING' | 'UNSAFE';
  safeToSync?: boolean;
}

export interface ReconciledMatch {
  destPath: string;
  sourcePath: string;
  discLabel: string;
  sizeBytes: number;
  sha256?: string | null;
  destinationId?: string;
  verified: boolean;
  completedAt?: number;
}

export interface ReconcileArchiveStateParams {
  buildState?: any;
  plan?: any;
  destinations?: Array<{
    id?: string;
    path: string;
    order?: number;
    mediaId?: string | null;
  }>;
  projectId?: string;
  outputPath?: string;
  verificationResult?: any;
  options?: {
    signal?: { cancelled?: boolean };
    onProgress?: (p: any) => void;
    checkHashes?: boolean;
    verifyArchiveIndex?: boolean;
    safetyMargin?: number;
    customSizeBytes?: number;
    sourceFolders?: string[];
    autoSyncPersistence?: boolean;
  };
}

export interface ReconciliationSummary {
  totalPlannedFiles: number;
  matchesCount: number;
  missingCount: number;
  unexpectedCount: number;
  conflictCount: number;
  duplicateCount: number;
  staleAllocationCount: number;
  persistenceMismatchCount: number;
  physicalMismatchCount: number;
  unsafeCount: number;
  blockingCount: number;
}

export interface ReconciliationResult {
  status: ReconciliationStatus;
  reconciled: boolean;
  canProceed: boolean;
  requiresManualIntervention: boolean;
  recommendedNextStep: string;
  persistenceSynced?: boolean;
  startedAt: number;
  completedAt: number;
  buildIdentity: {
    projectId: string | null;
    projectName: string | null;
    buildId: string | null;
    sourceFingerprint: string | null;
    planFingerprint: string | null;
  };
  summary: ReconciliationSummary;
  discrepancies: ReconciliationDiscrepancy[];
  matches: ReconciledMatch[];
  missing: any[];
  unexpected: any[];
  conflicts: any[];
  duplicates: any[];
  staleAllocations: any[];
  persistenceMismatches: any[];
  physicalMismatches: any[];
  unsafeItems: any[];
  safeActions: Array<{
    action: string;
    description: string;
    count?: number;
  }>;
}

export interface SyncPersistenceParams {
  statePath?: string;
  state?: any;
  plan?: any;
  matches?: ReconciledMatch[];
  completedAt?: number;
}
