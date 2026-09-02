// MB40 — Analysis options + File Types source-lock regression.
// Contract: the page uses only existing IPC/settings; no renderer fs/PowerShell/
// shell; attribute filters rely on the main-process helper; custom extensions are
// persisted through settings.json (no second store).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const page = readFileSync(join(__dirname, "FindDuplicatesPage.tsx"), "utf8");
const attrs = readFileSync(join(__dirname, "..", "..", "..", "electron", "attributes.cjs"), "utf8");

describe("MB40 — analysis options contract", () => {
  it("exposes the new options UI (size range, date filter, ignore, file types)", () => {
    expect(page).toContain("File size range");
    expect(page).toContain("Date filter");
    expect(page).toContain("Any date");
    expect(page).toContain("Ignore");
    expect(page).toContain("Read-only");
    expect(page).toContain("System");
    expect(page).toContain("Hidden");
    expect(page).toContain("File Types");
    expect(page).toContain("All Files");
    expect(page).toContain("Custom Extensions");
  });

  it("no renderer filesystem / PowerShell / shell access introduced", () => {
    expect(page).not.toMatch(/require\(['"]fs['"]\)/);
    expect(page).not.toMatch(/node:fs/);
    expect(page).not.toMatch(/child_process/);
    expect(page).not.toMatch(/powershell/);
    expect(page).not.toMatch(/ipcRenderer/);
    expect(page).not.toMatch(/shell\./);
  });

  it("custom extensions persist through the existing settings store", () => {
    expect(page).toMatch(/readSettingsFile/);
    expect(page).toMatch(/writeSettingsFile/);
    expect(page).toMatch(/analysis:\s*\{\s*fileTypesMode/);
  });

  it("extension normalization reuses the shared extensions module", () => {
    expect(page).toMatch(/from "\.\.\/\.\.\/engine\/extensions"/);
    expect(page).toMatch(/allExtensions/);
  });

  it("attributes helper is main-process only", () => {
    expect(attrs).not.toMatch(/require\(['"]electron['"]\)/);
    expect(attrs).not.toMatch(/ipcRenderer/);
    expect(attrs).not.toMatch(/contextBridge/);
    expect(attrs).toMatch(/powershell\.exe/);
  });
});