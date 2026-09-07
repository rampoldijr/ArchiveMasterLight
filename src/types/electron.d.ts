export {};

type DateSource = "modified" | "creation" | "exif";
type ScanStatus = "started" | "running" | "complete" | "canceled" | "error";
type BuildStatus = "idle" | "running" | "complete" | "canceled" | "error";
type ImageHashMethod = "aHash" | "dHash" | "pHash";
type ScanPhase = "discovering" | "metadata" | "hashing" | "complete";

interface ImageHashRecord {
  aHash?: string;
  dHash?: string;
  pHash?: string;
}

interface ScanFile {
  id: number;
  name: string;
  type: string;
  size: string;
  sizeBytes?: number;
  date: string;
  createdAt?: string | null;
  modifiedAt?: string | null;
  disc: string;
  path: string;
  sha256?: string | null;
  dateSourceUsed?: DateSource | null;
  destPath?: string;
  imageHash?: ImageHashRecord;
}

interface ScanDuplicateFileSummary {
  name: string;
  path: string;
  size: string;
}

interface DuplicateGroupPayload {
  id: string;
  files: ScanDuplicateFileSummary[];
  kept: ScanDuplicateFileSummary;
  reason: "exact" | "similar";
  similarity?: number;
}

interface ScanProgressPayload {
  scanId: string;
  status: ScanStatus;
  phase?: ScanPhase;
  scanned?: number;
  directories?: number;
  filesCount?: number;
  total?: number;
  files?: ScanFile[];
  duplicateGroups?: DuplicateGroupPayload[];
  duplicateGroupCount?: number;
  duplicateFileCount?: number;
  error?: string;
}

interface BuildTaskPayload {
  stepName: string;
  discLabel?: string;
  fileName?: string;
  filesCopied?: number;
  totalFiles?: number;
}

interface BuildProgressPayload {
  buildId: string;
  status: BuildStatus | "needs-new-destination";
  percent?: number;
  currentStepName?: string;
  currentDisc?: string;
  currentFile?: string;
  filesCopied?: number;
  totalFiles?: number;
  etaSeconds?: number;
  discs?: string[];
  error?: string;
  warning?: string;
  errors?: Array<{ file: string; error: string }>;
  task?: BuildTaskPayload;
  message?: string;
  destinationLimitReached?: boolean;
  destination?: Record<string, unknown> | null;
}

interface DestinationInspectResult {
  ok: boolean;
  error?: string;
  totalBytes?: number;
  freeBytes?: number;
  reservedBytes?: number;
  safeUsableBytes?: number;
  safetyMarginPercent?: number;
  fsType?: number;
  fsTypeLabel?: string;
  root?: string;
}

// MB52/53 — project database registry + global search contracts.
export interface RegistryProjectEntry {
  projectId: string | null;
  projectName: string;
  indexPath: string;
  schemaVersion: number | null;
  projectStatus: string;
  sizeBytes: number | null;
  registeredAt: string;
  lastCheckedAt: string | null;
  availability: string;
  status?: string;
}

export interface ArchiveSearchFilters {
  query?: string;
  folder?: string;
  extension?: string;
  type?: string;
  discLabel?: string;
  mediaId?: string;
  destinationPath?: string;
  createdFrom?: string;
  createdTo?: string;
  modifiedFrom?: string;
  modifiedTo?: string;
  status?: string;
  projectName?: string;
}

export interface ArchiveSearchResult {
  indexPath: string | null;
  projectId: string | null;
  projectName: string;
  projectStatus: string;
  discNumber: number | null;
  discLabel: string | null;
  disc: { number: number | null; label: string; destinationPath: string | null } | null;
  media: { mediaId: string; root: string; volumeLabel: string | null; fsTypeLabel: string | null; identityReliability: string | null; discs: number[] | null } | null;
  file: { sha256: string | null; name: string; ext: string | null; type: string | null; sizeBytes: number | null; archivedRelPath: string; sourcePath: string | null; createdAt: string | null; modifiedAt: string | null; archivedAt: string | null };
  destinationPath: string | null;
  location: string | null;
  indexed: boolean;
  accessible: boolean;
  mediaStatus: string;
  registry?: { projectName: string; availability: string };
}

