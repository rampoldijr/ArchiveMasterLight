import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CandidateSelector, type CandidateItem } from "./CandidateSelector";
import { CandidateSelector as BarrelCandidateSelector } from "./ui/design";

describe("CandidateSelector — Phase A Fluent Primitive", () => {
  const sampleCandidates: CandidateItem[] = [
    {
      path: "C:\\Data\\photos\\img_001.jpg",
      name: "img_001.jpg",
      size: 2 * 1024 * 1024,
      fileType: "image",
      isKeeper: true,
    },
    {
      path: "C:\\Data\\backup\\img_001_copy.jpg",
      name: "img_001_copy.jpg",
      size: 2 * 1024 * 1024,
      fileType: "image",
    },
    {
      path: "C:\\Data\\raw\\img_001_raw.jpg",
      name: "img_001_raw.jpg",
      size: 3 * 1024 * 1024,
      fileType: "image",
    },
  ];

  it("is correctly exported from ui/design barrel", () => {
    expect(BarrelCandidateSelector).toBe(CandidateSelector);
  });

  it("renders empty state gracefully with accessible status role", () => {
    const html = renderToStaticMarkup(<CandidateSelector candidates={[]} selectedPath="" onSelect={vi.fn()} />);
    expect(html).toContain('role="status"');
    expect(html).toContain("No candidate files available for comparison");
  });

  describe("Segmented Pill Mode (<= 4 candidates)", () => {
    it("renders segmented radiogroup with radio buttons for all candidates", () => {
      const html = renderToStaticMarkup(
        <CandidateSelector candidates={sampleCandidates} selectedPath={sampleCandidates[0].path} onSelect={vi.fn()} />
      );

      expect(html).toContain('role="radiogroup"');
      expect(html).toContain('aria-label="Select candidate file for comparison"');

      // 3 candidates -> 3 radio buttons
      const radioCount = (html.match(/role="radio"/g) || []).length;
      expect(radioCount).toBe(3);

      // Names and index numbers
      expect(html).toContain("img_001.jpg");
      expect(html).toContain("img_001_copy.jpg");
      expect(html).toContain("img_001_raw.jpg");
    });

    it("marks selected candidate with aria-checked=true and roving tabIndex=0", () => {
      const html = renderToStaticMarkup(
        <CandidateSelector candidates={sampleCandidates} selectedPath={sampleCandidates[1].path} onSelect={vi.fn()} />
      );

      // Candidate 1 (index 1 in array) selected
      expect(html).toMatch(/aria-checked="true"[^>]*>.*img_001_copy\.jpg/s);
      expect(html).toMatch(/tabindex="0"[^>]*>.*img_001_copy\.jpg/s);
    });

    it("displays non-color cues: candidate index, file size, and Keeper badge", () => {
      const html = renderToStaticMarkup(
        <CandidateSelector
          candidates={sampleCandidates}
          selectedPath={sampleCandidates[0].path}
          keeperPath={sampleCandidates[0].path}
          onSelect={vi.fn()}
        />
      );

      // Candidate 1 is keeper
      expect(html).toContain("Keeper");
      expect(html).toContain("2.00 MB");
      expect(html).toContain("3.00 MB");
    });

    it("applies disabled styling and attributes when disabled is true", () => {
      const html = renderToStaticMarkup(
        <CandidateSelector
          candidates={sampleCandidates}
          selectedPath={sampleCandidates[0].path}
          disabled={true}
          onSelect={vi.fn()}
        />
      );

      expect(html).toContain("cursor-not-allowed");
      expect(html).toContain("disabled");
    });
  });

  describe("Dropdown Mode (> 4 candidates)", () => {
    const manyCandidates: CandidateItem[] = [
      { path: "C:\\f1.txt", name: "f1.txt", size: 1024, fileType: "document" },
      { path: "C:\\f2.txt", name: "f2.txt", size: 2048, fileType: "document" },
      { path: "C:\\f3.txt", name: "f3.txt", size: 4096, fileType: "document" },
      { path: "C:\\f4.txt", name: "f4.txt", size: 8192, fileType: "document" },
      { path: "C:\\f5.txt", name: "f5.txt", size: 16384, fileType: "document" },
    ];

    it("renders accessible dropdown when candidates count exceeds threshold", () => {
      const html = renderToStaticMarkup(
        <CandidateSelector
          candidates={manyCandidates}
          selectedPath={manyCandidates[2].path}
          keeperPath={manyCandidates[0].path}
          onSelect={vi.fn()}
        />
      );

      expect(html).toContain("<select");
      expect(html).toContain('id="candidate-selector-dropdown"');
      expect(html).toContain("f1.txt (1.00 KB) [KEEPER]");
      expect(html).toContain("f3.txt (4.00 KB)");
      expect(html).toContain("Candidate 3 of 5");
    });

    it("respects custom thresholdForDropdown prop", () => {
      const htmlPill = renderToStaticMarkup(
        <CandidateSelector
          candidates={sampleCandidates}
          selectedPath={sampleCandidates[0].path}
          thresholdForDropdown={5}
          onSelect={vi.fn()}
        />
      );
      expect(htmlPill).toContain('role="radiogroup"');
      expect(htmlPill).not.toContain("<select");

      const htmlDropdown = renderToStaticMarkup(
        <CandidateSelector
          candidates={sampleCandidates}
          selectedPath={sampleCandidates[0].path}
          thresholdForDropdown={2}
          onSelect={vi.fn()}
        />
      );
      expect(htmlDropdown).toContain("<select");
      expect(htmlDropdown).not.toContain('role="radiogroup"');
    });
  });
});
