export type ArchiveProfile = "dvd-4.7" | "dvd-8.5" | "bluray-25" | "bluray-50" | "mdisc-25" | "mdisc-50" | "mdisc-100" | "custom";
export type OrganizeBy = "original" | "year" | "year-month" | "year-month-day" | "extension" | "custom-extensions" | "category" | "category-year";
export type DateSource = "exif" | "creation" | "modified";
export type CustomSizeUnit = "GB" | "MB" | "TB";
export type DuplicateAction = "skip" | "flag" | "rename-copy";

// MB50.02-A — Destination Manager model.
export type DestinationStatus = "configured" | "validated" | "active" | "full" | "unavailable" | "removed" | "completed" | "exhausted";

export interface DestinationConfig {
  id: string;
  path: string;
  order: number;
  status?: DestinationStatus;
  // MB50.02-C — single source of truth: Archive Configuration is the ONLY
  // user-configurable Safety Margin (and Custom Size). A destination carries no
  // independent Safety Margin / Custom Size configuration here. These snapshot
  // fields are internal, last-known verified capacity/identity information only
  // (refreshed on registration/revalidation); the canonical record lives in the
  // `.archive` destinations section.
  mediaId?: string;
  identityReliability?: string;
  totalBytes?: number;
  freeBytes?: number;
  usableBytes?: number;
  inspectedAt?: string;
}

export type DuplicateDecisionAction = "deleted" | "kept" | "keep-both" | "skipped" | "marked-not-duplicate";

export interface DuplicateDecisionRecord {
  id: string;
  timestamp: string;
  action: DuplicateDecisionAction;
  files: string[];
  reason?: string;
}

export interface DuplicateKeeperRecord {
  groupKey: string;
  keeperPath: string;
  timestamp: string;
}

export interface BuildHistoryEntry {
  id: string;
  timestamp: string;
  event: "project-created" | "scan-performed" | "duplicates-identified" | "duplicates-resolved" | "disc-generated" | "build-completed" | "catalog-generated" | "catalog-file-deleted" | "source-folder-added" | "project-resumed";
  details?: Record<string, unknown>;
}

export interface DuplicateSettings {
  enabled: boolean;
  methods: {
    exactHash: boolean;
    aHash: boolean;
    dHash: boolean;
    pHash: boolean;
  };
  similarityThreshold: number; // 0-100, where 100 means identical hash
  action: DuplicateAction;
}

export interface ProjectRules {
  neverSplitDay: boolean;
  detectDuplicates: boolean;
  includeExifInCatalog: boolean;
  generateCatalog: boolean;
  generateLabels: boolean;
  verifyAfterCopy: boolean;
}

export interface ProjectLogEntry {
  id?: number | string;
  level: "info" | "success" | "warn" | "error";
  message: string;
  time: string;
  /** Canonical event instant (epoch ms). Optional/backward-compatible for new entries. */
  ts?: number;
}

export interface ArchiveProjectV3 {
  schemaVersion: 3;
  version: string;
  projectId: string;
  createdAt: string;
  updatedAt: string;

  projectName: string;
  sourceFolders: string[];
  destFolder: string;
  // MB50.02-A — ordered destination registry (user-editable: paths, order,
  // per-destination Custom Size / Safety Margin). Backward compatible with the
  // legacy single `destFolder` (destinations[0] is derived from it when absent).
  destinations?: DestinationConfig[];
  archiveProfile: ArchiveProfile;
  customSize: number;
  customSizeUnit: CustomSizeUnit;
  safetyMargin: number;
  generateThumbnails: boolean;
  thumbnailQuality: number;
  organizeBy: OrganizeBy;
  dateSource: DateSource;
  dateSources: DateSource[];
  customExtensions: string[];
  // File Types mode: false = All Files (catalog everything), true = Custom Extensions (filter)
  useCustomExtensions: boolean;
  analysisMode?: "fast" | "deep";
  rules: ProjectRules;
  duplicateSettings: DuplicateSettings;

  generatedDiscs: string[];
    duplicateDecisions: DuplicateDecisionRecord[];
  duplicateExceptions: string[];
  duplicateKeepers?: DuplicateKeeperRecord[];
  buildHistory: BuildHistoryEntry[];
  // MB50 — last build output folder (multi-media continuation across restart).
  lastBuildOutputPath?: string;
  exhaustedDestinations?: string[];
  logs?: ProjectLogEntry[];
}

