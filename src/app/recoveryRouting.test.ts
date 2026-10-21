// DEFECT-003A regression — resume routing decisions for reopened interrupted builds.
import { describe, expect, it } from "vitest";
import { decideResumePath, interpretResumeResult, normalizeRestoredPlan } from "./recoveryRouting";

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

describe("DEFECT-003 fixed — normalizeRestoredPlan (shared by openProject + Resume path)", () => {
  const fmt = (n: number) => String(n) + "B";
  const raw = {
    profileLabel: "Custom",
    totalFiles: 3,
    totalBytes: 300,
    discs: [
      { files: [{ path: "a" }, { path: "b" }] },
      { files: [{ path: "c" }], sizeBytes: 30, filesCount: 1, label: "DISC_002", id: "d2" },
    ],
  };
  it("fills disc identity/counts/sizes deterministically", () => {
    const n = normalizeRestoredPlan(raw, fmt);
    expect(n.discs[0].id).toBe("disc_1");
    expect(n.discs[0].label).toBe("DISC_001");
    expect(n.discs[0].filesCount).toBe(2);
    expect(n.discs[0].formattedSize).toBe("0B");
    expect(n.discs[1].id).toBe("d2");
    expect(n.discs[1].label).toBe("DISC_002");
    expect(n.discs[1].totalBytes).toBe(30);
    expect(n.totalFiles).toBe(3);
    expect(n.totalBytes).toBe(300);
    expect(n.formattedSize).toBe("300B");
  });
  it("aggregates totals when the top-level fields are absent", () => {
    const n = normalizeRestoredPlan({ discs: [{ files: [{}, {}, {}] }, { files: [{}], sizeBytes: 40 }] }, fmt);
    expect(n.totalFiles).toBe(4);
    expect(n.totalBytes).toBe(40);
  });
  it("returns null/undefined plans untouched (never fabricates)", () => {
    expect(normalizeRestoredPlan(null, fmt)).toBeNull();
    expect(normalizeRestoredPlan(undefined, fmt)).toBeUndefined();
  });
  it("yields the same normalized result regardless of caller path", () => {
    const a = normalizeRestoredPlan(raw, fmt);
    const b = normalizeRestoredPlan(JSON.parse(JSON.stringify(raw)), fmt);
    expect(a).toEqual(b);
  });
});
