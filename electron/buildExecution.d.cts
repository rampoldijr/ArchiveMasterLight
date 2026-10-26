export declare const BUILD_ERROR_CODES: {
  readonly PRE_BUILD_VALIDATION_FAILED: 'PRE_BUILD_VALIDATION_FAILED';
  readonly SOURCE_READ_FAILURE: 'SOURCE_READ_FAILURE';
  readonly SOURCE_MODIFIED_AFTER_SCAN: 'SOURCE_MODIFIED_AFTER_SCAN';
  readonly DESTINATION_WRITE_FAILURE: 'DESTINATION_WRITE_FAILURE';
  readonly DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE';
  readonly DESTINATION_CAPACITY_FAILURE: 'DESTINATION_CAPACITY_FAILURE';
  readonly FILE_COLLISION: 'FILE_COLLISION';
  readonly FILE_COPY_FAILURE: 'FILE_COPY_FAILURE';
  readonly FILE_INTEGRITY_FAILURE: 'FILE_INTEGRITY_FAILURE';
  readonly BUILD_CANCELLED: 'BUILD_CANCELLED';
  readonly BUILD_RESUME_MISMATCH: 'BUILD_RESUME_MISMATCH';
  readonly BUILD_STATE_FAILURE: 'BUILD_STATE_FAILURE';
  readonly LIGHT_SOURCE_QUOTA_EXCEEDED: 'LIGHT_SOURCE_QUOTA_EXCEEDED';
  readonly UNKNOWN_BUILD_FAILURE: 'UNKNOWN_BUILD_FAILURE';
};

export interface BuildExecutionProgressEvent {
  status: string;
  percent: number;
  currentStepName: string;
  currentDisc: string;
  filesCopied: number;
  totalFiles: number;
  errors?: Array<{ file: string; error: string; code?: string }>;
  warning?: string;
  resumed?: boolean;
  skippedCount?: number;
  discs?: string[];
}

export interface BuildExecutionResult {
  success: boolean;
  status: string;
  buildId: string;
  totalFiles: number;
  filesCopied: number;
  discs: string[];
  errors: Array<{ file: string; error: string; code?: string }>;
  resumed?: boolean;
}

export interface ExecuteBuildParams {
  plan: any;
  outputPath: string;
  options?: any;
  sourceFolders?: string[];
  destinations?: Array<{ id: string; path: string; order?: number }>;
  projectId?: string | null;
  projectName?: string | null;
  onProgress?: (event: BuildExecutionProgressEvent) => void;
  onLog?: (logEvent: any) => void;
  shouldStop?: () => boolean;
  waitIfPaused?: () => Promise<boolean>;
}

export declare function executeBuild(params: ExecuteBuildParams): Promise<BuildExecutionResult>;
export declare function copyFileAtomically(source: string, destination: string): Promise<void>;
export declare function computeSha256(filePath: string): Promise<string>;
export declare function getStartDiscIndex(plan: any, options?: any, stateDiscStart?: number): number;
