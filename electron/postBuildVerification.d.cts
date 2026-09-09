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

export interface VerifyPostBuildParams {
  buildState?: any;
  plan?: any;
  destinations?: any[];
  projectId?: string | null;
  outputPath?: string;
  options?: {
    signal?: { cancelled: boolean };
    onProgress?: (progress: { phase: string; checked?: number; total?: number; percent?: number; current?: string }) => void;
    checkHashes?: boolean;
    verifyArchiveIndex?: boolean;
  };
}

export declare const POST_BUILD_VERIFICATION_CODES: Record<PostBuildVerificationCode, PostBuildVerificationCode>;
export declare const POST_BUILD_VERIFICATION_STATUS: Record<PostBuildVerificationStatus, PostBuildVerificationStatus>;

export declare function verifyPostBuild(params?: VerifyPostBuildParams): Promise<PostBuildVerificationResult>;
export declare function sha256File(fullPath: string, signal?: { cancelled: boolean }, onChunk?: (bytes: number) => void): Promise<string>;
