import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const providers = require("../../../electron/fileProviders.cjs");

describe("fileProviders — capability vs classification", () => {
  it("A — supported image (png) is sharp-hashable", () => {
    expect(providers.canSharpImageHash({ extension: ".png", detectedFormat: "unknown" })).toBe(true);
    expect(providers.canSharpImageHash({ extension: ".jpg", detectedFormat: "unknown" })).toBe(true);
  });

  it("B — image-classified PSD is NOT sharp-hashable", () => {
    expect(providers.canSharpImageHash({ extension: ".psd", detectedFormat: "psd" })).toBe(false);
    expect(providers.canSharpImageHash({ extension: ".ai", detectedFormat: "unknown" })).toBe(false);
    expect(providers.canSharpImageHash({ extension: ".cr2", detectedFormat: "unknown" })).toBe(false);
  });

  it("C — unknown extension still gets universal capabilities", () => {
    const caps = providers.getFileCapabilities({ extension: ".xyz", detectedFormat: "unknown" });
    expect(caps.sha256).toBe(true);
    expect(caps.genericAnalysis).toBe(true);
    expect(caps.metadata).toBe(true);
    expect(caps.imageHash).toBe(false);
  });

  it("D — magic detection returns unknown without throwing on empty/invalid header", () => {
    const empty = providers.detectFormat(Buffer.alloc(0));
    expect(empty.detectedFormat).toBe("unknown");
    const noise = providers.detectFormat(Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]));
    expect(noise.detectedFormat).toBe("unknown");
  });

  it("E — magic detection identifies real signatures independent of extension", () => {
    const png = providers.detectFormat(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(png.detectedFormat).toBe("png");
    expect(png.mimeType).toBe("image/png");
    const psd = providers.detectFormat(Buffer.from([0x38, 0x42, 0x50, 0x53, 0x00, 0x01]));
    expect(psd.detectedFormat).toBe("psd");
    const pdf = providers.detectFormat(Buffer.from([0x25, 0x50, 0x44, 0x46]));
    expect(pdf.detectedFormat).toBe("pdf");
  });

  it("F — detected PSD magic is NOT sharp-hashable even with an image extension", () => {
    // a file renamed to .jpg but whose real magic is PSD must not reach Sharp
    expect(providers.canSharpImageHash({ extension: ".jpg", detectedFormat: "psd" })).toBe(false);
  });

  it("G — capabilities are explicit and independent", () => {
    const psdCaps = providers.getFileCapabilities({ extension: ".psd", detectedFormat: "psd" });
    expect(psdCaps.sha256).toBe(true);
    expect(psdCaps.imageHash).toBe(false);
    const pngCaps = providers.getFileCapabilities({ extension: ".png", detectedFormat: "png" });
    expect(pngCaps.sha256).toBe(true);
    expect(pngCaps.imageHash).toBe(true);
  });
});

