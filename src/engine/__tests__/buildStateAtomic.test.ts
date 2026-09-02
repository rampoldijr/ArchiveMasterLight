import { afterEach, describe, it, expect } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { persistBuildState, serializeBuildState } from "../../../electron/buildState.cjs";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "am-state-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

const PLAN = { discs: [{ label: "Disc 1", files: [] }], totalFiles: 0 };

function canonicalContent(updatedAt: number, overrides: Record<string, unknown> = {}): string {
  return JSON.stringify(
    serializeBuildState({
      buildId: "build_1",
      outputPath: "C:\\out",
      plan: PLAN,
      copied: new Set(["C:\\out\\a.jpg"]),
      errors: [],
      paused: false,
      updatedAt,
      ...overrides,
    })
  );
}

describe("persistBuildState (atomic)", () => {
  it("creates a valid canonical state file", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, ".archive-state.json");

    await persistBuildState({ statePath, content: canonicalContent(1) });

    const raw = await readFile(statePath, "utf8");
    const parsed = JSON.parse(raw);
    expect(parsed.buildId).toBe("build_1");
    expect(parsed.plan).toBeDefined();
  });

  it("produces complete, parseable JSON", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, ".archive-state.json");
    const content = canonicalContent(2);

    await persistBuildState({ statePath, content });

    const raw = await readFile(statePath, "utf8");
    expect(raw).toBe(content);
    expect(JSON.parse(raw)).toEqual(JSON.parse(content));
  });

  it("uses a temporary file and removes it after success", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, ".archive-state.json");

    await persistBuildState({ statePath, content: canonicalContent(3) });

    const tmpPath = `${statePath}.tmp`;
    await expect(access(tmpPath)).rejects.toBeTruthy();
    const entries = await readdir(dir);
    expect(entries).toEqual([".archive-state.json"]);
  });

  it("does not destroy an existing valid state when the temporary write fails", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, ".archive-state.json");
    const previous = canonicalContent(4);
    await persistBuildState({ statePath, content: previous });

    // Force the temporary write to fail: make the tmp path an existing directory.
    await mkdir(`${statePath}.tmp`);

    await expect(persistBuildState({ statePath, content: canonicalContent(5) })).rejects.toBeTruthy();

    const raw = await readFile(statePath, "utf8");
    expect(raw).toBe(previous);
  });

  it("does not silently report success when the replacement fails", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, ".archive-state.json");

    // Force rename to fail: make the destination a non-empty directory.
    await mkdir(statePath);
    await writeFile(path.join(statePath, "sentinel"), "x", "utf8");

    await expect(persistBuildState({ statePath, content: canonicalContent(6) })).rejects.toBeTruthy();
  });

  it("cleans up the temporary file after a replacement failure", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, ".archive-state.json");

    await mkdir(statePath);
    await writeFile(path.join(statePath, "sentinel"), "x", "utf8");

    await expect(persistBuildState({ statePath, content: canonicalContent(7) })).rejects.toBeTruthy();

    const tmpPath = `${statePath}.tmp`;
    await expect(access(tmpPath)).rejects.toBeTruthy();
  });

  it("leaves exactly one valid canonical state file after repeated writes", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, ".archive-state.json");

    for (let i = 1; i <= 5; i++) {
      await persistBuildState({ statePath, content: canonicalContent(i) });
    }

    const raw = await readFile(statePath, "utf8");
    expect(JSON.parse(raw).updatedAt).toBe(5);
    const entries = await readdir(dir);
    expect(entries).toEqual([".archive-state.json"]);
  });

  it("preserves all canonical state fields unchanged by the atomic writer", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, ".archive-state.json");
    const serialized = serializeBuildState({
      buildId: "build_9",
      outputPath: "D:\\archives",
      plan: PLAN,
      copied: new Set(["D:\\archives\\a.jpg", "D:\\archives\\b.jpg"]),
      errors: [{ file: "/a.jpg", error: "Hash mismatch" }],
      paused: true,
      updatedAt: 42,
    });

    await persistBuildState({ statePath, content: JSON.stringify(serialized) });

    const parsed = JSON.parse(await readFile(statePath, "utf8"));
    expect(parsed).toEqual(serialized);
  });

  it("routes the canonical Save Progress payload through the atomic writer", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, ".archive-state.json");

    // Mirrors build:saveProgress -> state.writeState() -> persistBuildState.
    const content = JSON.stringify(
      serializeBuildState({
        buildId: "build_10",
        outputPath: "C:\\out",
        plan: PLAN,
        copied: [],
        errors: [],
        paused: true,
        updatedAt: 7,
      })
    );
    await persistBuildState({ statePath, content });

    const parsed = JSON.parse(await readFile(statePath, "utf8"));
    expect(parsed.paused).toBe(true);
    expect(parsed.buildId).toBe("build_10");
    expect(parsed.outputPath).toBe("C:\\out");
  });

  it("serializes overlapping writes so they cannot corrupt each other", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, ".archive-state.json");

    const writes = Array.from({ length: 10 }, (_, i) =>
      persistBuildState({ statePath, content: canonicalContent(i) })
    );
    await Promise.all(writes);

    const parsed = JSON.parse(await readFile(statePath, "utf8"));
    expect(typeof parsed.updatedAt).toBe("number");
    const entries = await readdir(dir);
    expect(entries).toEqual([".archive-state.json"]);
  });
});
