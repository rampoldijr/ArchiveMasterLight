import { describe, it, expect } from "vitest";
import {
  FileAnalyzer, classifyFile, computeImageSignals, computeTextSignals, orientationFromDimensions,
} from "./index";
import { AnalysisCancelledError, InvalidRequestError } from "./types";
import type { FileAnalysisDataSource } from "./types";

function meta(overrides: Partial<MetadataResult> = {}): MetadataResult {
  return {
    ok: true, kind: "file", fileType: "image", name: "file.png", path: "/file.png",
    extension: ".png", size: 1000, modifiedAt: "2024-01-01T00:00:00.000Z",
    createdAt: "2024-01-01T00:00:00.000Z",
    image: { available: true, width: 400, height: 300, format: "png" },
    ...overrides,
  };
}

function makeSource(overrides: {
  metadata?: (path: string) => MetadataResult;
  text?: (path: string) => { ok: boolean; content?: string; error?: string };
} = {}): FileAnalysisDataSource {
  return {
    getMetadata: (path) => Promise.resolve(overrides.metadata ? overrides.metadata(path) : meta({ path, name: path.split("/").pop() ?? path })),
    readText: (path) => Promise.resolve(overrides.text ? overrides.text(path) : { ok: true, content: "" }),
  };
}

describe("fileAnalysis — classifyFile", () => {
  it("classifies image/video/pdf/text/other using existing authority", () => {
    expect(classifyFile("image", ".png")).toBe("image");
    expect(classifyFile("video", ".mp4")).toBe("video");
    expect(classifyFile("document", ".pdf")).toBe("pdf");
    expect(classifyFile("code", ".js")).toBe("text");
    expect(classifyFile("document", ".txt")).toBe("text");
    expect(classifyFile("file", ".xyz")).toBe("other");
    expect(classifyFile(null, ".pdf")).toBe("pdf");
  });
});

describe("fileAnalysis — image signals", () => {
  it("computes dimensions, pixelCount, megapixels, aspectRatio, orientation", () => {
    const s = computeImageSignals({ available: true, width: 4000, height: 3000, format: "jpeg" }, null);
    expect(s.width).toBe(4000);
    expect(s.height).toBe(3000);
    expect(s.pixelCount).toBe(12_000_000);
    expect(s.megapixels).toBe(12);
    expect(s.aspectRatio).toBeCloseTo(1.3333, 4);
    expect(s.orientation).toBe("landscape");
    expect(s.format).toBe("jpeg");
  });

  it("computes portrait and square orientation", () => {
    expect(orientationFromDimensions(100, 200)).toBe("portrait");
    expect(orientationFromDimensions(100, 100)).toBe("square");
    expect(orientationFromDimensions(null, null)).toBe("unknown");
    expect(orientationFromDimensions(0, 0)).toBe("unknown");
  });

  it("propagates EXIF and only exposes GPS availability", () => {
    const s = computeImageSignals({ available: true, width: 100, height: 100 }, {
      camera: { make: "Canon", model: "EOS", lens: "50mm" },
      iso: 400, exposure: "1/60", aperture: 2.8, focal: "50mm", flash: "Yes", hasGps: true,
    });
    expect(s.camera).toBe("Canon EOS");
    expect(s.lens).toBe("50mm");
    expect(s.iso).toBe(400);
    expect(s.exposure).toBe("1/60");
    expect(s.aperture).toBe(2.8);
    expect(s.focalLength).toBe("50mm");
    expect(s.flash).toBe("Yes");
    expect(s.gpsAvailable).toBe(true);
    expect(s.exifAvailable).toBe(true);
  });

  it("returns nulls when metadata missing", () => {
    const s = computeImageSignals(null, null);
    expect(s.width).toBeNull();
    expect(s.pixelCount).toBeNull();
    expect(s.orientation).toBe("unknown");
    expect(s.exifAvailable).toBe(false);
    expect(s.gpsAvailable).toBeNull();
  });
});

