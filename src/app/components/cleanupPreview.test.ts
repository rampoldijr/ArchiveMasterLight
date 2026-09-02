import { describe, it, expect } from "vitest";
import { buildCleanupPreview, classificationOf } from "./cleanupPreview";
import type { CleanupInputGroup } from "./cleanupPreview";

function f(path: string, size = 10, sha256?: string) {
  return { path, name: path.split(/[\\/]/).pop() || path, size, ...(sha256 ? { sha256 } : {}) };
}
function g(id: string, type: "exact" | "similar", files: CleanupInputGroup["files"], classification?: string, similarity = 90): CleanupInputGroup {
  return { id, type, files, classification, similarity: type === "exact" ? 100 : similarity };
}

const keeper = (id: string, path: string) => new Map([[id, path]]);

describe("cleanupPreview — keeper model", () => {
  it("exact 2-file group: exactly one keeper and one candidate", () => {
    const group = g("exact_0", "exact", [f("C:\\A.jpg", 10, "h1"), f("D:\\B.jpg", 10, "h1")], "exact");
    const p = buildCleanupPreview([group], keeper("exact_0", "C:\\A.jpg"));
    expect(p.groups[0].keeper?.path).toBe("C:\\A.jpg");
    expect(p.groups[0].candidates.map((c) => c.path)).toEqual(["D:\\B.jpg"]);
    expect(p.groups[0].status).toBe("ready");
  });

  it("3-file group: one keeper, two candidates; recoverable excludes the keeper", () => {
    const group = g("g1", "exact", [f("a", 10, "h"), f("b", 20, "h"), f("c", 30, "h")], "exact");
    const p = buildCleanupPreview([group], keeper("g1", "b"));
    expect(p.groups[0].keeper?.path).toBe("b");
    expect(p.groups[0].candidates.length).toBe(2);
    expect(p.groups[0].recoverableSize).toBe(40); // 10 + 30, keeper (20) excluded
  });

  it("4-file group: one keeper, three candidates", () => {
    const group = g("g1", "exact", [f("a", 1, "h"), f("b", 1, "h"), f("c", 1, "h"), f("d", 1, "h")], "exact");
    const p = buildCleanupPreview([group], keeper("g1", "c"));
    expect(p.groups[0].candidates.length).toBe(3);
  });

  it("keeper never appears among candidates", () => {
    const group = g("g1", "exact", [f("a", 1, "h"), f("b", 1, "h")], "exact");
    const p = buildCleanupPreview([group], keeper("g1", "a"));
    expect(p.groups[0].candidates.some((c) => c.path === "a")).toBe(false);
  });

  it("at most one keeper per group (map holds a single value)", () => {
    const group = g("g1", "exact", [f("a", 1, "h"), f("b", 1, "h"), f("c", 1, "h")], "exact");
    const p = buildCleanupPreview([group], keeper("g1", "b"));
    const keepers = p.groups[0].files.filter((x) => x.path === p.groups[0].keeper?.path);
    expect(keepers.length).toBe(1);
  });
});

