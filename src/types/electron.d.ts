export {};

export interface AppLifecycleState {
  status: "initializing" | "ready" | "shutting_down" | "terminated";
  uptimeSec: number;
  pid: number;
  activeOperations: {
    scansCount: number;
    buildsCount: number;
    verificationsCount: number;
    duplicateAnalysisActive: boolean;
    inferencesCount: number;
    catalogServersCount: number;
  };
  jobCounts: {
    running: number;
    cancelling: number;
    completed: number;
    failed: number;
    cancelled: number;
    interrupted: number;
    total: number;
  };
  memory: {
    rss: number;
    heapTotal: number;
    heapUsed: number;
    external: number;
  };
  timestamp: string;
}


type DateSource = "modified" | "creation" | "exif";
type ScanStatus = "started" | "running" | "complete" | "canceled" | "error" | "paused";
type BuildStatus = "idle" | "started" | "running" | "complete" | "canceled" | "error" | "paused";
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

// MB50.03 — Source Discovery & Scan result contract.
interface ScanSourceRecord {
  sourceId: string | null;
  rootPath: string;
  displayName: string;
  status: "valid" | "error";
  errorCode?: string | null;
  error?: string | null;
  errors?: string[];
  fileCount: number;
  totalBytes: number;
  scanStatus: "complete" | "error";
}

interface ScanDateGroup {
  date: string;
  fileCount: number;
  totalBytes: number;
}

interface ScanStatistics {
  totalFiles: number;
  totalBytes: number;
  eligibleFiles: number;
  eligibleBytes: number;
  duplicateFiles: number;
  unknownDateFiles: number;
  unknownDateBytes: number;
  // MB50.04 — classification source counts; EXIF + filename + modified +
  // creation + unknown === totalFiles (each file counted exactly once).
  dateSourceCounts: {
    exif: number;
    filename: number;
    modified: number;
    creation: number;
    unknown: number;
  };
  // MB50.04 — files whose evidence set contained conflicting dates (audit flag;
  // the hierarchy still resolved them deterministically).
  conflictFiles: number;
}

interface ScanReconciliationCheck {
  name: string;
  expected: number | boolean;
  actual: number | boolean;
  ok: boolean;
}

interface ScanReconciliation {
  ok: boolean;
  checks: ScanReconciliationCheck[];
}

interface ScanDestinationRecord {
  destinationId: string | null;
  mediaId: string | null;
  rootPath: string;
  status: string;
  errorCode?: string | null;
  error?: string | null;
  capacity: number | null;
  freeSpace: number | null;
  safetyMargin: number;
  usableCapacity: number;
  order: number;
}

interface ScanCapacityPreview {
  totalProjectBytes: number;
  totalUsableCapacity: number;
  surplusBytes: number;
  deficitBytes: number;
  sufficient: boolean;
  insufficient: boolean;
  warning: string | null;
  authoritative: false;
}

// MB50.06 — deterministic, auditable capacity analysis.
interface CapacityAnalysisDestination {
  destinationId: string | null;
  order: number;
  ok: boolean;
  path?: string;
  totalBytes?: number;
  freeBytes?: number;
  reservedBytes?: number;
  safetyMarginPercent?: number;
  customSizeBytes?: number | null;
  usableCapacity?: number;
  status?: string;
  inspectedAt?: string;
  error?: string;
}

interface CapacityAnalysisAggregate {
  totalProjectBytes: number;
  totalSourceBytes?: number;
  plannedBytes?: number;
  eligibleBytes?: number;
  duplicateExcludedBytes?: number;
  totalUsableCapacity: number;
  surplusBytes: number;
  deficitBytes: number;
  aggregateStatus: string;
  distributionFeasible: null; // owned by MB50.07
  authoritative: false;
  warning: string | null;
}

interface CapacityLargeFileConditions {
  caseA_fileExceedsCustomSize: boolean;
  caseB_fileExceedsDestinationUsable: boolean;
  caseC_projectExceedsCurrentDestination: boolean;
  aggregateSufficient: boolean | null;
}

interface CapacityAnalysis {
  perDestination: CapacityAnalysisDestination[];
  aggregate: CapacityAnalysisAggregate;
  largeFileConditions: CapacityLargeFileConditions;
  analyzedAt: string;
  authoritative: false;
}

