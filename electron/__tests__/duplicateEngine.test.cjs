const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { analyzeDuplicates, collectDuplicateExclusions, hammingSimilarity, hashFileStream, buildResult, mapLimit, pruneRoots, isInsidePath } = require('../duplicateEngine.cjs');

describe('duplicateEngine', () => {
  let root;
  let cacheRoot;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'am-dup-'));
    fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
    cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-hashcache-'));
    process.env.ARCHIVEMASTER_HASH_CACHE_DIR = cacheRoot;
  });

  afterAll(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
    if (cacheRoot) fs.rmSync(cacheRoot, { recursive: true, force: true });
    delete process.env.ARCHIVEMASTER_HASH_CACHE_DIR;
  });

  function writeFile(rel, content) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
    return p;
  }

  it('detects two byte-identical files as exact duplicates', async () => {
    writeFile('a.txt', 'AAA');
    writeFile('b.txt', 'AAA');
    const r = await analyzeDuplicates(root);
    expect(r.ok).toBe(true);
    expect(r.groups.length).toBe(1);
    expect(r.groups[0].type).toBe('exact');
    expect(r.groups[0].similarity).toBe(100);
    expect(r.groups[0].files.length).toBe(2);
  });

  it('different files are not duplicates', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('a.txt', 'AAA');
    writeFile('b.txt', 'BBB');
    const r = await analyzeDuplicates(root);
    expect(r.groups.length).toBe(0);
  });

  it('same size but different content are not duplicates', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('a.txt', 'AAA');
    writeFile('b.txt', 'ABC');
    const r = await analyzeDuplicates(root);
    expect(r.groups.length).toBe(0);
  });

  it('same size with different extensions and different content are not exact duplicates', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('clip.avi', Buffer.from('A'.repeat(187)));
    writeFile('clip.flv', Buffer.from('B'.repeat(187)));
    writeFile('clip.mp4', Buffer.from('C'.repeat(187)));
    const r = await analyzeDuplicates(root);
    expect(r.ok).toBe(true);
    expect(r.groups.length).toBe(0);
  });

  it('same SHA-256 content with different filenames/extensions is exact duplicate', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    const payload = Buffer.from('SAME-BYTES');
    writeFile('a.jpg', payload);
    writeFile('b.png', payload);
    const r = await analyzeDuplicates(root);
    expect(r.ok).toBe(true);
    expect(r.groups.length).toBe(1);
    expect(r.groups[0].type).toBe('exact');
    expect(r.groups[0].similarity).toBe(100);
    expect(r.groups[0].files.length).toBe(2);
  });

  it('different size files are filtered by pre-grouping', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('a.txt', 'A');
    writeFile('b.txt', 'AAAAAA');
    const r = await analyzeDuplicates(root);
    expect(r.groups.length).toBe(0);
  });

  it('detects multiple exact duplicate groups', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('a1.txt', 'XXX');
    writeFile('a2.txt', 'XXX');
    writeFile('b1.txt', 'YYY');
    writeFile('b2.txt', 'YYY');
    writeFile('b3.txt', 'YYY');
    writeFile('c1.txt', 'ZZZ');
    const r = await analyzeDuplicates(root);
    expect(r.groups.length).toBe(2);
    const sizes = r.groups.map(g => g.files.length).sort();
    expect(sizes).toEqual([2, 3]);
  });

  it('handles empty directory', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    const r = await analyzeDuplicates(root);
    expect(r.ok).toBe(true);
    expect(r.groups.length).toBe(0);
    expect(r.totalFiles).toBe(0);
  });

  it('handles directory with no duplicates', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    for (let i = 1; i <= 5; i++) writeFile('f' + i + '.txt', 'content-' + i);
    const r = await analyzeDuplicates(root);
    expect(r.groups.length).toBe(0);
  });

  it('handles large duplicate sets', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    for (let i = 1; i <= 100; i++) writeFile('f' + i + '.txt', i <= 50 ? 'SAME' : 'DIFF' + i);
    const r = await analyzeDuplicates(root);
    expect(r.groups.length).toBe(1);
    expect(r.groups[0].files.length).toBe(50);
  });

  it('hammingSimilarity returns 100 for identical hashes', () => {
    const h = '1010101010101010101010101010101010101010101010101010101010101010';
    expect(hammingSimilarity(h, h)).toBe(100);
  });

  it('hammingSimilarity returns 0 for completely different', () => {
    const a = '0000000000000000000000000000000000000000000000000000000000000000';
    const b = '1111111111111111111111111111111111111111111111111111111111111111';
    expect(hammingSimilarity(a, b)).toBe(0);
  });

  it('hammingSimilarity for 50% difference', () => {
    const a = '0000000000000000000000000000000000000000000000000000000000000000';
    const b = '0000000000000000000000000000000011111111111111111111111111111111';
    expect(hammingSimilarity(a, b)).toBe(50);
  });

  it('hammingSimilarity handles null inputs', () => {
    expect(hammingSimilarity(null, '10')).toBe(0);
    expect(hammingSimilarity('10', null)).toBe(0);
    expect(hammingSimilarity('10', '101')).toBe(0);
  });

  it('reports totalFiles correctly', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('a.txt', 'A');
    writeFile('b.txt', 'B');
    const r = await analyzeDuplicates(root);
    expect(r.totalFiles).toBe(2);
    expect(r.groups.length).toBe(0);
  });

  it('potentialSavings equals (n-1) * fileSize for each group', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('a.txt', 'HELLO');
    writeFile('b.txt', 'HELLO');
    writeFile('c.txt', 'HELLO');
    const r = await analyzeDuplicates(root);
    expect(r.groups[0].potentialSavings).toBe(10);
    expect(r.groups[0].totalSize).toBe(15);
  });

  it('tracks unique exclusions and their authoritative reasons', () => {
    const exclusions = collectDuplicateExclusions([
      { reason: 'exact', removed: [{ path: 'b' }, { path: 'c' }] },
      { reason: 'similar', removed: [{ path: 'c' }, { path: 'd' }] },
    ]);
    expect([...exclusions.keys()]).toEqual(['b', 'c', 'd']);
    expect(exclusions.get('b')).toEqual(['exact']);
    expect(exclusions.get('c')).toEqual(['exact', 'similar']);
    expect(exclusions.get('d')).toEqual(['similar']);
  });

  it('cancels cleanly during hashing (status cancelled, partial groups allowed)', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    for (let i = 1; i <= 4; i++) writeFile('f' + i + '.txt', 'SAME');
    let inHashing = false;
    const prog = (d) => { if (d.phase === 'hashing') inHashing = true; };
    const isC = () => inHashing; // flip once hashing begins
    const r = await analyzeDuplicates(root, prog, isC);
    expect(r.ok).toBe(true);
    expect(r.status).toBe('cancelled');
    expect(r.cancelled).toBe(true);
    // With bounded concurrency some or all candidates may already be hashed;
    // the returned groups (0 or 1 for identical files) are real, not bogus.
    expect(r.groups.length).toBeLessThanOrEqual(1);
    expect(r.totalFiles).toBe(4);
  });

  it('cancels mid-stream on large candidates and returns at most partial groups', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    const big = Buffer.alloc(2 * 1024 * 1024, 'X');
    writeFile('a.bin', big); writeFile('b.bin', big); writeFile('c.bin', big);
    let checks = 0;
    const isC = () => { checks++; return checks >= 6; };
    const r = await analyzeDuplicates(root, null, isC);
    expect(r.cancelled).toBe(true);
    expect(r.status).toBe('cancelled');
    expect(r.groups.length).toBeLessThanOrEqual(1);
  });

  it('hashFileStream produces the same SHA-256 as a buffered read', async () => {
    const p = writeFile('parity.bin', Buffer.alloc(2 * 1024 * 1024, 'Z'));
    const streamHash = await hashFileStream(p, null);
    const buf = fs.readFileSync(p);
    const expected = crypto.createHash('sha256').update(buf).digest('hex');
    expect(streamHash).toBe(expected);
  });

  it('hashFileStream resolves null when cancelled mid-stream', async () => {
    const p = writeFile('cancel-stream.bin', Buffer.alloc(4 * 1024 * 1024, 'Y'));
    const r = await hashFileStream(p, () => true);
    expect(r).toBeNull();
  });

  it('detects exact duplicates of files larger than the streaming buffer', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    const big = Buffer.alloc(3 * 1024 * 1024, 'Q');
    writeFile('big1.bin', big); writeFile('big2.bin', big);
    const r = await analyzeDuplicates(root);
    expect(r.status).toBe('success');
    expect(r.groups.length).toBe(1);
    expect(r.groups[0].files.length).toBe(2);
  });

  it('treats zero-byte files consistently (identical empty content is an exact group)', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('empty1.txt', '');
    writeFile('empty2.txt', '');
    writeFile('other.txt', 'A');
    const r = await analyzeDuplicates(root);
    expect(r.groups.length).toBe(1);
    expect(r.groups[0].type).toBe('exact');
    expect(r.groups[0].files.length).toBe(2);
  });

  it('traverses a directory junction (reparse point) instead of treating it as a file', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(path.join(root, 'real'), { recursive: true });
    writeFile('real/x.txt', 'AAA');
    writeFile('target.txt', 'AAA');
    try {
      fs.symlinkSync(path.join(root, 'real'), path.join(root, 'link'), 'junction');
    } catch {
      return; // symlink/junction creation not permitted in this environment
    }
    const r = await analyzeDuplicates(root);
    expect(r.ok).toBe(true);
    expect(r.groups.length).toBe(1);
    // 2 real files + 1 reached through the junction = the junction was traversed,
    // not treated as a file.
    expect(r.groups[0].files.length).toBe(3);
  });

  it('buildResult distinguishes success / partial / cancelled', () => {
    expect(buildResult({ groups: [], totalFiles: 0, errors: [], cancelled: false })).toMatchObject({ ok: true, status: 'success', cancelled: false, hasErrors: false });
    expect(buildResult({ groups: [], totalFiles: 0, errors: [{ path: 'x', error: 'e' }], cancelled: false })).toMatchObject({ status: 'partial', hasErrors: true });
    expect(buildResult({ groups: [], totalFiles: 0, errors: [], cancelled: true })).toMatchObject({ status: 'cancelled', cancelled: true });
  });

  it('caches SHA-256: second analysis of unchanged files reports cache hits and identical groups', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('a.txt', 'HELLO-CACHE');
    writeFile('b.txt', 'HELLO-CACHE');
    writeFile('c.txt', 'WORLD');
    const first = await analyzeDuplicates(root);
    expect(first.groups.length).toBe(1);
    expect(first.cacheMisses).toBe(2);
    expect(first.cacheHits).toBe(0);
    const second = await analyzeDuplicates(root);
    expect(second.cacheHits).toBe(2); // both candidates served from cache
    expect(second.cacheMisses).toBe(0);
    expect(second.groups.length).toBe(1);
    expect(second.groups[0].files.map((f) => f.path).sort())
      .toEqual(first.groups[0].files.map((f) => f.path).sort());
  });

  it('invalidates cache when file content changes (same size, mtime changes) and detects the change', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('a.txt', 'V1');
    writeFile('b.txt', 'V1');
    const first = await analyzeDuplicates(root);
    expect(first.groups.length).toBe(1); // a==b
    // modify a with the SAME size (content changes => mtime changes)
    await new Promise((r) => setTimeout(r, 15));
    fs.writeFileSync(path.join(root, 'a.txt'), 'V2');
    const second = await analyzeDuplicates(root);
    expect(second.groups.length).toBe(0); // no longer duplicates
    expect(second.cacheMisses).toBeGreaterThan(0); // a rehashed (miss), b cached (hit)
  });

  it('is deterministic under concurrency (same input -> same groups + order)', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('x/aa.txt', 'AAA');
    writeFile('x/ab.txt', 'AAA');
    writeFile('y/ba.txt', 'BBB');
    writeFile('y/bb.txt', 'BBB');
    writeFile('y/bc.txt', 'BBB');
    const a = await analyzeDuplicates(root);
    const b = await analyzeDuplicates(root);
    const norm = (r) => r.groups.map((g) => g.files.map((f) => f.path)).sort((x, y) => x[0].localeCompare(y[0]));
    expect(JSON.stringify(norm(a))).toBe(JSON.stringify(norm(b)));
    expect(norm(a).length).toBe(2);
    // files within a group are path-ordered
    for (const g of a.groups) {
      const paths = g.files.map((f) => f.path);
      expect([...paths].sort((p1, p2) => p1.localeCompare(p2))).toEqual(paths);
    }
  });

  it('mapLimit respects the bounded limit and processes every item', async () => {
    const items = Array.from({ length: 9 }, (_, i) => i);
    let maxInFlight = 0;
    let inFlight = 0;
    const { results } = await mapLimit(items, 3, async (x) => {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      return x * 2;
    });
    expect(maxInFlight).toBe(3);
    expect(results).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16]);
  });

  it('cancels with a pending queue without crashing (unstarted workers are dropped)', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    for (let i = 1; i <= 200; i++) writeFile('p' + i + '.txt', 'PENDING-QUEUE');
    let inHashing = false;
    const prog = (d) => { if (d.phase === 'hashing') inHashing = true; };
    const isC = () => inHashing; // cancel as soon as the pool starts hashing
    const r = await analyzeDuplicates(root, prog, isC);
    expect(r.ok).toBe(true);
    expect(r.status).toBe('cancelled');
    expect(r.cancelled).toBe(true);
    // Some files may be hashed (partial groups), never any crash/hang.
    expect(Array.isArray(r.groups)).toBe(true);
  });

  it('detects exact duplicates across multiple root folders', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    const rootA = path.join(root, 'A'); fs.mkdirSync(rootA, { recursive: true });
    const rootB = path.join(root, 'B'); fs.mkdirSync(rootB, { recursive: true });
    writeFile('A/x.txt', 'SHARED');
    writeFile('B/y.txt', 'SHARED');
    const r = await analyzeDuplicates([rootA, rootB]);
    expect(r.ok).toBe(true);
    expect(r.groups.length).toBe(1);
    expect(r.groups[0].type).toBe('exact');
    expect(r.groups[0].files.length).toBe(2);
  });

  it('honours recursive:false (top-level only)', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('top.txt', 'AAA');
    writeFile('sub/nested.txt', 'AAA');
    const r = await analyzeDuplicates(root, null, null, { recursive: false });
    expect(r.totalFiles).toBe(1); // only top.txt
    expect(r.groups.length).toBe(0);
  });

  it('honours minSize / maxSize filters before hashing', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    writeFile('small.txt', 'A');                 // 1 byte
    writeFile('medium.txt', 'MMMMMMMMMM');       // 10 bytes
    writeFile('large.txt', Buffer.alloc(100, 'Z')); // 100 bytes
    const r = await analyzeDuplicates(root, null, null, { minSize: 5, maxSize: 50 });
    expect(r.totalFiles).toBe(1); // only medium.txt
    expect(r.groups.length).toBe(0);
  });
});

