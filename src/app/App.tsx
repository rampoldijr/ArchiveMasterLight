import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  Archive, FolderOpen, Search, FileText, Settings,
  ChevronDown, Square, Check,
  Download, ChevronRight, ChevronLeft, HardDrive, Disc, Layers,
  Info, BookOpen, Shield, Play, Save, X, Pause,
  History, LogOut, FilePlus, Eye, AlertTriangle, ScanSearch, RotateCcw,
} from "lucide-react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter
} from "./components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./components/ui/alert-dialog";
import {
  type ArchiveProfile,
  type OrganizeBy,
  type DateSource,
  type ArchiveProject,
  type ProjectRules,
  type DuplicateSettings,
  type DuplicateDecisionRecord,
  type BuildHistoryEntry,
  type CustomSizeUnit,
  type DestinationConfig,
  type DestinationStatus,
  DEFAULT_PROJECT,
  validateProject,
} from "./projectSchema";
import {
  formatBytes,
  allCategories,
} from "../engine";
import type { BuildPlanResult, RegistryProjectEntry, ScanResult } from "../types/electron";
import { type LanguageCode, t } from "./i18n";
import VerifyArchiveCard from "./components/VerifyArchiveCard";
import FilesPage from "./components/FilesPage";
import CatalogViewer from "./components/CatalogViewer";
import GlobalSearchPage from "./components/GlobalSearchPage";
import FindDuplicatesPage from "./components/FindDuplicatesPage";
import RecoveryHistoryPage from "./components/RecoveryHistoryPage";
import BuildHistoryDashboard from "./components/BuildHistoryDashboard";
import { SettingsPage as SettingsPageComponent, AppSettingsState } from "./components/SettingsPage";
import { persistDecisionState } from "./duplicateDecisionPersistence";
import { PageHeader, Section, Button, OptionCard, Field, MetricTile, Input, Spinner } from "./components/ui/design";
import DuplicateExclusionSummary from "./components/DuplicateExclusionSummary";
import LifecycleTimeline from "./components/LifecycleTimeline";
import DiscCapacityTooltip from "./components/DiscCapacityTooltip";
import DestinationStorageMeter from "./components/DestinationStorageMeter";
import DestinationExhaustionModal from "./components/DestinationExhaustionModal";

// ─── Types ────────────────────────────────────────────────────────────────────

type Page = "workspace" | "files" | "find-duplicates" | "catalog" | "search" | "reports" | "history" | "recovery" | "settings";
type BuildStatus = "idle" | "running" | "complete" | "paused" | "error";

interface CapacityInfo {
  totalBytes: number;
  freeBytes: number;
  reservedBytes: number;
  safeUsableBytes: number;
  safetyMarginPercent: number;
  fsTypeLabel?: string;
  estimatedProjectBytes?: number | null;
  fitsFully?: boolean | null;
  fitCount?: number | null;
  fitFiles?: number | null;
}

interface LogEntry {
  id: number;
  level: "info" | "success" | "warn" | "error";
  message: string;
  time: string;
}

interface IndexedFile {
  id: number;
  name: string;
  type: string;
  size: string;
  sizeBytes?: number;
  date: string;
  createdAt?: string | null;
  modifiedAt?: string | null;
  disc: string;
  path?: string;
  sha256?: string | null;
  dateSourceUsed?: DateSource | null;
}

interface DuplicateGroupSummary {
  id: string;
  files: Array<{ name: string; path: string; size: string }>;
  kept: { name: string; path: string; size: string };
  reason: "exact" | "similar";
  similarity?: number;
}

// ─── Static Data ──────────────────────────────────────────────────────────────

const PROFILES: Record<ArchiveProfile, { label: string; size: number; category: "dvd" | "bluray" | "mdisc" | "custom" }> = {
  "dvd-4.7":   { label: "DVD 4.7 GB",    size: 4.7,  category: "dvd"    },
  "dvd-8.5":   { label: "DVD DL 8.5 GB", size: 8.5,  category: "dvd"    },
  "bluray-25": { label: "Blu-ray 25 GB", size: 25,   category: "bluray" },
  "bluray-50": { label: "Blu-ray 50 GB", size: 50,   category: "bluray" },
  "mdisc-25":  { label: "M-Disc 25 GB",  size: 25,   category: "mdisc"  },
  "mdisc-50":  { label: "M-Disc 50 GB",  size: 50,   category: "mdisc"  },
  "mdisc-100": { label: "M-Disc 100 GB", size: 100,  category: "mdisc"  },
  "custom":    { label: "Custom",         size: 0,    category: "custom" },
};

  const BUILD_STEPS = [
  { name: "Scan Files",             ticks: 10, disc: false },
  { name: "Extract EXIF",           ticks: 16, disc: false },
  { name: "Organize Files",         ticks: 12, disc: false },
  { name: "Generate Archive Plan",  ticks: 8,  disc: false },
  { name: "Create Disc Structure",  ticks: 8,  disc: false },
  { name: "Copy Files",             ticks: 50, disc: true  },
  { name: "Verify Files",           ticks: 20, disc: true  },
  { name: "Generate Catalog",       ticks: 8,  disc: false },
  { name: "Generate Labels",        ticks: 4,  disc: false },
];

const BUILD_STEP_MAP: Record<string, number> = {
  "Preparing": -1,
  "Resuming build": -1,
  "Scan Files": 0,
  "Scanning": 0,
  "Extract EXIF": 1,
  "Organize Files": 2,
  "Generate Archive Plan": 3,
  "Create Disc Structure": 4,
  "Creating disc structure": 4,
  "Copy Files": 5,
  "Copying files": 5,
  "Verify Files": 6,
  "Verifying files": 6,
  "Generate Catalog": 7,
  "Generating catalog": 7,
  "Generating master catalog": 7,
  "Generate Labels": 8,
  "Generating labels": 8,
  "Reconciling archive": 8,
  "Finalizing": 8,
  "Complete": 8,
};

const INITIAL_LOGS: LogEntry[] = [
  { id: 1, level: "info",    message: "ArchiveMaster ready",                      time: "09:14:02" },
];

const FILE_MENU_ITEMS: ([string, string] | null)[] = [
  ["New Project",         "Ctrl+N"],
  ["Open Project",        "Ctrl+O"],
  ["Save Project",        "Ctrl+S"],
  ["Save Project As...",  "Ctrl+Shift+S"],
  ["Project Properties",  ""],
  null,
  ["Recent Projects",     ""],
  null,
  ["Exit",                "Alt+F4"],
];

const DEFAULT_RULES: ProjectRules = DEFAULT_PROJECT.rules;

