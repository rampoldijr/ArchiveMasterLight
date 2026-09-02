import { describe, it, expect } from "vitest";
import { createRequire } from "module";
import { buildArchivePlan as buildClientPlan } from "../plan";
import type { FileRecord } from "../types";

const require = createRequire(import.meta.url);
const { buildArchivePlan: buildServerPlan } = require("../../../electron/plan.cjs");

function makeFiles(count: number, sizeBytes: number): FileRecord[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    name: `file-${String(i + 1).padStart(3, "0")}.bin`,
    type: "file",
    size: `${sizeBytes} B`,
    sizeBytes,
    date: "2024-03-15",
    path: `C:\\src\\file-${String(i + 1).padStart(3, "0")}.bin`,
    category: "Other",
    extension: ".bin",
  }));
}

const OPTIONS = {
  organizeBy: "original" as const,
  dateSource: "modified" as const,
  safetyMargin: 5,
  customSize: 1,
  customSizeUnit: "MB" as const,
  neverSplitDay: false,
};

interface ServerPlan {
  discs: { id: string; label: string; files: FileRecord[]; totalBytes: number; formattedSize: string }[];
  effectiveCapacityBytes: number;
}

describe("multi-disc plan parity (client plan.ts vs build plan.cjs)", () => {
  const files = makeFiles(70, 102400);
  const client = buildClientPlan({ files, profileKey: "custom", profileSizeGb: 1 / 1024, options: OPTIONS });
  const server = buildServerPlan({ files, profileKey: "custom", profileSizeGb: 1 / 1024, options: OPTIONS }) as ServerPlan;

  it("does not collapse to a single disc", () => {
    expect(client.discs.length).toBeGreaterThan(5);
    expect(server.discs.length).toBeGreaterThan(5);
  });

  it("produces the same disc count as the authoritative client plan", () => {
    expect(server.discs.length).toBe(client.discs.length);
  });

  it("conserves every file exactly once", () => {
    const clientCount = client.discs.reduce((s, d) => s + d.files.length, 0);
    const serverCount = server.discs.reduce((s, d) => s + d.files.length, 0);
    expect(clientCount).toBe(files.length);
    expect(serverCount).toBe(files.length);
  });

  it("never exceeds the effective per-disc capacity", () => {
    for (const d of server.discs) {
      expect(d.totalBytes).toBeLessThanOrEqual(server.effectiveCapacityBytes);
    }
    for (const d of client.discs) {
      expect(d.totalBytes).toBeLessThanOrEqual(client.effectiveCapacityBytes);
    }
  });

  it("uses deterministic contiguous DISC numbering", () => {
    const labels = server.discs.map((d) => d.label);
    expect(labels[0]).toBe("DISC_001");
    labels.forEach((label, i) => {
      expect(label).toBe(`DISC_${String(i + 1).padStart(3, "0")}`);
    });
  });

  it("keeps contiguous unique labels when a file exceeds disc capacity (oversized-file regression)", () => {
    const bigFile = makeFiles(1, 200 * 1024 * 1024)[0];
    const bigFileRecord = { ...bigFile, name: "oversized.bin", path: "C:\\src\\oversized.bin" };
    const normalFiles = makeFiles(6, 10 * 1024 * 1024).map((f, i) => ({ ...f, name: `norm-${i}.bin`, path: `C:\\src\\norm-${i}.bin` }));
    const set = [bigFileRecord, ...normalFiles];
    const opts = { organizeBy: "original" as const, dateSource: "modified" as const, safetyMargin: 0, customSize: 100, customSizeUnit: "MB" as const, neverSplitDay: false };
    const c = buildClientPlan({ files: set, profileKey: "custom", profileSizeGb: 0, options: opts });
    const s = buildServerPlan({ files: set, profileKey: "custom", profileSizeGb: 0, options: opts }) as ServerPlan;

    const expectContiguous = (plan: { discs: { label: string }[] }) => {
      plan.discs.forEach((d, i) => {
        expect(d.label).toBe(`DISC_${String(i + 1).padStart(3, "0")}`);
      });
      const labels = plan.discs.map((d) => d.label);
      expect(new Set(labels).size).toBe(labels.length);
    };
    expectContiguous(c);
    expectContiguous(s);
    expect(c.discs.length).toBe(s.discs.length);
    const totalClient = c.discs.reduce((sum, d) => sum + d.files.length, 0);
    expect(totalClient).toBe(set.length);
  });
});
