// Workspace Flow Correction — source-lock regression.
// Locks the corrected verification contract and index-status logic so the false
// "Hash mismatch" behaviour and the false 'complete' project status cannot
// silently regress.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const main = readFileSync(join(__dirname, "..", "..", "electron", "main.cjs"), "utf8");
const app = readFileSync(join(__dirname, "App.tsx"), "utf8");

describe("Workspace correction — copyOne verification uses the resolved expected hash", () => {
  it("passes the resolved expectedHash (never file.sha256) to decideCopyOutcome", () => {
    expect(main).toMatch(/expectedHash,\n\s*actualHash,/);
    expect(main).not.toMatch(/expectedHash: file\.sha256,/);
  });

  it("still resolves a fresh source hash when the plan carries no scan-time hash", () => {
    expect(main).toMatch(/expectedHash = await computeSha256\(file\.path\)/);
    expect(main).toMatch(/active\.computedHashes\.set\(file\.path, expectedHash\)/);
  });

  it("still records the resolved hash on the archive index for un-hashed source files", () => {
    expect(main).toMatch(/file\.sha256 \|\| \(active\.computedHashes/);
  });
});

describe("Workspace correction — canonical index status reflects the true final state", () => {
  it("marks the project 'complete' only when fully archived AND error-free", () => {
    expect(main).toMatch(/fullyArchived && errors\.length === 0/);
    expect(main).toMatch(/setProjectStatus\(writer\.index, 'complete'\)/);
  });

  it("marks the project 'errors' when all discs were written but errors remain", () => {
    expect(main).toMatch(/setProjectStatus\(writer\.index, 'errors'\)/);
    expect(main).toMatch(/build-completed-with-errors/);
  });

  it("keeps 'in-progress' when the build paused before finishing all discs", () => {
    expect(main).toMatch(/setProjectStatus\(writer\.index, 'in-progress'\)/);
    expect(main).toMatch(/type: 'build-interrupted'/);
  });
});

describe("Workspace correction — renderer state/log honesty", () => {
  it("logs an accurate 'completed with errors' message instead of a generic failure when errors exist", () => {
    expect(app).toMatch(/Build completed with errors \(\$\{payload\.errors\.length\}\)/);
  });

  it("still logs the fatal error text only when a fatal error is present", () => {
    expect(app).toMatch(/addLog\("error", payload\.error \|\| "Build failed\."\)/);
  });
});