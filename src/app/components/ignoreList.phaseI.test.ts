import { describe, expect, it } from "vitest";
// @ts-expect-error cjs import
import { normalizeKey, dedupe, addEntries, toLookup } from "../../../electron/ignoreList.cjs";
import { buildRows, filterRows, DEFAULT_RESULT_FILTERS, type PresentationGroup } from "./resultsPresentation";
import fs from "fs";
import path from "path";
import os from "os";

describe("Phase I — Ignore List Management & Persistence", () => {
  const tempDir = path.join(os.tmpdir(), "archivemaster-phasei-test-" + Date.now());

  it("1: normalizes and dedupes Windows and POSIX paths case-insensitively", () => {
    const p1 = "C:\\Users\\User\\Documents\\file.txt";
    const p2 = "c:/users/user/documents/file.txt";
    expect(normalizeKey(p1)).toBe(normalizeKey(p2));

    const list = [p1, p2, "D:\\Other\\doc.pdf"];
    const deduped = dedupe(list);
    expect(deduped).toHaveLength(2);
  });

  it("2: persists ignore entries to settings file accurately", async () => {
    fs.mkdirSync(tempDir, { recursive: true });
    const settingsFile = path.join(tempDir, "settings.json");
    fs.writeFileSync(settingsFile, JSON.stringify({ ignoreList: [] }, null, 2));

    const addRes = await addEntries(settingsFile, ["C:/test/file1.txt", "C:/test/file2.txt"]);
    expect(addRes.ok).toBe(true);
    expect(addRes.added).toHaveLength(2);
    expect(addRes.changed).toBe(true);

    const saved = JSON.parse(fs.readFileSync(settingsFile, "utf-8"));
    expect(saved.ignoreList).toHaveLength(2);
  });

  it("3: creates efficient Set lookup table for scan engine filtering", () => {
    const list = ["C:\\Folder\\file1.txt", "C:\\Folder\\file2.txt"];
    const lookup = toLookup(list);
    expect(lookup.has(normalizeKey("c:/folder/file1.txt"))).toBe(true);
    expect(lookup.has(normalizeKey("c:/folder/other.txt"))).toBe(false);
  });

  it("4: filters ignored items from duplicate presentation results view when quick filter is ignored", () => {
    const groups: PresentationGroup[] = [
      {
        id: "g1",
        type: "exact",
        classification: "exact",
        totalSize: 200,
        potentialSavings: 100,
        files: [
          { path: "C:/a.txt", name: "a.txt", size: 100 },
          { path: "C:/b.txt", name: "b.txt", size: 100 },
        ],
      },
      {
        id: "g2",
        type: "exact",
        classification: "exact",
        totalSize: 400,
        potentialSavings: 200,
        files: [
          { path: "C:/ignore_me.txt", name: "ignore_me.txt", size: 200 },
          { path: "C:/c.txt", name: "c.txt", size: 200 },
        ],
      },
    ];

    const rows = buildRows(groups);
    const ignored = new Set(["c:/ignore_me.txt", "c:\\ignore_me.txt"]);
    const filtered = filterRows(rows, { ...DEFAULT_RESULT_FILTERS, quick: "ignored", ignoredPaths: ignored });

    // Only the row for ignore_me.txt should be returned
    expect(filtered.length).toBe(1);
    expect(filtered[0].path).toBe("C:/ignore_me.txt");
  });
});
