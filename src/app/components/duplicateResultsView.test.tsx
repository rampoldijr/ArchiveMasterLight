import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DuplicateResultsView,
  ResultFileRows,
  ThumbGrid,
  type DuplicateResultsViewProps,
  type EngineResult,
} from "./DuplicateResultsView";
import { DuplicateResultsView as BarrelDuplicateResultsView } from "./ui/design";
import { DEFAULT_RESULT_FILTERS, type ResultRow, type SummaryMetrics } from "./resultsPresentation";
import { FILE_ACTION_DEFS, type FileActionId, type FileActionState } from "./fileActionCommands";

const mockDefaultActionStates: Record<FileActionId, FileActionState> = FILE_ACTION_DEFS.reduce(
  (acc, def) => ({ ...acc, [def.id]: { enabled: true, reason: null } }),
  {} as Record<FileActionId, FileActionState>
);

const mockSummaryMetrics: SummaryMetrics = {
  totalFiles: 10,
  totalGroups: 2,
  totalSavings: 2048,
  tierCounts: {
    exact: 1,
    exact_visual: 1,
    near: 0,
    possible: 0,
  },
  crossRootGroupsCount: 0,
  uniqueRoots: ["C:\\Photos"],
};

const mockRows: ResultRow[] = [
  {
    path: "C:\\Photos\\img1.jpg",
    name: "img1.jpg",
    folder: "C:\\Photos",
    drive: "C:",
    groupId: "group-1",
    groupIndex: 0,
    classification: "exact",
    size: 1024,
    created: 1600000000000,
    modified: 1600000000000,
    fileType: "image",
    ext: "jpg",
    root: "C:\\Photos",
  },
  {
    path: "C:\\Photos\\img2.jpg",
    name: "img2.jpg",
    folder: "C:\\Photos",
    drive: "C:",
    groupId: "group-1",
    groupIndex: 0,
    classification: "exact",
    size: 1024,
    created: 1600000000000,
    modified: 1600000000000,
    fileType: "image",
    ext: "jpg",
    root: "C:\\Photos",
  },
  {
    path: "C:\\Photos\\img3.png",
    name: "img3.png",
    folder: "C:\\Photos",
    drive: "C:",
    groupId: "group-2",
    groupIndex: 1,
    classification: "exact_visual",
    size: 4096,
    created: 1600000000000,
    modified: 1600000000000,
    fileType: "image",
    ext: "png",
    root: "C:\\Photos",
  },
  {
    path: "C:\\Photos\\img4.png",
    name: "img4.png",
    folder: "C:\\Photos",
    drive: "C:",
    groupId: "group-2",
    groupIndex: 1,
    classification: "exact_visual",
    size: 4096,
    created: 1600000000000,
    modified: 1600000000000,
    fileType: "image",
    ext: "png",
    root: "C:\\Photos",
  },
];

const mockResult: EngineResult = {
  ok: true,
  totalFiles: 10,
  groups: [
    {
      id: "group-1",
      type: "exact",
      classification: "exact",
      similarity: 100,
      totalSize: 2048,
      potentialSavings: 1024,
      files: [
        { path: "C:\\Photos\\img1.jpg", name: "img1.jpg", size: 1024 },
        { path: "C:\\Photos\\img2.jpg", name: "img2.jpg", size: 1024 },
      ],
    },
    {
      id: "group-2",
      type: "visual",
      classification: "exact_visual",
      similarity: 99,
      totalSize: 8192,
      potentialSavings: 4096,
      matchReason: "Visual match with high confidence",
      signals: {
        qualityScore: 99,
        dctSimilarity: 98,
        dHashSimilarity: 100,
        signalAgreement: "strong",
        bestOrientation: 90,
        bestOrientationLabel: "90° clockwise",
        confidence: "high",
        confidenceScore: 99,
        geometryConsistency: 100,
        sensitivity: 85,
        threshold: 84,
      },
      files: [
        { path: "C:\\Photos\\img3.png", name: "img3.png", size: 4096 },
        { path: "C:\\Photos\\img4.png", name: "img4.png", size: 4096 },
      ],
    },
  ],
  cacheHits: 8,
  cacheMisses: 2,
  cacheHitRatePercent: 80,
  rootPairSummary: [
    { pair: "Photos - Photos", rootA: "C:\\Photos", rootB: "C:\\Photos", count: 2, crossRoot: false },
  ],
};

