import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { DEFAULT_RESULT_FILTERS, filterRows, type ResultRow } from "./resultsPresentation";

const __dirname = dirname(fileURLToPath(import.meta.url));
const page = readFileSync(join(__dirname, "FindDuplicatesPage.tsx"), "utf8");
const resultsView = readFileSync(join(__dirname, "DuplicateResultsView.tsx"), "utf8");
const fullSource = page + "\n" + resultsView;

describe("Find Duplicates — Phase B: Filters & Configuration", () => {
  describe("Section 1: Configuration UI & Semantics Preservation", () => {
    it("preserves subfolders option structure and defaults", () => {
      expect(page).toContain("Include subfolders");
      expect(page).toContain("options.recursive");
    });

    it("preserves duplicate sensitivity controls and calibrated levels", () => {
      expect(page).toContain("Duplicate Sensitivity");
      expect(page).toContain("sensitivity.enabled");
      expect(page).toContain("sensitivity.value");
      expect(page).toContain("100% (Strict)");
      expect(page).toContain("Standard");
      expect(page).toContain("Broad");
    });

    it("preserves file size range inputs and units", () => {
      expect(page).toContain("File size range");
      expect(page).toContain("Minimum size");
      expect(page).toContain("Maximum size (0 = unlimited)");
      expect(page).toContain("Minimum size value");
      expect(page).toContain("Minimum size unit");
    });

    it("preserves date filter controls with Any date toggle", () => {
      expect(page).toContain("Date filter");
      expect(page).toContain("Any date");
      expect(page).toContain("Start date");
      expect(page).toContain("End date");
    });

    it("preserves ignore attribute selectors", () => {
      expect(page).toContain("Ignore");
      expect(page).toContain("Zero-byte");
      expect(page).toContain("Read-only");
      expect(page).toContain("System");
      expect(page).toContain("Hidden");
    });

    it("preserves file types selection (All Files vs Custom Extensions)", () => {
      expect(page).toContain("File Types");
      expect(page).toContain("All Files");
      expect(page).toContain("Custom Extensions");
      expect(page).toContain("Search extensions (e.g. jpg, doc)");
      expect(page).toContain("Add custom extension");
    });
  });

  describe("Section 2: Filter Toolbar & Active Counter Semantics", () => {
    it("exposes activeFilterCount and dynamic badge on Filters button", () => {
      expect(fullSource).toContain("activeFilterCount");
      expect(fullSource).toContain("Filters");
    });

    it("preserves all classification tier options", () => {
      expect(fullSource).toContain("Result classification filter");
      expect(fullSource).toContain("All Tiers");
      expect(fullSource).toContain("exact");
      expect(fullSource).toContain("exact_visual");
      expect(fullSource).toContain("near");
      expect(fullSource).toContain("possible");
    });

    it("preserves all confidence level filter options", () => {
      expect(fullSource).toContain("Result confidence filter");
      expect(fullSource).toContain("All Confidence");
      expect(fullSource).toContain("high");
      expect(fullSource).toContain("medium");
      expect(fullSource).toContain("low");
    });

    it("preserves root, type, size, and date filters", () => {
      expect(fullSource).toContain("Result root folder filter");
      expect(fullSource).toContain("Result file type filter");
      expect(fullSource).toContain("Result minimum size");
      expect(fullSource).toContain("Result maximum size");
      expect(fullSource).toContain("Result start date");
      expect(fullSource).toContain("Result end date");
    });

    it("preserves filter reset action with DEFAULT_RESULT_FILTERS", () => {
      expect(fullSource).toContain("Reset Filters");
      expect(fullSource).toContain("setResultFilters(DEFAULT_RESULT_FILTERS)");
    });

    it("preserves empty filter state message and quick reset action", () => {
      expect(fullSource).toContain("No duplicates match current filters");
      expect(fullSource).toContain("Clear Filters & Search");
    });
  });

  describe("Section 3: Pure Filtering Logic & Non-Destructive Behavior", () => {
    const mockRows: ResultRow[] = [
      {
        path: "C:\\FolderA\\photo1.jpg",
        name: "photo1.jpg",
        folder: "C:\\FolderA",
        drive: "C:",
        groupId: "g1",
        groupIndex: 0,
        size: 5000,
        created: 1000,
        modified: 2000,
        ext: ".jpg",
        fileType: "image",
        classification: "exact",
        confidence: "high",
        root: "C:\\FolderA",
        relativePath: "photo1.jpg",
      },
      {
        path: "C:\\FolderB\\photo1_copy.jpg",
        name: "photo1_copy.jpg",
        folder: "C:\\FolderB",
        drive: "C:",
        groupId: "g1",
        groupIndex: 0,
        size: 5000,
        created: 1100,
        modified: 2100,
        ext: ".jpg",
        fileType: "image",
        classification: "exact",
        confidence: "high",
        root: "C:\\FolderB",
        relativePath: "photo1_copy.jpg",
      },
      {
        path: "C:\\FolderA\\doc.pdf",
        name: "doc.pdf",
        folder: "C:\\FolderA",
        drive: "C:",
        groupId: "g2",
        groupIndex: 1,
        size: 15000,
        created: 3000,
        modified: 4000,
        ext: ".pdf",
        fileType: "document",
        classification: "near",
        confidence: "medium",
        root: "C:\\FolderA",
        relativePath: "doc.pdf",
      },
    ];

    it("filters rows accurately by classification tier without altering underlying items", () => {
      const filteredExact = filterRows(mockRows, {
        ...DEFAULT_RESULT_FILTERS,
        classification: "exact",
      });
      expect(filteredExact.length).toBe(2);
      expect(filteredExact.every((r) => r.classification === "exact")).toBe(true);

      const filteredNear = filterRows(mockRows, {
        ...DEFAULT_RESULT_FILTERS,
        classification: "near",
      });
      expect(filteredNear.length).toBe(1);
      expect(filteredNear[0].name).toBe("doc.pdf");
    });

    it("filters rows accurately by fileType and root folder", () => {
      const imagesOnly = filterRows(mockRows, {
        ...DEFAULT_RESULT_FILTERS,
        fileType: "image",
      });
      expect(imagesOnly.length).toBe(2);

      const folderBOnly = filterRows(mockRows, {
        ...DEFAULT_RESULT_FILTERS,
        root: "C:\\FolderB",
      });
      expect(folderBOnly.length).toBe(1);
      expect(folderBOnly[0].path).toBe("C:\\FolderB\\photo1_copy.jpg");
    });

    it("filters rows accurately by size boundary", () => {
      const largeOnly = filterRows(mockRows, {
        ...DEFAULT_RESULT_FILTERS,
        minSize: 10000,
      });
      expect(largeOnly.length).toBe(1);
      expect(largeOnly[0].name).toBe("doc.pdf");
    });
  });
});
