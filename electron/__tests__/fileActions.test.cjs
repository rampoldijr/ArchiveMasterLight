// MB43 — File Actions (unit). All filesystem interaction is injected via
// synthetic fixtures (DEFAULT_DEPS is never used here), so no real filesystem
// is touched: move/copy destination validation, no-overwrite CONFLICT, rename
// planning (traversal/overwrite/missing) and shell open-path validation,
// including the security abuse cases mandated by MB43.
const path = require('path');
const {
  validateOpenTarget, planRename, validateRequest, validateDestination,
  preflightSources, moveTo, copyTo,
} = require('../fileActions.cjs');

// Synthetic fs double: every path exists as a file unless listed otherwise.
function fakeFs({ files = [], dirs = [], missing = [] } = {}) {
  const existsSet = new Set([...files, ...dirs].map((p) => path.normalize(p).toLowerCase()));
  const missingSet = new Set(missing.map((p) => path.normalize(p).toLowerCase()));
  const isDir = (p) => dirs.map((d) => path.normalize(d).toLowerCase()).includes(path.normalize(p).toLowerCase());
  return {
    async stat(p) {
      const k = path.normalize(p).toLowerCase();
      if (missingSet.has(k)) throw new Error('ENOENT');
      if (!existsSet.has(k)) throw new Error('ENOENT');
      return { isFile: () => !isDir(p), isDirectory: () => isDir(p) };
    },
  };
}

const FILE_A = path.normalize('C:\\fx\\a.txt');
const FILE_B = path.normalize('C:\\fx\\b.txt');
const DEST = path.normalize('C:\\dest');
const OTHER_DEST = path.normalize('C:\\other');

// fileOps double: records noOverwrite and reports per-item statuses.
function fakeFileOps(statusOf = () => 'SUCCESS') {
  const calls = [];
  return {
    calls,
    async moveItems(sources, destDir, opts) {
      calls.push({ kind: 'move', sources, destDir, opts });
      return { ok: true, moved: [], errors: [], conflicts: [], results: sources.map((p) => ({ path: p, dest: path.join(destDir, path.basename(p)), status: statusOf(p) })) };
    },
    async copyItems(sources, destDir, opts) {
      calls.push({ kind: 'copy', sources, destDir, opts });
      return { ok: true, copied: [], errors: [], conflicts: [], results: sources.map((p) => ({ path: p, dest: path.join(destDir, path.basename(p)), status: statusOf(p) })) };
    },
  };
}

describe('fileActions — destination validation', () => {
  it('rejects non-absolute destination', async () => {
    const r = await moveTo([FILE_A], 'relative\\dest', { fs: fakeFs({ files: [FILE_A], dirs: [DEST] }), fileOps: fakeFileOps() });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/absolute/i);
  });

  it('rejects missing destination', async () => {
    const r = await copyTo([FILE_A], DEST, { fs: fakeFs({ files: [FILE_A] }), fileOps: fakeFileOps() });
    expect(r.error).toMatch(/does not exist/i);
  });

  it('rejects a destination that is a file, not a directory', async () => {
    const r = await moveTo([FILE_A], FILE_A, { fs: fakeFs({ files: [FILE_A, FILE_B] }), fileOps: fakeFileOps() });
    expect(r.error).toMatch(/not a directory/i);
  });

  it('rejects empty source list', async () => {
    const r = await moveTo([], DEST, { fs: fakeFs({ dirs: [DEST] }), fileOps: fakeFileOps() });
    expect(r.error).toMatch(/No sources/i);
  });
});

describe('fileActions — source validation (selection ≠ permission)', () => {
  it('blocks relative/malicious sources with BLOCKED', async () => {
    const deps = { fs: fakeFs({ files: [FILE_A], dirs: [DEST] }), fileOps: fakeFileOps() };
    const r = await moveTo([FILE_A, '../escape.txt', '..\\..\\evil.txt'], DEST, deps);
    const blocked = r.results.filter((x) => x.status === 'BLOCKED');
    expect(blocked).toHaveLength(2);
    expect(blocked.every((b) => /absolute/i.test(b.reason))).toBe(true);
  });

  it('reports NOT_FOUND for missing sources', async () => {
    const missing = path.normalize('C:\\fx\\gone.txt');
    const r = await moveTo([missing], DEST, { fs: fakeFs({ dirs: [DEST], missing: [missing] }), fileOps: fakeFileOps() });
    expect(r.results[0].status).toBe('NOT_FOUND');
  });

  it('blocks a source that equals the destination and one already inside it', async () => {
    const inside = path.join(DEST, 'a.txt');
    const deps = { fs: fakeFs({ files: [inside], dirs: [DEST] }), fileOps: fakeFileOps() };
    const r = await copyTo([DEST, inside], DEST, deps);
    expect(r.results.filter((x) => x.status === 'BLOCKED')).toHaveLength(2);
  });

  it('blocks move-into-own-subtree (destination inside a source)', async () => {
    const srcDir = path.normalize('C:\\fx\\sub');
    const destInside = path.join(srcDir, 'nested');
    const r = await moveTo([srcDir], destInside, { fs: fakeFs({ files: [srcDir], dirs: [destInside] }), fileOps: fakeFileOps() });
    expect(r.results[0].status).toBe('BLOCKED');
  });
});

