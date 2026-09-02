const path = require('path');
const os = require('os');
const { inspectMedia, probeVolumeLabel } = require('../mediaIdentity.cjs');

describe('mediaIdentity — inspectMedia', () => {
  it('produces a stable, deterministic media id', () => {
    const a = inspectMedia(os.tmpdir());
    const b = inspectMedia(os.tmpdir());
    expect(a.ok).toBe(true);
    expect(a.mediaId).toMatch(/^media-[0-9a-f]{16}$/);
    expect(a.mediaId).toBe(b.mediaId);
    expect(a.root).toBe(path.resolve(os.tmpdir()));
    expect(a.fsTypeLabel).toMatch(/^(NTFS|exFAT|FS-0x[0-9A-F]+)$/);
    expect(['volume-serial', 'root-path-only']).toContain(a.identityReliability);
  });

  it('never throws and marks missing media as failed', () => {
    const r = inspectMedia(path.join(os.tmpdir(), 'missing-media-xyz'));
    expect(r.ok).toBe(false);
  });

  it('identity changes when the root changes', () => {
    const a = inspectMedia(os.tmpdir());
    const b = inspectMedia(path.join(os.homedir()));
    expect(a.mediaId).not.toBe(b.mediaId);
  });
});

describe('mediaIdentity — probeVolumeLabel', () => {
  it('never throws and returns a string or null', async () => {
    const label = await probeVolumeLabel(os.tmpdir());
    expect(label === null || typeof label === 'string').toBe(true);
  });
});