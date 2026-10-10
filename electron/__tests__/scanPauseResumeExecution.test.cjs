// AM-SCAN-BUILD-PERFORMANCE-AUDIT-001 — Scan Pause and Resume Execution Tests
'use strict';
const assert = require('node:assert/strict');

describe('Scan Pause and Resume Control Logic', () => {
  it('manages pause state, async suspension and resume resolver correctly', async () => {
    let paused = false;
    let pauseResolver = null;

    const waitIfScanPaused = async () => {
      while (paused) {
        await new Promise((resolve) => {
          pauseResolver = resolve;
        });
      }
    };

    const pause = () => {
      paused = true;
    };

    const resume = () => {
      paused = false;
      if (typeof pauseResolver === 'function') {
        const resolve = pauseResolver;
        pauseResolver = null;
        resolve();
      }
    };

    const cancel = () => {
      paused = false;
      if (typeof pauseResolver === 'function') {
        const resolve = pauseResolver;
        pauseResolver = null;
        resolve();
      }
    };

    // Test normal unpaused flow
    let step = 0;
    await waitIfScanPaused();
    step = 1;
    assert.equal(step, 1);

    // Test pause suspension
    pause();
    let resumeCompleted = false;
    const waitPromise = waitIfScanPaused().then(() => {
      resumeCompleted = true;
    });

    // Verify it is suspended
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(resumeCompleted, false);

    // Resume and verify completion
    resume();
    await waitPromise;
    assert.equal(resumeCompleted, true);

    // Test cancel unblocks suspended scan
    pause();
    let cancelCompleted = false;
    const waitPromise2 = waitIfScanPaused().then(() => {
      cancelCompleted = true;
    });

    await new Promise((r) => setTimeout(r, 20));
    assert.equal(cancelCompleted, false);

    cancel();
    await waitPromise2;
    assert.equal(cancelCompleted, true);
  });
});
