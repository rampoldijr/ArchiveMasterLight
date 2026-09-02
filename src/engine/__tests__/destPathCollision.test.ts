import { describe, it, expect } from "vitest";
import { createRequire } from "module";
import { buildArchivePlan as buildClient } from "../plan";
import type { FileRecord, PlanOptions, ArchivePlan } from "../types";

const require = createRequire(import.meta.url);
const { buildArchivePlan: buildServer } = require("../../../electron/plan.cjs") as {
  buildArchivePlan: (input: { files: FileRecord[]; profileKey: string; profileSizeGb: number; options: PlanOptions }) => ArchivePlan;
};

function makeFile(name: string, fullPath: string, date = "2024-03-15", sizeBytes = 1): FileRecord {
  const dot = name.lastIndexOf(".");
  const extension = dot >= 0 ? name.slice(dot) : "";
  return { id: 1, name, type: "file", size: `${sizeBytes} B`, sizeBytes, date, path: fullPath, category: "Other", extension };
}

function destPaths(plan: ArchivePlan): string[] {
  return plan.discs.flatMap((d) => d.files.map((f) => f.destPath || ""));
}
function basenames(paths: string[]): string[] {
  return paths.map((p) => p.split("/").pop()!).sort();
}
function assertCaseInsensitiveUnique(paths: string[]): void {
  const keys = paths.map((p) => p.toLowerCase());
  expect(new Set(keys).size).toBe(keys.length);
}

const OPTS: PlanOptions = { organizeBy: "year-month-day", dateSource: "modified", safetyMargin: 5, neverSplitDay: false };
const builders: ((files: FileRecord[]) => ArchivePlan)[] = [
  (files) => buildClient({ files, profileKey: "bluray-25", profileSizeGb: 25, options: OPTS }),
  (files) => buildServer({ files, profileKey: "bluray-25", profileSizeGb: 25, options: OPTS }),
];

describe("destination-path collision (case-insensitive, 13.7)", () => {
  it("A — exact same destination is deduplicated", () => {
    const files = [makeFile("dup.txt", "C:\\src\\dup.txt"), makeFile("dup.txt", "C:\\other\\dup.txt")];
    for (const build of builders) {
      const paths = destPaths(build(files));
      expect(paths.length).toBe(2);
      assertCaseInsensitiveUnique(paths);
    }
  });

  it("B — case-only filename collision (13.6 real failure)", () => {
    const files = [
      makeFile("Filters.py", "C:\\src\\Filters.py", "2023-11-23"),
      makeFile("filters.py", "C:\\src\\filters.py", "2023-11-23"),
      makeFile("Template.py", "C:\\src\\Template.py", "2023-11-23"),
      makeFile("template.py", "C:\\src\\template.py", "2023-11-23"),
    ];
    for (const build of builders) {
      const paths = destPaths(build(files));
      expect(paths.length).toBe(4);
      assertCaseInsensitiveUnique(paths);
      expect(new Set(basenames(paths).map((b) => b.toLowerCase())).size).toBe(4);
    }
  });

  it("C — case-only extension collision", () => {
    const files = [makeFile("file.txt", "C:\\src\\file.txt"), makeFile("file.TXT", "C:\\src\\file.TXT")];
    for (const build of builders) {
      const paths = destPaths(build(files));
      expect(paths.length).toBe(2);
      assertCaseInsensitiveUnique(paths);
    }
  });

  it("E — multiple case variants are all unique", () => {
    const files = [
      makeFile("Test.txt", "C:\\src\\Test.txt"),
      makeFile("test.txt", "C:\\src\\test.txt"),
      makeFile("TEST.TXT", "C:\\src\\TEST.TXT"),
    ];
    for (const build of builders) {
      const paths = destPaths(build(files));
      expect(paths.length).toBe(3);
      assertCaseInsensitiveUnique(paths);
    }
  });

  it("F — collision with an already-suffixed name", () => {
    const files = [
      makeFile("file.txt", "C:\\src\\file.txt"),
      makeFile("File.txt", "C:\\src\\File.txt"),
      makeFile("file (2).txt", "C:\\src\\file (2).txt"),
    ];
    for (const build of builders) {
      const paths = destPaths(build(files));
      expect(paths.length).toBe(3);
      assertCaseInsensitiveUnique(paths);
    }
  });

  it("G — no collision leaves filenames unchanged (no suffix)", () => {
    const files = [makeFile("alpha.txt", "C:\\src\\alpha.txt"), makeFile("beta.txt", "C:\\src\\beta.txt")];
    for (const build of builders) {
      expect(basenames(destPaths(build(files)))).toEqual(["alpha.txt", "beta.txt"]);
    }
  });

  it("H — Unicode filenames are preserved, not corrupted", () => {
    const files = [makeFile("café.jpg", "C:\\src\\café.jpg"), makeFile("naïve.png", "C:\\src\\naïve.png")];
    for (const build of builders) {
      expect(basenames(destPaths(build(files)))).toEqual(["café.jpg", "naïve.png"]);
    }
  });

  it("I — allocation is deterministic", () => {
    const files = [
      makeFile("Filters.py", "C:\\src\\Filters.py", "2023-11-23"),
      makeFile("filters.py", "C:\\src\\filters.py", "2023-11-23"),
    ];
    const a = destPaths(builders[0](files));
    const b = destPaths(builders[0](files));
    expect(a).toEqual(b);
  });

  it("J — client and server apply the same case-insensitive collision handling", () => {
    const files = [
      makeFile("Filters.py", "C:\\src\\Filters.py", "2023-11-23"),
      makeFile("filters.py", "C:\\src\\filters.py", "2023-11-23"),
      makeFile("Template.py", "C:\\src\\Template.py", "2023-11-23"),
      makeFile("template.py", "C:\\src\\template.py", "2023-11-23"),
    ];
    const client = destPaths(builders[0](files));
    const server = destPaths(builders[1](files));
    expect(client.length).toBe(4);
    expect(server.length).toBe(4);
    assertCaseInsensitiveUnique(client);
    assertCaseInsensitiveUnique(server);
    expect(basenames(client)).toEqual(basenames(server));
  });
});