function suggestProjectName(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `My Archive \u2013 ${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}

function sanitizeProjectFileName(name: string): string {
  const base = (name || "project").trim().replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ");
  const normalized = base.length > 0 ? base : "project";
  return normalized.toLowerCase().endsWith(".archive") ? normalized : `${normalized}.archive`;
}

function createProjectId(): string {
  return `project_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 8)}`;
}

class CatalogViewerErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean; error: Error | null }> {
  state = { hasError: false, error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { hasError: true, error }; }
  componentDidCatch(error: Error, info: unknown) { console.error("CatalogViewer crash", error, info); }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: 24, color: "#f87171", background: "#1a1a1a", fontFamily: "monospace", whiteSpace: "pre-wrap" }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Catalog Viewer failed to render</div>
          <div>{String(this.state.error?.message)}</div>
          <pre style={{ marginTop: 12, fontSize: 11, opacity: 0.8 }}>{String(this.state.error?.stack || "")}</pre>
          <button onClick={() => this.setState({ hasError: false, error: null })} style={{ marginTop: 12, padding: "6px 12px", border: "1px solid #444", borderRadius: 6, background: "#27272a", color: "#e4e4e7" }}>Retry</button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ─── Helper Components ────────────────────────────────────────────────────────

function SectionCard({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`bg-surface border border-border-subtle rounded-lg p-6 ${className}`}>
      {children}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 mb-5">
      <div className="h-4 w-0.5 rounded-full bg-accent/60" />
      <span className="text-caption font-medium uppercase tracking-wider text-foreground-muted">
        {children}
      </span>
    </div>
  );
}

function ProfileIcon({ category }: { category: string }) {
  const color = category === "bluray" ? "text-blue-400" : category === "mdisc" ? "text-amber-400" : category === "custom" ? "text-zinc-400" : "text-zinc-300";
  return <Disc size={16} className={color} />;
}

function FolderInput({
  value,
  onChange,
  placeholder,
  onBrowse,
  onRemove,
  dataTestId,
  onBlurCommit,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  onBrowse?: () => void;
  onRemove?: () => void;
  dataTestId?: string;
  onBlurCommit?: () => void;
}) {
  return (
    <div className="flex gap-2">
      <input
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        onBlur={onBlurCommit}
        placeholder={placeholder}
        data-testid={dataTestId}
        className="flex-1 bg-surface-secondary border border-border-subtle rounded-lg px-3 py-2 text-body text-foreground font-mono placeholder:text-foreground-muted/50 focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent/20 transition-colors"
      />
      <button
        type="button"
        onClick={onBrowse}
        className="px-3 py-2 bg-secondary border border-border-subtle rounded-lg text-caption text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors flex items-center gap-1.5 flex-shrink-0"
      >
        <FolderOpen size={12} />
        Browse
      </button>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="px-3 py-2 bg-secondary border border-border-subtle rounded-lg text-caption text-error hover:text-error/80 hover:border-error/30 transition-colors flex items-center gap-1.5 flex-shrink-0"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}

function nowTime() {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map(n => String(n).padStart(2, "0")).join(":");
}

let _logId = 100;

// ─── Main Component ───────────────────────────────────────────────────────────

export default function App() {
  const [activePage, setActivePage]       = useState<Page>("workspace");
  const [fileMenuOpen, setFileMenuOpen]   = useState(false);
  const [recentMenuOpen, setRecentMenuOpen] = useState(false);
  const [projectName, setProjectName]       = useState(() => suggestProjectName());
  const [sourceFolders, setSourceFolders]   = useState<string[]>(DEFAULT_PROJECT.sourceFolders);
  const [destFolder, setDestFolder]         = useState(DEFAULT_PROJECT.destFolder);
  const destFolderRef = useRef(destFolder);
  useEffect(() => {
    destFolderRef.current = destFolder;
  }, [destFolder]);
  // MB50.02-A — ordered destination registry. destinations[0] is the primary /
  // active destination and is kept in sync with the legacy `destFolder`.
  const [destinations, setDestinations]     = useState<DestinationConfig[]>(
    DEFAULT_PROJECT.destinations && DEFAULT_PROJECT.destinations.length > 0
      ? DEFAULT_PROJECT.destinations
      : [{ id: "dest_0", path: "", order: 0, status: "configured" }],
  );
  const destinationsRef = useRef<DestinationConfig[]>(destinations);
  useEffect(() => {
    destinationsRef.current = destinations;
  }, [destinations]);
  // MB50.02-D — tracks the last successfully REGISTERED (committed) path per
  // destination id, so an in-place path edit can be detected and re-registered
  // through the Destination Manager (and the primary `destFolder` re-synced).
  const committedDestPathRef = useRef<Record<string, string>>({});
  const [archiveProfile, setArchiveProfile] = useState<ArchiveProfile>(DEFAULT_PROJECT.archiveProfile);
  const [customSize, setCustomSize]         = useState(DEFAULT_PROJECT.customSize);
  const [customSizeUnit, setCustomSizeUnit] = useState<CustomSizeUnit>(DEFAULT_PROJECT.customSizeUnit);
  const [safetyMargin, setSafetyMargin]     = useState(DEFAULT_PROJECT.safetyMargin);
  const [generateThumbnails, setGenerateThumbnails] = useState(DEFAULT_PROJECT.generateThumbnails);
  const [thumbnailQuality, setThumbnailQuality] = useState(DEFAULT_PROJECT.thumbnailQuality);
  const [organizeBy, setOrganizeBy]         = useState<OrganizeBy>(DEFAULT_PROJECT.organizeBy);
  const [dateSource, setDateSource]         = useState<DateSource>(DEFAULT_PROJECT.dateSource);
  const [dateSources, setDateSources]       = useState<DateSource[]>(DEFAULT_PROJECT.dateSources);
  const [customExtensions, setCustomExtensions] = useState<string[]>(DEFAULT_PROJECT.customExtensions);
  const [useCustomExtensions, setUseCustomExtensions] = useState(false);
  const [customExtModalOpen, setCustomExtModalOpen] = useState(false);
  const [customExtSearch, setCustomExtSearch] = useState("");
  const [rules, setRules]                   = useState<ProjectRules>({ ...DEFAULT_RULES });
  const [duplicateSettings, setDuplicateSettings] = useState<DuplicateSettings>({ ...DEFAULT_PROJECT.duplicateSettings });
  const [projectPath, setProjectPath]       = useState<string | null>(null);
  const [projectId, setProjectId]           = useState<string>(() => createProjectId());
  const [projectCreatedAt, setProjectCreatedAt] = useState<string>(() => new Date().toISOString());
  const [projectUpdatedAt, setProjectUpdatedAt] = useState<string>(() => new Date().toISOString());
  const [generatedDiscs, setGeneratedDiscs] = useState<string[]>([]);
  const [duplicateDecisions, setDuplicateDecisions] = useState<DuplicateDecisionRecord[]>([]);
  const [duplicateExceptions, setDuplicateExceptions] = useState<string[]>([]);
  const [buildHistory, setBuildHistory] = useState<BuildHistoryEntry[]>([]);
  const [discStartIndex, setDiscStartIndex] = useState(0);
  const [isDirty, setIsDirty]               = useState(false);
  const [recentProjects, setRecentProjects] = useState<string[]>([]);

  // ─── Confirmation / Alert dialog (replaces native window.confirm / window.alert) ──
  type ConfirmState = { open: boolean; title: string; message: string; confirmLabel: string; cancelLabel: string; destructive: boolean; resolve: ((v: boolean) => void) | null };
  type ExistingProjectAction = "continue" | "new" | "cancel";
  type ExistingProjectPromptState = {
    open: boolean;
    projectName: string;
    resolve: ((action: ExistingProjectAction) => void) | null;
  };
  type OversizedPromptState = {
    open: boolean;
    files: Array<{
      name: string;
      path?: string;
      sizeBytes: number;
      formattedSize?: string;
      discLabel?: string;
      configuredCapacity?: number;
      effectiveCapacity?: number;
      requiredCapacity?: number;
    }>;
    configuredCapacityBytes: number;
    resolve: ((proceed: boolean) => void) | null;
  };
  const [confirmState, setConfirmState] = useState<ConfirmState>({ open: false, title: "", message: "", confirmLabel: "OK", cancelLabel: "Cancel", destructive: false, resolve: null });
  const [existingProjectPrompt, setExistingProjectPrompt] = useState<ExistingProjectPromptState>({ open: false, projectName: "", resolve: null });
  const [oversizedPrompt, setOversizedPrompt] = useState<OversizedPromptState>({ open: false, files: [], configuredCapacityBytes: 0, resolve: null });
  const showConfirm = useCallback((opts: { title: string; message: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean }): Promise<boolean> => {
    return new Promise((resolve) => {
      setConfirmState({ open: true, title: opts.title, message: opts.message, confirmLabel: opts.confirmLabel || "OK", cancelLabel: opts.cancelLabel || "Cancel", destructive: !!opts.destructive, resolve });
    });
  }, []);
  const showAlert = useCallback((opts: { title: string; message: string }): Promise<void> => {
    return new Promise((resolve) => {
      setConfirmState({ open: true, title: opts.title, message: opts.message, confirmLabel: "OK", cancelLabel: "", destructive: false, resolve: () => resolve() });
    });
  }, []);

  const askExistingProjectAction = useCallback((name: string): Promise<ExistingProjectAction> => {
    return new Promise((resolve) => {
      setExistingProjectPrompt({ open: true, projectName: name, resolve });
    });
  }, []);

  const askOversizedConfirmation = useCallback((files: OversizedPromptState["files"], configuredCapacityBytes: number): Promise<boolean> => {
    return new Promise((resolve) => {
      setOversizedPrompt({ open: true, files, configuredCapacityBytes, resolve });
    });
  }, []);

  const [buildStatus, setBuildStatus]     = useState<BuildStatus>("idle");
  const [currentStepName, setCurrentStepName] = useState("");
  const [currentDisc, setCurrentDisc]     = useState("DISC_001");
  const [filesCopied, setFilesCopied]     = useState(0);
  const [buildPercent, setBuildPercent]   = useState(0);
  const [eta, setEta]                     = useState("");
  const [currentStepIdx, setCurrentStepIdx] = useState(-1);
  const [buildErrors, setBuildErrors]     = useState<Array<{ file: string; error: string }>>([]);
  const [lastBuildOutputPath, setLastBuildOutputPath] = useState<string | null>(null);
  const lastBuildOutputRef = useRef<string | null>(null);
  const [buildPaused, setBuildPaused]       = useState(false);
  // MB49-E F2: Build Archive cancellation requires an explicit confirmation with
  // three choices (Continue / Save Project & Close / Cancel Build).
  const [buildCancelOpen, setBuildCancelOpen] = useState(false);
  const [, setCurrentBuildFile] = useState("");
  const [lastBuildOutcome, setLastBuildOutcome] = useState<"completed" | "failed" | "cancelled" | null>(null);
  // MB50 — destination capacity summary + multi-media continuation state.
  const [capacityInfo, setCapacityInfo] = useState<CapacityInfo | null>(null);
  const [needsNewDestination, setNeedsNewDestination] = useState(false);
  const [needsNewDestinationMsg, setNeedsNewDestinationMsg] = useState<string | null>(null);
  const needsNewDestinationRef = useRef(false);
  const [destinationExhaustionOpen, setDestinationExhaustionOpen] = useState(false);
  const [isContinuingAfterExhaustion, setIsContinuingAfterExhaustion] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const mainContentRef = useRef<HTMLElement | null>(null);

  const [logs, setLogs]                   = useState<LogEntry[]>(INITIAL_LOGS);
  const [autoScroll, setAutoScroll]       = useState(true);
  const [, setFilesPage] = useState(0);
  const [appSettings, setAppSettings]     = useState<AppSettingsState>({
    theme: "dark",
    language: "en",
    defaultSourceFolder: "",
    defaultDestinationFolder: "",
    autoOpenReports: false,
    parallelCopyThreads: 4,
    historyFolders: [] as string[],
    autoSaveEnabled: true,
    autoSaveInterval: 3 as 1 | 3 | 5 | 10 | 60,
    databaseWarningEnabled: true,
    logLevel: "INFO",
  });
  const appSettingsRef = useRef(appSettings);
  appSettingsRef.current = appSettings;

  // MB54 — Project Database registry state + 500 MB database-size warning.
  const [registryProjects, setRegistryProjects] = useState<RegistryProjectEntry[]>([]);
  const [dbTotalBytes, setDbTotalBytes] = useState(0);
  const [dbWarningThresholdBytes, setDbWarningThresholdBytes] = useState(500 * 1024 * 1024);
  const refreshRegistry = useCallback(async () => {
    if (!window.archiveMaster?.registryList) return;
    const res = await window.archiveMaster.registryList().catch(() => null);
    if (res && res.ok && res.projects) {
      setRegistryProjects(res.projects);
      if (typeof res.totalSizeBytes === "number") setDbTotalBytes(res.totalSizeBytes);
      if (typeof res.warningThresholdBytes === "number") setDbWarningThresholdBytes(res.warningThresholdBytes);
    }
  }, []);
  const dbWarningShownRef = useRef(false);
  const dbWarningOpenRef = useRef(false);

  useEffect(() => {
    void refreshRegistry();
  }, [refreshRegistry]);

  // MB54 — informational warning when the registered .archive footprint exceeds
  // the threshold (500 MB). Shown ONCE per session (never on every render); can
  // be disabled in Settings (persisted via the existing settings architecture).
  useEffect(() => {
    if (!appSettings.databaseWarningEnabled) return;
    if (dbWarningShownRef.current) return;
    if (dbTotalBytes <= dbWarningThresholdBytes) return;
    if (registryProjects.length === 0) return;
    dbWarningShownRef.current = true;
    dbWarningOpenRef.current = true;
  }, [appSettings.databaseWarningEnabled, dbTotalBytes, dbWarningThresholdBytes, registryProjects.length]);
  const [language, setLanguage]           = useState<LanguageCode>("en");
  const [appVersion, setAppVersion]       = useState("");
  const [indexedFiles, setIndexedFiles] = useState<IndexedFile[]>([]);
  const [scanStatus, setScanStatus] = useState<"idle" | "running" | "complete" | "canceled" | "error">("idle");
  const [, setScanPhase] = useState<"idle" | "discovering" | "metadata" | "hashing" | "complete">("idle");
  const [scanProgress, setScanProgress] = useState({ scanned: 0, directories: 0, filesCount: 0, total: 0 });
  // MB50.03 — Source Discovery & Scan result (sources, dates, statistics,
  // destinations, capacity preview) produced by the main-process scan.
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [indexedTotal, setIndexedTotal] = useState(0);
  const [lastScanId, setLastScanId] = useState<string | null>(null);
  const [archivePlan, setArchivePlan] = useState<BuildPlanResult | null>(null);
  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGroupSummary[]>([]);
  const [showPermissionDialog, setShowPermissionDialog] = useState(false);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [showAllDiscs, setShowAllDiscs] = useState(false);

  const tickRef       = useRef(0);
  const stepTickRef   = useRef(0);
  const stepIdxRef    = useRef(0);
  const intervalRef   = useRef<ReturnType<typeof setInterval> | null>(null);
  const logRef        = useRef<HTMLDivElement>(null);
  const menuRef       = useRef<HTMLDivElement>(null);
  const activeBuildIdRef = useRef<string | null>(null);
  const pendingForceFreshRef = useRef(false);
  const suppressDirtyRef = useRef(false);
  const lastSavedSnapshotRef = useRef("");
  const activeScanIdRef = useRef<string | null>(null);
  const pendingBuildRef = useRef(false);
  const runBuildRef = useRef<() => Promise<void>>(async () => {});
  const autoSaveTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const currentProfile  = PROFILES[archiveProfile];
  const profileSize     = archiveProfile === "custom"
    ? (customSizeUnit === "MB" ? customSize / 1024 : customSizeUnit === "TB" ? customSize * 1024 : customSize)
    : (currentProfile ? currentProfile.size : 0);
  const effectiveCap    = +(profileSize * (1 - safetyMargin / 100)).toFixed(2);

  const addLog = (level: LogEntry["level"], message: string) => {
    setLogs(prev => [...prev, { id: ++_logId, level, message, time: nowTime() }]);
  };

  const appendHistory = useCallback((event: BuildHistoryEntry["event"], details?: Record<string, unknown>) => {
    setBuildHistory((prev) => {
      const next: BuildHistoryEntry = {
        id: `hist_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        event,
        details,
      };
      return [...prev, next].slice(-500);
    });
  }, []);

  const persistDuplicateDecision = useCallback((payload: { action: "keep-both" | "skipped"; files: string[]; exceptionKey?: string }) => {
    const timestamp = new Date().toISOString();
    const id = `dup_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 8)}`;
    const snapshot = persistDecisionState(duplicateDecisions, duplicateExceptions, {
      ...payload,
      id,
      timestamp,
    });
    setDuplicateDecisions(snapshot.decisions);
    setDuplicateExceptions(snapshot.exceptions);
    if (payload.action === "keep-both") {
      appendHistory("duplicates-resolved", { mode: "keep-both", files: payload.files.length });
    } else {
      appendHistory("duplicates-resolved", { mode: "skip", files: payload.files.length });
    }
    setProjectUpdatedAt(timestamp);
  }, [appendHistory, duplicateDecisions, duplicateExceptions]);

  const buildProjectData = useCallback((): ArchiveProject => ({
    schemaVersion: 3,
    version: appVersion || "2.3.0",
    projectId,
    createdAt: projectCreatedAt,
    updatedAt: projectUpdatedAt,
    projectName,
    sourceFolders,
    destFolder: destinations.length > 0 ? destinations[0].path : destFolder,
    destinations,
    archiveProfile,
    customSize,
    customSizeUnit,
    safetyMargin,
    generateThumbnails,
    thumbnailQuality,
    organizeBy,
    dateSource,
    dateSources,
    customExtensions,
    useCustomExtensions,
    rules,
    duplicateSettings,
    generatedDiscs,
    duplicateDecisions,
    duplicateExceptions,
    buildHistory,
    lastBuildOutputPath: lastBuildOutputPath || undefined,
  }), [
    appVersion,
    projectId,
    projectCreatedAt,
    projectUpdatedAt,
    projectName,
    sourceFolders,
    destFolder,
    destinations,
    archiveProfile,
    customSize,
    customSizeUnit,
    safetyMargin,
    generateThumbnails,
    thumbnailQuality,
    organizeBy,
    dateSource,
    dateSources,
    customExtensions,
    useCustomExtensions,
    rules,
    duplicateSettings,
    generatedDiscs,
    duplicateDecisions,
    duplicateExceptions,
    buildHistory,
    lastBuildOutputPath,
  ]);

  const applyProjectData = (project: ArchiveProject) => {
    suppressDirtyRef.current = true;
    setProjectId(project.projectId || createProjectId());
    setProjectCreatedAt(project.createdAt || new Date().toISOString());
    setProjectUpdatedAt(project.updatedAt || new Date().toISOString());
    setProjectName(project.projectName);
    setSourceFolders(project.sourceFolders);
    const loadedDests = project.destinations && project.destinations.length > 0
      ? project.destinations
      : project.destFolder.trim()
        ? [{ id: "dest_0", path: project.destFolder.trim(), order: 0 } as DestinationConfig]
        : [{ id: "dest_0", path: "", order: 0, status: "configured" as DestinationStatus }];
    setDestinations(loadedDests);
    destinationsRef.current = loadedDests;
    committedDestPathRef.current = {};
    setArchiveProfile(project.archiveProfile);
    setCustomSize(project.customSize);
    setCustomSizeUnit(project.customSizeUnit);
    setSafetyMargin(project.safetyMargin);
    setGenerateThumbnails(project.generateThumbnails);
    setThumbnailQuality(project.thumbnailQuality);
    setOrganizeBy(project.organizeBy);
    setDateSource(project.dateSource);
    setDateSources(project.dateSources ?? [project.dateSource]);
    setCustomExtensions(project.customExtensions ?? []);
    setUseCustomExtensions(project.useCustomExtensions ?? false);
    setRules(project.rules);
    setDuplicateSettings(project.duplicateSettings);
    setGeneratedDiscs(project.generatedDiscs ?? []);
    setDuplicateDecisions(project.duplicateDecisions ?? []);
    setDuplicateExceptions(project.duplicateExceptions ?? []);
    setBuildHistory(project.buildHistory ?? []);
    setDiscStartIndex(0);
    setIndexedFiles([]);
    setScanResult(null);
    setIndexedTotal(0);
    setScanStatus("idle");
    setScanPhase("idle");
    setScanProgress({ scanned: 0, directories: 0, filesCount: 0, total: 0 });
    setFilesPage(0);
    setLastScanId(null);
    setDuplicateGroups([]);
    setArchivePlan(null);
    setBuildStatus("idle");
    setBuildPaused(false);
    setCurrentStepName("");
    setCurrentStepIdx(-1);
    setBuildPercent(0);
    setFilesCopied(0);
    setEta("");
    setCurrentDisc("DISC_001");
    setBuildErrors([]);
    setCurrentBuildFile("");
    setLastBuildOutputPath(project.lastBuildOutputPath || null);
    lastBuildOutputRef.current = project.lastBuildOutputPath || null;
    setShowAllDiscs(false);
    setNeedsNewDestination(false);
    needsNewDestinationRef.current = false;
    setNeedsNewDestinationMsg(null);
    setCapacityInfo(null);
    setBuildCancelOpen(false);
    activeScanIdRef.current = null;
    pendingBuildRef.current = false;
    setTimeout(() => {
      suppressDirtyRef.current = false;
    }, 0);
  };

  const markProjectSaved = (project: ArchiveProject, path: string | null) => {
    lastSavedSnapshotRef.current = JSON.stringify(project);
    setProjectPath(path);
    setIsDirty(false);
  };

  const hasDesktopApi = !!window.archiveMaster;

  const ensureDesktopApi = () => {
    if (hasDesktopApi) return true;
    addLog("error", "Desktop features are not available. Please use the desktop application.");
    return false;
  };

  useEffect(() => {
    if (!autoScroll || !logRef.current) return;
    logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs, autoScroll]);

  useEffect(() => {
    const snapshot = JSON.stringify(buildProjectData());
    if (!lastSavedSnapshotRef.current) {
      lastSavedSnapshotRef.current = snapshot;
    }
    if (!suppressDirtyRef.current) {
      setIsDirty(snapshot !== lastSavedSnapshotRef.current);
    }
  }, [buildProjectData]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node))
        setFileMenuOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => { runBuildRef.current = runBuild; });
  useEffect(() => () => { if (intervalRef.current) clearInterval(intervalRef.current); }, []);

  useEffect(() => {
    const applyTheme = (theme: "dark" | "light" | "system") => {
      if (theme === "dark") {
        document.documentElement.classList.add("dark");
      } else if (theme === "light") {
        document.documentElement.classList.remove("dark");
      } else {
        const isDark = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
        if (isDark) document.documentElement.classList.add("dark");
        else document.documentElement.classList.remove("dark");
      }
    };

    applyTheme(appSettings.theme);

    if (appSettings.theme === "system" && typeof window !== "undefined" && window.matchMedia) {
      const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      const listener = (e: MediaQueryListEvent) => {
        if (appSettings.theme === "system") {
          if (e.matches) document.documentElement.classList.add("dark");
          else document.documentElement.classList.remove("dark");
        }
      };
      mediaQuery.addEventListener("change", listener);
      return () => mediaQuery.removeEventListener("change", listener);
    }
  }, [appSettings.theme]);

  useEffect(() => {
    const load = async () => {
      try {
        if (window.archiveMaster?.readSettingsFile) {
          const settings = await window.archiveMaster.readSettingsFile();
          if (settings) {
            const loadedLang = (settings.language as LanguageCode) || "en";
            const loadedTheme = (settings.theme as "dark" | "light" | "system") || "dark";
            setAppSettings(prev => ({ ...prev, ...settings, language: loadedLang, theme: loadedTheme }));
            setLanguage(loadedLang);
          }
        }
        if (window.archiveMaster?.readRecentProjects) {
          const recent = await window.archiveMaster.readRecentProjects();
          setRecentProjects(recent || []);
        }
        if (window.archiveMaster?.getVersion) {
          const version = await window.archiveMaster.getVersion();
          if (version) setAppVersion(version);
        }
      } catch (e) {
        console.error("Failed to load settings/recent projects", e);
      }
    };
    load();
  }, []);

  useEffect(() => {
    if (!window.archiveMaster?.onBuildProgress) return;
    const dispose = window.archiveMaster.onBuildProgress((payload) => {
      if (activeBuildIdRef.current && payload.buildId !== activeBuildIdRef.current) return;

      if (payload.status === "running" || payload.status === "started") {
        setBuildStatus("running");
        if (typeof payload.percent === "number") setBuildPercent(payload.percent);
        if (payload.currentStepName) {
          setCurrentStepName(payload.currentStepName);
          const stepIdx = BUILD_STEP_MAP[payload.currentStepName];
          if (typeof stepIdx === "number") setCurrentStepIdx(stepIdx);
        }
        if (payload.currentDisc) setCurrentDisc(payload.currentDisc);
        if (typeof payload.filesCopied === "number") setFilesCopied(Math.round(payload.filesCopied));
        if (payload.errors) setBuildErrors(payload.errors);
        if (payload.currentFile) setCurrentBuildFile(payload.currentFile);
        if (payload.warning) {
          addLog("warn", payload.warning);
        }
        if (payload.message) {
          addLog("info", payload.message);
        }
        if (payload.etaSeconds) {
          const m = Math.ceil(payload.etaSeconds / 60);
          setEta(`${m}m`);
        }
      }

      // MB50 / MB — destination capacity limit reached: the project is safely paused
      // and must continue on another destination. No false completion.
      const isExhaustion = payload.status === "needs-new-destination" ||
        (payload.status === "error" && (
          payload.needsNewDestination ||
          (payload as unknown as { code?: string }).code === "DESTINATION_CAPACITY_FAILURE" ||
          (payload as unknown as { code?: string }).code === "LARGE_FILE_INTERVENTION"
        ));

      if (isExhaustion) {
        setBuildStatus("paused");
        setBuildPaused(true);
        setEta("");
        setCurrentBuildFile("");
        if (payload.errors) setBuildErrors(payload.errors);
        setNeedsNewDestination(true);
        needsNewDestinationRef.current = true;
        setNeedsNewDestinationMsg(payload.message || payload.error || "Destination capacity limit reached. The project is safely paused. Connect/select another destination to continue.");

        // Mark exhausted destination(s) in project state (AM-GEMINI-003):
        const exhaustedPaths = new Set<string>();
        const pExh = (payload as any).exhaustedDestinations;
        if (Array.isArray(pExh)) {
          pExh.forEach((p: string) => {
            const trimmed = String(p || "").trim();
            if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) exhaustedPaths.add((trimmed.slice(0, 2).toUpperCase() + "\\").toLowerCase());
            else exhaustedPaths.add(trimmed.replace(/[\\/]+$/, "").toLowerCase());
          });
        }
        const singleExh = (payload as any).exhaustedDestination;
        if (typeof singleExh === "string" && singleExh.length > 0) {
          const trimmed = singleExh.trim();
          if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) exhaustedPaths.add((trimmed.slice(0, 2).toUpperCase() + "\\").toLowerCase());
          else exhaustedPaths.add(trimmed.replace(/[\\/]+$/, "").toLowerCase());
        }
        if (exhaustedPaths.size === 0 && destFolder) {
          const trimmed = destFolder.trim();
          if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) exhaustedPaths.add((trimmed.slice(0, 2).toUpperCase() + "\\").toLowerCase());
          else exhaustedPaths.add(trimmed.replace(/[\\/]+$/, "").toLowerCase());
        }

        setDestinations((prev) => {
          const updated = prev.map((d) => {
            const dNorm = d.path ? (/^[a-zA-Z]:[\\/]?$/.test(d.path.trim()) ? (d.path.trim().slice(0, 2).toUpperCase() + "\\").toLowerCase() : d.path.trim().replace(/[\\/]+$/, "").toLowerCase()) : "";
            if (dNorm && exhaustedPaths.has(dNorm)) {
              return { ...d, status: "exhausted" as DestinationStatus, usableBytes: 0 };
            }
            return d;
          });
          destinationsRef.current = updated;
          return updated;
        });

        setDestinationExhaustionOpen(true);
        if (payload.discs && payload.discs.length > 0) {
          setGeneratedDiscs((prev) => {
            const merged = [...prev];
            for (const d of payload.discs || []) {
              if (!merged.includes(d)) merged.push(d);
            }
            setDiscStartIndex(merged.length);
            return merged;
          });
        }
        addLog("warn", payload.message || payload.error || "Destination capacity limit reached. Select another destination to continue the project.");
        activeBuildIdRef.current = null;
        if (autoSaveTimerRef.current) {
          clearInterval(autoSaveTimerRef.current);
          autoSaveTimerRef.current = null;
        }
        setLastBuildOutcome(null);
        return;
      }

      if (payload.status === "complete") {
        setNeedsNewDestination(false);
        needsNewDestinationRef.current = false;
        setNeedsNewDestinationMsg(null);
        setBuildStatus("complete");
        setBuildPercent(100);
        setCurrentStepName("Complete");
        setEta("");
        setCurrentBuildFile("");
        if (payload.errors) setBuildErrors(payload.errors);
        const discList = payload.discs?.join(", ") ?? "unknown";
        if (payload.discs && payload.discs.length > 0) {
          setGeneratedDiscs((prev) => {
            const merged = [...prev];
            for (const d of payload.discs || []) {
              if (!merged.includes(d)) merged.push(d);
            }
            setDiscStartIndex(merged.length);
            return merged;
          });
          appendHistory("disc-generated", { discs: payload.discs });
          appendHistory("build-completed", { totalFiles: payload.totalFiles ?? 0, discs: payload.discs });
          appendHistory("catalog-generated", { discs: payload.discs });
        }
        addLog("success", `Archive build completed successfully.`);
        if (lastBuildOutputRef.current) {
          const parent = lastBuildOutputRef.current.split(/[\\/]/).slice(0, -1).join("\\");
          if (parent && !(appSettingsRef.current.historyFolders ?? []).includes(parent)) {
            const nextFolders = [...(appSettingsRef.current.historyFolders ?? []), parent];
            setAppSettings((s) => ({ ...s, historyFolders: nextFolders }));
            void window.archiveMaster?.writeSettingsFile?.({ historyFolders: nextFolders });
          }
        }
        addLog("success", `${payload.discs?.length ?? 0} discs created: ${discList}`);
        addLog("info", `Total: ${payload.totalFiles?.toLocaleString() ?? "0"} files copied.`);
        if (appSettingsRef.current.autoOpenReports && payload.discs?.[0] && lastBuildOutputRef.current) {
          const baseName = lastBuildOutputRef.current.split(/[\\/]/).filter(Boolean).pop() || "Archive";
          const rel = `Catalog ${baseName} - ${payload.discs[0]}.html`;
          void window.archiveMaster?.openCatalog?.(`${lastBuildOutputRef.current}\\${baseName} - ${payload.discs[0]}`, rel);
        }
        activeBuildIdRef.current = null;
        // Stop auto-save timer
        if (autoSaveTimerRef.current) {
          clearInterval(autoSaveTimerRef.current);
          autoSaveTimerRef.current = null;
        }
        setLastBuildOutcome("completed");
      }

      if (payload.status === "canceled") {
        setBuildStatus("idle");
        
        setBuildPaused(false);
        setNeedsNewDestination(false);
        needsNewDestinationRef.current = false;
        setNeedsNewDestinationMsg(null);
        addLog("warn", "Build canceled by user.");
        activeBuildIdRef.current = null;
        // Stop auto-save timer
        if (autoSaveTimerRef.current) {
          clearInterval(autoSaveTimerRef.current);
          autoSaveTimerRef.current = null;
        }
        setLastBuildOutcome("cancelled");
      }

      if (payload.status === "error") {
        setBuildStatus("idle");
        
        setBuildPaused(false);
        setEta("");
        setCurrentBuildFile("");
        setNeedsNewDestination(false);
        needsNewDestinationRef.current = false;
        setNeedsNewDestinationMsg(null);
        if (payload.errors) setBuildErrors(payload.errors);
        if (!payload.error && Array.isArray(payload.errors) && payload.errors.length > 0) {
          addLog("error", `Build completed with errors (${payload.errors.length}). Check the build report for details.`);
        } else {
          addLog("error", payload.error || "Build failed.");
        }
        activeBuildIdRef.current = null;
        // Stop auto-save timer
        if (autoSaveTimerRef.current) {
          clearInterval(autoSaveTimerRef.current);
          autoSaveTimerRef.current = null;
        }
        setLastBuildOutcome("failed");
      }
    });
    return () => dispose();
  }, []);

  useEffect(() => {
    if (!lastScanId || scanStatus !== "complete" || !window.archiveMaster) {
      setArchivePlan(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const validDestsInput = destinations.filter((d) => d.path && d.path.trim().length > 0).map((d) => ({ id: d.id, destinationId: d.id, path: d.path.trim(), order: d.order, usableBytes: d.usableBytes, usableCapacity: d.usableBytes, totalBytes: d.totalBytes, freeBytes: d.freeBytes }));
        const result = await window.archiveMaster!.buildPlan({
          destinations: validDestsInput,
          scanId: lastScanId,
          profileKey: archiveProfile,
          profileSizeGb: profileSize,
          sourceFolders,
          options: {
            organizeBy,
            customExtensions: useCustomExtensions ? customExtensions : undefined,
            dateSources: dateSources.length > 0 ? dateSources : undefined,
            neverSplitDay: rules.neverSplitDay,
            safetyMargin,
            generateThumbnails,
            thumbnailQuality,
            customSize: archiveProfile === "custom" ? customSize : undefined,
            customSizeUnit: archiveProfile === "custom" ? customSizeUnit : undefined,
            discStartIndex,
            destinations: validDestsInput,
          },
        });
        if (!cancelled) setArchivePlan(result);
      } catch (err) {
        if (!cancelled) {
          setArchivePlan(null);
          addLog("error", `Failed to build archive plan: ${err instanceof Error ? err.message : "Unknown error"}`);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lastScanId, scanStatus, archiveProfile, customSize, customSizeUnit, safetyMargin, generateThumbnails, thumbnailQuality, organizeBy, dateSources, customExtensions, rules.neverSplitDay, sourceFolders, useCustomExtensions, profileSize, discStartIndex, destinations]);

  useEffect(() => {
    if (pendingBuildRef.current && archivePlan && archivePlan.discs.length > 0) {
      pendingBuildRef.current = false;
      void runBuildRef.current();
    }
  }, [archivePlan]);

  // After a plan is generated, reflect the real (possibly collision-suffixed)
  // output folder name in the Project Name field, so the user knows which name
  // will actually be used (e.g. "My Archive" -> "My Archive-01").
  useEffect(() => {
    if (!archivePlan || archivePlan.discs.length === 0 || !destFolder || !window.archiveMaster) return;
    if (needsNewDestination || needsNewDestinationRef.current || buildStatus === "paused" || buildStatus === "running") return;
    void (async () => {
      try {
        const base = sanitizeProjectName(projectName);
        const natural = `${destFolder}\\${base}`;
        const st = await window.archiveMaster!.buildTargetStatus(natural, projectId);
        if (st.exists && !st.isResumable) {
          let resolved = natural;
          let idx = 1;
          while (true) {
            const cand = `${destFolder}\\${base}-${String(idx).padStart(2, "0")}`;
            const s2 = await window.archiveMaster!.buildTargetStatus(cand, projectId);
            if (!s2.exists || s2.isResumable) { resolved = cand; break; }
            idx += 1;
          }
          const resolvedName = resolved.split(/[\\/]/).pop() || base;
          if (resolvedName !== projectName) setProjectName(resolvedName);
        }
      } catch { /* non-fatal */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archivePlan, destFolder, projectId, needsNewDestination, buildStatus]);

  const maybeConfirmUnsaved = async (action: string) => {
    if (!isDirty) return true;
    return await showConfirm({
      title: "Unsaved Changes",
      message: `You have unsaved changes. Continue with ${action}?`,
      confirmLabel: action,
      cancelLabel: "Cancel",
      destructive: action === "Exit",
    });
  };

  const pickDirectoryForSource = async (idx: number) => {
    if (!ensureDesktopApi()) return;
    const result = await window.archiveMaster!.openDirectoriesDialog();
    if (result.canceled || result.paths.length === 0) return;
    for (const folder of result.paths) {
      const check = await window.archiveMaster!.validateDirectory(folder, "read");
      if (!check.ok) {
        addLog("error", `Source validation failed for ${folder}: ${check.error || "unknown error"}`);
        await showAlert({ title: "ArchiveMaster", message: check.error || `Directory permission denied: ${folder}` });
        return;
      }
    }
    setSourceFolders(prev => {
      const next = [...prev];
      next[idx] = result.paths[0];
      for (let i = 1; i < result.paths.length; i++) {
        if (!next.includes(result.paths[i])) next.push(result.paths[i]);
      }
      return Array.from(new Set(next));
    });
    addLog("info", `${result.paths.length} source folder(s) selected: ${result.paths.join("; ")}`);
  };

  const addRecentProject = (path: string) => {
    setRecentProjects(prev => {
      const next = [path, ...prev.filter(p => p !== path)].slice(0, 10);
      void window.archiveMaster?.writeSettingsFile?.({ recentProjects: next });
      return next;
    });
  };

  const saveProjectAs = async () => {
    if (!ensureDesktopApi()) return false;
    const dialogResult = await window.archiveMaster!.saveProjectDialog({
      defaultFileName: sanitizeProjectFileName(projectName),
    });
    if (dialogResult.canceled || !dialogResult.filePath) return false;
    const updatedAt = new Date().toISOString();
    const project = { ...buildProjectData(), updatedAt };
    await window.archiveMaster!.writeProjectFile(dialogResult.filePath, JSON.stringify(project, null, 2));
    setProjectUpdatedAt(updatedAt);
    markProjectSaved(project, dialogResult.filePath);
    addRecentProject(dialogResult.filePath);
    addLog("success", `Project saved: ${dialogResult.filePath}`);
    return true;
  };

  const saveProject = async () => {
    if (!ensureDesktopApi()) return false;
    const updatedAt = new Date().toISOString();
    const project = { ...buildProjectData(), updatedAt };
    if (!projectPath) {
      return saveProjectAs();
    }
    await window.archiveMaster!.writeProjectFile(projectPath, JSON.stringify(project, null, 2));
    setProjectUpdatedAt(updatedAt);
    markProjectSaved(project, projectPath);
    addRecentProject(projectPath);
    addLog("success", `Project saved: ${projectPath}`);
    return true;
  };

  // MB50.02-D — Destination Folders is the single user-facing destination
  // configuration surface. The Destination Manager (electron/destinationManager.cjs)
  // remains the internal authority: registration, physical identity, validation,
  // ordering, ownership and state. The renderer only presents the registry and
  // calls the existing IPC — it never invents identity or mutates the filesystem.

  const persistDestinations = async () => {
    // Only write the project file when a project path already exists. Without
    // one the user saves explicitly (Save Project / Save As), consistent with
    // the rest of the app; the dirty flag is set by buildProjectData tracking.
    if (!projectPath) return;
    const updatedAt = new Date().toISOString();
    const project = { ...buildProjectData(), updatedAt };
    await window.archiveMaster!.writeProjectFile(projectPath, JSON.stringify(project, null, 2));
    setProjectUpdatedAt(updatedAt);
    markProjectSaved(project, projectPath);
  };

  // Keep the legacy `destFolder` (used by build/scan/capacity) in sync with the
  // first active non-exhausted destination. destinations[] remains the canonical registry.
  const syncPrimaryFromDestinations = (next: DestinationConfig[]) => {
    const active = next.find((d) => d.status !== "exhausted" && d.path && d.path.trim().length > 0);
    if (active) {
      setDestFolder(active.path);
      destFolderRef.current = active.path;
    } else if (next.length > 0 && next[0].path) {
      setDestFolder(next[0].path);
      destFolderRef.current = next[0].path;
    } else {
      setDestFolder("");
      destFolderRef.current = "";
    }
  };

  // Register (or re-register/re-point) the destination at index i through the
  // Destination Manager authority: validation → physical identity → capacity →
  // usable (with the SINGLE Archive Configuration Safety Margin) → registered.
  const registerDestinationAt = async (i: number, path: string) => {
    if (!ensureDesktopApi()) return;
    const clean = path.trim().replace(/[\\/]+$/, "");
    if (!clean) return;
    const currentList = destinationsRef.current;
    const dup = currentList.some((d, idx) => idx !== i && d.path && d.path.trim().replace(/[\\/]+$/, "").toLowerCase() === clean.toLowerCase());
    if (dup) {
      addLog("error", "This destination folder is already registered.");
      return;
    }
    const res = await window.archiveMaster!.inspectDestinationManager(clean, undefined, undefined, safetyMargin, projectId || null);
    if (!res.ok || !res.registration) {
      addLog("error", `Destination rejected: ${res.error || "validation failed"}.`);
      return;
    }
    const reg = res.registration;
    setDestinations((prev) => {
      // Defensive guard: if index i points to a destination that is already exhausted
      // or already holds archived discs, never overwrite index i.
      // Instead, append the new destination as the next destination.
      let targetIdx = i;
      const existingAtI = prev[i];
      if (existingAtI && existingAtI.path && existingAtI.path.trim().length > 0) {
        const isExhausted = existingAtI.usableBytes !== undefined && existingAtI.usableBytes <= 0;
        const isContinuation = needsNewDestinationRef.current || discStartIndex > 0 || generatedDiscs.length > 0;
        if (isExhausted || (isContinuation && existingAtI.path.toLowerCase() !== clean.toLowerCase())) {
          targetIdx = prev.length;
        }
      }

      const targetRecord: DestinationConfig = {
        id: (targetIdx < prev.length && prev[targetIdx]?.id) || `dest_${Date.now().toString(36)}_${prev.length}`,
        order: targetIdx,
        path: reg.path,
        mediaId: reg.mediaId || undefined,
        identityReliability: reg.identityReliability || undefined,
        totalBytes: reg.totalBytes ?? undefined,
        freeBytes: reg.freeBytes ?? undefined,
        usableBytes: reg.usableBytes,
        status: "validated" as DestinationStatus,
        inspectedAt: reg.inspectedAt,
      };
      let next: DestinationConfig[];
      if (targetIdx < prev.length) {
        next = prev.map((d, idx) => (idx === targetIdx ? { ...d, ...targetRecord } : d));
      } else {
        next = [...prev, targetRecord];
      }
      committedDestPathRef.current[targetRecord.id] = reg.path;
      destinationsRef.current = next;
      syncPrimaryFromDestinations(next);
      return next;
    });
    addLog("success", `Destination registered: ${reg.path}`);
    void persistDestinations();
  };

  // Append a blank destination folder row. The user fills/browses its path; it is
  // registered (validated) through the Destination Manager on commit.
  const addDestinationFolder = () => {
    setDestinations((prev) => {
      const next = [...prev, { id: `dest_${Date.now().toString(36)}_${prev.length}`, path: "", order: prev.length, status: "configured" as DestinationStatus }];
      destinationsRef.current = next;
      return next;
    });
  };

  // Commit a destination folder row's path on blur: register a new/blank row or
  // re-point an existing row through the Destination Manager authority.
  const handleDestPathCommit = (i: number) => {
    const currentList = destinationsRef.current;
    const d = currentList[i];
    const clean = (d?.path || "").trim().replace(/[\\/]+$/, "");
    if (!clean) {
      setDestinations((prev) => {
        const next = prev.map((dd, idx) => (idx === i ? { ...dd, path: "" } : dd));
        destinationsRef.current = next;
        syncPrimaryFromDestinations(next);
        return next;
      });
      return;
    }
    if (!d) return;
    // If the edited path is identical to the last committed (registered) path,
    // nothing changed. Otherwise re-register/re-point through the DM authority.
    const committed = committedDestPathRef.current[d.id];
    if (d.mediaId && committed && committed === clean) return;
    void registerDestinationAt(i, clean);
  };

  // Browse/select a destination for row i; validates + registers immediately.
  const pickDestinationFor = async (i: number) => {
    if (!ensureDesktopApi()) return;
    const result = await window.archiveMaster!.openDirectoryDialog();
    if (result.canceled || !result.path) return;
    await registerDestinationAt(i, result.path);
  };

  const removeDestination = (id: string) => {
    delete committedDestPathRef.current[id];
    setDestinations((prev) => {
      const next = prev.filter((d) => d.id !== id).map((d, i) => ({ ...d, order: i }));
      destinationsRef.current = next;
      syncPrimaryFromDestinations(next);
      return next;
    });
    void persistDestinations();
  };

  const moveDestination = (id: string, dir: -1 | 1) => {
    setDestinations((prev) => {
      const idx = prev.findIndex((d) => d.id === id);
      if (idx < 0) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [rec] = next.splice(idx, 1);
      next.splice(target, 0, rec);
      const reordered = next.map((d, i) => ({ ...d, order: i }));
      destinationsRef.current = reordered;
      syncPrimaryFromDestinations(reordered);
      return reordered;
    });
    void persistDestinations();
  };

  const revalidateDestination = async (id: string) => {
    if (!ensureDesktopApi()) return;
    const rec = destinationsRef.current.find((d) => d.id === id);
    if (!rec) return;
    // MB50.02-C — the Archive Configuration Safety Margin is the single value;
    // a destination is re-validated with that system value, never a per-destination one.
    const res = await window.archiveMaster!.inspectDestinationManager(
      rec.path,
      undefined,
      undefined,
      safetyMargin,
      projectId || null,
    );
    if (!res.ok || !res.registration) {
      addLog("error", `Destination revalidation failed: ${res.error || "validation failed"}.`);
      return;
    }
    setDestinations((prev) => {
      const next = prev.map((d) => (d.id === id ? { ...d, status: "validated" as DestinationStatus } : d));
      destinationsRef.current = next;
      return next;
    });
    addLog("success", `Destination revalidated: ${res.registration.path}`);
  };

  const refreshAllDestinations = useCallback(async (currentDests?: DestinationConfig[]): Promise<DestinationConfig[]> => {
    const list = currentDests || destinationsRef.current;
    if (!window.archiveMaster?.inspectDestinationManager) return list;
    const updated = await Promise.all(
      list.map(async (d) => {
        if (!d.path || d.path.trim().length === 0) return d;
        const isExhausted = d.status === "exhausted";
        try {
          const res = await window.archiveMaster!.inspectDestinationManager(
            d.path.trim(),
            undefined,
            undefined,
            safetyMargin,
            projectId || null,
          );
          if (res.ok && res.registration) {
            return {
              ...d,
              path: res.registration.path,
              usableBytes: isExhausted ? 0 : res.registration.usableBytes,
              totalBytes: res.registration.totalBytes ?? d.totalBytes,
              freeBytes: res.registration.freeBytes ?? d.freeBytes,
              status: isExhausted ? ("exhausted" as DestinationStatus) : ("validated" as DestinationStatus),
              mediaId: res.registration.mediaId || d.mediaId,
              identityReliability: res.registration.identityReliability || d.identityReliability,
              inspectedAt: res.registration.inspectedAt,
            };
          }
        } catch {
          // Keep existing entry if inspect fails
        }
        return d;
      })
    );
    setDestinations(updated);
    destinationsRef.current = updated;
    syncPrimaryFromDestinations(updated);
    return updated;
  }, [safetyMargin, projectId]);

  const handleContinueAfterExhaustion = async () => {
    setIsContinuingAfterExhaustion(true);
    try {
      const refreshed = await refreshAllDestinations(destinationsRef.current);
      const nextActive = refreshed.find(
        (d) => d.status !== "exhausted" && d.path && d.path.trim().length > 0 && (d.usableBytes === undefined || d.usableBytes > 0)
      );
      if (!nextActive) {
        await showAlert({
          title: "ArchiveMaster",
          message: "Please configure and validate at least one destination folder with available disk space before continuing.",
        });
        return;
      }
      setDestFolder(nextActive.path);
      destFolderRef.current = nextActive.path;
      setDestinationExhaustionOpen(false);
      await startBuild();
    } catch (err) {
      addLog("error", `Continuation failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsContinuingAfterExhaustion(false);
    }
  };

  const openProject = async (filePath?: string) => {
    if (!ensureDesktopApi()) return;
    if (!await maybeConfirmUnsaved("Open Project")) return;
    const dialogResult = filePath
      ? { canceled: false, filePath }
      : await window.archiveMaster!.openProjectDialog();
    if (dialogResult.canceled || !dialogResult.filePath) return;
    {
      const base = (dialogResult.filePath.split(/[\\/]/).pop() || "").toLowerCase();
      const isJson = dialogResult.filePath.toLowerCase().endsWith(".json");
      const isArchive = dialogResult.filePath.toLowerCase().endsWith(".archive");
      if (isJson && !isArchive && base.startsWith("build-report")) {
        await showAlert({ title: "ArchiveMaster", message: "This file is not an ArchiveMaster project file. Build reports (build-report - Project.json) cannot be opened as projects. Please select a .archive file." });
        return;
      }
    }
    let parsed: ArchiveProject;
    try {
      const loaded = await window.archiveMaster!.readProjectFile(dialogResult.filePath);
      let data: unknown;
      try {
        data = JSON.parse(loaded.text);
      } catch {
        await showAlert({ title: "ArchiveMaster", message: "This file is not an ArchiveMaster project file." });
        return;
      }
      // MB50.05 — preserve the distinction between the CANONICAL .archive (the
      // build's persistent index) and the PROJECT CONFIGURATION file. Opening the
      // canonical archive as a project would lose the editable configuration
      // (Source Folders, Destinations, Archive Configuration) — reject it clearly
      // so the user opens the project configuration instead.
      if (data && typeof data === "object" && (data as { kind?: string }).kind === "ArchiveMaster Project Index") {
        await showAlert({
          title: "ArchiveMaster",
          message: "This file is the canonical build archive, not a project configuration file. Open the project configuration (which contains Source Folders, Destination Folders and Archive Configuration) to resume the project.",
        });
        return;
      }
      parsed = validateProject(data);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("Unsupported project schema version") || msg.includes("Project file is not a valid object")) {
        await showAlert({ title: "ArchiveMaster", message: "This file is not an ArchiveMaster project file." });
      } else {
        await showAlert({ title: "ArchiveMaster", message: msg });
      }
      return;
    }

    let projectToApply = parsed;
    let continuationOffset = 0;
    if ((parsed.generatedDiscs?.length || 0) > 0) {
      const action = await askExistingProjectAction(parsed.projectName);
      if (action === "cancel") return;
      if (action === "continue") {
        continuationOffset = parsed.generatedDiscs.length;
      } else {
        projectToApply = {
          ...parsed,
          generatedDiscs: [],
          duplicateDecisions: [],
          duplicateExceptions: [],
          buildHistory: [
            ...(parsed.buildHistory || []),
            {
              id: `hist_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 8)}`,
              timestamp: new Date().toISOString(),
              event: "project-created",
              details: { reason: "start-new-from-existing-config" },
            },
          ],
        };
      }
    }

    applyProjectData(projectToApply);
    setDiscStartIndex(continuationOffset);
    // MB50 — restore the prior build output folder so a multi-media
    // continuation can be detected after a restart.
    if (projectToApply.lastBuildOutputPath) {
      setLastBuildOutputPath(projectToApply.lastBuildOutputPath);
      lastBuildOutputRef.current = projectToApply.lastBuildOutputPath;
    }
    if (continuationOffset > 0) {
      appendHistory("project-resumed", { continuationOffset, projectPath: dialogResult.filePath });
    }
    markProjectSaved(projectToApply, dialogResult.filePath);
    addRecentProject(dialogResult.filePath);
    addLog("success", `Project loaded: ${dialogResult.filePath}`);
  };

  const openRecentProject = async (path: string) => {
    await openProject(path);
  };

  const newProject = async () => {
    if (!await maybeConfirmUnsaved("New Project")) return;
    applyProjectData(DEFAULT_PROJECT);
    const createdAt = new Date().toISOString();
    const nextProjectId = createProjectId();
    setProjectId(nextProjectId);
    setProjectCreatedAt(createdAt);
    setProjectUpdatedAt(createdAt);
    setGeneratedDiscs([]);
    setDuplicateDecisions([]);
    setDuplicateExceptions([]);
    setBuildHistory([]);
    setDiscStartIndex(0);
    markProjectSaved({
      ...DEFAULT_PROJECT,
      projectId: nextProjectId,
      createdAt,
      updatedAt: createdAt,
      version: appVersion || "2.3.0",
    }, null);
    setProjectName(suggestProjectName());
    if (appSettingsRef.current.defaultSourceFolder) {
      setSourceFolders([appSettingsRef.current.defaultSourceFolder]);
    }
    if (appSettingsRef.current.defaultDestinationFolder) {
      setDestFolder(appSettingsRef.current.defaultDestinationFolder);
      setDestinations([{ id: "dest_0", path: appSettingsRef.current.defaultDestinationFolder, order: 0 }]);
    } else {
      setDestinations([{ id: "dest_0", path: "", order: 0, status: "configured" }]);
    }
    setIndexedFiles([]);
    setScanResult(null);
    setIndexedTotal(0);
    setScanStatus("idle");
    setScanPhase("idle");
    setScanProgress({ scanned: 0, directories: 0, filesCount: 0, total: 0 });
    setFilesPage(0);
    setLastScanId(null);
    setDuplicateGroups([]);
    setArchivePlan(null);
    setLogs([]);
    addLog("info", `New project created: ${suggestProjectName()}`);
  };

  // closeProject removed — New Project already handles this (14.6)

  const startScan = async () => {
    if (!ensureDesktopApi()) return;
    if (sourceFolders.length === 0) {
      await showAlert({ title: "ArchiveMaster", message: "Select at least one source folder before scanning." });
      return;
    }
    for (const folder of sourceFolders) {
      const check = await window.archiveMaster!.validateDirectory(folder, "read");
      if (!check.ok) {
        addLog("error", `Cannot scan source ${folder}: ${check.error || "permission denied"}`);
        await showAlert({ title: "ArchiveMaster", message: check.error || `Cannot read source folder: ${folder}` });
        return;
      }
    }
    if (activeScanIdRef.current) {
      await window.archiveMaster!.closeScan(activeScanIdRef.current);
    }
    let started;
    setScanResult(null);
    try {
      started = await window.archiveMaster!.startScan(sourceFolders, {
        detectDuplicates: rules.detectDuplicates,
        dateSources: dateSources.length > 0 ? dateSources : [dateSource],
        dateSource: dateSources[0] ?? dateSource,
        extractExif: (dateSources[0] ?? dateSource) === "exif" || rules.includeExifInCatalog,
        imageHashMethods: duplicateSettings.enabled
          ? [
              ...(duplicateSettings.methods.aHash ? (["aHash"] as const) : []),
              ...(duplicateSettings.methods.dHash ? (["dHash"] as const) : []),
              ...(duplicateSettings.methods.pHash ? (["pHash"] as const) : []),
            ]
          : [],
        // MB50.03 — expose the configured destinations for live inspection and
        // the project home so a later scan of a built project can append its
        // scan record to the canonical .archive (additive, optional).
        // MB50.02-C — a destination carries no per-destination Safety Margin /
        // Custom Size; the SINGLE Archive Configuration Safety Margin is supplied.
        // MB50.02-E — only non-blank (real) destination folders are inspected;
        // an empty placeholder row is not a destination.
        destinations: destinations.filter((d) => d.path && d.path.trim().length > 0).map((d) => ({ id: d.id, path: d.path, order: d.order })),
        safetyMargin,
        // MB50.06 — pass the Archive Configuration Custom Size (DISC_ logical size,
        // a separate dimension from physical destination capacity) so the capacity
        // analysis can classify large-file conditions (CASE A/B/C).
        archiveProfile,
        customSize: archiveProfile === "custom" ? customSize : undefined,
        customSizeUnit: archiveProfile === "custom" ? customSizeUnit : undefined,
        indexRootPath: destFolder.trim() ? `${destFolder.trim()}\\${sanitizeProjectFileName(projectName)}` : undefined,
        projectName,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Scan failed to start";
      addLog("error", msg);
      await showAlert({ title: "ArchiveMaster", message: msg });
      setScanStatus("idle");
      return;
    }
    activeScanIdRef.current = started.scanId;
    setLastScanId(started.scanId);
    setScanStatus("running");
    setScanPhase("discovering");
    // MB50.02-F — auto-expand the Logs section when SCAN SOURCE begins so the
    // scan activity is visible; it stays expanded during the scan and remains
    // available afterward (the user may still collapse it manually).
    setLogOpen(true);
    setScanProgress({ scanned: 0, directories: 0, filesCount: 0, total: 0 });
    setIndexedTotal(0);
    setFilesPage(0);
    setDuplicateGroups([]);
    addLog("info", `Scanning source folders: ${sourceFolders.join("; ")}`);
    appendHistory("scan-performed", { sourceFoldersCount: sourceFolders.length });
  };

  const loadFilesPage = useCallback(async (scanId: string, page: number, pageSize: number) => {
    if (!window.archiveMaster) return;
    try {
      const result = await window.archiveMaster.loadScanPage(scanId, page * pageSize, pageSize);
      setIndexedFiles(result.files as IndexedFile[]);
      setIndexedTotal(result.total);
      setFilesPage(page);
    } catch (err) {
      addLog("error", `Failed to load files: ${err instanceof Error ? err.message : "Unknown error"}`);
    }
  }, []);

  useEffect(() => {
    if (!window.archiveMaster?.onScanProgress) return;
    const dispose = window.archiveMaster.onScanProgress((payload) => {
      if (activeScanIdRef.current && payload.scanId !== activeScanIdRef.current) return;

      if (payload.status === "started") {
        setScanStatus("running");
        setScanPhase("discovering");
        setScanProgress({ scanned: 0, directories: 0, filesCount: 0, total: 0 });
        setIndexedTotal(0);
        setFilesPage(0);
      }

      if (payload.status === "running") {
        setScanStatus("running");
        if (payload.phase) setScanPhase(payload.phase as "idle" | "discovering" | "metadata" | "hashing" | "complete");
        setScanProgress(prev => ({
          scanned: payload.scanned ?? prev.scanned,
          directories: payload.directories ?? prev.directories,
          filesCount: payload.filesCount ?? prev.filesCount,
          total: payload.total ?? prev.total,
        }));
      }

      if (payload.status === "complete") {
        setScanStatus("complete");
        setScanPhase("complete");
        setScanProgress(prev => ({
          scanned: payload.scanned ?? prev.scanned,
          directories: payload.directories ?? prev.directories,
          filesCount: payload.filesCount ?? prev.filesCount,
          total: payload.total ?? prev.total,
        }));
        if (payload.scanResult) {
          setScanResult(payload.scanResult);
        }
        const total = payload.filesCount || 0;
        setIndexedTotal(total);
        if (payload.files) {
          setIndexedFiles(payload.files as IndexedFile[]);
        }
        if (payload.duplicateGroups) {
          setDuplicateGroups(payload.duplicateGroups);
        }
        addLog("success", `Scan complete: ${total.toLocaleString()} files indexed.`);
        if (total > (payload.files?.length || 0) && lastScanId) {
          void loadFilesPage(lastScanId, 0, 250);
        }
        activeScanIdRef.current = null;
        if (pendingBuildRef.current && total === 0) {
          pendingBuildRef.current = false;
        }
      }

      if (payload.status === "canceled") {
        setScanStatus("canceled");
        setScanPhase("idle");
        addLog("warn", "Scan canceled by user.");
        activeScanIdRef.current = null;
        pendingBuildRef.current = false;
      }

      if (payload.status === "error") {
        setScanStatus("error");
        setScanPhase("idle");
        addLog("error", payload.error || "Scan failed.");
        activeScanIdRef.current = null;
        pendingBuildRef.current = false;
      }
    });
    return () => {
      dispose();
    };
  }, [lastScanId, loadFilesPage]);

  // MB47: reconnect to an application-owned Workspace Scan after a renderer
  // reload (or any full remount). The scan runs in main regardless of the page,
  // and this effect restores the active/completed job from the shared job
  // registry WITHOUT starting a second scan. Cancelled/failed jobs are never
  // resurrected.
  useEffect(() => {
    let alive = true;
    (async () => {
      const api = window.archiveMaster;
      if (!api?.listJobs || !api?.loadScanPage) return;
      const res = await api.listJobs().catch(() => null);
      if (!alive || !res?.ok) return;
      const scans = (res.jobs || []).filter((j) => j.type === "workspace-scan");
      const running = scans.find((j) => j.status === "running");
      if (running && running.meta?.scanId) {
        const scanId = running.meta.scanId as string;
        activeScanIdRef.current = scanId;
        setLastScanId(scanId);
        setScanStatus("running");
        setScanPhase((running.phase as "idle" | "discovering" | "metadata" | "hashing" | "complete") || "discovering");
        setScanProgress({
          scanned: running.counters?.scanned ?? 0,
          directories: running.counters?.directories ?? 0,
          filesCount: running.counters?.filesCount ?? 0,
          total: running.counters?.total ?? 0,
        });
        addLog("info", "Reconnected to a running Workspace Scan.");
      } else {
        const completed = scans.find((j) => j.status === "completed");
        if (completed && completed.meta?.scanId && !activeScanIdRef.current) {
          const scanId = completed.meta.scanId as string;
          // MB49-D: scanDatabases is in-memory and does NOT survive a full
          // application restart. Verify the scan index actually exists BEFORE
          // claiming a valid completed scan — otherwise plan:build would fail
          // with a false "No scan data available" error. If the data is gone,
          // be honest: leave the workspace ready for a fresh SCAN SOURCE.
          let hasData = { ok: true, available: false };
          if (api.scanHasData) {
            hasData = await api.scanHasData(scanId).catch(() => ({ ok: true, available: false }));
          }
          if (!hasData?.available) {
            addLog("warn", "A previous Workspace Scan was completed but its data is no longer available (it does not survive an application restart). Run SCAN SOURCE again before building.");
            return;
          }
          setLastScanId(scanId);
          setScanStatus("complete");
          setScanPhase("complete");
          setScanProgress({
            scanned: completed.counters?.scanned ?? 0,
            directories: completed.counters?.directories ?? 0,
            filesCount: completed.counters?.filesCount ?? 0,
            total: completed.counters?.total ?? 0,
          });
          const page = await api.loadScanPage(scanId, 0, 250).catch(() => null);
          if (page && alive) {
            setIndexedFiles(page.files as IndexedFile[]);
            setIndexedTotal(page.total);
          }
          addLog("info", "Restored a completed Workspace Scan.");
        }
      }
    })();
    return () => { alive = false; };
  }, []);

  const cancelScan = async () => {
    if (!ensureDesktopApi()) return;
    if (!activeScanIdRef.current) return;
    await window.archiveMaster!.cancelScan(activeScanIdRef.current);
  };

  const handleFileMenuAction = async (label: string) => {
    setFileMenuOpen(false);
    setRecentMenuOpen(false);
    try {
      if (label === "New Project") {
        newProject();
      } else if (label === "Open Project") {
        await openProject();
      } else if (label === "Save Project") {
        await saveProject();
      } else if (label === "Save Project As...") {
        await saveProjectAs();
      } else if (label === "Project Properties") {
        setPropertiesOpen(true);
      } else if (label === "Exit") {
        if (await maybeConfirmUnsaved("Exit")) window.close();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown file operation error";
      addLog("error", message);
      await showAlert({ title: "ArchiveMaster", message });
    }
  };

  const startBuild = async () => {
    if (!ensureDesktopApi()) return;
    if (!destFolder) {
      await showAlert({ title: "ArchiveMaster", message: "Select a destination folder before building." });
      return;
    }
    if (sourceFolders.length === 0) {
      await showAlert({ title: "ArchiveMaster", message: "Select at least one source folder before building." });
      return;
    }
    if (indexedFiles.length === 0 || scanStatus !== "complete") {
      pendingBuildRef.current = true;
      if (activeScanIdRef.current) {
        addLog("info", "Waiting for the running source scan to finish before building.");
        return;
      }
      await startScan();
      return;
    }
    await runBuild();
  };

  // MB50 — destination capacity summary. Read-only main-process inspection of
  // the chosen destination; the renderer never mutates anything here. The main
  // process remains the authoritative capacity decision for the actual build.
  const refreshCapacity = useCallback(async () => {
    if (!ensureDesktopApi()) {
      setCapacityInfo(null);
      return;
    }
    const validDests = destinations.filter((d) => d.path && d.path.trim().length > 0);
    if (validDests.length === 0 && !destFolder) {
      setCapacityInfo(null);
      return;
    }

    const pathsToInspect = validDests.length > 0
      ? validDests.map((d) => d.path.trim())
      : (destFolder ? [destFolder.trim()] : []);

    let totalBytes = 0;
    let freeBytes = 0;
    let reservedBytes = 0;
    let safeUsableBytes = 0;
    let fsTypeLabel = "";
    let validCount = 0;

    for (const p of pathsToInspect) {
      const insp = await window.archiveMaster!.inspectDestination(p, undefined, undefined, safetyMargin).catch(() => null);
      if (insp && insp.ok && typeof insp.safeUsableBytes === "number") {
        totalBytes += insp.totalBytes ?? 0;
        freeBytes += insp.freeBytes ?? 0;
        reservedBytes += insp.reservedBytes ?? 0;
        safeUsableBytes += insp.safeUsableBytes ?? 0;
        if (!fsTypeLabel) fsTypeLabel = insp.fsTypeLabel || "";
        validCount += 1;
      }
    }

    if (validCount === 0) {
      setCapacityInfo(null);
      return;
    }

    const info: CapacityInfo = {
      totalBytes,
      freeBytes,
      reservedBytes,
      safeUsableBytes,
      safetyMarginPercent: safetyMargin ?? 5,
      fsTypeLabel: validCount > 1 ? `${validCount} destinations` : fsTypeLabel,
    };
    if (archivePlan && archivePlan.projectedTotalBytes) {
      info.estimatedProjectBytes = archivePlan.projectedTotalBytes;
      const overhead = 2 * 1024 * 1024;
      let acc = 0;
      let fit = 0;
      for (const d of archivePlan.discs || []) {
        const cost = (d.projectedTotalBytes ?? d.totalBytes ?? 0) + overhead;
        if (acc + cost > info.safeUsableBytes) break;
        acc += cost;
        fit += 1;
      }
      info.fitsFully = acc > 0 && fit >= (archivePlan.discs?.length || 0) && info.safeUsableBytes >= archivePlan.projectedTotalBytes;
      info.fitCount = fit;
      info.fitFiles = archivePlan.discs?.slice(0, fit).reduce((s, d) => s + (d.filesCount || 0), 0) ?? null;
    }
    setCapacityInfo(info);
  }, [destFolder, destinations, safetyMargin, archivePlan]);

  useEffect(() => {
    void refreshCapacity();
  }, [refreshCapacity]);

  const runBuild = async () => {
    if (!archivePlan || archivePlan.discs.length === 0) {
      await showAlert({ title: "ArchiveMaster", message: "No archive plan yet. Set your options and scan source folders first." });
      return;
    }
    const targetFolder = destFolderRef.current || destFolder;
    const check = await window.archiveMaster!.validateDirectory(targetFolder, "write");
    if (!check.ok) {
      addLog("error", `Cannot write to destination: ${check.error || "permission denied"}`);
      await showAlert({ title: "ArchiveMaster", message: check.error || "Cannot write to destination folder." });
      return;
    }

    const space = await window.archiveMaster!.checkDiskSpace(targetFolder);

    if (activeBuildIdRef.current) {
      await window.archiveMaster!.cancelBuild(activeBuildIdRef.current);
    }

    tickRef.current = 0;
    stepTickRef.current = 0;
    stepIdxRef.current = 0;
    setBuildPercent(0);
    setFilesCopied(0);
    setCurrentStepIdx(-1);
    setCurrentDisc("DISC_001");
    setBuildStatus("running");
    
    setBuildPaused(false);
    setLastBuildOutcome(null);
    setEta("");
    addLog("info", `Starting build: ${projectName}`);
    const p = PROFILES[archiveProfile];
    addLog("info", `Profile: ${p ? p.label : archiveProfile} → Effective: ${effectiveCap} GB`);
    addLog("info", `Organize by: ${organizeBy}`);

    const baseName = sanitizeProjectName(projectName);

    // MB50 — multi-media continuation detection. When the project reached a
    // destination capacity limit (or was interrupted mid-way across media), a
    // build on a DIFFERENT destination continues from the first unarchived disc
    // rather than starting over. Only applies when the project already wrote
    // discs elsewhere and the new destination differs from the prior output.
    let continuationStatePath: string | null = null;
    let continuationRootPath: string | null = null;
    let isMultiDestContinuation = false;
    const priorOutputPath = lastBuildOutputRef.current || lastBuildOutputPath;
    if (priorOutputPath && (needsNewDestination || needsNewDestinationRef.current)) {
      const probe = await window.archiveMaster!.buildStateProbe(priorOutputPath).catch(() => null);
      if (probe && probe.ok && probe.exists && (probe.projectId === null || !projectId || probe.projectId === projectId) && !probe.completed && (probe.discStartIndex || 0) >= 0) {
        isMultiDestContinuation = true;
        continuationStatePath = `${priorOutputPath}\\.archive-state.json`;
        continuationRootPath = priorOutputPath;
        addLog("info", `Continuing project on another destination (${probe.discStartIndex} of ${archivePlan.discs.length} discs already archived).`);
      }
    }

    let outputPath = `${targetFolder}\\${baseName}`;
    if (window.archiveMaster) {
      // 14.9: identity-aware target resolution. A state belonging to ANOTHER
      // project is never resumable — pick the next suffixed folder instead.
      const status = await window.archiveMaster.buildTargetStatus(outputPath, projectId);
      const resumableMine = status.exists && status.isResumable;
      if (isMultiDestContinuation && status.exists && !resumableMine) {
        // The destination already has another project's folder → unsafe.
        setBuildStatus("idle");
        await showAlert({ title: "ArchiveMaster", message: `The destination already contains a "${baseName}" folder from another project. Choose an empty destination to continue.` });
        return;
      }
      if (status.exists && !resumableMine && !isMultiDestContinuation) {
        let idx = 1;
        while (true) {
          const candidate = `${targetFolder}\\${baseName}-${String(idx).padStart(2, "0")}`;
          const st = await window.archiveMaster.buildTargetStatus(candidate, projectId);
          if (!st.exists || st.isResumable) { outputPath = candidate; break; }
          if (st.exists && st.isResumable) { outputPath = candidate; break; }
          idx += 1;
        }
        addLog("info", `Output folder already exists; using ${outputPath}`);
        // Update project name to reflect the resolved collision-suffixed name
        const resolvedName = outputPath.split(/[\\/]/).pop() || baseName;
        if (resolvedName !== projectName) {
          setProjectName(resolvedName);
        }
      } else if (resumableMine && !isMultiDestContinuation) {
        // 14.9: explicit resume choice — never resume silently.
        const prog = status.progress;
        const progTxt = prog ? `${prog.filesCopied}/${prog.totalFiles ?? "?"} files${prog.currentDisc ? ` on ${prog.currentDisc}` : ""}` : "progress unknown";
        const action = await askExistingProjectAction(projectName);
        if (action === "cancel") { setBuildStatus("idle"); return; }
        if (action === "new") {
          let idx = 1;
          while (true) {
            const candidate = `${targetFolder}\\${baseName}-${String(idx).padStart(2, "0")}`;
            const st = await window.archiveMaster.buildTargetStatus(candidate, projectId);
            if (!st.exists || st.isResumable) { outputPath = candidate; break; }
            idx += 1;
          }
          addLog("info", `Starting a new build in ${outputPath} (previous interrupted build kept at ${targetFolder}\\${baseName})`);
          // Update project name to reflect the resolved collision-suffixed name
          const resolvedName = outputPath.split(/[\\/]/).pop() || baseName;
          if (resolvedName !== projectName) {
            setProjectName(resolvedName);
          }
          pendingForceFreshRef.current = true;
        } else {
          addLog("info", `Resuming previous build: ${progTxt}`);
        }
      }
    }
    setLastBuildOutputPath(outputPath);
    lastBuildOutputRef.current = outputPath;

    try {
      if (!lastScanId) {
        throw new Error("No scan data available. Scan a source folder first.");
      }
      const currentDests = await refreshAllDestinations();
      const validDestsInput = currentDests
        .filter((d) => d.path && d.path.trim().length > 0)
        .map((d) => ({
          id: d.id,
          destinationId: d.id,
          path: d.path.trim(),
          order: d.order,
          usableBytes: d.status === "exhausted" ? 0 : d.usableBytes,
          usableCapacity: d.status === "exhausted" ? 0 : d.usableBytes,
          totalBytes: d.totalBytes,
          freeBytes: d.freeBytes,
          status: d.status,
        }));
      const planResult = await window.archiveMaster!.buildPlan({
        destinations: validDestsInput,
        scanId: lastScanId,
        profileKey: archiveProfile,
        profileSizeGb: profileSize,
        sourceFolders,
        options: {
          organizeBy,
          customExtensions: useCustomExtensions ? customExtensions : undefined,
          dateSources: dateSources.length > 0 ? dateSources : undefined,
          neverSplitDay: rules.neverSplitDay,
          safetyMargin,
          generateThumbnails,
          thumbnailQuality,
          customSize: archiveProfile === "custom" ? customSize : undefined,
          customSizeUnit: archiveProfile === "custom" ? customSizeUnit : undefined,
          destinations: validDestsInput,
        },
      });

      if (planResult.oversizedFiles && planResult.oversizedFiles.length > 0) {
        const proceed = await askOversizedConfirmation(
          planResult.oversizedFiles,
          planResult.effectiveCapacityBytes || 0
        );
        if (!proceed) {
          addLog("info", "Build cancelled by user during oversized files review.");
          setBuildStatus("idle");
          return;
        }
        addLog("warn", `Proceeding with build containing ${planResult.oversizedFiles.length} oversized file(s) on dedicated discs.`);
      }

      // Multi-destination capacity awareness: evaluate whether configured destinations
      // can accommodate the next archive unit. This is NEVER a hard block — the build
      // execution engine handles destination exhaustion at runtime via the exhaustion
      // flow (pause → show modal → user adds destination → continue). The project
      // must never be blocked merely because its total size exceeds one destination.
      const firstDisc = planResult.discs && planResult.discs.length > 0 ? planResult.discs[0] : null;
      const firstDiscCost = firstDisc ? (firstDisc.projectedTotalBytes || firstDisc.totalBytes || 0) : 0;
      const anyDestCanStart = validDestsInput.some((d) => (d.usableBytes ?? 0) >= firstDiscCost && (d.usableBytes ?? 0) > 0) || (space.ok && space.availableBytes >= firstDiscCost);

      const aggregateUsable = (planResult.destinations || []).reduce((sum, d) => sum + (d.usableCapacity || 0), 0);

      if (!anyDestCanStart && firstDiscCost > 0 && !isMultiDestContinuation) {
        // No configured destination can currently hold the next disc unit.
        // This is NOT a hard block — the build will start and immediately enter
        // the destination exhaustion flow, allowing the user to add a destination
        // with sufficient space. Log the condition for diagnostics.
        addLog("warn", `No configured destination has enough space for the next archive disc (${firstDisc?.label || "DISC_001"}): needs ${formatBytes(firstDiscCost)}, best available ${formatBytes(Math.max(space.availableBytes, ...validDestsInput.map((d) => d.usableBytes ?? 0)))}. The build will start and request additional destinations as needed.`);
      } else if (aggregateUsable > 0 && aggregateUsable < planResult.projectedTotalBytes && !isMultiDestContinuation) {
        addLog("info", `Project size (${formatBytes(planResult.projectedTotalBytes)}) exceeds current configured destination space (${formatBytes(aggregateUsable)}). Build will proceed and rollover or request additional destinations as space is used.`);
      }

      const statePath = `${outputPath}\\.archive-state.json`;
      const started = await window.archiveMaster!.startBuild(planResult.planId, {
        outputPath,
        projectPath,
        statePath,
        verifyAfterCopy: rules.verifyAfterCopy,
        generateCatalog: rules.generateCatalog,
        generateLabels: rules.generateLabels,
        includeExifInCatalog: rules.includeExifInCatalog,
        generateThumbnails,
        thumbnailQuality,
        sourceFolders,
        destinations: validDestsInput,
        exhaustedDestinations: currentDests.filter((d) => d.status === "exhausted").map((d) => d.path.trim()),
        parallelCopies: Math.min(16, Math.max(1, Math.round(appSettingsRef.current.parallelCopyThreads || 4))),
        projectId,
        projectName,
        // MB50.02-C — single source of truth: the authoritative write capacity
        // uses the Archive Configuration Safety Margin (the system value, not a
        // per-destination margin). No per-destination Custom Size cap exists.
        destinationId: destinations[0]?.id,
        destinationCapacity: { safetyMarginPercent: safetyMargin },
        forceFresh: pendingForceFreshRef.current || undefined,
        createdAt: projectCreatedAt || undefined,
        ...(isMultiDestContinuation && continuationStatePath
          ? { continuationStatePath, indexRootPath: continuationRootPath || undefined }
          : {}),
      });
      pendingForceFreshRef.current = false;
      activeBuildIdRef.current = started.buildId;
      if (started.resumed) {
        addLog("info", `Resuming previous build (${started.skippedCount ?? 0} files already copied).`);
      }
      // Start auto-save timer
      if (appSettingsRef.current.autoSaveEnabled) {
        const intervalMs = appSettingsRef.current.autoSaveInterval * 60 * 1000;
        autoSaveTimerRef.current = setInterval(() => {
          if (activeBuildIdRef.current) {
            void saveCurrentOperation().catch(() => {});
          }
        }, intervalMs);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to start build";
      addLog("error", message);
      await showAlert({ title: "ArchiveMaster", message });
      setBuildStatus("idle");
      
    }
  };

  const stopBuild = async () => {
    if (activeBuildIdRef.current) {
      await window.archiveMaster!.cancelBuild(activeBuildIdRef.current);
    }
    setBuildStatus("idle");
    
    setBuildPaused(false);
    addLog("warn", "Build cancelled by user.");
  };

  // MB49-E F2 / MB50 follow-up — "Save Project & Close": saves the project,
  // stops the running build honestly (an interrupted build cannot resume the
  // exact byte/file operation), then RESETS the workspace to a clean
  // new-project state WITHOUT closing the application. The project data remains
  // safely saved; the user stays inside ArchiveMaster ready for a new project.
  const saveProjectAndClose = async () => {
    setBuildCancelOpen(false);
    // MB50.05 — stop the running build FIRST so no active build/job is left
    // running while the project is saved and the workspace is reset. Then save
    // the project configuration (if it fails, log honestly but still reset).
    await stopBuild();
    try {
      await saveProject();
      addLog("info", "Project saved.");
    } catch (e) {
      addLog("error", `Failed to save project: ${e instanceof Error ? e.message : "Unknown error"}`);
    }
    await newProject();
    if (mainContentRef.current) {
      mainContentRef.current.scrollTop = 0;
    }
    addLog("info", "Workspace reset. Ready for a new project.");
  };

  const pauseBuild = async () => {
    if (!activeBuildIdRef.current) return;
    await window.archiveMaster!.pauseBuild(activeBuildIdRef.current);
    setBuildPaused(true);
    addLog("info", "Build paused by user.");
  };

  const resumeBuild = async () => {
    if (!activeBuildIdRef.current) return;
    await window.archiveMaster!.resumeBuild(activeBuildIdRef.current);
    setBuildPaused(false);
    addLog("info", "Build resumed.");
  };

  const saveBuildProgress = async () => {
    if (!activeBuildIdRef.current) return;
    await window.archiveMaster!.saveBuildProgress(activeBuildIdRef.current);
    addLog("success", "Build progress saved.");
  };

  // MB50.02-F — AUTOMATIC build checkpoint persistence. The canonical project
  // `.archive` is created/updated automatically by the build (main-process
  // buildIndexWriter -> writeIndexCopies) inside the project destination folder.
  // Therefore an AUTOMATIC checkpoint MUST NEVER open a native Save dialog. We
  // persist the build state (saveBuildProgress) and, only when a project file
  // already exists, the project configuration — without ever invoking the
  // user-facing Save As path (which would open dialog.showSaveDialog for the
  // canonical `<Project>.archive`). Explicit user "Save Project / Save As"
  // actions remain unaffected.
  const saveCurrentOperation = async () => {
    await saveBuildProgress();
    if (projectPath) {
      await saveProject().catch(() => {});
    }
    addLog("success", "Current operation saved (build state checkpoint).");
  };

  function sanitizeProjectName(name: string): string {
    return name.replace(/[\\/:*?"<>|]/g, "_").trim() || "Archive";
  }

  const logLevelColor = (level: LogEntry["level"]) => {
    if (level === "success") return "text-success";
    if (level === "warn")    return "text-warning";
    if (level === "error")   return "text-error";
    return "text-foreground-subtle";
  };

  const toggleRule = (k: keyof typeof rules) => {
    setRules(p => {
      const next = { ...p, [k]: !p[k] };
      if (k === "detectDuplicates") {
        setDuplicateSettings(d => ({ ...d, enabled: next.detectDuplicates }));
      }
      return next;
    });
  };

  // ─── Nav ────────────────────────────────────────────────────────────────────

  type NavEntry = [Page, React.ElementType, string];
  const navGroups: { label?: string; items: NavEntry[] }[] = [
    { items: [["workspace", Layers, t(language, "workspace")]] },
    { label: t(language, "browse"), items: [["files", HardDrive, t(language, "files")], ["find-duplicates", ScanSearch, t(language, "findDuplicates")], ["catalog", Eye, "Catalog Viewer"], ["search", Search, t(language, "search")]] },
    { label: "Review", items: [["reports", BookOpen, t(language, "reports")], ["history", History, "Build History"], ["recovery", RotateCcw, "Recovery History"]] },
    { label: "System", items: [["settings", Settings, t(language, "settings")]] },
  ];

  // ─── Page: Workspace ────────────────────────────────────────────────────────

  function WorkspacePage() {
    return (
      <div className="mx-auto max-w-[860px] px-6 py-6 pb-16 space-y-5">
        <PageHeader
          className="px-0 pt-0 pb-1"
          title="Archive Project"
          tooltip="Choose where files come from and where the archive will be created, then review and build."
        />

        {/* 1. Source & Destination */}
        <Section
          title="Source & Destination"
          description="Where your files come from, and where the archive will be created."
        >
          <div className="space-y-4">
            <Field label="Project Name">
              <Input value={projectName} onChange={e => setProjectName(e.target.value)} />
            </Field>
            <Field label="Source Folders">
              <div className="space-y-2">
                {sourceFolders.map((folder, idx) => (
                  <FolderInput
                    key={`${folder}-${idx}`}
                    value={folder}
                    onChange={(value) => {
                      const next = [...sourceFolders];
                      next[idx] = value;
                      setSourceFolders(next);
                    }}
                    placeholder="Browse or type a folder path"
                    onBrowse={() => { void pickDirectoryForSource(idx); }}
                    onRemove={sourceFolders.length > 1 ? () => {
                      const next = [...sourceFolders];
                      next.splice(idx, 1);
                      setSourceFolders(next);
                    } : undefined}
                  />
                ))}
                <Button variant="outline" size="sm" onClick={() => setSourceFolders(prev => [...prev, ""])}>
                  + Add source folder
                </Button>
              </div>
            </Field>
            <Field label="Destination Folders">
              <div className="space-y-2">
                {destinations.map((d, i) => (
                  <div key={d.id} className="rounded-md border border-border bg-surface-secondary/50 px-2.5 py-2 text-caption">
                    <FolderInput
                      value={d.path}
                      onChange={(v) => {
                        const next = destinations.map((dd, idx) => (idx === i ? { ...dd, path: v } : dd));
                        setDestinations(next);
                      }}
                      onBlurCommit={() => handleDestPathCommit(i)}
                      placeholder="Browse or type a destination folder path"
                      onBrowse={() => { void pickDestinationFor(i); }}
                      onRemove={destinations.length > 1 ? () => removeDestination(d.id) : undefined}
                    />
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-foreground-muted">
                      <span title={d.mediaId || ""}>Identity: {(d.mediaId || "—").slice(0, 18)}</span>
                      <span>Capacity: {formatBytes(d.usableBytes ?? 0)}</span>
                      <span className={d.status === "validated" ? "text-success" : ""}>{d.status || "configured"}</span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-1">
                      <Button variant="outline" size="sm" disabled={i === 0} onClick={() => moveDestination(d.id, -1)}>Up</Button>
                      <Button variant="outline" size="sm" disabled={i === destinations.length - 1} onClick={() => moveDestination(d.id, 1)}>Down</Button>
                      {/* Revalidation is automated; button visually hidden while maintaining underlying logic */}
                      <Button variant="outline" size="sm" className="hidden" onClick={() => { void revalidateDestination(d.id); }}>Revalidate</Button>
                    </div>
                  </div>
                ))}
                <Button variant="outline" size="sm" onClick={addDestinationFolder}>
                  + Add destination folder
                </Button>
              </div>
            </Field>
            <DestinationStorageMeter
              destinationPath={
                destinations.filter((d) => d.path && d.path.trim().length > 0).length > 1
                  ? `${destinations.filter((d) => d.path && d.path.trim().length > 0).length} Destination Folders (${destinations.filter((d) => d.path && d.path.trim().length > 0).map((d) => d.path.trim()).join(", ")})`
                  : (destFolder || (destinations[0]?.path ?? ""))
              }
              availableBytes={capacityInfo?.freeBytes ?? destinations.reduce((sum, d) => sum + (d.usableBytes || 0), 0)}
              projectedArchiveBytes={archivePlan?.projectedTotalBytes ?? archivePlan?.totalBytes}
              safeUsableBytes={capacityInfo?.safeUsableBytes}
            />
          </div>
        </Section>

        {/* 2. Archive Configuration */}
        <Section title="Archive Configuration" tooltip="Capacity profile and safety margin.">
          <div className="space-y-5">
            <Field label="Archive Profile">
              <div className="grid grid-cols-4 gap-2">
                {(Object.keys(PROFILES) as ArchiveProfile[]).map(p => (
                  <OptionCard
                    key={p}
                    selected={archiveProfile === p}
                    indicator="none"
                    icon={<ProfileIcon category={PROFILES[p].category} />}
                    title={PROFILES[p].label}
                    onClick={() => setArchiveProfile(p)}
                  />
                ))}
              </div>
            </Field>
            {archiveProfile === "custom" && (
              <Field label="Custom Size">
                <div className="flex items-center gap-3">
                  <Input
                    type="number"
                    value={customSize}
                    onChange={e => { const v = Number(e.target.value); if (!isNaN(v)) setCustomSize(Math.max(1, v)); }}
                    className="w-24 font-mono text-center"
                  />
                  <select
                    value={customSizeUnit}
                    onChange={e => setCustomSizeUnit(e.target.value as CustomSizeUnit)}
                    className="h-9 rounded-lg border border-border-subtle bg-surface px-2 text-body text-foreground focus:border-accent focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <option value="GB">GB</option>
                    <option value="MB">MB</option>
                    <option value="TB">TB</option>
                  </select>
                </div>
              </Field>
            )}
            <Field label="Safety Margin" hint="How much space to reserve on each disc as a safety buffer.">
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  value={safetyMargin}
                  min={0} max={30}
                  onChange={e => setSafetyMargin(Math.min(30, Math.max(0, Number(e.target.value))))}
                  className="w-24 font-mono text-center"
                />
                <span className="text-body text-foreground-muted">%</span>
              </div>
            </Field>
          </div>
        </Section>

        {/* 3. Thumbnails & Capacity */}
        <Section title="Thumbnails & Capacity" tooltip="Estimated capacity and preview thumbnails.">
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-md border border-border bg-surface-secondary px-4 py-2.5">
              <div className="text-center">
                <div className="text-label font-medium uppercase tracking-wide text-foreground-subtle">Capacity</div>
                <div className="mt-0.5 text-body font-medium">{profileSize} GB</div>
              </div>
              <ChevronRight size={14} className="mx-2 text-foreground-subtle" aria-hidden />
              <div className="text-center">
                <div className="text-label font-medium uppercase tracking-wide text-foreground-subtle">Effective</div>
                <div className="mt-0.5 text-body font-semibold text-accent">{effectiveCap} GB</div>
              </div>
            </div>

            {/* 14.9: thumbnails form their own coherent sub-section */}
            <div className="space-y-3 border-t border-border pt-4" data-thumbnails-section>
              <label className="flex w-fit cursor-pointer select-none items-center gap-2 text-body text-foreground">
                <input type="checkbox" checked={generateThumbnails} onChange={e => setGenerateThumbnails(e.target.checked)} className="size-4 rounded border-border-subtle text-accent focus:ring-accent/20" />
                Generate thumbnails
              </label>
              <label className="ml-6 flex items-center gap-2 text-body text-foreground-muted">
                Quality:
                <Input
                  type="number"
                  min={1} max={100}
                  value={thumbnailQuality}
                  onChange={e => { const n = Number(e.target.value); if (Number.isInteger(n)) setThumbnailQuality(Math.min(100, Math.max(1, n))); }}
                  className="w-20 font-mono text-center"
                />
                %
              </label>
            </div>
          </div>
        </Section>

        {/* 4. File Organization */}
        <Section title="File Organization" tooltip="How files are grouped and which files are included.">
          <div className="space-y-5">
            <Field label="Organize By">
              <div className="grid grid-cols-2 gap-2">
                {([
                  ["original",       "Original Structure",   "Preserve existing folders"],
                  ["year",           "Year",                  "2024/"],
                  ["year-month",     "Year / Month",          "2024/01/"],
                  ["year-month-day", "Year / Month / Day",    "2024/01/01/"],
                  ["extension",      "Extension",             "jpg/, mp4/, pdf/"],
                  ["category",       "Category",              "Photos/, Videos/, Docs/"],
                  ["category-year",  "Category + Year",       "Photos/2024/"],
                ] as [OrganizeBy, string, string][]).map(([v, label, hint]) => (
                  <OptionCard
                    key={v}
                    selected={organizeBy === v && !useCustomExtensions}
                    indicator="radio"
                    title={label}
                    hint={hint}
                    onClick={() => { setOrganizeBy(v); setUseCustomExtensions(false); }}
                  />
                ))}
              </div>
            </Field>

            <Field label="File Types">
              <div className={`space-y-2 ${useCustomExtensions ? "mb-3" : ""}`}>
                <OptionCard
                  selected={!useCustomExtensions}
                  indicator="radio"
                  title="All Files"
                  hint="Process all file types"
                  onClick={() => setUseCustomExtensions(false)}
                />
                <OptionCard
                  selected={useCustomExtensions}
                  indicator="radio"
                  title="Custom Extensions"
                  hint="Only process selected extensions"
                  onClick={() => setUseCustomExtensions(true)}
                />
              </div>
              {useCustomExtensions && (
                <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
                  <div className="text-caption text-foreground-muted">
                    {customExtensions.length > 0
                      ? `${customExtensions.length} extension${customExtensions.length === 1 ? "" : "s"} selected: ${customExtensions.slice(0, 6).join(", ")}${customExtensions.length > 6 ? "..." : ""}`
                      : "No extensions selected — all files will be excluded."}
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setCustomExtModalOpen(true)}>
                    <Settings size={13} />
                    Configure Extensions
                  </Button>
                </div>
              )}
            </Field>

            <Field label="Date Source">
              <div className="flex gap-3">
                {([
                  ["exif",     "EXIF",          "Photo camera info"],
                  ["creation", "Creation Date", "When the file was created"],
                  ["modified", "Modified Date", "When the file was last changed"],
                ] as [DateSource, string, string][]).map(([v, label, hint]) => (
                  <OptionCard
                    key={v}
                    className="flex-1"
                    selected={dateSources[0] === v}
                    indicator="radio"
                    title={label}
                    hint={hint}
                    onClick={() => {
                      setDateSource(v);
                      setDateSources(prev => [v, ...prev.filter(s => s !== v)]);
                    }}
                  />
                ))}
              </div>
              <div className="mt-4 border-t border-border pt-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-label font-medium text-foreground-muted">Priority Order</span>
                  <span className="text-caption text-foreground-subtle">First available value is used per file</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {dateSources.map((ds, idx) => (
                    <div key={ds} className="flex items-center gap-1">
                      <span className="rounded border border-accent/30 bg-accent-subtle px-2 py-1 font-mono text-caption text-accent">
                        {({ exif: "EXIF", creation: "Creation", modified: "Modified" } as Record<DateSource, string>)[ds]}
                      </span>
                      {idx > 0 && (
                        <button
                          onClick={() => setDateSources(prev => {
                            const next = [...prev];
                            next.splice(idx - 1, 0, next.splice(idx, 1)[0]);
                            setDateSource(next[0]);
                            return next;
                          })}
                          className="text-foreground-muted transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring"
                          title="Move up"
                          aria-label="Move up"
                        >
                          <ChevronLeft size={12} />
                        </button>
                      )}
                      {idx < dateSources.length - 1 && <span className="text-caption text-foreground-subtle">→</span>}
                    </div>
                  ))}
                  <div className="ml-1 flex gap-1">
                    {(["exif", "creation", "modified"] as DateSource[]).filter(ds => !dateSources.includes(ds)).map(ds => (
                      <button
                        key={ds}
                        onClick={() => setDateSources(prev => [...prev, ds])}
                        className="rounded border border-dashed border-border px-2 py-1 text-caption text-foreground-muted transition-colors hover:border-accent/40 hover:text-foreground"
                      >
                        + {({ exif: "EXIF", creation: "Creation", modified: "Modified" } as Record<DateSource, string>)[ds]}
                      </button>
                    ))}
                    {dateSources.length > 1 && (
                      <button
                        onClick={() => setDateSources(prev => {
                          const next = prev.slice(0, -1);
                          setDateSource(next[0]);
                          return next;
                        })}
                        className="rounded border border-border px-2 py-1 text-caption text-foreground-muted transition-colors hover:text-error"
                        title="Remove last"
                      >
                        − remove
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </Field>
          </div>
        </Section>

        {/* 5. Rules */}
        <Section title="Rules" tooltip="What ArchiveMaster does during the archive.">
          <div className="grid grid-cols-2 gap-2">
            {([
              ["neverSplitDay",        "Never Split a Day",         "Keep all files from the same day together"],
              ["detectDuplicates",     "Detect Duplicates",         "Skip duplicate files automatically"],
              ["includeExifInCatalog", "Include Camera Info in Catalog",   "Show camera details in the HTML catalog"],
              ["generateCatalog",      "Generate HTML Catalog",     "Create browseable HTML index per disc"],
              ["generateLabels",       "Generate Labels",           "Create printable disc labels (PDF)"],
              ["verifyAfterCopy",      "Verify After Copy",         "Check file integrity after writing"],
            ] as [keyof typeof rules, string, string][]).map(([key, label, hint]) => (
              <OptionCard
                key={key}
                selected={rules[key]}
                indicator="checkbox"
                tone="success"
                title={label}
                hint={hint}
                onClick={() => toggleRule(key)}
              />
            ))}
</div>
        </Section>

        {/* 6. Scan (MB49-E F1): the standalone Scan section is fully removed — the
            Build Archive area renders the single scan-progress representation
            (Scanning Source… + Cancel Scan) while scanning. Scan engine,
            cancellation and lifecycle are untouched. */}

        {/* 7. Archive Plan — central planning/decision area after Scan. Incorporates
            the Scan Result (status, sources, files, classification, capacity preview)
            and the predictive planning information (discs / distribution). */}

        {/* 8. Build */}
        <Section title="Build Archive" tooltip="Create the archive from the current plan.">
          <div className="space-y-3">
            {scanStatus === "running" ? (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-accent/30 bg-accent-subtle px-4 py-3">
                <div className="flex items-center gap-3 text-body font-semibold text-accent">
                  <Spinner />
                  Scanning Source... ({scanProgress.filesCount.toLocaleString()} files)
                </div>
                <Button variant="danger" size="sm" onClick={() => { void cancelScan(); }}>
                  <Square size={14} />
                  Cancel Scan
                </Button>
              </div>
            ) : (
              <Button variant="primary" size="lg" className="h-14 w-full text-base" onClick={() => { void startScan(); }}>
                <Search size={18} />
                SCAN SOURCE
              </Button>
            )}

            {/* MB50 — destination capacity summary (read-only inspection). */}
            {capacityInfo && (destFolder || destinations.some((d) => d.path && d.path.trim().length > 0)) && (
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-md border border-border-subtle bg-surface-secondary/50 px-3 py-2">
                  <div className="text-caption font-medium uppercase tracking-wide text-foreground-subtle">
                    {destinations.filter((d) => d.path && d.path.trim().length > 0).length > 1 ? "Aggregate Free" : "Free"}
                  </div>
                  <div className="font-mono text-body text-foreground">{formatBytes(capacityInfo.freeBytes)}</div>
                </div>
                <div className="rounded-md border border-border-subtle bg-surface-secondary/50 px-3 py-2">
                  <div className="text-caption font-medium uppercase tracking-wide text-foreground-subtle">
                    {destinations.filter((d) => d.path && d.path.trim().length > 0).length > 1
                      ? `Aggregate Safe usable (${capacityInfo.safetyMarginPercent}% reserve)`
                      : `Safe usable (${capacityInfo.safetyMarginPercent}% reserve)`}
                  </div>
                  <div className="font-mono text-body text-accent">{formatBytes(capacityInfo.safeUsableBytes)}</div>
                </div>
                <div className="rounded-md border border-border-subtle bg-surface-secondary/50 px-3 py-2">
                  <div className="text-caption font-medium uppercase tracking-wide text-foreground-subtle">Project estimated</div>
                  <div className="font-mono text-body text-foreground">{capacityInfo.estimatedProjectBytes ? formatBytes(capacityInfo.estimatedProjectBytes) : "—"}</div>
                </div>
              </div>
            )}

            {/* MB50 — capacity limit reached: project safely paused, continue on a new destination. */}
            {needsNewDestination && (
              <div className="flex items-start gap-2 rounded-md border border-accent/30 bg-accent-subtle px-3 py-2 font-mono text-caption text-accent">
                <Info size={14} className="mt-0.5 shrink-0" aria-hidden />
                <span>{needsNewDestinationMsg || "Destination capacity limit reached. The project is safely paused. Select another destination and press BUILD ARCHIVE to continue the project."}</span>
              </div>
            )}
            {buildStatus !== "running" && archivePlan && indexedFiles.length > 0 ? (
              <div className="grid grid-cols-2 gap-3">
                <Button variant="secondary" size="lg" className="h-12" onClick={() => { void saveProject(); }}>
                  <Save size={16} />
                  SAVE PROJECT
                </Button>
                <Button variant="primary" size="lg" className="h-12" onClick={() => { void startBuild(); }}>
                  <Layers size={18} />
                  {needsNewDestination ? "CONTINUE BUILD" : "BUILD ARCHIVE"}
                </Button>
              </div>
            ) : buildStatus === "running" ? (
              <div className="flex items-center justify-between gap-3 rounded-md border border-border-subtle bg-surface-secondary/50 px-4 py-3">
                <div className="flex items-center gap-2 text-body text-foreground-muted">
                  <Spinner />
                  <span>Build in progress — use controls below</span>
                </div>
                {/* MB50.05 — Save Project must remain available while a build is running
                    so the user can persist the project state mid-operation. */}
                <Button variant="secondary" className="h-12" onClick={() => { void saveProject(); }}>
                  <Save size={16} />
                  SAVE PROJECT
                </Button>
              </div>
            ) : null}
          </div>
        </Section>

        {/* 9. Current Operation */}
        {buildStatus !== "idle" && (
          <Section title="Current Operation" tooltip="Live progress of the running archive build.">
            <div className="space-y-5">
              <LifecycleTimeline
                buildState={
                  buildStatus === "running" ? "running"
                  : buildStatus === "complete" || lastBuildOutcome === "completed" ? "completed"
                  : buildStatus === "error" || lastBuildOutcome === "failed" ? "failed"
                  : "pending"
                }
                verificationState={
                  buildStatus === "complete" && lastBuildOutcome === "completed" ? "completed" : "pending"
                }
                reconciliationState={
                  buildStatus === "complete" && lastBuildOutcome === "completed" ? "completed" : "pending"
                }
                closureState={
                  buildStatus === "complete" && lastBuildOutcome === "completed" ? "closed" : "pending"
                }
                currentStepMessage={currentStepName || (buildStatus === "complete" ? "Archive operation complete and verified" : undefined)}
              />
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="mb-1 text-label font-medium uppercase tracking-wide text-foreground-subtle">Current Step</div>
                  <div className="flex items-center gap-2 text-body font-medium">
                    {buildStatus === "running" && (
                      <div className="size-2 shrink-0 animate-pulse rounded-full bg-in-progress" />
                    )}
                    {buildStatus === "complete" && (
                      <div className="size-2 shrink-0 rounded-full bg-success" />
                    )}
                    <span className={buildStatus === "complete" ? "text-success" : "text-foreground"}>
                      {currentStepName || "Initializing..."}
                    </span>
                  </div>
                </div>
                <div className="flex gap-6">
                  {buildStatus === "running" && currentDisc && (
                    <div className="text-right">
                      <div className="mb-1 text-label font-medium uppercase tracking-wide text-foreground-subtle">Disc</div>
                      <div className="font-mono text-body font-semibold text-accent">{currentDisc}</div>
                    </div>
                  )}
                  {buildStatus === "running" && eta && (
                    <div className="text-right">
                      <div className="mb-1 text-label font-medium uppercase tracking-wide text-foreground-subtle">ETA</div>
                      <div className="font-mono text-body">{eta}</div>
                    </div>
                  )}
                </div>
              </div>

              {buildStatus === "running" && (
                <div className="flex justify-between font-mono text-caption text-foreground-muted">
                  <span>{filesCopied.toLocaleString()} / {archivePlan?.totalFiles.toLocaleString() ?? 0} files</span>
                  <span>{buildPercent}%</span>
                </div>
              )}

              <div>
                <div className="mb-2 flex justify-between font-mono text-caption text-foreground-muted">
                  <span className="font-medium uppercase tracking-wide">Overall Progress</span>
                  <span>{buildPercent}%</span>
                </div>
                <div className="h-6 overflow-hidden rounded-full bg-surface-secondary">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${buildStatus === "complete" ? "bg-success" : "bg-accent"}`}
                    style={{ width: `${buildPercent}%` }}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex gap-1">
                  {BUILD_STEPS.map((s, i) => {
                    const done = buildStatus === "complete" || (currentStepIdx >= 0 && i < currentStepIdx);
                    const curr = i === currentStepIdx && buildStatus === "running";
                    return (
                      <div key={i} title={s.name} className={`h-2.5 flex-1 overflow-hidden rounded-full transition-all duration-300 ${done ? "bg-success" : curr ? "bg-accent animate-pulse" : "bg-surface-secondary"}`} />
                    );
                  })}
                </div>
                <div className="flex justify-between">
                  {BUILD_STEPS.map((s, i) => {
                    const done = buildStatus === "complete" || (currentStepIdx >= 0 && i < currentStepIdx);
                    const curr = i === currentStepIdx && buildStatus === "running";
                    return (
                      <span key={i} className={`text-[9px] font-mono ${done ? "text-success" : curr ? "text-accent font-medium" : "text-foreground-subtle"}`}>
                        {s.name.split(" ")[0]}
                      </span>
                    );
                  })}
                </div>
              </div>

              {buildStatus === "running" && (
                <div className="flex gap-2 pt-1">
                  {!buildPaused ? (
                    <>
                      <Button variant="secondary" className="flex-1" onClick={() => { void pauseBuild(); }}>
                        <Pause size={14} />
                        Pause
                      </Button>
                      <Button variant="secondary" className="flex-1" onClick={() => { void saveCurrentOperation(); }}>
                        <Save size={14} />
                        Save
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button variant="primary" className="flex-1" onClick={() => { void resumeBuild(); }}>
                        <Play size={14} />
                        Resume
                      </Button>
                      <Button variant="secondary" className="flex-1" onClick={() => { void saveCurrentOperation(); }}>
                        <Save size={14} />
                        Save
                      </Button>
                    </>
                  )}
<Button variant="danger" className="flex-1" onClick={() => setBuildCancelOpen(true)}>
                    <Square size={14} />
                    Cancel
                  </Button>
                </div>
              )}

{buildPaused && buildStatus === "running" && (
                <div className="flex items-center justify-center gap-2 rounded-md border border-warning/25 bg-warning-subtle px-3 py-2 font-mono text-caption text-warning">
                  <div className="size-1.5 rounded-full bg-warning" />
                  Build paused — current file will finish safely before pausing
                </div>
              )}
            </div>
          </Section>
        )}

        {/* ─── MB49-E F2: Cancel Build Archive confirmation ─── */}
        <Dialog open={buildCancelOpen} onOpenChange={(o) => { if (!o) setBuildCancelOpen(false); }}>
          <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle">
            <DialogHeader>
              <DialogTitle>Cancel Build Archive?</DialogTitle>
              <DialogDescription className="text-foreground-muted">
                Are you sure you want to cancel the current Build Archive operation? If you cancel the project, the
                current build operation cannot be continued later.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <button
                onClick={() => setBuildCancelOpen(false)}
                className="px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground transition-colors text-caption"
              >
                Continue
              </button>
              <button
                onClick={() => { void saveProjectAndClose(); }}
                className="px-3 py-1.5 rounded-md border border-accent/40 bg-accent-subtle text-accent hover:bg-accent/20 transition-colors text-caption"
              >
                Save Project & Close
              </button>
              <button
                onClick={() => { setBuildCancelOpen(false); void stopBuild(); }}
                className="px-3 py-1.5 rounded-md border border-error/40 bg-error-subtle text-error hover:bg-error/20 transition-colors text-caption"
              >
                Cancel Build
              </button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* 10. Logs */}
        {archivePlan && indexedFiles.length > 0 && (
          <Section title="Archive Plan" tooltip="Project assessment after scanning and the intended archive plan.">
            {scanResult && (
              <div className="mb-4 rounded-lg border border-border bg-surface-secondary/40 p-3 text-caption" data-testid="scan-result-summary">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-medium text-foreground">Scan Result</span>
                  <span className={scanResult.complete ? "text-success" : "text-warning"}>
                    {scanStatus === "complete" ? "complete" : scanResult.complete ? "complete" : "incomplete"}
                  </span>
                </div>
                <div className="mb-2 flex items-center gap-2 rounded-md border border-border bg-surface-secondary/50 px-3 py-2.5 text-foreground-muted">
                  {scanStatus === "running"
                    ? `Scanning... ${scanProgress.filesCount.toLocaleString()} files, ${scanProgress.directories.toLocaleString()} folders`
                    : scanStatus === "complete"
                    ? `Last scan: ${indexedFiles.length.toLocaleString()} files indexed`
                    : scanStatus === "canceled"
                    ? "Last scan canceled"
                    : scanStatus === "error"
                    ? "Last scan failed"
                    : "Ready to scan source folder"}
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-foreground-muted sm:grid-cols-3">
                  <span>Sources: <span className="text-foreground">{scanResult.sources.length}</span></span>
                  <span>Files: <span className="text-foreground">{scanResult.statistics.totalFiles.toLocaleString()}</span></span>
                  <span>Total size: <span className="text-foreground">{formatBytes(scanResult.statistics.totalBytes)}</span></span>
                  <span>Eligible files: <span className="text-foreground">{scanResult.statistics.eligibleFiles.toLocaleString()}</span></span>
                  <span>Eligible size: <span className="text-foreground">{formatBytes(scanResult.statistics.eligibleBytes)}</span></span>
                  <span>Destinations: <span className="text-foreground">{destinations.filter((d) => d.path && d.path.trim().length > 0).length || scanResult.destinations.length}</span></span>
                  <span>Dates found: <span className="text-foreground">{scanResult.dates.filter((d) => d.date !== "unknown").length}</span></span>
                  <span>Duplicates: <span className="text-foreground">{scanResult.statistics.duplicateFiles.toLocaleString()}</span></span>
                  <span>Unknown dates: <span className="text-foreground">{scanResult.statistics.unknownDateFiles.toLocaleString()}</span></span>
                </div>
                <div className="mt-2 border-t border-border-subtle pt-2 text-foreground-muted">
                  <span className="font-medium text-foreground">Date classification:</span>{" "}
                  EXIF <span className="text-foreground">{scanResult.statistics.dateSourceCounts.exif}</span> ·
                  Filename <span className="text-foreground">{scanResult.statistics.dateSourceCounts.filename}</span> ·
                  Modified <span className="text-foreground">{scanResult.statistics.dateSourceCounts.modified}</span> ·
                  Created <span className="text-foreground">{scanResult.statistics.dateSourceCounts.creation}</span> ·
                  Unknown <span className="text-foreground">{scanResult.statistics.dateSourceCounts.unknown}</span>
                  {scanResult.statistics.conflictFiles > 0 && (
                    <span> · Conflicts <span className="text-warning">{scanResult.statistics.conflictFiles}</span></span>
                  )}
                </div>
                {scanResult.capacityPreview && (
                  <div className="mt-2 border-t border-border-subtle pt-2 text-foreground-muted">
                    <span>Available capacity: <span className="text-foreground">{formatBytes(capacityInfo?.safeUsableBytes ?? scanResult.capacityPreview.totalUsableCapacity)}</span></span>
                    {scanResult.capacityPreview.insufficient && (
                      <div className="mt-1 flex items-start gap-1.5 text-warning">
                        <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                        <span>{scanResult.capacityPreview.warning || "Destinations may be insufficient for the whole project."}</span>
                      </div>
                    )}
                  </div>
                )}
                {/* MB50.06 — deterministic, auditable capacity analysis: per-destination
                    usable capacity + status, aggregate status (aggregate-sufficient is
                    distinguished from distribution feasibility, which is MB50.07), and
                    large-file condition classification (CASE A/B/C). */}
                {scanResult.capacityAnalysis && (
                  <div className="mt-2 border-t border-border-subtle pt-2 text-foreground-muted">
                    <span className="font-medium text-foreground">Capacity Analysis</span>
                    <div className="mt-1">
                      <span>Aggregate: <span className={scanResult.capacityAnalysis.aggregate.aggregateStatus === "AGGREGATE_CAPACITY_SUFFICIENT" ? "text-success" : "text-warning"}>{scanResult.capacityAnalysis.aggregate.aggregateStatus.replace("AGGREGATE_CAPACITY_", "")}</span></span>
                      <span> · Distribution: <span className="text-foreground-muted">MB50.07</span></span>
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {(destinations.some(d => d.path && d.path.trim().length > 0)
                        ? destinations.filter(d => d.path && d.path.trim().length > 0).map(d => ({
                            destinationId: d.id,
                            path: d.path,
                            usableCapacity: d.usableBytes ?? 0,
                            status: (d.usableBytes !== undefined && d.usableBytes > 0) ? "VALID" : (d.usableBytes === 0 ? "EXHAUSTED / FULL" : (d.status || "VALID")),
                          }))
                        : scanResult.capacityAnalysis.perDestination
                      ).map((d) => (
                        <div key={d.destinationId || d.path || "?"}>
                          {d.path || "(invalid)"}: <span className="text-foreground">{formatBytes(d.usableCapacity ?? 0)}</span> usable · {d.status || (d as { error?: string }).error || "?"}
                        </div>
                      ))}
                    </div>
                    {scanResult.capacityAnalysis.largeFileConditions.caseA_fileExceedsCustomSize && (
                      <div className="mt-1 text-warning">A file is larger than the configured DISC (Custom Size) — a planning condition, not an automatic block.</div>
                    )}
                    {scanResult.capacityAnalysis.largeFileConditions.caseB_fileExceedsDestinationUsable && (
                      <div className="mt-1 text-warning">A file is larger than the destination's usable capacity — it cannot be stored there as a single file.</div>
                    )}
                    {scanResult.capacityAnalysis.largeFileConditions.caseC_projectExceedsCurrentDestination && (
                      <div className="mt-1 text-warning">The project is larger than the current destination — distribution across destinations is handled by the planning engine (MB50.07).</div>
                    )}
                  </div>
                )}
                {scanResult.sources.some((s) => s.status !== "valid") && (
                  <div className="mt-2 border-t border-border-subtle pt-2 text-warning">
                    {scanResult.sources.filter((s) => s.status !== "valid").map((s) => (
                      <div key={s.rootPath}>{s.displayName}: {s.error || "source error"}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <DuplicateExclusionSummary
              sourceFilesCount={scanResult?.statistics.totalFiles ?? indexedFiles.length}
              duplicateFilesCount={scanResult?.statistics.duplicateFiles ?? archivePlan.duplicateCount ?? 0}
              payloadFilesCount={archivePlan.totalFiles ?? Math.max(0, (scanResult?.statistics.totalFiles ?? indexedFiles.length) - (scanResult?.statistics.duplicateFiles ?? 0))}
              sourceBytes={scanResult?.statistics.totalBytes}
              payloadBytes={archivePlan.totalBytes}
            />
            <div className="mb-4 grid grid-cols-3 gap-3">
              <MetricTile label="Discs Required" value={archivePlan.discs.length} />
              <MetricTile label="Total Size" value={archivePlan.formattedTotalSize} />
              <MetricTile label="Effective / Disc" value={`${archivePlan.effectiveCapacityGb} GB`} tone="accent" />
            </div>
            {archivePlan.duplicateCount > 0 && (
              <div className="mb-4 flex items-center gap-2 rounded-md border border-warning/25 bg-warning-subtle px-3 py-2 font-mono text-caption text-warning">
                {archivePlan.duplicateCount.toLocaleString()} duplicate file{archivePlan.duplicateCount === 1 ? "" : "s"} will be skipped
              </div>
            )}
            {archivePlan.oversizedFiles && archivePlan.oversizedFiles.length > 0 && (
              <div className="mb-4 flex items-start gap-2 rounded-md border border-warning/30 bg-warning-subtle px-3 py-2 font-mono text-caption text-warning" data-testid="oversized-files-warning">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden />
                <div>
                  <div className="font-medium">
                    {archivePlan.oversizedFiles.length} oversized file{archivePlan.oversizedFiles.length === 1 ? "" : "s"} exceed configured Custom Size ({formatBytes(archivePlan.effectiveCapacityBytes!)})
                  </div>
                  <div className="mt-0.5 text-[11px] text-foreground-muted">
                    Each oversized file is allocated to a dedicated disc without splitting. Build may proceed upon review.
                  </div>
                </div>
              </div>
            )}
            <div className="mb-4 grid grid-cols-2 gap-3 font-mono text-caption text-foreground-muted">
              <div>Estimated thumbnails: <span className="text-foreground">{formatBytes(archivePlan.estimatedThumbnailBytes)}</span></div>
              <div>Projected total: <span className="text-foreground">{formatBytes(archivePlan.projectedTotalBytes)}</span></div>
            </div>
            <div
              className={`space-y-1.5 ${archivePlan.discs.length > 5 ? "max-h-[240px] overflow-y-auto pr-1.5" : ""}`}
              style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}
            >
              {archivePlan.discs.map((disc) => (
                <DiscCapacityTooltip
                  key={disc.id}
                  disc={disc}
                  configuredCapacityBytes={archivePlan.effectiveCapacityBytes}
                  effectiveCapacityBytes={disc.effectiveCapacity ?? archivePlan.effectiveCapacityBytes}
                >
                  <div className="flex items-center justify-between rounded-md border border-border bg-surface-secondary/50 px-3 py-2.5 hover:border-accent/40 focus-within:border-accent transition-colors">
                    <div className="flex items-center gap-2">
                      <Disc size={14} className="text-accent" />
                      <span className="text-body font-mono font-medium">{disc.label}</span>
                      {(disc.allocationMode === "OVERSIZED_SINGLE_FILE" || disc.warning) && (
                        <span className="rounded bg-warning/20 border border-warning/40 px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase text-warning tracking-wide">
                          OVERSIZED
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-4 font-mono text-caption text-foreground-muted">
                      <span>{disc.filesCount.toLocaleString()} files</span>
                      <span className="text-foreground">{disc.formattedSize}</span>
                    </div>
                  </div>
                </DiscCapacityTooltip>
              ))}
            </div>
            {archivePlan.discs.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllDiscs(true)}
                aria-haspopup="dialog"
                className="mt-2 h-10 w-full rounded-md border border-dashed border-border text-caption font-medium text-foreground-muted transition-colors hover:border-accent/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                + {archivePlan.discs.length - 5} more discs
              </button>
            )}

            <Dialog open={showAllDiscs} onOpenChange={setShowAllDiscs}>
              <DialogContent className="sm:max-w-lg bg-surface text-foreground border-border-subtle">
                <DialogHeader>
                  <DialogTitle>Archive Plan — All Discs</DialogTitle>
                  <DialogDescription className="text-foreground-muted">
                    {archivePlan.discs.length} discs · {archivePlan.totalFiles.toLocaleString()} files · {archivePlan.formattedTotalSize}
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>
                  {archivePlan.discs.map((disc) => (
                    <DiscCapacityTooltip
                      key={disc.id}
                      disc={disc}
                      configuredCapacityBytes={archivePlan.effectiveCapacityBytes}
                      effectiveCapacityBytes={disc.effectiveCapacity ?? archivePlan.effectiveCapacityBytes}
                    >
                      <div className="flex items-center gap-3 bg-surface-secondary border border-border-subtle rounded-lg px-3 py-2.5 hover:border-accent/40 focus-within:border-accent transition-colors">
                        <Disc size={14} className="text-accent flex-shrink-0" />
                        <span className="text-body font-mono font-medium">{disc.label}</span>
                        {(disc.allocationMode === "OVERSIZED_SINGLE_FILE" || disc.warning) && (
                          <span className="rounded bg-warning/20 border border-warning/40 px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase text-warning tracking-wide">
                            OVERSIZED
                          </span>
                        )}
                        <span className="text-caption font-mono text-foreground-muted">{disc.filesCount.toLocaleString()} files</span>
                        <span className="ml-auto text-body font-mono text-foreground">{disc.formattedSize}</span>
                      </div>
                    </DiscCapacityTooltip>
                  ))}
                </div>
              </DialogContent>
            </Dialog>
          </Section>
        )}
        <Section title="Logs" tooltip="Detailed activity log.">
          <div className="flex items-center justify-end pb-3">
            <div className="flex items-center gap-1.5">
              <Button variant={autoScroll ? "outline" : "ghost"} size="sm" onClick={() => setAutoScroll(v => !v)}>
                Auto Scroll
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setLogs([])}>
                Clear
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  const text = logs.map(e => `[${e.time}] [${e.level}] ${e.message}`).join("\n");
                  const blob = new Blob([text], { type: "text/plain" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url; a.download = `archivemaster-log-${nowTime().replace(/:/g, "-")}.txt`;
                  a.click(); URL.revokeObjectURL(url);
                }}
              >
                <Download size={12} />
                Export
              </Button>
            </div>
          </div>
<details className="group" open={logOpen} onToggle={(e) => setLogOpen(e.currentTarget.open)}>
            <summary className="cursor-pointer select-none rounded-md border border-border bg-surface-secondary px-3 py-2 text-caption text-foreground-muted transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring">
              Show log ({logs.length} entries)
            </summary>
            <div
              ref={logRef}
              className="mt-2 rounded-md border border-border bg-surface-secondary p-4 font-mono text-body leading-6"
              style={{ maxHeight: "15rem", overflowY: "auto", scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}
            >
              {logs.length === 0 && (
                <div className="py-6 text-center text-foreground-subtle">Log is empty.</div>
              )}
              {logs.map(entry => (
                <div key={entry.id} className="flex gap-3 rounded px-1 py-0.5 hover:bg-surface-hover">
                  <span className="flex-shrink-0 select-none tabular-nums text-foreground-subtle">{entry.time}</span>
                  <span className={logLevelColor(entry.level)}>{entry.message}</span>
                </div>
              ))}
            </div>
          </details>
        </Section>
      </div>
    );
  }


  // ─── Page: Search ────────────────────────────────────────────────────────────

  // ─── Page: Reports ──────────────────────────────────────────────────────────

  function ReportsPage() {
    const [reportFiles, setReportFiles] = useState<{ name: string; path: string; type: string; disc: string }[]>([]);
    const [reportErrors, setReportErrors] = useState<Array<{ file: string; error: string }>>([]);

    const updateReports = useCallback(() => {
      setReportErrors(buildErrors);
      if (!lastBuildOutputRef.current) {
        setReportFiles([]);
        return;
      }
      const base = lastBuildOutputRef.current;
      const baseName = base.split(/[\\/]/).filter(Boolean).pop() || "Archive";
      const sanitized = baseName.trim().replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ");
      const reportName = `build-report - ${sanitized || "project"}.json`;
      const files: { name: string; path: string; type: string; disc: string }[] = [
        { name: "Build Report", path: `${base}\\${reportName}`, type: "Report", disc: "ALL" },
        { name: "Disc Labels", path: `${base}\\labels.pdf`, type: "Label", disc: "ALL" },
      ];
      archivePlan?.discs.forEach((disc) => {
        files.push({ name: `Catalog — ${disc.label}`, path: `${base}\\${baseName} - ${disc.label}\\Catalog ${baseName} - ${disc.label}.html`, type: "Catalog", disc: disc.label });
      });
      setReportFiles(files);
  }, []);

  // ─── Keyboard shortcuts for File menu (replaces native menu accelerators) ────
  const fileActionRef = useRef(handleFileMenuAction);
  fileActionRef.current = handleFileMenuAction;
  useEffect(() => {
    const shortcuts: Record<string, () => void> = {
      "n":  () => { fileActionRef.current("New Project"); },
      "o":  () => { fileActionRef.current("Open Project"); },
      "s":  () => { fileActionRef.current("Save Project"); },
      "S":  () => { fileActionRef.current("Save Project As..."); },
    };
    const handler = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl) return;
      const fn = shortcuts[e.key.length === 1 ? e.key : e.key];
      if (fn) { e.preventDefault(); fn(); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => {
      updateReports();
    }, [updateReports]);

    const badges: Record<string, string> = {
      Report:   "bg-info-subtle text-info border-info/20",
      Catalog:  "bg-accent-subtle text-accent border-accent/20",
      Label:    "bg-warning-subtle text-warning border-warning/20",
    };

    const openReport = async (filePath: string) => {
      if (!window.archiveMaster) return;
      const lower = filePath.toLowerCase();
      if (lower.endsWith(".html") && lower.includes("catalog")) {
        const idx = filePath.lastIndexOf("\\");
        const root = idx > 0 ? filePath.slice(0, idx) : filePath;
        const rel = idx >= 0 ? filePath.slice(idx + 1) : "catalog.html";
        await window.archiveMaster.openCatalog(root, rel);
      } else {
        await window.archiveMaster.openPath(filePath);
      }
    };

    return (
      <div className="px-6 py-6 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-page-title font-semibold text-foreground">Reports</h2>
          {lastBuildOutputPath && (
            <button
              onClick={() => { void openReport(lastBuildOutputPath); }}
              className="flex items-center gap-1.5 text-caption px-3 py-1.5 bg-surface border border-border-subtle rounded-lg text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors"
            >
              <FolderOpen size={13} />
              Open Output Folder
            </button>
          )}
        </div>

        {/* ── 14.8 VERIFY ARCHIVE (read-only health check) ── */}
        <VerifyArchiveCard />

        {reportErrors.length > 0 && (
          <SectionCard className="border-error/20">
            <SectionTitle>Build Errors</SectionTitle>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {reportErrors.map((err, i) => (
                <div key={i} className="text-caption font-mono text-error bg-error-subtle border border-error/10 rounded-lg px-3 py-2">
                  {escapeHtml(err.file)}<br /><span className="text-error/80">{escapeHtml(err.error)}</span>
                </div>
              ))}
            </div>
          </SectionCard>
        )}

        <div className="bg-surface rounded-lg border border-border-subtle overflow-hidden">
          <table className="w-full text-body">
            <thead>
              <tr className="border-b border-border-subtle">
                {["Report", "Type", "Disc", ""].map((h, i) => (
                  <th key={i} className="px-4 py-3 text-left text-caption font-mono uppercase tracking-wider text-foreground-muted">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {reportFiles.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-foreground-muted">
                    <FileText size={28} className="mx-auto mb-2 text-foreground-muted/30" />
                    <p className="text-body-secondary">No reports available yet. Run a build to generate reports.</p>
                  </td>
                </tr>
              )}
              {reportFiles.map((r, i) => (
                <tr key={i} className="border-b border-border-subtle/40 hover:bg-surface-hover transition-colors">
                  <td className="px-4 py-3 text-body font-medium text-foreground">{r.name}</td>
                  <td className="px-4 py-3">
                    <span className={`text-caption px-2 py-0.5 rounded-md border font-mono ${badges[r.type]}`}>{r.type}</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-caption font-semibold text-accent">{r.disc}</td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => { void openReport(r.path); }}
                      className="p-1.5 rounded-md text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors"
                    >
                      <FolderOpen size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {duplicateGroups.length > 0 && (
          <SectionCard>
            <SectionTitle>Duplicate Review ({duplicateGroups.length} groups)</SectionTitle>
            <div className="space-y-3 max-h-96 overflow-y-auto">
              {duplicateGroups.map((group) => (
                <div key={group.id} className="border border-border-subtle rounded-lg p-3 bg-surface-secondary/30">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-caption font-mono text-accent">{group.reason === "exact" ? "Exact duplicate" : `Visually similar (${group.similarity ?? 0}%)`}</div>
                    <div className="text-caption text-foreground-muted">{group.files.length} files · keeping {group.kept.name}</div>
                  </div>
                  <div className="space-y-1">
                    {group.files.map((f) => (
                      <div key={f.path} className={`text-caption flex items-center justify-between px-2 py-1 rounded-md ${f.path === group.kept.path ? "bg-success-subtle text-success" : "text-foreground-muted line-through"}`}>
                        <span className="truncate max-w-md" title={f.path}>{f.name}</span>
                        <span className="font-mono">{f.size}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        )}
      </div>
    );
  }

  function escapeHtml(text: string): string {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  // ─── Page: Settings ─────────────────────────────────────────────────────────

  function SettingsPage() {
    const saveSettings = async (patch: Partial<AppSettingsState>) => {
      const next = { ...appSettings, ...patch };
      setAppSettings(next);
      if (patch.language) setLanguage(patch.language as LanguageCode);
      if (patch.theme) {
        if (patch.theme === "dark") document.documentElement.classList.add("dark");
        else if (patch.theme === "light") document.documentElement.classList.remove("dark");
        else {
          const isDark = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
          if (isDark) document.documentElement.classList.add("dark");
          else document.documentElement.classList.remove("dark");
        }
      }
      try {
        await window.archiveMaster?.writeSettingsFile?.(next);
      } catch (e) {
        console.error("Failed to save settings", e);
      }
    };

    // Hash Algorithm: SHA-256 (authoritative)
    return (
      <SettingsPageComponent
        appSettings={appSettings}
        onSaveSettings={saveSettings}
        registryProjects={registryProjects}
        dbTotalBytes={dbTotalBytes}
        onRefreshRegistry={refreshRegistry}
        language={language}
      />
    );
  }

  // ─── Render ──────────────────────────────────────────────────────────────────

  return (
    <div
      className="relative flex flex-col h-screen bg-background text-foreground overflow-hidden"
      style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
    >
      {showPermissionDialog && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-surface border border-border-subtle rounded-xl shadow-2xl p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-accent-subtle rounded-lg">
                <Shield size={22} className="text-accent" />
              </div>
              <h2 className="text-lg font-semibold text-foreground">{t(language, "permissionTitle")}</h2>
            </div>
            <p className="text-body text-foreground-muted leading-relaxed">
              {t(language, "permissionDescription")}
            </p>
            <ul className="text-body space-y-2 text-foreground-muted">
              <li className="flex items-start gap-2">
                <Check size={14} className="text-success mt-0.5 shrink-0" />
                {t(language, "permissionReadFolders")}
              </li>
              <li className="flex items-start gap-2">
                <Check size={14} className="text-success mt-0.5 shrink-0" />
                {t(language, "permissionCreateFolders")}
              </li>
              <li className="flex items-start gap-2">
                <Check size={14} className="text-success mt-0.5 shrink-0" />
                {t(language, "permissionExternalDrives")}
              </li>
              <li className="flex items-start gap-2">
                <Check size={14} className="text-success mt-0.5 shrink-0" />
                {t(language, "permissionReadExif")}
              </li>
              <li className="flex items-start gap-2">
                <Check size={14} className="text-success mt-0.5 shrink-0" />
                {t(language, "permissionGenerateReports")}
              </li>
            </ul>
            <p className="text-body text-foreground-muted leading-relaxed">
              {t(language, "permissionExplanation")}
            </p>
            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setShowPermissionDialog(false)}
                className="flex-1 px-4 py-2 bg-accent text-white text-body font-medium rounded-lg hover:bg-accent-hover transition-colors"
              >
                {t(language, "permissionAccept")}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Top Bar */}
      <div className="flex-shrink-0 h-12 bg-surface border-b border-border flex items-center px-4 gap-2 select-none z-10">
        <div className="flex items-center gap-2.5 mr-3">
          <div className="flex size-7 items-center justify-center rounded-md bg-accent-subtle">
            <Archive size={16} className="text-accent" aria-hidden />
          </div>
          <div className="flex flex-col leading-none">
            <span className="text-sm font-semibold tracking-tight text-foreground">ArchiveMaster</span>
            <span className="text-metadata text-foreground-subtle font-mono mt-0.5">{appVersion}</span>
          </div>
        </div>

        {/* File Menu */}
        <div ref={menuRef} className="relative">
          <button
            onClick={() => setFileMenuOpen(v => !v)}
            className={`flex items-center gap-1.5 text-sm px-3 h-8 rounded-md border transition-colors focus-visible:ring-2 focus-visible:ring-focus-ring ${
              fileMenuOpen ? "bg-surface-secondary text-foreground border-border-strong" : "text-foreground-muted border-transparent hover:bg-surface-hover hover:text-foreground"
            }`}
          >
            File
            <ChevronDown size={12} className={`transition-transform duration-150 ${fileMenuOpen ? "rotate-180" : ""}`} />
          </button>

          {fileMenuOpen && (
            <div className="absolute top-full left-0 mt-1 w-64 bg-surface border border-border-subtle rounded-lg shadow-elevation-2 py-1.5 z-50">
              {FILE_MENU_ITEMS.map((item, i) =>
                item === null ? (
                  <div key={i} className="mx-3 my-1.5 border-t border-border-subtle" />
                ) : item[0] === "Recent Projects" ? (
                  <div key={i} className="relative">
                    <button
                      onClick={() => setRecentMenuOpen(v => !v)}
                      onMouseEnter={() => setRecentMenuOpen(true)}
                      className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <History size={15} className="flex-shrink-0" />
                        <span className="whitespace-nowrap">Recent Projects</span>
                      </div>
                      <ChevronRight size={12} className="flex-shrink-0" />
                    </button>
                    {recentMenuOpen && (
                      <div
                        onMouseLeave={() => setRecentMenuOpen(false)}
                        className="absolute left-full top-0 ml-1 w-64 bg-surface border border-border-subtle rounded-lg shadow-elevation-2 py-1.5 z-50"
                      >
                        {recentProjects.length === 0 ? (
                          <div className="px-4 py-2 text-caption text-foreground-muted/60 italic">No recent projects</div>
                        ) : (
                          recentProjects.map((path, idx) => (
                            <button
                              key={idx}
                              onClick={() => { setRecentMenuOpen(false); setFileMenuOpen(false); void openRecentProject(path); }}
                              className="w-full text-left px-3 py-1.5 text-caption text-foreground-muted hover:bg-surface-hover hover:text-foreground truncate"
                              title={path}
                            >
                              {path}
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    key={i}
                    onClick={() => { void handleFileMenuAction(item[0]); }}
                    className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {item[0] === "New Project"        ? <FilePlus size={15} className="flex-shrink-0" /> :
                       item[0] === "Open Project"       ? <FolderOpen size={15} className="flex-shrink-0" /> :
                       item[0] === "Save Project"       ? <Save size={15} className="flex-shrink-0" /> :
                        item[0] === "Save Project As..." ? <Save size={15} className="flex-shrink-0" /> :
                        item[0] === "Project Properties" ? <Info size={15} className="flex-shrink-0" /> :
                        item[0] === "Exit"               ? <LogOut size={15} className="flex-shrink-0" /> :
                       null}
                      <span className="whitespace-nowrap">{item[0]}</span>
                    </div>
                    {item[1] && <span className="text-caption font-mono text-foreground-muted/40 flex-shrink-0">{item[1]}</span>}
                  </button>
                )
              )}
            </div>
          )}
        </div>

        {/* Status bar right */}
        <div className="ml-auto flex items-center gap-4 text-metadata font-mono">
          {buildStatus === "running" && (
            <div className="flex items-center gap-1.5 text-in-progress">
              <div className="w-1.5 h-1.5 rounded-full bg-in-progress animate-pulse" />
              Building — {buildPercent}%
            </div>
          )}
          {buildStatus === "complete" && (
            <div className="flex items-center gap-1.5 text-success">
              <Check size={12} />
              Build complete
            </div>
          )}
          <span className="text-foreground-subtle truncate max-w-64">{projectName}{isDirty ? " *" : ""}</span>
        </div>
      </div>

      {/* Body */}
      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar */}
        <aside className="flex-shrink-0 w-[220px] bg-sidebar border-r border-sidebar-border flex flex-col py-3">
          <nav className="flex-1 px-2 space-y-1 overflow-y-auto" aria-label="Main">
            {navGroups.map((group, gi) => (
              <div key={gi} className={gi > 0 ? "mt-3" : ""}>
                {group.label && (
                  <div className="px-3 pb-1 pt-1 text-caption font-medium uppercase tracking-wider text-foreground-subtle select-none">{group.label}</div>
                )}
                <div className="space-y-0.5">
                  {group.items.map(([page, Icon, label]) => {
                    const active = activePage === page;
                    return (
                      <button
                        key={page}
                        onClick={() => setActivePage(page)}
                        aria-current={active ? "page" : undefined}
                        className={`relative w-full flex items-center gap-3 rounded-md px-3 h-9 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-focus-ring ${
                          active ? "bg-sidebar-accent text-foreground font-medium" : "text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                        }`}
                      >
                        {active && <span className="absolute left-0 top-1/2 -translate-y-1/2 h-4 w-0.5 rounded-full bg-accent" aria-hidden />}
                        <Icon size={16} className={active ? "text-accent" : "text-foreground-subtle"} aria-hidden />
                        <span className="truncate">{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          <div className="px-4 pb-2 pt-3 mt-2 border-t border-sidebar-border">
            <div className="space-y-1 text-caption font-mono text-foreground-subtle leading-relaxed">
              <div>{indexedFiles.length.toLocaleString()} files</div>
              <div>{archivePlan ? `${archivePlan.discs.length} disc${archivePlan.discs.length !== 1 ? "s" : ""} planned` : "No plan yet"}</div>
              <div>{effectiveCap} GB / disc</div>
            </div>
          </div>
        </aside>

        {/* Main */}
        <main
          ref={mainContentRef}
          data-build-status={buildStatus}
          data-last-build-outcome={lastBuildOutcome ?? ""}
          className="flex-1 overflow-y-auto bg-background"
          style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}
        >
          {/* MB54 — 500 MB registered database-size warning (informational; shown once per session). */}
          {dbWarningOpenRef.current && appSettings.databaseWarningEnabled && (
            <div data-testid="db-size-warning" className="mx-auto mt-4 max-w-[900px] rounded-lg border border-warning/30 bg-warning-subtle px-4 py-3">
              <div className="flex items-start gap-3">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-warning" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="text-body font-medium text-foreground">Registered project databases exceed 500 MB</div>
                  <div className="mt-0.5 font-mono text-caption text-foreground-muted">
                    Current total: {(dbTotalBytes / (1024 * 1024)).toFixed(1)} MB across {registryProjects.length} registered database(s) (threshold 500 MB).
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => { dbWarningOpenRef.current = false; setActivePage("settings"); }}>
                      Open Settings → Project Databases
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => { dbWarningOpenRef.current = false; }}>
                      Dismiss
                    </Button>
                    <label className="flex cursor-pointer items-center gap-1.5 text-caption text-foreground-muted">
                      <input
                        type="checkbox"
                        checked={appSettings.databaseWarningEnabled}
                        onChange={(e) => {
                          const v = e.target.checked;
                          setAppSettings((prev) => ({ ...prev, databaseWarningEnabled: v }));
                          void window.archiveMaster?.writeSettingsFile?.({ databaseWarningEnabled: v });
                        }}
                        className="size-3.5"
                      />
                      Disable this warning
                    </label>
                  </div>
                </div>
              </div>
            </div>
          )}
          {activePage === "workspace" && WorkspacePage()}
          {activePage === "files"     && (
            <FilesPage
              duplicateExceptions={duplicateExceptions}
              onDuplicateDecision={persistDuplicateDecision}
            />
          )}
          {activePage === "find-duplicates" && <FindDuplicatesPage />}
          {activePage === "recovery" && <RecoveryHistoryPage />}
          {activePage === "catalog"   && (
            <CatalogViewerErrorBoundary>
              <CatalogViewer duplicateExceptions={duplicateExceptions} onDuplicateDecision={persistDuplicateDecision} />
            </CatalogViewerErrorBoundary>
          )}
          {activePage === "search"    && <GlobalSearchPage />}
          {activePage === "reports"   && <ReportsPage />}
          {activePage === "history"   && (
            <BuildHistoryDashboard
              roots={appSettings.historyFolders ?? []}
              language={language}
              onAddRoot={(dir) => {
                const next = [...new Set([...(appSettings.historyFolders ?? []), dir])];
                setAppSettings((s) => ({ ...s, historyFolders: next }));
                void window.archiveMaster?.writeSettingsFile?.({ ...appSettingsRef.current, historyFolders: next });
              }}
              onRemoveRoot={(dir) => {
                const next = (appSettings.historyFolders ?? []).filter((x) => x !== dir);
                setAppSettings((s) => ({ ...s, historyFolders: next }));
                void window.archiveMaster?.writeSettingsFile?.({ ...appSettingsRef.current, historyFolders: next });
              }}
              onOpenProject={(p) => { void openProject(p); }}
              onOpenPath={(p) => { void window.archiveMaster?.openPath(p); }}
              liveBuild={buildStatus === "running" ? { projectName, percent: buildPercent, filesCopied, totalFiles: indexedTotal || undefined, currentDisc } : null}
            />
          )}
          {activePage === "settings"  && SettingsPage()}
        </main>
      </div>

      {/* Project Properties Modal */}
      <Dialog open={propertiesOpen} onOpenChange={setPropertiesOpen}>
        <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Project Properties</DialogTitle>
            <DialogDescription className="text-foreground-muted">Summary of the current archive project.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-body">
            <div className="flex justify-between"><span className="text-foreground-muted">Name</span><span className="font-medium">{projectName}</span></div>
            <div className="flex justify-between"><span className="text-foreground-muted">Sources</span><span className="font-medium">{sourceFolders.length}</span></div>
            <div className="flex justify-between"><span className="text-foreground-muted">Destination</span><span className="font-medium truncate max-w-[200px]">{destFolder || "—"}</span></div>
            <div className="flex justify-between"><span className="text-foreground-muted">Profile</span><span className="font-medium">{PROFILES[archiveProfile]?.label ?? archiveProfile}</span></div>
            <div className="flex justify-between"><span className="text-foreground-muted">Files indexed</span><span className="font-medium">{indexedTotal.toLocaleString()}</span></div>
            <div className="flex justify-between"><span className="text-foreground-muted">Duplicate groups</span><span className="font-medium">{duplicateGroups.length.toLocaleString()}</span></div>
            <div className="flex justify-between"><span className="text-foreground-muted">Project path</span><span className="font-medium truncate max-w-[200px]" title={projectPath || undefined}>{projectPath || "Unsaved"}</span></div>
          </div>
          <DialogFooter>
            <button onClick={() => setPropertiesOpen(false)} className="px-3 py-2 rounded-lg border border-border-subtle bg-surface-secondary text-foreground hover:bg-surface-hover text-body transition-colors">Close</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Destination Exhaustion / Add Destination & Resume Modal */}
      <DestinationExhaustionModal
        open={destinationExhaustionOpen}
        onOpenChange={setDestinationExhaustionOpen}
        projectName={projectName}
        discStartIndex={discStartIndex}
        totalDiscs={archivePlan?.discs.length || generatedDiscs.length || 0}
        filesCopied={filesCopied}
        totalFiles={indexedTotal || archivePlan?.totalFiles || 0}
        destinations={destinations}
        onAddDestination={addDestinationFolder}
        onPickDestination={pickDestinationFor}
        onRemoveDestination={removeDestination}
        onUpdateDestinationPath={(idx, path) => {
          setDestinations((prev) => prev.map((d, i) => (i === idx ? { ...d, path } : d)));
        }}
        onCommitDestinationPath={handleDestPathCommit}
        onContinue={() => { void handleContinueAfterExhaustion(); }}
        onCancel={() => setDestinationExhaustionOpen(false)}
        isContinuing={isContinuingAfterExhaustion}
      />

      {/* Custom Extensions Modal */}
      <Dialog open={customExtModalOpen} onOpenChange={setCustomExtModalOpen}>
        <DialogContent className="sm:max-w-lg bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Select Extensions</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              Choose which file extensions to include when organizing. Files with other extensions are excluded from the archive.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="relative">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-foreground-muted" />
              <input
                value={customExtSearch}
                onChange={e => setCustomExtSearch(e.target.value)}
                placeholder="Search extensions (e.g. jpg, pdf, raw)..."
                className="w-full bg-surface-secondary border border-border-subtle rounded-lg pl-9 pr-3 py-2 text-body text-foreground placeholder:text-foreground-muted/50 focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent/20 transition-colors"
              />
            </div>
            <div className="max-h-80 overflow-y-auto space-y-4 pr-1" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>
              {allCategories()
                .map(cat => ({
                  ...cat,
                  extensions: cat.extensions.filter(ext =>
                    customExtSearch.trim() === "" ||
                    ext.toLowerCase().includes(customExtSearch.trim().toLowerCase())
                  ),
                }))
                .filter(cat => cat.extensions.length > 0)
                .map(cat => {
                  const selectedCount = cat.extensions.filter(ext => customExtensions.includes(ext)).length;
                  const allSelected = selectedCount === cat.extensions.length;
                  return (
                    <div key={cat.key}>
                      <button
                        onClick={() => {
                          if (allSelected) {
                            setCustomExtensions(prev => prev.filter(ext => !cat.extensions.includes(ext)));
                          } else {
                            setCustomExtensions(prev => Array.from(new Set([...prev, ...cat.extensions])));
                          }
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-surface-secondary border border-border-subtle text-caption text-foreground-muted hover:text-foreground transition-colors"
                      >
                        <span className="font-medium">{cat.label}</span>
                        <span className="font-mono text-caption">{selectedCount}/{cat.extensions.length}</span>
                      </button>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {cat.extensions.map(ext => {
                          const checked = customExtensions.includes(ext);
                          return (
                            <button
                              key={ext}
                              onClick={() => {
                                setCustomExtensions(prev =>
                                  checked ? prev.filter(e => e !== ext) : [...prev, ext]
                                );
                              }}
                              className={`px-2 py-1 rounded-md border text-caption font-mono transition-colors ${
                                checked
                                  ? "border-accent/50 bg-accent-subtle text-accent"
                                  : "border-border-subtle bg-surface-secondary text-foreground-muted hover:border-accent/40 hover:text-foreground"
                              }`}
                            >
                              {checked && <Check size={10} className="inline mr-1" />}
                              .{ext}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
            </div>
            <div className="flex items-center justify-between text-caption font-mono text-foreground-muted pt-1 border-t border-border-subtle">
              <span>{customExtensions.length} extension{customExtensions.length === 1 ? "" : "s"} selected</span>
              <div className="flex gap-2">
                <button
                  onClick={() => setCustomExtensions([])}
                  className="px-2.5 py-1 rounded-md border border-border-subtle text-foreground-muted hover:text-error transition-colors"
                >
                  Clear all
                </button>
                <button
                  onClick={() => setCustomExtensions(allCategories().flatMap(c => c.extensions))}
                  className="px-2.5 py-1 rounded-md border border-border-subtle text-foreground-muted hover:text-foreground transition-colors"
                >
                  Select all
                </button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <button
              onClick={() => setCustomExtModalOpen(false)}
              className="px-4 py-2 rounded-lg bg-accent text-white text-body font-medium hover:bg-accent-hover transition-colors"
            >
              Done
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation AlertDialog — replaces native window.confirm/window.alert */}
      <AlertDialog open={confirmState.open} onOpenChange={(open) => {
        if (!open && confirmState.resolve) { confirmState.resolve(false); setConfirmState(prev => ({ ...prev, open: false })); }
      }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmState.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmState.message}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            {confirmState.cancelLabel && (
              <AlertDialogCancel onClick={() => { confirmState.resolve?.(false); setConfirmState(prev => ({ ...prev, open: false })); }}>
                {confirmState.cancelLabel}
              </AlertDialogCancel>
            )}
            <AlertDialogAction
              onClick={() => { confirmState.resolve?.(true); setConfirmState(prev => ({ ...prev, open: false })); }}
              className={confirmState.destructive ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : ""}
            >
              {confirmState.confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={existingProjectPrompt.open}
        onOpenChange={(open) => {
          if (!open && existingProjectPrompt.resolve) {
            existingProjectPrompt.resolve("cancel");
            setExistingProjectPrompt({ open: false, projectName: "", resolve: null });
          }
        }}
      >
        <DialogContent className="sm:max-w-lg bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Existing Project Detected</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              This project already exists. Would you like to continue this project or start a new project with these settings?
            </DialogDescription>
          </DialogHeader>
          <div className="text-body text-foreground-muted">
            Project: <span className="text-foreground font-medium">{existingProjectPrompt.projectName}</span>
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <button
              onClick={() => {
                existingProjectPrompt.resolve?.("cancel");
                setExistingProjectPrompt({ open: false, projectName: "", resolve: null });
              }}
              className="px-3 py-2 rounded-lg border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={() => {
                existingProjectPrompt.resolve?.("new");
                setExistingProjectPrompt({ open: false, projectName: "", resolve: null });
              }}
              className="px-3 py-2 rounded-lg border border-border-subtle bg-surface-secondary text-foreground hover:bg-surface-hover transition-colors"
            >
              Start New Project
            </button>
            <button
              onClick={() => {
                existingProjectPrompt.resolve?.("continue");
                setExistingProjectPrompt({ open: false, projectName: "", resolve: null });
              }}
              className="px-3 py-2 rounded-lg bg-accent text-white hover:bg-accent-hover transition-colors"
            >
              Continue Project
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── MB50.18: Oversized Files Review Dialog ─── */}
      <Dialog
        open={oversizedPrompt.open}
        onOpenChange={(open) => {
          if (!open && oversizedPrompt.resolve) {
            oversizedPrompt.resolve(false);
            setOversizedPrompt((prev) => ({ ...prev, open: false, resolve: null }));
          }
        }}
      >
        <DialogContent className="sm:max-w-xl bg-surface text-foreground border-border-subtle" data-testid="oversized-files-modal">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-warning">
              <AlertTriangle size={18} />
              Oversized Files Detected
            </DialogTitle>
            <DialogDescription className="text-foreground-muted">
              The following file(s) exceed the configured Custom Size / DISC capacity of{" "}
              <span className="font-mono text-foreground font-semibold">{formatBytes(oversizedPrompt.configuredCapacityBytes)}</span>.
              Each oversized file will be placed on a dedicated disc without splitting.
            </DialogDescription>
          </DialogHeader>

          <div className="my-3 max-h-[300px] overflow-y-auto rounded-md border border-border bg-surface-secondary/40" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>
            <table className="w-full text-left font-mono text-caption">
              <thead className="sticky top-0 bg-surface-secondary border-b border-border text-foreground-muted font-medium">
                <tr>
                  <th className="px-3 py-2">File</th>
                  <th className="px-3 py-2 text-right">Size</th>
                  <th className="px-3 py-2 text-right">Configured Cap</th>
                  <th className="px-3 py-2 text-right">Required Cap</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {oversizedPrompt.files.map((file, i) => (
                  <tr key={i} className="hover:bg-surface-secondary/80">
                    <td className="px-3 py-2 text-foreground font-sans truncate max-w-[200px]" title={file.name}>
                      <div className="font-medium truncate">{file.name}</div>
                      {file.discLabel && <div className="text-[11px] font-mono text-accent">{file.discLabel}</div>}
                    </td>
                    <td className="px-3 py-2 text-right text-foreground-muted whitespace-nowrap">{file.formattedSize || formatBytes(file.sizeBytes)}</td>
                    <td className="px-3 py-2 text-right text-foreground-muted whitespace-nowrap">{formatBytes(file.configuredCapacity || oversizedPrompt.configuredCapacityBytes)}</td>
                    <td className="px-3 py-2 text-right text-warning font-semibold whitespace-nowrap">{formatBytes(file.requiredCapacity || file.sizeBytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <button
              type="button"
              onClick={() => {
                oversizedPrompt.resolve?.(false);
                setOversizedPrompt((prev) => ({ ...prev, open: false, resolve: null }));
              }}
              className="px-3 py-2 rounded-lg border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground transition-colors text-caption font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                oversizedPrompt.resolve?.(true);
                setOversizedPrompt((prev) => ({ ...prev, open: false, resolve: null }));
              }}
              className="px-3 py-2 rounded-lg bg-accent text-white hover:bg-accent-hover transition-colors text-caption font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
              Continue Anyway
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
