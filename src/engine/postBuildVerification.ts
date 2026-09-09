// MB50.12 — Client-side TypeScript interfaces for Post-Build Verification Engine.
export type PostBuildVerificationCode =
  | 'MISSING_FILE'
  | 'UNEXPECTED_FILE'
  | 'SIZE_MISMATCH'
  | 'HASH_MISMATCH'
  | 'WRONG_DESTINATION'
  | 'WRONG_DISC'
  | 'UNEXPECTED_DIRECTORY'
  | 'PARTIAL_FILE'
  | 'ARCHIVE_INDEX_MISMATCH'
  | 'BUILD_IDENTITY_MISMATCH'
  | 'SOURCE_IDENTITY_MISMATCH'
  | 'DESTINATION_IDENTITY_MISMATCH'
  | 'DESTINATION_OWNERSHIP_CONFLICT'
  | 'DESTINATION_UNAVAILABLE'
  | 'DISC_FOLDER_MISSING'
  | 'PATH_TRAVERSAL_REJECTED'
  | 'EXPECTED_STATE_MISSING';

export type PostBuildVerificationStatus =
  | 'VERIFIED'
  | 'VERIFIED_WITH_WARNINGS'
  | 'VERIFICATION_FAILED'
  | 'VERIFICATION_CANCELLED';

export interface PostBuildDiscrepancy {
  code: PostBuildVerificationCode;
  message: string;
  severity: 'BLOCKING' | 'WARNING';
  fileName?: string;
  expectedPath?: string;
  actualPath?: string;
  relPath?: string;
  discLabel?: string;
  discNumber?: number;
  destinationId?: string;
  destinationPath?: string;
  expectedSize?: number;
  actualSize?: number;
  expectedSha256?: string | null;
  actualSha256?: string | null;
  target?: string;
}

export interface PostBuildVerificationResult {
  verified: boolean;
  status: PostBuildVerificationStatus;
  expectedProjectId: string | null;
  projectName: string;
  totalPlannedFiles: number;
  totalPlannedBytes: number;
  verifiedFilesCount: number;
  missingFilesCount: number;
  unexpectedFilesCount: number;
  sizeMismatchesCount: number;
  hashMismatchesCount: number;
  placementMismatchesCount: number;
  partialFilesCount: number;
  discrepanciesCount: number;
  discrepancies: PostBuildDiscrepancy[];
  missingFiles: PostBuildDiscrepancy[];
  unexpectedFiles: PostBuildDiscrepancy[];
  sizeMismatches: PostBuildDiscrepancy[];
  hashMismatches: PostBuildDiscrepancy[];
  placementMismatches: PostBuildDiscrepancy[];
  structuralMismatches: PostBuildDiscrepancy[];
  partialFiles: PostBuildDiscrepancy[];
  ownershipIssues: PostBuildDiscrepancy[];
  identityMismatches: PostBuildDiscrepancy[];
  unavailableDestinations: PostBuildDiscrepancy[];
  verifiedFiles: Array<{
    fileName: string;
    path: string;
    relPath: string;
    discLabel: string;
    discNumber: number;
    destinationId: string;
    sizeBytes: number;
    sha256?: string | null;
    status: string;
  }>;
  discs: Array<{
    discLabel: string;
    discNumber: number;
    destinationId: string;
    destinationPath: string;
    folderPath: string;
    plannedCount: number;
    verifiedCount: number;
    failedCount: number;
    status: string;
  }>;
  destinations: Array<{
    id: string;
    path: string;
    order: number;
    status: string;
  }>;
  durationMs: number;
  verifiedAt: string;
}

export const POST_BUILD_VERIFICATION_CODES: Record<PostBuildVerificationCode, PostBuildVerificationCode> = {
  MISSING_FILE: 'MISSING_FILE',
  UNEXPECTED_FILE: 'UNEXPECTED_FILE',
  SIZE_MISMATCH: 'SIZE_MISMATCH',
  HASH_MISMATCH: 'HASH_MISMATCH',
  WRONG_DESTINATION: 'WRONG_DESTINATION',
  WRONG_DISC: 'WRONG_DISC',
  UNEXPECTED_DIRECTORY: 'UNEXPECTED_DIRECTORY',
  PARTIAL_FILE: 'PARTIAL_FILE',
  ARCHIVE_INDEX_MISMATCH: 'ARCHIVE_INDEX_MISMATCH',
  BUILD_IDENTITY_MISMATCH: 'BUILD_IDENTITY_MISMATCH',
  SOURCE_IDENTITY_MISMATCH: 'SOURCE_IDENTITY_MISMATCH',
  DESTINATION_IDENTITY_MISMATCH: 'DESTINATION_IDENTITY_MISMATCH',
  DESTINATION_OWNERSHIP_CONFLICT: 'DESTINATION_OWNERSHIP_CONFLICT',
  DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE',
  DISC_FOLDER_MISSING: 'DISC_FOLDER_MISSING',
  PATH_TRAVERSAL_REJECTED: 'PATH_TRAVERSAL_REJECTED',
  EXPECTED_STATE_MISSING: 'EXPECTED_STATE_MISSING',
};

export const POST_BUILD_VERIFICATION_STATUS: Record<PostBuildVerificationStatus, PostBuildVerificationStatus> = {
  VERIFIED: 'VERIFIED',
  VERIFIED_WITH_WARNINGS: 'VERIFIED_WITH_WARNINGS',
  VERIFICATION_FAILED: 'VERIFICATION_FAILED',
  VERIFICATION_CANCELLED: 'VERIFICATION_CANCELLED',
};
