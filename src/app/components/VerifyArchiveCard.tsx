// 14.8 — Verify Archive card (read-only health check UI)
import { useEffect, useState } from "react";
import { ShieldCheck, AlertTriangle, Check, FileText } from "lucide-react";
import type { VerificationFinding, VerificationResult, VerifyProgressPayload } from "../../types/electron";

type VerifyMode = "structure" | "full";

const VERIFY_FINDING_ORDER: VerificationFinding["type"][] = [
  "MISSING", "UNEXPECTED", "TEMPORARY", "HASH_MISMATCH", "SIZE_MISMATCH",
  "READ_ERROR", "ARTIFACT_MISSING", "DISC_FOLDER_MISSING", "NO_DISC_FOLDERS",
  "COUNT_MISMATCH", "REPORT_MISSING", "REPORT_INVALID", "EXPECTED_STATE_UNKNOWN",
  "ARCHIVE_ROOT_INVALID",
];

const VERIFY_FINDING_LABEL: Record<string, string> = {
  MISSING: "Missing files",
  UNEXPECTED: "Unexpected files",
  TEMPORARY: "Temporary files (.part/.tmp)",
  HASH_MISMATCH: "Hash mismatches (SHA-256)",
  SIZE_MISMATCH: "Size mismatches",
  READ_ERROR: "Files that could not be read",
  ARTIFACT_MISSING: "Missing support files (catalogs, labels)",
  DISC_FOLDER_MISSING: "Missing DISC folders",
  NO_DISC_FOLDERS: "No DISC folders",
  COUNT_MISMATCH: "File count differs from build report",
  REPORT_MISSING: "Build report missing",
  REPORT_INVALID: "Build report invalid",
  EXPECTED_STATE_UNKNOWN: "Expected state unknown",
  ARCHIVE_ROOT_INVALID: "Archive folder invalid",
};

