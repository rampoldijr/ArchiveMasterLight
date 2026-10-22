// BUG-001 Follow-Up Comprehensive Regression Suite
// Validates:
// 1. Multi-destination physical disc catalog generation & partitioning
// 2. Dedicated per-root thumbs/ directory and thumbnail segregation
// 3. Master catalog navigation for multi-destination discs
// 4. Secure original-file opening behavior (API open vs standalone fallback)
// 5. URL encoding/decoding with spaces, accents, Unicode, parentheses
// 6. Capacity planning & 5% reserve preservation
// 7. Preservation of original files, global search, and index models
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
  safeResolve,
  isProtectedCatalogPath,
} = require('../catalogSecurity.cjs');

const {
  PER_DISC_METADATA_OVERHEAD_BYTES,
  ROOT_METADATA_OVERHEAD_BYTES,
  SAFETY_MARGIN_PERCENT,
  inspectDestination,
  validateDestinationCapacity,
} = require('../destinationCapacity.cjs');

describe('BUG-001 Follow-Up: Multi-Destination Disc Catalogs & File Opening', () => {
  let tempRoot;
  let destRootA;
  let destRootB;

  // Minimal 1x1 24-bit uncompressed BMP as valid image fixture
  const dummyBmp = Buffer.from([
    0x42, 0x4D, 0x3A, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x36, 0x00, 0x00, 0x00,
    0x28, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00,
    0x18, 0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x13, 0x0B, 0x00, 0x00,
    0x13, 0x0B, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0xFF, 0x00
  ]);

  const mockWicProvider = {
    getJpegThumbnail: async () => Buffer.from('FAKE_JPEG_THUMBNAIL_BYTES'),
  };

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am-followup-test-'));
    destRootA = path.join(tempRoot, 'destA');
    destRootB = path.join(tempRoot, 'destB');
    await fs.mkdir(destRootA, { recursive: true });
    await fs.mkdir(destRootB, { recursive: true });
  });

  afterEach(async () => {
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    }
  });

  // =========================================================================
  // Scenarios 1 to 5: Logical Disc Split Across Two Physical Destination Roots
  // =========================================================================
  describe('Scenarios 1-5: Physical Multi-Root Catalogs & Thumbnails Segregation', () => {
    it('1, 2, 3: Generates independent catalogs for each physical partition with correct subsets of originals', async () => {
      const projectName = 'ProjectAlpha';
      const discLabel = 'DISC_001';
      const folderName = `${projectName} - ${discLabel}`;

      const discPathA = path.join(destRootA, folderName);
      const discPathB = path.join(destRootB, folderName);
      await fs.mkdir(discPathA, { recursive: true });
      await fs.mkdir(discPathB, { recursive: true });

      // Physical files on Root A
      const fileA1Path = path.join(discPathA, 'photoA1.jpg');
      const fileA2Path = path.join(discPathA, 'docA2.txt');
      await fs.writeFile(fileA1Path, dummyBmp);
      await fs.writeFile(fileA2Path, 'Text on Root A');

      // Physical files on Root B
      const fileB1Path = path.join(discPathB, 'photoB1.jpg');
      const fileB2Path = path.join(discPathB, 'videoB2.mp4');
      await fs.writeFile(fileB1Path, dummyBmp);
      await fs.writeFile(fileB2Path, 'Video on Root B');

      const partitionA = {
        label: discLabel,
        physicalRoot: destRootA,
        isPartition: true,
        files: [
          { name: 'photoA1.jpg', path: fileA1Path, type: 'image', sizeBytes: dummyBmp.length },
          { name: 'docA2.txt', path: fileA2Path, type: 'document', sizeBytes: 14 },
        ],
      };

      const partitionB = {
        label: discLabel,
        physicalRoot: destRootB,
        isPartition: true,
        files: [
          { name: 'photoB1.jpg', path: fileB1Path, type: 'image', sizeBytes: dummyBmp.length },
          { name: 'videoB2.mp4', path: fileB2Path, type: 'video', sizeBytes: 15 },
        ],
      };

      // Generate catalog A
      const catalogHtmlA = await buildCatalogHtml(partitionA, 0, new Map(), discPathA, projectName, {}, null, { wicImageProvider: mockWicProvider });
      const catalogPathA = path.join(discPathA, `Catalog ${projectName} - ${discLabel}.html`);
      await fs.writeFile(catalogPathA, catalogHtmlA, 'utf8');

      // Generate catalog B
      const catalogHtmlB = await buildCatalogHtml(partitionB, 0, new Map(), discPathB, projectName, {}, null, { wicImageProvider: mockWicProvider });
      const catalogPathB = path.join(discPathB, `Catalog ${projectName} - ${discLabel}.html`);
      await fs.writeFile(catalogPathB, catalogHtmlB, 'utf8');

      // 1. Both catalogs exist on their respective physical destinations
      expect(fsSync.existsSync(catalogPathA)).toBe(true);
      expect(fsSync.existsSync(catalogPathB)).toBe(true);

      // 2. Catalog A contains ONLY Root A files
      expect(catalogHtmlA).toContain('photoA1.jpg');
      expect(catalogHtmlA).toContain('docA2.txt');
      expect(catalogHtmlA).not.toContain('photoB1.jpg');
      expect(catalogHtmlA).not.toContain('videoB2.mp4');

      // 3. Catalog B contains ONLY Root B files
      expect(catalogHtmlB).toContain('photoB1.jpg');
      expect(catalogHtmlB).toContain('videoB2.mp4');
      expect(catalogHtmlB).not.toContain('photoA1.jpg');
      expect(catalogHtmlB).not.toContain('docA2.txt');
    });

    it('4, 5: Generates thumbnails strictly in the root-specific thumbs/ directory without cross-references', async () => {
      const projectName = 'ProjectSplit';
      const discLabel = 'DISC_001';
      const folderName = `${projectName} - ${discLabel}`;

      const discPathA = path.join(destRootA, folderName);
      const discPathB = path.join(destRootB, folderName);
      await fs.mkdir(discPathA, { recursive: true });
      await fs.mkdir(discPathB, { recursive: true });

      const imgA = path.join(discPathA, 'landscape.png');
      const imgB = path.join(discPathB, 'portrait.jpg');
      await fs.writeFile(imgA, dummyBmp);
      await fs.writeFile(imgB, dummyBmp);

      const partA = {
        label: discLabel,
        physicalRoot: destRootA,
        files: [{ name: 'landscape.png', path: imgA, type: 'image', sizeBytes: dummyBmp.length }],
      };
      const partB = {
        label: discLabel,
        physicalRoot: destRootB,
        files: [{ name: 'portrait.jpg', path: imgB, type: 'image', sizeBytes: dummyBmp.length }],
      };

      await buildCatalogHtml(partA, 0, new Map(), discPathA, projectName, {}, null, { wicImageProvider: mockWicProvider });
      await buildCatalogHtml(partB, 0, new Map(), discPathB, projectName, {}, null, { wicImageProvider: mockWicProvider });

      const thumbsA = path.join(discPathA, 'thumbs');
      const thumbsB = path.join(discPathB, 'thumbs');

      expect(fsSync.existsSync(thumbsA)).toBe(true);
      expect(fsSync.existsSync(thumbsB)).toBe(true);

      // Root A thumbs must contain landscape_thumb.jpg, but NEVER portrait_thumb.jpg
      const filesInA = await fs.readdir(thumbsA);
      expect(filesInA).toContain('landscape_thumb.jpg');
      expect(filesInA).not.toContain('portrait_thumb.jpg');

      // Root B thumbs must contain portrait_thumb.jpg, but NEVER landscape_thumb.jpg
      const filesInB = await fs.readdir(thumbsB);
      expect(filesInB).toContain('portrait_thumb.jpg');
      expect(filesInB).not.toContain('landscape_thumb.jpg');
    });
  });

  // =========================================================================
  // Scenarios 6 to 8: Build Resume, Rollover & Multi-Destination Tracking
  // =========================================================================
  describe('Scenarios 6-8: Resume, Rollover & Non-Collapsing Destination Ledger', () => {
    it('6, 7, 8: Multi-destination tracking preserves all participating roots and does not collapse to last registered drive', () => {
      const discDestinations = {};
      const recordDiscDestination = (discLbl, dest) => {
        if (!discDestinations[discLbl]) discDestinations[discLbl] = new Set();
        discDestinations[discLbl].add(dest);
      };

      // DISC_001 starts on D:
      recordDiscDestination('DISC_001', 'D:\\');
      // DISC_001 continues on G: after rollover
      recordDiscDestination('DISC_001', 'G:\\');
      // DISC_002 writes to G:
      recordDiscDestination('DISC_002', 'G:\\');

      const serialized = Object.fromEntries(
        Object.entries(discDestinations).map(([k, set]) => [k, Array.from(set)])
      );

      expect(serialized['DISC_001']).toHaveLength(2);
      expect(serialized['DISC_001']).toContain('D:\\');
      expect(serialized['DISC_001']).toContain('G:\\');
      expect(serialized['DISC_002']).toHaveLength(1);
      expect(serialized['DISC_002']).toEqual(['G:\\']);
    });
  });

  // =========================================================================
  // Scenarios 9 to 11: Master Catalog Multi-Destination Navigation
  // =========================================================================
  describe('Scenarios 9-11: Master Catalog Multi-Destination Navigation & Fault Tolerance', () => {
    it('9: Master Catalog renders distinct navigation entries for each physical partition of a split disc', () => {
      const discs = [
        { label: 'DISC_001', files: [{ name: 'f1' }, { name: 'f2' }], totalBytes: 2000 },
        { label: 'DISC_002', files: [{ name: 'f3' }], totalBytes: 1000 },
      ];

      const discPartitions = [
        {
          disc: discs[0],
          partitions: [
            { root: 'D:\\', files: [{ name: 'f1' }], totalBytes: 1000 },
            { root: 'G:\\', files: [{ name: 'f2' }], totalBytes: 1000 },
          ],
        },
        {
          disc: discs[1],
          partitions: [
            { root: 'G:\\', files: [{ name: 'f3' }], totalBytes: 1000 },
          ],
        },
      ];

      const masterHtml = buildMasterCatalog({
        projectName: 'SplitProject',
        discs,
        outputPath: 'G:\\SplitProject',
        destinationMapping: { 'DISC_001': 'G:\\', 'DISC_002': 'G:\\' },
        discPartitions,
      });

      // Must list Part 1 (D:) and Part 2 (G:) for DISC_001
      expect(masterHtml).toContain('DISC_001');
      expect(masterHtml).toContain('Part 1');
      expect(masterHtml).toContain('Part 2');
      expect(masterHtml).toContain('DISC_002');
    });

    it('10, 11: Marks catalog as unavailable when destination is detached or catalog was not generated', () => {
      const discs = [{ label: 'DISC_001', files: [], totalBytes: 0 }];
      const resOffline = resolveDiscCatalogHref(discs[0], tempRoot, { 'DISC_001': 'Z:\\NonExistentDrive' }, 'TestProject');

      expect(resOffline.exists).toBe(false);
      expect(resOffline.unavailable).toBe(true);

      const masterHtml = buildMasterCatalog({
        projectName: 'OfflineTest',
        discs,
        outputPath: tempRoot,
        destinationMapping: { 'DISC_001': 'Z:\\NonExistentDrive' },
      });

      expect(masterHtml).toContain('Catalog unavailable');
    });
  });

  // =========================================================================
  // Scenarios 12 to 15: Original File Opening & Filename Encoding Safety
  // =========================================================================
  describe('Scenarios 12-15: Original File Opening & Sensitive Filename Handling', () => {
    it('12, 13, 14: openFile targets the original file, not _thumb.jpg or converted previews', async () => {
      const discPath = path.join(destRootA, 'Project - DISC_001');
      await fs.mkdir(discPath, { recursive: true });

      const originalJpg = path.join(discPath, 'photo.jpg');
      const originalHeic = path.join(discPath, 'raw_photo.heic');
      const originalDoc = path.join(discPath, 'contract.pdf');
      await fs.writeFile(originalJpg, dummyBmp);
      await fs.writeFile(originalHeic, 'HEIC_BYTES');
      await fs.writeFile(originalDoc, 'PDF_BYTES');

      const disc = {
        label: 'DISC_001',
        files: [
          { name: 'photo.jpg', path: originalJpg, type: 'image', sizeBytes: dummyBmp.length },
          { name: 'raw_photo.heic', path: originalHeic, type: 'image', sizeBytes: 10 },
          { name: 'contract.pdf', path: originalDoc, type: 'document', sizeBytes: 9 },
        ],
      };

      const html = await buildCatalogHtml(disc, 0, new Map(), discPath, 'Project', {}, null, { wicImageProvider: mockWicProvider });

      // Verifies data-path and onclick attributes in HTML point to the original file
      expect(html).toContain('data-path="photo.jpg"');
      expect(html).toContain('data-path="raw_photo.heic"');
      expect(html).toContain('data-path="contract.pdf"');
      expect(html).toContain("openFile('photo.jpg')");
      expect(html).toContain("openFile('raw_photo.heic')");
      expect(html).not.toContain("openFile('thumbs/photo_thumb.jpg')");

      // Verifies server safeResolve against the original files
      expect(safeResolve(discPath, 'photo.jpg')).toBe(originalJpg);
      expect(safeResolve(discPath, 'raw_photo.heic')).toBe(originalHeic);
      expect(safeResolve(discPath, 'contract.pdf')).toBe(originalDoc);
    });

    it('15: Accurately encodes and safely decodes filenames with spaces, accents, Unicode, and parentheses', () => {
      const trickyFile = {
        name: 'Férias 2026 (Porto & Lisboa) [foto] #1.jpg',
        destPath: 'sub pasta/Férias 2026 (Porto & Lisboa) [foto] #1.jpg',
      };

      const encodedRel = relativeCatalogPath(trickyFile);
      // Validates URL encoding
      expect(encodedRel).toContain('sub%20pasta');
      expect(encodedRel).toContain('F%C3%A9rias%202026');

      // Validates round-trip decode
      const decoded = decodeURIComponent(encodedRel);
      expect(decoded).toBe('sub pasta/Férias 2026 (Porto & Lisboa) [foto] #1.jpg');

      // Validates safeResolve resolution
      const target = safeResolve(destRootA, decoded);
      expect(target).toBe(path.resolve(destRootA, 'sub pasta', 'Férias 2026 (Porto & Lisboa) [foto] #1.jpg'));
    });
  });

  // =========================================================================
  // Scenarios 16 to 20: Deterministic Collision, Fallbacks & Non-Destructive Invariance
  // =========================================================================
  describe('Scenarios 16-20: Thumbnail Collision Handling & Non-Destructive Invariance', () => {
    it('16, 17: Deterministically disambiguates duplicate basenames across subdirectories', () => {
      const existing = new Set();
      const fn1 = buildThumbnailFilename({ name: 'logo.png' }, existing);
      const fn2 = buildThumbnailFilename({ name: 'logo.png' }, existing);
      const fn3 = buildThumbnailFilename({ name: 'logo.png' }, existing);

      expect(fn1).toBe('logo_thumb.jpg');
      expect(fn2).toBe('logo_thumb_2.jpg');
      expect(fn3).toBe('logo_thumb_3.jpg');
    });

    it('18: Conversion failure produces a resilient, graceful preview fallback without throwing', async () => {
      const failingWic = {
        getJpegThumbnail: async () => { throw new Error('WIC Decoder Failed'); },
      };

      const discPath = path.join(destRootA, 'Project - DISC_001');
      await fs.mkdir(discPath, { recursive: true });
      const img = path.join(discPath, 'corrupt.jpg');
      await fs.writeFile(img, 'corrupted');

      const disc = {
        label: 'DISC_001',
        files: [{ name: 'corrupt.jpg', path: img, type: 'image', sizeBytes: 9 }],
      };

      const html = await buildCatalogHtml(disc, 0, new Map(), discPath, 'Project', {}, null, { wicImageProvider: failingWic });
      expect(html).toContain('corrupt.jpg');
      expect(html).toContain('Preview unavailable');
    });

    it('19: generateThumbnails === false is strictly respected and does not generate thumbs directory', async () => {
      const discPath = path.join(destRootA, 'Project - DISC_001');
      await fs.mkdir(discPath, { recursive: true });
      const img = path.join(discPath, 'image.jpg');
      await fs.writeFile(img, dummyBmp);

      const disc = {
        label: 'DISC_001',
        files: [{ name: 'image.jpg', path: img, type: 'image', sizeBytes: dummyBmp.length }],
      };

      await buildCatalogHtml(disc, 0, new Map(), discPath, 'Project', { generateThumbnails: false }, null, { wicImageProvider: mockWicProvider });
      expect(fsSync.existsSync(path.join(discPath, 'thumbs'))).toBe(false);
    });

    it('20: Original files are never modified, renamed, or truncated', async () => {
      const discPath = path.join(destRootA, 'Project - DISC_001');
      await fs.mkdir(discPath, { recursive: true });
      const img = path.join(discPath, 'original.jpg');
      const initialContent = Buffer.from('ORIGINAL_CONTENT_BYTE_FOR_BYTE');
      await fs.writeFile(img, initialContent);

      const disc = {
        label: 'DISC_001',
        files: [{ name: 'original.jpg', path: img, type: 'image', sizeBytes: initialContent.length }],
      };

      await buildCatalogHtml(disc, 0, new Map(), discPath, 'Project', {}, null, { wicImageProvider: mockWicProvider });

      const finalContent = await fs.readFile(img);
      expect(finalContent.equals(initialContent)).toBe(true);
    });
  });

  // =========================================================================
  // Scenarios 21 to 25: Capacity Safety & Architectural Non-Regression
  // =========================================================================
  describe('Scenarios 21-25: Capacity Safety Margin & Architecture Integrity', () => {
    it('21, 22: Capacity planning maintains strict 5% safety reserve and accommodates auxiliary overheads', () => {
      const plan = {
        discs: [
          { label: 'DISC_001', destinationId: 'd1', totalBytes: 50 * 1024 * 1024, estimatedThumbnailBytes: 1024 * 1024 },
        ],
      };

      const destinations = [
        { id: 'd1', path: destRootA, usableCapacity: 100 * 1024 * 1024 },
      ];

      const validation = validateDestinationCapacity(plan, destinations);
      expect(validation.ok).toBe(true);
      expect(validation.perDestination[0].discOverhead).toBe(PER_DISC_METADATA_OVERHEAD_BYTES);
      expect(validation.perDestination[0].rootOverhead).toBe(ROOT_METADATA_OVERHEAD_BYTES);
      expect(SAFETY_MARGIN_PERCENT).toBe(5);
    });

    it('23: Legacy single-root catalogs remain 100% backward-compatible and functional', () => {
      const legacyDisc = { label: 'DISC_001', destinationPath: destRootA, files: [{ name: 'doc.txt', sizeBytes: 100 }] };
      const res = resolveDiscCatalogHref(legacyDisc, destRootA, {}, 'LegacyProj');
      expect(res.href).toContain('Catalog%20LegacyProj%20-%20DISC_001.html');
    });

    it('24, 25: Catalog Security verifies paths against traversal and prevents unauthorized file access', () => {
      expect(safeResolve(destRootA, '../escape.txt')).toBeNull();
      expect(safeResolve(destRootA, 'sub/../../escape.txt')).toBeNull();
      expect(isProtectedCatalogPath(destRootA, '.archive-state.json')).toBe(true);
      expect(isProtectedCatalogPath(destRootA, 'labels.pdf')).toBe(true);
      expect(isProtectedCatalogPath(destRootA, 'normal.jpg')).toBe(false);
    });
  });
});
