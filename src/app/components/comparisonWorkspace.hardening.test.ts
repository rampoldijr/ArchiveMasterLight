// MB29 — Comparison Workspace hardening regression locks.
// Source-inspection parity tests matching the repo's existing test style:
// group position indicator, keyboard navigation, SHA-256 identity display,
// exact/near/possible match label, per-group remount (stale-data prevention),
// and that no destructive operations were introduced.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const ws = readFileSync(path.join(__dirname, "ComparisonWorkspace.tsx"), "utf8");
const fd = readFileSync(path.join(__dirname, "FindDuplicatesPage.tsx"), "utf8");
const files = readFileSync(path.join(__dirname, "FilesPage.tsx"), "utf8");

describe("MB29 group position indicator", () => {
  it("accepts groupCurrent/groupTotal props and renders a 1-based indicator", () => {
    expect(ws).toContain("groupCurrent?: number;");
    expect(ws).toContain("groupTotal?: number;");
    expect(ws).toMatch(/Group \{groupCurrent\} \/ \{groupTotal\}/);
  });
  it("wires the indicator from Find Duplicates and Files View", () => {
    expect(fd).toContain("groupCurrent={comparison.index + 1}");
    expect(fd).toContain("groupTotal={result?.groups?.length ?? 0}");
    expect(files).toContain("groupCurrent={comparisonGroupIndex != null ? comparisonGroupIndex + 1 : undefined}");
    expect(files).toContain("groupTotal={filteredDupsGroups.length}");
  });
});

describe("MB29 keyboard navigation", () => {
  it("handles ArrowLeft/ArrowRight/Escape with input-target filtering", () => {
    expect(ws).toContain('e.key === "ArrowLeft"');
    expect(ws).toContain('e.key === "ArrowRight"');
    expect(ws).toContain('e.key === "Escape"');
    // guards: never hijack arrow keys/Escape inside editable controls
    expect(ws).toContain('t.tagName === "INPUT"');
    expect(ws).toContain('t.isContentEditable');
    // listener attaches only while the workspace overlay is mounted
    expect(ws).toContain('window.addEventListener("keydown", onKey)');
    expect(ws).toContain('window.removeEventListener("keydown", onKey)');
  });
});

describe("MB29 file identity + match classification", () => {
  it("exposes SHA-256 from the analysis result (not recalculated)", () => {
    expect(ws).toContain("sha256ByPath");
    expect(ws).toContain("f.sha256");
    expect(ws).toContain("SHA-256");
    expect(ws).toContain("sha256={sha256ByPath.get(");
    // never hashes in the UI
    expect(ws.toLowerCase()).not.toContain("createhash");
  });
  it("uses an honest match label (Exact · SHA-256 / Near / Possible)", () => {
    expect(ws).toContain("Exact · SHA-256 content match");
    expect(ws).toContain("Near duplicate");
    expect(ws).toContain("Possible duplicate");
  });
});

describe("MB29 stale-group prevention", () => {
  it("remounts the workspace per group so prior decisions cannot leak", () => {
    expect(fd).toContain("key={comparison.index}");
    expect(files).toContain("key={comparisonGroupIndex ?? 0}");
  });
});

describe("MB29 safety — no destructive controls added", () => {
  it("does not add new destructive actions to the workspace", () => {
    // The workspace already has a deletion flow (Keep/Delete/Skip + Recycle Bin)
    // from earlier batches; this hardening adds none and no move/rename/copy.
    const src = ws.toLowerCase();
    expect(src.includes("rename")).toBe(false);
    expect(src.includes("move to disc")).toBe(false);
    expect(src.includes("copy selected")).toBe(false);
  });
});