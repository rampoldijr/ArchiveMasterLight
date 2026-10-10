// DEFECT-003A regression — resume routing decisions for reopened interrupted builds.
import { describe, expect, it } from "vitest";
import { decideResumePath, interpretResumeResult } from "./recoveryRouting";

describe("DEFECT-003A — decideResumePath", () => {
  it("routes a live in-memory build to the pause/resume IPC path", () => {
    expect(
      decideResumePath({ hasActiveBuildId: true, outputPath: "X", targetStatus: { exists: true, isResumable: true } })
    ).toBe("in-memory");
  });

  it("routes a restored project with a valid resumable checkpoint to the engine", () => {
    // The DEFECT-003A scenario: no activeBuilds entry after reopening.
    expect(decideResumePath({ outputPath: "D:\\out\\proj", targetStatus: { exists: true, isResumable: true } })).toBe(
      "engine"
    );
  });

  it("rejects a missing/non-resumable checkpoint (must not start a fresh build silently)", () => {
    expect(decideResumePath({ outputPath: "D:\\out\\proj", targetStatus: { exists: false, isResumable: false } })).toBe(
      "not-resumable"
    );
    expect(decideResumePath({ outputPath: "D:\\out\\proj", targetStatus: { exists: true, isResumable: false } })).toBe(
      "not-resumable"
    );
  });

  it("handles absence of output location", () => {
    expect(decideResumePath({ outputPath: null })).toBe("no-output");
    expect(decideResumePath({ outputPath: "" })).toBe("no-output");
  });

  it("guards against duplicate concurrent resumes", () => {
    expect(decideResumePath({ resumeInFlight: true, outputPath: "X" })).toBe("busy");
  });

  it("returns engine when full status is not yet available (re-checked after lookup)", () => {
    expect(decideResumePath({ outputPath: "X" })).toBe("engine");
  });
});

describe("DEFECT-003A — interpretResumeResult (explicit {ok:false} handling)", () => {
  it("accepts an engine ok response", () => {
    const r = interpretResumeResult({ ok: true });
    expect(r.ok).toBe(true);
  });

  it("rejects {ok:false} and surfaces the engine error", () => {
    const r = interpretResumeResult({ ok: false, error: "No active build handle." });
    expect(r.ok).toBe(false);
    expect(r.message).toContain("No active build handle.");
  });

  it("rejects null/undefined responses", () => {
    expect(interpretResumeResult(undefined).ok).toBe(false);
    expect(interpretResumeResult(null).ok).toBe(false);
  });
});
