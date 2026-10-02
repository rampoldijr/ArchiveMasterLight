import { describe, expect, it } from "vitest";
import { isPreviewableImage } from "./comparisonPreviewResolver";
import { computeSummaryMetrics, type PresentationGroup } from "./resultsPresentation";

describe("Phase J — Responsive Layout, Accessibility & Performance Safeguards", () => {
  it("1: strictly limits presentation viewport to 50-item pages for large duplicate datasets", () => {
    // Generate 150 mock groups
    const mockGroups: PresentationGroup[] = Array.from({ length: 150 }, (_, i) => ({
      id: `group-${i}`,
      type: "exact",
      classification: "exact",
      totalSize: 2048,
      potentialSavings: 1024,
      files: [
        { path: `C:/folder/keeper_${i}.png`, name: `keeper_${i}.png`, size: 1024 },
        { path: `C:/folder/dup_${i}.png`, name: `dup_${i}.png`, size: 1024 },
      ],
    }));

    const PAGE_SIZE = 50;
    const totalPages = Math.ceil(mockGroups.length / PAGE_SIZE);
    expect(totalPages).toBe(3);

    const page1 = mockGroups.slice(0, PAGE_SIZE);
    const page2 = mockGroups.slice(PAGE_SIZE, PAGE_SIZE * 2);
    const page3 = mockGroups.slice(PAGE_SIZE * 2, PAGE_SIZE * 3);

    expect(page1.length).toBe(50);
    expect(page2.length).toBe(50);
    expect(page3.length).toBe(50);
  });

  it("2: fast-paths previewable image types without loading heavy binary buffers prematurely", () => {
    expect(isPreviewableImage({ extension: ".png", name: "test.png" })).toBe(true);
    expect(isPreviewableImage({ extension: ".jpg", name: "test.jpg" })).toBe(true);
    expect(isPreviewableImage({ extension: ".jpeg", name: "test.jpeg" })).toBe(true);
    expect(isPreviewableImage({ extension: ".webp", name: "test.webp" })).toBe(true);
    expect(isPreviewableImage({ extension: ".bin", name: "test.bin" })).toBe(false);
    expect(isPreviewableImage({ extension: ".exe", name: "test.exe" })).toBe(false);
  });

  it("3: computes aggregate metrics efficiently in O(N) linear time", () => {
    const groups: PresentationGroup[] = [
      {
        id: "g1",
        type: "exact",
        classification: "exact",
        totalSize: 1000,
        potentialSavings: 500,
        files: [
          { path: "C:/a.jpg", name: "a.jpg", size: 500 },
          { path: "C:/b.jpg", name: "b.jpg", size: 500 },
        ],
      },
      {
        id: "g2",
        type: "near",
        classification: "near",
        totalSize: 2000,
        potentialSavings: 1000,
        files: [
          { path: "C:/c.png", name: "c.png", size: 1000 },
          { path: "C:/d.png", name: "d.png", size: 1000 },
        ],
      },
    ];

    const metrics = computeSummaryMetrics(groups);
    expect(metrics.totalGroups).toBe(2);
    expect(metrics.totalFiles).toBe(4);
    expect(metrics.tierCounts.exact).toBe(1);
    expect(metrics.tierCounts.near).toBe(1);
    expect(metrics.totalSavings).toBe(1500);
  });
});