function createDefaultProps(overrides: Partial<DuplicateResultsViewProps> = {}): DuplicateResultsViewProps {
  return {
    result: mockResult,
    isCancelled: false,
    isPartial: false,
    errorCount: 0,
    folders: ["C:\\Photos"],
    summaryMetrics: mockSummaryMetrics,
    presentRows: mockRows,
    visibleRows: mockRows,
    resultFilters: DEFAULT_RESULT_FILTERS,
    setResultFilters: vi.fn(),
    viewMode: "details",
    setViewMode: vi.fn(),
    sortKey: "group",
    setSortKey: vi.fn(),
    groupBy: "group",
    setGroupBy: vi.fn(),
    filtersOpen: false,
    setFiltersOpen: vi.fn(),
    activeFilterCount: 0,
    groupPage: 1,
    setGroupPage: vi.fn(),
    GROUP_PAGE_SIZE: 50,
    selectedPaths: new Set<string>(),
    togglePath: vi.fn(),
    selectAll: vi.fn(),
    handleSelectPossible: vi.fn(),
    clearSelection: vi.fn(),
    possibleCount: 2,
    cleanableCount: 1,
    hasSelection: false,
    selectedCount: 0,
    selectedSize: 0,
    deleteMarkedFiles: vi.fn(),
    fileActionsOpen: false,
    setFileActionsOpen: vi.fn(),
    fileActionsPos: { x: 0, y: 0 },
    setFileActionsPos: vi.fn(),
    fileActionsRef: { current: null },
    actionStates: mockDefaultActionStates,
    actionBusy: false,
    fileActionHandlers: FILE_ACTION_DEFS.reduce((acc, def) => ({ ...acc, [def.id]: vi.fn() }), {} as Record<FileActionId, () => void>),
    compareTarget: null,
    openCompare: vi.fn(),
    keeperByGroup: new Map([["group-1", "C:\\Photos\\img1.jpg"]]),
    setKeeper: vi.fn(),
    expandedSignals: new Set<string>(["group-2"]),
    toggleSignals: vi.fn(),
    selectGroup: vi.fn(),
    thumbCache: {},
    getThumb: vi.fn().mockResolvedValue({ ok: true }),
    addThumb: vi.fn(),
    ...overrides,
  };
}