export interface ArchiveSearchResponse {
  ok: boolean;
  error?: string;
  meta?: Record<string, unknown>;
  results?: ArchiveSearchResult[];
  count?: number;
}

export interface GlobalSearchResponse {
  ok: boolean;
  error?: string;
  results?: ArchiveSearchResult[];
  projectErrors?: Array<{ projectName: string; indexPath: string; status: string; error?: string }>;
  count?: number;
}

export interface VerificationFinding {
  type: 'MISSING' | 'UNEXPECTED' | 'TEMPORARY' | 'SIZE_MISMATCH' | 'HASH_MISMATCH'
    | 'READ_ERROR' | 'ARTIFACT_MISSING' | 'DISC_FOLDER_MISSING' | 'NO_DISC_FOLDERS'
    | 'COUNT_MISMATCH' | 'REPORT_MISSING' | 'REPORT_INVALID' | 'EXPECTED_STATE_UNKNOWN'
    | 'ARCHIVE_ROOT_INVALID';
  disc?: string;
  path?: string;
  detail?: string;
}

export interface VerificationResult {
  cancelled?: boolean;
  schemaVersion: number;
  verificationVersion: string;
  projectName: string;
  archiveRoot: string;
  timestamp: string;
  mode: 'structure' | 'full';
  status: 'HEALTHY' | 'ISSUES' | 'CANCELLED';
  summary: {
    expectedFiles: number;
    actualFiles: number;
    missingFiles: number;
    unexpectedFiles: number;
    temporaryFiles: number;
    hashChecked: number;
    hashMismatches: number;
    readErrors: number;
  };
  findings: VerificationFinding[];
  discs: Array<{
    disc: string;
    status: 'HEALTHY' | 'ISSUES';
    expectedFiles: number | null;
    actualFiles: number;
    missing: number;
    unexpected: number;
    temporary: number;
  }>;
  durationMs: number;
  reportPath?: string | null;
}

export interface VerifyProgressPayload {
  id: string;
  phase: 'validating' | 'report' | 'structure' | 'compare' | 'hash' | 'done' | 'error';
  current?: string;
  checked?: number;
  total?: number;
  percent?: number;
  result?: VerificationResult;
  error?: string;
}

interface CleanupHistoryEntrySummary {
  id: string;
  timestamp: string;
  status: string;
  classificationPolicy: string;
  totalCandidates: number;
  movedCount: number;
  blockedCount: number;
  failedCount: number;
  recoverableBytes: number;
}

interface CleanupHistoryCandidate {
  path: string;
  name: string;
  size: number;
  sha256?: string;
  result: string;
  reason: string | null;
}

interface CleanupHistoryGroup {
  groupId: string;
  classification: string;
  keeper: { path: string; name: string; size: number; sha256?: string } | null;
  candidates: CleanupHistoryCandidate[];
}

interface CleanupHistoryAuditRecord {
  timestamp: string;
  operation: string;
  classification: string;
  keeper: string;
  candidate: string;
  originalPath?: string;
  size?: number;
  sha256?: string;
  result: string;
  reason?: string;
}

interface CleanupHistoryEntry {
  id: string;
  schemaVersion: number;
  timestamp: string;
  status: string;
  classificationPolicy: string;
  totalCandidates: number;
  movedCount: number;
  blockedCount: number;
  failedCount: number;
  recoverableBytes: number;
  groups: CleanupHistoryGroup[];
  auditRecords: CleanupHistoryAuditRecord[];
}

interface CleanupHistoryEntry {
  id: string;
  schemaVersion: number;
  timestamp: string;
  status: string;
  classificationPolicy: string;
  totalCandidates: number;
  movedCount: number;
  blockedCount: number;
  failedCount: number;
  recoverableBytes: number;
  groups: CleanupHistoryGroup[];
  auditRecords: CleanupHistoryAuditRecord[];
}

