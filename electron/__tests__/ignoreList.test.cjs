// MB43 — Ignore List (unit). Persistence uses a %TEMP% settings fixture (cleaned
// up); identity/dedupe/normalization are pure and synthetic.
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { normalizePath, normalizeKey, dedupe, loadList, toLookup, addEntries } = require('../ignoreList.cjs');

let tmpDir = null;

async function settingsWith(settingsPath, obj) {
  await fs.mkdir(path.dirname(settingsPath), { recursive: true });
  await fs.writeFile(settingsPath, JSON.stringify(obj, null, 2), 'utf8');
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-ignore-'));
});

afterEach(async () => {
  try { await fs.rm(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('ignoreList — normalization & dedupe', () => {
  it('normalizes to absolute paths (rejects relative/empty)', () => {
    expect(normalizePath('C:\\fx\\a.txt')).toBe(path.normalize('C:\\fx\\a.txt'));
    expect(normalizePath('  C:\\fx\\a.txt  ')).toBe(path.normalize('C:\\fx\\a.txt'));
    expect(normalizePath('relative\\a.txt')).toBeNull();
    expect(normalizePath('')).toBeNull();
    expect(normalizePath(undefined)).toBeNull();
    expect(normalizePath(42)).toBeNull();
  });

  it('dedupe is case-insensitive (Windows) and keeps first occurrence', () => {
    const list = dedupe(['C:\\fx\\A.txt', 'c:\\FX\\a.txt', 'C:\\fx\\b.txt', 'not-absolute']);
    expect(list).toEqual([path.normalize('C:\\fx\\A.txt'), path.normalize('C:\\fx\\b.txt')]);
  });

  it('toLookup builds a case-insensitive key set (O(1) lookup)', () => {
    const lookup = toLookup(['C:\\fx\\A.txt', 'C:\\fx\\b.txt']);
    expect(lookup.has('c:\\fx\\a.txt')).toBe(true);
    expect(lookup.has(path.normalize('C:\\fx\\B.txt').toLowerCase())).toBe(true);
    expect(lookup.has('C:\\fx\\zz.txt')).toBe(false);
  });
});

describe('ignoreList — persistence', () => {
  it('loads an empty list from a missing/malformed settings file (never throws)', async () => {
    expect(await loadList(path.join(tmpDir, 'missing.json'))).toEqual([]);
    const bad = path.join(tmpDir, 'bad.json');
    await settingsWith(bad, '{not json');
    expect(await loadList(bad)).toEqual([]);
    await settingsWith(path.join(tmpDir, 'no-list.json'), { recentProjects: [] });
    expect(await loadList(path.join(tmpDir, 'no-list.json'))).toEqual([]);
  });

  it('addEntries persists merge-safe (preserves other settings + analysis sub-object)', async () => {
    const sp = path.join(tmpDir, 'settings.json');
    await settingsWith(sp, { recentProjects: ['x'], analysis: { minSize: 5, maxSize: 0 }, customExtensions: ['mp4'] });
    const res = await addEntries(sp, ['C:\\fx\\a.txt', 'c:\\FX\\A.txt', 'C:\\fx\\b.txt']);
    expect(res.ok).toBe(true);
    expect(res.added.map((p) => path.normalize(p))).toEqual([path.normalize('C:\\fx\\a.txt'), path.normalize('C:\\fx\\b.txt')]);
    expect(res.skipped).toHaveLength(1);
    expect(res.skipped[0].reason).toBe('ALREADY_IGNORED');
    const persisted = JSON.parse(await fs.readFile(sp, 'utf8'));
    expect(persisted.recentProjects).toEqual(['x']);
    expect(persisted.analysis).toEqual({ minSize: 5, maxSize: 0 });
    expect(persisted.customExtensions).toEqual(['mp4']);
    expect(persisted.ignoreList).toHaveLength(2);
  });

  it('survives a "restart" (re-load from disk) and dedupes across restarts', async () => {
    const sp = path.join(tmpDir, 'settings.json');
    await settingsWith(sp, {});
    await addEntries(sp, ['C:\\fx\\a.txt', 'C:\\fx\\b.txt']);
    const reloaded = await loadList(sp);
    expect(reloaded).toHaveLength(2);
    const again = await addEntries(sp, ['C:\\fx\\a.txt', 'C:\\fx\\c.txt']);
    expect(again.added).toHaveLength(1);
    expect(again.skipped).toHaveLength(1);
    expect(await loadList(sp)).toHaveLength(3);
  });

  it('rejects non-absolute entries with an honest INVALID_PATH skip (no partial write)', async () => {
    const sp = path.join(tmpDir, 'settings.json');
    await settingsWith(sp, {});
    const res = await addEntries(sp, ['../escape.txt', 'C:\\fx\\ok.txt', '..\\..\\evil.txt']);
    expect(res.skipped.filter((s) => s.reason === 'INVALID_PATH')).toHaveLength(2);
    expect(res.added).toHaveLength(1);
    expect(await loadList(sp)).toHaveLength(1);
  });

  it('empty batch is a safe no-op', async () => {
    const sp = path.join(tmpDir, 'settings.json');
    await settingsWith(sp, {});
    const res = await addEntries(sp, []);
    expect(res.ok).toBe(true);
    expect(res.changed).toBe(false);
    expect(await loadList(sp)).toEqual([]);
  });
});