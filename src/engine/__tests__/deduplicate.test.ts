import { describe, it, expect } from "vitest";
import { deduplicateFiles } from "../deduplicate";
import type { FileRecord } from "../types";

function makeFile(overrides: Partial<FileRecord> = {}): FileRecord {
  return {
    id: 1,
    name: "file.txt",
    type: "doc",
    size: "1 KB",
    sizeBytes: 1024,
    date: "2024-01-01",
    createdAt: "2024-01-01",
    modifiedAt: "2024-01-01",
    path: "/a/file.txt",
    category: "Documents",
    extension: ".txt",
    ...overrides,
  };
}

describe("deduplicateFiles", () => {
  it("returns all files when no duplicates", () => {
    const files = [makeFile({ id: 1, path: "/a/1.txt" }), makeFile({ id: 2, path: "/a/2.txt", sizeBytes: 2048 })];
    const result = deduplicateFiles(files);
    expect(result.uniqueFiles).toHaveLength(2);
    expect(result.removedCount).toBe(0);
  });

  it("removes exact duplicates by size and dates", () => {
    const files = [
      makeFile({ id: 1, path: "/a/file.txt" }),
      makeFile({ id: 2, path: "/b/file.txt" }),
    ];
    const result = deduplicateFiles(files);
    expect(result.uniqueFiles).toHaveLength(1);
    expect(result.removedCount).toBe(1);
  });

  it("keeps different files with same size but different dates", () => {
    const files = [
      makeFile({ id: 1, path: "/a/file.txt", modifiedAt: "2024-01-01" }),
      makeFile({ id: 2, path: "/b/file.txt", modifiedAt: "2024-02-01" }),
    ];
    const result = deduplicateFiles(files);
    expect(result.uniqueFiles).toHaveLength(2);
    expect(result.removedCount).toBe(0);
  });

  it("uses sha256 when provided for strict matching", () => {
    const files = [
      makeFile({ id: 1, path: "/a/file.txt", sha256: "abc" }),
      makeFile({ id: 2, path: "/b/file.txt", sha256: "abc" }),
    ];
    const result = deduplicateFiles(files, { useHash: true });
    expect(result.uniqueFiles).toHaveLength(1);
    expect(result.removedCount).toBe(1);
  });

  it("does not match different hashes", () => {
    const files = [
      makeFile({ id: 1, path: "/a/file.txt", sha256: "abc" }),
      makeFile({ id: 2, path: "/b/file.txt", sha256: "def" }),
    ];
    const result = deduplicateFiles(files, { useHash: true });
    expect(result.uniqueFiles).toHaveLength(2);
    expect(result.removedCount).toBe(0);
  });
});