describe("fileAnalysis — text signals", () => {
  it("handles empty text", () => {
    const s = computeTextSignals("");
    expect(s.empty).toBe(true);
    expect(s.lineCount).toBe(0);
    expect(s.characterCount).toBe(0);
    expect(s.byteLength).toBe(0);
    expect(s.averageLineLength).toBeNull();
  });

  it("handles one line and multiple lines", () => {
    expect(computeTextSignals("only").lineCount).toBe(1);
    const s = computeTextSignals("a\nb\nc");
    expect(s.lineCount).toBe(3);
    expect(s.characterCount).toBe(5);
    expect(s.nonEmptyLineCount).toBe(3);
    expect(s.blankLineCount).toBe(0);
  });

  it("normalizes CRLF and LF identically", () => {
    const crlf = computeTextSignals("a\r\nb\r\nc\r\n");
    const lf = computeTextSignals("a\nb\nc\n");
    expect(crlf.lineCount).toBe(3);
    expect(lf.lineCount).toBe(3);
    expect(crlf.hasTrailingNewline).toBe(true);
  });

  it("detects trailing newline and blank lines", () => {
    expect(computeTextSignals("a\nb").hasTrailingNewline).toBe(false);
    expect(computeTextSignals("a\n\nb").blankLineCount).toBe(1);
    expect(computeTextSignals("a\n\nb").nonEmptyLineCount).toBe(2);
  });

  it("computes max/average line length", () => {
    const s = computeTextSignals("aa\nbbbb\nc");
    expect(s.maxLineLength).toBe(4);
    expect(s.averageLineLength).toBeCloseTo(2.3, 1);
  });

  it("computes UTF-8 byte length", () => {
    expect(computeTextSignals("abc").byteLength).toBe(3);
    expect(computeTextSignals("é").byteLength).toBe(2);
  });
});

describe("fileAnalysis — analyzeFile", () => {
  it("analyzes an image file", async () => {
    const analyzer = new FileAnalyzer(makeSource());
    const r = await analyzer.analyzeFile({ path: "/file.png" });
    expect(r.ok).toBe(true);
    expect(r.signals.category).toBe("image");
    expect(r.signals.image?.pixelCount).toBe(120000);
    expect(r.signals.metadata.isRegularFile).toBe(true);
  });

  it("analyzes a text file (reads bounded content)", async () => {
    const analyzer = new FileAnalyzer(makeSource({
      metadata: (p) => meta({ path: p, fileType: "code", extension: ".js", image: undefined }),
      text: () => ({ ok: true, content: "line1\nline2\n" }),
    }));
    const r = await analyzer.analyzeFile({ path: "/x.js" });
    expect(r.signals.category).toBe("text");
    expect(r.signals.text?.lineCount).toBe(2);
    expect(r.signals.text?.hasTrailingNewline).toBe(true);
  });

  it("returns controlled failure for a missing file", async () => {
    const analyzer = new FileAnalyzer(makeSource({ metadata: () => ({ ok: false, error: "ENOENT" }) }));
    const r = await analyzer.analyzeFile({ path: "/gone.png" });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("File unavailable or metadata cannot be read.");
  });

  it("returns controlled failure for a directory", async () => {
    const analyzer = new FileAnalyzer(makeSource({ metadata: () => meta({ kind: "folder", image: undefined }) }));
    const r = await analyzer.analyzeFile({ path: "/dir" });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("Not a regular file.");
    expect(r.signals.metadata.isRegularFile).toBe(false);
  });

  it("treats unknown file type as category 'other'", async () => {
    const analyzer = new FileAnalyzer(makeSource({ metadata: () => meta({ fileType: "file", extension: ".xyz", image: undefined }) }));
    const r = await analyzer.analyzeFile({ path: "/x.xyz" });
    expect(r.ok).toBe(true);
    expect(r.signals.category).toBe("other");
    expect(r.signals.image).toBeNull();
    expect(r.signals.text).toBeNull();
  });

  it("reports video metadata unavailable without fabricating values", async () => {
    const analyzer = new FileAnalyzer(makeSource({ metadata: () => meta({ fileType: "video", extension: ".mp4", image: undefined }) }));
    const r = await analyzer.analyzeFile({ path: "/v.mp4" });
    expect(r.signals.category).toBe("video");
    expect(r.signals.video?.duration).toBeNull();
    expect(r.warnings.some((w) => w.includes("Video"))).toBe(true);
  });

  it("reports PDF metadata unavailable without fabricating values", async () => {
    const analyzer = new FileAnalyzer(makeSource({ metadata: () => meta({ fileType: "document", extension: ".pdf", image: undefined }) }));
    const r = await analyzer.analyzeFile({ path: "/d.pdf" });
    expect(r.signals.category).toBe("pdf");
    expect(r.signals.pdf?.pageCount).toBeNull();
  });

  it("surfaces text content-unavailable as warning + empty signals", async () => {
    const analyzer = new FileAnalyzer(makeSource({
      metadata: () => meta({ fileType: "document", extension: ".txt", image: undefined }),
      text: () => ({ ok: false, error: "File exceeds maximum size (512 KB)." }),
    }));
    const r = await analyzer.analyzeFile({ path: "/big.txt" });
    expect(r.ok).toBe(true);
    expect(r.signals.text?.lineCount).toBe(0);
    expect(r.warnings.some((w) => w.includes("Text content unavailable"))).toBe(true);
  });

  it("throws invalid request for empty path", async () => {
    const analyzer = new FileAnalyzer(makeSource());
    await expect(analyzer.analyzeFile({ path: "" })).rejects.toThrow(InvalidRequestError);
  });
});

