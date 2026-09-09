const path = require('path');
const os = require('os');
const fs = require('fs');
const fsp = require('fs/promises');
const {
  DESTINATION_STATUSES,
  normalizePath,
  customSizeToBytes,
  safeMargin,
  inspectDestinationRegistration,
  checkDestinationProjectOwnership,
  registerDestination,
  unregisterDestination,
  reorderDestinations,
  revalidateDestination,
  totalUsableBytes,
  findDestination,
} = require('../destinationManager.cjs');
const { INDEX_SCHEMA_VERSION } = require('../archiveIndex.cjs');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function fakeRegistration(overrides = {}) {
  return {
    path: 'C:\\Media\\Archives',
    mediaId: 'media-fake-identity-123',
    identityReliability: 'volume-serial',
    totalBytes: 1000,
    freeBytes: 800,
    reservedBytes: 50,
    customSizeBytes: null,
    safetyMarginPercent: 5,
    usableBytes: 750,
    inspectedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('destinationManager — helpers', () => {
  it('normalizes trailing slashes from paths', () => {
    expect(normalizePath('  C:\\Media\\Archives\\\\  ')).toBe('C:\\Media\\Archives');
    expect(normalizePath('')).toBe('');
  });

  it('converts Custom Size values to bytes per unit', () => {
    expect(customSizeToBytes(1, 'MB')).toBe(1024 * 1024);
    expect(customSizeToBytes(1, 'GB')).toBe(1024 ** 3);
    expect(customSizeToBytes(1, 'TB')).toBe(1024 ** 4);
    expect(customSizeToBytes(0, 'GB')).toBeNull();
    expect(customSizeToBytes('abc', 'GB')).toBeNull();
  });

  it('clamps Safety Margin to [0,100]', () => {
    expect(safeMargin(7)).toBe(7);
    expect(safeMargin(200)).toBe(100);
    expect(safeMargin(-3)).toBe(0);
    expect(safeMargin('x')).toBeUndefined();
  });

  it('exposes the frozen status vocabulary', () => {
    expect(DESTINATION_STATUSES).toContain('validated');
    expect(DESTINATION_STATUSES).toContain('full');
    expect(DESTINATION_STATUSES).toContain('unavailable');
  });
});

describe('destinationManager — inspectDestinationRegistration', () => {
  it('rejects invalid paths', async () => {
    const r = await inspectDestinationRegistration({ path: '' });
    expect(r.ok).toBe(false);
    expect(r.stage).toBe('path');
  });

  it('rejects missing directories at the capacity stage', async () => {
    const missing = path.join(os.tmpdir(), 'am-dm-does-not-exist-xyz');
    const r = await inspectDestinationRegistration({ path: missing });
    expect(r.ok).toBe(false);
  });

  it('produces a full registration (identity + capacity + usable) for a real directory', async () => {
    const dir = makeTmpDir('am-dm-inspect-');
    try {
      const r = await inspectDestinationRegistration({ path: dir });
      expect(r.ok).toBe(true);
      expect(r.registration.path).toBe(dir);
      expect(r.registration.mediaId).toMatch(/^media-/);
      expect(['volume-serial', 'root-path-only']).toContain(r.registration.identityReliability);
      expect(r.registration.totalBytes).toBeGreaterThan(0);
      expect(r.registration.freeBytes).toBeGreaterThan(0);
      expect(r.registration.safetyMarginPercent).toBe(5);
      expect(r.registration.usableBytes).toBeGreaterThanOrEqual(0);
      expect(r.registration.usableBytes).toBeLessThanOrEqual(r.registration.freeBytes);
      expect(r.registration.inspectedAt).toBeTruthy();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('applies per-destination Custom Size + Safety Margin to the registration', async () => {
    const dir = makeTmpDir('am-dm-custom-');
    try {
      const r = await inspectDestinationRegistration({ path: dir, customSize: 1, customSizeUnit: 'GB', safetyMarginPercent: 12 });
      expect(r.ok).toBe(true);
      expect(r.registration.customSizeBytes).toBe(1024 ** 3);
      expect(r.registration.safetyMarginPercent).toBe(12);
      expect(r.registration.usableBytes).toBeLessThanOrEqual(1024 ** 3);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('destinationManager — registerDestination', () => {
  it('registers a validated destination in deterministic order', async () => {
    const res = await registerDestination([], fakeRegistration({ path: 'C:\\A' }));
    expect(res.ok).toBe(true);
    expect(res.destinations).toHaveLength(1);
    expect(res.destinations[0].order).toBe(0);
    expect(res.destinations[0].status).toBe('validated');
    expect(res.record.id).toMatch(/^dest_/);
  });

  it('appends in order across multiple destinations', async () => {
    let list = (await registerDestination([], fakeRegistration({ path: 'C:\\A' }))).destinations;
    list = (await registerDestination(list, fakeRegistration({ path: 'D:\\B', mediaId: 'media-2' }))).destinations;
    list = (await registerDestination(list, fakeRegistration({ path: 'E:\\C', mediaId: 'media-3' }))).destinations;
    expect(list).toHaveLength(3);
    expect(list.map((d) => d.order)).toEqual([0, 1, 2]);
    expect(list.map((d) => d.path)).toEqual(['C:\\A', 'D:\\B', 'E:\\C']);
  });

  it('rejects a duplicate path', async () => {
    const first = (await registerDestination([], fakeRegistration({ path: 'C:\\A' }))).destinations;
    const dup = await registerDestination(first, fakeRegistration({ path: 'C:\\A', mediaId: 'media-other' }));
    expect(dup.ok).toBe(false);
    expect(dup.error).toMatch(/already registered/i);
  });

  it('rejects a duplicate physical identity at another path', async () => {
    const first = (await registerDestination([], fakeRegistration({ path: 'C:\\A', mediaId: 'media-x' }))).destinations;
    const dup = await registerDestination(first, fakeRegistration({ path: 'F:\\Z', mediaId: 'media-x' }));
    expect(dup.ok).toBe(false);
    expect(dup.error).toMatch(/already registered/i);
  });

  it('rejects a destination that belongs to another ArchiveMaster project', async () => {
    const dir = makeTmpDir('am-dm-owner-');
    try {
      await fsp.writeFile(
        path.join(dir, 'Someone Else.archive'),
        JSON.stringify({ kind: 'ArchiveMaster Project Index', schemaVersion: INDEX_SCHEMA_VERSION, project: { projectId: 'other-project' } }),
        'utf8',
      );
      const res = await registerDestination([], fakeRegistration({ path: dir }), 'my-project');
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/another ArchiveMaster project/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts a destination whose .archive belongs to the SAME project', async () => {
    const dir = makeTmpDir('am-dm-owner-ok-');
    try {
      await fsp.writeFile(
        path.join(dir, 'My Project.archive'),
        JSON.stringify({ kind: 'ArchiveMaster Project Index', schemaVersion: INDEX_SCHEMA_VERSION, project: { projectId: 'my-project' } }),
        'utf8',
      );
      const ownership = await checkDestinationProjectOwnership(dir, 'my-project');
      expect(ownership.ok).toBe(true);
      const res = await registerDestination([], fakeRegistration({ path: dir }), 'my-project');
      expect(res.ok).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('destinationManager — unregister / reorder / total usable', () => {
  it('unregisters a destination and renumbers the rest', async () => {
    const list = (await registerDestination(
      (await registerDestination(
        (await registerDestination([], fakeRegistration({ path: 'C:\\A', mediaId: 'm1' }))).destinations,
        fakeRegistration({ path: 'D:\\B', mediaId: 'm2' }),
      )).destinations,
      fakeRegistration({ path: 'E:\\C', mediaId: 'm3' }),
    )).destinations;
    const mid = list[1];
    const { destinations: next, removed } = unregisterDestination(list, mid.id);
    expect(removed).toBe(true);
    expect(next).toHaveLength(2);
    expect(next.map((d) => d.order)).toEqual([0, 1]);
    expect(next.some((d) => d.id === mid.id)).toBe(false);
  });

  it('reorders destinations to the supplied id sequence', () => {
    const list = [
      { id: 'a', path: 'C:\\A', order: 0 },
      { id: 'b', path: 'D:\\B', order: 1 },
      { id: 'c', path: 'E:\\C', order: 2 },
    ];
    const reordered = reorderDestinations(list, ['c', 'a']);
    expect(reordered.map((d) => d.id)).toEqual(['c', 'a', 'b']);
    expect(reordered.map((d) => d.order)).toEqual([0, 1, 2]);
  });

  it('totalUsableBytes sums only validated/active destinations', () => {
    const list = [
      { id: 'a', status: 'validated', usableBytes: 100 },
      { id: 'b', status: 'active', usableBytes: 50 },
      { id: 'c', status: 'full', usableBytes: 200 },
      { id: 'd', status: 'unavailable', usableBytes: 999 },
    ];
    expect(totalUsableBytes(list)).toBe(150);
  });

  it('findDestination resolves by id or normalized path', () => {
    const list = [
      { id: 'a', path: 'C:\\A' },
      { id: 'b', path: 'D:\\B' },
    ];
    expect(findDestination(list, 'b').path).toBe('D:\\B');
    expect(findDestination(list, 'c:\\a\\').path).toBe('C:\\A');
    expect(findDestination(list, 'missing')).toBeNull();
  });
});

describe('destinationManager — revalidateDestination', () => {
  it('refreshes a registered destination with a live snapshot', async () => {
    const dir = makeTmpDir('am-dm-reval-');
    try {
      const registered = (await registerDestination([], fakeRegistration({ path: dir, usableBytes: 1 }))).destinations;
      const id = registered[0].id;
      const res = await revalidateDestination(registered, id);
      expect(res.ok).toBe(true);
      expect(res.record.id).toBe(id);
      expect(res.record.usableBytes).toBeGreaterThan(1);
      expect(res.record.status).toBe('validated');
      expect(res.record.mediaId).toMatch(/^media-/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects revalidation of an unknown destination', async () => {
    const res = await revalidateDestination([], 'nope');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/not found/i);
  });
});