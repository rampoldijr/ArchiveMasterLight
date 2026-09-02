import { useState } from "react";
import { FileText, Loader2, AlertTriangle, ExternalLink } from "lucide-react";
import { mediaSourceUrl } from "./videoComparisonMath";
import { formatDate, formatSizeDisplay } from "./comparisonMath";
import type { ComparisonFile } from "./comparisonShared";

interface PDFComparisonProps {
  comparisonFiles: ComparisonFile[];
  recommendedPath?: string | null;
}

export default function PDFComparison({ comparisonFiles, recommendedPath }: PDFComparisonProps) {
  const count = comparisonFiles.length;
  const [primaryA, setPrimaryA] = useState(0);
  const [primaryB, setPrimaryB] = useState(count >= 2 ? 1 : 0);

  const fileA = comparisonFiles[primaryA];
  const fileB = comparisonFiles[primaryB];

  const openPdf = (path: string) => {
    const api = window.archiveMaster;
    if (api) api.openPath(path).catch(() => {});
  };

  if (!fileA || !fileB) {
    return (
      <div className="flex-1 flex items-center justify-center text-foreground-muted text-body">
        Not enough PDFs to compare.
      </div>
    );
  }

  const renderPane = (cd: ComparisonFile, recommended: boolean) => {
    const { entry, state, errorMessage } = cd;
    return (
      <div className="flex flex-col min-w-0">
        {/* ─── Header ─────────────────────────────────────────────────── */}
        <div className="flex items-center gap-2 mb-1.5 min-w-0">
          <FileText size={13} className="text-error shrink-0" />
          <span className="text-caption font-mono font-semibold text-foreground truncate">{entry.name}</span>
          <span className="text-caption text-foreground-muted/50 shrink-0">{entry.extension}</span>
          {recommended && <span className="text-caption font-semibold text-success shrink-0">RECOMMENDED</span>}
        </div>

        {/* ─── Preview area ───────────────────────────────────────────── */}
        <div className="bg-surface-secondary border border-border-subtle rounded-lg overflow-hidden relative" style={{ height: "42vh" }}>
          {state === "loading" ? (
            <div className="absolute inset-0 flex items-center justify-center text-foreground-muted">
              <Loader2 size={20} className="animate-spin mr-2" />
              <span className="text-[12px]">Loading PDF…</span>
            </div>
          ) : state === "error" || state === "unavailable" ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-foreground-muted gap-2 p-4">
              <AlertTriangle size={24} className="text-warning" />
              <span className="text-[12px] text-center">{errorMessage || "PDF preview unavailable."}</span>
            </div>
          ) : (
            <iframe src={mediaSourceUrl(entry.path)} title={entry.name} className="w-full h-full border-0 bg-white" />
          )}
        </div>

        {/* ─── Open + metadata ────────────────────────────────────────── */}
        <button
          onClick={() => openPdf(entry.path)}
          className="mt-2 w-full px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors text-caption flex items-center justify-center gap-1.5"
        >
          <ExternalLink size={12} />
          Open in default application
        </button>

        <div className="mt-2 space-y-0.5 text-caption text-foreground-muted">
          <div className="flex justify-between">
            <span>Type</span>
            <span className="text-foreground">PDF document</span>
          </div>
          <div className="flex justify-between">
            <span>Size</span>
            <span className="text-foreground font-mono">{entry.sizeFormatted || formatSizeDisplay(entry.size)}</span>
          </div>
          <div className="flex justify-between">
            <span>Modified</span>
            <span className="text-foreground font-mono">{formatDate(entry.modifiedAt)}</span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* ─── Primary pane selector (N > 2) ───────────────────────────── */}
      {count > 2 && (
        <div className="flex items-center gap-3 px-4 py-2 border-b border-border-subtle bg-surface/20">
          <span className="text-caption text-foreground-muted">PDF A</span>
          <select
            value={primaryA}
            onChange={(e) => setPrimaryA(Number(e.target.value))}
            className="bg-surface-secondary border border-border-subtle rounded-md px-2 py-1 text-caption text-foreground focus:outline-none"
          >
            {comparisonFiles.map((f, i) => (
              <option key={f.entry.path} value={i}>{f.entry.name}</option>
            ))}
          </select>
          <span className="text-caption text-foreground-muted">PDF B</span>
          <select
            value={primaryB}
            onChange={(e) => setPrimaryB(Number(e.target.value))}
            className="bg-surface-secondary border border-border-subtle rounded-md px-2 py-1 text-caption text-foreground focus:outline-none"
          >
            {comparisonFiles.map((f, i) => (
              <option key={f.entry.path} value={i}>{f.entry.name}</option>
            ))}
          </select>
        </div>
      )}

      {/* ─── Panes ───────────────────────────────────────────────────── */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>
        <div className="grid grid-cols-2 gap-4 items-start">
          {renderPane(fileA, recommendedPath === fileA.entry.path)}
          {renderPane(fileB, recommendedPath === fileB.entry.path)}
        </div>
      </div>
    </div>
  );
}