export interface BuildHistoryEntryRecord {
  folder: string;
  folderName: string;
  available: boolean;
  status: 'Completed' | 'Interrupted' | 'Failed' | 'In Progress' | 'Verified' | 'Issues' | 'Invalid report' | 'Unavailable';
  resumed: boolean;
  verified: 'HEALTHY' | 'ISSUES' | null;
  projectName: string | null;
  projectId: string | null;
  buildId: string | null;
  outputPath: string;
  startedAt: string | null;
  generatedAt: string | null;
  totalFiles: number | null;
  filesCopied: number | null;
  discCount: number | null;
  discLabels: string[];
  errors: Array<{ file: string; error: string }>;
  errorCount: number;
  thumbnailsEnabled: boolean | null;
  thumbnailQuality: number | null;
  thumbnailCount: number | null;
  duplicatesEnabled: boolean | null;
  duplicateGroupsAffected: number | null;
  sourceFolders: string[] | null;
  destination: string;
  destinationExists: boolean;
  reportFile: string | null;
  projectPath: string | null;
  projectPathExists: boolean;
  verificationFile: string | null;
  verificationStatus: 'HEALTHY' | 'ISSUES' | null;
  verificationSummary: {
    mode: string | null;
    missingFiles: number | null;
    unexpectedFiles: number | null;
    temporaryFiles: number | null;
    hashMismatches: number | null;
    timestamp: string | null;
  } | null;
  interrupted: boolean;
  stateFilesCopied: number | null;
  live: boolean;
}

interface CatalogViewerFile {
  name: string;
  relPath: string;
  absolutePath: string;
  size: number;
  sizeFormatted: string;
  modifiedAt: string;
  extension: string;
  fileType: string;
  capabilities: CatalogViewerCapabilities;
}

interface CatalogViewerCapabilities {
  catalogable: boolean;
  previewable: boolean;
  thumbnailable: boolean;
  heicPreview: boolean;
  openable: boolean;
  type: string;
  extension: string;
}

