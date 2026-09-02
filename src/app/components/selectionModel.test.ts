// MB41 — selection model (pure). Keeper-aware selection + cleanable candidates.
// MB44 — cleanable candidates are EXACT-only (UI matches the Cleanup Preview's
// executableGroups rule and the engine's classification gate).
import { describe, expect, it } from "vitest";
import { selectPossibleDuplicates, cleanableCandidates, groupClassificationOf } from "./selectionModel";

function g(id: string, files: string[], extra: { type?: string; classification?: string; similarity?: number } = {}): { id: string; type?: string; classification?: string; similarity?: number; files: { path: string }[] } {
  return { id, files: files.map((path) => ({ path })), ...extra };
}
const kmap = (m: Record<string, string>) => new Map(Object.entries(m));

describe("selectPossibleDuplicates", () => {
  it("selects candidates only (never the keeper)", () => {
    const groups = [g("g1", ["a.jpg", "b.jpg", "c.jpg"])];
    const sel = selectPossibleDuplicates(groups, kmap({ g1: "a.jpg" }));
    expect(sel.sort()).toEqual(["b.jpg", "c.jpg"]);
  });

  it("selects nothing for a keeper-less group (conservative)", () => {
    const groups = [g("g1", ["a.jpg", "b.jpg", "c.jpg"])];
    expect(selectPossibleDuplicates(groups, new Map())).toEqual([]);
  });

  it("selects nothing for a keeper-only group", () => {
    const groups = [g("g1", ["a.jpg"])];
    expect(selectPossibleDuplicates(groups, kmap({ g1: "a.jpg" }))).toEqual([]);
  });

  it("handles multiple groups independently", () => {
    const groups = [g("g1", ["a.jpg", "b.jpg"]), g("g2", ["c.png", "d.png"])];
    const sel = selectPossibleDuplicates(groups, kmap({ g1: "a.jpg", g2: "c.png" }));
    expect(sel.sort()).toEqual(["b.jpg", "d.png"]);
  });

  it("a group without a keeper contributes nothing while others do", () => {
    const groups = [g("g1", ["a.jpg", "b.jpg"]), g("g2", ["c.png", "d.png"])];
    const sel = selectPossibleDuplicates(groups, kmap({ g2: "c.png" }));
    expect(sel).toEqual(["d.png"]);
  });

  it("is deterministic and deduplicates paths", () => {
    const groups = [g("g1", ["a.jpg", "b.jpg"]), g("g2", ["b.jpg", "c.jpg"])];
    const sel = selectPossibleDuplicates(groups, kmap({ g1: "a.jpg", g2: "b.jpg" }));
    expect(sel.sort()).toEqual(["c.jpg", "b.jpg"].sort());
  });

  it("empty groups / no groups produce an empty result", () => {
    expect(selectPossibleDuplicates([], new Map())).toEqual([]);
    expect(selectPossibleDuplicates([g("g1", [])], kmap({ g1: "x" }))).toEqual([]);
  });
});

describe("cleanableCandidates", () => {
  const groups = [g("g1", ["a.jpg", "b.jpg", "c.jpg"], { type: "exact" }), g("g2", ["d.png", "e.png"], { type: "exact" })];
  const keepers = kmap({ g1: "a.jpg" });

  it("returns only selected non-keeper files in keeper-chosen groups", () => {
    expect(cleanableCandidates(groups, keepers, ["b.jpg", "d.png"]).sort()).toEqual(["b.jpg"]);
  });

  it("never includes a selected keeper", () => {
    expect(cleanableCandidates(groups, keepers, ["a.jpg", "b.jpg"])).toEqual(["b.jpg"]);
  });

  it("excludes files from keeper-less groups", () => {
    expect(cleanableCandidates(groups, keepers, ["d.png"])).toEqual([]);
  });

  it("empty selection → empty result", () => {
    expect(cleanableCandidates(groups, keepers, [])).toEqual([]);
  });
});

describe("MB44 — cleanableCandidates is EXACT-only (no near/possible eligibility)", () => {
  const exactG = g("g1", ["a.jpg", "b.jpg"], { type: "exact" });
  const nearG = g("g2", ["c.jpg", "d.jpg"], { classification: "near", similarity: 96 });
  const possibleG = g("g3", ["e.jpg", "f.jpg"], { classification: "possible", similarity: 70 });
  const keepers = kmap({ g1: "a.jpg", g2: "c.jpg", g3: "e.jpg" });

  it("classifier resolves exact/near/possible consistently with the preview/engine", () => {
    expect(groupClassificationOf(exactG)).toBe("exact");
    expect(groupClassificationOf(nearG)).toBe("near");
    expect(groupClassificationOf(possibleG)).toBe("possible");
    expect(groupClassificationOf(g("x", ["a"]))).toBe("possible"); // no info → possible (like the engine)
    expect(groupClassificationOf({ id: "y", type: "exact", files: [] })).toBe("exact");
  });

  it("includes only EXACT-group candidates", () => {
    const sel = cleanableCandidates([exactG, nearG, possibleG], keepers, ["b.jpg", "d.jpg", "f.jpg"]);
    expect(sel).toEqual(["b.jpg"]);
  });

  it("near/possible candidates are never cleanable even with a keeper + selection", () => {
    expect(cleanableCandidates([nearG], keepers, ["d.jpg"])).toEqual([]);
    expect(cleanableCandidates([possibleG], keepers, ["f.jpg"])).toEqual([]);
  });

  it("selection with only near/possible candidates → zero cleanable (Delete/Trash disabled)", () => {
    expect(cleanableCandidates([exactG, nearG], keepers, ["b.jpg", "d.jpg"]).sort()).toEqual(["b.jpg"]);
    expect(cleanableCandidates([nearG, possibleG], keepers, ["d.jpg", "f.jpg"])).toEqual([]);
  });
});