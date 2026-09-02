// Model-backed Duplicate Analysis — pure, deterministic prompt/evidence builders.
// Converts an authoritative DuplicateGroup (+ optional deterministic
// FileAnalysisResult[]) into (a) a concise deterministic evidence summary and (b)
// a bounded, evidence-grounded model prompt.
//
// Duplicate Detection remains authoritative. The model is NOT asked to decide
// whether files are duplicates, and NEVER makes a Keep/Delete decision. No
// filesystem access, no Electron, no network, no model calls, no hidden state.

import type { FileAnalysisResult } from "../fileAnalysis";

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

// Deterministic, factual evidence lines from the group + available analysis
// signals. Only known values are emitted; null/unavailable fields are omitted.
export function buildDuplicateEvidenceSummary(group: DuplicateGroup, analyses: FileAnalysisResult[]): string[] {
  const lines: string[] = [];
  if (!group || typeof group !== "object") return lines;

  lines.push(`type: ${group.type}`);
  lines.push(group.type === "exact" ? "match: exact" : `similarity: ${group.similarity}%`);
  lines.push(`files: ${group.files.length}`);
  if (typeof group.totalSize === "number") lines.push(`total size: ${fmtBytes(group.totalSize)}`);
  if (typeof group.potentialSavings === "number") lines.push(`potential savings: ${fmtBytes(group.potentialSavings)}`);

  const byPath = new Map<string, FileAnalysisResult>();
  for (const a of analyses || []) if (a && a.path) byPath.set(a.path, a);

  for (const f of group.files || []) {
    const parts: string[] = [f.name];
    if (typeof f.size === "number") parts.push(`${fmtBytes(f.size)}`);
    if (f.extension) parts.push(f.extension);
    const img = byPath.get(f.path)?.signals?.image;
    if (img?.width != null && img?.height != null) parts.push(`${img.width}×${img.height}`);
    if (img?.pixelCount != null) parts.push(`${img.pixelCount} px`);
    lines.push(`- ${parts.join(", ")}`);
  }

  return lines;
}

// Deterministic, bounded prompt. Explicitly instructs the model that Duplicate
// Detection has already classified the group, that it must only explain the
// existing evidence, and that it must never make a Keep/Delete decision.
export function buildDuplicatePrompt(group: DuplicateGroup, analyses: FileAnalysisResult[]): string {
  const lines = [
    "You are explaining an existing duplicate group. Duplicate Detection has ALREADY classified these files as duplicates; you are NOT asked to determine whether they are duplicates.",
    "Explain the available deterministic evidence and its implications for a user reviewing this duplicate group.",
    "Do not invent missing information. Do not claim to have inspected file contents or images unless that data was actually provided.",
    "Do not claim visual understanding from metadata alone.",
    "You must NOT recommend which file to keep or delete, and must NOT make a keep/delete decision.",
    "Deterministic duplicate evidence:",
  ];
  for (const line of buildDuplicateEvidenceSummary(group, analyses)) lines.push(line);
  lines.push("Provide a single concise, factual interpretation (under 120 words). Do not assert facts not listed above.");
  return lines.join("\n");
}
