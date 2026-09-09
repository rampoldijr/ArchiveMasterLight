export declare const CLOSURE_STATUS: {
  readonly ELIGIBLE: 'ELIGIBLE';
  readonly CLOSED: 'CLOSED';
  readonly ALREADY_CLOSED: 'ALREADY_CLOSED';
  readonly BLOCKED: 'BLOCKED';
  readonly UNSAFE: 'UNSAFE';
  readonly INVALID_STATE: 'INVALID_STATE';
};

export type ClosureStatus = typeof CLOSURE_STATUS[keyof typeof CLOSURE_STATUS];

export declare const CLOSURE_CODES: {
  readonly INCOMPLETE_BUILD: 'INCOMPLETE_BUILD';
  readonly MISSING_FILE: 'MISSING_FILE';
  readonly FILE_CONFLICT: 'FILE_CONFLICT';
  readonly UNEXPECTED_FILE: 'UNEXPECTED_FILE';
  readonly INCOMPLETE_PART: 'INCOMPLETE_PART';
  readonly PERSISTENCE_MISMATCH: 'PERSISTENCE_MISMATCH';
  readonly DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE';
  readonly DESTINATION_IDENTITY_CHANGED: 'DESTINATION_IDENTITY_CHANGED';
  readonly DESTINATION_OWNERSHIP_CONFLICT: 'DESTINATION_OWNERSHIP_CONFLICT';
  readonly PLAN_MISMATCH: 'PLAN_MISMATCH';
  readonly SOURCE_IDENTITY_MISMATCH: 'SOURCE_IDENTITY_MISMATCH';
  readonly ARCHIVE_IDENTITY_MISMATCH: 'ARCHIVE_IDENTITY_MISMATCH';
  readonly RECONCILIATION_REQUIRED: 'RECONCILIATION_REQUIRED';
  readonly RECONCILIATION_UNSAFE: 'RECONCILIATION_UNSAFE';
  readonly ARCHIVE_INDEX_INVALID: 'ARCHIVE_INDEX_INVALID';
  readonly ARCHIVE_ALREADY_CLOSED: 'ARCHIVE_ALREADY_CLOSED';
  readonly CLOSURE_STATE_INVALID: 'CLOSURE_STATE_INVALID';
  readonly PATH_TRAVERSAL_REJECTED: 'PATH_TRAVERSAL_REJECTED';
  readonly POST_BUILD_VERIFICATION_REQUIRED: 'POST_BUILD_VERIFICATION_REQUIRED';
  readonly POST_BUILD_VERIFICATION_FAILED: 'POST_BUILD_VERIFICATION_FAILED';
  readonly CLOSURE_WRITE_FAILED: 'CLOSURE_WRITE_FAILED';
  readonly CLOSURE_CONFIRMATION_FAILED: 'CLOSURE_CONFIRMATION_FAILED';
};

export type ClosureCode = typeof CLOSURE_CODES[keyof typeof CLOSURE_CODES];

export interface ClosureIssue {
  code: ClosureCode | string;
  message: string;
  severity: 'INFO' | 'WARNING' | 'BLOCKING' | 'UNSAFE';
  target?: string;
  details?: any;
}

export interface ClosureSealRecord {
  schemaVersion: number;
  sealed: boolean;
  sealedAt: string;
  buildId: string | null;
  projectId: string | null;
  projectName: string;
  sourceFingerprint: string | null;
  planFingerprint: string | null;
  reconciliationStatus: string;
  verificationStatus: string;
  totalDiscs: number;
  totalFiles: number;
  totalBytes: number;
  destinations: Array<{
    id: string | null;
    path: string;
    mediaId: string | null;
  }>;
  closureHash: string | null;
}

export interface ClosureEligibilityReport {
  ok: boolean;
  status: ClosureStatus;
  eligible: boolean;
  alreadyClosed: boolean;
  canProceed: boolean;
  message: string;
  projectId: string | null;
  projectName: string | null;
  buildId: string | null;
  sourceFingerprint: string | null;
  planFingerprint: string | null;
  issues: ClosureIssue[];
  verificationResult?: any | null;
  reconciliationResult?: any | null;
  persistedState?: any | null;
  evaluatedAt: number;
}

export interface FinalClosureResult {
  ok: boolean;
  status: ClosureStatus;
  sealed: boolean;
  alreadyClosed: boolean;
  message: string;
  archivePath?: string | null;
  disc1ArchivePath?: string | null;
  closureRecord?: ClosureSealRecord | null;
  issues: ClosureIssue[];
  eligibilityReport?: ClosureEligibilityReport;
  closedAt?: string;
  durationMs: number;
}

export interface FinalClosureParams {
  plan: any;
  destinations: Array<{
    id?: string;
    path: string;
    order?: number;
    mediaId?: string | null;
    customSize?: number;
    customSizeUnit?: string;
    safetyMarginPercent?: number;
  }>;
  projectId: string;
  projectName?: string;
  outputPath?: string;
  buildState?: any | string;
  verificationResult?: any;
  reconciliationResult?: any;
  options?: {
    signal?: { cancelled: boolean };
    onProgress?: (event: { phase: string; progress: number; message?: string }) => void;
  };
}

export declare function evaluateFinalClosureEligibility(params: FinalClosureParams): Promise<ClosureEligibilityReport>;
export declare function closeArchive(params: FinalClosureParams): Promise<FinalClosureResult>;
