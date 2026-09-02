const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const { safeResolve, isProtectedCatalogPath } = require('../catalogSecurity.cjs');

describe('catalogSecurity — constrained catalog deletion', () => {
  const root = path.join(os.tmpdir(), 'archivemaster-catalog-security-fixture');

  beforeEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
    await fs.mkdir(path.join(root, 'DISC_001', 'nested'), { recursive: true });
    await fs.writeFile(path.join(root, 'DISC_001', 'nested', 'file.txt'), 'fixture');
    await fs.writeFile(path.join(root, 'build-report.json'), '{}');
    await fs.writeFile(path.join(root, 'labels.pdf'), 'fixture');
    await fs.writeFile(path.join(root, 'DISC_001', 'Catalog My Archive - DISC_001.html'), '<html />');
    await fs.writeFile(path.join(root, 'My Archive.archive'), '{}');
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('resolves valid relative files inside the archive', () => {
    expect(safeResolve(root, 'DISC_001/nested/file.txt')).toBe(path.join(root, 'DISC_001', 'nested', 'file.txt'));
    expect(isProtectedCatalogPath(root, 'DISC_001/nested/file.txt')).toBe(false);
  });

  it('rejects traversal and absolute paths', () => {
    expect(safeResolve(root, '../outside.txt')).toBeNull();
    expect(safeResolve(root, 'DISC_001/../../outside.txt')).toBeNull();
    expect(safeResolve(root, path.join(root, 'DISC_001', 'nested', 'file.txt'))).toBeNull();
  });

  it('protects archive infrastructure', () => {
    for (const file of [
      'build-report.json',
      'labels.pdf',
      '.archive-state.json',
      'DISC_001/Catalog My Archive - DISC_001.html',
      'My Archive - Catalog Master.html',
      'Catalog My Archive.html',
      'My Archive.archive',
    ]) {
      expect(isProtectedCatalogPath(root, file)).toBe(true);
    }
  });

  it('does not allow a source path outside the archive root', () => {
    expect(isProtectedCatalogPath(root, path.join('..', 'source.txt'))).toBe(true);
  });
});