// Workspace Log Drawer — Progressive disclosure for activity logs
import * as React from "react";
import { ChevronDown, ChevronUp, Download, Trash2, Terminal, CheckCircle2, AlertTriangle, XCircle, Info } from "lucide-react";
import { Button } from "../ui/design";
import { cn } from "../ui/utils";

export interface LogEntry {
  id: number;
  level: "info" | "success" | "warn" | "error";
  message: string;
  time: string;
}

interface WorkspaceLogDrawerProps {
  logs: LogEntry[];
  autoScroll: boolean;
  onToggleAutoScroll: () => void;
  onClear: () => void;
  onExport: () => void;
  isOpen: boolean;
  onToggleOpen: () => void;
}

export function WorkspaceLogDrawer({
  logs,
  autoScroll,
  onToggleAutoScroll,
  onClear,
  onExport,
  isOpen,
  onToggleOpen,
}: WorkspaceLogDrawerProps) {
  const logRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (autoScroll && isOpen && logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logs, autoScroll, isOpen]);

  const errorCount = logs.filter((l) => l.level === "error").length;
  const warnCount = logs.filter((l) => l.level === "warn").length;
  const lastLog = logs.length > 0 ? logs[logs.length - 1] : null;

  const levelColor = (level: LogEntry["level"]) => {
    switch (level) {
      case "error":   return "text-error";
      case "warn":    return "text-warning";
      case "success": return "text-success";
      default:        return "text-foreground-muted";
    }
  };

  const LevelIcon = ({ level }: { level: LogEntry["level"] }) => {
    switch (level) {
      case "error":   return <XCircle size={13} className="text-error shrink-0" />;
      case "warn":    return <AlertTriangle size={13} className="text-warning shrink-0" />;
      case "success": return <CheckCircle2 size={13} className="text-success shrink-0" />;
      default:        return <Info size={13} className="text-foreground-subtle shrink-0" />;
    }
  };

  return (
    <div className="w-full rounded-lg border border-border-subtle bg-surface shadow-sm overflow-hidden transition-all duration-200">
      {/* Drawer Header Bar */}
      <div className="flex items-center justify-between px-3.5 py-2 bg-surface hover:bg-surface-hover/50 transition-colors">
        <button
          type="button"
          onClick={onToggleOpen}
          className="flex items-center gap-2.5 text-caption font-medium text-foreground-muted hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded px-1 py-0.5"
        >
          <Terminal size={14} className="text-accent shrink-0" />
          <span>System Logs</span>
          <span className="font-mono text-foreground-subtle">({logs.length})</span>

          {errorCount > 0 ? (
            <span className="inline-flex items-center gap-1 rounded bg-error-subtle px-1.5 py-0.5 text-[10px] font-mono font-medium text-error border border-error/30">
              <XCircle size={10} /> {errorCount} {errorCount === 1 ? "error" : "errors"}
            </span>
          ) : warnCount > 0 ? (
            <span className="inline-flex items-center gap-1 rounded bg-warning-subtle px-1.5 py-0.5 text-[10px] font-mono font-medium text-warning border border-warning/30">
              <AlertTriangle size={10} /> {warnCount} {warnCount === 1 ? "warning" : "warnings"}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded bg-surface-secondary px-1.5 py-0.5 text-[10px] font-mono text-foreground-subtle border border-border-subtle">
              Ready
            </span>
          )}

          {!isOpen && lastLog && (
            <span className="hidden md:inline-block max-w-[360px] truncate text-foreground-subtle font-mono text-[11px] ml-2">
              — {lastLog.message}
            </span>
          )}
        </button>

        <div className="flex items-center gap-1.5">
          {isOpen && (
            <>
              <Button
                variant={autoScroll ? "outline" : "ghost"}
                size="sm"
                onClick={onToggleAutoScroll}
                className="h-7 text-caption"
              >
                Auto Scroll
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={onClear}
                className="h-7 text-caption text-foreground-muted hover:text-foreground"
              >
                <Trash2 size={12} className="mr-1" /> Clear
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={onExport}
                className="h-7 text-caption text-foreground-muted hover:text-foreground"
              >
                <Download size={12} className="mr-1" /> Export
              </Button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleOpen}
            className="p-1 rounded text-foreground-muted hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            aria-label={isOpen ? "Collapse logs" : "Expand logs"}
          >
            {isOpen ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          </button>
        </div>
      </div>

      {/* Expanded Logs Console */}
      {isOpen && (
        <div
          ref={logRef}
          className="border-t border-border-subtle bg-[#080C14] p-3 font-mono text-[12px] leading-relaxed max-h-56 overflow-y-auto"
          style={{ scrollbarWidth: "thin", scrollbarColor: "#222F44 transparent" }}
        >
          {logs.length === 0 ? (
            <div className="py-6 text-center text-foreground-subtle text-caption">No log entries recorded yet.</div>
          ) : (
            logs.map((entry) => (
              <div
                key={entry.id}
                className="flex items-start gap-2.5 rounded px-1.5 py-0.5 hover:bg-surface-hover/60 transition-colors"
              >
                <span className="shrink-0 select-none tabular-nums text-foreground-subtle text-[11px] pt-0.5">
                  {entry.time}
                </span>
                <LevelIcon level={entry.level} />
                <span className={cn("break-all flex-1", levelColor(entry.level))}>
                  {entry.message}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
