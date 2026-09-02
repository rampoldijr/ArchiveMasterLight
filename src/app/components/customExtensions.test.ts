// MB40 — custom extension + size helpers (pure).
// MB46 P3 — categorized catalogue + search.
import { describe, expect, it } from "vitest";
import { addCustomExtension, removeCustomExtension, normalizeCustomExtension, toBytes, categorizeExtensions, filterExtensionGroups } from "./customExtensions";

describe("customExtensions — normalization", () => {
  it("normalizes jpg / .jpg / JPG / .JpG to the canonical form", () => {
    for (const input of ["jpg", ".jpg", "JPG", ".JpG", "  jpg "]) {
      expect(normalizeCustomExtension(input)).toBe("jpg");
    }
  });

  it("rejects empty, wildcard, path and invalid values", () => {
    expect(normalizeCustomExtension("")).toBeNull();
    expect(normalizeCustomExtension(".")).toBeNull();
    expect(normalizeCustomExtension("..")).toBeNull();
    expect(normalizeCustomExtension("a/b")).toBeNull();
    expect(normalizeCustomExtension("a\\b")).toBeNull();
    expect(normalizeCustomExtension("*.txt")).toBeNull();
    expect(normalizeCustomExtension("a.txt.bak")).toBeNull();
    expect(normalizeCustomExtension("C:\\x")).toBeNull();
    expect(normalizeCustomExtension("..\\evil")).toBeNull();
    expect(normalizeCustomExtension("a b")).toBeNull();
  });

  it("allows letters/digits/dash/underscore up to 20 chars", () => {
    expect(normalizeCustomExtension("webp2")).toBe("webp2");
    expect(normalizeCustomExtension("my-ext_1")).toBe("my-ext_1");
    expect(normalizeCustomExtension("a".repeat(20))).toBe("a".repeat(20));
    expect(normalizeCustomExtension("a".repeat(21))).toBeNull();
  });

  it("deduplicates after normalization", () => {
    const r = addCustomExtension(["jpg"], "JPG");
    expect(r.list).toEqual(["jpg"]);
    expect(r.error).toMatch(/already/);
  });

  it("adds a new valid extension", () => {
    const r = addCustomExtension(["jpg"], ".png");
    expect(r.list).toEqual(["jpg", "png"]);
    expect(r.error).toBeUndefined();
  });

  it("rejects invalid additions without mutating", () => {
    const r = addCustomExtension(["jpg"], "a/b");
    expect(r.list).toEqual(["jpg"]);
    expect(r.error).toBeTruthy();
  });

  it("removes an extension", () => {
    expect(removeCustomExtension(["jpg", "png"], "png")).toEqual(["jpg"]);
  });

  it("toBytes is deterministic (no rounding beyond bytes)", () => {
    expect(toBytes("", "MB")).toBe(0);
    expect(toBytes("0", "MB")).toBe(0);
    expect(toBytes("-5", "MB")).toBe(0);
    expect(toBytes("1", "B")).toBe(1);
    expect(toBytes("1", "KB")).toBe(1024);
    expect(toBytes("1", "MB")).toBe(1024 * 1024);
    expect(toBytes("1.5", "MB")).toBe(Math.round(1.5 * 1024 * 1024));
    expect(toBytes("10", "GB")).toBe(10 * 1024 * 1024 * 1024);
  });
});

describe("MB46 P3 — categorized extension catalogue + search", () => {
  it("groups known extensions into the MB46 categories in order", () => {
    const groups = categorizeExtensions(["jpg", "mp4", "mp3", "txt", "dng", "zip", "exe", "html"]);
    expect(groups.map((g) => g.key)).toEqual(["images", "videos", "audio", "documents", "raw", "archives", "executables", "other"]);
    expect(groups.find((g) => g.key === "images")?.extensions).toContain("jpg");
    expect(groups.find((g) => g.key === "documents")?.extensions).toEqual(["txt"]);
    expect(groups.find((g) => g.key === "raw")?.extensions).toEqual(["dng"]);
    expect(groups.find((g) => g.key === "other")?.extensions).toContain("html");
  });

  it("normalizes and deduplicates within categories", () => {
    const groups = categorizeExtensions([".JPG", "jpg", "PNG", "png"]);
    const images = groups.find((g) => g.key === "images");
    expect(images?.extensions).toEqual(["jpg", "png"]);
  });

  it("unknown extensions fall into Other", () => {
    const groups = categorizeExtensions(["zzz_custom_123"]);
    expect(groups.find((g) => g.key === "other")?.extensions).toContain("zzz_custom_123");
  });

  it("search filters the catalogue without mutating it", () => {
    const groups = categorizeExtensions(["jpg", "png", "doc", "docx", "mp4"]);
    const hit = filterExtensionGroups(groups, "doc");
    const flat = hit.flatMap((g) => g.extensions);
    expect(flat).toEqual(["doc", "docx"]);
    expect(filterExtensionGroups(groups, "zzz")).toEqual([]);
    // original catalogue unchanged
    expect(groups.flatMap((g) => g.extensions)).toHaveLength(5);
  });

  it("search is case-insensitive and matches group labels", () => {
    const groups = categorizeExtensions(["jpg", "mp3"]);
    expect(filterExtensionGroups(groups, "JPG").flatMap((g) => g.extensions)).toEqual(["jpg"]);
    expect(filterExtensionGroups(groups, "audio").map((g) => g.key)).toEqual(["audio"]);
  });

  it("empty query returns the full catalogue", () => {
    const groups = categorizeExtensions(["jpg", "txt"]);
    expect(filterExtensionGroups(groups, "")).toEqual(groups);
    expect(filterExtensionGroups(groups, "  ")).toEqual(groups);
  });
});