export interface ScanResult {
  complete: boolean;
  sources: ScanSourceRecord[];
  dates: ScanDateGroup[];
  statistics: ScanStatistics;
  reconciliation: ScanReconciliation;
  destinations: ScanDestinationRecord[];
  capacityPreview: ScanCapacityPreview | null;
  capacityAnalysis?: CapacityAnalysis | null;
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
  scanResult?: ScanResult | null;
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
  status: BuildStatus | "needs-new-destination" | "completed-with-exclusions" | "completed-with-errors";
  percent?: number;
  currentStepName?: string;
  currentDisc?: string;
  currentFile?: string;
  filesCopied?: number;
  filesArchived?: number;
  filesExcluded?: number;
  totalFiles?: number;
  bytesCopied?: number;
  totalBytes?: number;
  copySpeed?: string | null;
  bytesPerSec?: number | null;
  etaSeconds?: number | null;
  discs?: string[];
  error?: string;
  warning?: string;
  errors?: Array<{ file: string; error: string }>;
  task?: BuildTaskPayload;
  message?: string;
  destinationLimitReached?: boolean;
  destination?: Record<string, unknown> | null;
  needsNewDestination?: boolean;
  code?: string;
  largeFile?: Record<string, unknown> | null;
}

interface DestinationInspectResult {
  ok: boolean;
  error?: string;
  totalBytes?: number;
  freeBytes?: number;
  reservedBytes?: number;
  safeUsableBytes?: number;
  usableBytes?: number;
  customSizeBytes?: number | null;
  safetyMarginPercent?: number;
  fsType?: number;
  fsTypeLabel?: string;
  root?: string;
}

// MB50.02-A — Destination Manager registration record (physical identity +
// capacity + Custom Size + Safety Margin + usable capacity).
interface DestinationManagerRegistration {
  path: string;
  mediaId: string | null;
  identityReliability: string;
  volumeLabel: string | null;
  fsTypeLabel?: string | null;
  device?: number | null;
  totalBytes: number | null;
  freeBytes: number | null;
  reservedBytes: number | null;
  customSizeBytes: number | null;
  safetyMarginPercent: number;
  usableBytes: number;
  inspectedAt: string;
}

interface DestinationManagerInspectResult {
  ok: boolean;
  error?: string;
  stage?: string;
  registration?: DestinationManagerRegistration;
}

export interface ProjectTheme {
  preset?: string;
  name?: string;
  icon?: string;
  accent?: string;
  customIconDataUrl?: string;
  recentColors?: string[];
  favoriteColors?: string[];
}

