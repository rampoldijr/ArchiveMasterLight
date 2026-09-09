export declare const RECONCILIATION_CODES: {
  readonly MATCH: 'MATCH';
  readonly MISSING: 'MISSING';
  readonly UNEXPECTED: 'UNEXPECTED';
  readonly CONFLICT: 'CONFLICT';
  readonly DUPLICATE: 'DUPLICATE';
  readonly STALE_ALLOCATION: 'STALE_ALLOCATION';
  readonly PERSISTENCE_MISMATCH: 'PERSISTENCE_MISMATCH';
  readonly PHYSICAL_MISMATCH: 'PHYSICAL_MISMATCH';
  readonly DESTINATION_MISMATCH: 'DESTINATION_MISMATCH';
  readonly IDENTITY_MISMATCH: 'IDENTITY_MISMATCH';
  readonly INCOMPLETE: 'INCOMPLETE';
  readonly UNSAFE_TO_RECONCILE: 'UNSAFE_TO_RECONCILE';
  readonly DESTINATION_OWNERSHIP_CONFLICT: 'DESTINATION_OWNERSHIP_CONFLICT';
  readonly DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE';
  readonly PATH_TRAVERSAL_REJECTED: 'PATH_TRAVERSAL_REJECTED';
  readonly FILE_COLLISION: 'FILE_COLLISION';
  readonly HASH_MISMATCH: 'HASH_MISMATCH';
  readonly SIZE_MISMATCH: 'SIZE_MISMATCH';
  readonly PARTIAL_FILE: 'PARTIAL_FILE';
  readonly DISC_FOLDER_MISSING: 'DISC_FOLDER_MISSING';
};

export type ReconciliationCode = typeof RECONCILIATION_CODES[keyof typeof RECONCILIATION_CODES];

export declare const RECONCILIATION_STATUS: {
  readonly RECONCILED: 'RECONCILED';
  readonly RECONCILED_WITH_WARNINGS: 'RECONCILED_WITH_WARNINGS';
  readonly INCOMPLETE: 'INCOMPLETE';
  readonly REQUIRES_ACTION: 'REQUIRES_ACTION';
  readonly BLOCKED: 'BLOCKED';
  readonly UNSAFE: 'UNSAFE';
  readonly CANCELLED: 'CANCELLED';
};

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

export declare function reconcileArchiveState(params?: ReconcileArchiveStateParams): Promise<ReconciliationResult>;
export declare function synchronizePersistenceWithPhysicalState(params?: SyncPersistenceParams): Promise<any>;
