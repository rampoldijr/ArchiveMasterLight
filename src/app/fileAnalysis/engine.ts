// File Analysis — deterministic, structured signal extraction engine.
// Pure logic (data source injected); reuses existing metadata/text IPC.

import { isPdfFile, isTextFile } from "../components/comparisonMath";
import type {
  FileAnalysisDataSource, FileAnalysisRequest, FileAnalysisResult,
  FileCategory, FileMetadataSignals, ImageAnalysisSignals, ImageMetadataInput,
  ExifMetadataInput, ImageOrientation, PdfAnalysisSignals, TextAnalysisSignals,
  VideoAnalysisSignals,
} from "./types";
import { AnalysisCancelledError, InvalidRequestError } from "./types";

// ─── Classification ──────────────────────────────────────────────────────────
// Reuses the project's existing classification authority (metadataProvider fileType
// via MetadataResult.fileType) plus the established text/pdf extension helpers.

export function classifyFile(fileType: string | null | undefined, extension: string | null | undefined): FileCategory {
  const ft = fileType || null;
  if (ft === "image") return "image";
  if (ft === "video") return "video";
  if (isPdfFile(extension)) return "pdf";
  if (isTextFile(extension)) return "text";
  return "other";
}

// ─── Pure signal computation ────────────────────────────────────────────────

function numOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function orientationFromDimensions(width: number | null, height: number | null): ImageOrientation {
  if (width == null || height == null || width <= 0 || height <= 0) return "unknown";
  if (width === height) return "square";
  return width > height ? "landscape" : "portrait";
}

export function computeImageSignals(image: ImageMetadataInput | null | undefined, exif: ExifMetadataInput | null | undefined): ImageAnalysisSignals {
  const width = numOrNull(image?.width);
  const height = numOrNull(image?.height);
  const pixelCount = width != null && height != null ? width * height : null;
  const megapixels = pixelCount != null ? round1(pixelCount / 1_000_000) : null;
  const aspectRatio = width != null && height != null && height > 0 ? round4(width / height) : null;

  const camera = [exif?.camera?.make, exif?.camera?.model].filter(Boolean).join(" ").trim() || null;

  return {
    width,
    height,
    pixelCount,
    megapixels,
    aspectRatio,
    orientation: orientationFromDimensions(width, height),
    format: image?.format ?? null,
    colourSpace: image?.space ?? null,
    bitDepth: image?.depth ?? null,
    hasAlpha: image?.hasAlpha ?? null,
    orientationRaw: numOrNull(image?.orientation),
    exifAvailable: exif != null,
    dateTaken: exif?.date ?? null,
    camera,
    lens: exif?.camera?.lens ?? null,
    iso: exif?.iso ?? null,
    exposure: exif?.exposure ?? null,
    aperture: exif?.aperture ?? null,
    focalLength: exif?.focal ?? null,
    flash: exif?.flash ?? null,
    gpsAvailable: typeof exif?.hasGps === "boolean" ? exif.hasGps : null,
  };
}

function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, "\n");
  if (normalized.length === 0) return [];
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function utf8ByteLength(s: string): number {
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.codePointAt(i)!;
    if (c <= 0x7f) bytes += 1;
    else if (c <= 0x7ff) bytes += 2;
    else if (c <= 0xffff) bytes += 3;
    else { bytes += 4; i++; }
  }
  return bytes;
}

export function computeTextSignals(content: string): TextAnalysisSignals {
  const lines = splitLines(content);
  const lineCount = lines.length;
  const characterCount = content.length;
  const byteLength = utf8ByteLength(content);
  const empty = characterCount === 0;
  const hasTrailingNewline = /[\r\n]$/.test(content);

  if (lineCount === 0) {
    return {
      lineCount: 0, characterCount, byteLength, empty, hasTrailingNewline,
      averageLineLength: null, maxLineLength: null, blankLineCount: null, nonEmptyLineCount: null,
    };
  }

  const nonEmptyLines = lines.filter((l) => l.trim().length > 0);
  const totalLineChars = lines.reduce((s, l) => s + l.length, 0);
  return {
    lineCount,
    characterCount,
    byteLength,
    empty,
    hasTrailingNewline,
    averageLineLength: round1(totalLineChars / lineCount),
    maxLineLength: Math.max(...lines.map((l) => l.length)),
    blankLineCount: lines.length - nonEmptyLines.length,
    nonEmptyLineCount: nonEmptyLines.length,
  };
}

export function computeVideoSignals(): VideoAnalysisSignals {
  // No existing video metadata source (no FFmpeg) — all null, never fabricated.
  return { duration: null, width: null, height: null, aspectRatio: null, codec: null };
}

