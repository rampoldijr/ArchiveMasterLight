// Model-backed File Analysis — pure, deterministic prompt/evidence builders.
// Converts a FileAnalysisResult (deterministic evidence) into (a) a concise
// deterministic evidence summary and (b) a bounded, evidence-grounded model
// prompt. No filesystem access, no Electron, no network, no model calls, no
// hidden state.
//
// The model is an advisory interpretation layer only; deterministic facts remain
// authoritative. Unavailable fields are omitted (never fabricated).

import type { FileAnalysisResult } from "../fileAnalysis";

// Deterministic, factual evidence lines. Only already-known values are emitted;
// null/unavailable values are omitted, never invented.
export function buildFileEvidenceSummary(result: FileAnalysisResult): string[] {
  const lines: string[] = [];
  if (!result || !result.signals) return lines;

  lines.push(`category: ${result.signals.category}`);

  const m = result.signals.metadata;
  if (m?.name) lines.push(`name: ${m.name}`);
  if (m?.extension) lines.push(`extension: ${m.extension}`);
  if (m?.fileType) lines.push(`type: ${m.fileType}`);
  if (m?.size != null) lines.push(`size: ${m.size} bytes`);
  if (m?.modifiedAt) lines.push(`modified: ${m.modifiedAt}`);

  const img = result.signals.image;
  if (img) {
    if (img.width != null && img.height != null) lines.push(`dimensions: ${img.width}×${img.height}`);
    if (img.pixelCount != null) lines.push(`pixels: ${img.pixelCount}`);
    if (img.megapixels != null) lines.push(`megapixels: ${img.megapixels}`);
    if (img.format) lines.push(`format: ${img.format}`);
    if (img.colourSpace) lines.push(`colour space: ${img.colourSpace}`);
    if (img.bitDepth) lines.push(`bit depth: ${img.bitDepth}`);
    if (img.orientation && img.orientation !== "unknown") lines.push(`orientation: ${img.orientation}`);
    if (img.camera) lines.push(`camera: ${img.camera}`);
    if (img.lens) lines.push(`lens: ${img.lens}`);
    if (img.iso != null) lines.push(`ISO: ${img.iso}`);
    if (img.exposure) lines.push(`exposure: ${img.exposure}`);
    if (img.aperture != null) lines.push(`aperture: ${img.aperture}`);
    if (img.focalLength) lines.push(`focal length: ${img.focalLength}`);
  }

  const text = result.signals.text;
  if (text) {
    lines.push(`lines: ${text.lineCount}`);
    lines.push(`characters: ${text.characterCount}`);
    lines.push(`bytes: ${text.byteLength}`);
    if (text.maxLineLength != null) lines.push(`max line length: ${text.maxLineLength}`);
    if (text.blankLineCount != null) lines.push(`blank lines: ${text.blankLineCount}`);
  }

  return lines;
}

// Deterministic, bounded prompt. Instructs the model to remain evidence-grounded,
// advisory, and non-mutating, and to never invent facts or make decisions.
export function buildFileAnalysisPrompt(result: FileAnalysisResult): string {
  const lines = [
    "You are analyzing deterministic file evidence. Use ONLY the facts below.",
    "Do not invent facts. Distinguish observed evidence from interpretation.",
    "You must NOT make deletion or keep/delete decisions. Remain advisory.",
    "Do not claim visual/semantic understanding when only metadata is available.",
    "Deterministic evidence:",
  ];
  for (const line of buildFileEvidenceSummary(result)) lines.push(`- ${line}`);
  lines.push("Provide a single concise, factual interpretation (under 100 words) of what this evidence indicates. Do not assert facts not listed above.");
  return lines.join("\n");
}
