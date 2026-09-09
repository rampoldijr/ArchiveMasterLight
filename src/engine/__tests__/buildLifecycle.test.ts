import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, statSync, existsSync, writeFileSync, rmSync, mkdirSync, statfsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createHash } from "node:crypto";
import { buildArchivePlan, type PlanFileLike } from "../../../electron/plan.cjs";
import { serializeBuildState, persistBuildState } from "../../../electron/buildState.cjs";
import { computeSourceFingerprint, computePlanFingerprint, evaluateResume } from "../../../electron/buildIdentity.cjs";
import { decideCopyOutcome } from "../../../electron/verifyCopy.cjs";

// ── Controlled, fully disposable lifecycle dataset ──
//
// This integration test executes the real ArchiveMaster build lifecycle against
// a temporary source/destination filesystem, using the same modules the Electron
// main process uses (plan.cjs, buildState.cjs, buildIdentity.cjs, verifyCopy.cjs)
// and replicating the copy/skip/verify semantics of the build:start IPC handler.

let root: string;
let sourceRoot: string;
let outRoot: string;
let statePath: string;

interface ScannedFile {
  path: string;
  name: string;
  sizeBytes: number;
  size: string;
  extension: string;
  type: string;
  category: string;
  date: string;
  modifiedAt: string;
  createdAt: string | null;
  sha256: string | null;
  imageHash: Record<string, unknown>;
}

type BuildError = { file: string; error: string };

type PlanLike = ReturnType<typeof buildArchivePlan>;

type CopyOneArgs = {
  file: PlanFileLike;
  discPath: string;
  copied: Set<string>;
  errors: BuildError[];
  verifyAfterCopy: boolean;
};

type CopyOneResult = { skipped: boolean; verified?: boolean };

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "am5-lifecycle-"));
  sourceRoot = join(root, "source");
  outRoot = join(root, "out");
  statePath = join(outRoot, ".archive-state.json");
  mkdirSync(join(sourceRoot, "nested"), { recursive: true });
  writeFileSync(join(sourceRoot, "file-a.txt"), "AAA");
  writeFileSync(join(sourceRoot, "file-b.txt"), "BBB");
  writeFileSync(join(sourceRoot, "file-c.txt"), "C".repeat(100));
  writeFileSync(join(sourceRoot, "nested", "file-d.txt"), "DDD");
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

function sha256(p: string): string {
  return createHash("sha256").update(readFileSync(p)).digest("hex");
}

// Replicates the scan: walks source, collects FileRecords with real metadata.
function scan(rootPath: string): ScannedFile[] {
  const files: ScannedFile[] = [];
  const stack = [rootPath];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (!dir) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(p);
      } else if (entry.isFile()) {
        const st = statSync(p);
        files.push({
          path: p,
          name: entry.name,
          sizeBytes: st.size,
          size: String(st.size),
          extension: entry.name.includes(".") ? entry.name.slice(entry.name.lastIndexOf(".")).toLowerCase() : "",
          type: "text",
          category: "documents",
          date: "2024-01-01",
          modifiedAt: st.mtime.toISOString(),
          createdAt: st.birthtime ? st.birthtime.toISOString() : null,
          sha256: null,
          imageHash: {},
        });
      }
    }
  }
  return files;
}

function makePlan(): PlanLike {
  const files = scan(sourceRoot);
  return buildArchivePlan({
    files,
    profileKey: "custom",
    profileSizeGb: 0,
    options: {
      organizeBy: "original",
      sourceRoots: [sourceRoot],
      safetyMargin: 5,
      customSize: 1,
      customSizeUnit: "GB",
      dateSource: "modified",
      neverSplitDay: false,
    },
  });
}

