// File Analysis — public exports + default wiring.
// Consume this module to extract deterministic local signals. It is read-only.

import { FileAnalyzer } from "./engine";
import type { FileAnalysisDataSource } from "./types";

export {
  FileAnalyzer,
  classifyFile,
  computeImageSignals,
  computeTextSignals,
  computeVideoSignals,
  computePdfSignals,
  orientationFromDimensions,
} from "./engine";
export { AnalysisCancelledError, InvalidRequestError } from "./types";
export type {
  FileCategory,
  ImageOrientation,
  FileMetadataSignals,
  ImageAnalysisSignals,
  TextAnalysisSignals,
  VideoAnalysisSignals,
  PdfAnalysisSignals,
  FileAnalysisSignals,
  FileAnalysisRequest,
  FileAnalysisResult,
  ImageMetadataInput,
  ExifMetadataInput,
  FileAnalysisDataSource,
} from "./types";

function defaultDataSource(): FileAnalysisDataSource {
  const api = window.archiveMaster;
  return {
    getMetadata: (path) =>
      api ? api.getFileMetadata(path) : Promise.resolve({ ok: false, error: "Desktop APIs unavailable." }),
    readText: (path) =>
      api ? api.readTextFile(path) : Promise.resolve({ ok: false, error: "Desktop APIs unavailable." }),
  };
}

// Default analyzer wired to the existing window.archiveMaster IPC
// (getFileMetadata + readTextFile). No filesystem access, no network.
export function createDefaultAnalyzer(): FileAnalyzer {
  return new FileAnalyzer(defaultDataSource());
}
