import { useEffect, useState } from "react";
import { Sparkles, Loader2, AlertTriangle, CheckCircle2, ListOrdered } from "lucide-react";
import { createDefaultService, buildComparisonEvidence, buildComparisonFileFact, classifyRecommendationRelation } from "./index";
import { createDefaultAnalyzer } from "../fileAnalysis";
import type { FileAnalysisResult } from "../fileAnalysis";
import { computeDiff } from "../components/textComparisonDiff";
import type {
  AnalysisOutcome, FileProfile, DuplicateAnalysisResult, ComparisonAnalysisResult, ComparisonType, ComparisonEvidence,
} from "./index";

interface LocalIntelligencePanelProps {
  files: FileProfile[];
  paths: string[];
  comparisonType: string;
  duplicateGroup?: DuplicateGroup;
  detectedRecommendedPath?: string | null;
}

type Mode = "file-recommendation" | "duplicate-analysis" | "comparison-analysis";

// Build the authoritative comparison evidence once and share it between the
// deterministic comparison-analysis and the model-comparison-analysis.
async function buildComparisonEvidenceFor(
  type: string,
  paths: string[],
  files: FileProfile[],
  signal: AbortSignal,
): Promise<ComparisonEvidence> {
  if (type === "text") {
    const api = window.archiveMaster;
    const [ra, rb] = await Promise.all([
      api ? api.readTextFile(paths[0]) : Promise.resolve({ ok: false, content: "", error: "unavailable" }),
      api && paths[1] ? api.readTextFile(paths[1]) : Promise.resolve({ ok: false, content: "", error: "unavailable" }),
    ]);
    const diff = computeDiff(ra.ok ? ra.content ?? "" : "", rb.ok ? rb.content ?? "" : "");
    const facts = files.map((f) => buildComparisonFileFact({
      ok: true, path: f.path, analyzedAt: "", warnings: [],
      signals: {
        category: "text",
        metadata: { name: f.name, extension: f.extension ?? null, fileType: "text", size: f.size, modifiedAt: null, createdAt: null, kind: "file", isRegularFile: true, metadataAvailable: true },
        image: null, text: null, video: null, pdf: null,
      },
    }));
    return {
      comparisonType: "text",
      files: facts,
      text: {
        identical: diff.stats.additions === 0 && diff.stats.removals === 0 && diff.stats.changes === 0,
        leftLines: diff.stats.totalA,
        rightLines: diff.stats.totalB,
        additions: diff.stats.additions,
        removals: diff.stats.removals,
        changes: diff.stats.changes,
      },
      duplicate: null,
    };
  }
  const analyzer = createDefaultAnalyzer();
  const analyses = await analyzer.analyzeFiles(paths.map((p) => ({ path: p })), signal);
  return buildComparisonEvidence(type as ComparisonType, analyses, null, null);
}

