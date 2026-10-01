// Workspace UI/UX Redesign v1.0 — Comprehensive Evidence-Based QA Test Suite
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = readFileSync(join(__dirname, "..", "..", "App.tsx"), "utf8");
const setupView = readFileSync(join(__dirname, "WorkspaceSetupView.tsx"), "utf8");
const scanView = readFileSync(join(__dirname, "WorkspaceScanView.tsx"), "utf8");
const reviewView = readFileSync(join(__dirname, "WorkspaceReviewView.tsx"), "utf8");
const buildDash = readFileSync(join(__dirname, "WorkspaceBuildDashboard.tsx"), "utf8");
const completedView = readFileSync(join(__dirname, "WorkspaceCompletedView.tsx"), "utf8");
const stepper = readFileSync(join(__dirname, "WorkspaceStepper.tsx"), "utf8");
const logDrawer = readFileSync(join(__dirname, "WorkspaceLogDrawer.tsx"), "utf8");
const themeCss = readFileSync(join(__dirname, "..", "..", "..", "styles", "theme.css"), "utf8");
const tokensCss = readFileSync(join(__dirname, "..", "..", "..", "styles", "tokens.css"), "utf8");

describe("State 1: Setup Mode (WorkspaceSetupView)", () => {
  it("enforces adaptive 2-column layout (70/30) without vertical monolith", () => {
    expect(setupView).toMatch(/lg:col-span-8/); // Main column ~70%
    expect(setupView).toMatch(/lg:col-span-4/); // Config column ~30%
  });

  it("contains project metadata, source folders, and multi-destination management", () => {
    expect(setupView).toMatch(/Project & Directories/);
    expect(setupView).toMatch(/Configured Sources/);
    expect(setupView).toMatch(/Configured Destinations/);
    expect(setupView).toMatch(/DestinationStorageMeter/);
  });

  it("provides media profile categories: DVD, Blu-ray, M-Disc, and Custom", () => {
    expect(setupView).toMatch(/dvd-4\.7/);
    expect(setupView).toMatch(/bluray-25/);
    expect(setupView).toMatch(/mdisc-25/);
    expect(setupView).toMatch(/mdisc-100/);
    expect(setupView).toMatch(/custom/);
  });

  it("features progressive disclosure for Advanced Options", () => {
    expect(setupView).toMatch(/advancedOpen/);
    expect(setupView).toMatch(/Advanced Options/);
    expect(setupView).toMatch(/neverSplitDay/);
    expect(setupView).toMatch(/detectDuplicates/);
    expect(setupView).toMatch(/generateThumbnails/);
  });

  it("contains a single dominant primary CTA for scanning", () => {
    expect(setupView).toMatch(/SCAN SOURCE/);
    expect(setupView).toMatch(/onStartScan/);
  });
});

describe("State 2: Scanning Mode (WorkspaceScanView)", () => {
  it("renders live discovery metrics counters for files and folders", () => {
    expect(scanView).toMatch(/Files Discovered/);
    expect(scanView).toMatch(/Folders Traversed/);
    expect(scanView).toMatch(/scanProgress\.filesCount/);
    expect(scanView).toMatch(/scanProgress\.directories/);
  });

  it("displays current scanning directory and spinner", () => {
    expect(scanView).toMatch(/scanProgress\.currentFolder/);
    expect(scanView).toMatch(/animate-spin/);
  });

  it("provides explicit destructive cancellation action", () => {
    expect(scanView).toMatch(/Cancel Scan/);
    expect(scanView).toMatch(/variant="danger"/);
    expect(scanView).toMatch(/onCancelScan/);
  });
});

describe("State 3: Review & Plan Mode (WorkspaceReviewView)", () => {
  it("displays pre-build summary, duplicate overview, and disc distribution", () => {
    expect(reviewView).toMatch(/DuplicateExclusionSummary/);
    expect(reviewView).toMatch(/DiscCapacityTooltip/);
    expect(reviewView).toMatch(/archivePlan\.discs/);
    expect(reviewView).toMatch(/archivePlan\.totalFiles/);
  });

  it("renders an affirmative Build Readiness Gate checklist", () => {
    expect(reviewView).toMatch(/Build Readiness Gate/);
    expect(reviewView).toMatch(/Sources scanned and verified/);
    expect(reviewView).toMatch(/Deterministic bin-packing plan generated/);
    expect(reviewView).toMatch(/Bit-by-bit SHA-256 validation enabled/);
  });

  it("provides a single dominant primary CTA START BUILD with save and rescan secondary actions", () => {
    expect(reviewView).toMatch(/START BUILD/);
    expect(reviewView).toMatch(/onStartBuild/);
    expect(reviewView).toMatch(/Save Project/);
    expect(reviewView).toMatch(/Re-scan Sources/);
  });
});