export default function VerifyArchiveCard() {
  const [root, setRoot] = useState("");
  const [mode, setMode] = useState<VerifyMode>("structure");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ checked?: number; total?: number; percent?: number; current?: string; phase?: string } | null>(null);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!window.archiveMaster?.onVerifyProgress) return;
    const off = window.archiveMaster.onVerifyProgress((d: VerifyProgressPayload) => {
      if (d.phase === "done" && d.result) {
        setResult(d.result);
        setRunning(false);
        setProgress(null);
      } else if (d.phase === "error") {
        setError(d.error || "Archive could not be verified.");
        setRunning(false);
        setProgress(null);
      } else {
        setProgress({ checked: d.checked, total: d.total, percent: d.percent, current: d.current, phase: d.phase });
      }
    });
    return () => off();
  }, []);

  const startVerify = async () => {
    if (!window.archiveMaster || !root.trim()) return;
    setError(null); setResult(null); setProgress(null);
    const res = await window.archiveMaster.verifyArchive(root.trim(), mode);
    if (!res.ok) setError(res.error || "Archive could not be verified.");
    else setRunning(true);
  };

  const grouped = new Map<string, VerificationFinding[]>();
  for (const f of result?.findings ?? []) {
    const list = grouped.get(f.type) ?? [];
    list.push(f);
    grouped.set(f.type, list);
  }
  const orderedTypes = VERIFY_FINDING_ORDER.filter((t) => grouped.has(t));

  return (
    <div className="bg-surface border border-accent/20 rounded-lg p-6">
      <div className="flex items-center gap-2 mb-4">
        <div className="h-4 w-0.5 rounded-full bg-accent/60" />
        <span className="text-caption font-medium uppercase tracking-wider text-foreground-muted inline-flex items-center gap-1.5">
          <ShieldCheck size={13} className="text-accent" /> Verify Archive
        </span>
      </div>
      <p className="text-caption text-foreground-muted mb-4">
        Check an archive for correctness without modifying it. Structure Check compares against the build report. Full Integrity Check also re-verifies file hashes (SHA-256).
      </p>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <input
          value={root}
          onChange={(e) => setRoot(e.target.value)}
          placeholder="Archive output folder (e.g. …\My Archives\My Archive – 25-08-2026)"
          className="flex-1 min-w-64 bg-surface-secondary border border-border-subtle rounded-lg px-3 py-2 text-body font-mono"
        />
        <button
          onClick={async () => {
            if (!window.archiveMaster) return;
            const r = await window.archiveMaster.openDirectoryDialog();
            if (!r.canceled && r.path) setRoot(r.path);
          }}
          className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors"
        >Browse</button>
      </div>

      <div className="flex items-center gap-4 mb-4 text-body">
        {(["structure", "full"] as VerifyMode[]).map((m) => (
          <label key={m} className="flex items-center gap-1.5 cursor-pointer">
            <input type="radio" name="verify-mode" checked={mode === m} onChange={() => setMode(m)} />
            <span className={mode === m ? "text-foreground" : "text-foreground-muted"}>
              {m === "structure" ? "Structure Check" : "Full Integrity Check"}
            </span>
          </label>
        ))}
      </div>

      {!running ? (
        <button
          onClick={() => { void startVerify(); }}
          disabled={!root.trim()}
          className="px-4 py-2 rounded-lg bg-accent/10 border border-accent/30 text-accent text-body font-semibold tracking-wide hover:bg-accent/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors inline-flex items-center gap-2"
        >
          <ShieldCheck size={14} /> VERIFY ARCHIVE
        </button>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-caption font-mono text-foreground-muted">
            <span>
              {progress?.phase === "hash"
                ? `Hashing ${progress.checked ?? 0}/${progress.total ?? 0}`
                : progress?.phase === "structure"
                  ? `Scanning ${progress.current ?? ""}`
                  : progress?.phase === "compare" ? "Comparing with previous verification…" : "Preparing…"}
            </span>
            <span>{progress?.percent != null ? `${progress.percent}%` : ""}</span>
          </div>
          <div className="h-1.5 bg-surface-secondary rounded-full overflow-hidden">
            <div className="h-full bg-accent transition-all rounded-full" style={{ width: `${progress?.percent ?? 0}%` }} />
          </div>
          {progress?.current && <div className="text-caption font-mono text-foreground-muted truncate">{progress.current}</div>}
          <button
            onClick={() => { void window.archiveMaster?.cancelArchiveVerification?.(); }}
            className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground-muted hover:text-error hover:border-error/30 transition-colors"
          >Cancel</button>
        </div>
      )}

      {result && !running && result.status === "CANCELLED" && (
        <div className="mt-3 text-caption font-mono text-warning bg-warning-subtle border border-warning/20 rounded-lg px-3 py-2">
          Verification was cancelled. The archive was not modified.
        </div>
      )}

      {error && (
        <div className="mt-3 text-caption font-mono text-error bg-error-subtle border border-error/20 rounded-lg px-3 py-2">{error}</div>
      )}

      {result && !running && result.status !== "CANCELLED" && (
        <div className="mt-5 space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            {result.status === "HEALTHY"
              ? <span className="text-success inline-flex items-center gap-1.5 text-body font-semibold"><Check size={15} /> HEALTHY</span>
              : <span className="text-error inline-flex items-center gap-1.5 text-body font-semibold"><AlertTriangle size={15} /> ISSUES</span>}
            <span className="text-caption font-mono text-foreground-muted">
              {result.mode === "full" ? "Full Integrity" : "Structure"} · {(result.durationMs / 1000).toFixed(1)}s · {new Date(result.timestamp).toLocaleString()}
            </span>
          </div>

          <div className="grid grid-cols-4 gap-2 text-center">
            {([
              ["Expected", result.summary.expectedFiles],
              ["Actual", result.summary.actualFiles],
              ["Missing", result.summary.missingFiles],
              ["Unexpected", result.summary.unexpectedFiles],
              ["Temporary", result.summary.temporaryFiles],
              ...(result.mode === "full" ? [
                ["Hash Checked", result.summary.hashChecked],
                ["Hash Mismatches", result.summary.hashMismatches],
                ["Read Errors", result.summary.readErrors],
              ] : []),
            ] as [string, number][]).map(([label, value]) => (
              <div key={label} className="bg-surface-secondary border border-border-subtle rounded-lg py-2">
                <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted">{label}</div>
                <div className={`text-body font-mono font-semibold ${value > 0 && /Missing|Unexpected|Temporary|Mismatch|Errors/.test(label) ? "text-error" : "text-foreground"}`}>
                  {value.toLocaleString()}
                </div>
              </div>
            ))}
          </div>

          {result.discs.length > 0 && (
            <div className="rounded-lg border border-border-subtle overflow-hidden overflow-x-auto">
              <table className="w-full text-caption font-mono">
                <thead className="bg-surface-secondary text-foreground-muted">
                  <tr>{["DISC", "Status", "Expected", "Actual", "Missing", "Unexpected", "Temp"].map((h) => (
                    <th key={h} className="px-2 py-1.5 text-left">{h}</th>
                  ))}</tr>
                </thead>
                <tbody>
                  {result.discs.map((d) => (
                    <tr key={d.disc} className="border-t border-border-subtle">
                      <td className="px-2 py-1.5">{d.disc}</td>
                      <td className={`px-2 py-1.5 ${d.status === "HEALTHY" ? "text-success" : "text-error"}`}>{d.status}</td>
                      <td className="px-2 py-1.5">{d.expectedFiles ?? "—"}</td>
                      <td className="px-2 py-1.5">{d.actualFiles}</td>
                      <td className="px-2 py-1.5">{d.missing}</td>
                      <td className="px-2 py-1.5">{d.unexpected}</td>
                      <td className="px-2 py-1.5">{d.temporary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {orderedTypes.length > 0 && (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {orderedTypes.map((type) => {
                const list = grouped.get(type)!;
                return (
                  <details key={type} className="border border-border-subtle rounded-lg px-3 py-2 bg-surface-secondary/30">
                    <summary className="cursor-pointer text-caption font-medium text-foreground-muted select-none">
                      {VERIFY_FINDING_LABEL[type]} ({list.length})
                    </summary>
                    <div className="mt-2 space-y-0.5">
                      {list.slice(0, 50).map((f, i) => (
                        <div key={i} className="text-caption font-mono text-foreground-muted truncate" title={f.path}>
                          {f.path || f.detail}
                        </div>
                      ))}
                      {list.length > 50 && (
                        <div className="text-caption text-foreground-muted/60">…and {list.length - 50} more</div>
                      )}
                    </div>
                  </details>
                );
              })}
            </div>
          )}

          {result.reportPath && (
            <button
              onClick={() => { void window.archiveMaster?.openPath(result.reportPath!); }}
              className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors inline-flex items-center gap-1.5"
            >
              <FileText size={12} /> Open Verification Report
            </button>
          )}
        </div>
      )}
    </div>
  );
}
