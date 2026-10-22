import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { processTerminalBuildProgress, isBuildCompletedStatus, getBuildStatusBadge, computeHistoryFoldersUpdate, sanitizeProjectName, handleBuildCompletionHistoryFolders } from "../../terminalBuildHandler";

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

  it("BOTH Resume Build controls (yellow banner + blue controls bar) call the same onResume, and the shared resume restores the engine plan before build:start", () => {
    // Yellow banner button + blue controls-bar button must both invoke onResume
    const resumeButtons = buildDashboardContent.match(/onClick=\{onResume\}/g);
    expect(resumeButtons).toBeTruthy();
    expect(resumeButtons!.length).toBeGreaterThanOrEqual(2);
    // The blue control specifically carries the Resume Build aria-label with onResume
    expect(buildDashboardContent).toMatch(/aria-label="Resume Build"[\s\S]*?onClick=\{onResume\}/);
    // App wires both to the single resumeBuild handler
    expect(appContent).toMatch(/onResume=\{\(\) => \{ void resumeBuild\(\);? \}\}/);
    // The shared resume path restores/passes the persisted plan to the engine so
    // build:start never receives an undefined requestedPlan ("No matching plan").
    expect(appContent).toMatch(/buildStateProbe\(outputPath,\s*projectId\)/);
    expect(appContent).toMatch(/normalizeRestoredPlan\(probe\.plan, formatBytes\)/);
    expect(appContent).toMatch(/resumeEnginePlanRef\.current = restored/);
    expect(appContent).toMatch(/let effectivePlan: BuildPlanResult \| null = archivePlan \|\| resumeEnginePlanRef\.current/);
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

  it("App.tsx initializes an automatic project file before building an unsaved project", () => {
    expect(appContent).toMatch(/if \(!projectPathRef\.current\)/);
    expect(appContent).toMatch(/const automaticProjectPath = `\$\{targetFolder\}\\\\\$\{sanitizeProjectFileName\(effectiveProjectName\)\}`/);
    expect(appContent).toMatch(/saveProject\(automaticProjectPath, \{[\s\S]*lastBuildOutputPath: outputPath/);
    expect(appContent).toMatch(/projectPath: projectPathRef\.current \|\| projectPath/);
  });

  it("automatic save resolves the current project path from the ref before falling back to Save As", () => {
    expect(appContent).toMatch(/const targetPath = forcedPath \|\| projectPathRef\.current \|\| projectPath/);
    expect(appContent).toMatch(/if \(!targetPath\) \{[\s\S]*return saveProjectAs\(\);/);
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

describe("Build Workflow Regression — Test F: Terminal Build Statuses (Behavioral)", () => {
  it("Scenario 1: complete follows the ordinary successful completion path", () => {
    const payload = {
      buildId: "build-1",
      status: "complete",
      totalFiles: 50,
      filesCopied: 50,
      discs: ["DISC_001", "DISC_002"],
      destinationMapping: { DISC_001: "D:\\Archive" },
    };
    const result = processTerminalBuildProgress(payload, {
      activeBuildId: "build-1",
      lastBuildOutcome: null,
      projectName: "Vacation",
    });

    expect(result.action).toBe("terminal-processed");
    expect(result.buildStatus).toBe("complete");
    expect(result.buildPercent).toBe(100);
    expect(result.currentStepName).toBe("Complete");
    expect(result.lastBuildOutcome).toBe("completed");
    expect(result.isBuildCompleted).toBe(true);
    expect(result.statusBadgeText).toBe("COMPLETED");
    expect(isBuildCompletedStatus(result.buildStatus!, result.lastBuildOutcome)).toBe(true);
    expect(getBuildStatusBadge(result.buildStatus!, result.lastBuildOutcome)?.text).toBe("COMPLETED");
    expect(result.logs.some((l) => l.severity === "success" && l.message.includes("Archive build completed successfully."))).toBe(true);
    expect(result.logs.some((l) => l.severity === "info" && l.message === "Total: 50 files copied.")).toBe(true);
  });

  it("Scenario 2: completed-with-exclusions enables completed UI state while preserving exclusion outcome", () => {
    const payload = {
      buildId: "build-2",
      status: "completed-with-exclusions",
      filesArchived: 45,
      filesExcluded: 5,
      discs: ["DISC_001"],
      currentStepName: "Custom excluded step",
    };
    const result = processTerminalBuildProgress(payload, {
      activeBuildId: "build-2",
      lastBuildOutcome: null,
      projectName: "Vacation",
    });

    expect(result.action).toBe("terminal-processed");
    expect(result.buildStatus).toBe("complete");
    expect(result.buildPercent).toBe(100);
    expect(result.currentStepName).toBe("Custom excluded step");
    expect(result.lastBuildOutcome).toBe("completed-with-exclusions");
    expect(result.isBuildCompleted).toBe(true);
    expect(result.statusBadgeText).toBe("COMPLETED (EXCLUSIONS)");
    expect(isBuildCompletedStatus(result.buildStatus!, result.lastBuildOutcome)).toBe(true);
    expect(getBuildStatusBadge(result.buildStatus!, result.lastBuildOutcome)?.text).toBe("COMPLETED (EXCLUSIONS)");
    expect(result.logs.some((l) => l.severity === "warn" && l.message === "Archive build completed with 5 excluded file(s).")).toBe(true);
  });

  it("Scenario 3: archived and excluded counts remain distinct and are never conflated", () => {
    const payload = {
      buildId: "build-3",
      status: "completed-with-exclusions",
      filesArchived: 100,
      filesExcluded: 7,
      discs: ["DISC_001"],
    };
    const result = processTerminalBuildProgress(payload, {
      activeBuildId: "build-3",
      lastBuildOutcome: null,
      projectName: "ProjectX",
    });

    expect(result.filesArchived).toBe(100);
    expect(result.filesExcluded).toBe(7);
    expect(result.filesArchived).not.toBe(result.filesExcluded);
    const infoLog = result.logs.find((l) => l.severity === "info");
    expect(infoLog?.message).toBe("Archived: 100 files. Excluded: 7.");
    expect(result.logs.some((l) => l.message.includes("Total: 107 files copied"))).toBe(false);
  });

  it("Scenario 4: completed-with-errors follows the failure path", () => {
    const payload = {
      buildId: "build-4",
      status: "completed-with-errors",
      errors: ["Checksum mismatch on file1.jpg", "Read error on file2.bin"],
    };
    const result = processTerminalBuildProgress(payload, {
      activeBuildId: "build-4",
      lastBuildOutcome: null,
      projectName: "ProjectY",
    });

    expect(result.action).toBe("terminal-processed");
    expect(result.buildStatus).toBe("idle");
    expect(result.lastBuildOutcome).toBe("failed");
    expect(result.isBuildCompleted).toBe(false);
    expect(result.statusBadgeText).toBeNull();
    expect(isBuildCompletedStatus(result.buildStatus!, result.lastBuildOutcome)).toBe(false);
    expect(result.logs.some((l) => l.severity === "error" && l.message.includes("Build completed with errors (2)"))).toBe(true);
  });

  it("Scenario 5: existing cancellation and error behavior remains unchanged, guarding late completions", () => {
    // 5A: Canceled build
    const cancelPayload = {
      buildId: "build-5",
      status: "canceled",
    };
    const cancelResult = processTerminalBuildProgress(cancelPayload, {
      activeBuildId: "build-5",
      lastBuildOutcome: null,
      projectName: "ProjectZ",
    });
    expect(cancelResult.action).toBe("terminal-processed");
    expect(cancelResult.buildStatus).toBe("idle");
    expect(cancelResult.lastBuildOutcome).toBe("cancelled");
    expect(cancelResult.isBuildCompleted).toBe(false);
    expect(cancelResult.logs.some((l) => l.severity === "warn" && l.message === "Build canceled by user.")).toBe(true);

    // 5B: Error build
    const errorPayload = {
      buildId: "build-5",
      status: "error",
      error: "Disk full",
    };
    const errorResult = processTerminalBuildProgress(errorPayload, {
      activeBuildId: "build-5",
      lastBuildOutcome: null,
      projectName: "ProjectZ",
    });
    expect(errorResult.action).toBe("terminal-processed");
    expect(errorResult.buildStatus).toBe("idle");
    expect(errorResult.lastBuildOutcome).toBe("failed");
    expect(errorResult.isBuildCompleted).toBe(false);
    expect(errorResult.logs.some((l) => l.severity === "error" && l.message === "Disk full")).toBe(true);

    // 5C: Late completion after user cancellation or no active build is ignored
    const lateCompletePayload = {
      buildId: "build-5",
      status: "complete",
      totalFiles: 10,
    };
    const ignoredResult = processTerminalBuildProgress(lateCompletePayload, {
      activeBuildId: null, // activeBuildId was cleared
      lastBuildOutcome: "cancelled",
      projectName: "ProjectZ",
    });
    expect(ignoredResult.action).toBe("ignore");
  });

  describe("Scenario 6: destination parent folder registration into historyFolders upon build completion (M1 remediation)", () => {
    it("6A: computes parent destination folder and updates historyFolders when not already present (M1-c)", () => {
      const payload = {
        buildId: "build-6a",
        status: "complete",
        totalFiles: 42,
        discs: ["DISC_001"],
        destinationMapping: {
          DISC_001: "D:\\Archives\\ProjectAlpha",
        },
      };
      const result = processTerminalBuildProgress(payload, {
        activeBuildId: "build-6a",
        lastBuildOutcome: null,
        projectName: "ProjectAlpha",
      });

      expect(result.action).toBe("terminal-processed");
      expect(result.buildStatus).toBe("complete");
      expect(result.destinationOutputPath).toBe("D:\\Archives\\ProjectAlpha");
      // M1-c: historyFolderCandidate is removed from TerminalBuildResult
      expect((result as any).historyFolderCandidate).toBeUndefined();

      const initialFolders = ["C:\\ExistingHistory"];
      const update = computeHistoryFoldersUpdate(initialFolders, result.destinationOutputPath);
      expect(update.updated).toBe(true);
      expect(update.parent).toBe("D:\\Archives");
      expect(update.nextFolders).toEqual(["C:\\ExistingHistory", "D:\\Archives"]);
    });

    it("6B: deduplicates if parent folder is already registered in historyFolders", () => {
      const initialFolders = ["D:\\Archives", "E:\\OtherHistory"];
      const update = computeHistoryFoldersUpdate(initialFolders, "D:\\Archives\\ProjectAlpha");
      expect(update.updated).toBe(false);
      expect(update.parent).toBe("D:\\Archives");
      expect(update.nextFolders).toEqual(initialFolders);
    });

    it("6C: registers history folder on completed-with-exclusions (M1-c)", () => {
      const payload = {
        buildId: "build-6c",
        status: "completed-with-exclusions",
        filesArchived: 50,
        filesExcluded: 2,
        discs: ["DISC_001"],
        destinationMapping: {
          DISC_001: "F:\\ClientArchives\\ProjectBeta",
        },
      };
      const result = processTerminalBuildProgress(payload, {
        activeBuildId: "build-6c",
        lastBuildOutcome: null,
        projectName: "ProjectBeta",
      });

      expect(result.action).toBe("terminal-processed");
      expect(result.buildStatus).toBe("complete");
      expect(result.lastBuildOutcome).toBe("completed-with-exclusions");
      expect(result.destinationOutputPath).toBe("F:\\ClientArchives\\ProjectBeta");
      expect((result as any).historyFolderCandidate).toBeUndefined();

      const update = computeHistoryFoldersUpdate([], result.destinationOutputPath);
      expect(update.updated).toBe(true);
      expect(update.parent).toBe("F:\\ClientArchives");
      expect(update.nextFolders).toEqual(["F:\\ClientArchives"]);
    });

    it("6D: does NOT update or register history folders on cancelled, error, or failed builds", () => {
      // Cancelled
      const cancelPayload = {
        buildId: "build-6d-cancel",
        status: "canceled",
        destinationMapping: { DISC_001: "D:\\Archives\\ProjectGamma" },
      };
      const cancelResult = processTerminalBuildProgress(cancelPayload, {
        activeBuildId: "build-6d-cancel",
        lastBuildOutcome: null,
      });
      expect(cancelResult.buildStatus).toBe("idle");
      expect(cancelResult.destinationOutputPath).toBeUndefined();

      // Error
      const errorPayload = {
        buildId: "build-6d-error",
        status: "error",
        error: "Fatal I/O failure",
        destinationMapping: { DISC_001: "D:\\Archives\\ProjectGamma" },
      };
      const errorResult = processTerminalBuildProgress(errorPayload, {
        activeBuildId: "build-6d-error",
        lastBuildOutcome: null,
      });
      expect(errorResult.buildStatus).toBe("idle");
      expect(errorResult.destinationOutputPath).toBeUndefined();

      // Completed with errors
      const cwePayload = {
        buildId: "build-6d-cwe",
        status: "completed-with-errors",
        errors: ["Checksum error"],
        destinationMapping: { DISC_001: "D:\\Archives\\ProjectGamma" },
      };
      const cweResult = processTerminalBuildProgress(cwePayload, {
        activeBuildId: "build-6d-cwe",
        lastBuildOutcome: null,
      });
      expect(cweResult.buildStatus).toBe("idle");
      expect(cweResult.destinationOutputPath).toBeUndefined();
    });

    it("6E: handles edge cases (empty folders, null/undefined outputPath, root destination, forward slashes)", () => {
      // Null / undefined output path
      expect(computeHistoryFoldersUpdate(undefined, null)).toEqual({
        updated: false,
        nextFolders: [],
        parent: null,
      });
      expect(computeHistoryFoldersUpdate(["C:\\A"], undefined)).toEqual({
        updated: false,
        nextFolders: ["C:\\A"],
        parent: null,
      });

      // Forward slashes normalization
      const forwardSlashUpdate = computeHistoryFoldersUpdate([], "E:/Backups/ProjectForward");
      expect(forwardSlashUpdate.updated).toBe(true);
      expect(forwardSlashUpdate.parent).toBe("E:\\Backups");
      expect(forwardSlashUpdate.nextFolders).toEqual(["E:\\Backups"]);

      // Bare root path without parent
      const barePathUpdate = computeHistoryFoldersUpdate([], "ArchiveOnly");
      expect(barePathUpdate.updated).toBe(false);
      expect(barePathUpdate.parent).toBeNull();
    });

    it("6F: M1-a canonical sanitizeProjectName & destination path construction", () => {
      // 1. Canonical sanitization semantics
      expect(sanitizeProjectName("Project (Alpha)")).toBe("Project (Alpha)");
      expect(sanitizeProjectName("v1.2 Archive")).toBe("v1.2 Archive");
      expect(sanitizeProjectName("Übersicht")).toBe("Übersicht");
      expect(sanitizeProjectName("SimpleProject")).toBe("SimpleProject");
      expect(sanitizeProjectName("Project:With?Invalid*Chars|Now")).toBe("Project_With_Invalid_Chars_Now");
      expect(sanitizeProjectName("")).toBe("Archive");
      expect(sanitizeProjectName("   ")).toBe("Archive");

      // 2. Destination construction: when destination already ends with project folder name
      const alreadyEnded = processTerminalBuildProgress({
        status: "complete",
        discs: ["DISC_001"],
        destinationMapping: { DISC_001: "D:\\Archives\\Project (Alpha)" },
      }, {
        activeBuildId: "build-test-a",
        lastBuildOutcome: null,
        projectName: "Project (Alpha)",
      });
      expect(alreadyEnded.destinationOutputPath).toBe("D:\\Archives\\Project (Alpha)");

      // 3. Destination construction: when destination is parent path
      const notEnded = processTerminalBuildProgress({
        status: "complete",
        discs: ["DISC_001"],
        destinationMapping: { DISC_001: "D:\\Archives" },
      }, {
        activeBuildId: "build-test-b",
        lastBuildOutcome: null,
        projectName: "Project (Alpha)",
      });
      expect(notEnded.destinationOutputPath).toBe("D:\\Archives\\Project (Alpha)");

      // 4. Dot-bearing project name: v1.2 Archive
      const dotEnded = processTerminalBuildProgress({
        status: "complete",
        discs: ["DISC_001"],
        destinationMapping: { DISC_001: "E:\\Backups\\v1.2 Archive" },
      }, {
        activeBuildId: "build-test-c",
        lastBuildOutcome: null,
        projectName: "v1.2 Archive",
      });
      expect(dotEnded.destinationOutputPath).toBe("E:\\Backups\\v1.2 Archive");

      const dotNotEnded = processTerminalBuildProgress({
        status: "complete",
        discs: ["DISC_001"],
        destinationMapping: { DISC_001: "E:\\Backups" },
      }, {
        activeBuildId: "build-test-d",
        lastBuildOutcome: null,
        projectName: "v1.2 Archive",
      });
      expect(dotNotEnded.destinationOutputPath).toBe("E:\\Backups\\v1.2 Archive");

      // 5. Unicode-bearing project name: Übersicht
      const unicodeEnded = processTerminalBuildProgress({
        status: "complete",
        discs: ["DISC_001"],
        destinationMapping: { DISC_001: "F:\\Data\\Übersicht" },
      }, {
        activeBuildId: "build-test-e",
        lastBuildOutcome: null,
        projectName: "Übersicht",
      });
      expect(unicodeEnded.destinationOutputPath).toBe("F:\\Data\\Übersicht");

      const unicodeNotEnded = processTerminalBuildProgress({
        status: "complete",
        discs: ["DISC_001"],
        destinationMapping: { DISC_001: "F:\\Data" },
      }, {
        activeBuildId: "build-test-f",
        lastBuildOutcome: null,
        projectName: "Übersicht",
      });
      expect(unicodeNotEnded.destinationOutputPath).toBe("F:\\Data\\Übersicht");
    });

    it("6G: M1-b behavioral integration testing of handleBuildCompletionHistoryFolders in the build lifecycle", () => {
      // 1. Valid completion registers parent folder and persists to settings
      let appState = { historyFolders: ["C:\\ExistingHistory"] };
      const setAppSettingsMock = (updater: (prev: typeof appState) => typeof appState) => {
        appState = updater(appState);
      };
      let persistedSettings: Record<string, unknown> | null = null;
      const writeSettingsFileMock = (settings: Record<string, unknown>) => {
        persistedSettings = settings;
      };

      const validPayload = {
        buildId: "build-e2e-1",
        status: "complete",
        discs: ["DISC_001"],
        destinationMapping: { DISC_001: "D:\\Archives\\Project (Alpha)" },
      };
      const terminalResult = processTerminalBuildProgress(validPayload, {
        activeBuildId: "build-e2e-1",
        lastBuildOutcome: null,
        projectName: "Project (Alpha)",
      });

      expect(terminalResult.buildStatus).toBe("complete");
      expect(terminalResult.destinationOutputPath).toBe("D:\\Archives\\Project (Alpha)");

      // Production handler invoked in App.tsx upon complete
      const regResult = handleBuildCompletionHistoryFolders({
        currentHistoryFolders: appState.historyFolders,
        destinationOutputPath: terminalResult.destinationOutputPath,
        setAppSettings: setAppSettingsMock,
        writeSettingsFile: writeSettingsFileMock,
      });

      expect(regResult.updated).toBe(true);
      expect(regResult.parent).toBe("D:\\Archives");
      expect(appState.historyFolders).toEqual(["C:\\ExistingHistory", "D:\\Archives"]);
      expect(persistedSettings).toEqual({ historyFolders: ["C:\\ExistingHistory", "D:\\Archives"] });

      // 2. Deduplication: second build to same parent folder does not rewrite settings
      let rewriteCalled = false;
      const noopWriteSettings = () => { rewriteCalled = true; };
      let stateUpdaterCalled = false;
      const noopSetAppSettings = () => { stateUpdaterCalled = true; };

      const secondResult = handleBuildCompletionHistoryFolders({
        currentHistoryFolders: appState.historyFolders,
        destinationOutputPath: "D:\\Archives\\AnotherProject",
        setAppSettings: noopSetAppSettings,
        writeSettingsFile: noopWriteSettings,
      });

      expect(secondResult.updated).toBe(false);
      expect(secondResult.parent).toBe("D:\\Archives");
      expect(rewriteCalled).toBe(false);
      expect(stateUpdaterCalled).toBe(false);

      // 3. completed-with-exclusions registers parent folder properly
      let exState = { historyFolders: [] as string[] };
      let exPersisted: any = null;
      const exPayload = {
        buildId: "build-ex-1",
        status: "completed-with-exclusions",
        filesArchived: 90,
        filesExcluded: 5,
        discs: ["DISC_001"],
        destinationMapping: { DISC_001: "G:\\ExclusionsArchive\\ProjectBeta" },
      };
      const exTerminal = processTerminalBuildProgress(exPayload, {
        activeBuildId: "build-ex-1",
        lastBuildOutcome: null,
        projectName: "ProjectBeta",
      });
      expect(exTerminal.buildStatus).toBe("complete");
      expect(exTerminal.lastBuildOutcome).toBe("completed-with-exclusions");

      handleBuildCompletionHistoryFolders({
        currentHistoryFolders: exState.historyFolders,
        destinationOutputPath: exTerminal.destinationOutputPath,
        setAppSettings: (updater) => { exState = updater(exState); },
        writeSettingsFile: (s) => { exPersisted = s; },
      });

      expect(exState.historyFolders).toEqual(["G:\\ExclusionsArchive"]);
      expect(exPersisted).toEqual({ historyFolders: ["G:\\ExclusionsArchive"] });

      // 4. Errors, cancellations, and stale events: terminalBuildHandler yields non-complete
      // and therefore handleBuildCompletionHistoryFolders is never triggered in the lifecycle
      let uncalledWrite = false;
      const failWrite = () => { uncalledWrite = true; };

      const cancelProg = processTerminalBuildProgress({
        status: "canceled",
        destinationMapping: { DISC_001: "D:\\Cancelled\\Project" },
      }, {
        activeBuildId: "build-c",
        lastBuildOutcome: null,
      });
      if (cancelProg.buildStatus === "complete") {
        handleBuildCompletionHistoryFolders({
          currentHistoryFolders: [],
          destinationOutputPath: cancelProg.destinationOutputPath,
          setAppSettings: () => {},
          writeSettingsFile: failWrite,
        });
      }
      expect(uncalledWrite).toBe(false);

      const errorProg = processTerminalBuildProgress({
        status: "error",
        error: "I/O failure",
        destinationMapping: { DISC_001: "D:\\Error\\Project" },
      }, {
        activeBuildId: "build-e",
        lastBuildOutcome: null,
      });
      if (errorProg.buildStatus === "complete") {
        handleBuildCompletionHistoryFolders({
          currentHistoryFolders: [],
          destinationOutputPath: errorProg.destinationOutputPath,
          setAppSettings: () => {},
          writeSettingsFile: failWrite,
        });
      }
      expect(uncalledWrite).toBe(false);
    });
  });
});
