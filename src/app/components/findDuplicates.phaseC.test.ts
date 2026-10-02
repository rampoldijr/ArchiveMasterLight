import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { progressLabel, progressPhaseDescription } from "./DuplicateScanView";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pageContent = readFileSync(join(__dirname, "FindDuplicatesPage.tsx"), "utf8");
const scanViewContent = readFileSync(join(__dirname, "DuplicateScanView.tsx"), "utf8");

describe("Phase C — Find Duplicates Scan Workspace Architectural & Contract Tests", () => {
  describe("1. Scan State & Phase Mapping", () => {
    it("preserves authoritative progress phase labels", () => {
      expect(progressLabel("scanning")).toBe("Scanning");
      expect(progressLabel("scanned")).toBe("Indexing");
      expect(progressLabel("grouped")).toBe("Grouping");
      expect(progressLabel("hashing")).toBe("Hashing");
      expect(progressLabel("complete")).toBe("Complete");
      expect(progressLabel(undefined)).toBe("Preparing");
    });

    it("maps descriptive subtitles for all supported lifecycle phases", () => {
      expect(progressPhaseDescription("scanning", false)).toMatch(/Traversing/);
      expect(progressPhaseDescription("scanned", false)).toMatch(/Indexing/i);
      expect(progressPhaseDescription("grouped", false)).toMatch(/Clustering/i);
      expect(progressPhaseDescription("hashing", false)).toMatch(/SHA-256/);
      expect(progressPhaseDescription("complete", false)).toMatch(/Finalizing/);
      expect(progressPhaseDescription("scanning", true)).toMatch(/Stopping scan gracefully/);
    });
  });

  describe("2. Progress Hierarchy & Metric Invariants", () => {
    it("DuplicateScanView exposes multi-tier layout (Primary state, metrics grid, progress bar, error banner)", () => {
      expect(scanViewContent).toMatch(/Files Discovered/);
      expect(scanViewContent).toMatch(/Content Hashed/);
      expect(scanViewContent).toMatch(/Candidate Groups/);
      expect(scanViewContent).toMatch(/ProgressBar/);
      expect(scanViewContent).toMatch(/role="status"/);
      expect(scanViewContent).toMatch(/aria-live="polite"/);
    });

    it("never manufactures artificial 100% progress during discovery or indexing", () => {
      // Progress percent calculation is guarded strictly by isHashing && hasTotal
      expect(scanViewContent).toMatch(/isHashing && hasTotal \? Math\.round\(\(currentHashed \/ totalFiles\) \* 100\) : undefined/);
    });
  });

  describe("3. Cancellation Protocol Invariants", () => {
    it("preserves explicit cancellation confirmation and prevents optimistic cancelled state", () => {
      expect(pageContent).toMatch(/Cancel Analysis\?/);
      expect(pageContent).toMatch(/Continue/);
      expect(pageContent).toMatch(/setCancelConfirm\(true\)/);
      expect(pageContent).toMatch(/Cancelling…/);
      expect(pageContent).toMatch(/api\?\.cancelDuplicateAnalysis/);
    });

    it("disables cancellation trigger button once cancellation is pending", () => {
      expect(scanViewContent).toMatch(/disabled=\{cancelling\}/);
    });
  });

  describe("4. Execution Actions & Safety Bounds", () => {
    it("guards Start action when no folder or drive is selected", () => {
      expect(scanViewContent).toMatch(/disabled=\{foldersCount === 0\}/);
    });

    it("resets cancelling and selection flags on new scan start", () => {
      expect(pageContent).toMatch(/setCancelling\(false\)/);
      expect(pageContent).toMatch(/setCancelConfirm\(false\)/);
      expect(pageContent).toMatch(/setSelectedPaths\(new Set\(\)\)/);
      expect(pageContent).toMatch(/setPage\("running"\)/);
    });
  });

  describe("5. Accessibility & Fluent Design Standards", () => {
    it("contains accessible roles, aria-labels, and polite live regions", () => {
      expect(scanViewContent).toMatch(/role="region"/);
      expect(scanViewContent).toMatch(/aria-label="Scan in progress"/);
      expect(scanViewContent).toMatch(/role="status"/);
      expect(scanViewContent).toMatch(/aria-live="polite"/);
      expect(scanViewContent).toMatch(/role="alert"/);
    });
  });
});
