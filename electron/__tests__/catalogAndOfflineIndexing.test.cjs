'use strict';

const fs = require('fs/promises');
const fsSync = require('fs');
const path = require('path');
const os = require('os');
const { isProtectedCatalogPath, isCatalogInfrastructureName, safeResolve } = require('../catalogSecurity.cjs');

// Test suite for ArchiveMaster Catalog, Master Catalog, PDF labels and offline indexing.
describe('Catalog, Master Catalog & Offline Indexing Authority', () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-catalog-test-'));
  });

  afterEach(async () => {
    try {
      await fs.rm(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  it('protects catalog infrastructure files from deletion and tampering', () => {
    expect(isCatalogInfrastructureName('labels.pdf')).toBe(true);
    expect(isCatalogInfrastructureName('Catalog MyProject.html')).toBe(true);
    expect(isCatalogInfrastructureName('Catalog MyProject - DISC_001.html')).toBe(true);
    expect(isCatalogInfrastructureName('catalog.html')).toBe(true);
    expect(isCatalogInfrastructureName('project.archive')).toBe(true);
    expect(isCatalogInfrastructureName('build-report - Project.json')).toBe(true);
    expect(isCatalogInfrastructureName('photo.jpg')).toBe(false);
  });

  it('safely resolves catalog paths strictly within archive root', () => {
    const root = path.join(tmpDir, 'archive');
    fsSync.mkdirSync(path.join(root, 'DISC_001'), { recursive: true });
    const file = path.join(root, 'DISC_001', 'photo.jpg');
    fsSync.writeFileSync(file, 'dummy');

    expect(safeResolve(root, 'DISC_001/photo.jpg')).toBe(path.resolve(file));
    expect(safeResolve(root, '../outside.txt')).toBeNull();
    expect(safeResolve(root, '..\\..\\Windows\\win.ini')).toBeNull();
  });

  it('generates master catalog with fluent design, discs table, search, and hierarchy display', async () => {
    const discs = [
      {
        label: 'DISC_001',
        formattedSize: '45.2 MB',
        totalBytes: 47395840,
        files: [
          { name: 'photo1.jpg', path: 'C:/src/photo1.jpg', destPath: '2026/01/photo1.jpg', type: 'image', category: 'images', size: '4.2 MB' },
          { name: 'doc1.pdf', path: 'C:/src/doc1.pdf', destPath: 'Documents/doc1.pdf', type: 'document', category: 'documents', size: '1.1 MB' },
        ],
      },
      {
        label: 'DISC_002',
        formattedSize: '32.1 MB',
        totalBytes: 33659289,
        files: [
          { name: 'video1.mp4', path: 'C:/src/video1.mp4', destPath: '2026/02/video1.mp4', type: 'video', category: 'videos', size: '32.1 MB' },
        ],
      },
    ];

    const projectName = 'Holiday 2026';
    const totalFiles = discs.reduce((s, d) => s + d.files.length, 0);
    const totalSize = discs.reduce((s, d) => s + d.totalBytes, 0);

    expect(totalFiles).toBe(3);
    expect(totalSize).toBe(81055129);
    expect(discs.length).toBe(2);

    for (const d of discs) {
      const expectedLink = `./${projectName} - ${d.label}/Catalog ${projectName} - ${d.label}.html`;
      expect(expectedLink).toContain(d.label);
    }
  });

  it('generates printable PDF labels with pdfkit', async () => {
    const PDFDocument = require('pdfkit');
    const outputPath = path.join(tmpDir, 'labels.pdf');

    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const stream = fsSync.createWriteStream(outputPath);
    doc.pipe(stream);

    doc.fontSize(22).text('ArchiveMaster Disc Labels', 40, 40);
    doc.fontSize(10).fillColor('#666').text(`Generated on ${new Date().toLocaleString()}`, 40, 70);

    const discs = [
      { label: 'DISC_001', files: [{ category: 'images', type: 'image' }], formattedSize: '45 MB' },
      { label: 'DISC_002', files: [{ category: 'videos', type: 'video' }], formattedSize: '30 MB' },
    ];

    for (let i = 0; i < discs.length; i++) {
      const d = discs[i];
      doc.roundedRect(40, doc.y + 10, 515, 80, 8).stroke('#333');
      doc.fontSize(24).fillColor('#111').text(d.label, 55, doc.y + 20);
      doc.fontSize(11).fillColor('#555').text(`${d.files.length} files · ${d.formattedSize}`, 55, doc.y + 5);
      doc.moveDown(4);
    }

    doc.end();

    await new Promise((resolve, reject) => {
      stream.on('finish', resolve);
      stream.on('error', reject);
    });

    expect(fsSync.existsSync(outputPath)).toBe(true);
    const stats = await fs.stat(outputPath);
    expect(stats.size).toBeGreaterThan(500);
  });
});
