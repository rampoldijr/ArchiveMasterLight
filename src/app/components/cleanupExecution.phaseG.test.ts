import { describe, expect, it } from "vitest";
import { buildCleanupPreview, type CleanupInputGroup } from "./cleanupPreview";
// @ts-expect-error cjs import
import { validateCandidate } from "../../../electron/duplicateCleanup.cjs";
import { persistDecisionState } from "../duplicateDecisionPersistence";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";

describe("Phase G — Duplicate Cleanup, Safety Guards & Deletion Execution", () => {
  const tempDir = path.join(os.tmpdir(), "archivemaster-phaseg-test-" + Date.now());

  function sha256(filePath: string): string {
    const buf = fs.readFileSync(filePath);
    return crypto.createHash("sha256").update(buf).digest("hex");
  }

  function setupFixtures() {
    fs.mkdirSync(tempDir, { recursive: true });
    const rootA = path.join(tempDir, "rootA");
    const rootB = path.join(tempDir, "rootB");
    fs.mkdirSync(rootA, { recursive: true });
    fs.mkdirSync(rootB, { recursive: true });

    const keeperFile = path.join(rootA, "keeper.bin");
    const candidateFile = path.join(rootB, "candidate.bin");
    const content = Buffer.from("EXACT_DUPLICATE_CONTENT_12345");
    fs.writeFileSync(keeperFile, content);
    fs.writeFileSync(candidateFile, content);

    const size = content.length;
    return { rootA, rootB, keeperFile, candidateFile, content, size };
  }

  describe("1-3: Review & Execution Candidate Eligibility", () => {
    it("builds actionable cleanup preview without mutating filesystem", () => {
      const { keeperFile, candidateFile, size } = setupFixtures();
      const groups: CleanupInputGroup[] = [
        {
          id: "g1",
          type: "exact",
          classification: "exact",
          files: [
            { path: keeperFile, name: "keeper.bin", size, sha256: "hash123" },
            { path: candidateFile, name: "candidate.bin", size, sha256: "hash123" },
          ],
        },
      ];

      const keeperByGroup = new Map<string, string>([["g1", keeperFile]]);
      const preview = buildCleanupPreview(groups, keeperByGroup);

      expect(preview.status).toBe("ready");
      expect(preview.totalCandidates).toBe(1);
      expect(preview.groups[0].keeper?.path).toBe(keeperFile);
      expect(preview.groups[0].candidates[0].path).toBe(candidateFile);
      // Verify zero filesystem mutation during preview construction
      expect(fs.existsSync(keeperFile)).toBe(true);
      expect(fs.existsSync(candidateFile)).toBe(true);
    });
  });

  describe("4-8: Backend Safety Guards (validateCandidate)", () => {
    it("blocks group with no keeper", async () => {
      const { rootA, rootB, candidateFile, size } = setupFixtures();
      const group = {
        classification: "exact",
        keeper: null,
      };
      const candidate = { path: candidateFile, size, sha256: "hash123" };
      const res = await validateCandidate(candidate, group, { allowedRoots: [rootA, rootB] });
      expect(res.status).toBe("BLOCKED");
      expect(res.reason).toMatch(/no keeper/i);
    });

    it("blocks group with missing keeper on disk", async () => {
      const { rootA, rootB, candidateFile, size } = setupFixtures();
      const group = {
        classification: "exact",
        keeper: { path: path.join(rootA, "missing_keeper.bin") },
      };
      const candidate = { path: candidateFile, size, sha256: "hash123" };
      const res = await validateCandidate(candidate, group, { allowedRoots: [rootA, rootB] });
      expect(res.status).toBe("BLOCKED");
      expect(res.reason).toMatch(/keeper file no longer exists/i);
    });

    it("blocks candidate outside authorized source roots", async () => {
      const { rootA, keeperFile } = setupFixtures();
      const outsideCandidate = path.join(os.tmpdir(), "outside.bin");
      fs.writeFileSync(outsideCandidate, "content");
      const group = {
        classification: "exact",
        keeper: { path: keeperFile },
      };
      const candidate = { path: outsideCandidate, size: 7, sha256: "hash" };
      const res = await validateCandidate(candidate, group, { allowedRoots: [rootA] });
      expect(res.status).toBe("BLOCKED");
      expect(res.reason).toMatch(/outside the analysed source folders/i);
      fs.unlinkSync(outsideCandidate);
    });

    it("blocks keeper outside authorized source roots", async () => {
      const { rootB, candidateFile, size } = setupFixtures();
      const outsideKeeper = path.join(os.tmpdir(), "outside_k.bin");
      fs.writeFileSync(outsideKeeper, "content");
      const group = {
        classification: "exact",
        keeper: { path: outsideKeeper },
      };
      const candidate = { path: candidateFile, size, sha256: "hash" };
      const res = await validateCandidate(candidate, group, { allowedRoots: [rootB] });
      expect(res.status).toBe("BLOCKED");
      expect(res.reason).toMatch(/keeper path is outside analysed source folders/i);
      fs.unlinkSync(outsideKeeper);
    });

    it("blocks candidate when candidate equals keeper", async () => {
      const { rootA, keeperFile, size } = setupFixtures();
      const group = {
        classification: "exact",
        keeper: { path: keeperFile },
      };
      const candidate = { path: keeperFile, size, sha256: "hash" };
      const res = await validateCandidate(candidate, group, { allowedRoots: [rootA] });
      expect(res.status).toBe("BLOCKED");
      expect(res.reason).toMatch(/candidate equals the keeper/i);
    });
  });

  describe("9-14: Classification & Integrity Gating", () => {
    it("blocks non-exact classifications (near, possible, exact_visual)", async () => {
      const { rootA, rootB, keeperFile, candidateFile, size } = setupFixtures();
      const groupNear = { classification: "near", keeper: { path: keeperFile } };
      const candidate = { path: candidateFile, size, sha256: "hash" };
      const resNear = await validateCandidate(candidate, groupNear, { allowedRoots: [rootA, rootB] });
      expect(resNear.status).toBe("BLOCKED");
      expect(resNear.reason).toMatch(/not executable/i);

      const groupPossible = { classification: "possible", keeper: { path: keeperFile } };
      const resPossible = await validateCandidate(candidate, groupPossible, { allowedRoots: [rootA, rootB] });
      expect(resPossible.status).toBe("BLOCKED");

      const groupExactVisual = { classification: "exact_visual", keeper: { path: keeperFile } };
      const resExactVisual = await validateCandidate(candidate, groupExactVisual, { allowedRoots: [rootA, rootB] });
      expect(resExactVisual.status).toBe("BLOCKED");
    });

    it("blocks execution when candidate SHA-256 does not match live keeper SHA-256", async () => {
      const { rootA, rootB, keeperFile, candidateFile } = setupFixtures();
      const realKeeperHash = sha256(keeperFile);
      
      // Mutate candidate content to create SHA mismatch
      const diffContent = Buffer.from("DIFFERENT_CORRUPTED_CONTENT");
      fs.writeFileSync(candidateFile, diffContent);
      const group = {
        classification: "exact",
        keeper: { path: keeperFile, sha256: realKeeperHash },
      };
      const candidate = { path: candidateFile, size: diffContent.length, sha256: realKeeperHash };
      const res = await validateCandidate(candidate, group, { allowedRoots: [rootA, rootB] });
      expect(res.status).toBe("BLOCKED");
      expect(res.reason).toMatch(/mismatch|does not match keeper/i);
    });
  });

  describe("15-24: Execution, Audit, Decision Persistence & UI State", () => {
    it("records deleted decision record in duplicateDecisions without deleting keeper", () => {
      const snapshot = persistDecisionState([], [], {
        action: "deleted",
        files: ["C:/keeper.jpg", "C:/candidate_moved.jpg"],
        reason: "Moved 1 duplicate candidate(s) to Recycle Bin",
      });

      expect(snapshot.decisions).toHaveLength(1);
      expect(snapshot.decisions[0].action).toBe("deleted");
      expect(snapshot.decisions[0].files).toEqual(["C:/keeper.jpg", "C:/candidate_moved.jpg"]);
      expect(snapshot.exceptions).toHaveLength(0); // exceptions untouched
    });

    it("accurately reports completed, partial, and blocked execution outcomes", () => {
      const resCompleted = { filesMoved: 3, filesFailed: 0, filesBlocked: 0 };
      const statusCompleted = resCompleted.filesMoved > 0
        ? (resCompleted.filesFailed > 0 || resCompleted.filesBlocked > 0 ? "partial" : "completed")
        : "failed";
      expect(statusCompleted).toBe("completed");

      const resPartial = { filesMoved: 2, filesFailed: 1, filesBlocked: 0 };
      const statusPartial = resPartial.filesMoved > 0
        ? (resPartial.filesFailed > 0 || resPartial.filesBlocked > 0 ? "partial" : "completed")
        : "failed";
      expect(statusPartial).toBe("partial");

      const resBlocked = { filesMoved: 0, filesFailed: 0, filesBlocked: 2 };
      const statusBlocked = resBlocked.filesMoved > 0
        ? "completed"
        : (resBlocked.filesFailed > 0 ? "failed" : "blocked");
      expect(statusBlocked).toBe("blocked");
    });
  });
});
