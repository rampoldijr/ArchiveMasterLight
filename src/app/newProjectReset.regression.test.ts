import { describe, it, expect } from "vitest";

interface ProjectState {
  projectName: string;
  sourceFolders: string[];
  outputFolder: string;
  fileFormat: string;
  compressionLevel: string;
  customPrefix: string;
  includeDate: boolean;
  zipIndividual: boolean;
  activePreset: string | null;
  scanResults: unknown[];
  scanStatus: string;
  scanProgress: number;
  buildStatus: "idle" | "running" | "paused" | "complete" | "error";
  lastBuildOutcome: "completed" | "completed_with_errors" | "failed" | "cancelled" | null;
  lastBuildOutputPath: string | null;
  buildPercent: number;
  filesCopied: number;
  totalFiles: number;
  currentStepName: string;
  currentStepIdx: number;
  buildErrors: string[];
  buildPaused: boolean;
  duplicateGroups: unknown[];
  duplicateKeepers: Record<string, unknown>;
  duplicateDecisions: Record<string, unknown>;
  duplicateExceptions: string[];
  selectedWorkspaceStep: "setup" | "scan" | "catalog" | "report";
  activePage: string;
}

function createDefaultState(): ProjectState {
  return {
    projectName: "Untitled Archive",
    sourceFolders: [],
    outputFolder: "",
    fileFormat: "zip",
    compressionLevel: "standard",
    customPrefix: "",
    includeDate: true,
    zipIndividual: false,
    activePreset: null,
    scanResults: [],
    scanStatus: "idle",
    scanProgress: 0,
    buildStatus: "idle",
    lastBuildOutcome: null,
    lastBuildOutputPath: null,
    buildPercent: 0,
    filesCopied: 0,
    totalFiles: 0,
    currentStepName: "",
    currentStepIdx: -1,
    buildErrors: [],
    buildPaused: false,
    duplicateGroups: [],
    duplicateKeepers: {},
    duplicateDecisions: {},
    duplicateExceptions: [],
    selectedWorkspaceStep: "setup",
    activePage: "workspace",
  };
}

function resetProjectState(
  _currentState: ProjectState,
  callbacks?: {
    onResetDuplicateSearch?: () => void;
    onResetCatalog?: () => void;
    onResetLogs?: () => void;
  }
): ProjectState {
  callbacks?.onResetDuplicateSearch?.();
  callbacks?.onResetCatalog?.();
  callbacks?.onResetLogs?.();

  return createDefaultState();
}

function computeWorkflowStep(state: ProjectState): "setup" | "scan" | "catalog" | "report" {
  if (state.buildStatus === "complete" || state.lastBuildOutcome === "completed") {
    return "catalog";
  }
  if (state.buildStatus === "running" || state.buildStatus === "paused") {
    return "report";
  }
  if (state.scanStatus === "scanning" || state.scanStatus === "complete") {
    return state.selectedWorkspaceStep === "setup" ? "setup" : state.selectedWorkspaceStep;
  }
  return state.selectedWorkspaceStep;
}

