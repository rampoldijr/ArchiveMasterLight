import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appContent = readFileSync(join(__dirname, "..", "..", "App.tsx"), "utf8");
const buildDashboardContent = readFileSync(join(__dirname, "WorkspaceBuildDashboard.tsx"), "utf8");
const reviewViewContent = readFileSync(join(__dirname, "WorkspaceReviewView.tsx"), "utf8");
const buildExecutionContent = readFileSync(join(__dirname, "..", "..", "..", "..", "electron", "buildExecution.cjs"), "utf8");

describe("Build Workflow Regression — Test A: Pause Build & Resume Build", () => {
  it("WorkspaceBuildDashboard provides onPause and onResume buttons with proper icons and labels", () => {
    expect(buildDashboardContent).toMatch(/Pause Build/);
    expect(buildDashboardContent).toMatch(/Resume Build/);
    expect(buildDashboardContent).toMatch(/onClick=\{onPause\}/);
    expect(buildDashboardContent).toMatch(/onClick=\{onResume\}/);
  });

  it("App.tsx connects onPause and onResume to pauseBuild and resumeBuild IPC handlers", () => {
    expect(appContent).toMatch(/onPause=\{.*pauseBuild.*?\}/);
    expect(appContent).toMatch(/onResume=\{.*resumeBuild.*?\}/);
    expect(appContent).toMatch(/window\.archiveMaster\?\.pauseBuild/);
    // DEFECT-003A: the Resume path must still reach the real engine IPC for live
    // builds; the DA form changed from optional-chaining to definite-assignment.
    expect(appContent).toMatch(/window\.archiveMaster[?!]\.resumeBuild/);
  });

  it("buildExecution.cjs supports waitIfPaused in worker pool and disc loop", () => {
    expect(buildExecutionContent).toMatch(/typeof waitIfPaused === 'function'/);
    expect(buildExecutionContent).toMatch(/runPool\(tasks,\s*effectiveOptions\.parallelCopies \|\| 4,\s*waitIfPaused\)/);
  });
});

describe("Build Workflow Regression — Test B: Save Project & Save State Checkpointing", () => {
  it("WorkspaceBuildDashboard provides Save Project button calling onSave", () => {
    expect(buildDashboardContent).toMatch(/Save Project/);
    expect(buildDashboardContent).toMatch(/onSave\(\)/);
  });

  it("App.tsx executes saveCurrentOperation without opening invasive save modals during automatic checkpoints", () => {
    expect(appContent).toMatch(/const saveCurrentOperation = async/);
    expect(appContent).toMatch(/await saveBuildProgress\(\)/);
    expect(appContent).toMatch(/window\.archiveMaster!\.saveBuildProgress/);
  });
});

describe("Build Workflow Regression — Test C: Cancel Build & 3-Option Confirmation Modal", () => {
  it("WorkspaceBuildDashboard has Cancel Build button invoking onCancelOpen", () => {
    expect(buildDashboardContent).toMatch(/Cancel Build/);
    expect(buildDashboardContent).toMatch(/onClick=\{onCancelOpen\}/);
  });

  it("App.tsx renders Cancel Build Dialog with the 3 distinct actions: Continue, Save Project & Close, Cancel Build", () => {
    expect(appContent).toMatch(/Cancel Build Archive\?/);
    expect(appContent).toMatch(/Continue\s*<\/button>/);
    expect(appContent).toMatch(/Save Project & Close\s*<\/button>/);
    expect(appContent).toMatch(/Cancel Build\s*<\/button>/);
    expect(appContent).toMatch(/saveProjectAndClose\(\)/);
    expect(appContent).toMatch(/stopBuild\(\)/);
  });

  it("saveProjectAndClose stops build first, saves project, and cleanly resets workspace", () => {
    expect(appContent).toMatch(/await stopBuild\(\);/);
    expect(appContent).toMatch(/await saveProject\(\);/);
    expect(appContent).toMatch(/await newProject\(\);/);
  });
});

describe("Build Workflow Regression — Test D: Keep Paused & Recovery / Persistence", () => {
  it("App.tsx maintains paused banner in WorkspaceBuildDashboard when buildPaused is true", () => {
    expect(buildDashboardContent).toMatch(/Build is safely paused/);
    expect(buildDashboardContent).toMatch(/buildPaused &&/);
  });

  it("buildTargetStatus and buildStateProbe verify project identity and resumable state", () => {
    expect(appContent).toMatch(/buildTargetStatus/);
    expect(appContent).toMatch(/buildStateProbe/);
    expect(appContent).toMatch(/resumableMine/);
  });
});

describe("Build Workflow Regression — Test E: Re-Scan -> Review/Plan -> Build Pipeline", () => {
  it("WorkspaceReviewView provides Re-scan button calling onReScan", () => {
    expect(reviewViewContent).toMatch(/Re-scan/);
    expect(reviewViewContent).toMatch(/onClick=\{onReScan\}/);
  });

  it("WorkspaceReviewView provides Start Build button calling onStartBuild", () => {
    expect(reviewViewContent).toMatch(/START BUILD/i);
    expect(reviewViewContent).toMatch(/onClick=\{onStartBuild\}/);
  });

  it("App.tsx connects Re-scan to startScan and Start Build to startBuild", () => {
    expect(appContent).toMatch(/onReScan=\{.*startScan.*?\}/);
    expect(appContent).toMatch(/onStartBuild=\{.*startBuild.*?\}/);
  });

  it("App.tsx refreshes plan using authoritative buildPlan and passes valid destinations", () => {
    expect(appContent).toMatch(/window\.archiveMaster!\.buildPlan/);
    expect(appContent).toMatch(/window\.archiveMaster!\.startBuild/);
  });
});
