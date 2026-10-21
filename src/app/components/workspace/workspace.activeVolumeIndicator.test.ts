// Regression test: Active Volume Destination Display in WorkspaceBuildDashboard
import { describe, expect, it } from "vitest";
import { resolveActiveDestination } from "./WorkspaceBuildDashboard";
import type { BuildPlanResult } from "../../../types/electron";
import type { DestinationConfig } from "../../projectSchema";

describe("WorkspaceBuildDashboard — resolveActiveDestination", () => {
  const dummyPlan: BuildPlanResult = {
    planId: "plan_test",
    profileLabel: "Blu-ray 25GB",
    rawCapacityGb: 25,
    effectiveCapacityGb: 23,
    effectiveCapacityBytes: 24696061952,
    generateThumbnails: false,
    thumbnailQuality: 80,
    estimatedThumbnailBytes: 0,
    projectedTotalBytes: 50000000000,
    totalFiles: 10,
    totalBytes: 50000000000,
    formattedTotalSize: "50 GB",
    duplicateCount: 0,
    excludedCount: 0,
    discs: [
      { id: "disc_1", label: "DISC_001", filesCount: 2, totalBytes: 10000000000, formattedSize: "10 GB", destinationPath: "D:\\" },
      { id: "disc_2", label: "DISC_002", filesCount: 2, totalBytes: 10000000000, formattedSize: "10 GB", destinationPath: "D:\\" },
      { id: "disc_3", label: "DISC_003", filesCount: 2, totalBytes: 10000000000, formattedSize: "10 GB", destinationPath: "D:\\" },
      { id: "disc_4", label: "DISC_004", filesCount: 2, totalBytes: 10000000000, formattedSize: "10 GB", destinationPath: "D:\\" },
      { id: "disc_5", label: "DISC_005", filesCount: 2, totalBytes: 10000000000, formattedSize: "10 GB", destinationPath: "D:\\" },
    ],
    destinations: [
      { destinationId: "dest_0", path: "D:\\", order: 0, usableCapacity: 25000000000, plannedBytes: 25000000000, estimatedThumbnailBytes: 0, projectedTotalBytes: 25000000000, remainingCapacity: 0, filesCount: 5, discs: ["DISC_001", "DISC_002", "DISC_003", "DISC_004", "DISC_005"], status: "full" },
    ],
    preview: null,
  };

  it("Condition A: Historical D:\\ is exhausted, new destination H:\\ is active for current volume DISC_005", () => {
    const destinations: DestinationConfig[] = [
      { id: "dest_0", path: "D:\\", order: 0, status: "exhausted", usableBytes: 0 },
      { id: "dest_1", path: "H:\\", order: 1, status: "configured", usableBytes: 25000000000 },
    ];

    const activeDest = resolveActiveDestination("DISC_005", dummyPlan, destinations);
    expect(activeDest).toBe("H:\\");
    expect(activeDest).not.toBe("D:\\");
  });

  it("Condition B: Historical D:\\ was removed from destinations list, leaving only H:\\", () => {
    const destinations: DestinationConfig[] = [
      { id: "dest_1", path: "H:\\", order: 0, status: "validated", usableBytes: 25000000000 },
    ];

    const activeDest = resolveActiveDestination("DISC_005", dummyPlan, destinations);
    expect(activeDest).toBe("H:\\");
    expect(activeDest).not.toBe("D:\\");
  });

  it("Condition C: Multi-destination plan where active disc has explicit available allocation", () => {
    const multiPlan: BuildPlanResult = {
      ...dummyPlan,
      discs: [
        { id: "disc_1", label: "DISC_001", filesCount: 2, totalBytes: 10000000000, formattedSize: "10 GB", destinationPath: "D:\\" },
        { id: "disc_5", label: "DISC_005", filesCount: 2, totalBytes: 10000000000, formattedSize: "10 GB", destinationPath: "H:\\" },
      ],
      destinations: [
        { destinationId: "dest_0", path: "D:\\", order: 0, usableCapacity: 25000000000, plannedBytes: 10000000000, estimatedThumbnailBytes: 0, projectedTotalBytes: 10000000000, remainingCapacity: 0, filesCount: 2, discs: ["DISC_001"], status: "full" },
        { destinationId: "dest_1", path: "H:\\", order: 1, usableCapacity: 25000000000, plannedBytes: 10000000000, estimatedThumbnailBytes: 0, projectedTotalBytes: 10000000000, remainingCapacity: 15000000000, filesCount: 2, discs: ["DISC_005"], status: "active" },
      ],
    };

    const destinations: DestinationConfig[] = [
      { id: "dest_0", path: "D:\\", order: 0, status: "exhausted", usableBytes: 0 },
      { id: "dest_1", path: "H:\\", order: 1, status: "validated", usableBytes: 25000000000 },
    ];

    const activeDest = resolveActiveDestination("DISC_005", multiPlan, destinations);
    expect(activeDest).toBe("H:\\");
  });

  it("Condition D: All destinations exhausted or unavailable returns neutral 'Destination unavailable'", () => {
    const destinations: DestinationConfig[] = [
      { id: "dest_0", path: "D:\\", order: 0, status: "exhausted", usableBytes: 0 },
      { id: "dest_1", path: "H:\\", order: 1, status: "unavailable", usableBytes: 0 },
    ];

    const activeDest = resolveActiveDestination("DISC_005", dummyPlan, destinations);
    expect(activeDest).toBe("Destination unavailable");
  });

  it("Condition E: Indeterminate volume (empty currentDisc) returns 'Determining destination' when destinations are available", () => {
    const destinations: DestinationConfig[] = [
      { id: "dest_0", path: "H:\\", order: 0, status: "configured", usableBytes: 25000000000 },
    ];

    const activeDest = resolveActiveDestination("", dummyPlan, destinations);
    expect(activeDest).toBe("Determining destination");
  });

  it("Condition F: Empty destination list returns 'Destination unavailable'", () => {
    const activeDest = resolveActiveDestination("DISC_005", dummyPlan, []);
    expect(activeDest).toBe("Destination unavailable");
  });

  it("Condition G: Normal single-destination build with usable destination returns configured path", () => {
    const destinations: DestinationConfig[] = [
      { id: "dest_0", path: "D:\\", order: 0, status: "configured", usableBytes: 50000000000 },
    ];

    const activeDest = resolveActiveDestination("DISC_001", dummyPlan, destinations);
    expect(activeDest).toBe("D:\\");
  });
});
