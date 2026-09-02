import { describe, it, expect } from "vitest";
import { serializeBuildState } from "../../../electron/buildState.cjs";

const PLAN = {
  discs: [
    { label: "Disc 1", files: [{ path: "/a.jpg", name: "a.jpg" }] },
    { label: "Disc 2", files: [{ path: "/b.jpg", name: "b.jpg" }] },
  ],
  totalFiles: 2,
};

describe("serializeBuildState", () => {
  it("produces the full canonical structure before Save Progress", () => {
    const state = serializeBuildState({
      buildId: "build_1",
      outputPath: "C:\\out",
      plan: PLAN,
      copied: new Set(["C:\\out\\Disc 1\\a.jpg"]),
      errors: [],
      paused: false,
      updatedAt: 123456,
    });

    expect(state.buildId).toBe("build_1");
    expect(state.outputPath).toBe("C:\\out");
    expect(state.plan).toBe(PLAN);
    expect(state.copied).toEqual(["C:\\out\\Disc 1\\a.jpg"]);
    expect(state.errors).toEqual([]);
    expect(state.paused).toBe(false);
    expect(state.updatedAt).toBe(123456);
  });

  it("never reduces to { buildId, paused, timestamp }", () => {
    const state = serializeBuildState({
      buildId: "build_1",
      outputPath: "C:\\out",
      plan: PLAN,
      copied: new Set(["C:\\out\\Disc 1\\a.jpg"]),
      errors: [],
      paused: true,
      updatedAt: 123456,
    });

    expect(state).not.toEqual({ buildId: "build_1", paused: true, timestamp: 123456 });
    expect(state).not.toHaveProperty("timestamp");
    expect(state.outputPath).toBe("C:\\out");
    expect(state.plan).toBe(PLAN);
    expect(state.copied).toEqual(["C:\\out\\Disc 1\\a.jpg"]);
    expect(state.errors).toEqual([]);
  });

  it("preserves existing build information", () => {
    const errors = [{ file: "/a.jpg", error: "Hash mismatch" }];
    const copied = new Set(["C:\\out\\Disc 1\\a.jpg", "C:\\out\\Disc 2\\b.jpg"]);
    const state = serializeBuildState({
      buildId: "build_2",
      outputPath: "C:\\out",
      plan: PLAN,
      copied,
      errors,
      paused: false,
      updatedAt: 99,
    });

    expect(state.buildId).toBe("build_2");
    expect(state.copied).toHaveLength(2);
    expect(state.errors).toBe(errors);
  });

  it("updates the intended pause state", () => {
    const running = serializeBuildState({
      buildId: "b",
      outputPath: "C:\\out",
      plan: PLAN,
      copied: [],
      errors: [],
      paused: false,
      updatedAt: 1,
    });
    const paused = serializeBuildState({
      buildId: "b",
      outputPath: "C:\\out",
      plan: PLAN,
      copied: [],
      errors: [],
      paused: true,
      updatedAt: 2,
    });

    expect(running.paused).toBe(false);
    expect(paused.paused).toBe(true);
  });

  it("keeps the fields required for resume", () => {
    const state = serializeBuildState({
      buildId: "build_3",
      outputPath: "C:\\out",
      plan: PLAN,
      copied: new Set(["C:\\out\\Disc 1\\a.jpg"]),
      errors: [],
      paused: false,
      updatedAt: 7,
    });

    expect(state.plan).toBeDefined();
    expect(state.outputPath).toBeDefined();
    expect(Array.isArray(state.copied)).toBe(true);
    expect(typeof state.buildId).toBe("string");
  });

  it("defaults updatedAt to a number when not provided", () => {
    const state = serializeBuildState({
      buildId: "b",
      outputPath: "C:\\out",
      plan: PLAN,
      copied: [],
      errors: [],
      paused: false,
    });

    expect(typeof state.updatedAt).toBe("number");
  });

  it("persists build identity fingerprints", () => {
    const state = serializeBuildState({
      buildId: "build_1",
      outputPath: "C:\\out",
      plan: PLAN,
      copied: [],
      errors: [],
      paused: false,
      sourceFingerprint: "src-fp-1",
      planFingerprint: "plan-fp-1",
      updatedAt: 5,
    });

    expect(state.sourceFingerprint).toBe("src-fp-1");
    expect(state.planFingerprint).toBe("plan-fp-1");
  });

  it("keeps identity fingerprints null when not supplied (legacy writer)", () => {
    const state = serializeBuildState({
      buildId: "build_1",
      outputPath: "C:\\out",
      plan: PLAN,
      copied: [],
      errors: [],
      paused: false,
      updatedAt: 5,
    });

    expect(state.sourceFingerprint).toBeNull();
    expect(state.planFingerprint).toBeNull();
  });
});