describe("fileProviders — HEIC native-crash gate (13.5)", () => {
  const heicHeader = Buffer.from([
    0x00, 0x00, 0x00, 0x28, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0x00, 0x00, 0x00, 0x00,
  ]);

  it("A — HEIC/HEIF is not Sharp-safe (extension)", () => {
    expect(providers.canSharpImageHash({ extension: ".heic", detectedFormat: "unknown" })).toBe(false);
    expect(providers.canSharpImageHash({ extension: ".heif", detectedFormat: "unknown" })).toBe(false);
  });

  it("B — HEIC capability: no imageHash, universal identity preserved", () => {
    const caps = providers.getFileCapabilities({ extension: ".heic", detectedFormat: "heif" });
    expect(caps.imageHash).toBe(false);
    expect(caps.sha256).toBe(true);
    expect(caps.genericAnalysis).toBe(true);
    expect(caps.metadata).toBe(true);
  });

  it("C — HEIC header (ftyp box) resolves to heif via magic", () => {
    const det = providers.detectFormat(heicHeader);
    expect(det.detectedFormat).toBe("heif");
    expect(det.mimeType).toBe("image/heif");
  });

  it("D — renamed HEIC (magic heif + .jpg extension) is rejected by Sharp", () => {
    expect(providers.canSharpImageHash({ extension: ".jpg", detectedFormat: "heif" })).toBe(false);
  });

  it("E — safe image formats remain Sharp-capable", () => {
    expect(providers.canSharpImageHash({ extension: ".jpg", detectedFormat: "unknown" })).toBe(true);
    expect(providers.canSharpImageHash({ extension: ".png", detectedFormat: "unknown" })).toBe(true);
    expect(providers.canSharpImageHash({ extension: ".gif", detectedFormat: "unknown" })).toBe(true);
    expect(providers.canSharpImageHash({ extension: ".webp", detectedFormat: "unknown" })).toBe(true);
    expect(providers.canSharpImageHash({ extension: ".bmp", detectedFormat: "unknown" })).toBe(true);
  });

  it("F — PSD remains Sharp-unsafe", () => {
    expect(providers.canSharpImageHash({ extension: ".psd", detectedFormat: "psd" })).toBe(false);
  });

  it("G — unknown format remains Sharp-unsafe with universal identity", () => {
    const caps = providers.getFileCapabilities({ extension: ".xyz", detectedFormat: "unknown" });
    expect(caps.sha256).toBe(true);
    expect(caps.imageHash).toBe(false);
  });

  it("H — no unsupported format ever sets imageHash=true", () => {
    const unsupported = [
      { extension: ".heic", detectedFormat: "heif" },
      { extension: ".heif", detectedFormat: "heif" },
      { extension: ".psd", detectedFormat: "psd" },
      { extension: ".xyz", detectedFormat: "unknown" },
    ];
    for (const f of unsupported) {
      expect(providers.getFileCapabilities(f).imageHash).toBe(false);
    }
  });

  it("I — HEIC/HEIF and unsafe image formats cannot use Sharp previews", () => {
    const unsafe = [
      { extension: ".heic", detectedFormat: "heif" },
      { extension: ".heif", detectedFormat: "heif" },
      { extension: ".psd", detectedFormat: "psd" },
      { extension: ".cr2", detectedFormat: "unknown" },
    ];
    for (const file of unsafe) {
      expect(providers.canSharpImagePreview(file)).toBe(false);
      expect(providers.getFileCapabilities(file).imagePreview).toBe(false);
      expect(providers.shouldGenerateCatalogThumbnail({
        ...file,
        type: "image",
        capabilities: providers.getFileCapabilities(file),
      })).toBe(false);
    }
  });

  it("J — safe raster preview formats remain Sharp-capable", () => {
    for (const extension of [".jpg", ".png", ".webp", ".gif", ".bmp", ".tiff"]) {
      const file = { extension, detectedFormat: "unknown" };
      expect(providers.canSharpImagePreview(file)).toBe(true);
      expect(providers.getFileCapabilities(file).imagePreview).toBe(true);
      expect(providers.shouldGenerateCatalogThumbnail({
        ...file,
        type: "image",
        capabilities: providers.getFileCapabilities(file),
      })).toBe([".bmp", ".tiff"].includes(extension));
    }
  });

  it("K — renamed HEIC magic remains outside the Sharp preview path", () => {
    const file = { extension: ".jpg", detectedFormat: "heif" };
    expect(providers.canSharpImagePreview(file)).toBe(false);
    expect(providers.getFileCapabilities(file).imagePreview).toBe(false);
    expect(providers.shouldGenerateCatalogThumbnail({
      ...file,
      type: "image",
      capabilities: providers.getFileCapabilities(file),
    })).toBe(false);
  });

  it("L — HEIC uses the native catalog thumbnail provider decision", () => {
    expect(providers.shouldUseNativeCatalogThumbnail({
      type: "image",
      extension: ".heic",
      detectedFormat: "heif",
    })).toBe(true);
    expect(providers.shouldUseNativeCatalogThumbnail({
      type: "image",
      extension: ".jpg",
      detectedFormat: "heif",
    })).toBe(true);
    expect(providers.shouldUseNativeCatalogThumbnail({
      type: "image",
      extension: ".psd",
      detectedFormat: "psd",
    })).toBe(false);
  });
});
