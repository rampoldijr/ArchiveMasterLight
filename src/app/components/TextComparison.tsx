import { useState, useEffect, useRef, useMemo } from "react";
import { FileText, Loader2, AlertTriangle, CheckCircle2 } from "lucide-react";
import { computeDiff, type DiffResult } from "./textComparisonDiff";

interface TextComparisonProps {
  files: FileSystemEntry[];
  recommendedPath?: string | null;
}

type ContentState = "loading" | "ready" | "error";

interface FileContent {
  state: ContentState;
  content: string;
  error: string;
}

function summaryLabel(diff: DiffResult): string {
  const { stats } = diff;
  return `${stats.totalA} ↔ ${stats.totalB} lines · ${stats.additions} additions · ${stats.removals} removals · ${stats.changes} changes`;
}

export default function TextComparison({ files, recommendedPath }: TextComparisonProps) {
  const count = files.length;
  const [primaryA, setPrimaryA] = useState(0);
  const [primaryB, setPrimaryB] = useState(count >= 2 ? 1 : 0);
  const [contents, setContents] = useState<Record<string, FileContent>>({});
  const loadedRef = useRef<Set<string>>(new Set());

  const fileA = files[primaryA];
  const fileB = files[primaryB];

  // Read each primary file's content once per mounted session via readTextFile.
  useEffect(() => {
    const api = window.archiveMaster;
    const targets = [fileA, fileB].filter((f): f is FileSystemEntry => Boolean(f));
    for (const f of targets) {
      const p = f.path;
      if (loadedRef.current.has(p)) continue;
      loadedRef.current.add(p);
      if (!api) {
        setContents((prev) => ({ ...prev, [p]: { state: "error", content: "", error: "Desktop APIs unavailable." } }));
        continue;
      }
      setContents((prev) => ({ ...prev, [p]: { state: "loading", content: "", error: "" } }));
      api.readTextFile(p).then((res) => {
        setContents((prev) => ({
          ...prev,
          [p]: res.ok
            ? { state: "ready", content: res.content ?? "", error: "" }
            : { state: "error", content: "", error: res.error || "Cannot read file." },
        }));
      }).catch(() => {
        setContents((prev) => ({ ...prev, [p]: { state: "error", content: "", error: "Cannot read file." } }));
      });
    }
  }, [fileA, fileB]);

  const contentA = fileA ? contents[fileA.path] : undefined;
  const contentB = fileB ? contents[fileB.path] : undefined;

  const diff: DiffResult | null = useMemo(() => {
    if (contentA?.state === "ready" && contentB?.state === "ready") {
      return computeDiff(contentA.content, contentB.content);
    }
    return null;
  }, [contentA, contentB]);

  // ─── Scroll synchronization (timestamp guard prevents feedback loops) ──
  const paneARef = useRef<HTMLDivElement | null>(null);
  const paneBRef = useRef<HTMLDivElement | null>(null);
  const lastSyncAt = useRef(0);
  const SYNC_COOLDOWN_MS = 100;

  const handleScrollA = () => {
    const now = Date.now();
    if (now - lastSyncAt.current < SYNC_COOLDOWN_MS) return;
    lastSyncAt.current = now;
    if (paneARef.current && paneBRef.current) paneBRef.current.scrollTop = paneARef.current.scrollTop;
  };
  const handleScrollB = () => {
    const now = Date.now();
    if (now - lastSyncAt.current < SYNC_COOLDOWN_MS) return;
    lastSyncAt.current = now;
    if (paneARef.current && paneBRef.current) paneARef.current.scrollTop = paneBRef.current.scrollTop;
  };

  if (!fileA || !fileB) {
    return (
      <div className="flex-1 flex items-center justify-center text-foreground-muted text-body">
        Not enough files to compare.
      </div>
    );
  }

  const loading = contentA?.state === "loading" || contentB?.state === "loading";
  const errorA = contentA?.state === "error" ? contentA.error : null;
  const errorB = contentB?.state === "error" ? contentB.error : null;
  const identical = diff != null && diff.stats.additions === 0 && diff.stats.removals === 0 && diff.stats.changes === 0;

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* ─── Header ──────────────────────────────────────────────────── */}
      <div className="flex items-center gap-3 px-4 py-2 border-b border-border-subtle bg-surface/30 text-caption">
        <div className="flex-1 flex items-center gap-2 min-w-0">
          <FileText size={13} className="text-success shrink-0" />
          <span className="font-mono font-semibold text-foreground truncate">{fileA.name}</span>
          <span className="text-foreground-muted/50 shrink-0">{fileA.extension}</span>
          {recommendedPath === fileA.path && <span className="text-caption font-semibold text-success shrink-0">RECOMMENDED</span>}
        </div>
        <div className="text-foreground-muted text-center shrink-0">
          {diff ? summaryLabel(diff) : "Loading…"}
        </div>
        <div className="flex-1 flex items-center gap-2 justify-end min-w-0">
          {recommendedPath === fileB.path && <span className="text-caption font-semibold text-success shrink-0">RECOMMENDED</span>}
          <span className="text-foreground-muted/50 shrink-0">{fileB.extension}</span>
          <span className="font-mono font-semibold text-foreground truncate">{fileB.name}</span>
          <FileText size={13} className="text-success shrink-0" />
        </div>
      </div>

      {/* ─── Primary pane selector (N > 2) ───────────────────────────── */}
      {count > 2 && (
        <div className="flex items-center gap-3 px-4 py-2 border-b border-border-subtle bg-surface/20">
          <span className="text-caption text-foreground-muted">Text A</span>
          <select
            value={primaryA}
            onChange={(e) => setPrimaryA(Number(e.target.value))}
            className="bg-surface-secondary border border-border-subtle rounded-md px-2 py-1 text-caption text-foreground focus:outline-none"
          >
            {files.map((f, i) => (
              <option key={f.path} value={i}>{f.name}</option>
            ))}
          </select>
          <span className="text-caption text-foreground-muted">Text B</span>
          <select
            value={primaryB}
            onChange={(e) => setPrimaryB(Number(e.target.value))}
            className="bg-surface-secondary border border-border-subtle rounded-md px-2 py-1 text-caption text-foreground focus:outline-none"
          >
            {files.map((f, i) => (
              <option key={f.path} value={i}>{f.name}</option>
            ))}
          </select>
        </div>
      )}

      {/* ─── States ──────────────────────────────────────────────────── */}
      {loading && (
        <div className="flex-1 flex items-center justify-center text-foreground-muted">
          <Loader2 size={20} className="animate-spin mr-2" />
          <span className="text-body">Loading text…</span>
        </div>
      )}

      {!loading && (errorA || errorB) && (
        <div className="flex-1 flex items-center justify-center p-4">
          <div className="max-w-md text-center space-y-2 text-foreground-muted">
            <AlertTriangle size={24} className="text-warning mx-auto" />
            <p className="text-body">{errorA || errorB}</p>
          </div>
        </div>
      )}

      {!loading && !errorA && !errorB && identical && (
        <div className="px-4 py-2 border-b border-success/20 bg-success-subtle text-success text-[12px] flex items-center gap-2">
          <CheckCircle2 size={14} />
          Files are identical
        </div>
      )}

      {/* ─── Side-by-side diff ───────────────────────────────────────── */}
      {!loading && !errorA && !errorB && diff && (
        <div className="flex-1 min-h-0 flex">
          <div
            ref={paneARef}
            onScroll={handleScrollA}
            className="flex-1 overflow-auto border-r border-border-subtle"
            style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}
          >
            {diff.lines.map((l, i) => {
              const bg = l.kind === "equal" ? "" : l.kind === "changed" ? "bg-warning-subtle" : l.kind === "removed" ? "bg-error-subtle" : "";
              const indicator = l.kind === "changed" ? "~" : l.kind === "removed" ? "-" : l.kind === "added" ? "" : "";
              const indicatorColor = l.kind === "changed" ? "text-warning" : l.kind === "removed" ? "text-error" : "text-transparent";
              return (
                <div key={i} className={`h-5 font-mono text-[12px] leading-5 whitespace-pre ${bg}`}>
                  <span className={`inline-block w-5 text-center select-none ${indicatorColor}`}>{indicator}</span>
                  <span className="inline-block w-10 text-right pr-2 text-foreground-muted/50 select-none">{l.aLine ?? ""}</span>
                  <span>{l.aText ?? ""}</span>
                </div>
              );
            })}
          </div>
          <div
            ref={paneBRef}
            onScroll={handleScrollB}
            className="flex-1 overflow-auto"
            style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}
          >
            {diff.lines.map((l, i) => {
              const bg = l.kind === "equal" ? "" : l.kind === "changed" ? "bg-warning-subtle" : l.kind === "added" ? "bg-success-subtle" : "";
              const indicator = l.kind === "changed" ? "~" : l.kind === "added" ? "+" : l.kind === "removed" ? "" : "";
              const indicatorColor = l.kind === "changed" ? "text-warning" : l.kind === "added" ? "text-success" : "text-transparent";
              return (
                <div key={i} className={`h-5 font-mono text-[12px] leading-5 whitespace-pre ${bg}`}>
                  <span className={`inline-block w-5 text-center select-none ${indicatorColor}`}>{indicator}</span>
                  <span className="inline-block w-10 text-right pr-2 text-foreground-muted/50 select-none">{l.bLine ?? ""}</span>
                  <span>{l.bText ?? ""}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