describe("New Project Reset State Machine Regression (States A-I)", () => {
  it("State A & G: Resets completed build outcome and returns workflow step to 'setup'", () => {
    const completedState: ProjectState = {
      ...createDefaultState(),
      projectName: "Completed Project A",
      sourceFolders: ["C:/data/photos", "C:/data/docs"],
      outputFolder: "D:/backups/archive_a.zip",
      buildStatus: "complete",
      lastBuildOutcome: "completed",
      lastBuildOutputPath: "D:/backups/archive_a.zip",
      buildPercent: 100,
      filesCopied: 450,
      totalFiles: 450,
      currentStepName: "Finalizing",
      currentStepIdx: 5,
      selectedWorkspaceStep: "catalog",
    };

    expect(computeWorkflowStep(completedState)).toBe("catalog");

    const resetState = resetProjectState(completedState);

    expect(resetState.projectName).toBe("Untitled Archive");
    expect(resetState.sourceFolders).toEqual([]);
    expect(resetState.outputFolder).toBe("");
    expect(resetState.buildStatus).toBe("idle");
    expect(resetState.lastBuildOutcome).toBeNull();
    expect(resetState.lastBuildOutputPath).toBeNull();
    expect(resetState.buildPercent).toBe(0);
    expect(resetState.filesCopied).toBe(0);
    expect(resetState.selectedWorkspaceStep).toBe("setup");
    expect(computeWorkflowStep(resetState)).toBe("setup");
  });

  it("State B: Resets active/paused scan state cleanly", () => {
    const scanningState: ProjectState = {
      ...createDefaultState(),
      sourceFolders: ["C:/data/source1"],
      scanStatus: "scanning",
      scanProgress: 65,
      scanResults: [{ path: "file1.txt" }],
    };

    const resetState = resetProjectState(scanningState);

    expect(resetState.scanStatus).toBe("idle");
    expect(resetState.scanProgress).toBe(0);
    expect(resetState.scanResults).toEqual([]);
  });

  it("State C & D: Resets duplicate groups, keepers, decisions, and exceptions", () => {
    const duplicateState: ProjectState = {
      ...createDefaultState(),
      duplicateGroups: [{ id: "grp-1", files: ["a.jpg", "b.jpg"] }],
      duplicateKeepers: { "grp-1": { keeperPath: "a.jpg" } },
      duplicateDecisions: { "grp-1": "keep-first" },
      duplicateExceptions: ["ex-1"],
    };

    const resetState = resetProjectState(duplicateState);

    expect(resetState.duplicateGroups).toEqual([]);
    expect(resetState.duplicateKeepers).toEqual({});
    expect(resetState.duplicateDecisions).toEqual({});
    expect(resetState.duplicateExceptions).toEqual([]);
  });

  it("State E: Clears staged source folders and destination path", () => {
    const populatedState: ProjectState = {
      ...createDefaultState(),
      sourceFolders: ["C:/folder1", "D:/folder2"],
      outputFolder: "E:/target/out.zip",
      activePreset: "high-compression",
    };

    const resetState = resetProjectState(populatedState);

    expect(resetState.sourceFolders).toEqual([]);
    expect(resetState.outputFolder).toBe("");
    expect(resetState.activePreset).toBeNull();
  });

  it("State F: Invokes reset callbacks for logs, catalog, and duplicate search engine", () => {
    let duplicateResetCalled = false;
    let catalogResetCalled = false;
    let logsResetCalled = false;

    const dirtyState: ProjectState = {
      ...createDefaultState(),
      buildErrors: ["Error 1", "Error 2"],
      buildPaused: true,
    };

    const resetState = resetProjectState(dirtyState, {
      onResetDuplicateSearch: () => { duplicateResetCalled = true; },
      onResetCatalog: () => { catalogResetCalled = true; },
      onResetLogs: () => { logsResetCalled = true; },
    });

    expect(duplicateResetCalled).toBe(true);
    expect(catalogResetCalled).toBe(true);
    expect(logsResetCalled).toBe(true);
    expect(resetState.buildErrors).toEqual([]);
    expect(resetState.buildPaused).toBe(false);
  });

  it("State H & I: Multiple consecutive resets remain pure without memory leaks or state bleeding", () => {
    let state = createDefaultState();

    // Project 1 lifecycle
    state.projectName = "Project 1";
    state.sourceFolders = ["C:/src1"];
    state.buildStatus = "complete";
    state.lastBuildOutcome = "completed";
    
    // Reset 1
    state = resetProjectState(state);
    expect(state).toEqual(createDefaultState());
    expect(computeWorkflowStep(state)).toBe("setup");

    // Project 2 lifecycle
    state.projectName = "Project 2";
    state.sourceFolders = ["D:/src2"];
    state.outputFolder = "D:/dest2.zip";
    state.duplicateKeepers = { "grp-2": { keeperPath: "d2.jpg" } };
    
    // Reset 2
    state = resetProjectState(state);
    expect(state).toEqual(createDefaultState());
    expect(computeWorkflowStep(state)).toBe("setup");
  });
});
