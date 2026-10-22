// FIX-002 Regression Test Suite: Archive Build Completion Statistics
// Validates that the completion screen ("Archive Build Complete & Verified")
// displays exact, authoritative final statistics for Preserved Files, Physical Volumes,
// and Archived Data, including multi-destination rollovers, resumes, and exclusions.

import { describe, expect, it } from "vitest";
import { resolveCompletedMetrics } from "./WorkspaceCompletedView";
import { processTerminalBuildProgress } from "../../terminalBuildHandler";
import type { BuildPlanResult } from "../../../types/electron";

describe("FIX-002 — resolveCompletedMetrics", () => {
  const dummyPlan: BuildPlanResult = {
    planId: "plan_test",
    profileLabel: "Blu-ray 25GB",
    rawCapacityGb: 25,
    effectiveCapacityGb: 23,
    effectiveCapacityBytes: 24696061952,
    generateThumbnails: false,
    thumbnailQuality: 80,
    estimatedThumbnailBytes: 0,
    projectedTotalBytes: 524288000,
    totalFiles: 42,
    totalBytes: 524288000,
    formattedTotalSize: "500 MB",
    duplicateCount: 0,
    excludedCount: 0,
    discs: [
      { id: "disc_1", label: "DISC_001", filesCount: 20, totalBytes: 250000000, formattedSize: "238 MB", destinationPath: "D:\\" },
      { id: "disc_2", label: "DISC_002", filesCount: 22, totalBytes: 274288000, formattedSize: "261 MB", destinationPath: "H:\\" },
    ],
    destinations: [],
    preview: null,
  };

  it("Scenario 1: Authoritative completed stats take precedence over archivePlan and indexedFilesCount", () => {
    const result = resolveCompletedMetrics({
      archivePlan: dummyPlan,
      indexedFilesCount: 42,
      completedFilesCount: 42,
      completedBytes: 524288000,
      completedDiscsCount: 2,
    });

    expect(result.totalFiles).toBe(42);
    expect(result.totalBytes).toBe(524288000);
    expect(result.totalDiscs).toBe(2);
  });

  it("Scenario 2: When archivePlan is null (reopened/resumed or nulled on completion), authoritative stats prevent 0 / 0 B / 1 Disc bug", () => {
    const result = resolveCompletedMetrics({
      archivePlan: null,
      indexedFilesCount: 0,
      completedFilesCount: 150,
      completedBytes: 1572864000, // ~1.5 GB
      completedDiscsCount: 3,
    });

    expect(result.totalFiles).toBe(150);
    expect(result.totalBytes).toBe(1572864000);
    expect(result.totalDiscs).toBe(3);
  });

  it("Scenario 3: Multi-destination rollover continuation preserves cumulative files, bytes, and discs", () => {
    const result = resolveCompletedMetrics({
      archivePlan: null,
      indexedFilesCount: 0,
      completedFilesCount: 350,
      completedBytes: 4500000000,
      completedDiscsCount: 4,
    });

    expect(result.totalFiles).toBe(350);
    expect(result.totalBytes).toBe(4500000000);
    expect(result.totalDiscs).toBe(4);
  });

  it("Scenario 4: Fallback to archivePlan when completed stats are not provided (undefined)", () => {
    const result = resolveCompletedMetrics({
      archivePlan: dummyPlan,
      indexedFilesCount: 42,
      completedFilesCount: undefined,
      completedBytes: undefined,
      completedDiscsCount: undefined,
    });

    expect(result.totalFiles).toBe(42);
    expect(result.totalBytes).toBe(524288000);
    expect(result.totalDiscs).toBe(2);
  });

  it("Scenario 5: Fallback when both completed stats and archivePlan are absent", () => {
    const result = resolveCompletedMetrics({
      archivePlan: null,
      indexedFilesCount: 10,
      completedFilesCount: undefined,
      completedBytes: undefined,
      completedDiscsCount: undefined,
    });

    expect(result.totalFiles).toBe(10);
    expect(result.totalBytes).toBe(0);
    expect(result.totalDiscs).toBe(1);
  });

  it("Scenario 6: Legitimately empty build with 0 files preserves 0 files and 0 bytes without falling back", () => {
    const result = resolveCompletedMetrics({
      archivePlan: dummyPlan,
      indexedFilesCount: 42,
      completedFilesCount: 0,
      completedBytes: 0,
      completedDiscsCount: 1,
    });

    expect(result.totalFiles).toBe(0);
    expect(result.totalBytes).toBe(0);
    expect(result.totalDiscs).toBe(1);
  });
});

