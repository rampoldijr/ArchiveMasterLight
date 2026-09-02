// Pure line-oriented text diff engine (no React, no DOM, no Electron).
// Deterministic LCS-based comparison operating on normalized lines.

export type DiffKind = "equal" | "added" | "removed" | "changed";

export interface DiffLine {
  kind: DiffKind;
  aLine: number | null; // 1-based line number in A (null when no A line)
  bLine: number | null; // 1-based line number in B (null when no B line)
  aText: string | null;
  bText: string | null;
}

export interface DiffStats {
  additions: number; // unpaired added lines
  removals: number;  // unpaired removed lines
  changes: number;   // changed pairs (removed + added paired together)
  totalA: number;    // total lines in A
  totalB: number;    // total lines in B
}

export interface DiffResult {
  lines: DiffLine[];
  stats: DiffStats;
}

// CRLF/CR → LF. Read-only normalization; source files are never modified.
export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function splitLines(text: string): string[] {
  const normalized = normalizeLineEndings(text);
  if (normalized.length === 0) return [];
  const lines = normalized.split("\n");
  // A trailing newline yields a phantom empty last element — drop it.
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

// Beyond this many cells, the middle region is considered too large for a full
// LCS DP; fall back to a "remove-then-add" representation to keep the UI usable.
const MAX_DP_CELLS = 1_000_000;

type RawOp = { type: "equal" | "remove" | "add"; a?: number; b?: number };

function lcsOps(a: string[], b: string[]): RawOp[] {
  const m = a.length;
  const n = b.length;
  const stride = n + 1;
  const dp = new Uint32Array((m + 1) * (n + 1));
  const idx = (i: number, j: number) => i * stride + j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) dp[idx(i, j)] = dp[idx(i - 1, j - 1)] + 1;
      else dp[idx(i, j)] = Math.max(dp[idx(i - 1, j)], dp[idx(i, j - 1)]);
    }
  }
  const ops: RawOp[] = [];
  let i = m;
  let j = n;
  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1]) {
      ops.push({ type: "equal", a: i - 1, b: j - 1 });
      i--; j--;
    } else if (dp[idx(i - 1, j)] >= dp[idx(i, j - 1)]) {
      ops.push({ type: "remove", a: i - 1 });
      i--;
    } else {
      ops.push({ type: "add", b: j - 1 });
      j--;
    }
  }
  while (i > 0) { ops.push({ type: "remove", a: i - 1 }); i--; }
  while (j > 0) { ops.push({ type: "add", b: j - 1 }); j--; }
  ops.reverse();
  return ops;
}

function fallbackOps(a: string[], b: string[]): RawOp[] {
  const ops: RawOp[] = [];
  for (let i = 0; i < a.length; i++) ops.push({ type: "remove", a: i });
  for (let j = 0; j < b.length; j++) ops.push({ type: "add", b: j });
  return ops;
}

export function computeDiff(textA: string, textB: string): DiffResult {
  const a = splitLines(textA);
  const b = splitLines(textB);

  // Trim common prefix.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;

  // Trim common suffix (relative to the remaining slice).
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;

  const midA = a.slice(start, a.length - end);
  const midB = b.slice(start, b.length - end);
  const midOps = midA.length * midB.length <= MAX_DP_CELLS ? lcsOps(midA, midB) : fallbackOps(midA, midB);

  // Assemble the full op sequence with absolute indices.
  const raw: RawOp[] = [];
  for (let k = 0; k < start; k++) raw.push({ type: "equal", a: k, b: k });
  for (const op of midOps) {
    raw.push({
      type: op.type,
      a: op.a != null ? op.a + start : undefined,
      b: op.b != null ? op.b + start : undefined,
    });
  }
  for (let k = 0; k < end; k++) raw.push({ type: "equal", a: a.length - end + k, b: b.length - end + k });

  // Build DiffLine rows, pairing adjacent removed+added runs into "changed" rows.
  const lines: DiffLine[] = [];
  let additions = 0;
  let removals = 0;
  let changes = 0;
  let i = 0;
  while (i < raw.length) {
    if (raw[i].type === "equal") {
      const op = raw[i];
      lines.push({ kind: "equal", aLine: (op.a as number) + 1, bLine: (op.b as number) + 1, aText: a[op.a as number], bText: b[op.b as number] });
      i++;
      continue;
    }
    // A "hunk" is a consecutive run of non-equal ops.
    const removes: RawOp[] = [];
    const adds: RawOp[] = [];
    while (i < raw.length && raw[i].type !== "equal") {
      if (raw[i].type === "remove") removes.push(raw[i]);
      else adds.push(raw[i]);
      i++;
    }
    const paired = Math.min(removes.length, adds.length);
    for (let p = 0; p < paired; p++) {
      lines.push({
        kind: "changed",
        aLine: (removes[p].a as number) + 1,
        bLine: (adds[p].b as number) + 1,
        aText: a[removes[p].a as number],
        bText: b[adds[p].b as number],
      });
      changes++;
    }
    for (let p = paired; p < removes.length; p++) {
      lines.push({ kind: "removed", aLine: (removes[p].a as number) + 1, bLine: null, aText: a[removes[p].a as number], bText: null });
      removals++;
    }
    for (let p = paired; p < adds.length; p++) {
      lines.push({ kind: "added", aLine: null, bLine: (adds[p].b as number) + 1, aText: null, bText: b[adds[p].b as number] });
      additions++;
    }
  }

  return {
    lines,
    stats: { additions, removals, changes, totalA: a.length, totalB: b.length },
  };
}