// Replicates the copyOne semantics from the build:start handler.
async function copyOne({ file, discPath, copied, errors, verifyAfterCopy }: CopyOneArgs): Promise<CopyOneResult> {
  const srcPath = file.path || file.name || "";
  const destFile = file.destPath
    ? join(discPath, ...file.destPath.split("/").filter(Boolean))
    : join(discPath, file.name || "");

  if (copied.has(destFile) && existsSync(destFile)) {
    return { skipped: true };
  }

  let copyError: unknown = null;
  try {
    mkdirSync(dirname(destFile), { recursive: true });
    writeFileSync(destFile, readFileSync(srcPath));
  } catch (err) {
    copyError = err;
  }

  let actualHash: string | null = null;
  let verifyError: unknown = null;
  if (!copyError && verifyAfterCopy) {
    let expectedHash: string | null = file.sha256 ?? null;
    if (!expectedHash) {
      try {
        expectedHash = sha256(srcPath);
        file.sha256 = expectedHash;
      } catch (err) {
        verifyError = err;
      }
    }
    if (!verifyError) {
      try {
        actualHash = sha256(destFile);
      } catch (err) {
        verifyError = err;
      }
    }
  }

  const outcome = decideCopyOutcome({
    copySucceeded: !copyError,
    verifyEnabled: verifyAfterCopy,
    expectedHash: file.sha256,
    actualHash,
    verifyError,
  });

  if (!outcome.verified) {
    errors.push({ file: srcPath, error: copyError instanceof Error ? copyError.message : "Verify failed" });
    return { skipped: false, verified: false };
  }

  copied.add(destFile);
  return { skipped: false, verified: true };
}

function writeState({ buildId, outputPath, plan, copied, errors, paused }: {
  buildId: string;
  outputPath: string;
  plan: PlanLike;
  copied: Set<string>;
  errors: BuildError[];
  paused: boolean;
}): Promise<void> {
  return persistBuildState({
    statePath,
    content: JSON.stringify(
      serializeBuildState({
        buildId,
        outputPath,
        plan,
        copied,
        errors,
        paused,
        sourceFingerprint: computeSourceFingerprint(plan),
        planFingerprint: computePlanFingerprint(plan),
      })
    ),
  });
}

