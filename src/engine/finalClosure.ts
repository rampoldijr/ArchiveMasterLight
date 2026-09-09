import type { ArchivePlan } from './types';
import type { PostBuildVerificationResult } from './postBuildVerification';
import type { ReconciliationResult } from './reconciliation';
import type { CanonicalBuildState } from './buildPersistence';

export const CLOSURE_STATUS = {
  ELIGIBLE: 'ELIGIBLE',
  CLOSED: 'CLOSED',
  ALREADY_CLOSED: 'ALREADY_CLOSED',
  BLOCKED: 'BLOCKED',
  UNSAFE: 'UNSAFE',
  INVALID_STATE: 'INVALID_STATE',
} as const;

export type ClosureStatus = typeof CLOSURE_STATUS[keyof typeof CLOSURE_STATUS];

export const CLOSURE_CODES = {
  // Eligibility / Blocking Codes
  INCOMPLETE_BUILD: 'INCOMPLETE_BUILD',
  MISSING_FILE: 'MISSING_FILE',
  FILE_CONFLICT: 'FILE_CONFLICT',
  UNEXPECTED_FILE: 'UNEXPECTED_FILE',
  INCOMPLETE_PART: 'INCOMPLETE_PART',
  PERSISTENCE_MISMATCH: 'PERSISTENCE_MISMATCH',
  DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE',
  DESTINATION_IDENTITY_CHANGED: 'DESTINATION_IDENTITY_CHANGED',
  DESTINATION_OWNERSHIP_CONFLICT: 'DESTINATION_OWNERSHIP_CONFLICT',
  PLAN_MISMATCH: 'PLAN_MISMATCH',
  SOURCE_IDENTITY_MISMATCH: 'SOURCE_IDENTITY_MISMATCH',
  ARCHIVE_IDENTITY_MISMATCH: 'ARCHIVE_IDENTITY_MISMATCH',
  RECONCILIATION_REQUIRED: 'RECONCILIATION_REQUIRED',
  RECONCILIATION_UNSAFE: 'RECONCILIATION_UNSAFE',
  ARCHIVE_INDEX_INVALID: 'ARCHIVE_INDEX_INVALID',
  ARCHIVE_ALREADY_CLOSED: 'ARCHIVE_ALREADY_CLOSED',
  CLOSURE_STATE_INVALID: 'CLOSURE_STATE_INVALID',
  PATH_TRAVERSAL_REJECTED: 'PATH_TRAVERSAL_REJECTED',
  POST_BUILD_VERIFICATION_REQUIRED: 'POST_BUILD_VERIFICATION_REQUIRED',
  POST_BUILD_VERIFICATION_FAILED: 'POST_BUILD_VERIFICATION_FAILED',
  CLOSURE_WRITE_FAILED: 'CLOSURE_WRITE_FAILED',
  CLOSURE_CONFIRMATION_FAILED: 'CLOSURE_CONFIRMATION_FAILED',
} as const;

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
  verificationResult?: PostBuildVerificationResult | null;
  reconciliationResult?: ReconciliationResult | null;
  persistedState?: CanonicalBuildState | null;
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
  plan: ArchivePlan | any;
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
  buildState?: CanonicalBuildState | string;
  verificationResult?: PostBuildVerificationResult;
  reconciliationResult?: ReconciliationResult;
  options?: {
    signal?: { cancelled: boolean };
    onProgress?: (event: { phase: string; progress: number; message?: string }) => void;
  };
}
