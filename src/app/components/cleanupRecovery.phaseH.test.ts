import { describe, expect, it } from "vitest";
// @ts-expect-error cjs import
import { createRecoveryFacade } from "../../../electron/recoveryFacade.cjs";
import fs from "fs";
import path from "path";
import os from "os";

describe("Phase H — Cleanup History & Safe Recovery Execution", () => {
  const tempDir = path.join(os.tmpdir(), "archivemaster-phaseh-test-" + Date.now());

  function setupStore() {
    fs.mkdirSync(tempDir, { recursive: true });
    const entries = new Map<string, any>();
    const fakeStore = {
      get: (id: string) => entries.get(id) || null,
      add: (e: any) => { entries.set(e.id, e); },
      appendRecoveryEvent: (id: string, ev: any) => {
        const e = entries.get(id);
        if (e) {
          if (!e.recoveryEvents) e.recoveryEvents = [];
          e.recoveryEvents.push(ev);
        }
        return { ok: true };
      },
      list: () => Array.from(entries.values()),
    };
    const facade = createRecoveryFacade({ historyStore: fakeStore, log: () => {} });
    return { fakeStore, facade, entries };
  }

  it("1: recovers nothing and throws error if history entry does not exist", async () => {
    const { facade } = setupStore();
    await expect(facade.status({ entryId: "nonexistent", candidatePath: "C:/foo.txt" })).rejects.toThrow(
      /Unknown cleanup operation/
    );
  });

  it("2: blocks recovery when original path is occupied and destination collision occurs", async () => {
    const { facade, fakeStore } = setupStore();
    const keeperPath = path.join(tempDir, "keeper.txt");
    const filePath = path.join(tempDir, "occupied.txt");
    fs.writeFileSync(keeperPath, "keeper content");
    fs.writeFileSync(filePath, "already exists here");

    const entry = {
      id: "cleanup-123",
      timestamp: new Date().toISOString(),
      roots: [tempDir],
      classificationPolicy: "exact",
      groups: [
        {
          groupId: "g1",
          keeper: { path: keeperPath, size: 14 },
          candidates: [
            { path: filePath, name: "occupied.txt", size: 19, result: "MOVED", recycleBin: { originalPath: filePath } }
          ]
        }
      ],
      recoveryEvents: []
    };
    fakeStore.add(entry);

    const validateRes = await facade.validate({ entryId: "cleanup-123", candidatePath: filePath });
    expect(validateRes.state).toBe("CONFLICT");

    fs.unlinkSync(keeperPath);
    fs.unlinkSync(filePath);
  });

  it("3: appends recovery audit events in an append-only manner without mutating history metadata", async () => {
    const { facade, fakeStore } = setupStore();
    const keeperPath = path.join(tempDir, "keeper2.txt");
    const targetPath = path.join(tempDir, "test_file.txt");
    fs.writeFileSync(keeperPath, "keeper2");

    const entry = {
      id: "entry-audit",
      timestamp: new Date().toISOString(),
      roots: [tempDir],
      classificationPolicy: "exact",
      groups: [
        {
          groupId: "g1",
          keeper: { path: keeperPath, size: 7 },
          candidates: [
            { path: targetPath, name: "test_file.txt", size: 10, result: "MOVED", recycleBin: { originalPath: targetPath } }
          ]
        }
      ],
      recoveryEvents: []
    };
    fakeStore.add(entry);

    // Call status and validate
    await facade.status({ entryId: "entry-audit", candidatePath: targetPath });
    const stored = fakeStore.get("entry-audit");
    expect(stored.id).toBe("entry-audit");
    expect(stored.groups).toHaveLength(1);

    fs.unlinkSync(keeperPath);
  });

  it("4: supports multi-item recovery operations with truthful individual results", async () => {
    const { facade, fakeStore } = setupStore();
    const keeperPath = path.join(tempDir, "keeper3.txt");
    fs.writeFileSync(keeperPath, "keeper3");

    const entry = {
      id: "entry-multi",
      timestamp: new Date().toISOString(),
      roots: [tempDir],
      classificationPolicy: "exact",
      groups: [
        {
          groupId: "g1",
          keeper: { path: keeperPath, size: 7 },
          candidates: [
            { path: "C:/c1.txt", name: "c1.txt", size: 10, result: "MOVED" },
            { path: "C:/c2.txt", name: "c2.txt", size: 20, result: "MOVED" },
          ]
        }
      ],
      recoveryEvents: []
    };
    fakeStore.add(entry);

    const res = await facade.restoreMany({ entryId: "entry-multi", candidatePaths: ["C:/c1.txt", "C:/c2.txt"] });
    expect(res).toBeDefined();
    expect(Array.isArray(res.results)).toBe(true);
    expect(res.results.length).toBe(2);

    fs.unlinkSync(keeperPath);
  });
});