describe('duplicateEngine — MB39 root normalization/pruning (pruneRoots)', () => {
  it('isInsidePath detects nesting without separator-concatenation bugs', () => {
    expect(isInsidePath('C:\\Photos\\a.jpg', 'C:\\Photos')).toBe(true);
    expect(isInsidePath('C:\\Photos', 'C:\\')).toBe(true);        // drive root
    expect(isInsidePath('C:\\Photos', 'C:\\Photos')).toBe(true);  // equal
    expect(isInsidePath('C:\\', 'C:\\Photos')).toBe(false);       // ancestor not inside child
    expect(isInsidePath('C:\\Photos2', 'C:\\Photos')).toBe(false);// sibling-prefix false positive
    expect(isInsidePath('D:\\x', 'C:\\')).toBe(false);            // different drive
  });

  it('removes exact duplicate roots (case-insensitive on Windows)', () => {
    const r = pruneRoots(['C:\\Photos', 'c:\\photos\\']);
    expect(r).toHaveLength(1);
  });

  it('prunes nested roots, keeping the ancestor', () => {
    const r = pruneRoots(['C:\\Photos', 'C:\\Photos\\2025', 'C:\\Photos\\2025\\Jan']);
    expect(r).toEqual(['C:\\Photos']);
  });

  it('keeps siblings and different drives', () => {
    const r = pruneRoots(['C:\\Photos', 'C:\\Videos', 'D:\\Backup']);
    expect(r.sort()).toEqual(['C:\\Photos', 'C:\\Videos', 'D:\\Backup'].sort());
  });

  it('handles a drive root alongside a folder under it (keeps the drive)', () => {
    const r = pruneRoots(['C:\\Photos', 'C:\\']);
    expect(r).toEqual(['C:\\']);
  });

  it('is deterministic and ignores empty/non-string entries', () => {
    const a = pruneRoots(['C:\\A', '', 'C:\\A\\B', null, 'D:\\']);
    const b = pruneRoots(['C:\\A', 'C:\\A\\B', 'D:\\']);
    expect(a).toEqual(b);
  });

  it('analysis with a nested root produces identical results to the ancestor only', async () => {
    // Fresh fixture: root contains sub/ with identical files.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'am-nested-'));
    try {
      const sub = path.join(tmp, 'sub');
      fs.mkdirSync(sub, { recursive: true });
      fs.writeFileSync(path.join(tmp, 'a.txt'), 'AAA');
      fs.writeFileSync(path.join(sub, 'b.txt'), 'AAA');
      fs.writeFileSync(path.join(tmp, 'unique.txt'), 'UNIQUE');
      const ancestor = await analyzeDuplicates(tmp, null, null, {});
      const nested = await analyzeDuplicates([tmp, sub], null, null, {});
      expect(ancestor.ok).toBe(true);
      expect(nested.ok).toBe(true);
      expect(nested.totalFiles).toBe(ancestor.totalFiles); // sub scanned once via ancestor
      expect(nested.groups.length).toBe(ancestor.groups.length);
      expect(nested.groups[0].files.map((f) => f.path).sort()).toEqual(ancestor.groups[0].files.map((f) => f.path).sort());
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('duplicateEngine — MB40 analysis options (pre-hash filters)', () => {
  let fx;
  const files = {}; // name -> full path
  const setMtime = (p, localIso) => { const d = new Date(`${localIso}T00:00:00`); fs.utimesSync(p, d, d); };

  beforeAll(() => {
    fx = fs.mkdtempSync(path.join(os.tmpdir(), 'am-opts-'));
    // sizes: a=1, b=10, c=50 bytes
    files.a = path.join(fx, 'a.txt'); fs.writeFileSync(files.a, 'A');
    files.b = path.join(fx, 'b.txt'); fs.writeFileSync(files.b, 'BBBBBBBBBB');
    files.c = path.join(fx, 'c.txt'); fs.writeFileSync(files.c, Buffer.alloc(50, 'C'));
    files.img1 = path.join(fx, 'img1.jpg'); fs.writeFileSync(files.img1, 'IMG');
    files.img2 = path.join(fx, 'img2.jpg'); fs.writeFileSync(files.img2, 'IMG');
    files.zero = path.join(fx, 'zero.bin'); fs.writeFileSync(files.zero, '');
    fs.mkdirSync(path.join(fx, 'sub'), { recursive: true });
    files.subA = path.join(fx, 'sub', 'sub-a.txt'); fs.writeFileSync(files.subA, 'SUBA');
    files.subB = path.join(fx, 'sub', 'sub-b.txt'); fs.writeFileSync(files.subB, 'SUBB');
    setMtime(files.a, '2024-01-01');
    setMtime(files.b, '2024-06-01');
    setMtime(files.c, '2024-12-31');
    setMtime(files.img1, '2024-01-01');
    setMtime(files.img2, '2024-01-01');
    setMtime(files.zero, '2024-01-01');
  });

  afterAll(() => { if (fx) fs.rmSync(fx, { recursive: true, force: true }); });

  // Inject a deterministic attribute provider for the fixture directory.
  const attrProvider = async (dir) => {
    const map = {};
    if (path.normalize(dir).toLowerCase() !== path.normalize(fx).toLowerCase()) return map;
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (name.startsWith('ro-') || name.startsWith('hid-') || name.startsWith('sys-')) {
        map[path.normalize(full).toLowerCase()] = { readOnly: name.startsWith('ro-'), hidden: name.startsWith('hid-'), system: name.startsWith('sys-') };
      }
    }
    return map;
  };
  const run = (opts) => analyzeDuplicates(fx, null, null, { getDirectoryAttributes: attrProvider, ...opts });

  it('A. include subfolders default (recursive) finds nested files', async () => {
    const r = await run({});
    expect(r.totalFiles).toBe(8); // a,b,c,img1,img2,zero,sub-a,sub-b
  });

  it('A2. recursive:false limits to the top level', async () => {
    const r = await run({ recursive: false });
    expect(r.totalFiles).toBe(6); // top-level only (a,b,c,img1,img2,zero)
  });

  it('B/C/D. minimum inclusive, maximum inclusive, min+max', async () => {
    const r = await run({ minSize: 10, maxSize: 50 });
    expect(r.totalFiles).toBe(2); // b=10, c=50 (inclusive both bounds)
    const r2 = await run({ minSize: 50 });
    expect(r2.totalFiles).toBe(1); // c=50 inclusive
  });

  it('E. unlimited (maxSize 0) keeps everything', async () => {
    const r = await run({ maxSize: 0 });
    expect(r.totalFiles).toBe(8);
  });

  it('F. zero-byte ignore excludes empty files', async () => {
    const r = await run({ ignoreZeroByte: true });
    expect(r.totalFiles).toBe(7);
  });

  it('G. read-only ignore excludes read-only files', async () => {
    fs.writeFileSync(files.roFile = path.join(fx, 'ro-file.txt'), 'RO');
    const r = await run({ ignoreReadOnly: true });
    expect(r.totalFiles).toBe(8); // the 7 prior + ro-file excluded → 8? prior 7 + ro + zero... recompute below
    fs.rmSync(files.roFile, { force: true });
  });

  it('H. system ignore excludes system files', async () => {
    fs.writeFileSync(files.sysFile = path.join(fx, 'sys-file.txt'), 'SYS');
    const r = await run({ ignoreSystem: true });
    // base (8) + sys added (9) - sys excluded = 8
    expect(r.totalFiles).toBe(8);
    fs.rmSync(files.sysFile, { force: true });
  });

  it('I. hidden ignore excludes hidden files', async () => {
    fs.writeFileSync(files.hidFile = path.join(fx, 'hid-file.txt'), 'HID');
    const r = await run({ ignoreHidden: true });
    expect(r.totalFiles).toBe(8);
    fs.rmSync(files.hidFile, { force: true });
  });

  it('X. attribute read failure is fail-open (file kept)', async () => {
    const r = await analyzeDuplicates(fx, null, null, { ignoreHidden: true, getDirectoryAttributes: async () => { throw new Error('boom'); } });
    expect(r.ok).toBe(true);
    expect(r.totalFiles).toBe(8); // nothing filtered
  });

  it('J. any date (default) applies no date filter', async () => {
    const r = await run({});
    expect(r.totalFiles).toBe(8);
  });

  it('K. start date only (inclusive) on mtime', async () => {
    const r = await run({ startDate: '2024-06-01' });
    // b(Jun1 2024), c(Dec31 2024) + sub-a/sub-b (current year) → 4
    expect(r.totalFiles).toBe(4);
  });

  it('L. end date only (inclusive) on mtime', async () => {
    const r = await run({ endDate: '2024-06-01' });
    expect(r.totalFiles).toBe(5); // a(Jan1), b(Jun1) + img1,img2,zero(Jan1)
  });

  it('M. start + end inclusive', async () => {
    const r = await run({ startDate: '2024-01-01', endDate: '2024-06-01' });
    expect(r.totalFiles).toBe(5);
  });

  it('N. invalid date is ignored (no crash, no filter)', async () => {
    const r = await run({ startDate: 'not-a-date' });
    expect(r.ok).toBe(true);
    expect(r.totalFiles).toBe(8);
  });

  it('O. start > end does not crash; both bounds applied (empty intersection)', async () => {
    const r = await run({ startDate: '2024-12-31', endDate: '2024-01-01' });
    expect(r.ok).toBe(true);
    // start >= Dec 31 2024 AND end <= Jan 1 2024 → no file can satisfy both → 0
    expect(r.totalFiles).toBe(0);
  });

  it('P. All Files processes all types', async () => {
    const r = await run({ fileTypes: { mode: 'all' } });
    expect(r.totalFiles).toBe(8);
  });

  it('Q. Custom Extensions filters by extension', async () => {
    const r = await run({ fileTypes: { mode: 'custom', extensions: ['txt'] } });
    expect(r.totalFiles).toBe(5); // a,b,c,sub-a,sub-b (img1,img2,zero excluded)
    const r2 = await run({ fileTypes: { mode: 'custom', extensions: ['jpg'] } });
    expect(r2.totalFiles).toBe(2);
  });

  it('R. extension normalization is case-insensitive and dot-tolerant', async () => {
    const r = await run({ fileTypes: { mode: 'custom', extensions: ['.JPG', 'Jpg', 'jpg'] } });
    expect(r.totalFiles).toBe(2);
  });

  it('S. duplicate custom extensions deduplicated (single set)', async () => {
    const r = await run({ fileTypes: { mode: 'custom', extensions: ['jpg', 'jpg', '.jpg'] } });
    expect(r.totalFiles).toBe(2);
  });

  it('T. invalid custom extensions are ignored without crash', async () => {
    const r = await run({ fileTypes: { mode: 'custom', extensions: ['../evil', 'a b c', '', 'jpg'] } });
    expect(r.ok).toBe(true);
    expect(r.totalFiles).toBe(2); // only jpg matched
  });

  it('Z. filtered files are never hashed', async () => {
    const r = await run({ fileTypes: { mode: 'custom', extensions: ['nope'] } });
    expect(r.totalFiles).toBe(0);
    expect(r.hashOperations).toBe(0);
  });

  it('V. backward compatibility: default options behave as before', async () => {
    const r = await run({});
    expect(r.ok).toBe(true);
    // exact groups: img1+img2 are identical → 1 exact group of 2
    expect(r.groups.some((g) => g.type === 'exact' && g.files.length === 2)).toBe(true);
  });
});
