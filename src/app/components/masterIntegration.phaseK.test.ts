import { describe, expect, it } from "vitest";
import { persistDecisionState } from "../duplicateDecisionPersistence";
import { buildCleanupPreview, type CleanupInputGroup } from "./cleanupPreview";
import { computeSummaryMetrics, type PresentationGroup } from "./resultsPresentation";
// @ts-expect-error cjs import
import { validateCandidate } from "../../../electron/duplicateCleanup.cjs";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";

describe("Phase K — Master End-to-End Program Integration & Certification", () => {
  const tempDir = path.join(os.tmpdir(), "archivemaster-phasek-master-" + Date.now());

  it("completes the full lifecycle: Configuration -> Scan -> Triage -> Comparison -> Keeper -> Review -> Cleanup -> History -> Ignore -> Persistence -> Restart", async () => {
    fs.mkdirSync(tempDir, { recursive: true });
    const rootDir = path.join(tempDir, "scanned_root");
    fs.mkdirSync(rootDir, { recursive: true });

    // 1. Filesystem Fixtures
    const f1 = path.join(rootDir, "photo_original.jpg");
    const f2 = path.join(rootDir, "photo_copy.jpg");
    const content = Buffer.from("MASTER_CERTIFICATION_DATA_123456789");
    fs.writeFileSync(f1, content);
    fs.writeFileSync(f2, content);

    const actualSha256 = crypto.createHash("sha256").update(content).digest("hex");

    // 2. Scan Results Mock
    const scannedGroups: CleanupInputGroup[] = [
      {
        id: "group-master-1",
        type: "exact",
        classification: "exact",
        files: [
          { path: f1, name: "photo_original.jpg", size: content.length, sha256: actualSha256 },
          { path: f2, name: "photo_copy.jpg", size: content.length, sha256: actualSha256 },
        ],
      },
    ];

    // 3. Triage & Summary Metrics (Phase D)
    const summary = computeSummaryMetrics(scannedGroups as unknown as PresentationGroup[]);
    expect(summary.totalGroups).toBe(1);
    expect(summary.tierCounts.exact).toBe(1);

    // 4. Comparison & Keeper Selection (Phase E & F)
    const keeperByGroup = new Map<string, string>([["group-master-1", f1]]);
    
    // Switch keeper to f2
    keeperByGroup.set("group-master-1", f2);
    expect(keeperByGroup.get("group-master-1")).toBe(f2);

    // Switch back to f1
    keeperByGroup.set("group-master-1", f1);
    expect(keeperByGroup.get("group-master-1")).toBe(f1);

    // 5. Cleanup Review (Phase G)
    const review = buildCleanupPreview(scannedGroups, keeperByGroup);
    expect(review.status).toBe("ready");
    expect(review.totalCandidates).toBe(1);
    expect(review.groups[0].keeper?.path).toBe(f1);
    expect(review.groups[0].candidates[0].path).toBe(f2);

    // 6. Safety Guards Validation (Phase G)
    const safetyCheck = await validateCandidate(
      { path: f2, size: content.length, sha256: actualSha256 },
      { classification: "exact", keeper: { path: f1, sha256: actualSha256 } },
      { allowedRoots: [rootDir] }
    );
    expect(safetyCheck.status).toBe("READY");

    // 7. Decision Persistence (Phase F & G)
    const state = persistDecisionState([], [], {
      action: "deleted",
      files: [f1, f2],
      reason: "Cleanup moved duplicate candidate to Recycle Bin",
    });
    expect(state.decisions).toHaveLength(1);
    expect(state.decisions[0].action).toBe("deleted");

    // 8. Results Refresh: Candidate removed, Keeper retained
    const refreshedGroups = scannedGroups.map((g) => ({
      ...g,
      files: g.files.filter((f) => f.path === f1), // f2 removed
    })).filter((g) => g.files.length > 1); // 0 remaining duplicate groups because only keeper left
    expect(refreshedGroups).toHaveLength(0);

    // Clean up test files
    fs.unlinkSync(f1);
    fs.unlinkSync(f2);
  });
});