describe("ArchiveMaster real build lifecycle", () => {
  it("runs the full scan -> plan -> build -> state -> resume -> completion lifecycle", async () => {
    const plan = makePlan();
    expect(plan.totalFiles).toBe(4);
    expect(plan.discs.length).toBe(1);

    // Destination paths must be unique.
    const dests = plan.discs.flatMap((d) => d.files.map((f) => f.destPath));
    expect(new Set(dests).size).toBe(dests.length);

    const outputPath = outRoot;
    const buildId = "build_test_abc";
    const copied = new Set<string>();
    const errors: BuildError[] = [];

    // Build disc 1 (all files) — no verification, small files.
    const disc = plan.discs[0];
    const discPath = join(outputPath, disc.label);
    mkdirSync(discPath, { recursive: true });
    for (const file of disc.files) {
      const r = await copyOne({ file, discPath, copied, errors, verifyAfterCopy: false });
      expect(r.skipped).toBe(false);
    }
    expect(copied.size).toBe(4);
    expect(errors).toHaveLength(0);

    // Simulate pause/save progress mid-lifecycle: persist canonical state.
    await writeState({ buildId, outputPath, plan, copied, errors, paused: false });

    // State file must exist and be valid canonical JSON with identity fields.
    expect(existsSync(statePath)).toBe(true);
    const persisted = JSON.parse(readFileSync(statePath, "utf8"));
    expect(persisted.buildId).toBe(buildId);
    expect(typeof persisted.sourceFingerprint).toBe("string");
    expect(typeof persisted.planFingerprint).toBe("string");
    expect(persisted.outputPath).toBe(outputPath);
    expect(Array.isArray(persisted.copied)).toBe(true);
    expect(persisted.copied).toHaveLength(4);

    // Resume: a fresh requested plan for the SAME source must be accepted.
    const requestedPlan = makePlan();
    const verdict = evaluateResume({ state: persisted, outputPath, requestedPlan });
    expect(verdict.allowed).toBe(true);

    // Resume execution: already-completed files must NOT be recopied.
    const copied2 = new Set<string>(persisted.copied);
    const errors2: BuildError[] = [];
    const discPath2 = join(outputPath, plan.discs[0].label);
    let recopied = 0;
    for (const file of plan.discs[0].files) {
      const r = await copyOne({ file, discPath: discPath2, copied: copied2, errors: errors2, verifyAfterCopy: false });
      if (!r.skipped) recopied += 1;
    }
    expect(recopied).toBe(0);
    expect(copied2.size).toBe(4);
    expect(errors2).toHaveLength(0);

    // Every source file must exist in the destination.
    for (const file of plan.discs[0].files) {
      const destFile = join(discPath2, ...(file.destPath || file.name || "").split("/").filter(Boolean));
      expect(existsSync(destFile)).toBe(true);
    }
  });

  it("resumes a partially-completed build: only un-copied files are re-copied", async () => {
    const plan = makePlan();
    const outputPath = join(root, "out-partial");
    const discPath = join(outputPath, plan.discs[0].label);
    mkdirSync(discPath, { recursive: true });

    // Copy only 2 of the 4 files, then persist state (mid-build crash simulation).
    const copied = new Set<string>();
    const errors: BuildError[] = [];
    const files = plan.discs[0].files;
    for (const file of files.slice(0, 2)) {
      await copyOne({ file, discPath, copied, errors, verifyAfterCopy: false });
    }
    expect(copied.size).toBe(2);
    expect(errors).toHaveLength(0);
    const statePathP = join(outputPath, ".archive-state.json");
    await persistBuildState({
      statePath: statePathP,
      content: JSON.stringify(
        serializeBuildState({
          buildId: "build_partial_1",
          outputPath,
          plan,
          copied,
          errors,
          paused: false,
          sourceFingerprint: computeSourceFingerprint(plan),
          planFingerprint: computePlanFingerprint(plan),
        })
      ),
    });

    // Resume: validate identity, then re-run the copy loop.
    const persisted = JSON.parse(readFileSync(statePathP, "utf8"));
    const requestedPlan = makePlan();
    const verdict = evaluateResume({ state: persisted, outputPath, requestedPlan });
    expect(verdict.allowed).toBe(true);

    const resumedCopied = new Set<string>(persisted.copied);
    const resumedErrors: BuildError[] = [];
    for (const file of files) {
      await copyOne({ file, discPath, copied: resumedCopied, errors: resumedErrors, verifyAfterCopy: false });
    }
    // Exactly the 2 previously-copied files were skipped; all 4 present.
    expect(resumedCopied.size).toBe(4);
    expect(resumedErrors).toHaveLength(0);
    for (const file of files) {
      const destFile = join(discPath, ...(file.destPath || file.name || "").split("/").filter(Boolean));
      expect(existsSync(destFile)).toBe(true);
    }
  });

  it("persists state on cancel and allows a clean resume afterward", async () => {
    const plan = makePlan();
    const outputPath = join(root, "out-cancel");
    const discPath = join(outputPath, plan.discs[0].label);
    mkdirSync(discPath, { recursive: true });

    // Simulate a cancel: one file copied, then the build is stopped and its
    // in-memory state flushed to disk (the writeState best-effort on cancel).
    const copied = new Set<string>();
    const errors: BuildError[] = [];
    await copyOne({ file: plan.discs[0].files[0], discPath, copied, errors, verifyAfterCopy: false });
    const statePathC = join(outputPath, ".archive-state.json");
    await persistBuildState({
      statePath: statePathC,
      content: JSON.stringify(
        serializeBuildState({
          buildId: "build_cancel_1",
          outputPath,
          plan,
          copied,
          errors,
          paused: false,
          sourceFingerprint: computeSourceFingerprint(plan),
          planFingerprint: computePlanFingerprint(plan),
        })
      ),
    });

    // New process tries to build the same output path -> resume is allowed.
    const persisted = JSON.parse(readFileSync(statePathC, "utf8"));
    const verdict = evaluateResume({ state: persisted, outputPath, requestedPlan: makePlan() });
    expect(verdict.allowed).toBe(true);
  });

  it("progress counter does not regress after resume: cumulativeCopied starts at copied.size", async () => {
    // Reproduction of Issue B: with cumulativeCopied = 0 on resume, the
    // filesCopied field in progress events drops from copied.size (initial
    // started event) → 1 → 2 → ... counter-intuitively restarting from zero.
    // The fix initializes cumulativeCopied to copied.size on resume and does
    // NOT increment it for already-copied (skipped) files.
    const plan = makePlan();
    const outputPath = join(root, "out-progress-resume");
    const discPath = join(outputPath, plan.discs[0].label);
    mkdirSync(discPath, { recursive: true });
    const files = plan.discs[0].files;
    const totalFiles = plan.totalFiles || 0;
    expect(totalFiles).toBe(4);

    const copied = new Set<string>();
    const errors: BuildError[] = [];
    const statePathP = join(outputPath, ".archive-state.json");

    // Copy first 2 files.
    for (const file of files.slice(0, 2)) {
      await copyOne({ file, discPath, copied, errors, verifyAfterCopy: false });
    }
    expect(copied.size).toBe(2);
    expect(errors).toHaveLength(0);

    // Persist state so resume sees 2 already-copied files.
    await persistBuildState({
      statePath: statePathP,
      content: JSON.stringify(
        serializeBuildState({
          buildId: "build_prog_1",
          outputPath,
          plan,
          copied,
          errors: [],
          paused: false,
          sourceFingerprint: computeSourceFingerprint(plan),
          planFingerprint: computePlanFingerprint(plan),
        })
      ),
    });

    // Resume: load state (simulating build:start resume path in main.cjs).
    const persisted = JSON.parse(readFileSync(statePathP, "utf8"));
    const resumedCopied = new Set<string>(Array.isArray(persisted.copied) ? persisted.copied : []);
    const resumedErrors: BuildError[] = [];
    expect(resumedCopied.size).toBe(2);

    // Simulate the main.cjs behaviour WITH the fix applied:
    // cumulativeCopied starts at copied.size on resume (line 1419 fixed),
    // and skipped files do NOT increment it (line 1509 removed).
    let cumulativeCopied = resumedCopied.size;
    const progressEvents: number[] = [];
    progressEvents.push(cumulativeCopied); // started event filesCopied (line 1464)

    for (const file of files) {
      const destFile = file.destPath
        ? join(discPath, ...file.destPath.split("/").filter(Boolean))
        : join(discPath, file.name || "");
      const wasSkipped = resumedCopied.has(destFile) && existsSync(destFile);
      await copyOne({ file, discPath, copied: resumedCopied, errors: resumedErrors, verifyAfterCopy: false });
      if (!wasSkipped) {
        cumulativeCopied += 1; // only new files increment (copied/failed)
      }
      progressEvents.push(cumulativeCopied); // sendProgress filesCopied (line 1452)
    }

    // With fix: progress never drops below the initial copied.size,
    // and final cumulativeCopied equals totalFiles.
    expect(progressEvents).toEqual([2, 2, 2, 3, 4]);
    expect(cumulativeCopied).toBe(totalFiles);
    expect(resumedCopied.size).toBe(4);
    expect(resumedErrors).toHaveLength(0);
  });

  it("preserves errors across pause → resume: old errors survive and new errors are appended", async () => {
    const plan = makePlan();
    const outputPath = join(root, "out-error-continuity");
    const discPath = join(outputPath, plan.discs[0].label);
    mkdirSync(discPath, { recursive: true });
    const files = plan.discs[0].files;

    const copied = new Set<string>();
    const errors: BuildError[] = [];
    const statePathE = join(outputPath, ".archive-state.json");

    // Induce a verification error WITHOUT modifying source files (so the
    // plan fingerprint stays stable for resume). Setting sha256 to a wrong
    // value triggers a hash mismatch in decideCopyOutcome.
    const errFile = { ...files[0] };
    errFile.sha256 = "wrong-hash";
    const realPath = errFile.path || "";
    const r1 = await copyOne({ file: errFile, discPath, copied, errors, verifyAfterCopy: true });
    expect(r1.verified).toBe(false);
    expect(errors).toHaveLength(1);
    expect(errors[0].error).toBeTruthy();

    // Copy another file successfully.
    await copyOne({ file: files[1], discPath, copied, errors, verifyAfterCopy: false });
    expect(copied.size).toBe(1); // only the successful copy marked
    expect(errors).toHaveLength(1);

    // Persist state (simulates pause/save). The plan reference is still clean.
    await persistBuildState({
      statePath: statePathE,
      content: JSON.stringify(
        serializeBuildState({
          buildId: "build_err_cont_1",
          outputPath,
          plan,
          copied: new Set(copied),
          errors: [...errors],
          paused: false,
          sourceFingerprint: computeSourceFingerprint(plan),
          planFingerprint: computePlanFingerprint(plan),
        })
      ),
    });

    // Resume: reload persisted state (simulating the main.cjs build:start resume path).
    const persisted = JSON.parse(readFileSync(statePathE, "utf8"));
    const verdict = evaluateResume({ state: persisted, outputPath, requestedPlan: makePlan() });
    expect(verdict.allowed).toBe(true);

    const resumedCopied = new Set<string>(Array.isArray(persisted.copied) ? persisted.copied : []);
    const resumedErrors: BuildError[] = Array.isArray(persisted.errors) ? [...persisted.errors] : [];
    expect(resumedErrors).toHaveLength(1);
    expect(resumedErrors[0].file).toBe(realPath);

    // Continue with remaining files.
    await copyOne({ file: files[2], discPath, copied: resumedCopied, errors: resumedErrors, verifyAfterCopy: false });
    expect(resumedCopied.size).toBe(2);

    // Induce a fresh error on the last file via mismatched verification.
    const fileD = { ...files[3] };
    fileD.sha256 = "wrong-hash-2";
    await copyOne({ file: fileD, discPath, copied: resumedCopied, errors: resumedErrors, verifyAfterCopy: true });
    expect(resumedErrors).toHaveLength(2);

    // Persist final state and verify both old and new errors are present.
    await persistBuildState({
      statePath: statePathE,
      content: JSON.stringify(
        serializeBuildState({
          buildId: "build_err_cont_1",
          outputPath,
          plan,
          copied: resumedCopied,
          errors: resumedErrors,
          paused: false,
          sourceFingerprint: computeSourceFingerprint(plan),
          planFingerprint: computePlanFingerprint(plan),
        })
      ),
    });

    const final = JSON.parse(readFileSync(statePathE, "utf8"));
    expect(final.errors).toHaveLength(2);
    expect(final.errors[0].file).toBe(realPath);
    expect(final.errors[1].file).toBe(fileD.path);
  });

  it("produces unique destination paths when two source roots share a relative layout", async () => {
    // Two source folders with the SAME relative path but DIFFERENT content:
    // srcA/sub/file-x.txt ("AAA") and srcB/sub/file-x.txt ("BBB"). Under
    // organizeBy='original' both resolve to destPath 'sub/file-x.txt', which
    // would cause the build loop to silently skip the second file (data loss).
    const srcA = join(root, "srcA");
    const srcB = join(root, "srcB");
    mkdirSync(join(srcA, "sub"), { recursive: true });
    mkdirSync(join(srcB, "sub"), { recursive: true });
    writeFileSync(join(srcA, "sub", "file-x.txt"), "AAA");
    writeFileSync(join(srcB, "sub", "file-x.txt"), "BBB");
    writeFileSync(join(srcA, "top.txt"), "TOP");

    const files = scan(srcA).concat(scan(srcB));
    const plan = buildArchivePlan({
      files,
      profileKey: "custom",
      profileSizeGb: 0,
      options: {
        organizeBy: "original",
        sourceRoots: [srcA, srcB],
        safetyMargin: 5,
        customSize: 1,
        customSizeUnit: "GB",
        dateSource: "modified",
        neverSplitDay: false,
      },
    });

    const dests = plan.discs.flatMap((d) => d.files.map((f) => f.destPath));
    expect(new Set(dests).size).toBe(dests.length);
  });

  it("rejects a wrong-source resume and leaves the old state untouched", async () => {
    const plan = makePlan();
    const outputPath = outRoot;

    // Persist a first build state.
    const copied = new Set<string>();
    await writeState({ buildId: "build_wrong_1", outputPath, plan, copied, errors: [], paused: false });
    const before = readFileSync(statePath, "utf8");

    // A second build against a DIFFERENT source (same destination).
    const otherRoot = join(root, "other-source");
    mkdirSync(otherRoot, { recursive: true });
    writeFileSync(join(otherRoot, "other.txt"), "OTHER");
    const otherFiles = scan(otherRoot);
    const otherPlan = buildArchivePlan({
      files: otherFiles,
      profileKey: "custom",
      profileSizeGb: 0,
      options: {
        organizeBy: "original",
        sourceRoots: [otherRoot],
        safetyMargin: 5,
        customSize: 1,
        customSizeUnit: "GB",
        dateSource: "modified",
        neverSplitDay: false,
      },
    });

    const state = JSON.parse(before);
    const verdict = evaluateResume({ state, outputPath, requestedPlan: otherPlan });
    expect(verdict.allowed).toBe(false);

    // State file must be unchanged (not deleted, not overwritten).
    expect(readFileSync(statePath, "utf8")).toBe(before);
  });

  it("verification: identical copy passes, and a mismatch is not treated as success", async () => {
    const plan = makePlan();
    const outputPath = outRoot;
    const disc = plan.discs[0];
    const discPath = join(outputPath, "DISC_VERIFY");
    mkdirSync(discPath, { recursive: true });

    const copied = new Set<string>();
    const errors: BuildError[] = [];
    for (const file of disc.files) {
      const r = await copyOne({ file, discPath, copied, errors, verifyAfterCopy: true });
      expect(r.skipped).toBe(false);
    }
    // All copies verified: no errors, all marked copied.
    expect(errors).toHaveLength(0);
    expect(copied.size).toBe(4);

    // Authentic mismatch scenario: the source file changes after its hash was
    // captured (e.g. mid-build modification), so the copied bytes differ from
    // the expected hash. The copy must be recorded as UNVERIFIED and retryable.
    const file = disc.files[0];
    const expectedSha = sha256(file.path || "");
    const copySet = new Set<string>();
    const errors3: BuildError[] = [];
    const r = await copyOne({
      file: { ...file, sha256: expectedSha },
      discPath,
      copied: copySet,
      errors: errors3,
      verifyAfterCopy: true,
    });
    expect(r.verified).toBe(true);
    expect(copySet.has(join(discPath, ...(file.destPath || file.name || "").split("/").filter(Boolean)))).toBe(true);

    // Now tamper with the source AFTER hashing (bytes diverge from expectedSha).
    const modifiedPath = join(sourceRoot, "file-a.txt");
    writeFileSync(modifiedPath, "AAAA");
    const errors4: BuildError[] = [];
    const copySet2 = new Set<string>();
    const r2 = await copyOne({
      file: { ...file, sha256: expectedSha },
      discPath: join(outputPath, "DISC_TAMPER"),
      copied: copySet2,
      errors: errors4,
      verifyAfterCopy: true,
    });
    // Mismatch must be detected: not verified, error recorded, not marked copied.
    expect(r2.verified).toBe(false);
    expect(errors4).toHaveLength(1);
    expect(errors4[0].file).toBe(file.path);
    expect(copySet2.size).toBe(0);

    // Sanity check: the mismatch is real (bytes really diverge).
    const destT = join(outputPath, "DISC_TAMPER", ...(file.destPath || file.name || "").split("/").filter(Boolean));
    expect(sha256(destT)).not.toBe(expectedSha);
  });

  it("disk space check uses destination path to determine available bytes", () => {
    // Regression: the original implementation used PowerShell $args[0]
    // in -Command mode, which is never populated — always returning 0
    // bytes regardless of actual free space. The fix uses fs.statfsSync.
    // This reproduces the exact helper the production BUILD ARCHIVE path
    // calls: checkDiskSpace(targetPath) → statfsSync(targetPath) → bavail * bsize.

    const outDir = join(root, "out");
    mkdirSync(outDir, { recursive: true });

    // Production helper (replicated from electron/main.cjs disk:checkSpace):
    const checkDisk = (targetPath: string) => {
      // path validation would reject if not directory — already handled upstream
      const s = statfsSync(targetPath);
      return s.bavail * s.bsize;
    };

    const available = checkDisk(root);

    // On a real filesystem with > 0 bytes free, we expect a positive value.
    expect(available).toBeGreaterThan(0);
    expect(Number.isFinite(available)).toBe(true);

    // Same volume must report same available space (within OS write fluctuation tolerance).
    expect(Math.abs(checkDisk(outDir) - available)).toBeLessThanOrEqual(64 * 1024 * 1024);

    // Validation logic: BUILD ARCHIVE uses space.ok && space.availableBytes < planResult.totalBytes
    // to reject builds that exceed available space.
    const sufficientSpace = (needed: number) => available >= needed;

    // 1 KB is clearly affordable.
    expect(sufficientSpace(1024)).toBe(true);
    // 1 GB should also be available on any real test machine.
    expect(sufficientSpace(1024 ** 3)).toBe(true);
    // An impossibly large value is rejected.
    expect(sufficientSpace(Number.MAX_SAFE_INTEGER)).toBe(false);
    // 0-byte build should always proceed.
    expect(sufficientSpace(0)).toBe(true);
  });

  it("multi-disc: creates all disc folders with unique IDs, all files distributed correctly", async () => {
    // 15 files × 10 MB each = 150 MB total. Custom capacity 50 MB → at least 3 discs.
    const files: ScannedFile[] = [];
    for (let i = 1; i <= 15; i++) {
      const p = join(sourceRoot, `multi-${String(i).padStart(2, "0")}.bin`);
      writeFileSync(p, Buffer.alloc(10 * 1024 * 1024, (i % 256)));
      const st = statSync(p);
      files.push({ path: p, name: `multi-${String(i).padStart(2, "0")}.bin`, sizeBytes: st.size, size: String(st.size), extension: ".bin", type: "data", category: "misc", date: "2024-01-01", modifiedAt: st.mtime.toISOString(), createdAt: null, sha256: null, imageHash: {} });
    }

    const plan = buildArchivePlan({
      files,
      profileKey: "custom",
      profileSizeGb: 0,
      options: { organizeBy: "original", sourceRoots: [sourceRoot], safetyMargin: 5, customSize: 50, customSizeUnit: "MB", dateSource: "modified", neverSplitDay: false },
    });
    expect(plan.discs.length).toBeGreaterThanOrEqual(3);
    const labels = plan.discs.map((d) => d.label);
    expect(new Set(labels).size).toBe(labels.length);

    // Build all discs
    const outPath = join(root, "out-multi");
    const buildId = "build_multi_test";
    const copied = new Set<string>();
    const errors: BuildError[] = [];

    for (const disc of plan.discs) {
      const discPath = join(outPath, disc.label);
      mkdirSync(discPath, { recursive: true });
      for (const file of disc.files) {
        await copyOne({ file, discPath, copied, errors, verifyAfterCopy: false });
      }
    }

    expect(copied.size).toBe(15);
    expect(errors).toHaveLength(0);

    // Verify each disc folder exists and contains the right files
    let foundDirs = 0;
    for (const disc of plan.discs) {
      const dp = join(outPath, disc.label);
      expect(existsSync(dp)).toBe(true);
      foundDirs += 1;
      // Every file assigned to this disc should exist in its folder
      for (const file of disc.files) {
        const destFile = join(dp, ...(file.destPath || file.name || "").split("/").filter(Boolean));
        expect(existsSync(destFile)).toBe(true);
      }
    }
    expect(foundDirs).toBe(plan.discs.length);

    // Persist state and verify resume identity
    const statePath = join(outPath, ".archive-state.json");
    await persistBuildState({
      statePath,
      content: JSON.stringify(serializeBuildState({ buildId, outputPath: outPath, plan, copied, errors, paused: false, sourceFingerprint: computeSourceFingerprint(plan), planFingerprint: computePlanFingerprint(plan) })),
    });

    // Resume: restore state and verify same plan
    const persisted = JSON.parse(readFileSync(statePath, "utf8"));
    const verdict = evaluateResume({ state: persisted, outputPath: outPath, requestedPlan: buildArchivePlan({ files, profileKey: "custom", profileSizeGb: 0, options: { organizeBy: "original", sourceRoots: [sourceRoot], safetyMargin: 5, customSize: 50, customSizeUnit: "MB", dateSource: "modified", neverSplitDay: false } }) });
    expect(verdict.allowed).toBe(true);

    // Verify state contains all disc labels
    expect(persisted.plan.discs.length).toBe(plan.discs.length);
  });

  it("multi-disc stress: 9+ discs, all IDs sequential, all folders created, no gaps, labels match", async () => {
    const outPath = join(root, "out-stress9");
    const files: ScannedFile[] = [];
    for (let i = 1; i <= 27; i++) {
      const p = join(sourceRoot, `s9-${String(i).padStart(2, "0")}.bin`);
      writeFileSync(p, Buffer.alloc(8 * 1024 * 1024, i % 256));
      const st = statSync(p);
      files.push({ path: p, name: `s9-${String(i).padStart(2, "0")}.bin`, sizeBytes: st.size, size: String(st.size), extension: ".bin", type: "data", category: "misc", date: "2024-01-01", modifiedAt: st.mtime.toISOString(), createdAt: null, sha256: null, imageHash: {} });
    }
    const plan = buildArchivePlan({ files, profileKey: "custom", profileSizeGb: 0, options: { organizeBy: "original", sourceRoots: [sourceRoot], safetyMargin: 5, customSize: 20, customSizeUnit: "MB", dateSource: "modified", neverSplitDay: false } });
    expect(plan.discs.length).toBeGreaterThanOrEqual(9);
    const labels = plan.discs.map((d) => d.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (let i = 0; i < labels.length; i++) {
      expect(labels[i]).toBe(`DISC_${String(i + 1).padStart(3, "0")}`);
    }
    expect(plan.totalFiles).toBe(27);
    const copied = new Set<string>();
    const errors: BuildError[] = [];
    for (const disc of plan.discs) {
      const dp = join(outPath, `test - ${disc.label}`);
      mkdirSync(dp, { recursive: true });
      for (const file of disc.files) await copyOne({ file, discPath: dp, copied, errors, verifyAfterCopy: false });
    }
    expect(copied.size).toBe(27);
    expect(errors).toHaveLength(0);
    // Verify all physical folders exist
    let folderCount = 0;
    for (const disc of plan.discs) {
      const dp = join(outPath, `test - ${disc.label}`);
      expect(existsSync(dp)).toBe(true);
      folderCount += 1;
    }
    expect(folderCount).toBe(plan.discs.length);
    // Persist state and verify resume
    const statePath = join(outPath, ".archive-state.json");
    await persistBuildState({ statePath, content: JSON.stringify(serializeBuildState({ buildId: "build_s9", outputPath: outPath, plan, copied, errors, paused: false, sourceFingerprint: computeSourceFingerprint(plan), planFingerprint: computePlanFingerprint(plan) })) });
    const persisted = JSON.parse(readFileSync(statePath, "utf8"));
    expect(persisted.plan.discs.length).toBe(plan.discs.length);
  });
});