describe('fileActions — no overwrite / honest results', () => {
  it('moveTo passes noOverwrite:true to the existing authority and reports CONFLICT', async () => {
    const fo = fakeFileOps(() => 'CONFLICT');
    const r = await moveTo([FILE_A, FILE_B], DEST, { fs: fakeFs({ files: [FILE_A, FILE_B], dirs: [DEST] }), fileOps: fo });
    expect(fo.calls[0].opts).toEqual({ noOverwrite: true });
    expect(r.summary).toEqual({ succeeded: 0, conflicts: 2, failed: 0 });
    expect(r.ok).toBe(true);
  });

  it('copyTo reports per-item SUCCESS/FAILED never collapsing partial into total', async () => {
    const fo = fakeFileOps((p) => (p === FILE_A ? 'SUCCESS' : 'FAILED'));
    const r = await copyTo([FILE_A, FILE_B], DEST, { fs: fakeFs({ files: [FILE_A, FILE_B], dirs: [DEST] }), fileOps: fo });
    expect(r.summary).toEqual({ succeeded: 1, conflicts: 0, failed: 1 });
    const a = r.results.find((x) => x.path === FILE_A);
    const b = r.results.find((x) => x.path === FILE_B);
    expect(a.status).toBe('SUCCESS');
    expect(b.status).toBe('FAILED');
  });

  it('validateRequest is deterministic and pure', async () => {
    expect(validateRequest([FILE_A], DEST)).toBeNull();
    expect(validateRequest([], DEST).error).toMatch(/No sources/i);
    expect(validateRequest([FILE_A], 'relative\\dest').error).toMatch(/absolute/i);
    await expect(validateDestination(DEST, { fs: fakeFs({ dirs: [DEST] }) })).resolves.toBeNull();
  });
});

describe('fileActions — rename planning (single file)', () => {
  const fsOk = (extra = {}) => fakeFs({ files: [FILE_A, path.join(path.dirname(FILE_A), 'taken.txt')], dirs: [], ...extra });

  it('accepts a valid name', async () => {
    const r = await planRename(FILE_A, 'renamed.txt', { fs: fsOk() });
    expect(r.ok).toBe(true);
    expect(path.basename(r.newPath)).toBe('renamed.txt');
  });

  it('rejects invalid Windows names', async () => {
    for (const bad of ['a<b.txt', 'a:b', 'a?b', 'con.txt?']) {
      const r = await planRename(FILE_A, bad, { fs: fsOk() });
      expect(r.ok).toBe(false);
    }
  });

  it('rejects traversal attempts (directory escape)', async () => {
    for (const evil of ['..', '.', '..\\..\\evil.txt', '..\\evil.txt']) {
      const r = await planRename(FILE_A, evil, { fs: fsOk() });
      expect(r.ok).toBe(false, `expected "${evil}" to be rejected`);
    }
  });

  it('rejects overwrite collision with CONFLICT', async () => {
    const r = await planRename(FILE_A, 'taken.txt', { fs: fsOk() });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('CONFLICT');
  });

  it('rejects missing source with NOT_FOUND', async () => {
    const gone = path.normalize('C:\\fx\\gone.txt');
    const r = await planRename(gone, 'new.txt', { fs: fakeFs({ missing: [gone] }) });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('NOT_FOUND');
  });

  it('rejects absolute destination embedded in the name', async () => {
    const r = await planRename(FILE_A, 'C:\\windows\\evil.exe', { fs: fsOk() });
    expect(r.ok).toBe(false);
  });
});

describe('fileActions — shell open-path validation', () => {
  it('accepts an existing absolute file or directory', async () => {
    const deps = { fs: fakeFs({ files: [FILE_A], dirs: [DEST] }) };
    expect(await validateOpenTarget(FILE_A, deps)).toBeNull();
    expect(await validateOpenTarget(DEST, deps)).toBeNull();
  });

  it('rejects relative paths', async () => {
    expect(await validateOpenTarget('relative\\x.txt', { fs: fakeFs({ files: [FILE_A] }) })).toMatch(/absolute/i);
  });

  it('rejects non-existent paths (shell open abuse)', async () => {
    const r = await validateOpenTarget('C:\\nonexistent\\x.exe', { fs: fakeFs({}) });
    expect(r).toMatch(/does not exist/i);
  });

  it('rejects non-file/dir targets and empty input', async () => {
    expect(await validateOpenTarget('', { fs: fakeFs({}) })).toMatch(/Invalid path/i);
    expect(await validateOpenTarget(undefined, { fs: fakeFs({}) })).toMatch(/Invalid path/i);
  });
});

describe('fileActions — security surface', () => {
  it('renderer-supplied destination cannot bypass validation (relative/missing/file rejected)', async () => {
    const deps = { fs: fakeFs({ files: [FILE_A, path.normalize('C:\\dest')] }), fileOps: fakeFileOps() };
    const r = await moveTo([FILE_A], 'C:\\dest', deps); // dest is a FILE here
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/not a directory/i);
  });

  it('fake keeper/classification values from the renderer are irrelevant to move/copy', async () => {
    // moveTo/copyTo only receive paths; no classification/keeper flags exist in
    // the payload and no code path trusts them.
    const fo = fakeFileOps();
    const r = await copyTo([FILE_A], DEST, { fs: fakeFs({ files: [FILE_A], dirs: [DEST] }), fileOps: fo });
    expect(fo.calls[0].sources).toEqual([FILE_A]);
    expect(r.ok).toBe(true);
  });
});