'use strict';

const path = require('path');
const fsSync = require('fs');
const os = require('os');
const crypto = require('crypto');
const securityPolicy = require('../securityPolicy.cjs');
const { safeResolve, isProtectedCatalogPath, isCatalogInfrastructureName } = require('../catalogSecurity.cjs');
const fileActions = require('../fileActions.cjs');
const duplicateCleanup = require('../duplicateCleanup.cjs');

describe('SYS1.04 — Security & Trust Boundary Hardening', () => {
  let tmpDir;
  let fileA;
  let fileB;
  let fileAHash;
  let fileBHash;

  beforeAll(() => {
    tmpDir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'am-sec-test-'));
    fileA = path.join(tmpDir, 'fileA.txt');
    fileB = path.join(tmpDir, 'fileB.txt');
    fsSync.writeFileSync(fileA, 'content of file A for testing exact matches');
    fsSync.writeFileSync(fileB, 'content of file A for testing exact matches');
    fileAHash = crypto.createHash('sha256').update(fsSync.readFileSync(fileA)).digest('hex');
    fileBHash = crypto.createHash('sha256').update(fsSync.readFileSync(fileB)).digest('hex');
  });

  afterAll(() => {
    try {
      if (fsSync.existsSync(tmpDir)) {
        fsSync.rmSync(tmpDir, { recursive: true, force: true });
      }
    } catch (_) {}
  });

  describe('1. Navigation Containment (isAllowedNavigation)', () => {
    const devServerUrl = 'http://localhost:5173';
    const appDistDir = 'C:\\ronaldo-dev\\ArchiveMaster\\dist';

    it('allows valid dev server origin in dev mode', () => {
      expect(securityPolicy.isAllowedNavigation('http://localhost:5173/', true, devServerUrl, appDistDir)).toBe(true);
      expect(securityPolicy.isAllowedNavigation('http://localhost:5173/index.html', true, devServerUrl, appDistDir)).toBe(true);
      expect(securityPolicy.isAllowedNavigation('http://localhost:5173/assets/app.js', true, devServerUrl, appDistDir)).toBe(true);
    });

    it('blocks foreign origins in dev mode', () => {
      expect(securityPolicy.isAllowedNavigation('http://localhost:3000/', true, devServerUrl, appDistDir)).toBe(false);
      expect(securityPolicy.isAllowedNavigation('https://google.com/', true, devServerUrl, appDistDir)).toBe(false);
      expect(securityPolicy.isAllowedNavigation('http://evil.com/phish', true, devServerUrl, appDistDir)).toBe(false);
      expect(securityPolicy.isAllowedNavigation('file:///C:/secrets.txt', true, devServerUrl, appDistDir)).toBe(false);
    });

    it('allows local file protocol in production mode', () => {
      expect(securityPolicy.isAllowedNavigation('file:///C:/ronaldo-dev/ArchiveMaster/dist/index.html', false, null, appDistDir)).toBe(true);
    });

    it('blocks remote and dangerous schemes in production mode', () => {
      expect(securityPolicy.isAllowedNavigation('http://localhost:5173/', false, null, appDistDir)).toBe(false);
      expect(securityPolicy.isAllowedNavigation('https://evil.com/', false, null, appDistDir)).toBe(false);
      expect(securityPolicy.isAllowedNavigation('javascript:alert(1)', false, null, appDistDir)).toBe(false);
      expect(securityPolicy.isAllowedNavigation('data:text/html,<h1>XSS</h1>', false, null, appDistDir)).toBe(false);
      expect(securityPolicy.isAllowedNavigation('vbscript:msgbox(1)', false, null, appDistDir)).toBe(false);
    });

    it('safely handles empty, non-string, or malformed URLs', () => {
      expect(securityPolicy.isAllowedNavigation('', true, devServerUrl)).toBe(false);
      expect(securityPolicy.isAllowedNavigation(null, true, devServerUrl)).toBe(false);
      expect(securityPolicy.isAllowedNavigation(12345, true, devServerUrl)).toBe(false);
      expect(securityPolicy.isAllowedNavigation('not-a-valid-url', true, devServerUrl)).toBe(false);
    });
  });

  describe('2. Window Open & Permission Interception', () => {
    it('handleWindowOpen returns action: deny for all URLs', () => {
      expect(securityPolicy.handleWindowOpen({ url: 'https://evil.com' })).toEqual({ action: 'deny' });
      expect(securityPolicy.handleWindowOpen({ url: 'about:blank' })).toEqual({ action: 'deny' });
      expect(securityPolicy.handleWindowOpen({ url: 'http://localhost:5173' })).toEqual({ action: 'deny' });
    });

    it('handlePermissionRequest unconditionally denies permissions', () => {
      let grantedResult = null;
      const callback = (granted) => { grantedResult = granted; };
      securityPolicy.handlePermissionRequest({}, 'geolocation', callback);
      expect(grantedResult).toBe(false);

      securityPolicy.handlePermissionRequest({}, 'notifications', callback);
      expect(grantedResult).toBe(false);

      securityPolicy.handlePermissionRequest({}, 'media', callback);
      expect(grantedResult).toBe(false);
    });
  });

  describe('3. Media Protocol Validation (validateMediaUrl)', () => {
    const mockDeps = {
      existsSync: (p) => {
        if (p.includes('existing-video.mp4')) return true;
        if (p.includes('executable.exe')) return true;
        if (p.includes('directory-target')) return true;
        return false;
      },
      statSync: (p) => {
        if (p.includes('directory-target')) {
          return { isFile: () => false, isDirectory: () => true };
        }
        return { isFile: () => true, isDirectory: () => false };
      },
    };

    it('validates legitimate media URL', () => {
      const target = path.resolve('C:/videos/existing-video.mp4');
      const url = 'media://' + encodeURIComponent(target);
      const res = securityPolicy.validateMediaUrl(url, mockDeps);
      expect(res.ok).toBe(true);
      expect(res.statusCode).toBe(200);
      expect(res.filePath).toBe(path.normalize(target));
    });

    it('rejects invalid schemes', () => {
      expect(securityPolicy.validateMediaUrl('http://videos/file.mp4', mockDeps).ok).toBe(false);
      expect(securityPolicy.validateMediaUrl('file:///C:/videos/file.mp4', mockDeps).ok).toBe(false);
      expect(securityPolicy.validateMediaUrl('', mockDeps).ok).toBe(false);
    });

    it('rejects malformed URI encoding', () => {
      const res = securityPolicy.validateMediaUrl('media://%E0%A4%A', mockDeps);
      expect(res.ok).toBe(false);
      expect(res.statusCode).toBe(400);
    });

    it('rejects relative paths and traversal attempts', () => {
      const res1 = securityPolicy.validateMediaUrl('media://' + encodeURIComponent('../secret.mp4'), mockDeps);
      expect(res1.ok).toBe(false);
      expect(res1.statusCode).toBe(400);

      const res2 = securityPolicy.validateMediaUrl('media://' + encodeURIComponent('relative/path.mp4'), mockDeps);
      expect(res2.ok).toBe(false);
      expect(res2.statusCode).toBe(400);
    });

    it('rejects null bytes and control characters', () => {
      const res = securityPolicy.validateMediaUrl('media://' + encodeURIComponent('C:/videos/file\x00.mp4'), mockDeps);
      expect(res.ok).toBe(false);
      expect(res.statusCode).toBe(400);
    });

    it('rejects dangerous and executable extensions', () => {
      const exeTarget = path.resolve('C:/bin/executable.exe');
      const url = 'media://' + encodeURIComponent(exeTarget);
      const res = securityPolicy.validateMediaUrl(url, mockDeps);
      expect(res.ok).toBe(false);
      expect(res.statusCode).toBe(403);
      expect(res.error).toBe('Blocked file type.');
    });

    it('rejects non-existent files', () => {
      const missingTarget = path.resolve('C:/videos/missing.mp4');
      const url = 'media://' + encodeURIComponent(missingTarget);
      const res = securityPolicy.validateMediaUrl(url, mockDeps);
      expect(res.ok).toBe(false);
      expect(res.statusCode).toBe(404);
      expect(res.error).toBe('File not found.');
    });

    it('rejects directories', () => {
      const dirTarget = path.resolve('C:/videos/directory-target');
      const url = 'media://' + encodeURIComponent(dirTarget);
      const res = securityPolicy.validateMediaUrl(url, mockDeps);
      expect(res.ok).toBe(false);
      expect(res.statusCode).toBe(404);
      expect(res.error).toBe('Target is not a regular file.');
    });
  });

  describe('4. IPC Validation & Prototype Pollution Defense', () => {
    it('validateSafePath verifies valid absolute paths', () => {
      const valid = 'C:\\safe\\folder\\file.txt';
      const res = securityPolicy.validateSafePath(valid);
      expect(res.ok).toBe(true);
      expect(res.normalizedPath).toBe(path.normalize(valid));
    });

    it('validateSafePath rejects non-strings and control characters', () => {
      expect(securityPolicy.validateSafePath('').ok).toBe(false);
      expect(securityPolicy.validateSafePath(null).ok).toBe(false);
      expect(securityPolicy.validateSafePath('C:\\safe\\\x00file.txt').ok).toBe(false);
      expect(securityPolicy.validateSafePath('relative\\file.txt').ok).toBe(false);
    });

    it('sanitizeIpcPayload strips __proto__, constructor, and prototype keys', () => {
      const malicious = JSON.parse('{"validKey": "hello", "__proto__": {"polluted": true}, "nested": {"constructor": "exploit", "inner": 42}}');
      const clean = securityPolicy.sanitizeIpcPayload(malicious);
      expect(clean.validKey).toBe('hello');
      expect(clean.nested.inner).toBe(42);
      expect(Object.prototype.polluted).toBeUndefined();
      expect(clean.__proto__).toBeUndefined();
      expect(clean.nested.constructor).toBeUndefined();
    });
  });

  describe('5. Catalog Security & Path Containment (safeResolve)', () => {
    const root = 'C:\\ArchiveProject';

    it('resolves valid relative paths inside root', () => {
      const res = safeResolve(root, 'disc1/media/image.jpg');
      expect(res).toBe(path.resolve(root, 'disc1/media/image.jpg'));
    });

    it('blocks absolute paths and traversal attacks', () => {
      expect(safeResolve(root, 'C:\\Windows\\System32')).toBeNull();
      expect(safeResolve(root, '..\\outside.txt')).toBeNull();
      expect(safeResolve(root, 'disc1/../../outside.txt')).toBeNull();
      expect(safeResolve(root, 'disc1/../../../evil')).toBeNull();
    });

    it('identifies protected catalog infrastructure files', () => {
      expect(isCatalogInfrastructureName('.archive-state.json')).toBe(true);
      expect(isProtectedCatalogPath(root, '.archive-state.json')).toBe(true);
      expect(isCatalogInfrastructureName('labels.pdf')).toBe(true);
      expect(isProtectedCatalogPath(root, 'labels.pdf')).toBe(true);
      expect(isCatalogInfrastructureName('build-report-2026.json')).toBe(true);
      expect(isCatalogInfrastructureName('verification - 2026.json')).toBe(true);
      expect(isCatalogInfrastructureName('project.archive')).toBe(true);
      expect(isCatalogInfrastructureName('catalog.html')).toBe(true);
      expect(isCatalogInfrastructureName('disc1 - catalog.html')).toBe(true);
      expect(isCatalogInfrastructureName('regular_photo.jpg')).toBe(false);
      expect(isProtectedCatalogPath(root, 'disc1/regular_photo.jpg')).toBe(false);
    });
  });

  describe('6. File Actions Shell Authority Validation (validateOpenTarget)', () => {
    it('rejects relative, non-existent, and invalid paths', async () => {
      const mockFs = {
        stat: async () => { throw new Error('ENOENT'); },
      };
      expect(await fileActions.validateOpenTarget('', { fs: mockFs })).toBe('Invalid path.');
      expect(await fileActions.validateOpenTarget('relative/path.txt', { fs: mockFs })).toBe('Path must be absolute.');
      expect(await fileActions.validateOpenTarget('C:\\missing\\file.txt', { fs: mockFs })).toBe('Path does not exist.');
    });

    it('accepts existing files and directories', async () => {
      const mockFs = {
        stat: async () => ({ isFile: () => true, isDirectory: () => false }),
      };
      expect(await fileActions.validateOpenTarget('C:\\existing\\file.txt', { fs: mockFs })).toBeNull();
    });
  });

  describe('7. Destructive Operation Authority (duplicateCleanup.validateCandidate)', () => {
    it('strictly blocks visual, near, and possible duplicate classifications', async () => {
      const visualGroup = {
        classification: 'visual',
        keeper: { path: fileA, sha256: fileAHash },
      };
      const candidate = {
        path: fileB,
        sha256: fileBHash,
      };

      const res = await duplicateCleanup.validateCandidate(candidate, visualGroup, {
        allowedRoots: [tmpDir],
      });
      expect(res.status).toBe('BLOCKED');
      expect(res.reason).toContain('not executable under the default safety policy');
    });

    it('strictly blocks keeper-less groups', async () => {
      const groupWithoutKeeper = {
        classification: 'exact',
        keeper: null,
      };
      const candidate = {
        path: fileB,
        sha256: fileBHash,
      };
      const res = await duplicateCleanup.validateCandidate(candidate, groupWithoutKeeper);
      expect(res.status).toBe('BLOCKED');
      expect(res.reason).toBe('Group has no keeper.');
    });

    it('strictly blocks candidate that equals the keeper', async () => {
      const group = {
        classification: 'exact',
        keeper: { path: fileA, sha256: fileAHash },
      };
      const candidate = {
        path: fileA,
        sha256: fileAHash,
      };
      const res = await duplicateCleanup.validateCandidate(candidate, group);
      expect(res.status).toBe('BLOCKED');
      expect(res.reason).toBe('Candidate equals the keeper.');
    });

    it('blocks candidate outside allowed roots', async () => {
      const group = {
        classification: 'exact',
        keeper: { path: fileA, sha256: fileAHash },
      };
      const candidate = {
        path: fileB,
        sha256: fileBHash,
      };
      const res = await duplicateCleanup.validateCandidate(candidate, group, {
        allowedRoots: ['C:\\some_other_folder'],
      });
      expect(res.status).toBe('BLOCKED');
      expect(res.reason).toContain('outside');
    });

    it('allows valid exact duplicate with verified bitwise SHA-256 match', async () => {
      const exactGroup = {
        classification: 'exact',
        keeper: { path: fileA, sha256: fileAHash },
      };
      const candidate = {
        path: fileB,
        sha256: fileBHash,
      };
      const res = await duplicateCleanup.validateCandidate(candidate, exactGroup, {
        allowedRoots: [tmpDir],
      });
      expect(res.status).toBe('READY');
    });
  });
});
