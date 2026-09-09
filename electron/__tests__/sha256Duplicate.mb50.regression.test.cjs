// MB50.05 — SHA-256 / Duplicate Analysis regression.
//
// Reuses the existing authoritative engines (duplicateEngine.cjs — SHA-256
// identity via hashFileStream + exact-duplicate grouping via analyzeDuplicates)
// and scanResult.cjs (per-file duplicateStatus). No new hash/duplicate engine is
// introduced. Covers the MB50.05 cases: deterministic SHA-256, same-content =
// duplicate, same-name/different-content = NOT duplicate, same-content/different-
// name = duplicate, multiple files same hash, zero-byte, binary, and the scan-
// result duplicate classification.
const fs = require('fs');
const path = require('path');
const os = require('os');

const { analyzeDuplicates, hashFileStream } = require('../duplicateEngine.cjs');
const { duplicateStatusByPath, buildScanResult } = require('../scanResult.cjs');

describe('MB50.05 — SHA-256 authority (reused, deterministic)', () => {
  let root;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'am-mb5005-'));
  });
  afterAll(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });
  function writeFile(rel, content) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
    return p;
  }

  it('CASE 05/06 — SHA-256 is deterministic and content-based (crypto sha256, the app authority)', async () => {
    const a = await hashFileStream(writeFile('a.bin', 'content-x'));
    const b = await hashFileStream(writeFile('b.bin', 'content-x'));
    const c = await hashFileStream(writeFile('c.bin', 'content-y'));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toBe(a);            // same content -> same hash
    expect(c).not.toBe(a);        // different content -> different hash
  });

  it('CASE 07 — zero-byte file hashes deterministically', async () => {
    const h = await hashFileStream(writeFile('empty.bin', ''));
    expect(h).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('MB50.05 — Duplicate classification via the existing authority', () => {
  let root;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'am-mb5005-dup-'));
  });
  afterAll(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });
  function writeFile(rel, content) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
    return p;
  }
  function resetRoot() {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
  }

  it('CASE 08 — no duplicates when all content is unique', async () => {
    resetRoot();
    writeFile('a.txt', 'AAA');
    writeFile('b.txt', 'BBB');
    writeFile('c.txt', 'CCC');
    const r = await analyzeDuplicates(root);
    expect(r.groups.length).toBe(0);
  });

  it('CASE 09/10 — one and multiple duplicate pairs are detected', async () => {
    resetRoot();
    writeFile('a.txt', 'AAA');
    writeFile('b.txt', 'AAA');
    writeFile('c.txt', 'CCC');
    writeFile('d.txt', 'CCC');
    const r = await analyzeDuplicates(root);
    expect(r.groups.length).toBe(2);
  });

  it('CASE 11 — same filename / different content are NOT duplicates (SHA differs)', async () => {
    resetRoot();
    writeFile('IMG001.jpg', 'content-A');
    writeFile('IMG001_copy.jpg', 'content-B');
    const r = await analyzeDuplicates(root);
    expect(r.groups.length).toBe(0);
  });

  it('CASE 12 — same content / different names ARE duplicate-content candidates', async () => {
    resetRoot();
    writeFile('IMG001.jpg', 'same');
    writeFile('COPY_OF_IMG001.jpg', 'same');
    const r = await analyzeDuplicates(root);
    expect(r.groups.length).toBe(1);
    expect(r.groups[0].type).toBe('exact');
  });

  it('CASE 13 — multiple files with the same hash form one duplicate group', async () => {
    resetRoot();
    writeFile('x1.bin', 'dup');
    writeFile('x2.bin', 'dup');
    writeFile('x3.bin', 'dup');
    const r = await analyzeDuplicates(root);
    expect(r.groups.length).toBe(1);
    expect(r.groups[0].files.length).toBe(3);
  });
});

describe('MB50.05 — scan-result duplicate status (auditable per file)', () => {
  function f(p, name, sha, opts = {}) {
    return { path: p, name, date: opts.date || '2026-06-23', sizeBytes: opts.size || 10, sha256: sha };
  }

  it('CASE 14/15 — scan result marks removed files duplicate and kept unique, with sha256 exposed', () => {
    const files = [f('C:\\a.jpg', 'a.jpg', 'sha-1'), f('C:\\b.jpg', 'b.jpg', 'sha-1')];
    const groups = [{ kept: { path: 'C:\\a.jpg' }, removed: [{ path: 'C:\\b.jpg' }] }];
    const result = buildScanResult({ sources: [], files, duplicateGroups: groups, destinations: [], capacityPreview: null });
    expect(result.files.find((x) => x.path === 'C:\\a.jpg').duplicateStatus).toBe('unique');
    expect(result.files.find((x) => x.path === 'C:\\b.jpg').duplicateStatus).toBe('duplicate');
    expect(result.files.every((x) => typeof x.sha256 === 'string')).toBe(true);
    // The duplicate identity is content-based (sha256), not path/name-based.
    const { statusMap } = duplicateStatusByPath(groups);
    expect(statusMap.get('C:\\b.jpg')).toBe('duplicate');
    expect(statusMap.get('C:\\a.jpg')).toBe('unique');
  });

  it('CASE 16 — deterministic repeated scan-result classification', () => {
    const files = [f('C:\\a.jpg', 'a.jpg', 'sha-1'), f('C:\\b.jpg', 'b.jpg', 'sha-1')];
    const groups = [{ kept: { path: 'C:\\a.jpg' }, removed: [{ path: 'C:\\b.jpg' }] }];
    const r1 = buildScanResult({ sources: [], files, duplicateGroups: groups, destinations: [], capacityPreview: null });
    const r2 = buildScanResult({ sources: [], files, duplicateGroups: groups, destinations: [], capacityPreview: null });
    expect(r1.files).toEqual(r2.files);
  });
});
