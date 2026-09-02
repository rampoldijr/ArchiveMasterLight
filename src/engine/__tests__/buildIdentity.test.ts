import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import {
  computeSourceFingerprint,
  computePlanFingerprint,
  evaluateResume,
} from "../../../electron/buildIdentity.cjs";

interface FileLike {
  path: string;
  name: string;
  sizeBytes: number;
  destPath?: string;
  modifiedAt?: string;
  sha256?: string | null;
}

interface PlanLike {
  profileLabel: string;
  effectiveCapacityBytes: number;
  safetyMarginPercent: number;
  totalFiles: number;
  totalBytes: number;
  duplicateCount: number;
  excludedCount: number;
  discs: { label: string; files: FileLike[] }[];
}

const BASE_PLAN: PlanLike = {
  profileLabel: "DVD-R (4.7 GB)",
  effectiveCapacityBytes: 4492099584,
  safetyMarginPercent: 5,
  totalFiles: 2,
  totalBytes: 1000,
  duplicateCount: 0,
  excludedCount: 0,
  discs: [
    {
      label: "DISC_001",
      files: [
        { path: "C:\\src\\a.jpg", name: "a.jpg", sizeBytes: 400, destPath: "2001/01/a.jpg", modifiedAt: "2024-01-10", sha256: null },
        { path: "C:\\src\\b.jpg", name: "b.jpg", sizeBytes: 600, destPath: "2001/01/b.jpg", modifiedAt: "2024-02-20", sha256: "deadbeef" },
      ],
    },
  ],
};

function clonePlan<T>(plan: T): T {
  return JSON.parse(JSON.stringify(plan));
}

// A plan whose files carry full source metadata, mirroring what the scan
// pipeline persists on each FileRecord.
function metaPlan(files: FileLike[]) {
  return {
    ...BASE_PLAN,
    totalFiles: files.length,
    totalBytes: files.reduce((s, f) => s + (f.sizeBytes || 0), 0),
    discs: [{ label: "DISC_001", files }],
  };
}

function srcFile(overrides: Partial<FileLike> = {}) {
  return {
    path: "C:\\src\\a.jpg",
    name: "a.jpg",
    sizeBytes: 400,
    destPath: "2001/01/a.jpg",
    modifiedAt: "2024-01-10",
    sha256: null,
    ...overrides,
  };
}

describe("computeSourceFingerprint", () => {
  it("is deterministic for identical plans", () => {
    expect(computeSourceFingerprint(BASE_PLAN)).toBe(computeSourceFingerprint(BASE_PLAN));
  });

  it("changes when the source path set changes", () => {
    const other = JSON.parse(JSON.stringify(BASE_PLAN));
    other.discs[0].files[0].path = "C:\\src\\different.jpg";
    expect(computeSourceFingerprint(other)).not.toBe(computeSourceFingerprint(BASE_PLAN));
  });

  it("changes when a file size changes", () => {
    const other = JSON.parse(JSON.stringify(BASE_PLAN));
    other.discs[0].files[0].sizeBytes = 999;
    expect(computeSourceFingerprint(other)).not.toBe(computeSourceFingerprint(BASE_PLAN));
  });

  it("is independent of destination layout", () => {
    const other = JSON.parse(JSON.stringify(BASE_PLAN));
    other.discs[0].files[0].destPath = "other/place/a.jpg";
    expect(computeSourceFingerprint(other)).toBe(computeSourceFingerprint(BASE_PLAN));
  });

  it("handles a null plan without throwing", () => {
    expect(typeof computeSourceFingerprint(null)).toBe("string");
  });
});

describe("computePlanFingerprint", () => {
  it("is deterministic for identical plans", () => {
    expect(computePlanFingerprint(BASE_PLAN)).toBe(computePlanFingerprint(BASE_PLAN));
  });

  it("changes when the destination layout changes", () => {
    const other = JSON.parse(JSON.stringify(BASE_PLAN));
    other.discs[0].files[0].destPath = "other/place/a.jpg";
    expect(computePlanFingerprint(other)).not.toBe(computePlanFingerprint(BASE_PLAN));
  });

  it("changes when capacity settings change", () => {
    const other = JSON.parse(JSON.stringify(BASE_PLAN));
    other.effectiveCapacityBytes = 1000000000;
    expect(computePlanFingerprint(other)).not.toBe(computePlanFingerprint(BASE_PLAN));
  });

  it("changes when the file set changes even if source paths are the same", () => {
    const other = JSON.parse(JSON.stringify(BASE_PLAN));
    other.discs[0].files[0].sizeBytes = 999;
    expect(computePlanFingerprint(other)).not.toBe(computePlanFingerprint(BASE_PLAN));
  });
});

