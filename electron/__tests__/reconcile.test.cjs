// Uses global describe/it/expect (vitest.config.ts globals: true)
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const {
  normalizeKey,
  classifyArchiveFile,
  reconcilePaths,
  reconcileArchive,
} = require('../reconcile.cjs');

describe('reconcile.cjs — BUILD filesystem reconciliation (13.8.1)', () => {
  it('A — exact match passes', () => {
    const r = reconcilePaths(['a.txt', 'b.txt'], ['a.txt', 'b.txt']);
    expect(r.ok).toBe(true);
    expect(r.missingCount).toBe(0);
    expect(r.unexpectedCount).toBe(0);
    expect(r.collapsedCount).toBe(0);
  });

  it('B — missing file fails', () => {
    const r = reconcilePaths(['a.txt', 'b.txt', 'c.txt'], ['a.txt', 'b.txt']);
    expect(r.ok).toBe(false);
    expect(r.missingCount).toBe(1);
    expect(r.missing).toContain('c.txt');
  });

  it('C — unexpected file fails', () => {
    const r = reconcilePaths(['a.txt', 'b.txt'], ['a.txt', 'b.txt', 'c.txt']);
    expect(r.ok).toBe(false);
    expect(r.unexpectedCount).toBe(1);
    expect(r.unexpected).toContain('c.txt');
  });

  it('D — per-disc count mismatch is detectable', () => {
    const disc1 = reconcilePaths(['x', 'y', 'z', 'w', 'v'], ['x', 'y', 'z', 'w']);
    expect(disc1.expectedCount).toBe(5);
    expect(disc1.actualCount).toBe(4);
    expect(disc1.ok).toBe(false);
    const disc2 = reconcilePaths(['p', 'q', 'r', 's', 't'], ['p', 'q', 'r', 's', 't']);
    expect(disc2.ok).toBe(true);
  });

  it('E — nested destination paths reconcile correctly', () => {
    const r = reconcilePaths(
      ['2024/03/15/file.txt', '2024/03/16/other.jpg'],
      ['2024/03/15/file.txt', '2024/03/16/other.jpg'],
    );
    expect(r.ok).toBe(true);
  });

  it('F — case-insensitive physical identity (Foo.txt == foo.txt)', () => {
    expect(normalizeKey('Foo.txt')).toBe(normalizeKey('foo.txt'));
    const r = reconcilePaths(['Foo.txt'], ['foo.txt']);
    expect(r.ok).toBe(true);
  });

  it('F2 — case-collapse of two planned files is detected', () => {
    const r = reconcilePaths(['Filters.py', 'filters.py'], ['Filters.py']);
    expect(r.collapsedCount).toBe(1);
    expect(r.ok).toBe(false);
  });

  it('G — (2) collision suffix are distinct physical destinations', () => {
    expect(normalizeKey('file.txt')).not.toBe(normalizeKey('file (2).txt'));
    const r = reconcilePaths(['file.txt', 'file (2).txt'], ['file.txt', 'file (2).txt']);
    expect(r.ok).toBe(true);
  });

  it('H — catalog/thumbs artifacts are not data files', () => {
    expect(classifyArchiveFile('Catalog My Archive - DISC_001.html', 'Catalog My Archive - DISC_001.html')).toBe('artifact');
    expect(classifyArchiveFile('My Archive - DISC_001 - catalog.html', 'My Archive - DISC_001 - catalog.html')).toBe('artifact');
    expect(classifyArchiveFile('thumbs/abc.jpg', 'x')).toBe('artifact');
    expect(classifyArchiveFile('sub/thumbs/abc.jpg', 'x')).toBe('artifact');
    expect(classifyArchiveFile('2024/03/15/photo.jpg', 'x')).toBe('data');
  });

  it('I — .part / .tmp are incomplete output, not data', () => {
    expect(classifyArchiveFile('a.jpg.part', 'x')).toBe('temp');
    expect(classifyArchiveFile('a.tmp', 'x')).toBe('temp');
    expect(classifyArchiveFile('a.jpg', 'x')).toBe('data');
  });

  it('J — empty archive passes', () => {
    const r = reconcilePaths([], []);
    expect(r.ok).toBe(true);
    expect(r.expectedCount).toBe(0);
    expect(r.actualCount).toBe(0);
  });

  it('K — deterministic result', () => {
    const expected = ['a.txt', 'b.txt', 'c.txt'];
    const actual = ['a.txt', 'c.txt'];
    const r1 = reconcilePaths(expected, actual);
    const r2 = reconcilePaths(expected, actual);
    expect(r1).toEqual(r2);
  });

  it('L — reconciles root artifacts and planned DISC folders from the filesystem', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'archivemaster-reconcile-'));
    const baseName = 'Archive';
    const plan = {
      discs: [{ label: 'DISC_001', files: [{ destPath: 'file.txt' }] }],
    };
    try {
      await fs.mkdir(path.join(root, `${baseName} - DISC_001`), { recursive: true });
      await fs.writeFile(path.join(root, `${baseName} - DISC_001`, 'file.txt'), 'ok');
      await fs.writeFile(path.join(root, 'build-report.json'), '{}');
      await fs.writeFile(path.join(root, 'labels.pdf'), 'labels');
      await fs.writeFile(path.join(root, `${baseName} - Catalog Master.html`), '<html />');
      await fs.writeFile(path.join(root, '.archive-state.json'), '{}');

      await expect(reconcileArchive(plan, root, baseName, { generateCatalog: true, generateLabels: true })).resolves.toEqual([]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('M — rejects an unexpected root-level file', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'archivemaster-reconcile-'));
    const baseName = 'Archive';
    const plan = { discs: [{ label: 'DISC_001', files: [{ destPath: 'file.txt' }] }] };
    try {
      await fs.mkdir(path.join(root, `${baseName} - DISC_001`), { recursive: true });
      await fs.writeFile(path.join(root, `${baseName} - DISC_001`, 'file.txt'), 'ok');
      await fs.writeFile(path.join(root, 'unexpected.txt'), 'bad');

      const errors = await reconcileArchive(plan, root, baseName);
      expect(errors.some((error) => error.file === 'unexpected.txt')).toBe(true);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('N — rejects an unexpected and missing DISC folder', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'archivemaster-reconcile-'));
    const baseName = 'Archive';
    const plan = {
      discs: [
        { label: 'DISC_001', files: [{ destPath: 'one.txt' }] },
        { label: 'DISC_002', files: [{ destPath: 'two.txt' }] },
      ],
    };
    try {
      await fs.mkdir(path.join(root, `${baseName} - DISC_001`), { recursive: true });
      await fs.writeFile(path.join(root, `${baseName} - DISC_001`, 'one.txt'), 'one');
      await fs.mkdir(path.join(root, `${baseName} - DISC_999`), { recursive: true });

      const errors = await reconcileArchive(plan, root, baseName);
      expect(errors.some((error) => error.file === `${baseName} - DISC_999`)).toBe(true);
      expect(errors.some((error) => error.file === 'DISC_002')).toBe(true);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('O — rejects temporary output inside a thumbs artifact directory', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'archivemaster-reconcile-'));
    const baseName = 'Archive';
    const plan = { discs: [{ label: 'DISC_001', files: [{ destPath: 'file.txt' }] }] };
    try {
      const discPath = path.join(root, `${baseName} - DISC_001`);
      await fs.mkdir(path.join(discPath, 'thumbs'), { recursive: true });
      await fs.writeFile(path.join(discPath, 'file.txt'), 'ok');
      await fs.writeFile(path.join(discPath, 'thumbs', 'image.jpg.part'), 'incomplete');

      const errors = await reconcileArchive(plan, root, baseName);
      expect(errors.some((error) => error.error.includes('incomplete temporary'))).toBe(true);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

// Workspace Flow Correction — resumed/continued builds must not flag their own
// prior-session discs. Before this correction, reconcileArchiveRoot received a
// plan sliced at discStartIndex and treated discs < discStartIndex (written by an
// earlier session on the same destination) as "unexpected DISC folder present" —
// making every same-destination resume report false reconciliation errors.
describe('reconcile.cjs — prior-session discs on resume/continuation', () => {
  const baseName = 'Archive';
  const plan = {
    discs: [
      { label: 'DISC_001', files: [{ destPath: 'one.txt' }] },
      { label: 'DISC_002', files: [{ destPath: 'two.txt' }] },
      { label: 'DISC_003', files: [{ destPath: 'three.txt' }] },
    ],
  };

  it('P — same-destination resume: prior discs present are NOT unexpected', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'archivemaster-reconcile-'));
    try {
      for (const label of ['DISC_001', 'DISC_002', 'DISC_003']) {
        const d = path.join(root, `${baseName} - ${label}`);
        await fs.mkdir(d, { recursive: true });
        await fs.writeFile(path.join(d, label === 'DISC_001' ? 'one.txt' : label === 'DISC_002' ? 'two.txt' : 'three.txt'), 'ok');
      }
      // DISC_001 + DISC_002 were written by a prior session; DISC_003 is the
      // local disc being finished in the resumed run.
      const errors = await reconcileArchive(plan, root, baseName, { discStartIndex: 2 });
      expect(errors).toEqual([]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('Q — multi-media continuation: prior discs on another destination are NOT required', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'archivemaster-reconcile-'));
    try {
      // Only the continued disc is physically present on this destination.
      const d = path.join(root, `${baseName} - DISC_003`);
      await fs.mkdir(d, { recursive: true });
      await fs.writeFile(path.join(d, 'three.txt'), 'ok');
      const errors = await reconcileArchive(plan, root, baseName, { discStartIndex: 2 });
      expect(errors).toEqual([]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('R — an unrelated folder is still rejected during a resumed run', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'archivemaster-reconcile-'));
    try {
      const d = path.join(root, `${baseName} - DISC_003`);
      await fs.mkdir(d, { recursive: true });
      await fs.writeFile(path.join(d, 'three.txt'), 'ok');
      await fs.mkdir(path.join(root, `${baseName} - DISC_999`), { recursive: true });
      const errors = await reconcileArchive(plan, root, baseName, { discStartIndex: 2 });
      expect(errors.some((e) => e.file === `${baseName} - DISC_999`)).toBe(true);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
