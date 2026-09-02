// MB39 — Find Duplicates "Folders to analyse" (This PC / Devices and drives) regression.
// Source-level contract: the page must use the existing main-authoritative
// getLocations() IPC for drive discovery, add drive roots to the SAME analysis
// roots array as folders, and must NOT introduce renderer filesystem access.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dirname, "FindDuplicatesPage.tsx"), "utf8");

describe("Find Duplicates — MB39 folders-to-analyse contract", () => {
  it("renders This PC / Devices and drives", () => {
    expect(src).toContain("This PC");
    expect(src).toContain("Devices and drives");
  });

  it("discovers drives through the existing getLocations IPC (no renderer fs)", () => {
    expect(src).toMatch(/getLocations\?:/);
    expect(src).toMatch(/api\.getLocations/);
    expect(src).not.toMatch(/require\(['"]fs['"]\)/);
    expect(src).not.toMatch(/ipcRenderer/);
    expect(src).not.toMatch(/node:fs/);
  });

  it("adds drive roots to the same analysis-roots model as folders", () => {
    expect(src).toContain("toggleDrive");
    expect(src).toContain("isDriveSelected");
    expect(src).toMatch(/setFolders\(\(prev\) =>/);
  });

  it("exposes accessible per-drive checkboxes", () => {
    expect(src).toMatch(/aria-label=\{`Select drive \$\{v\.name\}`\}/);
  });

  it("keeps the existing Add folder flow", () => {
    expect(src).toMatch(/openDirectoriesDialog/);
    expect(src).toContain("Add folder");
  });
});