describe("Phase D — DuplicateResultsView Unit & Presentation Tests", () => {
  it("is exported cleanly from ui/design barrel", () => {
    expect(BarrelDuplicateResultsView).toBe(DuplicateResultsView);
  });

  it("renders Level 1 Summary Metrics and Classification Tiers correctly", () => {
    const props = createDefaultProps();
    const html = renderToStaticMarkup(<DuplicateResultsView {...props} />);

    expect(html).toContain("Duplicate Analysis Results");
    expect(html).toContain("Files analysed");
    expect(html).toContain("Duplicate groups");
    expect(html).toContain("Potential savings");
    expect(html).toContain("Classification Tiers:");
    expect(html).toContain("Exact:");
    expect(html).toContain("Exact Visual:");
    expect(html).toContain("Visual Signature Cache: 8 hits / 2 misses");
  });

  it("renders Cancelled State accurately when analysis was interrupted", () => {
    const props = createDefaultProps({ isCancelled: true });
    const html = renderToStaticMarkup(<DuplicateResultsView {...props} />);

    expect(html).toContain("Analysis cancelled");
    expect(html).toContain("10 files scanned before cancellation");
    expect(html).toContain("2 groups found so far");
  });

  it("renders Warning banner when analysis completed with partial errors", () => {
    const props = createDefaultProps({ isPartial: true, errorCount: 3 });
    const html = renderToStaticMarkup(<DuplicateResultsView {...props} />);

    expect(html).toContain("Analysis completed with errors (3 files could not be read)");
  });

  it("renders Zero Duplicate Files Found state when result contains 0 groups", () => {
    const emptyResult: EngineResult = { ok: true, totalFiles: 15, groups: [] };
    const emptyMetrics: SummaryMetrics = {
      totalFiles: 15,
      totalGroups: 0,
      totalSavings: 0,
      tierCounts: { exact: 0, exact_visual: 0, near: 0, possible: 0 },
      crossRootGroupsCount: 0,
      uniqueRoots: ["C:\\Photos"],
    };
    const props = createDefaultProps({
      result: emptyResult,
      summaryMetrics: emptyMetrics,
      presentRows: [],
      visibleRows: [],
    });
    const html = renderToStaticMarkup(<DuplicateResultsView {...props} />);

    expect(html).toContain("No duplicate files found");
    expect(html).toContain("ArchiveMaster analysed 15 files and found no confirmed duplicate groups");
  });

  it("renders Filtered Zero State when active filters yield no visible rows", () => {
    const props = createDefaultProps({
      visibleRows: [],
      presentRows: mockRows,
    });
    const html = renderToStaticMarkup(<DuplicateResultsView {...props} />);

    expect(html).toContain("No duplicates match current filters");
    expect(html).toContain("None of the 4 duplicate files in 2 groups matched");
    expect(html).toContain("Clear Filters &amp; Search");
  });

  it("renders Level 2 Explorer-style tables with details and keeper indicators", () => {
    const props = createDefaultProps({ viewMode: "details" });
    const html = renderToStaticMarkup(<DuplicateResultsView {...props} />);

    expect(html).toContain("File Name");
    expect(html).toContain("Folder");
    expect(html).toContain("Drive");
    expect(html).toContain("Group");
    expect(html).toContain("img1.jpg");
    expect(html).toContain("KEEP");
  });

  it("renders Level 3 Perceptual Signals Breakdown drawer with accurate metric mappings", () => {
    const props = createDefaultProps({ expandedSignals: new Set(["group-2"]) });
    const html = renderToStaticMarkup(<DuplicateResultsView {...props} />);

    expect(html).toContain("Perceptual Signals Breakdown &amp; Quality Telemetry");
    expect(html).toContain("Match Quality");
    expect(html).toContain("99%");
    expect(html).toContain("DCT / pHash");
    expect(html).toContain("98%");
    expect(html).toContain("Gradient / dHash");
    expect(html).toContain("100%");
    expect(html).toMatch(/strong/i);
    expect(html).toContain("90° clockwise");
    expect(html).toContain("Sensitivity: 85%");
    expect(html).toContain("Geometry: 100%");
  });

  it("renders pagination controls when group count exceeds GROUP_PAGE_SIZE", () => {
    const largeGroups = Array.from({ length: 120 }, (_, i) => ({
      id: `group-${i + 1}`,
      type: "exact",
      classification: "exact",
      totalSize: 200,
      potentialSavings: 100,
      files: [
        { path: `C:\\f${i}-1.txt`, name: `f${i}-1.txt`, size: 100 },
        { path: `C:\\f${i}-2.txt`, name: `f${i}-2.txt`, size: 100 },
      ],
    }));
    const largeRows: ResultRow[] = largeGroups.flatMap((g, i) =>
      g.files.map((f) => ({
        path: f.path,
        name: f.name,
        folder: "C:\\",
        drive: "C:",
        groupId: g.id,
        groupIndex: i,
        classification: "exact",
        size: f.size,
        created: 0,
        modified: 0,
        fileType: "file",
        ext: "txt",
      }))
    );

    const largeResult: EngineResult = { ok: true, totalFiles: 240, groups: largeGroups };
    const props = createDefaultProps({
      result: largeResult,
      presentRows: largeRows,
      visibleRows: largeRows,
      groupPage: 2,
      GROUP_PAGE_SIZE: 50,
    });
    const html = renderToStaticMarkup(<DuplicateResultsView {...props} />);

    expect(html).toContain("Showing groups 51–100 of 120 visible");
    expect(html).toContain("Page 2 of 3");
    expect(html).toContain("Previous Page");
    expect(html).toContain("Next Page");
  });

  it("renders Thumbnail Grid when viewMode is thumbnails", () => {
    const html = renderToStaticMarkup(
      <ThumbGrid
        rows={mockRows.slice(0, 2)}
        selected={new Set(["C:\\Photos\\img1.jpg"])}
        onToggle={vi.fn()}
        isKeeper={(p) => p === "C:\\Photos\\img1.jpg"}
        cache={{}}
        getThumbnail={vi.fn().mockResolvedValue({ ok: true })}
        onThumbLoad={vi.fn()}
      />
    );

    expect(html).toContain("img1.jpg");
    expect(html).toContain("KEEP");
  });

  it("renders Explorer rows in compact mode cleanly", () => {
    const html = renderToStaticMarkup(
      <ResultFileRows
        rows={mockRows.slice(0, 2)}
        view="compact"
        selected={new Set()}
        onToggle={vi.fn()}
        isKeeper={() => false}
      />
    );

    expect(html).toContain("File");
    expect(html).toContain("Size");
    expect(html).not.toContain("File Created");
  });
});
