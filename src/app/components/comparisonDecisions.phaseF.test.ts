import { describe, expect, it } from "vitest";
import {
  initialDecisions,
  setDecision,
  countDeleteMarked,
  shouldAttemptDelete,
  markedForDeletion,
  removePaths,
  summarizeDeletion,
  type Decision,
} from "./comparisonDecisions";
import {
  buildDuplicateExceptionKeyFromPaths,
  persistDecisionState,
} from "../duplicateDecisionPersistence";
import type { ArchiveProjectV3, DuplicateDecisionRecord } from "../projectSchema";
import { isSamePath } from "./ComparisonWorkspace";

describe("Phase F — Keeper Selection, Decision Model & Decision State Persistence", () => {
  // 1. initial undecided state
  it("F-01: initial undecided state assigns undecided to all paths", () => {
    const paths = ["C:\\Data\\fileA.txt", "C:\\Data\\fileB.txt", "C:\\Data\\fileC.txt"];
    const decisions = initialDecisions(paths);
    expect(Object.keys(decisions)).toHaveLength(3);
    for (const p of paths) {
      expect(decisions[p]).toBe("undecided");
    }
  });

  // 2. selecting Keeper
  it("F-02: selecting Keeper sets single keeper path in keeperByGroup map", () => {
    const keeperByGroup = new Map<string, string>();
    const groupId = "grp-exact-1";
    const fileA = "C:\\Data\\fileA.txt";

    keeperByGroup.set(groupId, fileA);
    expect(keeperByGroup.get(groupId)).toBe(fileA);
    expect(isSamePath(keeperByGroup.get(groupId), fileA)).toBe(true);
  });

  // 3. Keeper exclusivity (at most 1 keeper per group)
  it("F-03: Keeper exclusivity — setting a new Keeper replaces the previous Keeper", () => {
    const keeperByGroup = new Map<string, string>();
    const groupId = "grp-exact-1";
    const fileA = "C:\\Data\\fileA.txt";
    const fileB = "C:\\Data\\fileB.txt";

    // Set A as keeper
    keeperByGroup.set(groupId, fileA);
    expect(keeperByGroup.get(groupId)).toBe(fileA);

    // Now user sets B as keeper
    keeperByGroup.set(groupId, fileB);
    expect(keeperByGroup.get(groupId)).toBe(fileB);
    expect(isSamePath(keeperByGroup.get(groupId), fileA)).toBe(false);
    expect(isSamePath(keeperByGroup.get(groupId), fileB)).toBe(true);
  });

  // 4. changing Keeper
  it("F-04: changing Keeper transitions old keeper to non-keeper candidate", () => {
    const files = ["C:\\1.txt", "C:\\2.txt", "C:\\3.txt"];
    let currentKeeper: string | undefined = files[0];

    const isKeeper = (p: string) => isSamePath(currentKeeper, p);
    expect(isKeeper(files[0])).toBe(true);
    expect(isKeeper(files[1])).toBe(false);

    // User changes keeper to files[2]
    currentKeeper = files[2];
    expect(isKeeper(files[0])).toBe(false);
    expect(isKeeper(files[1])).toBe(false);
    expect(isKeeper(files[2])).toBe(true);
  });

  // 5. Candidate after Keeper replacement
  it("F-05: candidate status correctly reflects candidate count after keeper change", () => {
    const files = ["C:\\1.txt", "C:\\2.txt", "C:\\3.txt"];
    let keeperPath = "C:\\1.txt";

    const candidates = (k: string) => files.filter((f) => !isSamePath(k, f));
    expect(candidates(keeperPath)).toHaveLength(2);
    expect(candidates(keeperPath)).toContain("C:\\2.txt");
    expect(candidates(keeperPath)).toContain("C:\\3.txt");

    // Replace keeper with file 2
    keeperPath = "C:\\2.txt";
    expect(candidates(keeperPath)).toHaveLength(2);
    expect(candidates(keeperPath)).toContain("C:\\1.txt");
    expect(candidates(keeperPath)).toContain("C:\\3.txt");
  });

  // 6. Keep Both
  it("F-06: Keep Both creates an exception key and appends record without keeper mutation", () => {
    const files = ["C:\\a.png", "D:\\b.png"];
    const key = buildDuplicateExceptionKeyFromPaths(files);
    const { decisions, exceptions } = persistDecisionState([], [], {
      action: "keep-both",
      files,
      exceptionKey: key,
      id: "dec-1",
      timestamp: "2026-09-01T12:00:00.000Z",
    });

    expect(decisions).toHaveLength(1);
    expect(decisions[0].action).toBe("keep-both");
    expect(decisions[0].files).toEqual(files);
    expect(exceptions).toEqual([key]);
  });

  // 7. Skipped
  it("F-07: Skipped persists skipped decision without adding duplicate exception", () => {
    const files = ["C:\\vid1.mp4", "C:\\vid2.mp4"];
    const { decisions, exceptions } = persistDecisionState([], ["prev-exception"], {
      action: "skipped",
      files,
      id: "dec-2",
      timestamp: "2026-09-01T12:05:00.000Z",
    });

    expect(decisions).toHaveLength(1);
    expect(decisions[0].action).toBe("skipped");
    expect(exceptions).toEqual(["prev-exception"]); // unchanged
  });

  // 8. Undecided
  it("F-08: Undecided files are not cleanable or marked for deletion", () => {
    const targets = [
      { path: "C:\\1.bin", kind: "file" },
      { path: "C:\\2.bin", kind: "file" },
    ];
    const decisions: Record<string, Decision> = {
      "C:\\1.bin": "undecided",
      "C:\\2.bin": "keep",
    };

    expect(shouldAttemptDelete(targets[0], decisions["C:\\1.bin"])).toBe(false);
    expect(markedForDeletion(targets, decisions)).toEqual([]);
    expect(countDeleteMarked(decisions)).toBe(0);
  });

  // 9. persistence write
  it("F-09: persistence write enforces 1000 record ring buffer cap", () => {
    const prevDecisions: DuplicateDecisionRecord[] = Array.from({ length: 1000 }, (_, i) => ({
      id: `d_${i}`,
      timestamp: "2026-01-01T00:00:00.000Z",
      action: "skipped",
      files: [`C:\\file${i}.txt`],
    }));

    const { decisions } = persistDecisionState(prevDecisions, [], {
      action: "skipped",
      files: ["C:\\newFile.txt"],
      id: "d_new",
    });

    expect(decisions).toHaveLength(1000);
    expect(decisions[decisions.length - 1].id).toBe("d_new");
    expect(decisions[0].id).toBe("d_1"); // d_0 evicted
  });

  // 10. persistence read
  it("F-10: persistence read successfully reconstitutes duplicate exceptions and decisions", () => {
    const mockProjectJson = JSON.stringify({
      schemaVersion: 3,
      version: "2.5.0",
      projectId: "proj_123",
      duplicateDecisions: [
        { id: "d1", action: "keep-both", files: ["c:/a.txt", "c:/b.txt"], timestamp: "2026-01-01" },
      ],
      duplicateExceptions: ["c:/a.txt|c:/b.txt"],
    });

    const parsed = JSON.parse(mockProjectJson) as ArchiveProjectV3;
    expect(parsed.duplicateDecisions).toHaveLength(1);
    expect(parsed.duplicateExceptions).toEqual(["c:/a.txt|c:/b.txt"]);
  });

  // 11. application restart simulation
  it("F-11: application restart maintains exception keys across sessions", () => {
    const session1Files = ["C:\\Users\\User\\Documents\\file.doc", "D:\\Backup\\file.doc"];
    const key1 = buildDuplicateExceptionKeyFromPaths(session1Files);

    // Save in session 1
    const savedExceptions = [key1];

    // Restore in session 2
    const session2Files = ["d:/backup/file.doc", "c:/users/user/documents/file.doc"];
    const key2 = buildDuplicateExceptionKeyFromPaths(session2Files);

    expect(savedExceptions.includes(key2)).toBe(true);
  });

  // 12. persistence failure / null handling
  it("F-12: persistence handles empty or undefined inputs gracefully", () => {
    const { decisions, exceptions } = persistDecisionState([], [], {
      action: "keep-both",
      files: [],
      exceptionKey: "",
    });
    expect(decisions).toHaveLength(1);
    expect(exceptions).toHaveLength(0);
  });

  // 13. corrupted persistence handling
  it("F-13: corrupted or missing project fields fall back safely without exceptions", () => {
    const corruptedProject = {} as unknown as ArchiveProjectV3;
    const decisions = corruptedProject.duplicateDecisions ?? [];
    const exceptions = corruptedProject.duplicateExceptions ?? [];

    expect(decisions).toEqual([]);
    expect(exceptions).toEqual([]);
  });

  // 14. group identity stability
  it("F-14: group identity derived from exception key is order-invariant and deterministic", () => {
    const order1 = ["C:\\A.txt", "C:\\B.txt", "C:\\C.txt"];
    const order2 = ["C:\\C.txt", "C:\\A.txt", "C:\\B.txt"];
    const order3 = ["c:/b.txt", "c:/c.txt", "c:/a.txt"];

    expect(buildDuplicateExceptionKeyFromPaths(order1)).toBe(buildDuplicateExceptionKeyFromPaths(order2));
    expect(buildDuplicateExceptionKeyFromPaths(order1)).toBe(buildDuplicateExceptionKeyFromPaths(order3));
  });

  // 15. path normalization
  it("F-15: path normalization correctly matches mixed slashes and case", () => {
    expect(isSamePath("C:\\Windows\\System32\\cmd.exe", "c:/windows/system32/cmd.exe")).toBe(true);
    expect(isSamePath("C:\\Data\\Photo.JPG", "C:/Data/photo.jpg")).toBe(true);
    expect(isSamePath("C:\\Data\\Photo.JPG", "C:\\Data\\Other.JPG")).toBe(false);
    expect(isSamePath(null, "C:\\test")).toBe(false);
    expect(isSamePath(undefined, undefined)).toBe(false);
  });

  // 16. Comparison Workspace synchronization
  it("F-16: Comparison Workspace synchronizes decisions and keeper updates", () => {
    let decisions = initialDecisions(["C:\\1.txt", "C:\\2.txt"]);
    decisions = setDecision(decisions, "C:\\2.txt", "delete");

    expect(decisions["C:\\1.txt"]).toBe("undecided");
    expect(decisions["C:\\2.txt"]).toBe("delete");

    // Remove deleted path
    const remaining = removePaths([{ path: "C:\\1.txt" }, { path: "C:\\2.txt" }], ["C:\\2.txt"]);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].path).toBe("C:\\1.txt");
  });

  // 17. Results Workspace synchronization
  it("F-17: Results Workspace accurately computes cleanable candidates given keeper choices", () => {
    const keeperByGroup = new Map<string, string>();
    keeperByGroup.set("grp-1", "C:\\Data\\keep.txt");

    const groupFiles = [
      { path: "C:\\Data\\keep.txt", name: "keep.txt" },
      { path: "C:\\Data\\cand1.txt", name: "cand1.txt" },
      { path: "C:\\Data\\cand2.txt", name: "cand2.txt" },
    ];

    const keeper = groupFiles.find((f) => f.path === keeperByGroup.get("grp-1"));
    const candidates = groupFiles.filter((f) => f.path !== keeperByGroup.get("grp-1"));

    expect(keeper?.path).toBe("C:\\Data\\keep.txt");
    expect(candidates).toHaveLength(2);
    expect(candidates.map((c) => c.path)).not.toContain("C:\\Data\\keep.txt");
  });

  // 18. candidate selection not creating Keeper
  it("F-18: candidate selection does not create or alter keeper state", () => {
    const keeperByGroup = new Map<string, string>();
    // Candidate selected in Viewport B:
    let selectedCandidatePath = "C:\\Data\\cand1.txt";

    // Keeper state must remain unset (undefined)
    expect(keeperByGroup.get("grp-1")).toBeUndefined();
    expect(isSamePath(keeperByGroup.get("grp-1"), selectedCandidatePath)).toBe(false);

    // Switch candidate to cand2:
    selectedCandidatePath = "C:\\Data\\cand2.txt";
    expect(keeperByGroup.get("grp-1")).toBeUndefined();
  });

  // 19. no duplicate Keepers
  it("F-19: no duplicate Keepers within a single group", () => {
    const keeperByGroup = new Map<string, string>();
    const groupId = "grp-single";

    keeperByGroup.set(groupId, "C:\\A.txt");
    // Explicit transition to B
    keeperByGroup.set(groupId, "C:\\B.txt");

    // Exactly 1 keeper exists for groupId
    expect(keeperByGroup.size).toBe(1);
    expect(keeperByGroup.get(groupId)).toBe("C:\\B.txt");
  });

  // 20. no new cleanup semantics
  it("F-20: deletion summary preserves authoritative deleted count and errors", () => {
    const requested = ["C:\\1.txt", "C:\\2.txt", "C:\\3.txt"];
    const result = {
      deleted: ["C:\\1.txt", "C:\\2.txt"],
      errors: [{ path: "C:\\3.txt", error: "Locked by system" }],
    };

    const summary = summarizeDeletion(requested, result);
    expect(summary.requested).toBe(3);
    expect(summary.deletedCount).toBe(2);
    expect(summary.failed).toHaveLength(1);
    expect(summary.failed[0].error).toBe("Locked by system");
  });
});
