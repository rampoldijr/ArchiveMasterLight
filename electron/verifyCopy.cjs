// Pure decision logic for post-copy verification, extracted from main.cjs so it
// can be unit-tested without booting the Electron main process.
//
// Contract: verification is binding. When post-copy verification is enabled and
// an expected hash is available, a mismatch or a verification error leaves the
// file UNVERIFIED. The caller must then NOT record the file as copied, so the
// file stays retryable on resume. Only an outcome of `verified: true` may be
// recorded as copied.

/**
 * @param {object} args
 * @param {boolean} args.copySucceeded Whether the atomic copy completed.
 * @param {boolean} args.verifyEnabled Whether post-copy verification is on.
 * @param {string|null|undefined} args.expectedHash Source file sha256 (may be absent).
 * @param {string|null|undefined} args.actualHash Hash computed on the destination.
 * @param {unknown} args.verifyError Error thrown while hashing the destination.
 * @returns {{ verified: boolean, error: string | null }}
 */
function decideCopyOutcome({ copySucceeded, verifyEnabled, expectedHash, actualHash, verifyError }) {
  if (!copySucceeded) {
    return { verified: false, error: 'Copy failed' };
  }

  if (!verifyEnabled) {
    return { verified: true, error: null };
  }

  if (!expectedHash) {
    return { verified: false, error: 'Expected source hash unavailable' };
  }

  if (verifyError) {
    return { verified: false, error: verifyError instanceof Error ? verifyError.message : 'Verify failed' };
  }

  if (actualHash !== expectedHash) {
    return { verified: false, error: 'Hash mismatch' };
  }

  return { verified: true, error: null };
}

module.exports = { decideCopyOutcome };
