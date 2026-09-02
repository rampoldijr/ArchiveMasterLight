import { describe, it, expect } from "vitest";
import {
  initialDecisions, setDecision, countDeleteMarked,
  shouldAttemptDelete, markedForDeletion, removePaths, summarizeDeletion,
  type DecisionTarget,
} from "./comparisonDecisions";

function file(path: string): DecisionTarget {
  return { path, kind: "file" };
}
function dir(path: string): DecisionTarget {
  return { path, kind: "folder" };
}

describe("comparisonDecisions — initial state", () => {
  it("starts every file as undecided", () => {
    const d = initialDecisions(["/a.jpg", "/b.jpg", "/c.jpg"]);
    expect(d).toEqual({ "/a.jpg": "undecided", "/b.jpg": "undecided", "/c.jpg": "undecided" });
  });

  it("never auto-marks a recommended file as keep", () => {
    // recommendedIdx has no input here — decisions are path-based and start undecided.
    const d = initialDecisions(["/rec.jpg", "/other.jpg"]);
    expect(d["/rec.jpg"]).toBe("undecided");
    expect(countDeleteMarked(d)).toBe(0);
  });

  it("returns empty for zero files", () => {
    expect(initialDecisions([])).toEqual({});
  });
});

describe("comparisonDecisions — setDecision", () => {
  const base = initialDecisions(["/a.jpg", "/b.jpg"]);

  it("marks a file keep", () => {
    const d = setDecision(base, "/a.jpg", "keep");
    expect(d["/a.jpg"]).toBe("keep");
    expect(d["/b.jpg"]).toBe("undecided");
  });

  it("marks a file delete", () => {
    const d = setDecision(base, "/a.jpg", "delete");
    expect(d["/a.jpg"]).toBe("delete");
  });

  it("can change a decision (delete → keep → undecided)", () => {
    let d = setDecision(base, "/a.jpg", "delete");
    expect(d["/a.jpg"]).toBe("delete");
    d = setDecision(d, "/a.jpg", "keep");
    expect(d["/a.jpg"]).toBe("keep");
    d = setDecision(d, "/a.jpg", "undecided");
    expect(d["/a.jpg"]).toBe("undecided");
  });

  it("does not mutate the original decisions object", () => {
    const snapshot = { ...base };
    setDecision(base, "/a.jpg", "delete");
    expect(base).toEqual(snapshot);
  });
});

describe("comparisonDecisions — delete eligibility", () => {
  it("only delete-marked regular files are eligible", () => {
    expect(shouldAttemptDelete(file("/a.jpg"), "delete")).toBe(true);
    expect(shouldAttemptDelete(file("/a.jpg"), "keep")).toBe(false);
    expect(shouldAttemptDelete(file("/a.jpg"), "undecided")).toBe(false);
  });

  it("directories are never eligible for deletion", () => {
    expect(shouldAttemptDelete(dir("/folder"), "delete")).toBe(false);
  });
});

describe("comparisonDecisions — markedForDeletion", () => {
  const files: DecisionTarget[] = [file("/a.jpg"), file("/b.jpg"), dir("/folder"), file("/c.jpg")];

  it("returns only delete-marked regular files", () => {
    const decisions = initialDecisions(["/a.jpg", "/b.jpg", "/folder", "/c.jpg"]);
    let d = setDecision(decisions, "/a.jpg", "delete");
    d = setDecision(d, "/b.jpg", "keep");
    d = setDecision(d, "/folder", "delete"); // folder marked delete → must be ignored
    d = setDecision(d, "/c.jpg", "delete");

    const marked = markedForDeletion(files, d);
    expect(marked).toEqual(["/a.jpg", "/c.jpg"]); // folder excluded, keep excluded
  });

  it("returns empty when nothing is marked", () => {
    const decisions = initialDecisions(["/a.jpg", "/b.jpg"]);
    expect(markedForDeletion([file("/a.jpg"), file("/b.jpg")], decisions)).toEqual([]);
    expect(countDeleteMarked(decisions)).toBe(0);
  });

  it("supports multiple delete decisions", () => {
    const decisions = initialDecisions(["/a.jpg", "/b.jpg", "/c.jpg"]);
    let d = setDecision(decisions, "/a.jpg", "delete");
    d = setDecision(d, "/b.jpg", "delete");
    expect(countDeleteMarked(d)).toBe(2);
    expect(markedForDeletion([file("/a.jpg"), file("/b.jpg"), file("/c.jpg")], d)).toEqual(["/a.jpg", "/b.jpg"]);
  });

  it("supports duplicate group with 3+ files", () => {
    const files3: DecisionTarget[] = [file("/x.png"), file("/y.png"), file("/z.png")];
    const decisions = initialDecisions(["/x.png", "/y.png", "/z.png"]);
    let d = setDecision(decisions, "/y.png", "delete");
    d = setDecision(d, "/z.png", "delete");
    expect(markedForDeletion(files3, d)).toEqual(["/y.png", "/z.png"]);
  });
});

describe("comparisonDecisions — removePaths (post-deletion state)", () => {
  it("removes deleted paths and preserves the rest in order", () => {
    const files = [file("/a.jpg"), file("/b.jpg"), file("/c.jpg")];
    const remaining = removePaths(files, ["/b.jpg"]);
    expect(remaining.map((f) => f.path)).toEqual(["/a.jpg", "/c.jpg"]);
  });

  it("removes all when all are deleted", () => {
    expect(removePaths([file("/a.jpg"), file("/b.jpg")], ["/a.jpg", "/b.jpg"])).toEqual([]);
  });
});

describe("comparisonDecisions — summarizeDeletion (partial failure)", () => {
  it("reports partial failure accurately", () => {
    const summary = summarizeDeletion(
      ["/a.jpg", "/b.jpg"],
      { deleted: ["/a.jpg"], errors: [{ path: "/b.jpg", error: "Access denied." }] },
    );
    expect(summary.requested).toBe(2);
    expect(summary.deletedCount).toBe(1);
    expect(summary.failed).toEqual([{ path: "/b.jpg", error: "Access denied." }]);
  });

  it("reports full success", () => {
    const summary = summarizeDeletion(["/a.jpg", "/b.jpg"], { deleted: ["/a.jpg", "/b.jpg"], errors: [] });
    expect(summary.requested).toBe(2);
    expect(summary.deletedCount).toBe(2);
    expect(summary.failed).toEqual([]);
  });
});
