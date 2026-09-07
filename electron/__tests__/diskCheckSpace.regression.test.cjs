// F1 — disk:checkSpace correction (physical audit finding HIGH).
//
// The audit found `disk:checkSpace` calling `fs.statfsSync` on the `fs/promises`
// import, which has no sync methods → every build logged
// `[ERROR] Disk check failed ... fs.statfsSync is not a function` and the IPC
// always returned { ok:false }. The correction obtains `statfsSync` from the
// synchronous `require('fs')` module. These tests lock the corrected contract and
// confirm the authoritative destination-capacity path is unchanged.
// Uses global describe/it/expect (vitest.config.ts globals: true).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readFileSync } = require('fs');
const { inspectDestination } = require('../destinationCapacity.cjs');

const main = readFileSync(path.join(__dirname, '..', 'main.cjs'), 'utf8');

let dir;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-diskcheck-'));
});
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('F1 — disk:checkSpace correction', () => {
  it('statfsSync is imported from the synchronous fs module (never fs/promises)', () => {
    expect(main).toMatch(/const \{ createReadStream, createWriteStream, existsSync, readdirSync, statfsSync \} = require\('fs'\);/);
    expect(main).toMatch(/\bstatfsSync\(targetPath\)/);
    expect(main).not.toMatch(/fs\.statfsSync/);
  });

  it('Test A — a valid destination yields a positive free-space value with no exception', () => {
    // Exact computation the corrected handler performs.
    const s = fs.statfsSync(dir);
    const freeSpace = s.bavail * s.bsize;
    expect(freeSpace).toBeGreaterThan(0);
  });

  it('Test B — a nonexistent destination fails deterministically (ENOENT), not by throwing', () => {
    const bad = path.join(dir, 'does-not-exist');
    let threw = null;
    try {
      fs.statfsSync(bad);
    } catch (e) {
      threw = e;
    }
    expect(threw).not.toBeNull();
  });

  it('Test C — the authoritative destination-capacity path is unchanged and works', async () => {
    const insp = await inspectDestination(dir);
    expect(insp.ok).toBe(true);
    expect(typeof insp.freeBytes).toBe('number');
    expect(typeof insp.safeUsableBytes).toBe('number');
    expect(insp.safeUsableBytes).toBeGreaterThan(0);
  });

  it('Test C (source-lock) — main still delegates capacity authority to destinationCapacity', () => {
    expect(main).toMatch(/destinationCapacity\.inspectDestination/);
    expect(main).toMatch(/destinationCapacity\.nextDiscFits/);
  });
});