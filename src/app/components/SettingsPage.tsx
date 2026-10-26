import { useState, useEffect } from "react";
import { LanguageCode, t } from "../i18n";
import { RegistryProjectEntry, DiagnosticsSummary, AppLifecycleState } from "../../types/electron";
import { formatLogTime, formatErrorTimestamp } from "../timestampFormat";

export interface AppSettingsState {
  theme: "dark" | "light" | "system";
  language: LanguageCode;
  defaultSourceFolder: string;
  defaultDestinationFolder: string;
  autoOpenReports: boolean;
  parallelCopyThreads: number;
  historyFolders: string[];
  autoSaveEnabled: boolean;
  autoSaveInterval: 1 | 3 | 5 | 10 | 60;
  databaseWarningEnabled: boolean;
  logLevel: string;
}

interface SettingsPageProps {
  appSettings: AppSettingsState;
  onSaveSettings: (patch: Partial<AppSettingsState>) => Promise<void>;
  registryProjects: RegistryProjectEntry[];
  dbTotalBytes: number;
  onRefreshRegistry: () => Promise<void>;
  language: LanguageCode;
  lightEdition?: boolean;
}

export function SettingsPage({
  appSettings,
  onSaveSettings,
  registryProjects,
  dbTotalBytes,
  onRefreshRegistry,
  language,
  lightEdition = false,
}: SettingsPageProps) {
  const [dbSearch, setDbSearch] = useState("");
  const [diagnosticsSummary, setDiagnosticsSummary] = useState<DiagnosticsSummary | null>(null);
  const [lifecycleState, setLifecycleState] = useState<AppLifecycleState | null>(null);
  const [diagFeedback, setDiagFeedback] = useState<string | null>(null);
  const [copiedLogs, setCopiedLogs] = useState(false);

  // Diagnostics filters & tab state
  const [diagTab, setDiagTab] = useState<"logs" | "errors">("logs");
  const [logFilterLevel, setLogFilterLevel] = useState<string>("ALL");
  const [logFilterSubsystem, setLogFilterSubsystem] = useState<string>("ALL");
  const [logSearch, setLogSearch] = useState<string>("");
  const [expandedErrorId, setExpandedErrorId] = useState<string | null>(null);

  // Load live diagnostics summary & lifecycle state
  const refreshDiagnostics = async () => {
    if (window.archiveMaster?.getDiagnosticsSummary) {
      const res = await window.archiveMaster.getDiagnosticsSummary();
      if (res.ok && res.summary) {
        setDiagnosticsSummary(res.summary);
      }
    }
    if (window.archiveMaster?.getLifecycleState) {
      const lState = await window.archiveMaster.getLifecycleState().catch(() => null);
      if (lState) setLifecycleState(lState);
    }
  };

  useEffect(() => {
    void refreshDiagnostics();
    const interval = setInterval(() => {
      void refreshDiagnostics();
    }, 4000);
    return () => clearInterval(interval);
  }, []);

  const handleLogLevelChange = async (newLevel: string) => {
    await onSaveSettings({ logLevel: newLevel });
    if (window.archiveMaster?.setLogLevel) {
      await window.archiveMaster.setLogLevel(newLevel);
      void refreshDiagnostics();
    }
  };

  const handleOpenLogsFolder = async () => {
    if (window.archiveMaster?.openLogsFolder) {
      await window.archiveMaster.openLogsFolder();
    } else if (window.archiveMaster?.getLogPath) {
      const { path: logPath } = await window.archiveMaster.getLogPath();
      if (logPath) await window.archiveMaster.openPath(logPath);
    }
  };

  const handleClearLogs = async () => {
    if (window.archiveMaster?.clearLogs) {
      const res = await window.archiveMaster.clearLogs();
      if (res.success) {
        setDiagFeedback(t(language, "logsCleared"));
        setTimeout(() => setDiagFeedback(null), 3000);
        void refreshDiagnostics();
      }
    }
  };

  const handleClearErrorHistory = async () => {
    if (window.archiveMaster?.clearErrorHistory) {
      const res = await window.archiveMaster.clearErrorHistory();
      if (res.ok) {
        setDiagFeedback("Error history cleared successfully");
        setTimeout(() => setDiagFeedback(null), 3000);
        void refreshDiagnostics();
      }
    }
  };

  const handleExportDiagnostics = async () => {
    if (window.archiveMaster?.exportDiagnostics) {
      const res = await window.archiveMaster.exportDiagnostics({
        theme: appSettings.theme,
        language,
        registeredDbCount: registryProjects.length
      });
      if (res.ok && res.report) {
        const blob = new Blob([JSON.stringify(res.report, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = 'archivemaster-diagnostics-' + new Date().toISOString().replace(/[:.]/g, "-") + '.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
    }
  };

  const handleCopyLogs = async () => {
    if (diagnosticsSummary?.recentEntries) {
      const text = diagnosticsSummary.recentEntries
        .map(e => '[' + e.timestamp + '] [' + e.level + ']' + (e.subsystem ? ' [' + e.subsystem + ']' : '') + (e.operationId ? ' (op:' + e.operationId + ')' : '') + ' ' + e.message)
        .join("\n");
      try {
        await navigator.clipboard.writeText(text);
        setCopiedLogs(true);
        setTimeout(() => setCopiedLogs(false), 2000);
      } catch {
        // clipboard fallback
      }
    }
  };

  const handlePickSourceFolder = async () => {
    if (!window.archiveMaster) return;
    const res = await window.archiveMaster.openDirectoryDialog();
    if (!res.canceled && res.path) {
      await onSaveSettings({ defaultSourceFolder: res.path });
    }
  };

  const handlePickDestFolder = async () => {
    if (!window.archiveMaster) return;
    const res = await window.archiveMaster.openDirectoryDialog();
    if (!res.canceled && res.path) {
      await onSaveSettings({ defaultDestinationFolder: res.path });
    }
  };

  // Filtered recent logs
  const filteredRecentLogs = (diagnosticsSummary?.recentEntries || []).filter(entry => {
    if (logFilterLevel !== "ALL" && entry.level !== logFilterLevel) return false;
    if (logFilterSubsystem !== "ALL" && (entry.subsystem || "APPLICATION") !== logFilterSubsystem) return false;
    if (logSearch.trim()) {
      const q = logSearch.toLowerCase();
      const matchMsg = entry.message.toLowerCase().includes(q);
      const matchSub = (entry.subsystem || "").toLowerCase().includes(q);
      const matchOp = (entry.operationId || "").toLowerCase().includes(q);
      if (!matchMsg && !matchSub && !matchOp) return false;
    }
    return true;
  });

  // Filtered error history
  const filteredErrors = (diagnosticsSummary?.errorHistory || []).filter(err => {
    if (logFilterSubsystem !== "ALL" && err.subsystem !== logFilterSubsystem) return false;
    if (logSearch.trim()) {
      const q = logSearch.toLowerCase();
      const matchMsg = err.message.toLowerCase().includes(q);
      const matchSub = err.subsystem.toLowerCase().includes(q);
      const matchCode = (err.errorCode || "").toLowerCase().includes(q);
      if (!matchMsg && !matchSub && !matchCode) return false;
    }
    return true;
  });

  const filteredDatabases = registryProjects.filter(p =>
    p.projectName.toLowerCase().includes(dbSearch.toLowerCase()) ||
    p.indexPath.toLowerCase().includes(dbSearch.toLowerCase())
  );
  return (
    <div className="space-y-6 pb-12 max-w-4xl">
      {/* Page Header */}
      <div>
        <h2 className="text-header font-semibold text-foreground tracking-tight">{t(language, "settings")}</h2>
        <p className="text-body text-foreground-muted mt-1">
          {lightEdition
            ? "Configure appearance, language, and copy performance."
            : "Configure application preferences, storage defaults, project database registries, diagnostics, and performance."}
        </p>
      </div>

      {/* 1. Appearance & Theme (SYS1.02) */}
      <div className="rounded-xl border border-border-subtle bg-surface p-5 shadow-sm space-y-4">
        <h3 className="text-section-title font-medium text-foreground">{t(language, "appearance")}</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-caption font-medium text-foreground-muted">{t(language, "theme")}</label>
            <select
              value={appSettings.theme}
              onChange={e => { void onSaveSettings({ theme: e.target.value as "dark" | "light" | "system" }); }}
              className="w-full bg-surface-secondary border border-border-subtle rounded-lg px-3 py-2 text-body text-foreground focus:outline-none focus:border-accent"
            >
              <option value="dark">{t(language, "darkTheme")}</option>
              <option value="light">{t(language, "lightTheme")}</option>
              <option value="system">{t(language, "systemTheme")}</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-caption font-medium text-foreground-muted">{t(language, "language")}</label>
            <select
              value={appSettings.language}
              onChange={e => { void onSaveSettings({ language: e.target.value as LanguageCode }); }}
              className="w-full bg-surface-secondary border border-border-subtle rounded-lg px-3 py-2 text-body text-foreground focus:outline-none focus:border-accent"
            >
              <option value="en">English (US)</option>
              <option value="pt">Português (Brasil)</option>
              <option value="es">Español</option>
              <option value="de">Deutsch</option>
              <option value="fr">Français</option>
            </select>
          </div>
        </div>
      </div>

      {/* 2. Default Paths */}
      {!lightEdition && (
      <div className="rounded-xl border border-border-subtle bg-surface p-5 shadow-sm space-y-4">
        <h3 className="text-section-title font-medium text-foreground">{t(language, "defaultPaths")}</h3>
        <p className="text-caption text-foreground-muted -mt-2">
          Applied automatically to new projects. Existing projects preserve their configured locations.
        </p>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-caption font-medium text-foreground-muted">{t(language, "defaultSourceFolder")}</label>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={appSettings.defaultSourceFolder}
                placeholder="No default source folder selected"
                className="flex-1 bg-surface-secondary border border-border-subtle rounded-lg px-3 py-2 text-body font-mono text-foreground focus:outline-none"
              />
              <button
                onClick={handlePickSourceFolder}
                className="px-4 py-2 text-body rounded-lg bg-surface-secondary hover:bg-surface-hover border border-border-subtle text-foreground transition-colors"
              >
                {t(language, "browse")}
              </button>
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-caption font-medium text-foreground-muted">{t(language, "defaultDestinationFolder")}</label>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={appSettings.defaultDestinationFolder}
                placeholder="No default destination folder selected"
                className="flex-1 bg-surface-secondary border border-border-subtle rounded-lg px-3 py-2 text-body font-mono text-foreground focus:outline-none"
              />
              <button
                onClick={handlePickDestFolder}
                className="px-4 py-2 text-body rounded-lg bg-surface-secondary hover:bg-surface-hover border border-border-subtle text-foreground transition-colors"
              >
                {t(language, "browse")}
              </button>
            </div>
          </div>
        </div>
      </div>

      )}

      {/* 3. Project Databases Registry (SYS1.03) */}
      {!lightEdition && (
      <div className="rounded-xl border border-border-subtle bg-surface p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-section-title font-medium text-foreground">{t(language, "databases")}</h3>
            <div className="text-caption text-foreground-muted">
              {registryProjects.length} registered databases • {(dbTotalBytes / (1024 * 1024)).toFixed(1)} MB total footprint
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={dbSearch}
              onChange={e => setDbSearch(e.target.value)}
              placeholder={t(language, "searchDatabases")}
              className="bg-surface-secondary border border-border-subtle rounded-lg px-3 py-1 text-caption text-foreground placeholder:text-foreground-muted focus:outline-none focus:border-accent w-48"
            />
            <button
              onClick={() => void onRefreshRegistry()}
              className="p-1.5 text-foreground-muted hover:text-foreground hover:bg-surface-secondary rounded-lg transition-colors"
              title="Refresh Databases"
            >
              🔄
            </button>
          </div>
        </div>

        <div className="max-h-[360px] overflow-y-auto space-y-2 border border-border-subtle rounded-lg p-2 bg-surface-secondary/20 custom-scrollbar">
          {filteredDatabases.length === 0 ? (
            <div className="p-8 text-center text-caption text-foreground-muted">
              {t(language, "noDatabasesFound")}
            </div>
          ) : (
            filteredDatabases.map((p, idx) => (
              <div key={idx} className="flex items-center justify-between p-3 rounded-lg bg-surface border border-border-subtle hover:border-accent/40 transition-colors">
                <div className="min-w-0 pr-4">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-body text-foreground truncate">{p.projectName}</span>
                    {p.status === "invalid" && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-warning-subtle text-warning border border-warning/30">
                        Invalid
                      </span>
                    )}
                  </div>
                  <div className="text-caption font-mono text-foreground-muted truncate" title={p.indexPath}>{p.indexPath}</div>
                  <div className="text-caption text-foreground-muted mt-0.5">
                    {p.sizeBytes ? `${(p.sizeBytes / 1024).toFixed(1)} KB` : "0 KB"} • {p.projectStatus || "registered"}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={async () => {
                      if (window.archiveMaster?.openPath) {
                        await window.archiveMaster.openPath(p.indexPath);
                      }
                    }}
                    className="px-2.5 py-1 text-caption rounded border border-border-subtle hover:bg-surface-secondary text-foreground transition-colors"
                  >
                    Open
                  </button>
                  <button
                    onClick={async () => {
                      if (window.archiveMaster?.registryRemove) {
                        await window.archiveMaster.registryRemove(p.indexPath);
                        void onRefreshRegistry();
                      }
                    }}
                    className="px-2.5 py-1 text-caption rounded border border-error/30 text-error hover:bg-error-subtle transition-colors"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
      )}

      {/* 4. Diagnostics & Error History (SYS1.03) */}
      {!lightEdition && (
      <div className="rounded-xl border border-border-subtle bg-surface p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-section-title font-medium text-foreground">{t(language, "diagnostics")}</h3>
            <div className="text-caption text-foreground-muted">
              Structured rotating logs, system observability, error history, and diagnostic reports
            </div>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-caption font-medium text-foreground-muted">{t(language, "logLevel")}:</label>
            <select
              value={appSettings.logLevel || diagnosticsSummary?.currentLevel || "INFO"}
              onChange={e => { void handleLogLevelChange(e.target.value); }}
              className="bg-surface-secondary border border-border-subtle rounded-md px-2.5 py-1 text-caption font-mono text-foreground focus:outline-none focus:border-accent"
            >
              <option value="DEBUG">DEBUG</option>
              <option value="INFO">INFO</option>
              <option value="WARN">WARN</option>
              <option value="ERROR">ERROR</option>
            </select>
          </div>
        </div>

        {diagFeedback && (
          <div className="rounded-md bg-success-subtle border border-success/30 px-3 py-1.5 text-caption text-success">
            {diagFeedback}
          </div>
        )}

        {/* Diagnostics action bar */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            onClick={handleOpenLogsFolder}
            className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground hover:bg-surface-hover transition-colors"
          >
            {t(language, "openLogsFolder")}
          </button>
          <button
            onClick={handleExportDiagnostics}
            className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground hover:bg-surface-hover transition-colors"
          >
            {t(language, "exportDiagnostics")}
          </button>
          <button
            onClick={handleCopyLogs}
            className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground hover:bg-surface-hover transition-colors"
          >
            {copiedLogs ? t(language, "copied") : t(language, "copyLogs")}
          </button>
          {diagTab === "errors" ? (
            <button
              onClick={handleClearErrorHistory}
              className="px-3 py-1.5 text-caption rounded-lg border border-error/30 text-error hover:bg-error-subtle transition-colors ml-auto"
            >
              {t(language, "clearErrorHistory")}
            </button>
          ) : (
            <button
              onClick={handleClearLogs}
              className="px-3 py-1.5 text-caption rounded-lg border border-error/30 text-error hover:bg-error-subtle transition-colors ml-auto"
            >
              {t(language, "clearLogs")}
            </button>
          )}
        </div>

        {/* Live Diagnostics Metrics & System Telemetry */}
        {diagnosticsSummary && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2 py-2">
            <div className="rounded-lg bg-surface-secondary/40 border border-border-subtle p-2 text-center">
              <div className="text-caption text-foreground-muted">Debug Logs</div>
              <div className="font-mono text-body font-semibold text-foreground">{diagnosticsSummary.stats.debugCount}</div>
            </div>
            <div className="rounded-lg bg-surface-secondary/40 border border-border-subtle p-2 text-center">
              <div className="text-caption text-foreground-muted">Info Logs</div>
              <div className="font-mono text-body font-semibold text-foreground">{diagnosticsSummary.stats.infoCount}</div>
            </div>
            <div className="rounded-lg bg-surface-secondary/40 border border-border-subtle p-2 text-center">
              <div className="text-caption text-foreground-muted">Warnings</div>
              <div className="font-mono text-body font-semibold text-warning">{diagnosticsSummary.stats.warnCount}</div>
            </div>
            <div className="rounded-lg bg-surface-secondary/40 border border-border-subtle p-2 text-center">
              <div className="text-caption text-foreground-muted">Errors</div>
              <div className="font-mono text-body font-semibold text-error">{diagnosticsSummary.stats.errorCount}</div>
            </div>
            <div className="rounded-lg bg-surface-secondary/40 border border-border-subtle p-2 text-center col-span-2 md:col-span-1">
              <div className="text-caption text-foreground-muted">Lifecycle Status</div>
              <div className="font-mono text-caption font-semibold text-accent uppercase">
                {lifecycleState ? `${lifecycleState.status} (${Math.floor(lifecycleState.uptimeSec / 60)}m)` : "READY"}
              </div>
            </div>
          </div>
        )}

        {/* Tab Selector & Filter Controls */}
        <div className="space-y-2 pt-2 border-t border-border-subtle">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 bg-surface-secondary p-1 rounded-lg border border-border-subtle">
              <button
                onClick={() => setDiagTab("logs")}
                className={`px-3 py-1 text-caption rounded-md transition-colors font-medium ${
                  diagTab === "logs" ? "bg-surface text-foreground shadow-sm" : "text-foreground-muted hover:text-foreground"
                }`}
              >
                Recent Log Activity ({filteredRecentLogs.length})
              </button>
              <button
                onClick={() => setDiagTab("errors")}
                className={`px-3 py-1 text-caption rounded-md transition-colors font-medium ${
                  diagTab === "errors" ? "bg-surface text-foreground shadow-sm" : "text-foreground-muted hover:text-foreground"
                }`}
              >
                {t(language, "errorHistory")} ({diagnosticsSummary?.errorHistory?.length || 0})
              </button>
            </div>

            {/* Filter controls */}
            <div className="flex items-center gap-2 flex-wrap">
              {diagTab === "logs" && (
                <select
                  value={logFilterLevel}
                  onChange={e => setLogFilterLevel(e.target.value)}
                  className="bg-surface-secondary border border-border-subtle rounded-md px-2 py-1 text-caption text-foreground focus:outline-none"
                >
                  <option value="ALL">{t(language, "allLevels")}</option>
                  <option value="DEBUG">DEBUG</option>
                  <option value="INFO">INFO</option>
                  <option value="WARN">WARN</option>
                  <option value="ERROR">ERROR</option>
                </select>
              )}

              <select
                value={logFilterSubsystem}
                onChange={e => setLogFilterSubsystem(e.target.value)}
                className="bg-surface-secondary border border-border-subtle rounded-md px-2 py-1 text-caption text-foreground focus:outline-none"
              >
                <option value="ALL">{t(language, "allSubsystems")}</option>
                <option value="LIFECYCLE">LIFECYCLE</option>
                <option value="OPERATION">OPERATION</option>
                <option value="FILESYSTEM">FILESYSTEM</option>
                <option value="PERSISTENCE">PERSISTENCE</option>
                <option value="IPC">IPC</option>
                <option value="SECURITY">SECURITY</option>
                <option value="RENDERER">RENDERER</option>
                <option value="APPLICATION">APPLICATION</option>
              </select>

              <input
                type="text"
                value={logSearch}
                onChange={e => setLogSearch(e.target.value)}
                placeholder={t(language, "searchLogs")}
                className="bg-surface-secondary border border-border-subtle rounded-md px-2.5 py-1 text-caption text-foreground placeholder:text-foreground-muted focus:outline-none focus:border-accent w-40"
              />
            </div>
          </div>

          {/* Tab 1: Recent in-memory log stream */}
          {diagTab === "logs" && (
            <div className="max-h-[220px] overflow-y-auto rounded-lg bg-surface-secondary border border-border-subtle p-2.5 font-mono text-[11px] leading-relaxed text-foreground space-y-1 custom-scrollbar">
              {filteredRecentLogs.length === 0 ? (
                <div className="p-4 text-center text-foreground-muted font-sans text-caption">
                  No log entries match the current filters.
                </div>
              ) : (
                filteredRecentLogs.slice(-60).reverse().map((entry, idx) => (
                  <div key={idx} className="flex gap-2 items-baseline">
                    <span className="text-foreground-muted shrink-0">{formatLogTime(entry.timestamp)}</span>
                    <span className={`shrink-0 font-semibold ${
                      entry.level === "ERROR" ? "text-error" :
                      entry.level === "WARN" ? "text-warning" :
                      entry.level === "DEBUG" ? "text-info" : "text-success"
                    }`}>
                      [{entry.level}]
                    </span>
                    {entry.subsystem && (
                      <span className="shrink-0 text-accent font-semibold">
                        [{entry.subsystem}]
                      </span>
                    )}
                    {entry.operationId && (
                      <span className="shrink-0 text-foreground-muted">
                        (op:{entry.operationId})
                      </span>
                    )}
                    <span className="break-all">{entry.message}</span>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Tab 2: Error History */}
          {diagTab === "errors" && (
            <div className="max-h-[220px] overflow-y-auto rounded-lg bg-surface-secondary border border-border-subtle p-2 font-mono text-[11px] leading-relaxed text-foreground space-y-2 custom-scrollbar">
              {filteredErrors.length === 0 ? (
                <div className="p-6 text-center text-foreground-muted font-sans text-caption">
                  {t(language, "noErrorsRecorded")}
                </div>
              ) : (
                filteredErrors.map(err => {
                  const isExpanded = expandedErrorId === err.errorId;
                  return (
                    <div
                      key={err.errorId}
                      className="p-2 rounded-md bg-surface border border-border-subtle space-y-1 cursor-pointer hover:border-accent/40 transition-colors font-sans"
                      onClick={() => setExpandedErrorId(isExpanded ? null : err.errorId)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold font-mono ${
                            err.severity === "CRITICAL" || err.severity === "ERROR"
                              ? "bg-error-subtle text-error border border-error/30"
                              : "bg-warning-subtle text-warning border border-warning/30"
                          }`}>
                            {err.severity}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-surface-secondary text-[10px] font-mono text-accent">
                            {err.subsystem}
                          </span>
                          {err.errorCode && (
                            <span className="text-[10px] font-mono text-foreground-muted">
                              ({err.errorCode})
                            </span>
                          )}
                          {err.occurrences && err.occurrences > 1 && (
                            <span className="px-1.5 py-0.2 rounded-full bg-accent/20 text-[10px] font-semibold text-accent">
                              {err.occurrences}x
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-foreground-muted font-mono shrink-0">
                          {formatErrorTimestamp(err.timestamp)}
                        </span>
                      </div>
                      <div className="text-body font-medium text-foreground text-[12px] break-all">
                        {err.message}
                      </div>
                      {isExpanded && Boolean(err.details) && (
                        <div className="mt-2 p-2 rounded bg-surface-secondary border border-border-subtle font-mono text-[11px] text-foreground-muted overflow-x-auto whitespace-pre-wrap">
                          {typeof err.details === "string" ? err.details : JSON.stringify(err.details, null, 2)}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
      )}

      {/* 5. Advanced Settings Rationalization (SYS1.04) */}
      <div className="rounded-xl border border-border-subtle bg-surface p-5 shadow-sm space-y-4">
        <h3 className="text-section-title font-medium text-foreground">{t(language, "advanced")}</h3>
        
        <div className="space-y-4">
          {/* Storage & File Handling */}
          {!lightEdition && (
          <div>
            <div className="text-caption font-semibold uppercase tracking-wider text-foreground-muted mb-2">{t(language, "storage")}</div>
            <div className="space-y-2.5 bg-surface-secondary/30 rounded-lg p-3 border border-border-subtle">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-body font-medium text-foreground">500 MB Database Warning</div>
                  <div className="text-caption text-foreground-muted">Display a non-blocking warning when project index database exceeds 500 MB</div>
                </div>
                <input
                  type="checkbox"
                  checked={appSettings.databaseWarningEnabled !== false}
                  onChange={e => { void onSaveSettings({ databaseWarningEnabled: e.target.checked }); }}
                  className="rounded border-border-subtle text-accent focus:ring-accent h-4 w-4"
                />
              </div>
            </div>
          </div>
          )}

          {/* Performance & Threads */}
          <div>
            <div className="text-caption font-semibold uppercase tracking-wider text-foreground-muted mb-2">{t(language, "performance")}</div>
            <div className="space-y-2.5 bg-surface-secondary/30 rounded-lg p-3 border border-border-subtle">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-body font-medium text-foreground">{t(language, "parallelCopyThreads")}</div>
                  <div className="text-caption text-foreground-muted">{t(language, "parallelCopyThreadsDesc")}</div>
                </div>
                <select
                  value={appSettings.parallelCopyThreads || 4}
                  onChange={e => { void onSaveSettings({ parallelCopyThreads: parseInt(e.target.value, 10) }); }}
                  className="bg-surface border border-border-subtle rounded-md px-3 py-1.5 text-body font-mono text-foreground focus:outline-none focus:border-accent"
                >
                  <option value={1}>{t(language, "threadsSequential")}</option>
                  <option value={2}>{t(language, "threads2")}</option>
                  <option value={4}>{t(language, "threadsDefault")}</option>
                  <option value={8}>{t(language, "threads8")}</option>
                  <option value={16}>{t(language, "threads16")}</option>
                </select>
              </div>
            </div>
          </div>

          {/* Security & Integrity */}
          <div>
            <div className="text-caption font-semibold uppercase tracking-wider text-foreground-muted mb-2">{t(language, "security")}</div>
            <div className="bg-surface-secondary/30 rounded-lg p-3 border border-border-subtle space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-body font-medium text-foreground">{t(language, "exactDuplicateAlgorithm")}</div>
                  <div className="text-caption text-foreground-muted">{t(language, "authoritativeSha256")}</div>
                </div>
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface border border-border-subtle text-caption font-mono font-medium text-success">
                  <span>🔒</span> SHA-256
                </div>
              </div>
            </div>
          </div>

          {/* Report Auto-Opening */}
          {!lightEdition && (
          <div className="flex items-center justify-between pt-2">
            <div>
              <div className="text-body font-medium text-foreground">Auto-Open Build Catalog</div>
              <div className="text-caption text-foreground-muted">Automatically launch the HTML Catalog report in the viewer upon successful archive completion</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={appSettings.autoOpenReports}
              onClick={() => onSaveSettings({ autoOpenReports: !appSettings.autoOpenReports })}
              className={`relative w-10 h-5 rounded-full border transition-colors flex-shrink-0 ${appSettings.autoOpenReports ? "bg-accent border-accent/60" : "bg-surface-secondary border-border-subtle"}`}
            >
              <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${appSettings.autoOpenReports ? "translate-x-5" : "translate-x-0.5"}`} />
            </button>
          </div>
          )}

          {/* Auto-Save */}
          {!lightEdition && (
            <>
              <div className="flex items-center justify-between pt-2">
                <div>
                  <div className="text-body font-medium text-foreground">Auto-Save Project</div>
                  <div className="text-caption text-foreground-muted">Periodically save project configuration changes to disk</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={appSettings.autoSaveEnabled}
                  onClick={() => onSaveSettings({ autoSaveEnabled: !appSettings.autoSaveEnabled })}
                  className={`relative w-10 h-5 rounded-full border transition-colors flex-shrink-0 ${appSettings.autoSaveEnabled ? "bg-accent border-accent/60" : "bg-surface-secondary border-border-subtle"}`}
                >
                  <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${appSettings.autoSaveEnabled ? "translate-x-5" : "translate-x-0.5"}`} />
                </button>
              </div>

              {appSettings.autoSaveEnabled && (
                <div className="flex items-center justify-between pl-4 pt-1">
                  <span className="text-caption text-foreground-muted">Auto-Save Interval</span>
                  <select
                    value={appSettings.autoSaveInterval}
                    onChange={e => { void onSaveSettings({ autoSaveInterval: Number(e.target.value) as 1 | 3 | 5 | 10 | 60 }); }}
                    className="bg-surface-secondary border border-border-subtle rounded-md px-2 py-1 text-caption text-foreground"
                  >
                    <option value={1}>Every 1 minute</option>
                    <option value={3}>Every 3 minutes (Default)</option>
                    <option value={5}>Every 5 minutes</option>
                    <option value={10}>Every 10 minutes</option>
                    <option value={60}>Every 1 hour</option>
                  </select>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