export type ArchiveProject = ArchiveProjectV3;

const PROFILE_SET = new Set<ArchiveProfile>([
  "dvd-4.7",
  "dvd-8.5",
  "bluray-25",
  "bluray-50",
  "mdisc-25",
  "mdisc-50",
  "mdisc-100",
  "custom",
]);

const ORGANIZE_SET = new Set<OrganizeBy>([
  "original",
  "year",
  "year-month",
  "year-month-day",
  "extension",
  "custom-extensions",
  "category",
  "category-year",
]);

const DATE_SET = new Set<DateSource>(["exif", "creation", "modified"]);
const SIZE_UNIT_SET = new Set<CustomSizeUnit>(["GB", "MB", "TB"]);
const DUPLICATE_ACTION_SET = new Set<DuplicateAction>(["skip", "flag", "rename-copy"]);

const DEFAULT_DUPLICATE_SETTINGS: DuplicateSettings = {
  enabled: false,
  methods: {
    exactHash: true,
    aHash: true,
    dHash: true,
    pHash: false,
  },
  similarityThreshold: 95,
  action: "skip",
};

const DEFAULT_RULES: ProjectRules = {
  neverSplitDay: true,
  detectDuplicates: false,
  includeExifInCatalog: true,
  generateCatalog: true,
  generateLabels: true,
  verifyAfterCopy: true,
};

export const DEFAULT_PROJECT: ArchiveProjectV3 = {
  schemaVersion: 3,
  version: "2.3.0",
  projectId: "",
  createdAt: "",
  updatedAt: "",
  projectName: "",
  sourceFolders: [""],
  destFolder: "",
  destinations: [],
  analysisMode: "fast",
  archiveProfile: "custom",
  customSize: 25,
  customSizeUnit: "GB",
  safetyMargin: 5,
  generateThumbnails: true,
  thumbnailQuality: 20,
  organizeBy: "year-month-day",
  dateSource: "exif",
  dateSources: ["exif", "creation", "modified"],
  customExtensions: [],
  useCustomExtensions: false,
  rules: { ...DEFAULT_RULES },
  duplicateSettings: { ...DEFAULT_DUPLICATE_SETTINGS },
    generatedDiscs: [],
  duplicateDecisions: [],
  duplicateExceptions: [],
  duplicateKeepers: [],
  buildHistory: [],
};