export default function LocalIntelligencePanel({ files, paths, comparisonType, duplicateGroup, detectedRecommendedPath }: LocalIntelligencePanelProps) {
  const [state, setState] = useState<"loading" | "ready" | "error" | "no-analysis">("loading");
  const [outcome, setOutcome] = useState<AnalysisOutcome | null>(null);
  const [providerName, setProviderName] = useState("Local");
  const [mode, setMode] = useState<Mode>("comparison-analysis");
  const [modelState, setModelState] = useState<"loading" | "ready" | "unavailable" | "error">("loading");
  const [modelOutcome, setModelOutcome] = useState<AnalysisOutcome | null>(null);
  const [modelUnavailableReason, setModelUnavailableReason] = useState<string | null>(null);

  useEffect(() => {
    const service = createDefaultService();
    setProviderName(service.providers()[0]?.name ?? "Local");
    const controller = new AbortController();
    const isDuplicate = Boolean(duplicateGroup && paths.length >= 2);
    const type = (comparisonType === "image" || comparisonType === "text" || comparisonType === "video" || comparisonType === "pdf")
      ? comparisonType
      : "generic";
    setMode(isDuplicate ? "duplicate-analysis" : "comparison-analysis");
    setState("loading");

    // Compute deterministic evidence once and share it between the deterministic
    // analysis and the model-backed analysis (no duplicate metadata/text reads).
    const comparisonEvidencePromise: Promise<ComparisonEvidence | null> =
      isDuplicate || paths.length === 0
        ? Promise.resolve(null)
        : buildComparisonEvidenceFor(type, paths, files, controller.signal);
    const duplicateAnalysesPromise: Promise<FileAnalysisResult[] | null> =
      isDuplicate && duplicateGroup
        ? createDefaultAnalyzer().analyzeFiles(duplicateGroup.files.map((f) => ({ path: f.path })), controller.signal)
        : Promise.resolve(null);

    async function run() {
      if (isDuplicate) {
        const analyses = await duplicateAnalysesPromise;
        const o = await service.analyze(
          { type: "duplicate-analysis", subject: [], group: duplicateGroup, analyses: analyses ?? [] },
          controller.signal,
        );
        setOutcome(o);
        setState(o.ok ? "ready" : "error");
        return;
      }

      // comparison-analysis (no duplicate group)
      if (paths.length === 0) { setState("no-analysis"); return; }
      const evidence = await comparisonEvidencePromise;
      const o = await service.analyze({ type: "comparison-analysis", subject: [], evidence: evidence! }, controller.signal);
      setOutcome(o);
      setState(o.ok ? "ready" : "error");
    }

    run().catch(() => {
      if (!controller.signal.aborted) setState("error");
    });

    async function runModel() {
      try {
        await service.refreshProviders();
        if (controller.signal.aborted) return;
        const localModel = service.providers().find((p) => p.kind === "local-model");
        if (!localModel || !localModel.available) {
          setModelState("unavailable");
          setModelUnavailableReason(localModel?.unavailableReason ?? "No validated local model is available.");
          return;
        }

        if (isDuplicate && duplicateGroup) {
          // Model-backed duplicate analysis: authoritative group + deterministic analyses.
          const analyses = await duplicateAnalysesPromise;
          const o = await service.analyze({ type: "model-duplicate-analysis", subject: [], group: duplicateGroup, analyses: analyses ?? [] }, controller.signal);
          if (o.ok && o.result) {
            setModelOutcome(o);
            setModelState("ready");
          } else {
            setModelState("error");
          }
          return;
        }

        if (paths.length === 0) { setModelState("unavailable"); return; }
        const evidence = await comparisonEvidencePromise;
        const o = await service.analyze({ type: "model-comparison-analysis", subject: [], evidence: evidence! }, controller.signal);
        if (o.ok && o.result) {
          setModelOutcome(o);
          setModelState("ready");
        } else {
          setModelState("error");
        }
      } catch {
        if (!controller.signal.aborted) setModelState("error");
      }
    }

    runModel();
    return () => controller.abort();
    // Analysis runs once per mount; comparison files are stable within a session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const result = outcome?.ok && outcome.result ? outcome.result : null;
  const explanation = result?.explanation ?? null;

  let liRecommendedPath: string | null = null;
  let recommendedName: string | null = null;
  let evidenceSummary: string[] = [];
  if (result?.result && mode === "duplicate-analysis") {
    const dup = result.result as DuplicateAnalysisResult;
    liRecommendedPath = dup.recommendedPath;
    recommendedName = dup.ranking.find((e) => e.path === dup.recommendedPath)?.name ?? null;
  } else if (result?.result && mode === "comparison-analysis") {
    const cmp = result.result as ComparisonAnalysisResult;
    liRecommendedPath = cmp.recommendedPath;
    recommendedName = cmp.recommendedPath
      ? files.find((f) => f.path === cmp.recommendedPath)?.name ?? cmp.recommendedPath.split(/[\\/]/).pop() ?? null
      : null;
    evidenceSummary = cmp.evidenceSummary;
  }

  const detectedName = detectedRecommendedPath
    ? files.find((f) => f.path === detectedRecommendedPath)?.name ?? detectedRecommendedPath.split(/[\\/]/).pop() ?? null
    : null;
  const relation = classifyRecommendationRelation(detectedRecommendedPath, liRecommendedPath);

  const title = mode === "duplicate-analysis" ? "Duplicate Analysis" : mode === "comparison-analysis" ? "Comparison Analysis" : "Local Intelligence";

  const modelResult = modelState === "ready" && modelOutcome?.result
    ? (modelOutcome.result.result as { model: string; explanation: string; evidenceSummary: string[] })
    : null;

  return (
    <div className="border border-border-subtle rounded-md p-2 bg-surface/40">
      <div className="flex items-center gap-2 text-caption">
        {mode === "comparison-analysis" ? (
          <Sparkles size={13} className="text-primary/70 shrink-0" />
        ) : (
          <ListOrdered size={13} className="text-primary/70 shrink-0" />
        )}
        <span className="font-semibold text-foreground">{title}</span>
        <span className="text-foreground-muted/60">· {providerName}</span>
        {state === "loading" && <Loader2 size={12} className="animate-spin text-foreground-muted" />}
        {state === "ready" && <CheckCircle2 size={12} className="text-success" />}
        {state === "error" && <AlertTriangle size={12} className="text-warning" />}
        {state === "no-analysis" && <span className="text-foreground-muted/60">No files to analyze</span>}
      </div>

      {state === "ready" && result && (
        <div className="mt-1 text-caption text-foreground-muted space-y-0.5">
          {recommendedName && (
            <div>
              <span className="text-foreground-muted/70">Recommendation — user decision required: </span>
              <span className="text-foreground font-mono">{recommendedName}</span>
            </div>
          )}
          {!recommendedName && (
            <div className="text-foreground-muted/60">Analysis available · Recommendation unavailable</div>
          )}
          {detectedName && (
            <div className="text-foreground-muted/70">
              Duplicate Detection recommends: <span className="font-mono">{detectedName}</span>
            </div>
          )}
          {relation === "agreement" && (
            <div className="text-success/80">Both analyses recommend the same file.</div>
          )}
          {relation === "disagreement" && (
            <div className="text-warning/80">Local analysis differs from the duplicate detection recommendation.</div>
          )}
          {explanation && <div>{explanation}</div>}
          {evidenceSummary.length > 0 && (
            <div className="text-foreground-muted/70 space-y-0.5">
              {evidenceSummary.map((s, i) => (
                <div key={i} className="font-mono text-caption">{s}</div>
              ))}
            </div>
          )}
          {result.confidence == null && (
            <div className="text-foreground-muted/60">Confidence: not applicable — deterministic analysis.</div>
          )}
        </div>
      )}

      {state === "error" && (
        <div className="mt-1 text-caption text-foreground-muted">
          {outcome?.error ?? "Local intelligence is unavailable."}
        </div>
      )}

      <div className="mt-2 border-t border-border-subtle pt-2">
        <div className="flex items-center gap-2 text-caption">
          <Sparkles size={12} className="text-primary/70 shrink-0" />
          <span className="font-semibold text-foreground">Model Analysis</span>
          <span className="text-foreground-muted/60">· advisory interpretation</span>
          {modelState === "loading" && <Loader2 size={12} className="animate-spin text-foreground-muted" />}
          {modelState === "ready" && <CheckCircle2 size={12} className="text-success" />}
          {modelState === "unavailable" && <span className="text-foreground-muted/60">unavailable</span>}
          {modelState === "error" && <AlertTriangle size={12} className="text-warning" />}
        </div>

        {modelState === "ready" && modelResult && (
          <div className="mt-1 text-caption text-foreground-muted space-y-0.5">
            <div className="text-foreground-muted/70">
              Provider: Local Model — Ollama · Model: <span className="font-mono text-foreground">{modelResult.model}</span>
            </div>
            <div className="text-foreground-muted/70 font-semibold">{mode === "duplicate-analysis" ? "Deterministic Duplicate Evidence:" : "Deterministic Comparison Evidence:"}</div>
            {modelResult.evidenceSummary.map((s, i) => (
              <div key={i} className="font-mono text-caption">{s}</div>
            ))}
            <div className="text-foreground-muted/70 font-semibold">Model analysis:</div>
            <div className="text-foreground">{modelResult.explanation}</div>
            <div className="text-foreground-muted/60">Confidence: not available</div>
          </div>
        )}

        {modelState === "unavailable" && (
          <div className="mt-1 text-caption text-foreground-muted/60">
            Model analysis unavailable. {modelUnavailableReason ?? "No validated local model is available."} Deterministic evidence remains available.
          </div>
        )}

        {modelState === "error" && (
          <div className="mt-1 text-caption text-foreground-muted/60">
            Model analysis could not be completed.
          </div>
        )}
      </div>
    </div>
  );
}
