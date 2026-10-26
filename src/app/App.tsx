import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  FolderOpen, Search, FileText, Settings,
  ChevronDown, Check,
  ChevronRight, Layers,
  Info, Shield, Save,
  History, LogOut, FilePlus, AlertTriangle,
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
  type DuplicateKeeperRecord,
  type DuplicateDecisionAction,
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
  checkLightSourceQuota,
  LIGHT_SOURCE_QUOTA_MESSAGE,
} from "../engine";
import type { BuildPlanResult, RegistryProjectEntry, ScanResult } from "../types/electron";
import { type LanguageCode, t } from "./i18n";
import VerifyArchiveCard from "./components/VerifyArchiveCard";
import FilesPage from "./components/FilesPage";
import CatalogViewer from "./components/CatalogViewer";
import GlobalSearchPage from "./components/GlobalSearchPage";
import FindDuplicatesPage from "./components/FindDuplicatesPage";
import RecoveryRecycleBinPage from "./components/RecoveryRecycleBinPage";
import RecoveryHistoryPage from "./components/RecoveryHistoryPage";
import BuildHistoryDashboard from "./components/BuildHistoryDashboard";
import { SettingsPage as SettingsPageComponent, AppSettingsState } from "./components/SettingsPage";
import HelpPage, { type HelpTab } from "./components/HelpPage";
import AboutModal from "./components/AboutModal";
import { HelpCircle } from "lucide-react";
import { persistDecisionState, persistKeeperState } from "./duplicateDecisionPersistence";
import { decideResumePath, interpretResumeResult, normalizeRestoredPlan } from "./recoveryRouting";
import {
  processTerminalBuildProgress,
  isBuildCompletedStatus,
  getBuildStatusBadge,
  sanitizeProjectName,
  handleBuildCompletionHistoryFolders,
} from "./terminalBuildHandler";
import { Button } from "./components/ui/design";
import DestinationExhaustionModal from "./components/DestinationExhaustionModal";
import appIconUrl from "../assets/app-icon.png";
import {
  WorkspaceStepper,
  WorkspaceSetupView,
  WorkspaceScanView,
  WorkspaceReviewView,
  WorkspaceBuildDashboard,
  WorkspaceCompletedView,
  WorkspaceLogDrawer,
  type WorkspaceStep,
} from "./components/workspace";

// ─── Types ────────────────────────────────────────────────────────────────────

type Page = "workspace" | "files" | "find-duplicates" | "catalog" | "search" | "reports" | "history" | "recovery" | "recovery-history" | "settings" | "help";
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
  /** Canonical event instant (epoch ms). Backward-compatible: absent for legacy persisted entries. */
  ts?: number;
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
  ["Project Properties",  ""],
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

function nowTime() {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map(n => String(n).padStart(2, "0")).join(":");
}

let _logId = 100;

// ─── Main Component ───────────────────────────────────────────────────────────

