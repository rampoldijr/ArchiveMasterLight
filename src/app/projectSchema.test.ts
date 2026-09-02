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
});
