import { describe, expect, it } from "vitest";
import { buildDuplicateExceptionKeyFromPaths, persistDecisionState } from "./duplicateDecisionPersistence";

describe("duplicateDecisionPersistence", () => {
  it("builds stable exception keys independent of path order/case", () => {
    const a = buildDuplicateExceptionKeyFromPaths(["C:\\A\\Photo.JPG", "D:\\b\\photo-2.jpg"]);
    const b = buildDuplicateExceptionKeyFromPaths(["d:/B/photo-2.jpg", "c:/a/photo.jpg"]);
    expect(a).toBe(b);
  });

  it("persists keep-both decision and appends exception once", () => {
    const key = buildDuplicateExceptionKeyFromPaths(["c:/a.jpg", "c:/b.jpg"]);
    const first = persistDecisionState([], [], {
      action: "keep-both",
      files: ["c:/a.jpg", "c:/b.jpg"],
      exceptionKey: key,
      id: "d1",
      timestamp: "2026-08-22T00:00:00.000Z",
    });
    expect(first.decisions).toHaveLength(1);
    expect(first.decisions[0].action).toBe("keep-both");
    expect(first.exceptions).toEqual([key]);

    const second = persistDecisionState(first.decisions, first.exceptions, {
      action: "keep-both",
      files: ["c:/a.jpg", "c:/b.jpg"],
      exceptionKey: key,
      id: "d2",
      timestamp: "2026-08-22T00:00:01.000Z",
    });
    expect(second.decisions).toHaveLength(2);
    expect(second.exceptions).toEqual([key]);
  });

  it("persists skip decision without creating exceptions", () => {
    const state = persistDecisionState([], [], {
      action: "skipped",
      files: ["c:/x.mp4", "c:/y.mp4"],
      id: "d3",
      timestamp: "2026-08-22T00:00:02.000Z",
    });
    expect(state.decisions).toHaveLength(1);
    expect(state.decisions[0].action).toBe("skipped");
    expect(state.exceptions).toHaveLength(0);
  });
});
