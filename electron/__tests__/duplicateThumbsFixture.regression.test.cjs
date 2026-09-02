// 14.7 — DUPLICATE ENGINE thumbs EXCLUSION (strong fixture)
// Proves: an identical-bytes generated thumbnail can NEVER join a duplicate
// group, while real duplicates elsewhere in the archive ARE still found.
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { analyzeDuplicates } = require('../duplicateEngine.cjs');

describe('14.7 duplicateEngine thumbs exclusion (fixture-level)', () => {
  let tmp;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'am-dupfix-')); // prefix must NOT contain 'thumbs'
    const disc = path.join(tmp, 'My Archive - DISC_001');
    await fs.mkdir(path.join(disc, 'thumbs'), { recursive: true });
    // REAL duplicate pair (must be found)
    await fs.writeFile(path.join(disc, 'doc1.jpg'), Buffer.from('REAL-DUPLICATE-BYTES'));
    await fs.writeFile(path.join(disc, 'doc2.jpg'), Buffer.from('REAL-DUPLICATE-BYTES'));
    // unique real file
    await fs.writeFile(path.join(disc, 'unique.png'), Buffer.from('UNIQUE-CONTENT-AAAA'));
    // GENERATED thumbnail whose bytes are IDENTICAL to a real archived image
    // (worst case for false positives)
    await fs.writeFile(path.join(disc, 'photo.jpg'), Buffer.from('THUMB-SOURCE-IMAGE'));
    await fs.writeFile(path.join(disc, 'thumbs', 'photo.jpg'), Buffer.from('THUMB-SOURCE-IMAGE'));
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('identical thumb bytes never form a group; real dupes still detected', async () => {
    const res = await analyzeDuplicates(tmp);
    expect(res.ok).toBe(true);

    const groupPaths = res.groups.flatMap((g) => g.files.map((f) => f.path));
    const normalized = groupPaths.map((p) => p.replace(/\\/g, '/').toLowerCase());

    // no thumbs path anywhere in results
    expect(normalized.some((p) => p.split('/').includes('thumbs'))).toBe(false);
    // the thumb's identical twin did NOT create a photo.jpg group
    const photoGroup = res.groups.find((g) => g.files.length === 2 && g.files.every((f) => /photo\.jpg$/i.test(f.name)));
    expect(photoGroup).toBeUndefined();
    // exactly ONE group remains: doc1/doc2
    expect(res.groups).toHaveLength(1);
    expect(res.groups[0].files.map((f) => f.name).sort()).toEqual(['doc1.jpg', 'doc2.jpg']);
  });

  it('thumb files are excluded from the discovered-file count', async () => {
    const res = await analyzeDuplicates(tmp);
    // doc1, doc2, unique, photo = 4 real files; thumbs/photo.jpg excluded
    expect(res.totalFiles).toBe(4);
  });

  it('nested THUMBS (uppercase) is also excluded', async () => {
    const disc = path.join(tmp, 'My Archive - DISC_002');
    await fs.mkdir(path.join(disc, 'Sub', 'THUMBS'), { recursive: true });
    await fs.writeFile(path.join(disc, 'Sub', 'THUMBS', 'x.jpg'), Buffer.from('THUMB-SOURCE-IMAGE'));
    const res = await analyzeDuplicates(tmp);
    const all = res.groups.flatMap((g) => g.files.map((f) => f.path)).join('|').toLowerCase();
    expect(all.includes('thumbs')).toBe(false);
  });
});
