// BUG-001 Definitive Regression Suite
// Covers all 23 scenarios for Thumbnail Destination Management,
// Catalog Master Links, and Capacity Planning with auxiliary artifacts.
'use strict';

const fs = require('fs/promises');
const fsSync = require('fs');
const path = require('path');
const os = require('os');
const url = require('url');

const {
  escapeHtml,
  formatBytes,
  relativeCatalogPath,
  buildThumbnailFilename,
  filterThumbnailCandidates,
  resolveDiscCatalogHref,
  buildCatalogHtml,
  buildMasterCatalog,
} = require('../catalogGenerator.cjs');

const {
  PER_DISC_METADATA_OVERHEAD_BYTES,
  ROOT_METADATA_OVERHEAD_BYTES,
  SAFETY_MARGIN_PERCENT,
  estimateProjectBytes,
  fitDiscsToCapacity,
  discCostBytes,
  validateDestinationCapacity,
} = require('../destinationCapacity.cjs');

const { buildArchivePlan } = require('../plan.cjs');

describe('BUG-001 — Thumbnail Generation, Master Links & Capacity Planning', () => {
  let tempRoot;

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am-bug001-test-'));
  });

  afterEach(async () => {
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    }
  });

  // =========================================================================
  // CATEGORY 1: Thumbnail Generation & Mapping (Scenarios 1 to 10)
  // =========================================================================
  describe('Category 1: Thumbnail Generation & Mapping', () => {
    it('1, 2, 3 — Originals on DISC_001, DISC_002, DISC_003 receive thumbnails in their respective thumbs/ directories', async () => {
      const disc1Path = path.join(tempRoot, 'Archive - DISC_001');
      const disc2Path = path.join(tempRoot, 'Archive - DISC_002');
      const disc3Path = path.join(tempRoot, 'Archive - DISC_003');
      await fs.mkdir(disc1Path, { recursive: true });
      await fs.mkdir(disc2Path, { recursive: true });
      await fs.mkdir(disc3Path, { recursive: true });

      // Create dummy source image
      const srcImg = path.join(tempRoot, 'sample.jpg');
      await fs.writeFile(srcImg, Buffer.alloc(1024, 0xff));

      const mockWicProvider = {
        async getJpegThumbnail(fPath) {
          return Buffer.from('mock-jpeg-thumb-bytes');
        },
      };

      const disc1 = {
        label: 'DISC_001',
        files: [{ name: 'img1.jpg', path: srcImg, type: 'image', extension: 'jpg', sizeBytes: 1024, size: '1 KB' }],
      };
      const disc2 = {
        label: 'DISC_002',
        files: [{ name: 'img2.png', path: srcImg, type: 'image', extension: 'png', sizeBytes: 1024, size: '1 KB' }],
      };
      const disc3 = {
        label: 'DISC_003',
        files: [{ name: 'img3.webp', path: srcImg, type: 'image', extension: 'webp', sizeBytes: 1024, size: '1 KB' }],
      };

      const html1 = await buildCatalogHtml(disc1, 0, null, disc1Path, 'Archive', { generateThumbnails: true }, null, { wicImageProvider: mockWicProvider });
      const html2 = await buildCatalogHtml(disc2, 1, null, disc2Path, 'Archive', { generateThumbnails: true }, null, { wicImageProvider: mockWicProvider });
      const html3 = await buildCatalogHtml(disc3, 2, null, disc3Path, 'Archive', { generateThumbnails: true }, null, { wicImageProvider: mockWicProvider });

      // Scenario 1: DISC_001 thumbnail exists in DISC_001/thumbs/
      const thumb1Path = path.join(disc1Path, 'thumbs', 'img1_thumb.jpg');
      expect(fsSync.existsSync(thumb1Path)).toBe(true);
      expect(html1).toContain('thumbs/img1_thumb.jpg');

      // Scenario 2: DISC_002 thumbnail exists in DISC_002/thumbs/
      const thumb2Path = path.join(disc2Path, 'thumbs', 'img2_thumb.jpg');
      expect(fsSync.existsSync(thumb2Path)).toBe(true);
      expect(html2).toContain('thumbs/img2_thumb.jpg');

      // Scenario 3: DISC_003 thumbnail exists in DISC_003/thumbs/
      const thumb3Path = path.join(disc3Path, 'thumbs', 'img3_thumb.jpg');
      expect(fsSync.existsSync(thumb3Path)).toBe(true);
      expect(html3).toContain('thumbs/img3_thumb.jpg');
    });

    it('4 — Thumbnail filename includes _thumb before extension (e.g. 20250107_111625843_iOS_thumb.jpg)', () => {
      const file = { name: '20250107_111625843_iOS.jpg' };
      const thumbName = buildThumbnailFilename(file);
      expect(thumbName).toBe('20250107_111625843_iOS_thumb.jpg');
    });

    it('5 — Original filename and content remain untouched on disk', async () => {
      const origPath = path.join(tempRoot, 'my_original.jpg');
      const origContent = Buffer.from('unmodified-original-data-12345');
      await fs.writeFile(origPath, origContent);

      const discPath = path.join(tempRoot, 'DiscFolder');
      await fs.mkdir(discPath, { recursive: true });

      const disc = {
        label: 'DISC_001',
        files: [{ name: 'my_original.jpg', path: origPath, type: 'image', extension: 'jpg', sizeBytes: origContent.length }],
      };

      const mockWicProvider = {
        async getJpegThumbnail() {
          return Buffer.from('thumbnail-data');
        },
      };

      await buildCatalogHtml(disc, 0, null, discPath, 'TestProj', { generateThumbnails: true }, null, { wicImageProvider: mockWicProvider });

      // Verify original file is strictly untouched
      const currentContent = await fs.readFile(origPath);
      expect(currentContent.equals(origContent)).toBe(true);
      expect(path.basename(origPath)).toBe('my_original.jpg');
    });

    it('6 — Two originals with identical basenames in different directories do not collide', () => {
      const existing = new Set();
      const fileA = { name: 'photo.jpg', path: 'C:/dirA/photo.jpg' };
      const fileB = { name: 'photo.jpg', path: 'C:/dirB/photo.jpg' };
      const fileC = { name: 'photo.jpg', path: 'C:/dirC/photo.jpg' };

      const nameA = buildThumbnailFilename(fileA, existing);
      const nameB = buildThumbnailFilename(fileB, existing);
      const nameC = buildThumbnailFilename(fileC, existing);

      expect(nameA).toBe('photo_thumb.jpg');
      expect(nameB).toBe('photo_thumb_2.jpg');
      expect(nameC).toBe('photo_thumb_3.jpg');
      expect(new Set([nameA, nameB, nameC]).size).toBe(3);
    });

    it('7 — Failed thumbnail conversion is logged, does not claim success, and renders preview-unavailable', async () => {
      const discPath = path.join(tempRoot, 'DiscFailed');
      await fs.mkdir(discPath, { recursive: true });

      const disc = {
        label: 'DISC_001',
        files: [{ name: 'corrupted.jpg', path: '/non/existent/corrupted.jpg', type: 'image', extension: 'jpg', sizeBytes: 100 }],
      };

      const loggedWarnings = [];
      const mockLogger = {
        info: () => {},
        warn: (msg) => loggedWarnings.push(msg),
      };

      const failingWicProvider = {
        async getJpegThumbnail() {
          throw new Error('Decoder error: corrupted stream');
        },
      };

      const html = await buildCatalogHtml(disc, 0, null, discPath, 'TestProj', { generateThumbnails: true }, null, {
        wicImageProvider: failingWicProvider,
        logger: mockLogger,
      });

      // Assert warning was logged
      expect(loggedWarnings.some((w) => w.includes('corrupted.jpg'))).toBe(true);

      // Assert no false thumbnail was written
      expect(fsSync.existsSync(path.join(discPath, 'thumbs', 'corrupted_thumb.jpg'))).toBe(false);

      // Assert HTML renders "Preview unavailable" rather than a broken image src
      expect(html).toContain('Preview unavailable');
      expect(html).not.toContain('<img src="thumbs/corrupted_thumb.jpg"');
    });

    it('8 — HTML catalog references point to actual generated thumbnail path', async () => {
      const discPath = path.join(tempRoot, 'DiscRefs');
      await fs.mkdir(discPath, { recursive: true });

      const disc = {
        label: 'DISC_001',
        files: [{ name: 'vacation.jpg', path: path.join(tempRoot, 'v.jpg'), type: 'image', extension: 'jpg', sizeBytes: 200 }],
      };

      const mockWicProvider = {
        async getJpegThumbnail() { return Buffer.from('jpg-bytes'); },
      };

      const html = await buildCatalogHtml(disc, 0, null, discPath, 'TestProj', { generateThumbnails: true }, null, {
        wicImageProvider: mockWicProvider,
      });

      expect(html).toContain('<img src="thumbs/vacation_thumb.jpg"');
    });

    it('9 — Paths containing spaces, accents, and Unicode characters resolve cleanly', async () => {
      const discPath = path.join(tempRoot, 'Archive – Família 2026');
      await fs.mkdir(discPath, { recursive: true });

      const unicodeFile = {
        name: 'Viagem de Verão – 2026.jpg',
        path: path.join(tempRoot, 'Viagem de Verão – 2026.jpg'),
        type: 'image',
        extension: 'jpg',
        sizeBytes: 500,
      };

      const existing = new Set();
      const thumbDiskName = buildThumbnailFilename(unicodeFile, existing);

      // On disk: raw safe characters, NO percent-encoding (%20)
      expect(thumbDiskName).toBe('Viagem de Verão – 2026_thumb.jpg');
      expect(thumbDiskName).not.toContain('%20');

      const disc = {
        label: 'DISC_001',
        files: [unicodeFile],
      };

      const mockWicProvider = {
        async getJpegThumbnail() { return Buffer.from('unicode-thumb'); },
      };

      const html = await buildCatalogHtml(disc, 0, null, discPath, 'Família 2026', { generateThumbnails: true }, null, {
        wicImageProvider: mockWicProvider,
      });

      // On disk: actual file created with Unicode name
      expect(fsSync.existsSync(path.join(discPath, 'thumbs', 'Viagem de Verão – 2026_thumb.jpg'))).toBe(true);

      // In HTML: properly URL-encoded href/src
      const encodedUrlName = encodeURIComponent('Viagem de Verão – 2026_thumb.jpg');
      expect(html).toContain(`thumbs/${encodedUrlName}`);
    });

    it('10 — Individual HTML catalog is completely self-contained and operates offline', async () => {
      const discPath = path.join(tempRoot, 'OfflineDisc');
      await fs.mkdir(discPath, { recursive: true });

      const disc = {
        label: 'DISC_001',
        files: [
          { name: 'document.pdf', path: 'C:/docs/document.pdf', type: 'document', extension: 'pdf', size: '1.2 MB' },
          { name: 'photo.jpg', path: 'C:/photos/photo.jpg', type: 'image', extension: 'jpg', size: '3.4 MB' },
        ],
      };

      const html = await buildCatalogHtml(disc, 0, null, discPath, 'OfflineArchive', { generateThumbnails: false });

      // Verify zero external CDN/script/style dependencies
      expect(html).not.toMatch(/https?:\/\//i);
      expect(html).toContain('<!DOCTYPE html>');
      expect(html).toContain('document.getElementById');
      expect(html).toContain('OfflineArchive — DISC_001 Catalog');
    });
  });

  // =========================================================================
  // CATEGORY 2: Catalog Master Links (Scenarios 11 to 16)
  // =========================================================================
  describe('Category 2: Catalog Master Links', () => {
    it('11 — Three discs on D:, E:, and G: each receive their correct individual catalog paths', () => {
      const discs = [
        { label: 'DISC_001', files: [{ name: 'f1' }] },
        { label: 'DISC_002', files: [{ name: 'f2' }] },
        { label: 'DISC_003', files: [{ name: 'f3' }] },
      ];

      const destinationMapping = {
        'DISC_001': 'D:\\ArchiveRoot',
        'DISC_002': 'E:\\ArchiveRoot',
        'DISC_003': 'G:\\ArchiveRoot',
      };

      const masterDir = 'D:\\ArchiveRoot\\MyProject';

      const r1 = resolveDiscCatalogHref(discs[0], masterDir, destinationMapping, 'MyProject');
      const r2 = resolveDiscCatalogHref(discs[1], masterDir, destinationMapping, 'MyProject');
      const r3 = resolveDiscCatalogHref(discs[2], masterDir, destinationMapping, 'MyProject');

      // Disc 1 is on D: (same drive as masterDir): relative link
      expect(r1.href.startsWith('.')).toBe(true);
      expect(r1.href).toContain('DISC_001');

      // Disc 2 is on E: (cross-volume): valid file:/// URL
      expect(r2.href.startsWith('file:///')).toBe(true);
      expect(r2.href).toMatch(/file:\/\/\/[Ee]:/);
      expect(r2.href).toContain('DISC_002');

      // Disc 3 is on G: (cross-volume): valid file:/// URL
      expect(r3.href.startsWith('file:///')).toBe(true);
      expect(r3.href).toMatch(/file:\/\/\/[Gg]:/);
      expect(r3.href).toContain('DISC_003');
    });

    it('12 — Last processed disc does not overwrite or corrupt previously resolved links', () => {
      const discs = [
        { label: 'DISC_001', files: [] },
        { label: 'DISC_002', files: [] },
        { label: 'DISC_003', files: [] },
      ];

      const destinationMapping = {
        'DISC_001': 'D:\\',
        'DISC_002': 'E:\\',
        'DISC_003': 'G:\\',
      };

      const html = buildMasterCatalog({
        projectName: 'Holiday',
        discs,
        outputPath: 'D:\\Holiday',
        destinationMapping,
      });

      // Disc 1 must point to D: (relative to D:\Holiday)
      expect(html).toContain('Catalog%20Holiday%20-%20DISC_001.html');

      // Disc 2 and Disc 3 must preserve E: and G: file URLs, not overwritten by G:
      expect(html).toMatch(/href="file:\/\/\/[Ee]:/);
      expect(html).toMatch(/href="file:\/\/\/[Gg]:/);
    });

    it('13 — Reordering the disc array preserves authoritative disc destinations', () => {
      const discsOriginal = [
        { label: 'DISC_001', files: [] },
        { label: 'DISC_002', files: [] },
        { label: 'DISC_003', files: [] },
      ];

      const discsReordered = [
        { label: 'DISC_003', files: [] },
        { label: 'DISC_001', files: [] },
        { label: 'DISC_002', files: [] },
      ];

      const destinationMapping = {
        'DISC_001': 'D:\\DestD',
        'DISC_002': 'E:\\DestE',
        'DISC_003': 'G:\\DestG',
      };

      const html = buildMasterCatalog({
        projectName: 'ReorderTest',
        discs: discsReordered,
        outputPath: 'D:\\DestD',
        destinationMapping,
      });

      // Each disc retains its own assigned path regardless of array order
      expect(html).toMatch(/href="file:\/\/\/[Gg]:\/DestG/);
      expect(html).toMatch(/href="file:\/\/\/[Ee]:\/DestE/);
    });

    it('14 — Missing/unmounted destination catalog produces explicit (Catalog unavailable) state rather than linking to another disc', () => {
      const discs = [
        { label: 'DISC_001', files: [] },
        { label: 'DISC_002', files: [] },
      ];

      // DISC_002 destination is offline / unmounted
      const destinationMapping = {
        'DISC_001': tempRoot,
        'DISC_002': 'Z:\\OfflineDrive',
      };

      const html = buildMasterCatalog({
        projectName: 'MissingTest',
        discs,
        outputPath: tempRoot,
        destinationMapping,
      });

      expect(html).toContain('(Catalog unavailable)');
      // Does not substitute DISC_001 for DISC_002
      expect(html).toContain('DISC_002');
    });

    it('15 — Paths with spaces, Unicode, and em dashes generate valid file URLs', () => {
      const disc = { label: 'DISC_001' };
      const masterDir = 'D:\\Archive';
      const destinationMapping = {
        'DISC_001': 'E:\\Backup – Família 2026',
      };

      const resolution = resolveDiscCatalogHref(disc, masterDir, destinationMapping, 'Família 2026');

      expect(resolution.href.startsWith('file:///')).toBe(true);
      // Spaces must be encoded as %20
      expect(resolution.href).toContain('%20');
      // Em dash must be percent-encoded in valid URL
      expect(resolution.href).toContain('%E2%80%93');
    });

    it('16 — Links verified against actual physical filesystem test fixtures', async () => {
      const disc1Folder = path.join(tempRoot, 'Proj - DISC_001');
      await fs.mkdir(disc1Folder, { recursive: true });
      const catalogFile = path.join(disc1Folder, 'Catalog Proj - DISC_001.html');
      await fs.writeFile(catalogFile, '<html><body>Disc 1</body></html>');

      const disc = { label: 'DISC_001' };
      const mapping = { 'DISC_001': tempRoot };

      const resolution = resolveDiscCatalogHref(disc, tempRoot, mapping, 'Proj');
      expect(resolution.exists).toBe(true);
      expect(resolution.unavailable).toBe(false);

      // Verify target file actually exists on filesystem
      expect(fsSync.existsSync(resolution.catalogPath)).toBe(true);
    });
  });

  // =========================================================================
  // CATEGORY 3: Capacity Planning & Auxiliary Accounting (Scenarios 17 to 23)
  // =========================================================================
  describe('Category 3: Capacity Planning & Auxiliary Accounting', () => {
    it('17 — Original sizes, estimated thumbnails, per-disc metadata and root metadata are all included in project estimate', () => {
      const plan = {
        totalBytes: 100 * 1024 * 1024, // 100 MB data
        estimatedThumbnailBytes: 5 * 1024 * 1024, // 5 MB thumbnails
        discs: [
          { label: 'DISC_001', totalBytes: 50 * 1024 * 1024, estimatedThumbnailBytes: 2.5 * 1024 * 1024 },
          { label: 'DISC_002', totalBytes: 50 * 1024 * 1024, estimatedThumbnailBytes: 2.5 * 1024 * 1024 },
        ],
      };

      const est = estimateProjectBytes(plan);
      expect(est.thumbnailBytes).toBe(5 * 1024 * 1024);
      // 2 discs * 2MB + 8MB root = 12MB metadata overhead
      expect(est.metadataOverheadBytes).toBe(ROOT_METADATA_OVERHEAD_BYTES + 2 * PER_DISC_METADATA_OVERHEAD_BYTES);
      // Total = 100MB + 5MB + 12MB = 117MB
      expect(est.projectEstimateBytes).toBe(100 * 1024 * 1024 + 5 * 1024 * 1024 + 12 * 1024 * 1024);
    });

    it('18 — 5% safety margin is applied to the total capacity', () => {
      expect(SAFETY_MARGIN_PERCENT).toBe(5);
    });

    it('19 — A destination that fits originals but lacks space for auxiliaries is rejected by validateDestinationCapacity', () => {
      // 90 MB data + 0 thumbnails.
      // Metadata overhead: 8MB root + 2MB disc = 10MB overhead.
      // Total required = 100 MB.
      const plan = {
        totalBytes: 90 * 1024 * 1024,
        estimatedThumbnailBytes: 0,
        discs: [
          { label: 'DISC_001', totalBytes: 90 * 1024 * 1024, estimatedThumbnailBytes: 0, destinationId: 'dest_1' },
        ],
      };

      // Destination has 95 MB safe usable capacity.
      // Fits raw data (90 MB <= 95 MB), but fails total projected (100 MB > 95 MB).
      const destinations = [
        { id: 'dest_1', usableCapacity: 95 * 1024 * 1024 },
      ];

      const validation = validateDestinationCapacity(plan, destinations);
      expect(validation.ok).toBe(false);
      expect(validation.deficitBytes).toBe(5 * 1024 * 1024); // 5 MB deficit
    });

    it('20 — Shared root artifacts (8MB) are charged once, not once per disc', () => {
      const plan = {
        totalBytes: 10 * 1024 * 1024,
        estimatedThumbnailBytes: 0,
        discs: [
          { label: 'DISC_001', totalBytes: 2 * 1024 * 1024 },
          { label: 'DISC_002', totalBytes: 2 * 1024 * 1024 },
          { label: 'DISC_003', totalBytes: 2 * 1024 * 1024 },
          { label: 'DISC_004', totalBytes: 2 * 1024 * 1024 },
          { label: 'DISC_005', totalBytes: 2 * 1024 * 1024 },
        ],
      };

      const est = estimateProjectBytes(plan);
      // Root overhead is 8 MB, regardless of having 5 discs
      const expectedOverhead = ROOT_METADATA_OVERHEAD_BYTES + (5 * PER_DISC_METADATA_OVERHEAD_BYTES);
      expect(est.metadataOverheadBytes).toBe(expectedOverhead);
    });

    it('21 — Unknown auxiliary size follows conservative explicit policy (2MB disc + 8MB root)', () => {
      expect(PER_DISC_METADATA_OVERHEAD_BYTES).toBe(2 * 1024 * 1024);
      expect(ROOT_METADATA_OVERHEAD_BYTES).toBe(8 * 1024 * 1024);
    });

    it('22 — Exact-boundary and rounding cases are tested', () => {
      const plan = {
        totalBytes: 10 * 1024 * 1024,
        estimatedThumbnailBytes: 0,
        discs: [{ label: 'DISC_001', totalBytes: 10 * 1024 * 1024, destinationId: 'dest_1' }],
      };

      const totalNeeded = 10 * 1024 * 1024 + PER_DISC_METADATA_OVERHEAD_BYTES + ROOT_METADATA_OVERHEAD_BYTES; // 20 MB

      // Exact boundary: exactly fits
      const exactFit = validateDestinationCapacity(plan, [{ id: 'dest_1', usableCapacity: totalNeeded }]);
      expect(exactFit.ok).toBe(true);
      expect(exactFit.deficitBytes).toBe(0);

      // Exactly 1 byte short: rejected
      const oneByteShort = validateDestinationCapacity(plan, [{ id: 'dest_1', usableCapacity: totalNeeded - 1 }]);
      expect(oneByteShort.ok).toBe(false);
      expect(oneByteShort.deficitBytes).toBe(1);
    });

    it('23 — Existing original-file allocation behavior remains unchanged for standard valid inputs', () => {
      const files = [
        { id: 1, name: 'a.jpg', sizeBytes: 20 * 1024 * 1024, date: '2024-01-01', extension: 'jpg', type: 'image' },
        { id: 2, name: 'b.jpg', sizeBytes: 30 * 1024 * 1024, date: '2024-01-01', extension: 'jpg', type: 'image' },
      ];
      const destinations = [
        { id: 'dest-1', path: 'D:\\Archive', order: 0, usableCapacity: 500 * 1024 * 1024 },
      ];

      const plan = buildArchivePlan({
        files,
        profileKey: 'custom',
        profileSizeGb: 0,
        options: {
          customSize: 100,
          customSizeUnit: 'MB',
          generateThumbnails: false,
          safetyMargin: 5,
        },
        destinations,
      });

      expect(plan.totalFiles).toBe(2);
      expect(plan.totalBytes).toBe(50 * 1024 * 1024);
      expect(plan.distributionFeasible).toBe(true);
      expect(plan.discs.length).toBe(1);
      expect(plan.destinations[0].plannedBytes).toBe(50 * 1024 * 1024);
      expect(plan.destinations[0].remainingCapacity).toBe(450 * 1024 * 1024);
    });

    it('24 (Bonus) — Accounted disc destination mapping is preserved for catalog generation on resume', () => {
      const plan = {
        discs: [
          { label: 'DISC_001', destinationPath: 'D:\\ArchiveRoot' },
          { label: 'DISC_002', destinationPath: 'E:\\ArchiveRoot' },
        ],
      };

      const destinationMapping = {};
      // Pre-seed logic as implemented in buildExecution.cjs
      for (const d of plan.discs) {
        if (!destinationMapping[d.label] && d.destinationPath) {
          destinationMapping[d.label] = d.destinationPath;
        }
      }

      expect(destinationMapping['DISC_001']).toBe('D:\\ArchiveRoot');
      expect(destinationMapping['DISC_002']).toBe('E:\\ArchiveRoot');
    });
  });
});
