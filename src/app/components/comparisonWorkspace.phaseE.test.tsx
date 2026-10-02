import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ComparisonWorkspace from "./ComparisonWorkspace";
import { CandidateSelector, type CandidateItem } from "./CandidateSelector";
import { resolveComparisonType, isTextFile, isPdfFile, isChromiumRenderableImage } from "./comparisonMath";

describe("Phase E — Comparison Workspace Foundation Tests", () => {
  const sampleFiles = [
    {
      path: "C:\\Data\\fileA.bin",
      name: "fileA.bin",
      size: 1024,
      kind: "file",
      fileType: "binary",
      extension: "bin",
      modifiedAt: "2026-01-01T12:00:00.000Z",
    },
    {
      path: "C:\\Data\\fileB.bin",
      name: "fileB.bin",
      size: 1024,
      kind: "file",
      fileType: "binary",
      extension: "bin",
      modifiedAt: "2026-01-01T12:05:00.000Z",
    },
    {
      path: "C:\\Data\\fileC.bin",
      name: "fileC.bin",
      size: 1024,
      kind: "file",
      fileType: "binary",
      extension: "bin",
      modifiedAt: "2026-01-01T12:10:00.000Z",
    },
  ] as unknown as FileSystemEntry[];

  it("E-01: Neutral comparison terminology before keeper decision (Selection is intent, never permission)", () => {
    // When keeperPath is undefined, both viewports must be presented neutrally
    const html = renderToStaticMarkup(
      <ComparisonWorkspace
        files={sampleFiles.slice(0, 2)}
        onClose={vi.fn()}
      />
    );

    // Reference File A and Candidate File B are present
    expect(html).toContain("FILE A · REFERENCE");
    expect(html).toContain("FILE B · CANDIDATE");

    // No Keeper badge should be present before user choice
    expect(html).not.toContain("Keeper ✓");
  });

  it("E-02: Designated Keeper displays Keeper badge when keeperPath is provided", () => {
    const html = renderToStaticMarkup(
      <ComparisonWorkspace
        files={sampleFiles.slice(0, 2)}
        keeperPath="C:\\Data\\fileA.bin"
        onClose={vi.fn()}
      />
    );

    // Keeper badge is shown for fileA
    expect(html).toContain("Keeper ✓");
  });

  it("E-03: Advisory recommendation displays RECOMMENDED badge without setting keeper", () => {
    const mockGroup = {
      id: "grp-1",
      type: "exact",
      similarity: 100,
      files: sampleFiles.slice(0, 2),
      recommendedIdx: 0,
      totalSize: 2048,
      potentialSavings: 1024,
    } as unknown as DuplicateGroup;

    const html = renderToStaticMarkup(
      <ComparisonWorkspace
        files={sampleFiles.slice(0, 2)}
        duplicateGroup={mockGroup}
        onClose={vi.fn()}
      />
    );

    // Shows RECOMMENDED
    expect(html).toContain("RECOMMENDED");
    // No keeper designation
    expect(html).not.toContain("Keeper ✓");
  });

  it("E-04: 3+ file group renders CandidateSelector with accessible candidate switching", () => {
    const onChooseKeeper = vi.fn();
    const html = renderToStaticMarkup(
      <ComparisonWorkspace
        files={sampleFiles}
        onClose={vi.fn()}
        onChooseKeeper={onChooseKeeper}
      />
    );

    // Candidate selector toolbar should be rendered for 3 files
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain("Select candidate file");

    // Candidates list should have fileB and fileC
    expect(html).toContain("fileB.bin");
    expect(html).toContain("fileC.bin");
  });

  it("E-05: CandidateSelector renders segmented pill bar for <= 4 candidates and dropdown for > 4", () => {
    const fewCandidates: CandidateItem[] = [
      { path: "C:\\1.jpg", name: "1.jpg", size: 100 },
      { path: "C:\\2.jpg", name: "2.jpg", size: 200 },
      { path: "C:\\3.jpg", name: "3.jpg", size: 300 },
    ];
    const htmlFew = renderToStaticMarkup(
      <CandidateSelector
        candidates={fewCandidates}
        selectedPath="C:\\1.jpg"
        onSelect={vi.fn()}
      />
    );
    expect(htmlFew).toContain('role="radiogroup"');

    const manyCandidates: CandidateItem[] = Array.from({ length: 6 }, (_, i) => ({
      path: `C:\\file${i}.jpg`,
      name: `file${i}.jpg`,
      size: 1000 * (i + 1),
    }));
    const htmlMany = renderToStaticMarkup(
      <CandidateSelector
        candidates={manyCandidates}
        selectedPath="C:\\file0.jpg"
        onSelect={vi.fn()}
      />
    );
    expect(htmlMany).toContain('role="region"');
    expect(htmlMany).toContain("select");
  });

  it("E-06: Media dispatcher correctly routes comparison types", () => {
    expect(resolveComparisonType("image", ".jpg")).toBe("image");
    expect(resolveComparisonType("image", ".png")).toBe("image");
    expect(resolveComparisonType("video", ".mp4")).toBe("video");
    expect(resolveComparisonType("document", ".pdf")).toBe("pdf");
    expect(resolveComparisonType("document", ".txt")).toBe("text");
    expect(resolveComparisonType("archive", ".zip")).toBe("generic");

    expect(isTextFile(".txt")).toBe(true);
    expect(isTextFile(".json")).toBe(true);
    expect(isTextFile(".exe")).toBe(false);

    expect(isPdfFile(".pdf")).toBe(true);
    expect(isPdfFile(".doc")).toBe(false);

    expect(isChromiumRenderableImage(".jpg")).toBe(true);
    expect(isChromiumRenderableImage(".png")).toBe(true);
    expect(isChromiumRenderableImage(".webp")).toBe(true);
    expect(isChromiumRenderableImage(".heic")).toBe(false);
  });

  it("E-07: Action bar buttons and controls are rendered honestly", () => {
    const html = renderToStaticMarkup(
      <ComparisonWorkspace
        files={sampleFiles.slice(0, 2)}
        onKeepBoth={vi.fn()}
        onSkipGroup={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(html).toContain("Keep All");
    expect(html).toContain("Skip");
    expect(html).toContain("Delete Marked Files");
    expect(html).toContain("Close");
  });

  it("E-08: Level 1 & Level 2 Perceptual Signal Breakdown is rendered if signals are present", () => {
    const mockVisualGroup = {
      id: "grp-visual",
      type: "visual",
      classification: "exact_visual",
      similarity: 99,
      files: sampleFiles.slice(0, 2),
      signals: {
        qualityScore: 99,
        dctSimilarity: 99,
        dHashSimilarity: 100,
        signalAgreement: "strong",
        confidence: "high",
        bestOrientation: 0,
        bestOrientationLabel: "0° (Original)",
      },
      totalSize: 2048,
      potentialSavings: 1024,
    } as unknown as DuplicateGroup;

    const html = renderToStaticMarkup(
      <ComparisonWorkspace
        files={sampleFiles.slice(0, 2)}
        duplicateGroup={mockVisualGroup}
        onClose={vi.fn()}
      />
    );

    expect(html).toContain("Match Quality:");
    expect(html).toContain("99%");
    expect(html).toContain("Agreement:");
    expect(html).toContain("strong");
  });

  it("E-09: Snapshot context & group navigation indicator renders Group X / Y and Previous/Next buttons", () => {
    const onPreviousGroup = vi.fn();
    const onNextGroup = vi.fn();

    const html = renderToStaticMarkup(
      <ComparisonWorkspace
        files={sampleFiles.slice(0, 2)}
        onClose={vi.fn()}
        groupCurrent={3}
        groupTotal={10}
        canPreviousGroup={true}
        canNextGroup={true}
        onPreviousGroup={onPreviousGroup}
        onNextGroup={onNextGroup}
      />
    );

    expect(html).toContain("Group 3 / 10");
    expect(html).toContain("← Previous");
    expect(html).toContain("Next →");
  });

  it("E-10: Empty state and missing file states are handled cleanly without exceptions", () => {
    const htmlEmpty = renderToStaticMarkup(
      <ComparisonWorkspace
        files={[]}
        onClose={vi.fn()}
      />
    );
    expect(htmlEmpty).toContain("No files selected for comparison");

    const singleFile: FileSystemEntry[] = [sampleFiles[0]];
    const htmlSingle = renderToStaticMarkup(
      <ComparisonWorkspace
        files={singleFile}
        onClose={vi.fn()}
      />
    );
    expect(htmlSingle).toContain("FILE A");
  });
});