describe("cleanupPreview — safety rules", () => {
  it("exact requires SHA-256: missing -> blocked", () => {
    const group = g("g1", "exact", [f("a", 1), f("b", 1)], "exact");
    const p = buildCleanupPreview([group], keeper("g1", "a"));
    expect(p.groups[0].status).toBe("blocked");
    expect(p.groups[0].blockers.join()).toContain("SHA-256");
  });

  it("exact with SHA-256 -> ready", () => {
    const group = g("g1", "exact", [f("a", 1, "h"), f("b", 1, "h")], "exact");
    const p = buildCleanupPreview([group], keeper("g1", "a"));
    expect(p.groups[0].status).toBe("ready");
  });

  it("near -> warning 'not confirmed identical'", () => {
    const group = g("g1", "similar", [f("a.jpg", 1), f("b.jpg", 1)], "near", 96);
    const p = buildCleanupPreview([group], keeper("g1", "a.jpg"));
    expect(p.groups[0].status).toBe("warning");
    expect(p.groups[0].warnings.join()).toContain("not confirmed to be identical");
  });

  it("possible -> warning (unsafe unless confirmed)", () => {
    const group = g("g1", "similar", [f("a.jpg", 1), f("b.jpg", 1)], "possible", 88);
    const p = buildCleanupPreview([group], keeper("g1", "a.jpg"));
    expect(p.groups[0].status).toBe("warning");
    expect(p.groups[0].warnings.join()).toContain("unsafe");
  });

  it("missing keeper -> blocked", () => {
    const group = g("g1", "exact", [f("a", 1, "h"), f("b", 1, "h")], "exact");
    const p = buildCleanupPreview([group], new Map());
    expect(p.groups[0].status).toBe("blocked");
    expect(p.groups[0].blockers.join()).toContain("No keeper");
  });

  it("stale keeper (not in group) -> blocked", () => {
    const group = g("g1", "exact", [f("a", 1, "h"), f("b", 1, "h")], "exact");
    const p = buildCleanupPreview([group], keeper("g1", "Z:\\gone.txt"));
    expect(p.groups[0].status).toBe("blocked");
    expect(p.groups[0].blockers.join()).toContain("not part of this group");
  });

  it("missing path -> blocked", () => {
    const group = g("g1", "exact", [f("", 1, "h"), f("b", 1, "h")], "exact");
    const p = buildCleanupPreview([group], keeper("g1", "b"));
    expect(p.groups[0].status).toBe("blocked");
    expect(p.groups[0].blockers.join()).toContain("Missing file path");
  });

  it("aggregate status: any blocked -> blocked, any warning -> warning, else ready", () => {
    const ok = g("g1", "exact", [f("a", 1, "h"), f("b", 1, "h")], "exact");
    const bad = g("g2", "exact", [f("c", 1), f("d", 1)], "exact"); // missing sha256
    const near = g("g3", "similar", [f("e.jpg", 1), f("f.jpg", 1)], "near", 96);
    expect(buildCleanupPreview([ok, bad], new Map([["g1", "a"], ["g2", "c"]])).status).toBe("blocked");
    expect(buildCleanupPreview([ok, near], new Map([["g1", "a"], ["g3", "e.jpg"]])).status).toBe("warning");
    expect(buildCleanupPreview([ok], keeper("g1", "a")).status).toBe("ready");
  });
});

describe("cleanupPreview — determinism + totals", () => {
  it("preserves group order and candidate order deterministically", () => {
    const a = g("g1", "exact", [f("a", 1, "h"), f("b", 1, "h")], "exact");
    const b = g("g2", "exact", [f("x", 1, "h"), f("y", 1, "h"), f("z", 1, "h")], "exact");
    const p1 = buildCleanupPreview([a, b], keeper("g2", "y"));
    const p2 = buildCleanupPreview([a, b], keeper("g2", "y"));
    expect(JSON.stringify(p1.groups)).toBe(JSON.stringify(p2.groups));
    expect(p1.groups.map((g) => g.groupNumber)).toEqual([1, 2]);
  });

  it("computes totals across prepared groups (candidates + recoverable)", () => {
    const a = g("g1", "exact", [f("a", 10, "h"), f("b", 10, "h")], "exact");
    const b = g("g2", "exact", [f("x", 5, "h"), f("y", 5, "h"), f("z", 5, "h")], "exact");
    const p = buildCleanupPreview([a, b], keeper("g1", "a"));
    // Only group g1 is prepared (has a keeper); g2 is keeper-less -> blocked.
    expect(p.totalGroups).toBe(1);
    expect(p.totalFiles).toBe(2);
    expect(p.totalCandidates).toBe(1);
    expect(p.totalRecoverable).toBe(10); // candidate b only; keeper excluded
    expect(p.status).toBe("blocked");
  });
});

describe("cleanupPreview — classification", () => {
  it("derives classification from explicit value or type/similarity", () => {
    expect(classificationOf(g("x", "exact", [], "exact"))).toBe("exact");
    expect(classificationOf(g("x", "similar", [], undefined, 96))).toBe("near");
    expect(classificationOf(g("x", "similar", [], undefined, 88))).toBe("possible");
    expect(classificationOf(g("x", "similar", [], "possible", 70))).toBe("possible");
  });
});