import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { formatBytes } from "../../../engine";

const __dirname = dirname(fileURLToPath(import.meta.url));
const buildDashboardContent = readFileSync(join(__dirname, "WorkspaceBuildDashboard.tsx"), "utf8");
const reviewViewContent = readFileSync(join(__dirname, "WorkspaceReviewView.tsx"), "utf8");
const appContent = readFileSync(join(__dirname, "..", "..", "App.tsx"), "utf8");

describe("DEFECT-001 — Recovery Plan Shape Regression Tests", () => {
  it("WorkspaceBuildDashboard safely derives discFilesCount from disc.files.length if filesCount is undefined", () => {
    expect(buildDashboardContent).toContain("const discFilesCount = typeof disc.filesCount === \"number\"");
    expect(buildDashboardContent).toContain("discFilesCount.toLocaleString()");
    expect(buildDashboardContent).not.toMatch(/disc\.filesCount\.toLocaleString\(\)/);
  });

  it("WorkspaceBuildDashboard safely formats disc size if formattedSize is undefined", () => {
    expect(buildDashboardContent).toContain("const discFormattedSize = disc.formattedSize ||");
  });

  it("WorkspaceReviewView safely derives filesCount in primary disc cards and modal view", () => {
    expect(reviewViewContent).not.toMatch(/disc\.filesCount\.toLocaleString\(\)/);
    expect(reviewViewContent).toMatch(/typeof disc\.filesCount === "number"/);
  });

  it("App.tsx normalizes restored rec.plan in buildStateProbe handler", () => {
    expect(appContent).toContain("setArchivePlan(normalizeRestoredPlan(rec.plan, formatBytes));");
    const recoveryRoutingContent = readFileSync(join(__dirname, "..", "..", "recoveryRouting.ts"), "utf8");
    expect(recoveryRoutingContent).toContain("const rawDiscs = Array.isArray(plan.discs) ? plan.discs : [];");
    expect(recoveryRoutingContent).toContain("const filesCount = typeof d.filesCount === \"number\" ? d.filesCount : files.length;");
  });

  it("simulates rendering computation with an engine-shaped disc lacking filesCount", () => {
    const rawEngineDisc = {
      id: "disc_1",
      label: "DISC_001",
      files: [
        { path: "C:/test/file1.txt", size: 1000, sizeBytes: 1000 },
        { path: "C:/test/file2.txt", size: 2000, sizeBytes: 2000 },
      ],
      totalBytes: 3000,
      // filesCount intentionally undefined, formattedSize intentionally undefined
    };

    const discFilesCount = typeof (rawEngineDisc as any).filesCount === "number"
      ? (rawEngineDisc as any).filesCount
      : (Array.isArray(rawEngineDisc.files) ? rawEngineDisc.files.length : 0);

    const discFormattedSize = (rawEngineDisc as any).formattedSize ||
      (typeof rawEngineDisc.totalBytes === "number" ? formatBytes(rawEngineDisc.totalBytes) : "0 B");

    expect(discFilesCount).toBe(2);
    expect(discFilesCount.toLocaleString()).toBe("2");
    expect(discFormattedSize).toBe("2.93 KB");
  });
});
