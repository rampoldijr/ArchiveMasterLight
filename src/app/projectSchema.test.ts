import { describe, expect, it } from "vitest";
import { DEFAULT_PROJECT, validateProject } from "./projectSchema";

describe("projectSchema v3", () => {
  it("migrates v2 project files to schemaVersion 3", () => {
    const migrated = validateProject({
      schemaVersion: 2,
      projectName: "My Archive",
      sourceFolders: ["C:/src"],
      destFolder: "D:/dest",
      archiveProfile: "custom",
      customSize: 25,
      customSizeUnit: "GB",
      safetyMargin: 5,
      organizeBy: "year-month-day",
      dateSource: "exif",
      dateSources: ["exif", "creation"],
      customExtensions: ["jpg"],
      rules: {
        neverSplitDay: true,
        detectDuplicates: true,
        includeExifInCatalog: true,
        generateCatalog: true,
        generateLabels: true,
        verifyAfterCopy: true,
      },
      duplicateSettings: DEFAULT_PROJECT.duplicateSettings,
    });

    expect(migrated.schemaVersion).toBe(3);
    expect(migrated.projectId.length).toBeGreaterThan(0);
    expect(migrated.version).toBe("2.3.0");
    expect(Array.isArray(migrated.generatedDiscs)).toBe(true);
    expect(Array.isArray(migrated.duplicateExceptions)).toBe(true);
    expect(Array.isArray(migrated.buildHistory)).toBe(true);
  });

  it("MB50.02-A: migrates a legacy destFolder into destinations[0]", () => {
    const migrated = validateProject({
      ...DEFAULT_PROJECT,
      schemaVersion: 3,
      projectName: "Legacy",
      destFolder: "D:/Legacy Dest",
    });
    const migratedDests = migrated.destinations ?? [];
    expect(migratedDests).toHaveLength(1);
    expect(migratedDests[0].path).toBe("D:/Legacy Dest");
    expect(migratedDests[0].order).toBe(0);
    expect(migratedDests[0].status).toBe("configured");
  });

  it("MB50.02-C: preserves an explicit destinations registry in order (no per-destination config)", () => {
    const parsed = validateProject({
      ...DEFAULT_PROJECT,
      schemaVersion: 3,
      projectName: "Multi",
      destFolder: "C:/First",
      destinations: [
        { id: "dest_a", path: "C:/First", order: 0, customSize: 25, customSizeUnit: "GB", safetyMarginPercent: 8 },
        { id: "dest_b", path: "E:/Second", order: 1 },
        { id: "dest_dup", path: "C:/First", order: 5 },
      ],
    });
    const dests = parsed.destinations ?? [];
    expect(dests).toHaveLength(2);
    expect(dests.map((d) => d.id)).toEqual(["dest_a", "dest_b"]);
    expect(dests.map((d) => d.order)).toEqual([0, 1]);
    // MB50.02-C single source of truth: a destination carries NO independent
    // Custom Size / Safety Margin configuration (legacy per-destination values
    // are dropped during normalisation).
    for (const d of dests) {
      expect("customSize" in d).toBe(false);
      expect("customSizeUnit" in d).toBe(false);
      expect("safetyMarginPercent" in d).toBe(false);
    }
    // The Archive Configuration Safety Margin remains the single configurable value.
    expect(parsed.safetyMargin).toBe(DEFAULT_PROJECT.safetyMargin);
  });

  it("MB50.02-C: a legacy per-destination Safety Margin is NOT preserved (single source of truth)", () => {
    const parsed = validateProject({
      ...DEFAULT_PROJECT,
      schemaVersion: 3,
      projectName: "Margin",
      destinations: [{ id: "x", path: "C:/D", order: 0, safetyMarginPercent: 250 }],
    });
    const d = (parsed.destinations ?? [])[0];
    expect("safetyMarginPercent" in d).toBe(false);
    expect("customSize" in d).toBe(false);
  });

  it("preserves explicit v3 persistence fields", () => {
    const parsed = validateProject({
      ...DEFAULT_PROJECT,
      schemaVersion: 3,
      version: "2.2.3",
      projectId: "project_test",
      createdAt: "2026-08-22T00:00:00.000Z",
      updatedAt: "2026-08-22T00:00:01.000Z",
      projectName: "Archive",
      sourceFolders: ["C:/src1", "C:/src2"],
      destFolder: "E:/output",
      generatedDiscs: ["DISC_001", "DISC_002"],
      duplicateExceptions: ["sha:a|sha:b"],
      duplicateDecisions: [
        {
          id: "d1",
          timestamp: "2026-08-22T00:00:02.000Z",
          action: "keep-both",
          files: ["C:/a.jpg", "C:/b.jpg"],
        },
      ],
      buildHistory: [
        {
          id: "h1",
          timestamp: "2026-08-22T00:00:03.000Z",
          event: "project-resumed",
          details: { resumedFrom: 2 },
        },
      ],
    });

    expect(parsed.projectId).toBe("project_test");
    expect(parsed.generatedDiscs).toEqual(["DISC_001", "DISC_002"]);
    expect(parsed.duplicateDecisions).toHaveLength(1);
    expect(parsed.buildHistory).toHaveLength(1);
  });

  it("defaults and persists thumbnail configuration", () => {
    expect(DEFAULT_PROJECT.generateThumbnails).toBe(true);
    expect(DEFAULT_PROJECT.thumbnailQuality).toBe(20);
    const parsed = validateProject({
      ...DEFAULT_PROJECT, schemaVersion: 3, projectName: "Thumbnail archive",
      generateThumbnails: false, thumbnailQuality: 72,
    });
    expect(parsed.generateThumbnails).toBe(false);
    expect(parsed.thumbnailQuality).toBe(72);
  });

  it("rejects thumbnail quality outside 1-100", () => {
    expect(() => validateProject({ ...DEFAULT_PROJECT, schemaVersion: 3, projectName: "Invalid", thumbnailQuality: 0 })).toThrow(/quality/i);
    expect(() => validateProject({ ...DEFAULT_PROJECT, schemaVersion: 3, projectName: "Invalid", thumbnailQuality: 101 })).toThrow(/quality/i);
  });

  it("converts canonical ArchiveMaster Project Index to valid ArchiveProjectV3", () => {
    const canonicalIndex = {
      kind: "ArchiveMaster Project Index",
      schemaVersion: 1,
      project: {
        projectId: "proj_canonical_1",
        projectName: "My Canon Archive",
        createdAt: "2026-10-05T20:00:00.000Z",
        updatedAt: "2026-10-05T20:05:00.000Z",
        lastStatePath: "D:/My Canon Archive/.archive-state.json",
      },
      discs: [{ id: "disc_1", label: "DISC_001" }, { id: "disc_2", label: "DISC_002" }],
      files: [
        { sourcePath: "C:/Photos/Vacation/pic1.jpg", sourceRelPath: "Vacation/pic1.jpg" },
        { sourcePath: "C:/Photos/Vacation/pic2.jpg", sourceRelPath: "Vacation/pic2.jpg" },
      ],
      destinations: [{ id: "dest_0", path: "D:/My Canon Archive", order: 0 }],
    };

    const converted = validateProject(canonicalIndex, "D:/My Canon Archive/My Canon Archive.archive");
    expect(converted.schemaVersion).toBe(3);
    expect(converted.projectId).toBe("proj_canonical_1");
    expect(converted.projectName).toBe("My Canon Archive");
    expect(converted.sourceFolders).toEqual(["C:/Photos"]);
    expect(converted.destFolder).toBe("D:/My Canon Archive");
    expect(converted.generatedDiscs).toEqual(["DISC_001", "DISC_002"]);
    expect(converted.lastBuildOutputPath).toBe("D:/My Canon Archive");
  });
});