declare global {
  interface Window {
    archiveMaster?: {
      ping: () => Promise<{ ok: boolean; timestamp: number }>;
      getVersion: () => Promise<string>;
      detectOllama: () => Promise<OllamaDetectionReport>;
      discoverOllamaModels: () => Promise<LocalModelDiscoveryResult>;
      ollamaInfer: (payload: { requestId: string; model: string; prompt: string }) => Promise<OllamaInferenceResult>;
      cancelOllamaInfer: (requestId: string) => Promise<{ ok: boolean }>;
      openDirectoryDialog: () => Promise<{ canceled: boolean; path: string | null }>;
      openDirectoriesDialog: () => Promise<{ canceled: boolean; paths: string[] }>;
      openProjectDialog: () => Promise<{ canceled: boolean; filePath: string | null }>;
      saveProjectDialog: (payload?: { defaultFileName?: string }) => Promise<{ canceled: boolean; filePath: string | null }>;
      readProjectFile: (filePath: string) => Promise<{ text: string }>;
      writeProjectFile: (filePath: string, text: string) => Promise<{ ok: boolean }>;
      validateCleanup: (payload: unknown) => Promise<{ ok: boolean; results?: Array<{ path: string; status: string; reason?: string | null }>; error?: string }>;
      executeCleanup: (payload: unknown) => Promise<{ status: string; groupsProcessed: number; groupsBlocked: number; filesMoved: number; filesFailed: number; filesBlocked: number; bytesRecovered: number; results: Array<{ path: string; status: string; reason?: string; recycleBin?: RecycleBinMetadata }>; audit?: CleanupHistoryAuditRecord[]; error?: string }>;
      listCleanupHistory: () => Promise<{ ok: boolean; entries: CleanupHistoryEntrySummary[]; error?: string }>;
      getCleanupHistoryEntry: (id: string) => Promise<{ ok: boolean; entry: CleanupHistoryEntry | null; error?: string }>;
      clearCleanupHistory: () => Promise<{ ok: boolean; error?: string }>;
      getRecoveryStatus: (entryId: string, candidatePath: string) => Promise<{ ok: boolean; error?: string } & RecoveryStatusResult>;
      validateRecovery: (entryId: string, candidatePath: string) => Promise<{ ok: boolean; error?: string } & RecoveryStatusResult>;
      restoreCleanupItem: (entryId: string, candidatePath: string) => Promise<{ ok: boolean; error?: string } & CleanupRecoveryEvent>;
      restoreManyCleanupItems: (entryId: string, candidatePaths: string[]) => Promise<{ ok: boolean; error?: string } & { status: string; results: CleanupRecoveryEvent[]; restoredCount: number; blockedCount: number; failedCount: number; cancelledCount: number }>;
      readSettingsFile: () => Promise<Record<string, unknown> | null>;
      writeSettingsFile: (settings: Record<string, unknown>) => Promise<{ ok: boolean }>;
      readRecentProjects: () => Promise<string[]>;
      listIgnoreList: () => Promise<{ ok: boolean; list: string[]; error?: string }>;
      addToIgnoreList: (paths: string[]) => Promise<{ ok: boolean; added: string[]; skipped: Array<{ path: string; reason: string }>; list: string[]; changed: boolean; error?: string }>;
      moveMarkedTo: (sources: string[], destDir: string) => Promise<{ ok: boolean; results: Array<{ path: string; dest?: string; status: string; reason?: string; error?: string }>; summary: { succeeded: number; conflicts: number; failed: number }; destDir: string; error?: string }>;
      copyMarkedTo: (sources: string[], destDir: string) => Promise<{ ok: boolean; results: Array<{ path: string; dest?: string; status: string; reason?: string; error?: string }>; summary: { succeeded: number; conflicts: number; failed: number }; destDir: string; error?: string }>;
      listJobs: () => Promise<{ ok: boolean; jobs: Array<{ id: string; type: string; status: 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled' | 'interrupted' | string; createdAt: number; updatedAt: number; phase: string | null; counters: Record<string, number | undefined>; error: string | null; hasResult: boolean; resultAvailable: boolean; meta: Record<string, unknown> }>; error?: string }>;
      getJob: (id: string) => Promise<{ ok: boolean; job?: { id: string; type: string; status: string; createdAt: number; updatedAt: number; phase: string | null; counters: Record<string, number | undefined>; error: string | null; hasResult: boolean; resultAvailable?: boolean; meta: Record<string, unknown>; result?: unknown | null } | null; error?: string }>;
      listScanHistory: () => Promise<{ ok: boolean; entries: Array<{ id: string; type: string; status: string; startedAt: number; finishedAt?: number; counters?: Record<string, number | undefined>; error?: string; meta?: Record<string, unknown> }>; error?: string }>;
      clearScanHistory: () => Promise<{ ok: boolean; error?: string }>;
      validateDirectory: (dirPath: string, mode: "read" | "write") => Promise<{ ok: boolean; exists: boolean; readable: boolean; writable: boolean; error: string | null }>;
      startScan: (paths: string[], options?: Partial<{ dateSource: DateSource; dateSources: DateSource[]; extractExif: boolean; imageHashMethods: ImageHashMethod[]; detectDuplicates: boolean }>) => Promise<{ scanId: string; jobId?: string }>;
      cancelScan: (scanId: string) => Promise<{ ok: boolean }>;
      loadScanPage: (scanId: string, offset: number, limit: number) => Promise<{ files: ScanFile[]; total: number }>;
      scanHasData: (scanId: string) => Promise<{ ok: boolean; available: boolean }>;
      closeScan: (scanId: string) => Promise<{ ok: boolean }>;
      onScanProgress: (callback: (payload: ScanProgressPayload) => void) => () => void;
      startBuild: (planId: string, options: BuildStartOptions) => Promise<{ buildId: string; resumed?: boolean; skippedCount?: number }>;
      cancelBuild: (buildId: string) => Promise<{ ok: boolean }>;
      pauseBuild: (buildId: string) => Promise<{ ok: boolean }>;
      resumeBuild: (buildId: string) => Promise<{ ok: boolean }>;
      saveBuildProgress: (buildId: string) => Promise<{ ok: boolean }>;
      onBuildProgress: (callback: (payload: BuildProgressPayload) => void) => () => void;
      checkDiskSpace: (targetPath: string) => Promise<{ ok: boolean; availableBytes: number; error: string | null }>;
      inspectDestination: (targetPath: string) => Promise<DestinationInspectResult>;
      indexMediaStatus: (indexPath: string, mediaId: string) => Promise<{ ok: boolean; status: string; media: Record<string, unknown> | null; actualMediaId: string | null; error?: string }>;
      indexLookupFile: (indexPath: string, sha256: string) => Promise<{ ok: boolean; found: Array<{ projectName: string | null; discLabel: string | null; mediaId: string | null; volumeLabel: string | null; fileName: string | null; location: string | null; accessible: boolean; mediaStatus: string }>; error?: string }>;
      registryList: () => Promise<{ ok: boolean; projects: RegistryProjectEntry[]; totalSizeBytes?: number; warningThresholdBytes?: number; error?: string }>;
      registryAdd: (dirPath: string) => Promise<{ ok: boolean; project?: RegistryProjectEntry; error?: string }>;
      registryRemove: (indexPath: string) => Promise<{ ok: boolean; error?: string }>;
      indexSearch: (indexPath: string, filters: ArchiveSearchFilters) => Promise<ArchiveSearchResponse>;
      searchGlobal: (filters: ArchiveSearchFilters) => Promise<GlobalSearchResponse>;
      indexOpen: (indexPath: string, sha256: string, verifyHash?: boolean) => Promise<{ ok: boolean; error?: string; offline?: { offline: boolean; fileName: string; mediaId: string | null; mediaName: string; discLabel: string | null; expectedLocation: string } }>;
      indexLog: (indexPath: string, event: { type: string; severity?: "info" | "warn" | "error"; message?: string; meta?: Record<string, unknown> }) => Promise<{ ok: boolean; error?: string }>;
      clipboardSetFiles: (sources: string[], action: "copy" | "cut") => Promise<{ ok: boolean; action?: string; count?: number; mechanism?: string; error?: string }>;
      clipboardGetFiles: () => Promise<{ ok: boolean; sources?: string[]; effect?: number; error?: string }>;
      openPath: (targetPath: string) => Promise<{ ok: boolean; error?: string }>;
      getLogPath: () => Promise<{ path: string | null }>;
      listFolders: (dirPath: string) => Promise<{ ok: boolean; folders: string[]; error?: string }>;
      buildTargetStatus: (dirPath: string, projectId?: string) => Promise<{ ok: boolean; exists: boolean; isResumable: boolean; isCompleted: boolean; stateProjectId?: string | null; belongsToOtherProject?: boolean; progress?: { filesCopied: number; totalFiles: number | null; currentDisc: string } | null; error?: string }>;
      buildStateProbe: (dirPath: string) => Promise<{ ok: boolean; exists: boolean; projectId?: string | null; discStartIndex?: number; completed?: boolean; outputPath?: string | null; progress?: { filesCopied: number; totalFiles: number | null } | null; error?: string }>;
      buildPlan: (payload: BuildPlanPayload) => Promise<BuildPlanResult>;
      startCatalogServer: (rootPath: string) => Promise<{ ok: boolean; url: string | null; error?: string }>;
      stopCatalogServer: (rootPath: string) => Promise<{ ok: boolean }>;
      openCatalog: (rootPath: string, rel?: string) => Promise<{ ok: boolean; url?: string; error?: string }>;
      listDirectory: (dirPath: string) => Promise<{ ok: boolean; path?: string; parent?: string | null; entries?: FileSystemEntry[]; error?: string }>;
      getFileInfo: (filePath: string) => Promise<{ ok: boolean; entry?: FileSystemEntry; error?: string }>;
      getLocations: () => Promise<{ ok: boolean; locations: FileLocation[]; volumes: FileVolume[] }>;
      getBreadcrumbs: (dirPath: string) => Promise<{ ok: boolean; breadcrumbs: BreadcrumbItem[] }>;
      getParentPath: (dirPath: string) => Promise<{ ok: boolean; parentPath: string | null }>;
      discoverProjects: () => Promise<{ ok: boolean; projects: DiscoveredProject[]; error?: string }>;
      deleteItems: (paths: string[]) => Promise<{ ok: boolean; deleted: string[]; errors: Array<{ path: string; error: string }> }>;
      renameItem: (itemPath: string, newName: string) => Promise<{ ok: boolean; newPath?: string; error?: string }>;
      createFolder: (parentDir: string) => Promise<{ ok: boolean; path?: string; name?: string; error?: string }>;
      copyItems: (sources: string[], destDir: string) => Promise<{ ok: boolean; copied: string[]; errors: Array<{ path: string; error: string }> }>;
      moveItems: (sources: string[], destDir: string) => Promise<{ ok: boolean; moved: string[]; errors: Array<{ path: string; error: string }> }>;
      getThumbnail: (filePath: string, size?: string) => Promise<{ ok: boolean; dataUrl: string }>;
      searchFiles: (rootPath: string, query: string) => Promise<{ ok: boolean; results: FileSystemEntry[]; error?: string }>;
      getFileMetadata: (filePath: string) => Promise<MetadataResult>;
      analyzeDuplicates: (rootPath: string, type?: 'exact' | 'similar' | 'all') => Promise<{ ok: boolean; groups: DuplicateGroup[]; totalFiles?: number; errors?: Array<{ path: string; error: string }>; error?: string }>;
      readTextFile: (filePath: string) => Promise<{ ok: boolean; content?: string; error?: string }>;
      getFileDataUrl: (filePath: string) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
      getWicPreview: (filePath: string, opts?: { width?: number; height?: number; quality?: number }) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
      onDuplicateProgress: (callback: (data: { phase: string; current?: number; total?: number; groups?: number; errors?: number; candidates?: number; skipped?: number }) => void) => () => void;
      verifyArchive: (archiveRoot: string, mode?: 'structure' | 'full') => Promise<{ ok: boolean; id?: string; error?: string }>;
      cancelArchiveVerification: () => Promise<{ ok: boolean }>;
      onVerifyProgress: (callback: (data: VerifyProgressPayload) => void) => () => void;
      listBuildHistory: (roots: string[]) => Promise<{ ok: boolean; entries: BuildHistoryEntryRecord[]; error?: string }>;
      listCatalogs: (archiveRoot: string) => Promise<{ ok: boolean; discs: string[]; master: string | null; error?: string }>;
      loadCatalogFiles: (archiveRoot: string, discLabel: string) => Promise<{ ok: boolean; files: CatalogViewerFile[]; error?: string }>;
      getCatalogPreview: (archiveRoot: string, relPath: string, opts?: { width?: number; height?: number; quality?: number }) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
      openCatalogFile: (archiveRoot: string, relPath: string) => Promise<{ ok: boolean; error?: string }>;
      deleteCatalogFile: (archiveRoot: string, relPath: string) => Promise<{ ok: boolean; error?: string }>;
      renameCatalogFile: (archiveRoot: string, relPath: string, newName: string) => Promise<{ ok: boolean; newRelPath?: string; error?: string }>;
      moveCatalogFile: (archiveRoot: string, relPath: string, destDisc: string) => Promise<{ ok: boolean; newRelPath?: string; error?: string }>;
      openSourceFolder: (archiveRoot: string, relPath: string) => Promise<{ ok: boolean; error?: string }>;
      getCatalogCapabilities: (file: { name: string; extension: string; type: string; detectedFormat?: string }) => Promise<{ ok: boolean; capabilities: CatalogViewerCapabilities }>;
    };
  }

  interface FileSystemEntry {
    name: string;
    path: string;
    kind: 'file' | 'folder';
    size: number;
    sizeFormatted: string;
    modifiedAt: string;
    createdAt: string | null;
    extension: string;
    fileType: string;
  }

  interface FileLocation {
    id: string;
    name: string;
    path: string;
    icon: string;
  }

  interface FileVolume {
    id: string;
    name: string;
    path: string;
    type: string;
    freeBytes: number | null;
    totalBytes: number | null;
  }

  interface DuplicateGroup {
    id: string;
    type: 'exact' | 'similar';
    classification?: 'exact' | 'near' | 'possible';
    confidence?: number;
    mediaType?: 'images' | 'videos' | 'documents' | 'pdf' | 'audio' | 'raw' | 'mixed' | 'other';
    similarity: number;
    files: Array<{ path: string; name: string; size: number; mtime?: number; sha256?: string; extension?: string; phash?: string }>;
    totalSize: number;
    potentialSavings: number;
    recommendedIdx: number;
  }

  interface BreadcrumbItem {
    name: string;
    path: string;
  }

  interface MetadataResult {
    ok: boolean;
    path?: string;
    name?: string;
    parent?: string;
    extension?: string;
    fileType?: string;
    kind?: string;
    size?: number;
    sizeFormatted?: string;
    createdAt?: string | null;
    modifiedAt?: string;
    accessedAt?: string;
    image?: {
      available: boolean;
      width?: number | null;
      height?: number | null;
      format?: string | null;
      space?: string | null;
      depth?: string | null;
      hasAlpha?: boolean | null;
      orientation?: number | null;
    };
    exif?: {
      camera?: { make?: string | null; model?: string | null; lens?: string | null };
      date?: string | null;
      iso?: number | null;
      exposure?: string | null;
      aperture?: number | null;
      focal?: string | null;
      flash?: string | null;
      hasGps?: boolean;
    } | null;
    error?: string;
  }

  interface DiscoveredProject {
    name: string;
    path: string;
    buildDate: string | null;
    discCount: number;
    totalFiles: number;
    totalSize: number;
    sizeFormatted: string;
    hasBuildReport: boolean;
    hasState: boolean;
    hasLabels: boolean;
    discs: Array<{ name: string; fileCount: number; totalSize: number; sizeFormatted: string }>;
  }

  interface OllamaModelInfo {
    name: string;
    digest: string | null;
    size: number | null;
    modifiedAt: string | null;
  }

  interface OllamaDetectionReport {
    checkedAt: string;
    available: boolean;
    installed: boolean | null;
    version: string | null;
    endpoint: string | null;
    endpointsProbed: string[];
    httpStatus: number | null;
    latencyMs: number | null;
    models: OllamaModelInfo[];
    modelCount: number;
    modelsAvailable: boolean;
    health: 'healthy' | 'degraded' | 'unavailable';
    message: string;
    error: string | null;
  }

  type CapabilityStatus = 'verified' | 'unsupported' | 'unknown';

  type LocalModelAvailability = 'available' | 'unavailable' | 'unknown';

  interface LocalModelCapabilities {
    text: CapabilityStatus;
    vision: CapabilityStatus;
    embedding: CapabilityStatus;
    toolUse: CapabilityStatus;
  }

  interface LocalModelInfo {
    name: string;
    model: string | null;
    size: number | null;
    digest: string | null;
    modifiedAt: string | null;
    family: string | null;
    parameterSize: string | null;
    quantizationLevel: string | null;
    capabilities: LocalModelCapabilities;
    availability: LocalModelAvailability;
    source: 'ollama';
  }

  interface LocalModelDiscoveryResult {
    ok: boolean;
    available: boolean;
    installed: boolean | null;
    version: string | null;
    endpoint: string | null;
    models: LocalModelInfo[];
    modelCount: number;
    metadataComplete: boolean;
    health: 'healthy' | 'degraded' | 'unavailable';
    message: string;
    error: string | null;
    checkedAt: string;
  }

  interface OllamaInferenceResult {
    ok: boolean;
    text: string | null;
    error?: string;
  }

interface RecycleBinMetadata {
    status: 'resolved' | 'unresolved' | 'not_available';
    iPath: string | null;
    rPath: string | null;
    deletedAt: string | null;
    volume: string | null;
    size: number | null;
    reason?: string | null;
  }

  interface CleanupHistoryEntrySummary {
    id: string;
    timestamp: string;
    status: string;
    classificationPolicy: string;
    totalCandidates: number;
    movedCount: number;
    blockedCount: number;
    failedCount: number;
    recoverableBytes: number;
    recovery?: {
      movedCount: number;
      restoredCount: number;
      remainingCount: number;
      blockedFailedCount: number;
      attempts: number;
    };
  }

  interface CleanupHistoryCandidate {
    path: string;
    name: string;
    size: number;
    sha256?: string;
    result: string;
    reason: string | null;
    recycleBin?: RecycleBinMetadata;
  }

  interface CleanupHistoryGroup {
    groupId: string;
    classification: string;
    keeper: { path: string; name: string; size: number; sha256?: string } | null;
    candidates: CleanupHistoryCandidate[];
  }

  interface CleanupHistoryAuditRecord {
    timestamp: string;
    operation: string;
    classification: string;
    keeper: string;
    candidate: string;
    originalPath?: string;
    size?: number;
    sha256?: string;
    result: string;
    reason?: string;
    recycleBin?: RecycleBinMetadata;
  }

interface CleanupRecoveryEvent {
    cleanupId: string;
    candidatePath: string;
    status: string;
    restoredPath: string | null;
    timestamp: string;
    sha256verified: boolean | null;
    reason: string | null;
    sourceCleaned?: boolean | null;
    binCleanupError?: string | null;
    persistenceError?: string;
  }

  interface RecoveryStatusResult {
    state: string;
    reason?: string | null;
    candidatePath?: string;
    target?: string;
    sha256verified?: boolean | null;
    source?: { iPath: string | null; rPath: string; deletedAt: string | null; volume: string | null } | null;
  }

  interface CleanupHistoryEntry {
    id: string;
    schemaVersion: number;
    timestamp: string;
    status: string;
    classificationPolicy: string;
    roots?: string[];
    totalCandidates: number;
    movedCount: number;
    blockedCount: number;
    failedCount: number;
    recoverableBytes: number;
    groups: CleanupHistoryGroup[];
    auditRecords: CleanupHistoryAuditRecord[];
    recoveryEvents?: CleanupRecoveryEvent[];
  }
}

interface BuildPlanPayload {
  scanId: string;
  profileKey: string;
  profileSizeGb: number;
  sourceFolders?: string[];
  options?: Partial<{
    organizeBy: string;
    customExtensions: string[];
    dateSources: DateSource[];
    neverSplitDay: boolean;
    safetyMargin: number;
    generateThumbnails?: boolean;
    thumbnailQuality?: number;
    customSize: number;
    customSizeUnit: string;
    hashingMethod: "aHash" | "dHash" | "pHash";
    dedupeImages: boolean;
    includeHidden: boolean;
    discStartIndex: number;
  }>;
}

export interface BuildPlanDiscInfo {
  id: string;
  label: string;
  filesCount: number;
  totalBytes: number;
  formattedSize: string;
  estimatedThumbnailBytes?: number;
  projectedTotalBytes?: number;
}

export interface BuildPlanResult {
  planId: string;
  profileLabel: string;
  rawCapacityGb: number;
  effectiveCapacityGb: number;
  effectiveCapacityBytes: number;
  generateThumbnails: boolean;
  thumbnailQuality: number;
  estimatedThumbnailBytes: number;
  projectedTotalBytes: number;
  totalFiles: number;
  totalBytes: number;
  formattedTotalSize: string;
  duplicateCount: number;
  excludedCount: number;
  oversizedFiles?: { name: string; sizeBytes: number; formattedSize: string; discLabel: string }[];
  discs: BuildPlanDiscInfo[];
  preview: unknown;
}

interface BuildStartOptions {
  outputPath: string;
  projectPath: string | null;
  statePath: string | null;
  verifyAfterCopy: boolean;
  generateCatalog: boolean;
  generateLabels: boolean;
  includeExifInCatalog?: boolean;
  generateThumbnails?: boolean;
  thumbnailQuality?: number;
  sourceFolders: string[];
  projectId?: string;
  projectName?: string;
  forceFresh?: boolean;
  parallelCopies?: number;
  createdAt?: string;
  discStartIndex?: number;
  continuationStatePath?: string;
  indexRootPath?: string;
  indexDisc1Path?: string;
}