function fallbackId(prefix: string): string {
  const rnd = Math.random().toString(16).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rnd}`;
}

function toIsoOrNow(value: unknown): string {
  if (typeof value === "string" && value.trim()) {
    const dt = new Date(value);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString();
  }
  return new Date().toISOString();
}

function normalizeStringArray(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    const filtered = value.filter((v) => typeof v === "string");
    return filtered.length > 0 ? filtered : null;
  }
  if (typeof value === "string" && value.trim()) {
    return [value];
  }
  return null;
}

// MB50.02-A — normalise the project's destination registry. A legacy project with
// only `destFolder` (no `destinations`) is interpreted safely as the first
// destination. Duplicate paths are dropped; order is normalised.
// MB50.02-C — single source of truth: a destination carries NO independent
// Safety Margin / Custom Size configuration (those come from Archive
// Configuration). Any legacy per-destination margin/size fields are dropped.
function normalizeDestinations(value: unknown, legacyDestFolder: string): DestinationConfig[] {
  const out: DestinationConfig[] = [];
  const seen = new Set<string>();
  const push = (p: string, order: number, extra?: Record<string, unknown>) => {
    const clean = p.trim().replace(/[\\/]+$/, "");
    if (!clean || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    out.push({
      id: typeof extra?.id === "string" && extra.id ? extra.id : `dest_${order}`,
      path: clean,
      order,
      status: (["configured", "validated", "active", "full", "unavailable", "removed", "completed"] as string[]).includes(String(extra?.status))
        ? (extra?.status as DestinationStatus)
        : "configured",
      mediaId: typeof extra?.mediaId === "string" && extra.mediaId ? extra.mediaId : undefined,
      identityReliability: typeof extra?.identityReliability === "string" ? extra.identityReliability : undefined,
      totalBytes: typeof extra?.totalBytes === "number" && Number.isFinite(extra.totalBytes) ? extra.totalBytes : undefined,
      freeBytes: typeof extra?.freeBytes === "number" && Number.isFinite(extra.freeBytes) ? extra.freeBytes : undefined,
      usableBytes: typeof extra?.usableBytes === "number" && Number.isFinite(extra.usableBytes) ? extra.usableBytes : undefined,
      inspectedAt: typeof extra?.inspectedAt === "string" && extra.inspectedAt ? extra.inspectedAt : undefined,
    });
  };
  if (Array.isArray(value)) {
    const sorted = (value as Record<string, unknown>[])
      .map((raw) => (raw || {}) as Record<string, unknown>)
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    sorted.forEach((d, i) => push(typeof d.path === "string" ? d.path : "", i, d));
  }
  if (out.length === 0 && legacyDestFolder.trim()) push(legacyDestFolder, 0);
  return out;
}

function migrateV1ToV2(p: Record<string, unknown>) {
  const sourceFolders = normalizeStringArray(p.sourceFolder) ?? [];

  const oldRules = (p.rules as Record<string, unknown>) || {};
  const rules: ProjectRules = {
    neverSplitDay: typeof oldRules.neverSplitDay === "boolean" ? oldRules.neverSplitDay : DEFAULT_RULES.neverSplitDay,
    detectDuplicates: typeof oldRules.detectDuplicates === "boolean" ? oldRules.detectDuplicates : DEFAULT_RULES.detectDuplicates,
    includeExifInCatalog: typeof oldRules.includeExifInCatalog === "boolean" ? oldRules.includeExifInCatalog : DEFAULT_RULES.includeExifInCatalog,
    generateCatalog: typeof oldRules.generateCatalog === "boolean" ? oldRules.generateCatalog : DEFAULT_RULES.generateCatalog,
    generateLabels: typeof oldRules.generateLabels === "boolean" ? oldRules.generateLabels : DEFAULT_RULES.generateLabels,
    verifyAfterCopy: typeof oldRules.verifyAfterCopy === "boolean" ? oldRules.verifyAfterCopy : DEFAULT_RULES.verifyAfterCopy,
  };

  return {
    schemaVersion: 2,
    projectName: typeof p.projectName === "string" && p.projectName.trim() ? p.projectName : DEFAULT_PROJECT.projectName,
    sourceFolders,
    destFolder: typeof p.destFolder === "string" ? p.destFolder : "",
    archiveProfile: PROFILE_SET.has(p.archiveProfile as ArchiveProfile) ? (p.archiveProfile as ArchiveProfile) : "bluray-25",
    customSize: typeof p.customSize === "number" && !Number.isNaN(p.customSize) && p.customSize >= 1 ? p.customSize : 25,
    customSizeUnit: "GB",
    safetyMargin: typeof p.safetyMargin === "number" && !Number.isNaN(p.safetyMargin) && p.safetyMargin >= 0 && p.safetyMargin <= 30 ? p.safetyMargin : 5,
    generateThumbnails: typeof p.generateThumbnails === "boolean" ? p.generateThumbnails : true,
    thumbnailQuality: typeof p.thumbnailQuality === "number" && Number.isInteger(p.thumbnailQuality) && p.thumbnailQuality >= 1 && p.thumbnailQuality <= 100 ? p.thumbnailQuality : 20,
    organizeBy: ORGANIZE_SET.has(p.organizeBy as OrganizeBy) ? (p.organizeBy as OrganizeBy) : "year-month-day",
    dateSource: DATE_SET.has(p.dateSource as DateSource) ? (p.dateSource as DateSource) : "exif",
    dateSources: [...DEFAULT_PROJECT.dateSources],
    customExtensions: normalizeStringArray(p.customExtensions) ?? [],
    rules,
    duplicateSettings: { ...DEFAULT_DUPLICATE_SETTINGS },
  };
}

function migrateAnyToV3(input: Record<string, unknown>): ArchiveProjectV3 {
  const legacy = (input.schemaVersion === 1 ? migrateV1ToV2(input) : input) as Record<string, unknown>;
  const now = new Date().toISOString();

  const sourceFolders = normalizeStringArray(legacy.sourceFolders) ?? [];
  const generatedDiscs = Array.isArray(legacy.generatedDiscs) ? legacy.generatedDiscs.filter((x): x is string => typeof x === "string") : [];
    const duplicateExceptions = Array.isArray(legacy.duplicateExceptions) ? legacy.duplicateExceptions.filter((x): x is string => typeof x === "string") : [];
  const duplicateKeepers = Array.isArray(legacy.duplicateKeepers)
    ? (legacy.duplicateKeepers as unknown[])
        .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
        .map((x) => ({
          groupKey: typeof x.groupKey === "string" ? x.groupKey : "",
          keeperPath: typeof x.keeperPath === "string" ? x.keeperPath : "",
          timestamp: toIsoOrNow(x.timestamp),
        }))
        .filter((x) => Boolean(x.groupKey && x.keeperPath))
    : [];
  // Infer File Types mode for legacy projects that predated the All Files fix:
  // if the project was saved with organizeBy=custom-extensions and a non-empty
  // extension list, it was intentionally filtering. Otherwise default to All Files.
  const inferredUseCustom = typeof legacy.useCustomExtensions === "boolean"
    ? legacy.useCustomExtensions
    : (legacy.organizeBy === "custom-extensions" && Array.isArray(legacy.customExtensions) && (legacy.customExtensions as unknown[]).length > 0);

  const duplicateDecisions = Array.isArray(legacy.duplicateDecisions)
    ? legacy.duplicateDecisions
        .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
        .map((x) => ({
          id: typeof x.id === "string" && x.id ? x.id : fallbackId("dup"),
          timestamp: toIsoOrNow(x.timestamp),
          action: ["deleted", "kept", "keep-both", "skipped", "marked-not-duplicate"].includes(String(x.action || ""))
            ? (x.action as DuplicateDecisionAction)
            : "skipped",
          files: Array.isArray(x.files) ? x.files.filter((f: unknown): f is string => typeof f === "string") : [],
          reason: typeof x.reason === "string" ? x.reason : undefined,
        }))
    : [];

  const buildHistory = Array.isArray(legacy.buildHistory)
    ? legacy.buildHistory
        .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
        .map((x) => ({
          id: typeof x.id === "string" && x.id ? x.id : fallbackId("hist"),
          timestamp: toIsoOrNow(x.timestamp),
          event: [
            "project-created", "scan-performed", "duplicates-identified", "duplicates-resolved",
            "disc-generated", "build-completed", "catalog-generated", "catalog-file-deleted",
            "source-folder-added", "project-resumed",
          ].includes(String(x.event || ""))
            ? (x.event as BuildHistoryEntry["event"])
            : "project-created",
          details: typeof x.details === "object" && x.details ? (x.details as Record<string, unknown>) : undefined,
        }))
    : [];

  return {
    schemaVersion: 3,
    version: typeof legacy.version === "string" && legacy.version.trim() ? legacy.version : "2.3.0",
    projectId: typeof legacy.projectId === "string" && legacy.projectId.trim() ? legacy.projectId : fallbackId("project"),
    createdAt: toIsoOrNow(legacy.createdAt ?? now),
    updatedAt: toIsoOrNow(legacy.updatedAt ?? now),
    projectName: typeof legacy.projectName === "string" && legacy.projectName.trim() ? legacy.projectName : DEFAULT_PROJECT.projectName,
    sourceFolders,
    destFolder: typeof legacy.destFolder === "string" ? legacy.destFolder : "",
    destinations: normalizeDestinations(legacy.destinations, typeof legacy.destFolder === "string" ? legacy.destFolder : ""),
    analysisMode: legacy.analysisMode === "deep" ? "deep" : "fast",
    archiveProfile: PROFILE_SET.has(legacy.archiveProfile as ArchiveProfile) ? (legacy.archiveProfile as ArchiveProfile) : "custom",
    customSize: typeof legacy.customSize === "number" && !Number.isNaN(legacy.customSize) && legacy.customSize >= 1 ? legacy.customSize : 25,
    customSizeUnit: SIZE_UNIT_SET.has(legacy.customSizeUnit as CustomSizeUnit) ? (legacy.customSizeUnit as CustomSizeUnit) : "GB",
    safetyMargin: typeof legacy.safetyMargin === "number" && !Number.isNaN(legacy.safetyMargin) && legacy.safetyMargin >= 0 && legacy.safetyMargin <= 30 ? legacy.safetyMargin : 5,
    generateThumbnails: typeof legacy.generateThumbnails === "boolean" ? legacy.generateThumbnails : true,
    thumbnailQuality: typeof legacy.thumbnailQuality === "number" && Number.isInteger(legacy.thumbnailQuality) && legacy.thumbnailQuality >= 1 && legacy.thumbnailQuality <= 100 ? legacy.thumbnailQuality : 20,
    organizeBy: ORGANIZE_SET.has(legacy.organizeBy as OrganizeBy) ? (legacy.organizeBy as OrganizeBy) : "year-month-day",
    dateSource: DATE_SET.has(legacy.dateSource as DateSource) ? (legacy.dateSource as DateSource) : "exif",
    dateSources: Array.isArray(legacy.dateSources)
      ? legacy.dateSources.filter((ds): ds is DateSource => DATE_SET.has(ds as DateSource))
      : [...DEFAULT_PROJECT.dateSources],
    customExtensions: normalizeStringArray(legacy.customExtensions) ?? [],
    useCustomExtensions: inferredUseCustom,
    rules: (() => {
      const r = (legacy.rules as Record<string, unknown>) || {};
      return {
        neverSplitDay: typeof r.neverSplitDay === "boolean" ? r.neverSplitDay : DEFAULT_RULES.neverSplitDay,
        detectDuplicates: typeof r.detectDuplicates === "boolean" ? r.detectDuplicates : DEFAULT_RULES.detectDuplicates,
        includeExifInCatalog: typeof r.includeExifInCatalog === "boolean" ? r.includeExifInCatalog : DEFAULT_RULES.includeExifInCatalog,
        generateCatalog: typeof r.generateCatalog === "boolean" ? r.generateCatalog : DEFAULT_RULES.generateCatalog,
        generateLabels: typeof r.generateLabels === "boolean" ? r.generateLabels : DEFAULT_RULES.generateLabels,
        verifyAfterCopy: typeof r.verifyAfterCopy === "boolean" ? r.verifyAfterCopy : DEFAULT_RULES.verifyAfterCopy,
      };
    })(),
    duplicateSettings: validateDuplicateSettings(legacy.duplicateSettings),
    generatedDiscs,
        duplicateDecisions,
    duplicateExceptions,
    duplicateKeepers,
    buildHistory,
    lastBuildOutputPath: typeof legacy.lastBuildOutputPath === "string" && legacy.lastBuildOutputPath.trim() ? legacy.lastBuildOutputPath : undefined,
    logs: Array.isArray(legacy.logs)
      ? (legacy.logs as unknown[])
          .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
          .map((x) => ({
            id: typeof x.id === "number" || typeof x.id === "string" ? x.id : undefined,
            level: (["info", "success", "warn", "error"] as const).includes(x.level as any)
              ? (x.level as "info" | "success" | "warn" | "error")
              : "info",
            message: typeof x.message === "string" ? x.message : "",
            time: typeof x.time === "string" ? x.time : toIsoOrNow(undefined),
            ts: typeof x.ts === "number" ? x.ts : undefined,
          }))
          .filter((x) => Boolean(x.message))
          .slice(-500)
      : undefined,
  };
}

function validateDuplicateSettings(input: unknown): DuplicateSettings {
  const raw = (input || {}) as Record<string, unknown>;
  const rawMethods = (raw.methods || {}) as Record<string, unknown>;

  const methods = {
    exactHash: typeof rawMethods.exactHash === "boolean" ? rawMethods.exactHash : DEFAULT_DUPLICATE_SETTINGS.methods.exactHash,
    aHash: typeof rawMethods.aHash === "boolean" ? rawMethods.aHash : DEFAULT_DUPLICATE_SETTINGS.methods.aHash,
    dHash: typeof rawMethods.dHash === "boolean" ? rawMethods.dHash : DEFAULT_DUPLICATE_SETTINGS.methods.dHash,
    pHash: typeof rawMethods.pHash === "boolean" ? rawMethods.pHash : DEFAULT_DUPLICATE_SETTINGS.methods.pHash,
  };

  let threshold = typeof raw.similarityThreshold === "number" ? raw.similarityThreshold : DEFAULT_DUPLICATE_SETTINGS.similarityThreshold;
  threshold = Math.max(0, Math.min(100, threshold));

  const action = DUPLICATE_ACTION_SET.has(raw.action as DuplicateAction)
    ? (raw.action as DuplicateAction)
    : DEFAULT_DUPLICATE_SETTINGS.action;

  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_DUPLICATE_SETTINGS.enabled,
    methods,
    similarityThreshold: threshold,
    action,
  };
}

export function convertCanonicalIndexToProject(indexData: Record<string, unknown>, filePath?: string): ArchiveProjectV3 {
  const projectMeta = (indexData.project || {}) as Record<string, unknown>;
  const rawDiscs = Array.isArray(indexData.discs) ? indexData.discs : [];
  const rawFiles = Array.isArray(indexData.files) ? indexData.files : [];
  const rawDests = Array.isArray(indexData.destinations) ? indexData.destinations : [];

  const projectId = typeof projectMeta.projectId === "string" && projectMeta.projectId ? projectMeta.projectId : fallbackId("project");
  const projectName = typeof projectMeta.projectName === "string" && projectMeta.projectName
    ? projectMeta.projectName
    : (typeof projectMeta.projectBaseName === "string" && projectMeta.projectBaseName
      ? projectMeta.projectBaseName
      : (filePath ? filePath.split(/[\\/]/).pop()?.replace(/\.archive$/i, "") || "My Archive" : "My Archive"));
  const createdAt = toIsoOrNow(projectMeta.createdAt);
  const updatedAt = toIsoOrNow(projectMeta.updatedAt);

  // Derive source folders from files if present
  const detectedSources = new Set<string>();
  for (const f of rawFiles) {
    if (f && typeof f === "object") {
      const sp = (f as { sourcePath?: string }).sourcePath;
      const srp = (f as { sourceRelPath?: string }).sourceRelPath;
      if (typeof sp === "string" && sp) {
        if (typeof srp === "string" && srp && sp.toLowerCase().endsWith(srp.toLowerCase())) {
          const root = sp.slice(0, sp.length - srp.length).replace(/[\\/]+$/, "");
          if (root) detectedSources.add(root);
        } else {
          const dir = sp.replace(/[\\/][^\\/]+$/, "");
          if (dir) detectedSources.add(dir);
        }
      }
    }
  }

  const sourceFolders = detectedSources.size > 0 ? Array.from(detectedSources) : [""];

  // Derive destination folders
  const fileDir = filePath ? filePath.replace(/[\\/][^\\/]+$/, "") : "";
  const destinations: DestinationConfig[] = rawDests.length > 0
    ? rawDests.map((d: any, idx: number) => ({
        id: typeof d.id === "string" ? d.id : `dest_${idx}`,
        path: typeof d.path === "string" ? d.path : "",
        order: typeof d.order === "number" ? d.order : idx,
        status: d.status || "validated",
        mediaId: d.mediaId,
        identityReliability: d.identityReliability,
        totalBytes: d.totalBytes,
        freeBytes: d.freeBytes,
        usableBytes: d.usableBytes,
      }))
    : (fileDir ? [{ id: "dest_0", path: fileDir, order: 0, status: "validated" }] : [{ id: "dest_0", path: "", order: 0, status: "configured" }]);

  const destFolder = destinations[0]?.path || fileDir || "";
  const generatedDiscs = rawDiscs.map((d: any) => typeof d.label === "string" ? d.label : (typeof d.id === "string" ? d.id : "DISC_001"));

  const lastBuildOutputPath = typeof projectMeta.lastStatePath === "string" && projectMeta.lastStatePath
    ? projectMeta.lastStatePath.replace(/[\\/][^\\/]+$/, "")
    : fileDir || undefined;

  return migrateAnyToV3({
    schemaVersion: 3,
    projectId,
    projectName,
    createdAt,
    updatedAt,
    sourceFolders,
    destFolder,
    destinations,
    archiveProfile: "custom",
    customSize: 25,
    customSizeUnit: "GB",
    safetyMargin: 5,
    generateThumbnails: true,
    thumbnailQuality: 20,
    organizeBy: "year-month-day",
    dateSource: "exif",
    dateSources: ["exif", "creation", "modified"],
    customExtensions: [],
    useCustomExtensions: false,
    rules: { ...DEFAULT_RULES },
    duplicateSettings: { ...DEFAULT_DUPLICATE_SETTINGS },
    generatedDiscs,
    duplicateDecisions: [],
    duplicateExceptions: [],
    buildHistory: [{
      id: fallbackId("hist"),
      timestamp: updatedAt,
      event: "project-resumed",
      details: { canonicalIndexImport: true, filePath },
    }],
    lastBuildOutputPath,
  });
}

export function validateProject(input: unknown, filePath?: string): ArchiveProjectV3 {
  if (!input || typeof input !== "object") {
    throw new Error("Project file is not a valid object.");
  }

  const p = input as Record<string, unknown>;

  if (p.kind === "ArchiveMaster Project Index") {
    return convertCanonicalIndexToProject(p, filePath);
  }

  if (p.schemaVersion === 1 || p.schemaVersion === 2) {
    return migrateAnyToV3(p);
  }

  if (p.schemaVersion !== 3) {
    throw new Error("Unsupported project schema version.");
  }

  if (typeof p.projectName !== "string" || !p.projectName.trim()) {
    throw new Error("Project name is required.");
  }

  const sourceFolders = normalizeStringArray(p.sourceFolders) ?? [];

  if (typeof p.destFolder !== "string") {
    throw new Error("Invalid destination folder.");
  }

  if (typeof p.archiveProfile !== "string" || !PROFILE_SET.has(p.archiveProfile as ArchiveProfile)) {
    throw new Error("Invalid archive profile.");
  }

  if (typeof p.customSize !== "number" || Number.isNaN(p.customSize) || p.customSize < 1) {
    throw new Error("Invalid custom size.");
  }

  const customSizeUnit = SIZE_UNIT_SET.has(p.customSizeUnit as CustomSizeUnit)
    ? (p.customSizeUnit as CustomSizeUnit)
    : "GB";

  if (typeof p.safetyMargin !== "number" || Number.isNaN(p.safetyMargin) || p.safetyMargin < 0 || p.safetyMargin > 30) {
    throw new Error("Invalid safety margin.");
  }

  if (p.generateThumbnails !== undefined && typeof p.generateThumbnails !== "boolean") {
    throw new Error("Invalid thumbnail generation setting.");
  }
  if (p.thumbnailQuality !== undefined && (typeof p.thumbnailQuality !== "number" || !Number.isInteger(p.thumbnailQuality) || p.thumbnailQuality < 1 || p.thumbnailQuality > 100)) {
    throw new Error("Thumbnail quality must be an integer between 1 and 100.");
  }

  if (typeof p.organizeBy !== "string" || !ORGANIZE_SET.has(p.organizeBy as OrganizeBy)) {
    throw new Error("Invalid organize mode.");
  }

  if (typeof p.dateSource !== "string" || !DATE_SET.has(p.dateSource as DateSource)) {
    throw new Error("Invalid date source.");
  }

  const dateSources = (p.dateSources as unknown[] | undefined) ?? [];
  const validatedDateSources = (Array.isArray(dateSources) ? dateSources : [])
    .filter((ds): ds is DateSource => DATE_SET.has(ds as DateSource));

  const customExtensions = normalizeStringArray(p.customExtensions) ?? [];
  const useCustomExtensions = typeof p.useCustomExtensions === "boolean" ? p.useCustomExtensions : false;

  const rules = p.rules as Record<string, unknown>;
  if (!rules || typeof rules !== "object") {
    throw new Error("Invalid rules section.");
  }

  const keys: Array<keyof ProjectRules> = [
    "neverSplitDay",
    "detectDuplicates",
    "includeExifInCatalog",
    "generateCatalog",
    "generateLabels",
    "verifyAfterCopy",
  ];

  for (const key of keys) {
    if (typeof rules[key] !== "boolean") {
      throw new Error(`Invalid rule value: ${key}`);
    }
  }

  const validatedRules: ProjectRules = {
    neverSplitDay: rules.neverSplitDay as boolean,
    detectDuplicates: rules.detectDuplicates as boolean,
    includeExifInCatalog: rules.includeExifInCatalog as boolean,
    generateCatalog: rules.generateCatalog as boolean,
    generateLabels: rules.generateLabels as boolean,
    verifyAfterCopy: rules.verifyAfterCopy as boolean,
  };

  return migrateAnyToV3({
    ...p,
    schemaVersion: 3,
    sourceFolders,
    customSizeUnit,
    dateSources: validatedDateSources,
    customExtensions,
    useCustomExtensions,
    rules: validatedRules,
    duplicateSettings: validateDuplicateSettings(p.duplicateSettings),
  });
}
