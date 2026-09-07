import { describe, it, expect } from "vitest";
import { decideCopyOutcome } from "../../../electron/verifyCopy.cjs";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("decideCopyOutcome", () => {
  it("returns verified when copy succeeds and hashes match", () => {
    const result = decideCopyOutcome({
      copySucceeded: true,
      verifyEnabled: true,
      expectedHash: "abc",
      actualHash: "abc",
      verifyError: null,
    });
    expect(result).toEqual({ verified: true, error: null });
  });

  it("returns verified when verification is disabled", () => {
    const result = decideCopyOutcome({
      copySucceeded: true,
      verifyEnabled: false,
      expectedHash: "abc",
      actualHash: "def",
      verifyError: null,
    });
    expect(result).toEqual({ verified: true, error: null });
  });

  it("rejects when verification is enabled but no expected hash is available", () => {
    const result = decideCopyOutcome({
      copySucceeded: true,
      verifyEnabled: true,
      expectedHash: null,
      actualHash: "abc",
      verifyError: null,
    });
    expect(result).toEqual({ verified: false, error: "Expected source hash unavailable" });
  });

  it("rejects on hash mismatch so the file is NOT recorded as copied", () => {
    const result = decideCopyOutcome({
      copySucceeded: true,
      verifyEnabled: true,
      expectedHash: "abc",
      actualHash: "def",
      verifyError: null,
    });
    expect(result).toEqual({ verified: false, error: "Hash mismatch" });
  });

  it("rejects when verification throws so the file is NOT recorded as copied", () => {
    const result = decideCopyOutcome({
      copySucceeded: true,
      verifyEnabled: true,
      expectedHash: "abc",
      actualHash: null,
      verifyError: new Error("disk read failed"),
    });
    expect(result).toEqual({ verified: false, error: "disk read failed" });
  });

  it("rejects when the copy itself failed", () => {
    const result = decideCopyOutcome({
      copySucceeded: false,
      verifyEnabled: true,
      expectedHash: "abc",
      actualHash: null,
      verifyError: null,
    });
    expect(result).toEqual({ verified: false, error: "Copy failed" });
  });

  it("falls back to a generic message for non-Error verification failures", () => {
    const result = decideCopyOutcome({
      copySucceeded: true,
      verifyEnabled: true,
      expectedHash: "abc",
      actualHash: null,
      verifyError: "boom",
    });
    expect(result).toEqual({ verified: false, error: "Verify failed" });
  });
});

// Workspace Flow Correction — verification contract regression.
//
// The real application reported false "Hash mismatch" for files such as
// `today`, `alice.txt.bz2`, `data.js` and `gendata.py`. Root cause: the
// workspace scan only computes SHA-256 for files whose size occurs more than
// once, so unique-size files carry file.sha256 === null in the plan. copyOne
// resolved the correct source hash at build time but passed file.sha256 (null)
// to decideCopyOutcome, which cannot attest a copy without an expected hash —
// and the caller mislabelled that as "Hash mismatch". These tests reproduce the
// contract deterministically: with the corrected wiring (computed source hash
// passed as expectedHash) the byte-identical archived copy verifies; the old
// wiring (null expectedHash) is proven to have failed.
describe("Workspace correction — unique-size file verification contract", () => {
  it("a file with no scan-time hash (unique size) verifies against the freshly computed source hash", () => {
    const dir = mkdtempSync(join(tmpdir(), "am-verify-"));
    try {
      const src = join(dir, "today");
      writeFileSync(src, "unique-content-324-bytes-padded".padEnd(324, "x"));
      const expectedHash = createHash("sha256").update(readFileSync(src)).digest("hex");
      const dest = join(dir, "archived");
      writeFileSync(dest, readFileSync(src)); // byte-identical archived copy
      const actualHash = createHash("sha256").update(readFileSync(dest)).digest("hex");

      expect(actualHash).toBe(expectedHash);

      // Corrected contract: the caller passes the resolved expected hash.
      const corrected = decideCopyOutcome({
        copySucceeded: true,
        verifyEnabled: true,
        expectedHash,
        actualHash,
        verifyError: null,
      });
      expect(corrected).toEqual({ verified: true, error: null });

      // Pre-fix contract: the caller passed file.sha256 === null → the copy
      // could not be attested and the caller mislabelled the failure
      // "Hash mismatch". This proves WHY the observed messages were false.
      const legacy = decideCopyOutcome({
        copySucceeded: true,
        verifyEnabled: true,
        expectedHash: null,
        actualHash,
        verifyError: null,
      });
      expect(legacy).toEqual({ verified: false, error: "Expected source hash unavailable" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a genuine content mismatch (source changed between scan and build) remains an error", () => {
    const dir = mkdtempSync(join(tmpdir(), "am-verify-"));
    try {
      const src = join(dir, "data.js");
      writeFileSync(src, "console.log('scan-time content');");
      const expectedHash = createHash("sha256").update(readFileSync(src)).digest("hex");
      const dest = join(dir, "archived");
      writeFileSync(dest, "console.log('modified during build');"); // different bytes
      const actualHash = createHash("sha256").update(readFileSync(dest)).digest("hex");

      const outcome = decideCopyOutcome({
        copySucceeded: true,
        verifyEnabled: true,
        expectedHash,
        actualHash,
        verifyError: null,
      });
      expect(outcome).toEqual({ verified: false, error: "Hash mismatch" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
