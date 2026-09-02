import { describe, it, expect } from "vitest";
import { decideCopyOutcome } from "../../../electron/verifyCopy.cjs";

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
