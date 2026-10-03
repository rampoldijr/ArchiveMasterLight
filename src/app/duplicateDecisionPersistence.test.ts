import { describe, expect, it } from "vitest";
import {
  buildDuplicateExceptionKeyFromPaths,
  persistDecisionState,
  persistKeeperState,
  type DuplicateKeeperRecord,
} from "./duplicateDecisionPersistence";
import { validateProject, DEFAULT_PROJECT } from "./projectSchema";

describe("duplicateDecisionPersistence", () => {
  describe("groupKey generation", () => {
    it("builds stable groupKeys independent of path order, case, or separators", () => {
      const a = buildDuplicateExceptionKeyFromPaths(["C:\\A\\Photo.JPG", "D:\\b\\photo-2.jpg"]);
      const b = buildDuplicateExceptionKeyFromPaths(["d:/B/photo-2.jpg", "c:/a/photo.jpg"]);
      expect(a).toBe(b);
      expect(a).toBe("c:/a/photo.jpg|d:/b/photo-2.jpg");
    });

    it("handles 3+ paths deterministically", () => {
      const paths = ["Z:\\z.txt", "A:\\a.txt", "M:\\m.txt"];
      const key = buildDuplicateExceptionKeyFromPaths(paths);
      expect(key).toBe("a:/a.txt|m:/m.txt|z:/z.txt");
    });
  });

  describe("persistKeeperState", () => {
    it("inserts a new keeper record for a group", () => {
      const key = "c:/a.jpg|c:/b.jpg";
      const keepers = persistKeeperState([], {
        groupKey: key,
        keeperPath: "c:/a.jpg",
        timestamp: "2026-08-22T10:00:00.000Z",
      });
      expect(keepers).toHaveLength(1);
      expect(keepers[0]).toEqual({
        groupKey: key,
        keeperPath: "c:/a.jpg",
        timestamp: "2026-08-22T10:00:00.000Z",
      });
    });

    it("replaces existing keeper for the same groupKey without creating duplicate entries", () => {
      const key = "c:/a.jpg|c:/b.jpg";
      const initial: DuplicateKeeperRecord[] = [
        { groupKey: key, keeperPath: "c:/a.jpg", timestamp: "2026-08-22T10:00:00.000Z" },
      ];
      const updated = persistKeeperState(initial, {
        groupKey: key,
        keeperPath: "c:/b.jpg",
        timestamp: "2026-08-22T10:05:00.000Z",
      });
      expect(updated).toHaveLength(1);
      expect(updated[0].keeperPath).toBe("c:/b.jpg");
      expect(updated[0].timestamp).toBe("2026-08-22T10:05:00.000Z");
    });

    it("removes keeper record when keeperPath is null or empty", () => {
      const key = "c:/a.jpg|c:/b.jpg";
      const initial: DuplicateKeeperRecord[] = [
        { groupKey: key, keeperPath: "c:/a.jpg", timestamp: "2026-08-22T10:00:00.000Z" },
      ];
      const removed = persistKeeperState(initial, {
        groupKey: key,
        keeperPath: null,
      });
      expect(removed).toHaveLength(0);

      const removedEmpty = persistKeeperState(initial, {
        groupKey: key,
        keeperPath: "",
      });
      expect(removedEmpty).toHaveLength(0);
    });

    it("preserves records for multiple distinct groups independently", () => {
      const key1 = "c:/1.jpg|c:/2.jpg";
      const key2 = "d:/x.png|d:/y.png";
      let state = persistKeeperState([], { groupKey: key1, keeperPath: "c:/1.jpg" });
      state = persistKeeperState(state, { groupKey: key2, keeperPath: "d:/y.png" });
      expect(state).toHaveLength(2);

      // Mutate key1 only
      state = persistKeeperState(state, { groupKey: key1, keeperPath: "c:/2.jpg" });
      expect(state).toHaveLength(2);
      expect(state.find((k) => k.groupKey === key1)?.keeperPath).toBe("c:/2.jpg");
      expect(state.find((k) => k.groupKey === key2)?.keeperPath).toBe("d:/y.png");
    });

    it("safely handles empty groupKey or invalid payload", () => {
      const initial: DuplicateKeeperRecord[] = [{ groupKey: "k1", keeperPath: "c:/a.jpg", timestamp: "ts" }];
      const res = persistKeeperState(initial, { groupKey: "", keeperPath: "c:/b.jpg" });
      expect(res).toEqual(initial);
    });
  });

  describe("persistDecisionState", () => {
    it("persists keep-both decision and appends exception once", () => {
      const key = buildDuplicateExceptionKeyFromPaths(["c:/a.jpg", "c:/b.jpg"]);
      const first = persistDecisionState([], [], {
        action: "keep-both",
        files: ["c:/a.jpg", "c:/b.jpg"],
        exceptionKey: key,
        id: "d1",
        timestamp: "2026-08-22T00:00:00.000Z",
      });
      expect(first.decisions).toHaveLength(1);
      expect(first.decisions[0].action).toBe("keep-both");
      expect(first.exceptions).toEqual([key]);

      const second = persistDecisionState(first.decisions, first.exceptions, {
        action: "keep-both",
        files: ["c:/a.jpg", "c:/b.jpg"],
        exceptionKey: key,
        id: "d2",
        timestamp: "2026-08-22T00:00:01.000Z",
      });
      expect(second.decisions).toHaveLength(2);
      expect(second.exceptions).toEqual([key]);
    });

    it("persists skip decision without creating exceptions", () => {
      const state = persistDecisionState([], [], {
        action: "skipped",
        files: ["c:/x.mp4", "c:/y.mp4"],
        id: "d3",
        timestamp: "2026-08-22T00:00:02.000Z",
      });
      expect(state.decisions).toHaveLength(1);
      expect(state.decisions[0].action).toBe("skipped");
      expect(state.exceptions).toHaveLength(0);
    });

    it("persists kept audit decision without creating exceptions", () => {
      const state = persistDecisionState([], [], {
        action: "kept",
        files: ["c:/keeper.jpg", "c:/candidate.jpg"],
        id: "d4",
        timestamp: "2026-08-22T00:00:03.000Z",
      });
      expect(state.decisions).toHaveLength(1);
      expect(state.decisions[0].action).toBe("kept");
      expect(state.decisions[0].files).toEqual(["c:/keeper.jpg", "c:/candidate.jpg"]);
      expect(state.exceptions).toHaveLength(0);
    });

    it("enforces rolling 1,000-entry audit cap on decisions", () => {
      const decisions = Array.from({ length: 999 }, (_, i) => ({
        id: `d_${i}`,
        timestamp: new Date().toISOString(),
        action: "skipped" as const,
        files: [`c:/file_${i}.txt`],
      }));

      const step1 = persistDecisionState(decisions, [], {
        action: "kept",
        files: ["c:/k.txt"],
      });
      expect(step1.decisions).toHaveLength(1000);

      const step2 = persistDecisionState(step1.decisions, [], {
        action: "kept",
        files: ["c:/k2.txt"],
      });
      expect(step2.decisions).toHaveLength(1000);
      expect(step2.decisions[0].id).toBe("d_1"); // d_0 rolled off
      expect(step2.decisions[999].files).toEqual(["c:/k2.txt"]);
    });
  });

  describe("Schema backward compatibility & validation", () => {
    it("validates and preserves duplicateKeepers in project schema", () => {
      const rawProject = {
        ...DEFAULT_PROJECT,
        projectName: "Test Project",
        duplicateKeepers: [
          { groupKey: "c:/a.jpg|c:/b.jpg", keeperPath: "c:/a.jpg", timestamp: "2026-08-22T10:00:00.000Z" },
        ],
      };

      const validated = validateProject(rawProject);
      expect(validated.duplicateKeepers).toHaveLength(1);
      expect(validated.duplicateKeepers?.[0]).toEqual({
        groupKey: "c:/a.jpg|c:/b.jpg",
        keeperPath: "c:/a.jpg",
        timestamp: "2026-08-22T10:00:00.000Z",
      });
    });

    it("backward-compatible with legacy projects missing duplicateKeepers", () => {
      const legacyProject = {
        schemaVersion: 3,
        projectName: "Legacy Project",
        sourceFolders: ["C:\\Photos"],
        destFolder: "D:\\Archive",
        archiveProfile: "custom",
        customSize: 25,
        customSizeUnit: "GB",
        safetyMargin: 5,
        organizeBy: "year-month-day",
        dateSource: "exif",
        dateSources: ["exif"],
        rules: DEFAULT_PROJECT.rules,
        duplicateSettings: DEFAULT_PROJECT.duplicateSettings,
      };

      const validated = validateProject(legacyProject);
      expect(validated.duplicateKeepers).toEqual([]);
    });

    it("filters out malformed duplicateKeeper entries during validation", () => {
      const projectWithMalformed = {
        ...DEFAULT_PROJECT,
        projectName: "Test Project",
        duplicateKeepers: [
          { groupKey: "valid-key", keeperPath: "c:/valid.jpg", timestamp: "ts" },
          { groupKey: "", keeperPath: "c:/missing-key.jpg" },
          { groupKey: "no-path", keeperPath: "" },
          null,
          "invalid string entry",
        ],
      };

      const validated = validateProject(projectWithMalformed);
      expect(validated.duplicateKeepers).toHaveLength(1);
      expect(validated.duplicateKeepers?.[0].groupKey).toBe("valid-key");
    });
  });
});