describe("FIX-002 — processTerminalBuildProgress bytesArchived and discsCount extraction", () => {
  it("Scenario A: Standard successful completion payload extracts files, bytes, and disc count", () => {
    const payload = {
      status: "complete",
      currentStepName: "Complete",
      filesArchived: 85,
      filesCopied: 85,
      totalFiles: 85,
      bytesCopied: 104857600, // 100 MB
      totalBytes: 104857600,
      discs: ["DISC_001"],
    };

    const result = processTerminalBuildProgress(payload, {
      activeBuildId: "build_123",
      lastBuildOutcome: null,
      projectName: "My Project",
    });

    expect(result.action).toBe("terminal-processed");
    expect(result.buildStatus).toBe("complete");
    expect(result.filesArchived).toBe(85);
    expect(result.bytesArchived).toBe(104857600);
    expect(result.discsCount).toBe(1);
  });

  it("Scenario B: Multi-disc completion payload extracts all discs and cumulative bytes", () => {
    const payload = {
      status: "complete",
      currentStepName: "Complete",
      filesArchived: 230,
      filesCopied: 230,
      totalFiles: 230,
      bytesCopied: 5368709120, // 5 GB
      totalBytes: 5368709120,
      discs: ["DISC_001", "DISC_002", "DISC_003"],
      destinationMapping: {
        DISC_001: "D:\\",
        DISC_002: "D:\\",
        DISC_003: "H:\\",
      },
    };

    const result = processTerminalBuildProgress(payload, {
      activeBuildId: "build_123",
      lastBuildOutcome: null,
      projectName: "My Project",
    });

    expect(result.action).toBe("terminal-processed");
    expect(result.filesArchived).toBe(230);
    expect(result.bytesArchived).toBe(5368709120);
    expect(result.discsCount).toBe(3);
    // Preserves FIX-001 output destination resolution
    expect(result.destinationOutputPath).toBe("D:\\My Project");
  });

  it("Scenario C: completed-with-exclusions payload extracts preserved files without including exclusions", () => {
    const payload = {
      status: "completed-with-exclusions",
      currentStepName: "Completed with exclusions",
      filesArchived: 90,
      filesExcluded: 10,
      totalFiles: 100,
      bytesCopied: 943718400, // 900 MB
      totalBytes: 1048576000, // 1000 MB
      discs: ["DISC_001"],
    };

    const result = processTerminalBuildProgress(payload, {
      activeBuildId: "build_123",
      lastBuildOutcome: null,
      projectName: "My Project",
    });

    expect(result.action).toBe("terminal-processed");
    expect(result.buildStatus).toBe("complete");
    expect(result.lastBuildOutcome).toBe("completed-with-exclusions");
    expect(result.filesArchived).toBe(90);
    expect(result.filesExcluded).toBe(10);
    expect(result.bytesArchived).toBe(943718400);
    expect(result.discsCount).toBe(1);
  });

  it("Scenario D: Payload with bytes in totalBytes fallback when bytesCopied is undefined", () => {
    const payload = {
      status: "complete",
      filesArchived: 50,
      totalBytes: 209715200,
      discs: ["DISC_001"],
    };

    const result = processTerminalBuildProgress(payload, {
      activeBuildId: "build_123",
      lastBuildOutcome: null,
      projectName: "My Project",
    });

    expect(result.bytesArchived).toBe(209715200);
  });
});
