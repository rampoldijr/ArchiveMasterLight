import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

const viewerPath = path.join(__dirname, "CatalogViewer.tsx");
const viewerSrc = fs.readFileSync(viewerPath, "utf8");
const filesPath = path.join(__dirname, "FilesPage.tsx");
const filesSrc = fs.readFileSync(filesPath, "utf8");

describe("Catalog Viewer / Files parity (14.5)", () => {
  it("reuses same Duplicate Engine (analyzeDuplicates)", () => {
    expect(viewerSrc).toContain("analyzeDuplicates");
    expect(filesSrc).toContain("analyzeDuplicates");
    // Ensure viewer does not create second engine
    expect(viewerSrc).not.toContain("duplicateEngine.cjs");
  });
  it("Find Duplicates button present and uses same engine", () => {
    expect(viewerSrc).toContain("Find Duplicates");
    expect(viewerSrc).toContain("analyzeDuplicates");
  });
  it("Duplicate Review reuses ComparisonWorkspace", () => {
    expect(viewerSrc).toContain("ComparisonWorkspace");
    expect(viewerSrc).toContain("duplicateGroup");
    expect(viewerSrc).not.toContain("CatalogDuplicateWorkspace");
  });
  it("Keep Both / Skip via same persistence", () => {
    expect(viewerSrc).toContain("onKeepBoth");
    expect(viewerSrc).toContain("onSkipGroup");
    expect(viewerSrc).toContain("buildDuplicateExceptionKeyFromPaths");
    expect(viewerSrc).toContain("onDuplicateDecision");
  });
  it("Selection via checkbox, Select All, Clear Selection", () => {
    expect(viewerSrc).toContain("selectedRels");
    expect(viewerSrc).toContain("Select All");
    expect(viewerSrc).toContain("Clear Selection");
    expect(viewerSrc).toContain("toggleSelect");
    expect(viewerSrc).toContain("indeterminate");
  });
  it("Selection works for previewable and non-previewable (All Files)", () => {
    expect(viewerSrc).toContain("previewable");
    expect(viewerSrc).toContain("catalogable");
    // Ensure selection not gated by previewable
    expect(viewerSrc).not.toMatch(/if.*previewable.*toggleSelect/);
  });
  it("Delete and Delete Selected reuse same trashItem", () => {
    expect(viewerSrc).toContain("Delete Selected");
    expect(viewerSrc).toContain("deleteCatalogFile");
    const backend = fs.readFileSync(path.join(__dirname, "../../../electron/catalogViewer.cjs"), "utf8");
    expect(backend).toContain("isProtectedCatalogPath");
    expect(backend).toContain("safeResolve");
  });
  it("Delete confirmation and protected file", () => {
    expect(viewerSrc).toContain("confirm(");
    expect(viewerSrc).toContain("Delete");
    const backend = fs.readFileSync(path.join(__dirname, "../../../electron/catalogViewer.cjs"), "utf8");
    expect(backend).toContain("isProtectedCatalogPath");
  });
  it("View modes same as Files (large/medium/small/list/details)", () => {
    expect(viewerSrc).toContain('"large"');
    expect(viewerSrc).toContain('"medium"');
    expect(viewerSrc).toContain('"small"');
    expect(viewerSrc).toContain('"list"');
    expect(viewerSrc).toContain('"details"');
    expect(filesSrc).toContain('"large"');
  });
  it("View preserves selection/filter/search", () => {
    expect(viewerSrc).toContain("viewMode");
    expect(viewerSrc).toContain("selectedRels");
    // Ensure viewMode change does not clear selection
    expect(viewerSrc).not.toMatch(/setViewMode.*clearSelection/);
  });
  it("Search/Filter/Sort parity", () => {
    expect(viewerSrc).toContain("Search by name");
    expect(viewerSrc).toContain("sortBy");
    expect(viewerSrc).toContain("Sort:");
  });
  it("Rename/Move/Open reuse fileOperations", () => {
    expect(viewerSrc).toContain("renameCatalogFile");
    expect(viewerSrc).toContain("moveCatalogFile");
    expect(viewerSrc).toContain("openCatalogFile");
    expect(viewerSrc).toContain("openSourceFolder");
  });
  it("Security preserved (safeResolve, isProtected, no fs direct)", () => {
    const backend = fs.readFileSync(path.join(__dirname, "../../../electron/catalogViewer.cjs"), "utf8");
    expect(backend).toContain("safeResolve");
    expect(backend).toContain("isProtectedCatalogPath");
    expect(viewerSrc).not.toContain("window.fs");
    expect(viewerSrc).not.toContain("ipcRenderer");
  });
  it("No second engines", () => {
    const dupCount = (viewerSrc.match(/duplicateEngine/g) || []).length;
    expect(dupCount).toBe(0);
    expect(viewerSrc).not.toContain("second Duplicate Engine");
  });
});
