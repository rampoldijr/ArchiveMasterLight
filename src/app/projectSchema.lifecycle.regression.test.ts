// 14.7 — PROJECT SCHEMA LIFECYCLE REGRESSION (unit layer)
// Covers: new-project defaults (ON/20), reopen persistence, rejection paths.
// UI-level save/reopen is covered by the Electron E2E suites.
import { describe, expect, it } from "vitest";
import { DEFAULT_PROJECT, validateProject } from "./projectSchema";

const base = () => ({
  ...DEFAULT_PROJECT,
  schemaVersion: 3,
  projectName: "Lifecycle",
  sourceFolders: ["C:/src"],
  destFolder: "D:/dest",
});

describe("14.7 projectSchema lifecycle", () => {
  it("new project defaults: thumbnails ON, quality 20", () => {
    expect(DEFAULT_PROJECT.generateThumbnails).toBe(true);
    expect(DEFAULT_PROJECT.thumbnailQuality).toBe(20);
    const fresh = validateProject(base()); // schema requires a non-empty name
    expect(fresh.generateThumbnails).toBe(true);
    expect(fresh.thumbnailQuality).toBe(20);
  });

  it("reopen roundtrip preserves saved thumbnail config (never resets to defaults)", () => {
    for (const q of [1, 70, 100]) {
      const saved = validateProject({ ...base(), generateThumbnails: false, thumbnailQuality: q });
      // simulate persist→reload through the same validator used on open
      const reopened = validateProject(JSON.parse(JSON.stringify(saved)));
      expect(reopened.thumbnailQuality).toBe(q);
      expect(reopened.generateThumbnails).toBe(false);
    }
    // a project saved at legacy 90 keeps its 90 (no silent migration to 20)
    const legacy = validateProject({ ...base(), thumbnailQuality: 90 });
    expect(validateProject(JSON.parse(JSON.stringify(legacy))).thumbnailQuality).toBe(90);
  });

  it("v2 migration without quality falls back to the CURRENT default (20)", () => {
    const migrated = validateProject({
      schemaVersion: 2,
      projectName: "Old",
      sourceFolders: ["C:/s"],
      destFolder: "D:/d",
      organizeBy: "year-month-day",
      dateSource: "exif",
    });
    expect(migrated.schemaVersion).toBe(3);
    expect(migrated.thumbnailQuality).toBe(20);
  });

  it("rejects quality outside 1-100 and non-integers", () => {
    expect(() => validateProject({ ...base(), thumbnailQuality: 0 })).toThrow(/quality/i);
    expect(() => validateProject({ ...base(), thumbnailQuality: 101 })).toThrow(/quality/i);
    expect(() => validateProject({ ...base(), thumbnailQuality: 12.5 })).toThrow(/quality/i);
  });

  it("unknown schemaVersion → clean unsupported-schema error (no crash text)", () => {
    expect(() => validateProject({ schemaVersion: 99, projectName: "X" }))
      .toThrow(/Unsupported project schema version/);
  });

  it("non-object payload → explicit invalid-object error", () => {
    expect(() => validateProject("garbage" as unknown as Record<string, unknown>))
      .toThrow(/not a valid object|Invalid/i);
  });

  it("invalid JSON shape (array) is rejected as a project", () => {
    expect(() => validateProject([1, 2, 3] as unknown as Record<string, unknown>))
      .toThrow();
  });
});
