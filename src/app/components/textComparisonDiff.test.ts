import { describe, it, expect } from "vitest";
import {
  computeDiff, splitLines, normalizeLineEndings, type DiffLine,
} from "./textComparisonDiff";

function kinds(d: { lines: DiffLine[] }): string[] {
  return d.lines.map((l) => l.kind);
}
function stats(d: ReturnType<typeof computeDiff>) {
  return d.stats;
}

describe("textComparisonDiff — line splitting / normalization", () => {
  it("normalizes CRLF and CR to LF", () => {
    expect(normalizeLineEndings("a\r\nb\rc")).toBe("a\nb\nc");
  });

  it("splits into lines and drops trailing newline phantom line", () => {
    expect(splitLines("a\nb\nc\n")).toEqual(["a", "b", "c"]);
    expect(splitLines("a\nb\nc")).toEqual(["a", "b", "c"]);
  });

  it("handles empty, single-line, and blank-line inputs", () => {
    expect(splitLines("")).toEqual([]);
    expect(splitLines("only")).toEqual(["only"]);
    expect(splitLines("a\n\nb")).toEqual(["a", "", "b"]);
  });
});

describe("textComparisonDiff — computeDiff", () => {
  it("detects identical files", () => {
    const d = computeDiff("a\nb\nc\n", "a\nb\nc\n");
    expect(kinds(d)).toEqual(["equal", "equal", "equal"]);
    expect(stats(d)).toMatchObject({ additions: 0, removals: 0, changes: 0, totalA: 3, totalB: 3 });
  });

  it("handles empty vs non-empty", () => {
    const d = computeDiff("", "x\ny\n");
    expect(kinds(d)).toEqual(["added", "added"]);
    expect(stats(d)).toMatchObject({ additions: 2, removals: 0, changes: 0 });
  });

  it("handles non-empty vs empty", () => {
    const d = computeDiff("x\ny\n", "");
    expect(kinds(d)).toEqual(["removed", "removed"]);
    expect(stats(d)).toMatchObject({ additions: 0, removals: 2, changes: 0 });
  });

  it("detects a middle insertion", () => {
    const d = computeDiff("a\nb\nc\n", "a\nb\nX\nc\n");
    expect(stats(d)).toMatchObject({ additions: 1, removals: 0, changes: 0 });
  });

  it("detects a middle deletion", () => {
    const d = computeDiff("a\nb\nc\n", "a\nc\n");
    expect(stats(d)).toMatchObject({ additions: 0, removals: 1, changes: 0 });
  });

  it("detects a replacement as a change", () => {
    const d = computeDiff("a\nb\nc\n", "a\nX\nc\n");
    expect(kinds(d)).toEqual(["equal", "changed", "equal"]);
    expect(stats(d)).toMatchObject({ additions: 0, removals: 0, changes: 1 });
  });

  it("detects multiple changes", () => {
    const d = computeDiff("a\nb\nc\nd\ne\n", "a\nB\nc\nD\ne\n");
    expect(stats(d)).toMatchObject({ changes: 2, additions: 0, removals: 0 });
  });

  it("handles addition at beginning", () => {
    const d = computeDiff("b\nc\n", "a\nb\nc\n");
    expect(kinds(d)).toEqual(["added", "equal", "equal"]);
  });

  it("handles addition at end", () => {
    const d = computeDiff("a\nb\n", "a\nb\nc\n");
    expect(kinds(d)).toEqual(["equal", "equal", "added"]);
  });

  it("handles removal at beginning", () => {
    const d = computeDiff("a\nb\nc\n", "b\nc\n");
    expect(kinds(d)).toEqual(["removed", "equal", "equal"]);
  });

  it("handles removal at end", () => {
    const d = computeDiff("a\nb\nc\n", "a\nb\n");
    expect(kinds(d)).toEqual(["equal", "equal", "removed"]);
  });

  it("handles different line counts", () => {
    const d = computeDiff("a\nb\nc\n", "a\nb\nc\nd\ne\n");
    expect(stats(d)).toMatchObject({ additions: 2, removals: 0, changes: 0, totalA: 3, totalB: 5 });
  });

  it("normalizes CRLF vs LF to identical", () => {
    const d = computeDiff("a\r\nb\r\nc\r\n", "a\nb\nc\n");
    expect(stats(d)).toMatchObject({ additions: 0, removals: 0, changes: 0 });
  });

  it("assigns correct line numbers for a change", () => {
    const d = computeDiff("a\nb\nc\n", "a\nX\nc\n");
    const changed = d.lines.find((l) => l.kind === "changed");
    expect(changed).toBeTruthy();
    expect(changed!.aLine).toBe(2);
    expect(changed!.bLine).toBe(2);
    expect(changed!.aText).toBe("b");
    expect(changed!.bText).toBe("X");
  });

  it("assigns correct line numbers after insertions/deletions", () => {
    const d = computeDiff("a\nc\n", "a\nb\nc\n");
    // a equal (1,1), b added (null,2), c equal (2,3)
    expect(d.lines[1].kind).toBe("added");
    expect(d.lines[1].aLine).toBeNull();
    expect(d.lines[1].bLine).toBe(2);
    expect(d.lines[2].kind).toBe("equal");
    expect(d.lines[2].aLine).toBe(2);
    expect(d.lines[2].bLine).toBe(3);
  });

  it("is deterministic", () => {
    const a = "l1\nl2\nl3\nl4\n";
    const b = "l1\nchanged\nl3\nadded\nl4\n";
    const d1 = computeDiff(a, b);
    const d2 = computeDiff(a, b);
    expect(d1).toEqual(d2);
  });

  it("summarizes a mixed diff", () => {
    const d = computeDiff("a\nb\nc\n", "a\nX\nc\nY\nZ\n");
    // equal a, changed b->X, equal c, added Y, added Z
    expect(stats(d)).toMatchObject({ additions: 2, removals: 0, changes: 1, totalA: 3, totalB: 5 });
  });

  it("handles large mostly-different files via fallback without hanging", () => {
    const a = Array.from({ length: 1200 }, (_, i) => `a${i}`).join("\n");
    const b = Array.from({ length: 1200 }, (_, i) => `b${i}`).join("\n");
    const d = computeDiff(a, b);
    expect(stats(d).totalA).toBe(1200);
    expect(stats(d).totalB).toBe(1200);
    expect(d.lines.length).toBeGreaterThan(0);
  });
});
