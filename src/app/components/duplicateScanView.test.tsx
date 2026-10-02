import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DuplicateScanView,
  progressLabel,
  progressPhaseDescription,
  type DuplicateScanProgress,
} from "./DuplicateScanView";
import { DuplicateScanView as BarrelDuplicateScanView } from "./ui/design";

describe("Phase C — DuplicateScanView Unit & Presentation Tests", () => {
  it("is exported cleanly from ui/design barrel", () => {
    expect(BarrelDuplicateScanView).toBe(DuplicateScanView);
  });

  it("progressLabel maps known engine phases accurately", () => {
    expect(progressLabel("scanning")).toBe("Scanning");
    expect(progressLabel("scanned")).toBe("Indexing");
    expect(progressLabel("grouped")).toBe("Grouping");
    expect(progressLabel("hashing")).toBe("Hashing");
    expect(progressLabel("complete")).toBe("Complete");
    expect(progressLabel(undefined)).toBe("Preparing");
    expect(progressLabel("custom_phase")).toBe("custom_phase");
  });

  it("progressPhaseDescription provides informative hierarchy text", () => {
    expect(progressPhaseDescription("scanning", false)).toContain("Traversing directory trees");
    expect(progressPhaseDescription("hashing", false)).toContain("Computing authoritative SHA-256");
    expect(progressPhaseDescription("complete", false)).toContain("Finalizing analysis");
    expect(progressPhaseDescription("scanning", true)).toBe("Stopping scan gracefully — preserving partial results…");
  });

  it("renders idle / ready state correctly with disabled Start when foldersCount is 0", () => {
    const html = renderToStaticMarkup(
      <DuplicateScanView
        page="setup"
        progress={null}
        cancelling={false}
        foldersCount={0}
        onStartScan={vi.fn()}
        onRequestCancel={vi.fn()}
      />
    );

    expect(html).toContain("Start analysis");
    expect(html).toContain("disabled");
    expect(html).toContain("Select at least one folder or drive above to start");
  });

  it("enables Start analysis when foldersCount > 0 in setup state", () => {
    const html = renderToStaticMarkup(
      <DuplicateScanView
        page="setup"
        progress={null}
        cancelling={false}
        foldersCount={2}
        onStartScan={vi.fn()}
        onRequestCancel={vi.fn()}
      />
    );

    expect(html).toContain("Start analysis");
    expect(html).not.toMatch(/\sdisabled=""|\sdisabled[>\s]/);
  });

  it("renders Re-run button when page is done and onRerun is provided", () => {
    const html = renderToStaticMarkup(
      <DuplicateScanView
        page="done"
        progress={null}
        cancelling={false}
        foldersCount={1}
        onStartScan={vi.fn()}
        onRequestCancel={vi.fn()}
        onRerun={vi.fn()}
      />
    );

    expect(html).toContain("Re-run");
  });

  it("renders active scanning state with discovered file counts", () => {
    const progress: DuplicateScanProgress = {
      phase: "scanning",
      scanned: 1420,
    };

    const html = renderToStaticMarkup(
      <DuplicateScanView
        page="running"
        progress={progress}
        cancelling={false}
        foldersCount={1}
        onStartScan={vi.fn()}
        onRequestCancel={vi.fn()}
      />
    );

    expect(html).toContain("Scanning");
    expect(html).toContain("1,420 files discovered");
    expect(html).toContain("Phase 1/2: Discovering files (1420 found)");
    expect(html).toContain("Cancel analysis");
    expect(html).toContain('role="region"');
  });

  it("renders active hashing state with progress percentage and ratio", () => {
    const progress: DuplicateScanProgress = {
      phase: "hashing",
      current: 450,
      total: 1000,
      scanned: 1000,
      groups: 12,
    };

    const html = renderToStaticMarkup(
      <DuplicateScanView
        page="running"
        progress={progress}
        cancelling={false}
        foldersCount={1}
        onStartScan={vi.fn()}
        onRequestCancel={vi.fn()}
      />
    );

    expect(html).toContain("Hashing");
    expect(html).toContain("450 / 1000 hashed");
    expect(html).toContain("12 candidate group(s)");
    expect(html).toContain("45%");
    expect(html).toContain("Phase 2/2: Hashing content (45%)");
  });

  it("handles cancelling state by disabling cancel button and showing warning indicator", () => {
    const progress: DuplicateScanProgress = {
      phase: "hashing",
      current: 200,
      total: 500,
    };

    const html = renderToStaticMarkup(
      <DuplicateScanView
        page="running"
        progress={progress}
        cancelling={true}
        foldersCount={1}
        onStartScan={vi.fn()}
        onRequestCancel={vi.fn()}
      />
    );

    expect(html).toContain("Cancelling…");
    expect(html).toContain("Stopping scan gracefully");
    expect(html).toContain("disabled");
  });

  it("renders error banner when errorMsg is present", () => {
    const html = renderToStaticMarkup(
      <DuplicateScanView
        page="done"
        progress={null}
        cancelling={false}
        foldersCount={1}
        errorMsg="Drive D:\ is not accessible."
        onStartScan={vi.fn()}
        onRequestCancel={vi.fn()}
      />
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("Drive D:\\ is not accessible.");
  });
});