export default function App() {
  const isLightEdition = true;
  const appBrand = isLightEdition ? "ArchiveMaster Light" : "ArchiveMaster";
  const [activePage, setActivePage]       = useState<Page>("workspace");
  const [searchInitialProject] = useState<string | null>(null);
  useEffect(() => {
    document.title = isLightEdition ? "ArchiveMaster Light 1.0" : "ArchiveMaster";
  }, [isLightEdition]);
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
  const [analysisMode, setAnalysisMode]     = useState<"fast" | "deep">(DEFAULT_PROJECT.analysisMode || "fast");
  const [scanPaused, setScanPaused]         = useState(false);
  const [isCancellingScan, setIsCancellingScan] = useState(false);
  const [projectPath, setProjectPath]       = useState<string | null>(null);
  const projectPathRef = useRef<string | null>(null);
  useEffect(() => { projectPathRef.current = projectPath; }, [projectPath]);
  const [projectId, setProjectId]           = useState<string>(() => createProjectId());
  const [projectCreatedAt, setProjectCreatedAt] = useState<string>(() => new Date().toISOString());
  const [projectUpdatedAt, setProjectUpdatedAt] = useState<string>(() => new Date().toISOString());
  const [generatedDiscs, setGeneratedDiscs] = useState<string[]>([]);
  const [duplicateDecisions, setDuplicateDecisions] = useState<DuplicateDecisionRecord[]>([]);
  const [duplicateExceptions, setDuplicateExceptions] = useState<string[]>([]);
  const [duplicateKeepers, setDuplicateKeepers] = useState<DuplicateKeeperRecord[]>([]);
  const [buildHistory, setBuildHistory] = useState<BuildHistoryEntry[]>([]);
  const [discStartIndex, setDiscStartIndex] = useState(0);
  const [isDirty, setIsDirty]               = useState(false);
  const isDirtyRef = useRef(false);
  const lastSavedSnapshotRef = useRef<string>("");
  const suppressDirtyRef = useRef(false);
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

  // DEFECT-003A — restored/resume coordination.
  // autoContinue: an explicit Resume Build action must continue the existing
  // interrupted project without re-showing the three-way continuation dialog.
  const resumeAutoContinueRef = useRef(false);
  // in-flight guard: repeated Resume clicks cannot start multiple continuation
  // attempts/workers for the same project.
  const resumeAttemptInFlightRef = useRef(false);
  // one-shot engine plan for the explicit Resume path when the renderer's
  // archivePlan is not yet restored (same-closure propagation to runBuild).
  const resumeEnginePlanRef = useRef<BuildPlanResult | null>(null);

  const askExistingProjectAction = useCallback((name: string): Promise<ExistingProjectAction> => {
    return new Promise((resolve) => {
      // DEFECT-003A: an explicit Resume Build action already chose "continue this
      // project" — do not re-prompt with the three-way dialog.
      if (resumeAutoContinueRef.current) {
        resumeAutoContinueRef.current = false;
        resolve("continue");
        return;
      }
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
  const [copySpeed, setCopySpeed]         = useState<string | null>(null);
  const [currentStepIdx, setCurrentStepIdx] = useState(-1);
  const [buildErrors, setBuildErrors]     = useState<Array<{ file: string; error: string }>>([]);
  const [lastBuildOutputPath, setLastBuildOutputPath] = useState<string | null>(null);
  const lastBuildOutputRef = useRef<string | null>(null);
  const [buildPaused, setBuildPaused]       = useState(false);
  // MB49-E F2: Build Archive cancellation requires an explicit confirmation with
  // three choices (Continue / Save Project & Close / Cancel Build).
  const [buildCancelOpen, setBuildCancelOpen] = useState(false);
  const [isCancellingBuild, setIsCancellingBuild] = useState(false);
  const isCancellingBuildRef = useRef(false);
  const [currentBuildFile, setCurrentBuildFile] = useState("");
  const [lastBuildOutcome, setLastBuildOutcome] = useState<"completed" | "completed-with-exclusions" | "failed" | "cancelled" | "interrupted" | null>(null);
  const lastBuildOutcomeRef = useRef<"completed" | "completed-with-exclusions" | "failed" | "cancelled" | "interrupted" | null>(null);
  // MB50 — destination capacity summary + multi-media continuation state.
  const [capacityInfo, setCapacityInfo] = useState<CapacityInfo | null>(null);
  const [needsNewDestination, setNeedsNewDestination] = useState(false);
  const [needsNewDestinationMsg, setNeedsNewDestinationMsg] = useState<string | null>(null);
  const needsNewDestinationRef = useRef(false);
  const [destinationExhaustionOpen, setDestinationExhaustionOpen] = useState(false);
  const [isContinuingAfterExhaustion, setIsContinuingAfterExhaustion] = useState(false);
  const [selectedWorkspaceStep, setSelectedWorkspaceStep] = useState<WorkspaceStep | null>(null);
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
    const unsub = window.archiveMaster?.onRegistryUpdated?.(() => {
      void refreshRegistry();
    });
    return () => {
      unsub?.();
    };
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
  const [scanStatus, setScanStatus] = useState<"idle" | "running" | "complete" | "canceled" | "error" | "paused">("idle");
  const [, setScanPhase] = useState<"idle" | "discovering" | "metadata" | "hashing" | "complete">("idle");
  const [scanProgress, setScanProgress] = useState({ scanned: 0, directories: 0, filesCount: 0, total: 0 });
  // MB50.03 — Source Discovery & Scan result (sources, dates, statistics,
  // destinations, capacity preview) produced by the main-process scan.
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [indexedTotal, setIndexedTotal] = useState(0);
  const [lastScanId, setLastScanId] = useState<string | null>(null);
  const [archivePlan, setArchivePlan] = useState<BuildPlanResult | null>(null);
  const [completedBuildStats, setCompletedBuildStats] = useState<{
    filesArchived: number;
    totalBytes: number;
    discsCount: number;
  } | null>(null);
  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGroupSummary[]>([]);
  const [showPermissionDialog, setShowPermissionDialog] = useState(false);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [helpTab, setHelpTab] = useState<HelpTab>("docs");
  const [helpInitialTopicId, setHelpInitialTopicId] = useState<string | undefined>(undefined);
  const [editMenuOpen, setEditMenuOpen] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [helpMenuOpen, setHelpMenuOpen] = useState(false);

  const anyMenuOpen = fileMenuOpen || editMenuOpen || viewMenuOpen || toolsMenuOpen || helpMenuOpen;

  const closeOtherMenus = useCallback((except?: "file" | "edit" | "view" | "tools" | "help") => {
    if (except !== "file") { setFileMenuOpen(false); setRecentMenuOpen(false); }
    if (except !== "edit") setEditMenuOpen(false);
    if (except !== "view") setViewMenuOpen(false);
    if (except !== "tools") setToolsMenuOpen(false);
    if (except !== "help") setHelpMenuOpen(false);
  }, []);

  const menuRef       = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        closeOtherMenus();
      }
    };
    if (anyMenuOpen) {
      document.addEventListener("mousedown", handleOutsideClick);
      return () => document.removeEventListener("mousedown", handleOutsideClick);
    }
  }, [anyMenuOpen, closeOtherMenus]);

  const tickRef       = useRef(0);
  const stepTickRef   = useRef(0);
  const stepIdxRef    = useRef(0);
  const intervalRef   = useRef<ReturnType<typeof setInterval> | null>(null);
  const logRef        = useRef<HTMLDivElement>(null);
  const activeBuildIdRef = useRef<string | null>(null);
  const pendingForceFreshRef = useRef(false);
  const activeScanIdRef = useRef<string | null>(null);
  const pendingBuildRef = useRef(false);
  const runBuildRef = useRef<() => Promise<void>>(async () => {});
  const autoSaveTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const currentProfile  = PROFILES[archiveProfile];
  const profileSize     = archiveProfile === "custom"
    ? (customSizeUnit === "MB" ? customSize / 1024 : customSizeUnit === "TB" ? customSize * 1024 : customSize)
    : (currentProfile ? currentProfile.size : 0);
  const effectiveCap    = +(profileSize * (1 - safetyMargin / 100)).toFixed(2);

  const addLog = useCallback((level: LogEntry["level"], message: string) => {
    setLogs((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.level === level && last.message === message) {
        return prev;
      }
      return [...prev, { id: ++_logId, level, message, time: nowTime(), ts: Date.now() }].slice(-500);
    });
  }, []);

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

    const persistDuplicateKeeper = useCallback((payload: { groupKey: string; keeperPath: string | null; allFiles?: string[] }) => {
    const timestamp = new Date().toISOString();
    setDuplicateKeepers((prev) => persistKeeperState(prev, { groupKey: payload.groupKey, keeperPath: payload.keeperPath, timestamp }));
    if (payload.keeperPath && payload.allFiles && payload.allFiles.length > 0) {
      const id = `dup_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 8)}`;
      setDuplicateDecisions((prev) => {
        const rec: DuplicateDecisionRecord = {
          id,
          timestamp,
          action: "kept",
          files: [payload.keeperPath!, ...payload.allFiles!.filter((p) => p !== payload.keeperPath)],
        };
        return [...prev, rec].slice(-1000);
      });
      appendHistory("duplicates-resolved", { mode: "kept", files: payload.allFiles.length });
    }
    setProjectUpdatedAt(timestamp);
  }, [appendHistory]);

  const persistDuplicateDecision = useCallback((payload: { action: DuplicateDecisionAction; files: string[]; exceptionKey?: string; groupKey?: string }) => {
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
      const key = payload.exceptionKey || payload.groupKey;
      if (key) {
        setDuplicateKeepers((prev) => persistKeeperState(prev, { groupKey: key, keeperPath: null }));
      }
      appendHistory("duplicates-resolved", { mode: "keep-both", files: payload.files.length });
    } else if (payload.action === "kept") {
      appendHistory("duplicates-resolved", { mode: "kept", files: payload.files.length });
    } else if (payload.action === "deleted") {
      appendHistory("duplicates-resolved", { mode: "deleted", files: payload.files.length });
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
    analysisMode,
    logs: logs.slice(-500),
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
    analysisMode,
    logs,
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
    setAnalysisMode(project.analysisMode || "fast");
    setScanPaused(false);
    setIsCancellingScan(false);
    setGeneratedDiscs(project.generatedDiscs ?? []);
    setDuplicateDecisions(project.duplicateDecisions ?? []);
    setDuplicateExceptions(project.duplicateExceptions ?? []);
    setDuplicateKeepers(project.duplicateKeepers ?? []);
    setBuildHistory(project.buildHistory ?? []);
    if (Array.isArray(project.logs) && project.logs.length > 0) {
      setLogs(project.logs.map((l, i) => ({
        id: typeof l.id === "number" ? l.id : (i + 1),
        level: l.level || "info",
        message: l.message || "",
        time: l.time || nowTime(),
        ts: typeof l.ts === "number" ? l.ts : undefined,
      })).slice(-500));
    }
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
    setCompletedBuildStats(null);
    setBuildStatus("idle");
    setBuildPaused(false);
    setCurrentStepName("");
    setCurrentStepIdx(-1);
    setBuildPercent(0);
    setFilesCopied(0);
    setEta("");
    setCopySpeed(null);
    setCurrentDisc("DISC_001");
    setBuildErrors([]);
    setCurrentBuildFile("");
    setLastBuildOutputPath(project.lastBuildOutputPath || null);
    lastBuildOutputRef.current = project.lastBuildOutputPath || null;
    setLastBuildOutcome(null);
    setNeedsNewDestination(false);
    needsNewDestinationRef.current = false;
    setNeedsNewDestinationMsg(null);
    setCapacityInfo(null);
    setBuildCancelOpen(false);
    setSelectedWorkspaceStep(null);
    activeScanIdRef.current = null;
    pendingBuildRef.current = false;
    setTimeout(() => {
      suppressDirtyRef.current = false;
    }, 0);
  };

const getProjectConfigSnapshot = (project: ArchiveProject): string => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { logs, updatedAt, ...config } = project;
  return JSON.stringify(config);
};

  const markProjectSaved = (project: ArchiveProject, path: string | null) => {
    lastSavedSnapshotRef.current = getProjectConfigSnapshot(project);
    setProjectPath(path);
    projectPathRef.current = path;
    isDirtyRef.current = false;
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
    const currentConfigSnapshot = getProjectConfigSnapshot(buildProjectData());
    if (!lastSavedSnapshotRef.current) {
      lastSavedSnapshotRef.current = currentConfigSnapshot;
    }
    if (!suppressDirtyRef.current) {
      const dirty = currentConfigSnapshot !== lastSavedSnapshotRef.current;
      isDirtyRef.current = dirty;
      setIsDirty(dirty);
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
          if (version) {
            setAppVersion(version);
            lastSavedSnapshotRef.current = "";
          }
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
        if (typeof payload.copySpeed === "string") {
          setCopySpeed(payload.copySpeed);
        } else if (payload.copySpeed === null) {
          setCopySpeed(null);
        }
        if (typeof payload.etaSeconds === "number") {
          if (payload.etaSeconds <= 0) {
            setEta("0s");
          } else if (payload.etaSeconds < 60) {
            setEta(`${Math.round(payload.etaSeconds)}s`);
          } else {
            const m = Math.floor(payload.etaSeconds / 60);
            const s = Math.round(payload.etaSeconds % 60);
            setEta(s > 0 ? `${m}m ${s}s` : `${m}m`);
          }
        } else if (payload.etaSeconds === null) {
          setEta("");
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
        setCopySpeed(null);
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

        if (!isLightEdition) {
          setDestinationExhaustionOpen(true);
        }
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

      const terminal = processTerminalBuildProgress(payload, {
        activeBuildId: activeBuildIdRef.current,
        lastBuildOutcome: lastBuildOutcomeRef.current,
        projectName,
      });

      if (terminal.action === "terminal-processed") {
        isCancellingBuildRef.current = false;
        setIsCancellingBuild(false);
        setNeedsNewDestination(false);
        needsNewDestinationRef.current = false;
        setNeedsNewDestinationMsg(null);
        setEta("");
        setCopySpeed(null);
        setCurrentBuildFile("");
        activeBuildIdRef.current = null;
        if (autoSaveTimerRef.current) {
          clearInterval(autoSaveTimerRef.current);
          autoSaveTimerRef.current = null;
        }

        if (terminal.buildStatus) {
          setBuildStatus(terminal.buildStatus);
          if (terminal.buildStatus === "idle") {
            setBuildPaused(false);
          }
        }
        if (terminal.buildPercent !== undefined) setBuildPercent(terminal.buildPercent);
        if (terminal.currentStepName) setCurrentStepName(terminal.currentStepName);
        if (terminal.lastBuildOutcome) {
          lastBuildOutcomeRef.current = terminal.lastBuildOutcome;
          setLastBuildOutcome(terminal.lastBuildOutcome);
        }
        if (payload.errors) setBuildErrors(payload.errors);

        if (payload.discs && payload.discs.length > 0) {
          setGeneratedDiscs((prev) => {
            const merged = [...prev];
            for (const d of payload.discs || []) {
              if (!merged.includes(d)) merged.push(d);
            }
            setDiscStartIndex(merged.length);
            return merged;
          });
          if (terminal.buildStatus === "complete") {
            appendHistory("disc-generated", { discs: payload.discs });
            appendHistory("build-completed", { totalFiles: payload.totalFiles ?? 0, discs: payload.discs });
            appendHistory("catalog-generated", { discs: payload.discs });
          }
        }

        if (terminal.destinationOutputPath) {
          setLastBuildOutputPath(terminal.destinationOutputPath);
          lastBuildOutputRef.current = terminal.destinationOutputPath;
        }

        if (payload.status === "error" || payload.status === "completed-with-errors") {
          if (!payload.error && Array.isArray(payload.errors) && payload.errors.length > 0) {
            addLog("error", `Build completed with errors (${payload.errors.length}). Check the build report for details.`);
          } else {
            addLog("error", payload.error || "Build failed.");
          }
        } else {
          terminal.logs.forEach((l) => addLog(l.severity, l.message));
        }

        if (terminal.buildStatus === "complete") {
          const effectiveDiscsCount =
            terminal.discsCount ||
            (payload.discs?.length ?? 0) ||
            (generatedDiscs.length > 0 ? generatedDiscs.length : 1);
          const effectiveFilesArchived =
            terminal.filesArchived ?? payload.filesArchived ?? payload.filesCopied ?? 0;
          const effectiveBytesArchived =
            terminal.bytesArchived ??
            (typeof payload.bytesCopied === "number"
              ? payload.bytesCopied
              : (payload.totalBytes ?? 0));
          setCompletedBuildStats({
            filesArchived: effectiveFilesArchived,
            totalBytes: effectiveBytesArchived,
            discsCount: effectiveDiscsCount,
          });

          if (lastBuildOutputRef.current) {
            handleBuildCompletionHistoryFolders({
              currentHistoryFolders: appSettingsRef.current.historyFolders ?? [],
              destinationOutputPath: lastBuildOutputRef.current,
              setAppSettings,
              writeSettingsFile: window.archiveMaster?.writeSettingsFile,
            });
          }
          if (appSettingsRef.current.autoOpenReports && payload.discs?.[0] && lastBuildOutputRef.current) {
            const baseName = lastBuildOutputRef.current.split(/[\\/]/).filter(Boolean).pop() || "Archive";
            const rel = `Catalog ${baseName} - ${payload.discs[0]}.html`;
            void window.archiveMaster?.openCatalog?.(`${lastBuildOutputRef.current}\\${baseName} - ${payload.discs[0]}`, rel);
          }
          void refreshRegistry();
        }
        return;
      }
    });
    return () => dispose();
  }, []);

  useEffect(() => {
    // DEFECT-003A: a reopened interrupted project restores its authoritative plan
    // from the persisted checkpoint (lastScanId is null after reopen), and a
    // resumed build keeps using it while running. Do not null the restored plan
    // merely because there is no fresh scan — it is needed for the engine's
    // evaluateResume verification and for the in-flight progress UI.
    const isBuildDone = isBuildCompletedStatus(buildStatus, lastBuildOutcome);
    const planIsAuthoritative =
      lastBuildOutcome === "interrupted" ||
      buildStatus === "running" ||
      buildStatus === "paused" ||
      isBuildDone;
    if ((!lastScanId || scanStatus !== "complete" || !window.archiveMaster) && !planIsAuthoritative) {
      setArchivePlan(null);
      setCompletedBuildStats(null);
      return;
    }
    if (!lastScanId || scanStatus !== "complete" || !window.archiveMaster || isBuildDone) {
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
    setCompletedBuildStats(null);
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
    // Defect-003: never auto-rename the project name while it holds a resumable
    // or cancelled checkpoint — the persisted output (lastBuildOutputPath) is the
    // authoritative continuation target, and a suffix rename breaks the link.
    if (lastBuildOutcome === "interrupted" || lastBuildOutcome === "cancelled") return;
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
    const currentConfigSnapshot = getProjectConfigSnapshot(buildProjectData());
    const isActuallyDirty = isDirtyRef.current || (lastSavedSnapshotRef.current ? currentConfigSnapshot !== lastSavedSnapshotRef.current : false);
    if (!isActuallyDirty) return true;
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
        await showAlert({ title: appBrand, message: check.error || `Directory permission denied: ${folder}` });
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

  const saveProject = async (forcedPath?: string, overrides: Partial<ArchiveProject> = {}) => {
    if (!ensureDesktopApi()) return false;
    const updatedAt = new Date().toISOString();
    const project = { ...buildProjectData(), ...overrides, updatedAt };
    // Autosave callbacks may retain an older render where projectPath was
    // still null. The ref is updated synchronously by markProjectSaved and
    // must be authoritative so automatic saves never open Save As.
    const targetPath = forcedPath || projectPathRef.current || projectPath;
    if (!targetPath) {
      return saveProjectAs();
    }
    await window.archiveMaster!.writeProjectFile(targetPath, JSON.stringify(project, null, 2));
    setProjectUpdatedAt(updatedAt);
    markProjectSaved(project, targetPath);
    addRecentProject(targetPath);
    addLog("success", `Project saved: ${targetPath}`);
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
          title: appBrand,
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

  const openProject = async (filePath?: string): Promise<boolean> => {
    if (!ensureDesktopApi()) return false;
    if (!await maybeConfirmUnsaved("Open Project")) return false;
    const dialogResult = filePath
      ? { canceled: false, filePath }
      : await window.archiveMaster!.openProjectDialog();
    if (dialogResult.canceled || !dialogResult.filePath) return false;
    {
      const base = (dialogResult.filePath.split(/[\\/]/).pop() || "").toLowerCase();
      const isJson = dialogResult.filePath.toLowerCase().endsWith(".json");
      const isArchive = dialogResult.filePath.toLowerCase().endsWith(".archive");
      if (isJson && !isArchive && base.startsWith("build-report")) {
        await showAlert({ title: appBrand, message: "This file is not an ArchiveMaster project file. Build reports (build-report - Project.json) cannot be opened as projects. Please select a .archive file." });
        return false;
      }
    }
    let parsed: ArchiveProject;
    try {
      const loaded = await window.archiveMaster!.readProjectFile(dialogResult.filePath);
      let data: unknown;
      try {
        data = JSON.parse(loaded.text);
      } catch {
        await showAlert({ title: appBrand, message: "This file is not an ArchiveMaster project file." });
        return false;
      }
      parsed = validateProject(data, dialogResult.filePath);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("Unsupported project schema version") || msg.includes("Project file is not a valid object")) {
        await showAlert({ title: appBrand, message: "This file is not an ArchiveMaster project file." });
      } else {
        await showAlert({ title: appBrand, message: msg });
      }
      return false;
    }

    const projectToApply = parsed;
    applyProjectData(projectToApply);

    if (projectToApply.lastBuildOutputPath) {
      setLastBuildOutputPath(projectToApply.lastBuildOutputPath);
      lastBuildOutputRef.current = projectToApply.lastBuildOutputPath;
    }

    markProjectSaved(projectToApply, dialogResult.filePath);
    addRecentProject(dialogResult.filePath);
    addLog("success", `Project loaded: ${dialogResult.filePath}`);

    // Revalidate source folders
    if (Array.isArray(projectToApply.sourceFolders) && projectToApply.sourceFolders.length > 0) {
      for (const s of projectToApply.sourceFolders) {
        if (!s || !s.trim()) continue;
        try {
          const v = await window.archiveMaster?.validateDirectory?.(s.trim(), "read");
          if (v && !v.ok) {
            addLog("warn", `Source folder inaccessible or missing: ${s.trim()}`);
          }
        } catch {
          addLog("warn", `Source folder check failed for: ${s.trim()}`);
        }
      }
    }

    // Revalidate destination folders
    if (projectToApply.destinations && projectToApply.destinations.length > 0) {
      void refreshAllDestinations(projectToApply.destinations);
    }

    // Check for interrupted or completed build state and restore richer plan/config
    let hasInterruptedBuild = false;
    let isCompletedBuild = false;
    if ((projectToApply.lastBuildOutputPath || projectToApply.projectId) && window.archiveMaster?.buildStateProbe) {
      try {
        const rec = await window.archiveMaster.buildStateProbe(projectToApply.lastBuildOutputPath || "", projectToApply.projectId);
        if (rec && rec.ok && rec.exists) {
          if (rec.plan) {
            // Shared normalizer (same shape as the Resume Build path) so the
            // restored plan is identical regardless of how the project was opened.
            setArchivePlan(normalizeRestoredPlan(rec.plan, formatBytes));
            if (rec.plan.options) {
              if (rec.plan.options.organizeBy) setOrganizeBy(rec.plan.options.organizeBy);
              if (rec.plan.profileKey) setArchiveProfile(rec.plan.profileKey as ArchiveProfile);
              if (typeof rec.plan.options.safetyMargin === "number") setSafetyMargin(rec.plan.options.safetyMargin);
              if (rec.plan.options.customSize) setCustomSize(rec.plan.options.customSize);
              if (rec.plan.options.customSizeUnit) setCustomSizeUnit(rec.plan.options.customSizeUnit as CustomSizeUnit);
              if (Array.isArray(rec.plan.options.sourceRoots) && rec.plan.options.sourceRoots.length > 0) {
                setSourceFolders(rec.plan.options.sourceRoots);
              }
            }
          }
          if (rec.destinations && rec.destinations.length > 0) {
            const mappedDests: DestinationConfig[] = rec.destinations.map((d: any, idx: number) => ({
              id: d.id || d.destinationId || `dest_${idx}`,
              path: d.path || d.destinationPath || "",
              order: typeof d.order === "number" ? d.order : idx,
              status: (d.status || "validated") as DestinationStatus,
              usableBytes: d.usableBytes,
              totalBytes: d.totalBytes,
              freeBytes: d.freeBytes,
            }));
            setDestinations(mappedDests);
            destinationsRef.current = mappedDests;
            syncPrimaryFromDestinations(mappedDests);
          }
          if (rec.completed) {
            isCompletedBuild = true;
            setLastBuildOutcome("completed");
            setBuildStatus("complete");
            setBuildPercent(100);
            if (typeof rec.progress?.filesCopied === "number") {
              setFilesCopied(rec.progress.filesCopied);
            }
          } else {
            hasInterruptedBuild = true;
            setLastBuildOutcome("interrupted");
            setBuildStatus("paused");
            // DEFECT-003A: a restored interrupted project is parked and can be
            // resumed — surface the Resume Build control immediately instead of
            // a misleading "Pause Build" toggle for a build that cannot run.
            setBuildPaused(true);
            if (typeof rec.progress?.filesCopied === "number") {
              setFilesCopied(rec.progress.filesCopied);
            }
            if (typeof rec.discStartIndex === "number" && rec.discStartIndex > 0) {
              setDiscStartIndex(rec.discStartIndex);
            }
            addLog("info", `Interrupted operation detected (${rec.progress?.filesCopied ?? 0} files written). Project continuation available.`);
          }
        }
      } catch {
        /* non-fatal */
      }
    }

    if (isCompletedBuild) {
      setSelectedWorkspaceStep("catalog");
    } else if (hasInterruptedBuild) {
      setSelectedWorkspaceStep("build");
    } else if (projectToApply.generatedDiscs && projectToApply.generatedDiscs.length > 0) {
      setSelectedWorkspaceStep("review");
    } else {
      setSelectedWorkspaceStep("setup");
    }
    return true;
  };

  const openRecentProject = async (path: string) => {
    await openProject(path);
  };

  const handleContinueProjectFromSearch = async (indexPath: string) => {
    if (buildStatus === "running") {
      await showAlert({
        title: appBrand,
        message: "A build operation is currently running. Please pause or cancel the current build before continuing another project.",
      });
      return;
    }
    const opened = await openProject(indexPath);
    if (opened) {
      setActivePage("workspace");
    }
  };

  const newProject = async (force: boolean = false) => {
    if (!force && !await maybeConfirmUnsaved("New Project")) return;
    applyProjectData(DEFAULT_PROJECT);
    const createdAt = new Date().toISOString();
    const nextProjectId = createProjectId();
    setProjectId(nextProjectId);
    setProjectCreatedAt(createdAt);
    setProjectUpdatedAt(createdAt);
    setProjectPath(null);
    projectPathRef.current = null;
    isDirtyRef.current = false;
    setIsDirty(false);
    setGeneratedDiscs([]);
    setDuplicateDecisions([]);
    setDuplicateExceptions([]);
    setDuplicateKeepers([]);
    setBuildHistory([]);
    setDiscStartIndex(0);
    markProjectSaved({
      ...DEFAULT_PROJECT,
      projectId: nextProjectId,
      createdAt,
      updatedAt: createdAt,
      version: appVersion || "2.5.1",
    }, null);
    setProjectName(suggestProjectName());
    if (appSettingsRef.current.defaultSourceFolder) {
      setSourceFolders([appSettingsRef.current.defaultSourceFolder]);
    } else {
      setSourceFolders([""]);
    }
    if (appSettingsRef.current.defaultDestinationFolder) {
      setDestFolder(appSettingsRef.current.defaultDestinationFolder);
      setDestinations([{ id: "dest_0", path: appSettingsRef.current.defaultDestinationFolder, order: 0, status: "configured" }]);
    } else {
      setDestFolder("");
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
    setCompletedBuildStats(null);
    activeScanIdRef.current = null;
    setAnalysisMode("fast");
    setScanPaused(false);
    setIsCancellingScan(false);
    
    // Complete Build & Session State Reset
    setBuildStatus("idle");
    setCurrentStepName("");
    setCurrentStepIdx(-1);
    setCurrentDisc("DISC_001");
    setFilesCopied(0);
    setBuildPercent(0);
    setEta("");
    setBuildErrors([]);
    setLastBuildOutputPath(null);
    lastBuildOutputRef.current = null;
    setBuildPaused(false);
    setBuildCancelOpen(false);
    setCurrentBuildFile("");
    setLastBuildOutcome(null);
    setCapacityInfo(null);
    setNeedsNewDestination(false);
    setNeedsNewDestinationMsg(null);
    setDestinationExhaustionOpen(false);
    setIsContinuingAfterExhaustion(false);
    activeBuildIdRef.current = null;
    pendingBuildRef.current = false;
    
    // Reset Navigation and Workspace Steps
    setSelectedWorkspaceStep("setup");
    setActivePage("workspace");
    setPropertiesOpen(false);
    
    setLogs([]);
    addLog("info", `New project created: ${suggestProjectName()}`);
  };

  const startScan = async () => {
    if (!ensureDesktopApi()) return;
    if (sourceFolders.length === 0) {
      await showAlert({ title: appBrand, message: "Select at least one source folder before scanning." });
      return;
    }
    for (const folder of sourceFolders) {
      const check = await window.archiveMaster!.validateDirectory(folder, "read");
      if (!check.ok) {
        addLog("error", `Cannot scan source ${folder}: ${check.error || "permission denied"}`);
        await showAlert({ title: appBrand, message: check.error || `Cannot read source folder: ${folder}` });
        return;
      }
    }
    if (activeScanIdRef.current) {
      await window.archiveMaster!.closeScan(activeScanIdRef.current);
    }
    setSelectedWorkspaceStep(null);
    let started;
    setScanResult(null);
    try {
      started = await window.archiveMaster!.startScan(sourceFolders, {
        detectDuplicates: rules.detectDuplicates,
        analysisMode,
        organizeBy,
        dateSources: dateSources.length > 0 ? dateSources : [dateSource],
        dateSource: (Array.isArray(dateSources) && dateSources[0]) ? dateSources[0] : (dateSource || "exif"),
        extractExif: ((Array.isArray(dateSources) && dateSources[0]) ? dateSources[0] : (dateSource || "exif")) === "exif" || rules.includeExifInCatalog,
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
      await showAlert({ title: appBrand, message: msg });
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
    // Scanning Source representation for MB49 regression
    addLog("info", `Scanning Source folders: ${sourceFolders.join("; ")}`);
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
        setScanPaused(false);
        setIsCancellingScan(false);
        setScanPhase("discovering");
        setScanProgress({ scanned: 0, directories: 0, filesCount: 0, total: 0 });
        setIndexedTotal(0);
        setFilesPage(0);
      }

      if (payload.status === "paused") {
        setScanStatus("paused" as any);
        setScanPaused(true);
      }

      if (payload.status === "running") {
        setScanStatus("running");
        setScanPaused(false);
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
        setScanPaused(false);
        setIsCancellingScan(false);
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
        setScanPaused(false);
        setIsCancellingScan(false);
        setScanPhase("idle");
        addLog("warn", "Scan canceled by user.");
        activeScanIdRef.current = null;
        pendingBuildRef.current = false;
      }

      if (payload.status === "error") {
        setScanStatus("error");
        setScanPaused(false);
        setIsCancellingScan(false);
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
            // Historical completed scan exists from a prior session, but in-memory scan database
            // is empty on fresh app start. Do NOT emit a misleading warning log on clean startup.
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

  const pauseScan = async () => {
    if (!ensureDesktopApi()) return;
    if (!activeScanIdRef.current) return;
    try {
      if (window.archiveMaster?.pauseScan) {
        await window.archiveMaster.pauseScan(activeScanIdRef.current);
      }
      setScanPaused(true);
      addLog("info", "Scan paused by user.");
    } catch {
      /* Safe ignore */
    }
  };

  const resumeScan = async () => {
    if (!ensureDesktopApi()) return;
    if (!activeScanIdRef.current) return;
    try {
      if (window.archiveMaster?.resumeScan) {
        await window.archiveMaster.resumeScan(activeScanIdRef.current);
      }
      setScanPaused(false);
      addLog("info", "Scan resumed.");
    } catch {
      /* Safe ignore */
    }
  };

  const cancelScan = async () => {
    if (!ensureDesktopApi()) return;
    if (!activeScanIdRef.current) return;
    setIsCancellingScan(true);
    await window.archiveMaster!.cancelScan(activeScanIdRef.current);
  };

  const handleFileMenuAction = async (label: string) => {
    setFileMenuOpen(false);
    setRecentMenuOpen(false);
    try {
      if (label === "New Project") {
        await newProject();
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
      await showAlert({ title: appBrand, message });
    }
  };

  // ─── Keyboard shortcuts for File menu (replaces native menu accelerators) ────
  const fileActionRef = useRef(handleFileMenuAction);
  fileActionRef.current = handleFileMenuAction;
  useEffect(() => {
    const shortcuts: Record<string, () => void> = {
      "n":  () => { fileActionRef.current("New Project"); },
      "1":  () => { setActivePage("workspace"); },
      "l":  () => { setLogOpen((v) => !v); },
      ",":  () => { setActivePage("settings"); },
    };
    const handler = (e: KeyboardEvent) => {
      if (e.key === "F1" || e.code === "F1") {
        e.preventDefault();
        setHelpTab("docs");
        setHelpInitialTopicId(undefined);
        setActivePage("help");
        return;
      }
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl) return;
      const fn = shortcuts[e.key.length === 1 ? e.key : e.key];
      if (fn) { e.preventDefault(); fn(); }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, []);

  const startBuild = async () => {
    if (!ensureDesktopApi()) return;
    if (isLightEdition && archivePlan) {
      const quotaCheck = checkLightSourceQuota(archivePlan);
      if (quotaCheck.exceeded) {
        addLog("warn", LIGHT_SOURCE_QUOTA_MESSAGE);
        await showAlert({ title: "ArchiveMaster Light", message: LIGHT_SOURCE_QUOTA_MESSAGE });
        return;
      }
      const isCapacityInsufficient = archivePlan.distributionFeasible === false ||
        archivePlan.conditions?.aggregateStatus === "AGGREGATE_CAPACITY_INSUFFICIENT" ||
        (Array.isArray(archivePlan.unallocatedFiles) && archivePlan.unallocatedFiles.length > 0) ||
        (Array.isArray(archivePlan.conditions?.caseB_unfittableFiles) && archivePlan.conditions.caseB_unfittableFiles.length > 0);
      if (isCapacityInsufficient) {
        const title = t((language || "en") as LanguageCode, "insufficientDestinationCapacityTitle");
        const msg = t((language || "en") as LanguageCode, "insufficientDestinationCapacityMessage");
        addLog("warn", `${title} ${msg.replace(/\n+/g, " ")}`);
        await showAlert({ title, message: msg });
        return;
      }
    }
    if (!destFolder) {
      await showAlert({ title: appBrand, message: "Select a destination folder before building." });
      return;
    }
    if (sourceFolders.length === 0) {
      await showAlert({ title: appBrand, message: "Select at least one source folder before building." });
      return;
    }
    const canResumeWithoutScan = (archivePlan && archivePlan.discs.length > 0) || (lastBuildOutputPath !== null && lastBuildOutcome === "interrupted");
    if (!canResumeWithoutScan && (indexedFiles.length === 0 || scanStatus !== "complete")) {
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
    const targetFolder = destFolderRef.current || destFolder;
    const check = await window.archiveMaster!.validateDirectory(targetFolder, "write");
    if (!check.ok) {
      addLog("error", `Cannot write to destination: ${check.error || "permission denied"}`);
      await showAlert({ title: appBrand, message: check.error || "Cannot write to destination folder." });
      return;
    }

    const space = await window.archiveMaster!.checkDiskSpace(targetFolder);

    if (activeBuildIdRef.current) {
      await window.archiveMaster!.cancelBuild(activeBuildIdRef.current);
    }

    const isContinuation = isLightEdition
      ? (discStartIndex > 0 || generatedDiscs.length > 0 || needsNewDestinationRef.current)
      : false;

    tickRef.current = 0;
    stepTickRef.current = 0;
    stepIdxRef.current = 0;
    setSelectedWorkspaceStep(null);
    if (!isContinuation) {
      setBuildPercent(0);
      setFilesCopied(0);
      setCurrentStepIdx(-1);
      setCurrentDisc("DISC_001");
      addLog("info", `Starting build: ${projectName}`);
    } else {
      addLog("info", `Continuing build in memory: ${projectName} from disc ${discStartIndex + 1} (${filesCopied} files already archived)`);
    }
    setBuildStatus("running");
    setCompletedBuildStats(null);
    
    setBuildPaused(false);
    setLastBuildOutcome(null);
    lastBuildOutcomeRef.current = null;
    setCopySpeed(null);
    setEta("");
    if (!isContinuation) {
      const p = PROFILES[archiveProfile];
      addLog("info", `Profile: ${p ? p.label : archiveProfile} → Effective: ${effectiveCap} GB`);
      addLog("info", `Organize by: ${organizeBy}`);
    }

    const baseName = sanitizeProjectName(projectName);

    // MB50 — multi-media continuation detection.
    let continuationStatePath: string | null = null;
    let continuationRootPath: string | null = null;
    let isMultiDestContinuation = isContinuation;
    const priorOutputPath = lastBuildOutputRef.current || lastBuildOutputPath;
    if (!isLightEdition && (priorOutputPath || projectId) && (needsNewDestination || needsNewDestinationRef.current)) {
      const probe = await window.archiveMaster!.buildStateProbe(priorOutputPath || "", projectId).catch(() => null);
      if (probe && probe.ok && probe.exists && (probe.projectId === null || !projectId || probe.projectId === projectId) && !probe.completed && (probe.discStartIndex || 0) >= 0) {
        isMultiDestContinuation = true;
        continuationStatePath = probe.statePath || `${priorOutputPath}\\.archive-state.json`;
        continuationRootPath = priorOutputPath;
        addLog("info", `Continuing project on another destination (${probe.discStartIndex} of ${archivePlan?.discs?.length || "?"} discs already archived).`);
      }
    }

    // Defect-003 (real-run): an explicit Resume Build on a restored interrupted
    // project must target the persisted checkpoint folder (lastBuildOutputPath).
    // Deriving outputPath from destFolder + projectName is unsound because a
    // collision-suffix rename can change projectName ("My Archive …" -> "…-01"),
    // which would silently start a fresh build in a "…-01" folder instead of
    // continuing the saved checkpoint. Resume only engages via the Resume Build
    // control (resumeAutoContinueRef set), so manual START BUILD keeps the
    // normal fresh/rollover flow untouched.
    const resumeCheckpointPath = (resumeAutoContinueRef.current && !isMultiDestContinuation) ? (lastBuildOutputRef.current || lastBuildOutputPath) : null;
    let outputPath = resumeCheckpointPath || `${targetFolder}\\${baseName}`;
    let effectiveProjectName = projectName;
    if (window.archiveMaster) {
      const status = await window.archiveMaster.buildTargetStatus(outputPath, projectId);
      const resumableMine = !isLightEdition && status.exists && status.isResumable;
      if (isMultiDestContinuation && status.exists && !resumableMine) {
        setBuildStatus("idle");
        await showAlert({ title: appBrand, message: `The destination already contains a "${baseName}" folder from another project. Choose an empty destination to continue.` });
        return;
      }
      if (status.exists && !resumableMine && !isMultiDestContinuation) {
        let idx = 1;
        while (true) {
          const candidate = `${targetFolder}\\${baseName}-${String(idx).padStart(2, "0")}`;
          const st = await window.archiveMaster.buildTargetStatus(candidate, projectId);
          if (isLightEdition) {
            if (!st.exists) { outputPath = candidate; break; }
          } else {
            if (!st.exists || st.isResumable) { outputPath = candidate; break; }
            if (st.exists && st.isResumable) { outputPath = candidate; break; }
          }
          idx += 1;
        }
        addLog("info", `Output folder already exists; using ${outputPath}`);
        const resolvedName = outputPath.split(/[\\/]/).pop() || baseName;
        effectiveProjectName = resolvedName;
        if (resolvedName !== projectName) {
          setProjectName(resolvedName);
        }
      } else if (resumableMine && !isMultiDestContinuation) {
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
          const resolvedName = outputPath.split(/[\\/]/).pop() || baseName;
          effectiveProjectName = resolvedName;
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
      // A new project has no projectPath until the user explicitly saves it.
      // Establish the same non-invasive project-file location used by the
      // existing Save Project flow before the build starts, so the configured
      // autosave timer can persist recovery metadata without opening a dialog.
      if (!isLightEdition && !projectPathRef.current) {
        const automaticProjectPath = `${targetFolder}\\${sanitizeProjectFileName(effectiveProjectName)}`;
        await saveProject(automaticProjectPath, {
          projectName: effectiveProjectName,
          lastBuildOutputPath: outputPath,
        });
        addLog("info", `Project autosave initialized: ${automaticProjectPath}`);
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

      let activePlanId: string | null = null;
      let effectivePlan: BuildPlanResult | null = archivePlan || resumeEnginePlanRef.current || null;
      // one-shot: the plan restored by an explicit Resume Build must not linger.
      resumeEnginePlanRef.current = null;

      if (lastScanId) {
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
        activePlanId = planResult.planId;
        effectivePlan = planResult;
        setArchivePlan(planResult);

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
      } else if (!effectivePlan && !isMultiDestContinuation && !lastBuildOutputPath) {
        throw new Error("No scan data available. Scan a source folder first.");
      }

      const discCount = effectivePlan?.discs?.length || 0;
      const effectiveDiscIndex = Math.max(0, Math.min(discCount > 0 ? discCount - 1 : 0, discStartIndex || 0));
      const targetDisc = effectivePlan?.discs && effectivePlan.discs.length > effectiveDiscIndex
        ? effectivePlan.discs[effectiveDiscIndex]
        : (effectivePlan?.discs && effectivePlan.discs.length > 0 ? effectivePlan.discs[0] : null);
      const targetDiscCost = targetDisc ? (targetDisc.projectedTotalBytes || targetDisc.totalBytes || 0) : 0;
      const anyDestCanStart = validDestsInput.some((d) => (d.usableBytes ?? 0) >= targetDiscCost && (d.usableBytes ?? 0) > 0) || (space.ok && space.availableBytes >= targetDiscCost);
      const aggregateUsable = ((effectivePlan && effectivePlan.destinations) || []).reduce((sum, d) => sum + (d.usableCapacity || 0), 0);

      if (!anyDestCanStart && targetDiscCost > 0 && !isMultiDestContinuation) {
        if (isLightEdition) {
          const title = t((language || "en") as LanguageCode, "insufficientDestinationCapacityTitle");
          const msg = t((language || "en") as LanguageCode, "insufficientDestinationCapacityMessage");
          addLog("warn", `${title} ${msg.replace(/\n+/g, " ")}`);
          await showAlert({ title, message: msg });
          setBuildStatus("idle");
          return;
        }
        addLog("warn", `No configured destination has enough space for the next archive disc (${targetDisc?.label || "DISC_001"}): needs ${formatBytes(targetDiscCost)}, best available ${formatBytes(Math.max(space.availableBytes, ...validDestsInput.map((d) => d.usableBytes ?? 0)))}. The build will start and request additional destinations as needed.`);
      } else if (effectivePlan && aggregateUsable > 0 && aggregateUsable < effectivePlan.projectedTotalBytes && !isMultiDestContinuation) {
        if (isLightEdition) {
          const title = t((language || "en") as LanguageCode, "insufficientDestinationCapacityTitle");
          const msg = t((language || "en") as LanguageCode, "insufficientDestinationCapacityMessage");
          addLog("warn", `${title} ${msg.replace(/\n+/g, " ")}`);
          await showAlert({ title, message: msg });
          setBuildStatus("idle");
          return;
        }
        addLog("info", `Project size (${formatBytes(effectivePlan.projectedTotalBytes)}) exceeds current configured destination space (${formatBytes(aggregateUsable)}). Build will proceed and rollover or request additional destinations as space is used.`);
      }

      if (isLightEdition && effectivePlan) {
        const isCapacityInsufficient = effectivePlan.distributionFeasible === false ||
          effectivePlan.conditions?.aggregateStatus === "AGGREGATE_CAPACITY_INSUFFICIENT" ||
          (Array.isArray(effectivePlan.unallocatedFiles) && effectivePlan.unallocatedFiles.length > 0) ||
          (Array.isArray(effectivePlan.conditions?.caseB_unfittableFiles) && effectivePlan.conditions.caseB_unfittableFiles.length > 0);
        if (isCapacityInsufficient) {
          const title = t((language || "en") as LanguageCode, "insufficientDestinationCapacityTitle");
          const msg = t((language || "en") as LanguageCode, "insufficientDestinationCapacityMessage");
          addLog("warn", `${title} ${msg.replace(/\n+/g, " ")}`);
          await showAlert({ title, message: msg });
          setBuildStatus("idle");
          return;
        }

        const quotaCheck = checkLightSourceQuota(effectivePlan);
        if (quotaCheck.exceeded) {
          addLog("warn", LIGHT_SOURCE_QUOTA_MESSAGE);
          await showAlert({ title: "ArchiveMaster Light", message: LIGHT_SOURCE_QUOTA_MESSAGE });
          setBuildStatus("idle");
          return;
        }
      }

      const statePath = isLightEdition ? null : `${outputPath}\\.archive-state.json`;
      const started = await window.archiveMaster!.startBuild(activePlanId, {
        outputPath,
        projectPath: isLightEdition ? null : (projectPathRef.current || projectPath),
        statePath,
        plan: effectivePlan || undefined,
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
        projectName: effectiveProjectName,
        destinationId: destinations[0]?.id,
        destinationCapacity: { safetyMarginPercent: safetyMargin },
        forceFresh: isLightEdition ? (isMultiDestContinuation ? false : true) : (pendingForceFreshRef.current || undefined),
        createdAt: projectCreatedAt || undefined,
        sessionOnly: isLightEdition,
        persistenceEnabled: !isLightEdition,
        isLightEdition,
        ...(isLightEdition && isMultiDestContinuation
          ? { inMemoryContinuation: { discStartIndex, filesCopied, completedDiscs: generatedDiscs } }
          : {}),
        ...(isMultiDestContinuation && continuationStatePath
          ? { continuationStatePath, indexRootPath: continuationRootPath || undefined }
          : {}),
      });
      pendingForceFreshRef.current = false;
      activeBuildIdRef.current = started.buildId;
      if (started.resumed) {
        addLog("info", `Resuming previous build (${started.skippedCount ?? 0} files already copied).`);
      }
      if (!isLightEdition && appSettingsRef.current.autoSaveEnabled) {
        const intervalMs = appSettingsRef.current.autoSaveInterval * 60 * 1000;
        autoSaveTimerRef.current = setInterval(() => {
          if (activeBuildIdRef.current) {
            void saveBuildProgress().catch(() => {});
            if (projectPathRef.current) {
              void saveProject().catch(() => {});
            }
          }
        }, intervalMs);
      }
    } catch (error) {
      const isQuota =
        (error as { code?: string })?.code === "LIGHT_SOURCE_QUOTA_EXCEEDED" ||
        (error instanceof Error && error.message.includes("LIGHT_SOURCE_QUOTA_EXCEEDED"));
      const message = isQuota
        ? LIGHT_SOURCE_QUOTA_MESSAGE
        : (error instanceof Error ? error.message : "Failed to start build");
      addLog("error", message);
      await showAlert({ title: isQuota ? "ArchiveMaster Light" : "ArchiveMaster", message });
      setBuildStatus("idle");
    }
  };

  const stopBuild = async () => {
    if (isCancellingBuildRef.current) return;
    isCancellingBuildRef.current = true;
    setIsCancellingBuild(true);
    addLog("warn", "Cancelling build...");

    try {
      if (activeBuildIdRef.current && window.archiveMaster?.cancelBuild) {
        const bid = activeBuildIdRef.current;
        await window.archiveMaster.cancelBuild(bid);
      }
    } catch (err) {
      addLog("error", `Cancel request failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTimeout(() => {
        if (isCancellingBuildRef.current) {
          activeBuildIdRef.current = null;
          isCancellingBuildRef.current = false;
          setIsCancellingBuild(false);
          setBuildStatus("idle");
          lastBuildOutcomeRef.current = "cancelled";
          setLastBuildOutcome("cancelled");
          setBuildPaused(false);
          addLog("warn", "Build cancelled by user.");
        }
      }, 600);
    }
  };

  // @ts-expect-error Preserved internally for Phase 2 persistence decoupling
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const saveProjectAndClose = async () => {
    setBuildCancelOpen(false);
    await stopBuild();
    try {
      const saved = await saveProject();
      if (saved) {
        addLog("info", "Project saved.");
      }
    } catch (e) {
      addLog("error", `Failed to save project: ${e instanceof Error ? e.message : "Unknown error"}`);
    }
    await newProject(true);
    if (mainContentRef.current) {
      mainContentRef.current.scrollTop = 0;
    }
    addLog("info", "Workspace reset. Ready for a new project.");
  };

  const pauseBuild = async () => {
    try {
      if (activeBuildIdRef.current && window.archiveMaster?.pauseBuild) {
        await window.archiveMaster.pauseBuild(activeBuildIdRef.current);
      }
    } catch {
      /* Safe ignore */
    }
    setBuildPaused(true);
    addLog("info", "Build paused by user.");
  };

  const resumeBuild = async () => {
    const bid = activeBuildIdRef.current;

    if (bid) {
      // Live in-memory build: engine pause/resume is authoritative.
      let res: { ok: boolean; error?: string } | null = null;
      try {
        res = await window.archiveMaster!.resumeBuild(bid);
      } catch (err) {
        addLog("error", `Failed to resume build: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      const outcome = interpretResumeResult(res);
      if (!outcome.ok) {
        addLog("error", outcome.message);
        return; // do not change local paused state or report a false "resumed"
      }
      setBuildPaused(false);
      addLog("info", "Build resumed.");
      return;
    }

    if (isLightEdition) {
      if (discStartIndex > 0 || generatedDiscs.length > 0 || needsNewDestinationRef.current) {
        setBuildPaused(false);
        await startBuild();
        return;
      }
      addLog("warn", "In ArchiveMaster Light, projects cannot be resumed after closing the application.");
      return;
    }

    // Reopened/restored interrupted project: there is no live in-memory handle.
    // Route the Resume action into the real continuation engine (evaluateResume
    // + buildExecution) instead of a no-op IPC on an empty activeBuilds map.
    if (resumeAttemptInFlightRef.current) {
      addLog("warn", "Resume already in progress; ignoring duplicate click.");
      return;
    }
    const outputPath = (lastBuildOutputRef.current || lastBuildOutputPath) as string;
    if (!outputPath) {
      addLog("error", "Cannot resume: no previous build output location is known.");
      return;
    }
    resumeAttemptInFlightRef.current = true;
    try {
      let status: { exists: boolean; isResumable: boolean; error?: string } | null = null;
      try {
        status = await window.archiveMaster!.buildTargetStatus(outputPath, projectId);
      } catch (err) {
        addLog("error", `Cannot resume: build status check failed (${err instanceof Error ? err.message : String(err)}).`);
        return;
      }
      const route = decideResumePath({
        outputPath,
        targetStatus: status,
      });
      if (route === "not-resumable") {
        addLog("error", "Cannot resume: the saved checkpoint is not resumable (missing, corrupt, completed, or owned by another project). Start a new build or review the destination.");
        setBuildPaused(false);
        return;
      }
      // Shared Resume path (both banner and dashboard Resume buttons). The
      // engine's build:start requires a matching requestedPlan for
      // evaluateResume; if the renderer has no archive plan yet (e.g. the
      // restored state raced the plan-sync effect), rebuild it from the
      // persisted probe so the resume never reaches the "No matching plan"
      // rejection.
      if (!archivePlan || !archivePlan.discs || archivePlan.discs.length === 0) {
        try {
          const probe = await window.archiveMaster!.buildStateProbe(outputPath, projectId);
          if (probe && probe.ok && probe.plan) {
            const restored = normalizeRestoredPlan(probe.plan, formatBytes);
            resumeEnginePlanRef.current = restored;
            setArchivePlan(restored);
          }
        } catch {
          /* non-fatal */
        }
      }
      // Continue the existing interrupted project through the validated engine path.
      resumeAutoContinueRef.current = true;
      await startBuild();
    } catch (err) {
      addLog("error", `Resume failed: ${err instanceof Error ? err.message : String(err)}`);
      setBuildPaused(false);
    } finally {
      resumeAttemptInFlightRef.current = false;
    }
  };

  const saveBuildProgress = async () => {
    if (!activeBuildIdRef.current) return;
    await window.archiveMaster!.saveBuildProgress(activeBuildIdRef.current);
    addLog("success", "Build progress saved.");
  };

  // @ts-expect-error Preserved internally for Phase 2 persistence decoupling
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const saveCurrentOperation = async () => {
    if (activeBuildIdRef.current) {
      await saveBuildProgress().catch(() => {});
    }
    const saved = await saveProject();
    if (saved) {
      addLog("success", "Project and current operation saved.");
    }
    return saved;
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
    { label: t(language, "settings"), items: [["settings", Settings, t(language, "settings")], ["help", HelpCircle, t(language, "help")]] },
  ];

  // ─── Page: Workspace ────────────────────────────────────────────────────────

  function WorkspacePage() {
    const canNavigateTo = (step: WorkspaceStep) => {
      // During active or paused build, NO manual navigation away from build dashboard is allowed
      if (buildStatus === "running" || buildStatus === "paused" || activeBuildIdRef.current !== null) {
        return step === "build";
      }
      if (scanStatus === "running" || scanStatus === "paused" || activeScanIdRef.current !== null) {
        return step === "scan";
      }
      const isBuildCompleted = isBuildCompletedStatus(buildStatus, lastBuildOutcome);
      if (step === "setup") return true;
      if (step === "scan") return false;
      if (step === "review" && (archivePlan || (generatedDiscs && generatedDiscs.length > 0))) return true;
      if (step === "build" && (lastBuildOutcome !== null || (generatedDiscs && generatedDiscs.length > 0) || lastBuildOutputPath !== null)) return true;
      if (step === "catalog" && isBuildCompleted) return true;
      return false;
    };

    const handleStepClick = (step: WorkspaceStep) => {
      if (buildStatus === "running" || buildStatus === "paused" || activeBuildIdRef.current !== null) return;
      if (scanStatus === "running" || scanStatus === "paused" || activeScanIdRef.current !== null) return;
      const isBuildCompleted = isBuildCompletedStatus(buildStatus, lastBuildOutcome);
      if (step === "setup") {
        setSelectedWorkspaceStep("setup");
      } else if (step === "review" && archivePlan && indexedFiles.length > 0) {
        setSelectedWorkspaceStep("review");
      } else if (step === "catalog" && isBuildCompleted) {
        setSelectedWorkspaceStep("catalog");
      }
    };

    const isBuildCompleted = isBuildCompletedStatus(buildStatus, lastBuildOutcome);
    const currentWorkflowStep: WorkspaceStep =
      isBuildCompleted
        ? "catalog"
        : buildStatus === "running" || buildStatus === "paused" || buildStatus === "error" || activeBuildIdRef.current !== null
        ? "build"
        : scanStatus === "running" || scanStatus === "paused" || activeScanIdRef.current !== null
        ? "scan"
        : selectedWorkspaceStep && canNavigateTo(selectedWorkspaceStep)
        ? selectedWorkspaceStep
        : archivePlan && indexedFiles.length > 0 && scanStatus === "complete"
        ? "review"
        : "setup";

    const completedWorkflowSteps: WorkspaceStep[] = [];
    if (scanStatus === "complete" || archivePlan || buildStatus === "running" || buildStatus === "paused" || isBuildCompleted) {
      completedWorkflowSteps.push("setup");
    }
    if (scanStatus === "complete" || archivePlan || buildStatus === "running" || buildStatus === "paused" || isBuildCompleted) {
      completedWorkflowSteps.push("scan");
    }
    if (buildStatus === "running" || buildStatus === "paused" || isBuildCompleted) {
      completedWorkflowSteps.push("review");
    }
    if (isBuildCompleted) {
      completedWorkflowSteps.push("build");
    }

    const exportLogs = () => {
      const text = logs.map(e => `[${e.time}] [${e.level}] ${e.message}`).join("\n");
      const blob = new Blob([text], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `archivemaster-log-${nowTime().replace(/:/g, "-")}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    };

    return (
      <div className="mx-auto max-w-[1100px] px-6 py-6 pb-16 space-y-6">
        {/* Workspace Stepper */}
        <WorkspaceStepper
          currentStep={currentWorkflowStep}
          completedSteps={completedWorkflowSteps}
          onStepClick={handleStepClick}
          canNavigateTo={canNavigateTo}
        />

        {/* ─── State-Driven Views ─── */}
        {currentWorkflowStep === "setup" && (
          <WorkspaceSetupView
            projectName={projectName}
            setProjectName={setProjectName}
            sourceFolders={sourceFolders}
            setSourceFolders={setSourceFolders}
            pickDirectoryForSource={pickDirectoryForSource}
            destinations={destinations}
            setDestinations={setDestinations}
            addDestinationFolder={addDestinationFolder}
            pickDestinationFor={pickDestinationFor}
            removeDestination={removeDestination}
            moveDestination={moveDestination}
            revalidateDestination={revalidateDestination}
            handleDestPathCommit={handleDestPathCommit}
            capacityInfo={capacityInfo}
            archivePlan={archivePlan}
            archiveProfile={archiveProfile}
            setArchiveProfile={setArchiveProfile}
            customSize={customSize}
            setCustomSize={setCustomSize}
            customSizeUnit={customSizeUnit}
            setCustomSizeUnit={setCustomSizeUnit}
            safetyMargin={safetyMargin}
            setSafetyMargin={setSafetyMargin}
            profileSize={profileSize}
            effectiveCap={effectiveCap}
            organizeBy={organizeBy}
            setOrganizeBy={setOrganizeBy}
            useCustomExtensions={useCustomExtensions}
            setUseCustomExtensions={setUseCustomExtensions}
            customExtensions={customExtensions}
            setCustomExtModalOpen={setCustomExtModalOpen}
            dateSource={dateSource}
            setDateSource={setDateSource}
            dateSources={dateSources}
            setDateSources={setDateSources}
            rules={rules}
            toggleRule={toggleRule}
            generateThumbnails={generateThumbnails}
            setGenerateThumbnails={setGenerateThumbnails}
            thumbnailQuality={thumbnailQuality}
            setThumbnailQuality={setThumbnailQuality}
            analysisMode={analysisMode}
            setAnalysisMode={setAnalysisMode}
            onStartScan={() => { void startScan(); }}
          />
        )}

        {currentWorkflowStep === "scan" && (
          <WorkspaceScanView
            scanProgress={scanProgress}
            sourceFolders={sourceFolders}
            isPaused={scanPaused}
            onPauseScan={() => { void pauseScan(); }}
            onResumeScan={() => { void resumeScan(); }}
            onCancelScan={() => { void cancelScan(); }}
            isCancelling={isCancellingScan}
          />
        )}

        {currentWorkflowStep === "review" && (
          <WorkspaceReviewView
            scanResult={scanResult}
            indexedFilesCount={indexedFiles.length}
            archivePlan={archivePlan}
            capacityInfo={capacityInfo}
            destinations={destinations}
            needsNewDestination={needsNewDestination}
            needsNewDestinationMsg={needsNewDestinationMsg ?? undefined}
            isLightEdition={isLightEdition}
            language={language}
            onStartBuild={() => { void startBuild(); }}
            onReScan={() => { void startScan(); }}
          />
        )}

        {currentWorkflowStep === "build" && (
          <WorkspaceBuildDashboard
            projectName={projectName}
            buildStatus={buildStatus}
            buildPaused={buildPaused}
            currentStepName={currentStepName}
            currentStepIdx={currentStepIdx}
            currentDisc={currentDisc}
            eta={eta}
            copySpeed={copySpeed}
            currentFilePath={currentBuildFile}
            filesCopied={filesCopied}
            archivePlan={archivePlan}
            buildPercent={buildPercent}
            destinations={destinations}
            onPause={() => { void pauseBuild(); }}
            onResume={() => { void resumeBuild(); }}
            onCancelOpen={() => { void stopBuild(); }}
            isCancelling={isCancellingBuild}
            lastBuildOutcome={lastBuildOutcome}
          />
        )}

        {currentWorkflowStep === "catalog" && (
          <WorkspaceCompletedView
            projectName={projectName}
            archivePlan={archivePlan}
            indexedFilesCount={indexedFiles.length}
            lastBuildOutputPath={lastBuildOutputPath}
            completedFilesCount={completedBuildStats?.filesArchived}
            completedBytes={completedBuildStats?.totalBytes}
            completedDiscsCount={completedBuildStats?.discsCount ?? (generatedDiscs.length > 0 ? generatedDiscs.length : undefined)}
            onOpenOutputFolder={() => {
              if (lastBuildOutputPath) void window.archiveMaster?.openPath(lastBuildOutputPath);
            }}
            onNewProject={() => { void handleFileMenuAction("New Project"); }}
          />
        )}

        {/* ─── Cancel Build Dialog ─── */}
        <Dialog open={buildCancelOpen} onOpenChange={(o) => { if (!o) setBuildCancelOpen(false); }}>
          <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle">
            <DialogHeader>
              <DialogTitle>Cancel Archive Project?</DialogTitle>
              <DialogDescription className="text-foreground-muted">
                Are you sure you want to cancel the current archive operation? Cancelling permanently terminates the project. It cannot be resumed later.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <button
                onClick={() => setBuildCancelOpen(false)}
                className="px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground transition-colors text-caption"
              >
                Continue Execution
              </button>
              <button
                onClick={() => { setBuildCancelOpen(false); void stopBuild(); }}
                className="px-3 py-1.5 rounded-md border border-error/40 bg-error-subtle text-error hover:bg-error/20 transition-colors text-caption"
              >
                Cancel Definitely
              </button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ─── Log Drawer (Progressive Disclosure) ─── */}
        <WorkspaceLogDrawer
          logs={logs}
          autoScroll={autoScroll}
          onToggleAutoScroll={() => setAutoScroll((v) => !v)}
          onClear={() => setLogs([])}
          onExport={exportLogs}
          isOpen={logOpen}
          onToggleOpen={() => setLogOpen((v) => !v)}
        />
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
        { name: "Master Catalog", path: `${base}\\Catalog ${baseName}.html`, type: "Catalog", disc: "ALL" },
        { name: "Disc Labels", path: `${base}\\labels.pdf`, type: "Label", disc: "ALL" },
      ];
      archivePlan?.discs.forEach((disc) => {
        files.push({ name: `Catalog — ${disc.label}`, path: `${base}\\${baseName} - ${disc.label}\\Catalog ${baseName} - ${disc.label}.html`, type: "Catalog", disc: disc.label });
      });
      setReportFiles(files);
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
        lightEdition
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
      <header className="flex-shrink-0 h-12 bg-surface border-b border-border flex items-center px-4 gap-3 select-none z-10">
        <div className="flex items-center gap-2.5 mr-2">
          <div className="flex size-7 items-center justify-center rounded-md bg-accent-subtle overflow-hidden p-0.5">
            <img src={appIconUrl} alt="ArchiveMaster Light" className="size-6 object-contain" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-foreground">{isLightEdition ? "ArchiveMaster Light 1.0" : "ArchiveMaster"}</span>
        </div>

        {/* Top Menu Bar (File, Edit, View, Tools, Help) */}
        <nav ref={menuRef} role="menubar" aria-label="Application Menu" className="flex items-center gap-0.5">
          {/* File Menu */}
          <div className="relative">
            <button
              aria-label="File"
              aria-haspopup="true"
              aria-expanded={fileMenuOpen}
              onClick={() => { closeOtherMenus("file"); setFileMenuOpen(v => !v); }}
              onMouseEnter={() => { if (anyMenuOpen && !fileMenuOpen) { closeOtherMenus("file"); setFileMenuOpen(true); } }}
              className={`flex items-center gap-1 text-sm px-2.5 h-8 rounded-md border transition-colors ${
                fileMenuOpen ? "bg-surface-secondary text-foreground border-border-strong font-medium" : "text-foreground-muted border-transparent hover:bg-surface-hover hover:text-foreground"
              }`}
            >
              <span>{t(language, "fileMenu")}</span>
              <ChevronDown size={11} className={`transition-transform duration-150 ${fileMenuOpen ? "rotate-180" : ""}`} />
            </button>

            {fileMenuOpen && (
              <div role="menu" className="absolute top-full left-0 mt-1 w-64 bg-surface border border-border-subtle rounded-lg shadow-elevation-2 py-1.5 z-50">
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
                          <span className="whitespace-nowrap">{t(language, "recentProjects")}</span>
                        </div>
                        <ChevronRight size={12} className="flex-shrink-0" />
                      </button>
                      {recentMenuOpen && (
                        <div
                          onMouseLeave={() => setRecentMenuOpen(false)}
                          className="absolute left-full top-0 ml-1 w-64 bg-surface border border-border-subtle rounded-lg shadow-elevation-2 py-1.5 z-50"
                        >
                          {recentProjects.length === 0 ? (
                            <div className="px-4 py-2 text-caption text-foreground-muted/60 italic">{t(language, "noRecentProjects")}</div>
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
                        <span className="whitespace-nowrap">
                          {item[0] === "New Project" ? t(language, "newProject") :
                           item[0] === "Open Project" ? t(language, "openProject") :
                           item[0] === "Save Project" ? t(language, "saveProject") :
                           item[0] === "Save Project As..." ? t(language, "saveProjectAs") :
                           item[0] === "Project Properties" ? t(language, "projectProperties") :
                           item[0] === "Exit" ? t(language, "exit") :
                           item[0]}
                        </span>
                      </div>
                      {item[1] && <span className="text-caption font-mono text-foreground-muted/40 flex-shrink-0">{item[1]}</span>}
                    </button>
                  )
                )}
              </div>
            )}
          </div>

          {!isLightEdition && (
            <>
              {/* Edit Menu */}
          <div className="relative">
            <button
              aria-label="Edit"
              aria-haspopup="true"
              aria-expanded={editMenuOpen}
              onClick={() => { closeOtherMenus("edit"); setEditMenuOpen(v => !v); }}
              onMouseEnter={() => { if (anyMenuOpen && !editMenuOpen) { closeOtherMenus("edit"); setEditMenuOpen(true); } }}
              className={`flex items-center gap-1 text-sm px-2.5 h-8 rounded-md border transition-colors ${
                editMenuOpen ? "bg-surface-secondary text-foreground border-border-strong font-medium" : "text-foreground-muted border-transparent hover:bg-surface-hover hover:text-foreground"
              }`}
            >
              <span>{t(language, "editMenu")}</span>
              <ChevronDown size={11} className={`transition-transform duration-150 ${editMenuOpen ? "rotate-180" : ""}`} />
            </button>
            {editMenuOpen && (
              <div role="menu" className="absolute top-full left-0 mt-1 w-60 bg-surface border border-border-subtle rounded-lg shadow-elevation-2 py-1.5 z-50">
                <button
                  role="menuitem"
                  onClick={() => { setEditMenuOpen(false); }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors"
                >
                  <span>{t(language, "selectAll")}</span>
                  <span className="text-caption font-mono text-foreground-muted/40">Ctrl+A</span>
                </button>
                <button
                  role="menuitem"
                  onClick={() => { setEditMenuOpen(false); }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors"
                >
                  <span>{t(language, "clearSelection")}</span>
                  <span className="text-caption font-mono text-foreground-muted/40">Esc</span>
                </button>
                <div className="mx-3 my-1.5 border-t border-border-subtle" />
                <button
                  role="menuitem"
                  onClick={() => { setEditMenuOpen(false); setActivePage("settings"); }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors"
                >
                  <span>{t(language, "preferences")}</span>
                  <span className="text-caption font-mono text-foreground-muted/40">Ctrl+,</span>
                </button>
              </div>
            )}
          </div>

          {/* View Menu */}
          <div className="relative">
            <button
              aria-label="View"
              aria-haspopup="true"
              aria-expanded={viewMenuOpen}
              onClick={() => { closeOtherMenus("view"); setViewMenuOpen(v => !v); }}
              onMouseEnter={() => { if (anyMenuOpen && !viewMenuOpen) { closeOtherMenus("view"); setViewMenuOpen(true); } }}
              className={`flex items-center gap-1 text-sm px-2.5 h-8 rounded-md border transition-colors ${
                viewMenuOpen ? "bg-surface-secondary text-foreground border-border-strong font-medium" : "text-foreground-muted border-transparent hover:bg-surface-hover hover:text-foreground"
              }`}
            >
              <span>{t(language, "viewMenu")}</span>
              <ChevronDown size={11} className={`transition-transform duration-150 ${viewMenuOpen ? "rotate-180" : ""}`} />
            </button>
            {viewMenuOpen && (
              <div role="menu" className="absolute top-full left-0 mt-1 w-60 bg-surface border border-border-subtle rounded-lg shadow-elevation-2 py-1.5 z-50">
                <button role="menuitem" onClick={() => { setViewMenuOpen(false); setActivePage("workspace"); }} className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                  <span>{t(language, "workspace")}</span>
                  <span className="text-caption font-mono text-foreground-muted/40">Ctrl+1</span>
                </button>
                <div className="mx-3 my-1.5 border-t border-border-subtle" />
                <button role="menuitem" onClick={() => { setViewMenuOpen(false); setLogOpen(v => !v); }} className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                  <span>{t(language, "toggleLogs")}</span>
                  <span className="text-caption font-mono text-foreground-muted/40">Ctrl+L</span>
                </button>
              </div>
            )}
          </div>

          {/* Tools Menu */}
          <div className="relative">
            <button
              aria-label="Tools"
              aria-haspopup="true"
              aria-expanded={toolsMenuOpen}
              onClick={() => { closeOtherMenus("tools"); setToolsMenuOpen(v => !v); }}
              onMouseEnter={() => { if (anyMenuOpen && !toolsMenuOpen) { closeOtherMenus("tools"); setToolsMenuOpen(true); } }}
              className={`flex items-center gap-1 text-sm px-2.5 h-8 rounded-md border transition-colors ${
                toolsMenuOpen ? "bg-surface-secondary text-foreground border-border-strong font-medium" : "text-foreground-muted border-transparent hover:bg-surface-hover hover:text-foreground"
              }`}
            >
              <span>{t(language, "toolsMenu")}</span>
              <ChevronDown size={11} className={`transition-transform duration-150 ${toolsMenuOpen ? "rotate-180" : ""}`} />
            </button>
            {toolsMenuOpen && (
              <div role="menu" className="absolute top-full left-0 mt-1 w-64 bg-surface border border-border-subtle rounded-lg shadow-elevation-2 py-1.5 z-50">
                <button role="menuitem" onClick={() => { setToolsMenuOpen(false); void startScan(); }} className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                  <span>{t(language, "scanSourceFolders")}</span>
                </button>
                <button role="menuitem" onClick={() => { setToolsMenuOpen(false); void startBuild(); }} className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                  <span>{t(language, "buildArchiveDiscs")}</span>
                </button>
                <div className="mx-3 my-1.5 border-t border-border-subtle" />
                <button role="menuitem" onClick={() => { setToolsMenuOpen(false); setActivePage("settings"); }} className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                  <span>{t(language, "systemDiagnostics")}</span>
                </button>
              </div>
            )}
          </div>

            </>
          )}

          {/* Help Menu */}
          <div className="relative">
            <button
              aria-label="Help"
              aria-haspopup="true"
              aria-expanded={helpMenuOpen}
              onClick={() => { closeOtherMenus("help"); setHelpMenuOpen(v => !v); }}
              onMouseEnter={() => { if (anyMenuOpen && !helpMenuOpen) { closeOtherMenus("help"); setHelpMenuOpen(true); } }}
              className={`flex items-center gap-1 text-sm px-2.5 h-8 rounded-md border transition-colors ${
                helpMenuOpen ? "bg-surface-secondary text-foreground border-border-strong font-medium" : "text-foreground-muted border-transparent hover:bg-surface-hover hover:text-foreground"
              }`}
            >
              <span>{t(language, "helpMenu")}</span>
              <ChevronDown size={11} className={`transition-transform duration-150 ${helpMenuOpen ? "rotate-180" : ""}`} />
            </button>
            {helpMenuOpen && (
              <div role="menu" className="absolute top-full left-0 mt-1 w-64 bg-surface border border-border-subtle rounded-lg shadow-elevation-2 py-1.5 z-50">
                <button role="menuitem" onClick={() => { setHelpMenuOpen(false); setHelpTab("getting-started"); setHelpInitialTopicId(undefined); setActivePage("help"); }} className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                  <span>{t(language, "gettingStarted")}</span>
                </button>
                <button role="menuitem" onClick={() => { setHelpMenuOpen(false); setHelpTab("docs"); setHelpInitialTopicId(undefined); setActivePage("help"); }} className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                  <span>{t(language, "helpDocumentation")}</span>
                  <span className="text-caption font-mono text-foreground-muted/40">F1</span>
                </button>
                <button role="menuitem" onClick={() => { setHelpMenuOpen(false); setHelpTab("faq"); setHelpInitialTopicId(undefined); setActivePage("help"); }} className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                  <span>{t(language, "faqMenu")}</span>
                </button>
                <div className="mx-3 my-1.5 border-t border-border-subtle" />
                <button role="menuitem" onClick={() => { setHelpMenuOpen(false); setHelpTab("docs"); setHelpInitialTopicId("safety"); setActivePage("help"); }} className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                  <span>{t(language, "safetyDataProtection")}</span>
                </button>
                <button role="menuitem" onClick={() => { setHelpMenuOpen(false); setHelpTab("docs"); setHelpInitialTopicId("troubleshooting"); setActivePage("help"); }} className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                  <span>{t(language, "troubleshooting")}</span>
                </button>
                <div className="mx-3 my-1.5 border-t border-border-subtle" />
                <button role="menuitem" onClick={() => { setHelpMenuOpen(false); setAboutOpen(true); }} className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-body text-foreground-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                  <span>{isLightEdition ? "About ArchiveMaster Light" : t(language, "aboutArchiveMaster")}</span>
                </button>
              </div>
            )}</div>
        </nav>

        {/* Global State & Project Title */}
        <div className="ml-auto flex items-center gap-3">
          <span className="text-caption font-mono text-foreground-muted truncate max-w-60 hidden sm:inline-block">
            {projectName}{isDirty ? " *" : ""}
          </span>

          {buildStatus === "running" && !buildPaused ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-subtle px-2.5 py-0.5 text-caption font-mono font-medium text-accent border border-accent/30">
              <span className="size-1.5 rounded-full bg-accent animate-pulse" />
              BUILDING {buildPercent}%
            </span>
          ) : buildStatus === "running" && buildPaused ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-warning-subtle px-2.5 py-0.5 text-caption font-mono font-medium text-warning border border-warning/30">
              <span className="size-1.5 rounded-full bg-warning" />
              PAUSED
            </span>
          ) : isBuildCompletedStatus(buildStatus, lastBuildOutcome) ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-success-subtle px-2.5 py-0.5 text-caption font-mono font-medium text-success border border-success/30">
              <Check size={12} strokeWidth={2.5} />
              {getBuildStatusBadge(buildStatus, lastBuildOutcome)?.text || "COMPLETED"}
            </span>
          ) : scanStatus === "paused" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-warning-subtle px-2.5 py-0.5 text-caption font-mono font-medium text-warning border border-warning/30">
              <span className="size-1.5 rounded-full bg-warning" />
              SCAN PAUSED
            </span>
          ) : scanStatus === "running" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-subtle px-2.5 py-0.5 text-caption font-mono font-medium text-accent border border-accent/30">
              <span className="size-1.5 rounded-full bg-accent animate-pulse" />
              SCANNING
            </span>
          ) : archivePlan && indexedFiles.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-secondary px-2.5 py-0.5 text-caption font-mono font-medium text-accent border border-accent/20">
              <span className="size-1.5 rounded-full bg-accent" />
              REVIEW & PLAN
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-secondary px-2.5 py-0.5 text-caption font-mono font-medium text-foreground-subtle border border-border-subtle">
              <span className="size-1.5 rounded-full bg-foreground-subtle" />
              READY
            </span>
          )}
        </div>
      </header>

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
              onNavigateToRecovery={() => setActivePage("recovery")}
            />
          )}
          {activePage === "find-duplicates" && (
            <FindDuplicatesPage
              duplicateExceptions={duplicateExceptions}
              duplicateKeepers={duplicateKeepers}
              onDuplicateDecision={persistDuplicateDecision}
              onSetKeeper={persistDuplicateKeeper}
            />
          )}
          {activePage === "recovery" && (
            <RecoveryRecycleBinPage onNavigateToHistory={() => setActivePage("recovery-history")} />
          )}
          {activePage === "recovery-history" && (
            <RecoveryHistoryPage onNavigateToRecycleBin={() => setActivePage("recovery")} />
          )}
          {activePage === "catalog"   && (
            <CatalogViewerErrorBoundary>
              <CatalogViewer duplicateExceptions={duplicateExceptions} onDuplicateDecision={persistDuplicateDecision} />
            </CatalogViewerErrorBoundary>
          )}
          {activePage === "search"    && (
            <GlobalSearchPage
              initialProjectName={searchInitialProject}
              onContinueProject={handleContinueProjectFromSearch}
            />
          )}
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
          {activePage === "help"      && (
            <HelpPage
              language={language}
              initialTab={helpTab}
              initialTopicId={helpInitialTopicId}
              lightEdition
              onNavigateTo={(p) => {
                if (p === "workspace") setActivePage("workspace");
              }}
            />
          )}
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

      {/* About Modal */}
      <AboutModal open={aboutOpen} onOpenChange={setAboutOpen} language={language} lightEdition={isLightEdition} />
    </div>
  );
}
