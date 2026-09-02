// 14.10-R1 — Comparison Workspace preview regression
// Locks: extension resolution (incl. duplicate-engine entries without an
// extension field), image detection for JPG/HEIC/PNG, and that the workspace
// consumes the shared WIC-first pipeline instead of any parallel system.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { isPreviewableImage, resolvePreviewExtension } from "./comparisonPreviewResolver";

const workspaceSrc = readFileSync(path.join(__dirname, "ComparisonWorkspace.tsx"), "utf8");
const viewerSrc = readFileSync(path.join(__dirname, "CatalogViewer.tsx"), "utf8");

describe("14.10-R1 resolvePreviewExtension", () => {
  it("derives extension from filename when the field is missing (duplicate-engine entries)", () => {
    expect(resolvePreviewExtension({ name: "20251015_123135345_iOS.jpg" })).toBe(".jpg");
    expect(resolvePreviewExtension({ name: "20241231_065904574_iOS.HEIC" })).toBe(".heic");
    expect(resolvePreviewExtension({ name: "noext" })).toBe("");
  });

  it("prefers the explicit extension field and normalizes case/dot", () => {
    expect(resolvePreviewExtension({ extension: "JPG", name: "x.dat" })).toBe(".jpg");
    expect(resolvePreviewExtension({ extension: ".png", name: "y" })).toBe(".png");
  });

  it("handles dotfiles and empty names safely", () => {
    expect(resolvePreviewExtension({ name: ".gitignore" })).toBe("");
    expect(resolvePreviewExtension({})).toBe("");
  });
});

describe("14.10-R1 isPreviewableImage", () => {
  it.each([
    [{ name: "a.jpg" }, true],
    [{ name: "b.jpeg" }, true],
    [{ name: "c.heic" }, true],
    [{ name: "d.heif" }, true],
    [{ name: "e.png" }, true],
    [{ name: "f.tif" }, true],
    [{ extension: "webp", name: "g" }, true],
    [{ name: "h.txt" }, false],
    [{ name: "i.pdf" }, false],
    [{ name: "j.exe" }, false],
    [{}, false],
  ])("%j → %s", (entry, expected) => {
    expect(isPreviewableImage(entry as { extension?: string; name?: string })).toBe(expected);
  });
});

describe("14.10-R1 workspace consumes the shared WIC pipeline", () => {
  it("gate uses the shared resolver (fixes missing-extension duplicate entries)", () => {
    expect(workspaceSrc.includes("isPreviewableImage(entry)")).toBe(true);
    // the old hardcoded local list with entry.extension-only check is gone
    expect(workspaceSrc.includes('const ext = (entry.extension || "").toLowerCase();')).toBe(false);
  });

  it("fallback chain: WIC → thumbnailProvider → raw data URL before giving up", () => {
    const order = [
      workspaceSrc.indexOf("getWicPreview"),
      workspaceSrc.indexOf("getThumbnail"),
      workspaceSrc.indexOf("getFileDataUrl"),
    ];
    expect(order[0]).toBeGreaterThan(-1);
    expect(order[1]).toBeGreaterThan(order[0]);
    expect(order[2]).toBeGreaterThan(order[1]);
  });

  it("catalog viewer derives extension for duplicate entries too (caller alignment)", () => {
    expect(viewerSrc.includes("resolvePreviewExtension({extension:f.extension,name:f.name})")).toBe(true);
  });

  it("no parallel preview system introduced", () => {
    expect(workspaceSrc.includes("comparisonPreviewCache")).toBe(false);
    expect(workspaceSrc.toLowerCase().includes("sharp")).toBe(false);
    expect(workspaceSrc.includes("wicImageProvider")).toBe(false); // main-process only, via IPC
  });

  it("Open action still targets the original file path", () => {
    expect(workspaceSrc.includes("api?.openPath(entry.path)") || workspaceSrc.includes("openPath(entry.path)")).toBe(true);
  });
});
