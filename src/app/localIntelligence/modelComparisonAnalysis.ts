// Model-backed Comparison Analysis — pure, deterministic prompt/evidence builders.
// Converts an authoritative ComparisonEvidence (from the deterministic comparison
// engines) into (a) a concise deterministic evidence summary and (b) a bounded,
// evidence-grounded model prompt.
//
// The comparison engines remain authoritative. The model is NOT asked to recompute
// the comparison, never creates a comparison score, and never makes a Keep/Delete
// decision. No filesystem access, no Electron, no network, no model calls, no
// hidden state. No raw filesystem paths are exposed to the model.

import type { ComparisonEvidence } from "./types";

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

// Deterministic, factual evidence lines from the comparison evidence. Only
// available fields are emitted; raw `path` is never included (only file names).
export function buildComparisonEvidenceSummary(evidence: ComparisonEvidence): string[] {
  const lines: string[] = [];
  if (!evidence || typeof evidence !== "object") return lines;

  lines.push(`comparison type: ${evidence.comparisonType}`);

  for (const f of evidence.files || []) {
    const parts: string[] = [f.name];
    if (f.extension) parts.push(f.extension);
    if (f.size != null) parts.push(fmtBytes(f.size));
    if (f.width != null && f.height != null) parts.push(`${f.width}×${f.height}`);
    if (f.pixelCount != null) parts.push(`${f.pixelCount} px`);
    if (f.megapixels != null) parts.push(`${f.megapixels} MP`);
    if (f.format) parts.push(f.format);
    if (f.duration != null) parts.push(`duration ${f.duration}s`);
    lines.push(`- ${parts.join(", ")}`);
  }

  if (evidence.text) {
    const t = evidence.text;
    if (t.identical) lines.push("text: identical");
    else lines.push(`text: left ${t.leftLines} lines vs right ${t.rightLines} lines; +${t.additions} additions, -${t.removals} removals, ~${t.changes} changed`);
  }

  if (evidence.duplicate) {
    lines.push(`duplicate context: ${evidence.duplicate.type} (${evidence.duplicate.similarity}%)`);
  }

  return lines;
}

// Deterministic, bounded prompt. Explicitly instructs the model that the
// comparison is already performed, to only explain the evidence, and to never
// make Keep/Delete decisions or claim unsupported content understanding.
export function buildModelComparisonPrompt(evidence: ComparisonEvidence): string {
  const lines = [
    "You are explaining an existing file comparison. Deterministic comparison has ALREADY been performed; you are NOT asked to recompute it.",
    "Explain what the deterministic comparison found and its implications for a user reviewing these files.",
    "Do not invent missing information. Do not claim to have inspected raw file contents, images, PDFs, or videos unless that data was actually provided.",
    "Do not claim visual or semantic understanding from metadata alone.",
    "You must NOT recommend which file to keep or delete, and must NOT make a keep/delete decision.",
    "Deterministic comparison evidence:",
  ];
  for (const line of buildComparisonEvidenceSummary(evidence)) lines.push(line);
  lines.push("Provide a single concise, factual interpretation (under 120 words). Do not assert facts not listed above.");
  return lines.join("\n");
}
