// File Analysis — deterministic, structured, local signals extracted from files.
// Read-only and advisory. Pure contracts (no React, no Electron, no DOM).
//
// File Analysis ≠ Local Intelligence:
//   File Analysis     → deterministic, structured, evidence/signals
//   Local Intelligence → provider-driven reasoning/recommendation

export type FileCategory = "image" | "text" | "video" | "pdf" | "other";

export type ImageOrientation = "landscape" | "portrait" | "square" | "unknown";

export interface FileMetadataSignals {
  name: string | null;
  extension: string | null;
  fileType: string | null;
  size: number | null;
  modifiedAt: string | null;
  createdAt: string | null;
  kind: string | null;
  isRegularFile: boolean;
  metadataAvailable: boolean;
}

export interface ImageAnalysisSignals {
  width: number | null;
  height: number | null;
  pixelCount: number | null;
  megapixels: number | null;
  aspectRatio: number | null;
  orientation: ImageOrientation;
  format: string | null;
  colourSpace: string | null;
  bitDepth: string | null;
  hasAlpha: boolean | null;
  orientationRaw: number | null;
  exifAvailable: boolean;
  dateTaken: string | null;
  camera: string | null;
  lens: string | null;
  iso: number | null;
  exposure: string | null;
  aperture: number | null;
  focalLength: string | null;
  flash: string | null;
  // Privacy: only availability is exposed, never coordinates.
  gpsAvailable: boolean | null;
}

export interface TextAnalysisSignals {
  lineCount: number;
  characterCount: number;
  byteLength: number;
  empty: boolean;
  hasTrailingNewline: boolean;
  averageLineLength: number | null;
  maxLineLength: number | null;
  blankLineCount: number | null;
  nonEmptyLineCount: number | null;
}

export interface VideoAnalysisSignals {
  duration: number | null;
  width: number | null;
  height: number | null;
  aspectRatio: number | null;
  codec: string | null;
}

export interface PdfAnalysisSignals {
  pageCount: number | null;
  author: string | null;
  title: string | null;
}

export interface FileAnalysisSignals {
  category: FileCategory;
  metadata: FileMetadataSignals;
  image: ImageAnalysisSignals | null;
  text: TextAnalysisSignals | null;
  video: VideoAnalysisSignals | null;
  pdf: PdfAnalysisSignals | null;
}

export interface FileAnalysisRequest {
  path: string;
  extension?: string;
  fileType?: string;
}

export interface FileAnalysisResult {
  ok: boolean;
  path: string;
  analyzedAt: string;
  signals: FileAnalysisSignals;
  warnings: string[];
  error?: string;
}

// Metadata inputs are structural subsets of the existing MetadataResult, so the
// engine never depends on the full Electron/DOM-merged type and is unit-testable.
export interface ImageMetadataInput {
  available?: boolean;
  width?: number | null;
  height?: number | null;
  format?: string | null;
  space?: string | null;
  depth?: string | null;
  hasAlpha?: boolean | null;
  orientation?: number | null;
}

export interface ExifMetadataInput {
  camera?: { make?: string | null; model?: string | null; lens?: string | null } | null;
  date?: string | null;
  iso?: number | null;
  exposure?: string | null;
  aperture?: number | null;
  focal?: string | null;
  flash?: string | null;
  hasGps?: boolean;
}

// Data source consumed by the analyzer (injected for testability). Production
// wiring uses the existing window.archiveMaster IPC (getFileMetadata/readTextFile).
export interface FileAnalysisDataSource {
  getMetadata(path: string): Promise<MetadataResult>;
  readText(path: string): Promise<{ ok: boolean; content?: string; error?: string }>;
}

export class AnalysisCancelledError extends Error {
  constructor() {
    super("Analysis cancelled.");
    this.name = "AnalysisCancelledError";
  }
}

export class InvalidRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidRequestError";
  }
}