// MB52/53 — project database registry + global search contracts.
export interface RegistryProjectEntry {
  projectId: string | null;
  projectName: string;
  indexPath: string;
  configPath?: string | null;
  canonicalIndexPath?: string | null;
  schemaVersion: number | null;
  projectStatus: string;
  sizeBytes: number | null;
  registeredAt: string;
  lastCheckedAt: string | null;
  availability: string;
  status?: string;
  discCount?: number;
  fileCount?: number;
  totalArchiveSizeBytes?: number;
  createdAt?: string | null;
  closedAt?: string | null;
  theme?: ProjectTheme | null;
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

export interface CleanupHistoryEntrySummary {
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

export interface CleanupHistoryCandidate {
  path: string;
  name: string;
  size: number;
  sha256?: string;
  result: string;
  reason: string | null;
}

export interface CleanupHistoryGroup {
  groupId: string;
  classification: string;
  keeper: { path: string; name: string; size: number; sha256?: string } | null;
  candidates: CleanupHistoryCandidate[];
}

export interface CleanupHistoryAuditRecord {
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

export interface CleanupHistoryEntry {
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
  type: string;
  extension: string;
}

export interface BuildHistoryEntryRecord {
  historyId?: string;
  folder?: string;
  folderName?: string;
  available?: boolean;
  availability?: 'AVAILABLE' | 'MISSING' | 'DESTINATION_UNAVAILABLE' | 'INACCESSIBLE';
  status: string;
  resumed?: boolean;
  verified?: 'HEALTHY' | 'ISSUES' | null;
  projectName?: string | null;
  projectId?: string | null;
  buildId?: string | null;
  outputPath?: string;
  createdAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  generatedAt?: string | null;
  durationMs?: number | null;
  totalFiles?: number | null;
  filesCopied?: number | null;
  totalBytes?: number | null;
  discCount?: number | null;
  discLabels?: string[];
  errors?: Array<{ file?: string; error?: string; code?: string }>;
  errorCount?: number;
  thumbnailsEnabled?: boolean | null;
  thumbnailQuality?: number | null;
  thumbnailCount?: number | null;
  duplicatesEnabled?: boolean | null;
  duplicateGroupsAffected?: number | null;
  sourceFolders?: string[] | null;
  destination?: string;
  destinations?: string[];
  destinationExists?: boolean;
  reportFile?: string | null;
  projectPath?: string | null;
  projectPathExists?: boolean;
  verificationFile?: string | null;
  verificationStatus?: string | null;
  verificationSummary?: {
    mode?: string | null;
    missingFiles?: number | null;
    unexpectedFiles?: number | null;
    temporaryFiles?: number | null;
    hashMismatches?: number | null;
    timestamp?: string | null;
  } | null;
  interrupted?: boolean;
  stateFilesCopied?: number | null;
  live?: boolean;
}

export interface LogFileInfo {
  name: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface ErrorHistoryRecord {
  errorId: string;
  timestamp: string;
  lastSeen?: string;
  severity: "WARN" | "ERROR" | "CRITICAL" | string;
  subsystem: "APPLICATION" | "LIFECYCLE" | "OPERATION" | "FILESYSTEM" | "PERSISTENCE" | "IPC" | "SECURITY" | "RENDERER" | "RECOVERY" | string;
  message: string;
  errorCode?: string | null;
  operationId?: string | null;
  details?: unknown;
  occurrences?: number;
}

export interface LogEntry {
  timestamp: string;
  level: string;
  subsystem?: string;
  operationId?: string | null;
  errorCode?: string | null;
  durationMs?: number | null;
  message: string;
}

export interface DiagnosticsSummary {
  initialized: boolean;
  logsDirectory: string | null;
  currentLevel: string;
  stats: {
    debugCount: number;
    infoCount: number;
    warnCount: number;
    errorCount: number;
    startTime: string;
  };
  logFiles: LogFileInfo[];
  recentEntries: LogEntry[];
  errorHistory?: ErrorHistoryRecord[];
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
      deleteManyCleanupItemsToWindows: (entryId: string, candidatePaths: string[]) => Promise<{ ok: boolean; status?: string; deletedCount?: number; failedCount?: number; results?: any[]; error?: string }>;
      listArchiveRecycleBin: () => Promise<{ ok: boolean; items: ArchiveRecycleBinItem[]; error?: string }>;
      restoreArchiveRecycleBinItems: (ids: string[]) => Promise<{ ok: boolean; status?: string; restoredCount: number; failedCount: number; results: any[]; error?: string }>;
      deleteArchiveRecycleBinItemsToWindows: (ids: string[]) => Promise<{ ok: boolean; status?: string; deletedCount: number; failedCount: number; results: any[]; error?: string }>;
      inspectArchiveRecycleBinItem: (id: string) => Promise<{ ok: boolean; state: string; reason?: string; error?: string }>;
      reconcileArchiveRecycleBin: () => Promise<{ ok: boolean; checkedCount?: number; reconciledCount: number; conflictCount: number; unresolvedCount?: number; reconciled?: any[]; conflicts?: any[]; unresolved?: any[]; error?: string }>;
      onArchiveBinReconciled?: (callback: (data: { ok: boolean; reconciledCount: number; conflictCount: number }) => void) => () => void;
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
      startScan: (paths: string[], options?: Partial<{ dateSource: DateSource; dateSources: DateSource[]; extractExif: boolean; imageHashMethods: ImageHashMethod[]; detectDuplicates: boolean; safetyMargin: number; destinations: Array<{ id: string; path: string; order: number }>; archiveProfile?: string; customSize?: number; customSizeUnit?: string; indexRootPath?: string; projectName?: string; analysisMode?: "fast" | "deep"; organizeBy?: string }>) => Promise<{ scanId: string; jobId?: string }>;
      cancelScan: (scanId: string) => Promise<{ ok: boolean }>;
      pauseScan: (scanId: string) => Promise<{ ok: boolean; error?: string }>;
      resumeScan: (scanId: string) => Promise<{ ok: boolean; error?: string }>;
      loadScanPage: (scanId: string, offset: number, limit: number) => Promise<{ files: ScanFile[]; total: number }>;
      scanHasData: (scanId: string) => Promise<{ ok: boolean; available: boolean }>;
      closeScan: (scanId: string) => Promise<{ ok: boolean }>;
      onScanProgress: (callback: (payload: ScanProgressPayload) => void) => () => void;
      startBuild: (planId: string | null, options: BuildStartOptions) => Promise<{ buildId: string; resumed?: boolean; skippedCount?: number }>;
      cancelBuild: (buildId: string) => Promise<{ ok: boolean }>;
      pauseBuild: (buildId: string) => Promise<{ ok: boolean }>;
      resumeBuild: (buildId: string) => Promise<{ ok: boolean }>;
      saveBuildProgress: (buildId: string) => Promise<{ ok: boolean }>;
      onBuildProgress: (callback: (payload: BuildProgressPayload) => void) => () => void;
      checkDiskSpace: (targetPath: string) => Promise<{ ok: boolean; availableBytes: number; error: string | null }>;
      inspectDestination: (targetPath: string, customSize?: number, customSizeUnit?: string, safetyMarginPercent?: number) => Promise<DestinationInspectResult>;
      inspectDestinationManager: (path: string, customSize?: number, customSizeUnit?: string, safetyMarginPercent?: number, projectId?: string | null) => Promise<DestinationManagerInspectResult>;
      indexMediaStatus: (indexPath: string, mediaId: string) => Promise<{ ok: boolean; status: string; media: Record<string, unknown> | null; actualMediaId: string | null; error?: string }>;
      indexLookupFile: (indexPath: string, sha256: string) => Promise<{ ok: boolean; found: Array<{ projectName: string | null; discLabel: string | null; mediaId: string | null; volumeLabel: string | null; fileName: string | null; location: string | null; accessible: boolean; mediaStatus: string }>; error?: string }>;
      registryList: () => Promise<{ ok: boolean; projects: RegistryProjectEntry[]; totalSizeBytes?: number; warningThresholdBytes?: number; error?: string }>;
      registryAdd: (dirPath: string) => Promise<{ ok: boolean; project?: RegistryProjectEntry; error?: string }>;
      registryRemove: (indexPath: string) => Promise<{ ok: boolean; error?: string }>;
      registrySetTheme?: (indexPath: string, theme: string) => Promise<{ ok: boolean; project?: RegistryProjectEntry; error?: string }>;
      onRegistryUpdated?: (callback: (data: { projectId?: string | null; projectName?: string; indexPath?: string; action?: string }) => void) => () => void;
      indexSearch: (indexPath: string, filters: ArchiveSearchFilters) => Promise<ArchiveSearchResponse>;
      searchGlobal: (filters: ArchiveSearchFilters) => Promise<GlobalSearchResponse>;
      indexOpen: (indexPath: string, sha256: string, verifyHash?: boolean, relPath?: string, location?: string) => Promise<{ ok: boolean; error?: string; offline?: { offline: boolean; fileName: string; mediaId: string | null; mediaName: string; discLabel: string | null; expectedLocation: string } }>;
      indexLog: (indexPath: string, event: { type: string; severity?: "info" | "warn" | "error"; message?: string; meta?: Record<string, unknown> }) => Promise<{ ok: boolean; error?: string }>;
      clipboardSetFiles: (sources: string[], action: "copy" | "cut") => Promise<{ ok: boolean; action?: string; count?: number; mechanism?: string; error?: string }>;
      clipboardGetFiles: () => Promise<{ ok: boolean; sources?: string[]; effect?: number; error?: string }>;
      clipboardWriteText?: (text: string) => Promise<{ ok: boolean; error?: string }>;
      clipboardClear?: () => Promise<{ ok: boolean; error?: string }>;
      openPath: (targetPath: string) => Promise<{ ok: boolean; error?: string }>;
      getLogPath: () => Promise<{ path: string | null }>;
      getLifecycleState: () => Promise<AppLifecycleState>;
      getDiagnosticsSummary: () => Promise<{ ok: boolean; summary?: DiagnosticsSummary; error?: string }>;
      setLogLevel: (level: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | string) => Promise<{ ok: boolean; currentLevel?: string; error?: string }>;
      openLogsFolder: () => Promise<{ ok: boolean; error?: string }>;
      clearLogs: () => Promise<{ success: boolean; count?: number; error?: string }>;
      exportDiagnostics: (appMetadata?: Record<string, unknown>) => Promise<{ ok: boolean; report?: Record<string, unknown>; error?: string }>;
      getErrorHistory: (filters?: { subsystem?: string; severity?: string; search?: string; limit?: number }) => Promise<{ ok: boolean; entries?: ErrorHistoryRecord[]; error?: string }>;
      clearErrorHistory: () => Promise<{ ok: boolean; error?: string }>;
      reportRendererError: (payload: { message: string; stack?: string; subsystem?: string }) => Promise<{ ok: boolean }>;
      listFolders: (dirPath: string) => Promise<{ ok: boolean; folders: string[]; error?: string }>;
      buildTargetStatus: (dirPath: string, projectId?: string) => Promise<{ ok: boolean; exists: boolean; isResumable: boolean; isCompleted: boolean; stateProjectId?: string | null; belongsToOtherProject?: boolean; progress?: { filesCopied: number; totalFiles: number | null; currentDisc: string } | null; error?: string }>;
      buildStateProbe: (dirPath: string | { path?: string; projectId?: string }, projectId?: string) => Promise<{ ok: boolean; exists: boolean; projectId?: string | null; discStartIndex?: number; completed?: boolean; outputPath?: string | null; progress?: { filesCopied: number; totalFiles: number | null } | null; plan?: any; destinations?: any[]; exhaustedDestinations?: string[]; statePath?: string; error?: string }>;
      buildPlan: (payload: BuildPlanPayload) => Promise<BuildPlanResult>;
      validatePreBuild: (payload: ValidatePreBuildPayload) => Promise<PreBuildValidationResult>;
      evaluateDestinationChange: (payload: { destination: any; projectId?: string | null; safetyMarginPercent?: number; customSizeBytes?: number | null; requiredBytes?: number }) => Promise<{ ok: boolean; status: string; code: string; usableBytes: number; freeBytes: number; totalBytes: number; mediaId: string | null; device?: number; error?: string; recommendation?: string }>;
      detectDestinationStateChanges: (payload: { destinations?: any[]; previousDestinations?: any[]; options?: any }) => Promise<{ hasChanges: boolean; requiresReplan: boolean; destinationStates: any[]; added: any[]; removed: any[]; invalidDestinations: any[] }>;
      replanUnwrittenWork: (payload: { plan: any; completedFiles?: any[]; destinations?: any[]; options?: any }) => Promise<any>;
      replaceDestination: (payload: { plan: any; oldDestinationId: string; newDestination: any; completedFiles?: any[]; allDestinations?: any[]; options?: any; projectId?: string | null }) => Promise<{ ok: boolean; status?: string; code?: string; error?: string; recommendation?: string; plan?: any; destinations?: any[] }>;
      getPersistedBuildState: (statePath: string) => Promise<{ ok: boolean; state?: any; error?: string; code?: string }>;
      evaluateResumeEligibility: (payload: any) => Promise<{ ok: boolean; result?: any; error?: string; code?: string }>;
      listResumableBuilds: (searchRoots: string[]) => Promise<{ ok: boolean; builds?: any[]; error?: string; code?: string }>;
      discardPersistedBuildState: (statePath: string) => Promise<{ ok: boolean; error?: string; code?: string }>;
      verifyPostBuild: (payload: any) => Promise<{ ok: boolean; result?: any; error?: string; code?: string }>;
      reconcileArchiveState: (payload: any) => Promise<{ ok: boolean; result?: any; error?: string; code?: string }>;
      syncPersistenceWithPhysicalState: (payload: any) => Promise<{ ok: boolean; result?: any; error?: string; code?: string }>;
      evaluateFinalClosureEligibility: (payload: any) => Promise<{ ok: boolean; result?: any; error?: string; code?: string }>;
      closeArchive: (payload: any) => Promise<{ ok: boolean; result?: any; error?: string; code?: string }>;
      runFinalAudit: (payload?: any) => Promise<{ ok: boolean; result?: any; error?: string; code?: string }>;
      evaluateFinalAudit: (payload?: any) => Promise<{ ok: boolean; result?: any; error?: string; code?: string }>;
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
      removeBuildHistoryRecord: (historyId: string) => Promise<{ ok: boolean; removed?: boolean; error?: string }>;
      clearBuildHistory: () => Promise<{ ok: boolean; error?: string }>;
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
    classification?: 'exact' | 'exact_visual' | 'near' | 'possible';
    confidence?: 'high' | 'medium' | 'low' | number;
    mediaType?: 'images' | 'videos' | 'documents' | 'pdf' | 'audio' | 'raw' | 'mixed' | 'other';
    similarity: number;
    matchReason?: string;
    sensitivity?: number;
    threshold?: number;
    signals?: {
      dctSimilarity?: number;
      dHashSimilarity?: number;
      combinedSimilarity?: number;
      qualityScore?: number;
      qualityPenalty?: number;
      signalAgreement?: 'strong' | 'moderate' | 'weak' | 'conflict';
      signalConflict?: boolean;
      geometryConsistency?: number;
      confidenceScore?: number;
      confidence?: 'high' | 'medium' | 'low';
      aspectRatioMatch?: boolean | number;
      aspectRatioScore?: number;
      bestOrientation?: number | string;
      bestOrientationLabel?: string;
      minPhashDist?: number;
      dhashDist?: number;
      sensitivity?: number;
      threshold?: number;
      sha256Match?: boolean;
    };
    files: Array<{ path: string; name: string; size: number; mtime?: number; sha256?: string; extension?: string; phash?: string; minPhashDist?: number; dhashDist?: number; bestOrientation?: number; aspectRatioMatch?: boolean }>;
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

interface ArchiveRecycleBinItem {
    id: string;
    fileName: string;
    originalPath: string;
    storagePath: string;
    size: number;
    sha256?: string | null;
    mtimeMs?: number;
    deletedAt: string;
    status: 'IN_BIN' | 'RESTORED' | 'SENT_TO_WINDOWS_BIN' | 'CONFLICT';
    restoredAt?: string | null;
    restoredPath?: string | null;
    sentToWindowsBinAt?: string | null;
    returnedFromWindowsBinAt?: string | null;
    reconciliationState?: 'RESTORED' | 'ALREADY_RESTORED' | 'CONFLICT' | 'BLOCKED' | 'FAILED' | null;
    reconciliationReason?: string | null;
    reconciliationSource?: string | null;
    operationId?: string | null;
    groupId?: string | null;
    keeperPath?: string | null;
    classification?: string;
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

export interface BuildPlanDestinationInput {
  id?: string;
  destinationId?: string;
  path?: string;
  destinationPath?: string;
  order?: number;
  usableCapacity?: number;
  usableBytes?: number;
  availableBytes?: number;
  status?: string;
}

export interface BuildPlanDestinationAllocation {
  destinationId: string;
  path: string;
  order: number;
  usableCapacity: number;
  plannedBytes: number;
  estimatedThumbnailBytes: number;
  projectedTotalBytes: number;
  remainingCapacity: number;
  filesCount: number;
  discs: string[];
  status: string;
}

export interface OversizedFileItem {
  name: string;
  path?: string;
  sizeBytes: number;
  formattedSize: string;
  discLabel: string;
  configuredCapacity?: number;
  formattedConfiguredCapacity?: string;
  requiredCapacity?: number;
  formattedRequiredCapacity?: string;
}

export interface BuildPlanConditions {
  caseA_oversizedFiles: Array<OversizedFileItem>;
  caseB_unfittableFiles: Array<{ name: string; sizeBytes: number; formattedSize: string; reason: string }>;
  caseC_multiDestination: boolean;
  aggregateStatus: "AGGREGATE_CAPACITY_SUFFICIENT" | "AGGREGATE_CAPACITY_INSUFFICIENT";
  distributionFeasible: boolean;
}

interface BuildPlanPayload {
  scanId: string;
  profileKey: string;
  profileSizeGb: number;
  sourceFolders?: string[];
  destinations?: BuildPlanDestinationInput[];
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
    destinations?: BuildPlanDestinationInput[];
  }>;
}

export interface BuildPlanDiscInfo {
  id: string;
  label: string;
  destinationId?: string;
  destinationPath?: string;
  filesCount: number;
  totalBytes: number;
  formattedSize: string;
  estimatedThumbnailBytes?: number;
  projectedTotalBytes?: number;
  allocationMode?: "NORMAL" | "OVERSIZED_SINGLE_FILE";
  configuredCapacity?: number;
  effectiveCapacity?: number;
  requiredCapacity?: number;
  warning?: boolean;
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
  oversizedFiles?: Array<OversizedFileItem>;
  destinations?: BuildPlanDestinationAllocation[];
  distributionFeasible?: boolean;
  conditions?: BuildPlanConditions;
  unallocatedFiles?: Array<{ name: string; sizeBytes: number; path?: string }>;
  unallocatedBytes?: number;
  discs: BuildPlanDiscInfo[];
  preview: unknown;
}

interface BuildStartOptions {
  outputPath: string;
  projectPath: string | null;
  statePath: string | null;
  plan?: BuildPlanResult;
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
  destinationId?: string;
  destinations?: BuildPlanDestinationInput[];
  destinationCapacity?: {
    safetyMarginPercent?: number;
  };
  exhaustedDestinations?: string[];
  sessionOnly?: boolean;
  persistenceEnabled?: boolean;
  isLightEdition?: boolean;
}

// MB50.08 — Pre-Build Validation & Conflict Resolution
export type PreBuildValidationSeverity = 'VALID' | 'WARNING' | 'BLOCKING';
export type PreBuildConflictCategory = 'source' | 'destination' | 'capacity' | 'file' | 'duplicate' | 'date' | 'plan';

export interface PreBuildConflict {
  category: PreBuildConflictCategory;
  severity: PreBuildValidationSeverity;
  code: string;
  message: string;
  target?: string;
  details?: Record<string, unknown>;
}

export interface PreBuildDestinationCapacityRevalidation {
  destinationId: string;
  path: string;
  order: number;
  totalBytes: number | null;
  freeBytes: number | null;
  usableBytes: number;
  plannedBytes: number;
  discs: string[];
  status: 'VALID' | 'INSUFFICIENT';
}

export interface PreBuildValidationResult {
  ok: boolean;
  valid: boolean;
  readyToBuild: boolean;
  severity: PreBuildValidationSeverity;
  summary: {
    totalConflicts: number;
    blockingCount: number;
    warningCount: number;
    informationalCount: number;
  };
  conflicts: PreBuildConflict[];
  revalidatedCapacity: {
    destinations: PreBuildDestinationCapacityRevalidation[];
    aggregatePlannedBytes: number;
    aggregateUsableBytes: number;
    aggregateSufficient: boolean;
  };
  recommendations: string[];
  validatedAt: string;
}

export interface ValidatePreBuildPayload {
  plan: unknown;
  sourceFolders?: string[];
  destinations?: BuildPlanDestinationInput[];
  projectId?: string | null;
  safetyMarginPercent?: number;
  customSizeBytes?: number | null;
  checkHashes?: boolean;
  duplicateGroups?: unknown[];
}

// MB50.11 — Persistence / Resume Architecture
export type BuildLifecycleStatus =
  | 'CREATED'
  | 'RUNNING'
  | 'PAUSED'
  | 'INTERRUPTED'
  | 'CANCELLED'
  | 'COMPLETED'
  | 'FAILED';

export type ResumeEvaluationStatus =
  | 'RESUME_READY'
  | 'RESUME_REQUIRES_REPLAN'
  | 'RESUME_BLOCKED'
  | 'RESUME_NOT_APPLICABLE';

export interface CompletedFilePersistenceRecord {
  sourcePath: string;
  destPath: string;
  sizeBytes: number;
  sha256?: string | null;
  discLabel: string;
  completedAt: number;
}

export interface CanonicalPersistedBuildState {
  schemaVersion: number;
  buildId: string;
  lifecycleStatus: BuildLifecycleStatus;
  outputPath: string;
  projectId: string | null;
  projectName: string | null;
  plan: any;
  sourceFingerprint: string | null;
  planFingerprint: string | null;
  destinations: any[];
  copied: string[];
  completedFiles: CompletedFilePersistenceRecord[];
  completedDiscs: string[];
  totalFiles: number;
  completedFilesCount: number;
  unwrittenFilesCount: number;
  completedBytes: number;
  errors: Array<{ file: string; error: string; timestamp?: string }>;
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
  status: ResumeEvaluationStatus;
  code: string;
  reason: string;
  state: CanonicalPersistedBuildState | null;
  verifiedCompletedCount?: number;
  invalidatedCount?: number;
  unwrittenFilesCount?: number;
  destinations?: any[];
  requiresReplan?: boolean;
  collisions?: Array<{ path: string; error: string }>;
  preBuildValidation?: PreBuildValidationResult;
}

// MB50.12 — Post-Build Physical Verification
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

// ── MB50.13 Reconciliation Engine Types ──

export type ReconciliationCode =
  | 'MATCH'
  | 'MISSING'
  | 'UNEXPECTED'
  | 'CONFLICT'
  | 'DUPLICATE'
  | 'STALE_ALLOCATION'
  | 'PERSISTENCE_MISMATCH'
  | 'PHYSICAL_MISMATCH'
  | 'DESTINATION_MISMATCH'
  | 'IDENTITY_MISMATCH'
  | 'INCOMPLETE'
  | 'UNSAFE_TO_RECONCILE'
  | 'DESTINATION_OWNERSHIP_CONFLICT'
  | 'DESTINATION_UNAVAILABLE'
  | 'PATH_TRAVERSAL_REJECTED'
  | 'FILE_COLLISION'
  | 'HASH_MISMATCH'
  | 'SIZE_MISMATCH'
  | 'PARTIAL_FILE'
  | 'DISC_FOLDER_MISSING';

export type ReconciliationStatus =
  | 'RECONCILED'
  | 'RECONCILED_WITH_WARNINGS'
  | 'INCOMPLETE'
  | 'REQUIRES_ACTION'
  | 'BLOCKED'
  | 'UNSAFE'
  | 'CANCELLED';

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

// MB50.14 Final .archive Closure
export type ClosureStatus =
  | 'ELIGIBLE'
  | 'CLOSED'
  | 'ALREADY_CLOSED'
  | 'BLOCKED'
  | 'UNSAFE'
  | 'INVALID_STATE';

export type ClosureCode =
  | 'INCOMPLETE_BUILD'
  | 'MISSING_FILE'
  | 'FILE_CONFLICT'
  | 'UNEXPECTED_FILE'
  | 'INCOMPLETE_PART'
  | 'PERSISTENCE_MISMATCH'
  | 'DESTINATION_UNAVAILABLE'
  | 'DESTINATION_IDENTITY_CHANGED'
  | 'DESTINATION_OWNERSHIP_CONFLICT'
  | 'PLAN_MISMATCH'
  | 'SOURCE_IDENTITY_MISMATCH'
  | 'ARCHIVE_IDENTITY_MISMATCH'
  | 'RECONCILIATION_REQUIRED'
  | 'RECONCILIATION_UNSAFE'
  | 'ARCHIVE_INDEX_INVALID'
  | 'ARCHIVE_ALREADY_CLOSED'
  | 'CLOSURE_STATE_INVALID'
  | 'PATH_TRAVERSAL_REJECTED'
  | 'POST_BUILD_VERIFICATION_REQUIRED'
  | 'POST_BUILD_VERIFICATION_FAILED'
  | 'CLOSURE_WRITE_FAILED'
  | 'CLOSURE_CONFIRMATION_FAILED';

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

export type AuditStatus = 'PASS' | 'PASS_WITH_WARNINGS' | 'BLOCKED' | 'CRITICAL_FAILURE';
export type AuditSeverity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type AuditDetermination = 'READY_FOR_MB50.17' | 'NOT_READY_FOR_MB50.17';

export interface AuditFinding {
  auditCode: string;
  severity: AuditSeverity;
  domain: string;
  status: AuditStatus;
  description: string;
  evidence: string[];
  affectedFiles: string[];
  recommendation: string;
}

export interface DomainAuditResult {
  domain: string;
  status: AuditStatus;
  findingsCount: number;
  checksPerformed: number;
}

export interface FinalAuditSummary {
  totalDomains: number;
  passedDomains: number;
  failedDomains: number;
  totalFindings: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  infoCount: number;
}

export interface FinalAuditReport {
  ok: boolean;
  status: AuditStatus;
  determination: AuditDetermination;
  summary: FinalAuditSummary;
  domainResults: Record<string, DomainAuditResult>;
  findings: AuditFinding[];
  auditedAt: string;
  durationMs: number;
}

export interface FinalAuditParams {
  repoRoot?: string;
  projectContext?: any;
  options?: {
    signal?: { cancelled: boolean };
    onProgress?: (event: { phase: string; progress: number }) => void;
  };
}