export function computePdfSignals(): PdfAnalysisSignals {
  // No existing PDF parser — page count/author/title unavailable, never fabricated.
  return { pageCount: null, author: null, title: null };
}

function emptyMetadataSignals(): FileMetadataSignals {
  return {
    name: null, extension: null, fileType: null, size: null, modifiedAt: null, createdAt: null,
    kind: null, isRegularFile: false, metadataAvailable: false,
  };
}

function failureResult(path: string, error: string): FileAnalysisResult {
  return {
    ok: false,
    path,
    analyzedAt: new Date().toISOString(),
    signals: { category: "other", metadata: emptyMetadataSignals(), image: null, text: null, video: null, pdf: null },
    warnings: [],
    error,
  };
}

// ─── Analyzer ───────────────────────────────────────────────────────────────

export class FileAnalyzer {
  constructor(private readonly dataSource: FileAnalysisDataSource) {}

  async analyzeFile(request: FileAnalysisRequest, signal?: AbortSignal): Promise<FileAnalysisResult> {
    if (signal?.aborted) throw new AnalysisCancelledError();
    if (!request || typeof request.path !== "string" || request.path.length === 0) {
      throw new InvalidRequestError("A file path is required.");
    }

    const metadata = await this.dataSource.getMetadata(request.path);
    if (signal?.aborted) throw new AnalysisCancelledError();

    if (!metadata.ok) {
      return failureResult(request.path, "File unavailable or metadata cannot be read.");
    }

    if (metadata.kind !== "file") {
      const result = failureResult(request.path, "Not a regular file.");
      result.signals.category = "other";
      result.signals.metadata = {
        name: metadata.name ?? null,
        extension: metadata.extension ?? null,
        fileType: metadata.fileType ?? null,
        size: typeof metadata.size === "number" ? metadata.size : null,
        modifiedAt: metadata.modifiedAt ?? null,
        createdAt: metadata.createdAt ?? null,
        kind: metadata.kind ?? null,
        isRegularFile: false,
        metadataAvailable: true,
      };
      return result;
    }

    const fileType = metadata.fileType ?? request.fileType ?? null;
    const extension = metadata.extension ?? request.extension ?? null;
    const category = classifyFile(fileType, extension);
    const warnings: string[] = [];

    const general: FileMetadataSignals = {
      name: metadata.name ?? null,
      extension,
      fileType,
      size: typeof metadata.size === "number" ? metadata.size : null,
      modifiedAt: metadata.modifiedAt ?? null,
      createdAt: metadata.createdAt ?? null,
      kind: metadata.kind ?? null,
      isRegularFile: true,
      metadataAvailable: true,
    };

    let image: ImageAnalysisSignals | null = null;
    let text: TextAnalysisSignals | null = null;
    let video: VideoAnalysisSignals | null = null;
    let pdf: PdfAnalysisSignals | null = null;

    switch (category) {
      case "image":
        if (!metadata.image?.available) warnings.push("Image metadata unavailable.");
        image = computeImageSignals(metadata.image ?? null, metadata.exif ?? null);
        break;
      case "video":
        video = computeVideoSignals();
        warnings.push("Video duration/codec metadata unavailable.");
        break;
      case "pdf":
        pdf = computePdfSignals();
        warnings.push("PDF page count/author/title unavailable.");
        break;
      case "text": {
        if (signal?.aborted) throw new AnalysisCancelledError();
        const textRes = await this.dataSource.readText(request.path);
        if (signal?.aborted) throw new AnalysisCancelledError();
        if (textRes.ok && typeof textRes.content === "string") {
          text = computeTextSignals(textRes.content);
        } else {
          warnings.push("Text content unavailable.");
          text = computeTextSignals("");
        }
        break;
      }
      case "other":
      default:
        break;
    }

    return {
      ok: true,
      path: request.path,
      analyzedAt: new Date().toISOString(),
      signals: { category, metadata: general, image, text, video, pdf },
      warnings,
    };
  }

  // Sequential, bounded execution. Cancellation aborts the batch; per-file
  // failures become ok:false results (partial failure is preserved).
  async analyzeFiles(requests: FileAnalysisRequest[], signal?: AbortSignal): Promise<FileAnalysisResult[]> {
    const results: FileAnalysisResult[] = [];
    for (const req of requests) {
      if (signal?.aborted) throw new AnalysisCancelledError();
      try {
        results.push(await this.analyzeFile(req, signal));
      } catch (err) {
        if (err instanceof AnalysisCancelledError) throw err;
        results.push(failureResult(req?.path ?? "", err instanceof Error ? err.message : "Analysis failed."));
      }
    }
    return results;
  }
}