describe("fileAnalysis — cancellation", () => {
  it("throws when signal already aborted", async () => {
    const analyzer = new FileAnalyzer(makeSource());
    const controller = new AbortController();
    controller.abort();
    await expect(analyzer.analyzeFile({ path: "/x.png" }, controller.signal)).rejects.toThrow(AnalysisCancelledError);
  });

  it("throws when aborted during metadata fetch", async () => {
    let resolveMeta!: (m: MetadataResult) => void;
    const metaPromise = new Promise<MetadataResult>((r) => { resolveMeta = r; });
    const analyzer = new FileAnalyzer({
      getMetadata: () => metaPromise,
      readText: () => Promise.resolve({ ok: true, content: "" }),
    });
    const controller = new AbortController();
    const p = analyzer.analyzeFile({ path: "/x.png" }, controller.signal);
    controller.abort();
    resolveMeta(meta());
    await expect(p).rejects.toThrow(AnalysisCancelledError);
  });
});

describe("fileAnalysis — analyzeFiles (multi-file)", () => {
  it("analyzes one, two, and multiple files sequentially", async () => {
    const analyzer = new FileAnalyzer(makeSource());
    expect(await analyzer.analyzeFiles([{ path: "/a.png" }])).toHaveLength(1);
    expect(await analyzer.analyzeFiles([{ path: "/a.png" }, { path: "/b.png" }])).toHaveLength(2);
    const many = await analyzer.analyzeFiles([{ path: "/a" }, { path: "/b" }, { path: "/c" }, { path: "/d" }]);
    expect(many).toHaveLength(4);
  });

  it("preserves partial failure", async () => {
    const analyzer = new FileAnalyzer(makeSource({
      metadata: (p) => (p === "/bad.png" ? { ok: false, error: "ENOENT" } : meta({ path: p })),
    }));
    const results = await analyzer.analyzeFiles([{ path: "/a.png" }, { path: "/bad.png" }, { path: "/c.png" }]);
    expect(results).toHaveLength(3);
    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(false);
    expect(results[2].ok).toBe(true);
  });

  it("returns empty for empty list", async () => {
    const analyzer = new FileAnalyzer(makeSource());
    expect(await analyzer.analyzeFiles([])).toEqual([]);
  });

  it("cancels a batch", async () => {
    const analyzer = new FileAnalyzer(makeSource());
    const controller = new AbortController();
    controller.abort();
    await expect(analyzer.analyzeFiles([{ path: "/a.png" }], controller.signal)).rejects.toThrow(AnalysisCancelledError);
  });
});

describe("fileAnalysis — determinism", () => {
  it("produces equivalent signals for identical input", async () => {
    const analyzer = new FileAnalyzer(makeSource());
    const a = await analyzer.analyzeFile({ path: "/x.png" });
    const b = await analyzer.analyzeFile({ path: "/x.png" });
    expect(a.signals).toEqual(b.signals);
  });
});

describe("fileAnalysis — Local Intelligence consumption bridge", () => {
  it("deterministic provider consumes file-analysis signals", async () => {
    const analyzer = new FileAnalyzer(makeSource({
      metadata: (p) => meta({
        path: p,
        name: p.split("/").pop(),
        image: p === "/big.png" ? { available: true, width: 4000, height: 3000, format: "png" }
          : { available: true, width: 100, height: 100, format: "png" },
      }),
    }));
    const results = await analyzer.analyzeFiles([{ path: "/big.png" }, { path: "/small.png" }]);

    const { DeterministicLocalProvider } = await import("../localIntelligence/deterministicProvider");
    const provider = new DeterministicLocalProvider();
    const profiles = results.map((r) => ({
      path: r.path,
      name: r.signals.metadata.name ?? r.path,
      size: r.signals.metadata.size ?? 0,
      width: r.signals.image?.width ?? null,
      height: r.signals.image?.height ?? null,
    }));
    const out = await provider.analyze({ type: "file-recommendation", subject: profiles });
    expect(out.ok).toBe(true);
    expect((out.result as { recommendedPath: string }).recommendedPath).toBe("/big.png");
  });
});