function makeValidState(overrides = {}) {
  return {
    buildId: "build_abc123",
    outputPath: "C:\\out",
    plan: BASE_PLAN,
    copied: ["C:\\out\\DISC_001\\2001\\01\\a.jpg"],
    errors: [],
    paused: false,
    sourceFingerprint: computeSourceFingerprint(BASE_PLAN),
    planFingerprint: computePlanFingerprint(BASE_PLAN),
    updatedAt: 123,
    ...overrides,
  };
}

describe("evaluateResume", () => {
  it("allows a fresh build when no state exists", () => {
    const verdict = evaluateResume({ state: null, outputPath: "C:\\out", requestedPlan: BASE_PLAN });
    expect(verdict.allowed).toBe(true);
  });

  it("allows resume when state identity matches the requested plan", () => {
    const verdict = evaluateResume({ state: makeValidState(), outputPath: "C:\\out", requestedPlan: BASE_PLAN });
    expect(verdict.allowed).toBe(true);
    expect(verdict.reason).toBeNull();
  });

  it("rejects when the output path differs", () => {
    const verdict = evaluateResume({ state: makeValidState(), outputPath: "C:\\other", requestedPlan: BASE_PLAN });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toMatch(/output path/i);
  });

  it("rejects legacy states without identity fields", () => {
    const state = makeValidState();
    const legacy = {
      buildId: state.buildId,
      outputPath: state.outputPath,
      plan: state.plan,
      copied: state.copied,
      errors: state.errors,
      paused: state.paused,
      updatedAt: state.updatedAt,
    };
    const verdict = evaluateResume({ state: legacy, outputPath: "C:\\out", requestedPlan: BASE_PLAN });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toMatch(/no build identity/i);
  });

  it("rejects when a required identity field is missing", () => {
    const state = makeValidState();
    const partial = {
      buildId: state.buildId,
      outputPath: state.outputPath,
      plan: state.plan,
      copied: state.copied,
      errors: state.errors,
      paused: state.paused,
      planFingerprint: state.planFingerprint,
      updatedAt: state.updatedAt,
    };
    const verdict = evaluateResume({ state: partial, outputPath: "C:\\out", requestedPlan: BASE_PLAN });
    expect(verdict.allowed).toBe(false);
  });

  it("rejects when the source file set differs", () => {
    const requested = JSON.parse(JSON.stringify(BASE_PLAN));
    requested.discs[0].files[0].path = "C:\\src\\different.jpg";
    const verdict = evaluateResume({ state: makeValidState(), outputPath: "C:\\out", requestedPlan: requested });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toMatch(/Source files changed since the build checkpoint/i);
  });

  it("rejects when the plan layout differs but source is the same", () => {
    const requested = JSON.parse(JSON.stringify(BASE_PLAN));
    requested.discs[0].files[0].destPath = "other/place/a.jpg";
    const verdict = evaluateResume({ state: makeValidState(), outputPath: "C:\\out", requestedPlan: requested });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toMatch(/plan layout differs/i);
  });

  it("rejects when capacity settings differ", () => {
    const requested = JSON.parse(JSON.stringify(BASE_PLAN));
    requested.effectiveCapacityBytes = 1000000000;
    const verdict = evaluateResume({ state: makeValidState(), outputPath: "C:\\out", requestedPlan: requested });
    expect(verdict.allowed).toBe(false);
  });

  it("rejects when no requested plan is available", () => {
    const verdict = evaluateResume({ state: makeValidState(), outputPath: "C:\\out", requestedPlan: null });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toMatch(/no matching plan/i);
  });

  it("does not mutate the persisted state on rejection", () => {
    const state = makeValidState();
    const snapshot = JSON.stringify(state);
    const requested = clonePlan(BASE_PLAN);
    requested.discs[0].files[0].path = "C:\\src\\different.jpg";
    evaluateResume({ state, outputPath: "C:\\out", requestedPlan: requested });
    expect(JSON.stringify(state)).toBe(snapshot);
  });

  // ── MB50: multi-media continuation ──
  it("still rejects a plain output-path change even with allowOutputPathChange when no disc was archived", () => {
    const state = makeValidState(); // discStartIndex defaults to 0
    const verdict = evaluateResume({
      state,
      outputPath: "D:\\out2",
      requestedPlan: BASE_PLAN,
      allowOutputPathChange: true,
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toMatch(/output path/i);
  });

  it("allows an output-path change for an explicit continuation where discs were archived", () => {
    const state = makeValidState({
      discStartIndex: 2,
      sourceFingerprint: computeSourceFingerprint(BASE_PLAN),
      planFingerprint: computePlanFingerprint(BASE_PLAN),
    });
    const verdict = evaluateResume({
      state,
      outputPath: "E:\\next-destination",
      requestedPlan: BASE_PLAN,
      allowOutputPathChange: true,
    });
    expect(verdict.allowed).toBe(true);
    expect(verdict.reason).toBeNull();
  });

  it("rejects a continuation whose source changed even when the destination differs", () => {
    const state = makeValidState({
      discStartIndex: 2,
      sourceFingerprint: computeSourceFingerprint(BASE_PLAN),
      planFingerprint: computePlanFingerprint(BASE_PLAN),
    });
    const requested = clonePlan(BASE_PLAN);
    requested.discs[0].files[0].path = "C:\\src\\different.jpg";
    const verdict = evaluateResume({
      state,
      outputPath: "E:\\next-destination",
      requestedPlan: requested,
      allowOutputPathChange: true,
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toMatch(/Source files changed/i);
  });
});

// ── FIX 4.1: Strengthened source identity (mtime + existing content hash) ──

function stateWithPlan(plan: PlanLike) {
  return makeValidState({
    sourceFingerprint: computeSourceFingerprint(plan),
    planFingerprint: computePlanFingerprint(plan),
  });
}

describe("FIX 4.1 strengthened source identity", () => {
  it("allows resume when path, size and content are identical", () => {
    const state = stateWithPlan(metaPlan([srcFile()]));
    const verdict = evaluateResume({ state, outputPath: "C:\\out", requestedPlan: metaPlan([srcFile()]) });
    expect(verdict.allowed).toBe(true);
  });

  it("rejects resume when content changed but path and size are the same", () => {
    const state = stateWithPlan(metaPlan([srcFile({ modifiedAt: "2024-01-10" })]));
    const changed = metaPlan([srcFile({ modifiedAt: "2025-03-15" })]);
    expect(changed.discs[0].files[0].path).toBe(state.plan.discs[0].files[0].path);
    expect(changed.discs[0].files[0].sizeBytes).toBe(state.plan.discs[0].files[0].sizeBytes);
    const verdict = evaluateResume({ state, outputPath: "C:\\out", requestedPlan: changed });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toMatch(/Source files changed since the build checkpoint/i);
  });

  it("rejects resume when an existing content hash changed", () => {
    const state = stateWithPlan(metaPlan([srcFile({ modifiedAt: "2024-01-10", sha256: "abc123" })]));
    const changed = metaPlan([srcFile({ modifiedAt: "2024-01-10", sha256: "def456" })]);
    const verdict = evaluateResume({ state, outputPath: "C:\\out", requestedPlan: changed });
    expect(verdict.allowed).toBe(false);
  });

  it("rejects resume when the path differs", () => {
    const state = stateWithPlan(metaPlan([srcFile()]));
    const verdict = evaluateResume({ state, outputPath: "C:\\out", requestedPlan: metaPlan([srcFile({ path: "C:\\src\\different.jpg" })]) });
    expect(verdict.allowed).toBe(false);
  });

  it("rejects resume when the size differs", () => {
    const state = stateWithPlan(metaPlan([srcFile({ sizeBytes: 400 })]));
    const verdict = evaluateResume({ state, outputPath: "C:\\out", requestedPlan: metaPlan([srcFile({ sizeBytes: 999 })]) });
    expect(verdict.allowed).toBe(false);
  });

  it("keeps the source identity mechanism deterministic", () => {
    const plan = metaPlan([srcFile({ sha256: "abc123" })]);
    expect(computeSourceFingerprint(plan)).toBe(computeSourceFingerprint(clonePlan(plan)));
  });

  it("leaves the plan identity mechanism unchanged and green", () => {
    const plan = metaPlan([srcFile()]);
    expect(computePlanFingerprint(plan)).toBe(computePlanFingerprint(clonePlan(plan)));
    const relayout = metaPlan([srcFile({ destPath: "other/place/a.jpg" })]);
    expect(computePlanFingerprint(relayout)).not.toBe(computePlanFingerprint(plan));
  });

  it("still rejects legacy states safely", () => {
    const legacy = {
      buildId: "build_old",
      outputPath: "C:\\out",
      plan: BASE_PLAN,
      copied: [],
      errors: [],
      paused: false,
      updatedAt: 1,
    };
    const verdict = evaluateResume({ state: legacy, outputPath: "C:\\out", requestedPlan: BASE_PLAN });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toMatch(/no build identity/i);
  });

  it("does not mutate state when content identity rejects resume", () => {
    const state = stateWithPlan(metaPlan([srcFile()]));
    const snapshot = JSON.stringify(state);
    const changed = metaPlan([srcFile({ modifiedAt: "2025-03-15" })]);
    evaluateResume({ state, outputPath: "C:\\out", requestedPlan: changed });
    expect(JSON.stringify(state)).toBe(snapshot);
  });

  it("computes the source fingerprint from plan data without touching the filesystem", () => {
    const plan = metaPlan([srcFile({ path: "Z:\\does-not-exist\\photo.raw", sha256: null })]);
    const a = computeSourceFingerprint(plan);
    const b = computeSourceFingerprint(clonePlan(plan));
    expect(a).toBe(b);
    expect(a).not.toBe("");
  });

  it("proves the scan pipeline still hashes only duplicate-size files (no new global SHA-256 pass)", () => {
    const mainPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../../electron/main.cjs");
    const mainCjs = readFileSync(mainPath, "utf8");
    expect(mainCjs).toMatch(/sizeCounts\.get\(file\.sizeBytes\) > 1/);
    const assignments = mainCjs.match(/file\.sha256 = await computeSha256\(file\.path\)/g) || [];
    expect(assignments.length).toBe(1);
    const gate = mainCjs.indexOf("sizeCounts.get(file.sizeBytes) > 1");
    const assign = mainCjs.indexOf("file.sha256 = await computeSha256(file.path)");
    expect(gate).toBeGreaterThan(-1);
    expect(assign).toBeGreaterThan(gate);
  });
});

// ── FIX 4.2: Full-precision source modification timestamp ──

describe("FIX 4.2 full-precision modifiedAt", () => {
  it("produces different fingerprints for same-day files with different mtimes", () => {
    const planA = metaPlan([srcFile({ modifiedAt: "2026-08-09T09:00:00.000Z" })]);
    const planB = metaPlan([srcFile({ modifiedAt: "2026-08-09T21:00:00.000Z" })]);
    expect(planA.discs[0].files[0].path).toBe(planB.discs[0].files[0].path);
    expect(planA.discs[0].files[0].sizeBytes).toBe(planB.discs[0].files[0].sizeBytes);
    expect(computeSourceFingerprint(planA)).not.toBe(computeSourceFingerprint(planB));
  });

  it("rejects resume for a same-day content change with different mtime", () => {
    const state = stateWithPlan(metaPlan([srcFile({ modifiedAt: "2026-08-09T09:00:00.000Z" })]));
    const changed = metaPlan([srcFile({ modifiedAt: "2026-08-09T21:00:00.000Z" })]);
    const verdict = evaluateResume({ state, outputPath: "C:\\out", requestedPlan: changed });
    expect(verdict.allowed).toBe(false);
  });

  it("accepts legacy day-granularity modifiedAt values without crashing", () => {
    const legacyPlan = metaPlan([srcFile({ modifiedAt: "2026-08-09" })]);
    const a = computeSourceFingerprint(legacyPlan);
    const b = computeSourceFingerprint(clonePlan(legacyPlan));
    expect(a).toBe(b);
    expect(a).not.toBe("");
  });

  it("still distinguishes a day-granularity value from a full-precision value", () => {
    const dayPlan = metaPlan([srcFile({ modifiedAt: "2026-08-09" })]);
    const fullPlan = metaPlan([srcFile({ modifiedAt: "2026-08-09T09:00:00.000Z" })]);
    expect(computeSourceFingerprint(dayPlan)).not.toBe(computeSourceFingerprint(fullPlan));
  });

  it("keeps sha256 folded into the fingerprint unchanged (unique-size files stay null)", () => {
    const plan = metaPlan([srcFile({ modifiedAt: "2026-08-09T09:00:00.000Z", sha256: null })]);
    const hashed = metaPlan([srcFile({ modifiedAt: "2026-08-09T09:00:00.000Z", sha256: "abc" })]);
    expect(computeSourceFingerprint(plan)).not.toBe(computeSourceFingerprint(hashed));
    expect(computeSourceFingerprint(plan)).not.toBe("");
  });
});