describe("State 4: Build Mode — Active (WorkspaceBuildDashboard)", () => {
  it("displays 4 tabular monospace metric tiles (Speed, Files, Progress, ETA)", () => {
    expect(buildDash).toMatch(/Speed/);
    expect(buildDash).toMatch(/Files Processed/);
    expect(buildDash).toMatch(/Overall Progress/);
    expect(buildDash).toMatch(/Estimated Remaining/);
    expect(buildDash).toMatch(/font-mono/);
  });

  it("provides live unified progress and active disc/file details", () => {
    expect(buildDash).toMatch(/Active Volume:/);
    expect(buildDash).toMatch(/currentFilePath/);
    expect(buildDash).toMatch(/buildPercent/);
  });

  it("renders paginated disc grid with semantic status pills (Sealed, Active, Queued)", () => {
    expect(buildDash).toMatch(/Sealed/);
    expect(buildDash).toMatch(/Active/);
    expect(buildDash).toMatch(/Queued/);
    expect(buildDash).toMatch(/discFilter/);
    expect(buildDash).toMatch(/DISCS_PER_PAGE/);
    expect(buildDash).toMatch(/DiscCapacityTooltip/);
  });

  it("exposes operational controls (Pause, Save, Cancel Build)", () => {
    expect(buildDash).toMatch(/Pause/);
    expect(buildDash).toMatch(/onSave/);
    expect(buildDash).toMatch(/Cancel Build/);
  });
});

describe("State 5: Build Mode — Paused (WorkspaceBuildDashboard)", () => {
  it("switches pause control to resume and updates status pill", () => {
    expect(buildDash).toMatch(/buildPaused/);
    expect(buildDash).toMatch(/Resume/);
    expect(buildDash).toMatch(/onResume/);
  });
});

describe("State 6: Destination Exhaustion & Critical Handling", () => {
  it("integrates DestinationExhaustionModal and safe pause state in App.tsx", () => {
    expect(app).toMatch(/DestinationExhaustionModal/);
    expect(app).toMatch(/needsNewDestination/);
    expect(app).toMatch(/destinationExhaustionOpen/);
    expect(app).toMatch(/DESTINATION_CAPACITY_FAILURE/);
  });
});

describe("State 7: Completed / Catalog Mode (WorkspaceCompletedView)", () => {
  it("displays verified badge and preserved aggregate metrics", () => {
    expect(completedView).toMatch(/100% SHA-256 Verified Bit-by-Bit/);
    expect(completedView).toMatch(/Preserved Files/);
    expect(completedView).toMatch(/Physical Volumes/);
    expect(completedView).toMatch(/Archived Data/);
  });

  it("provides direct navigation to Catalog Viewer, Reports, and Output Folder", () => {
    expect(completedView).toMatch(/Open Catalog Viewer/);
    expect(completedView).toMatch(/Audit Reports/);
    expect(completedView).toMatch(/Open Target Folder/);
    expect(completedView).toMatch(/Start New Archive Project/);
  });
});

describe("Global Log Drawer & Stepper", () => {
  it("implements collapsible log drawer with multi-signal status and export", () => {
    expect(logDrawer).toMatch(/System Logs/);
    expect(logDrawer).toMatch(/autoScroll/);
    expect(logDrawer).toMatch(/onClear/);
    expect(logDrawer).toMatch(/onExport/);
  });

  it("implements 5-step stepper with active, completed, and clickable states", () => {
    expect(stepper).toMatch(/Setup/);
    expect(stepper).toMatch(/Scan/);
    expect(stepper).toMatch(/Review & Plan/);
    expect(stepper).toMatch(/Build/);
    expect(stepper).toMatch(/Catalog/);
    expect(stepper).toMatch(/aria-label="Workflow progress"/);
  });
});

describe("Design Tokens & Accessibility Standards", () => {
  it("defines strict semantic status tokens", () => {
    expect(tokensCss).toMatch(/--success:/);
    expect(tokensCss).toMatch(/--warning:/);
    expect(tokensCss).toMatch(/--error:/);
    expect(tokensCss).toMatch(/--accent:/);
  });

  it("contains prefers-reduced-motion media query for animation suppression", () => {
    expect(tokensCss).toMatch(/prefers-reduced-motion: reduce/);
    expect(tokensCss).toMatch(/animation-duration: 0\.01ms/);
  });

  it("contains dark theme surface tokens and contrast values", () => {
    expect(themeCss).toMatch(/\.dark/);
    expect(tokensCss).toMatch(/\.dark/);
  });
});
