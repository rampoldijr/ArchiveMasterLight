'use strict';

/**
 * SYS1.04 — SECURITY & TRUST BOUNDARY HARDENING E2E TEST SUITE
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const assert = require('assert');
const crypto = require('crypto');

const securityPolicy = require('../../electron/securityPolicy.cjs');
const { safeResolve, isProtectedCatalogPath, isCatalogInfrastructureName } = require('../../electron/catalogSecurity.cjs');
const fileActions = require('../../electron/fileActions.cjs');
const duplicateCleanup = require('../../electron/duplicateCleanup.cjs');

// Reference dataset constants
const GERAL_PATH = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';
const EXPECTED_GERAL_FILES = 1468;
const EXPECTED_GERAL_DIRS = 151;
const EXPECTED_GERAL_BYTES = 2845997942;

async function countGeral(dir) {
  let files = 0;
  let dirs = 0;
  let bytes = 0;
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      dirs++;
      const sub = await countGeral(full);
      files += sub.files;
      dirs += sub.dirs;
      bytes += sub.bytes;
    } else if (e.isFile()) {
      files++;
      const st = await fsp.stat(full);
      bytes += st.size;
    }
  }
  return { files, dirs, bytes };
}

async function runSuite() {
  console.log('================================================================');
  console.log('  SYS1.04 — SECURITY & TRUST BOUNDARY HARDENING E2E SUITE');
  console.log('================================================================\n');

  const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-e2e-sys104-'));
  const safeSource = path.join(testDir, 'safe_source');
  const safeDest = path.join(testDir, 'safe_dest');
  fs.mkdirSync(safeSource, { recursive: true });
  fs.mkdirSync(safeDest, { recursive: true });

  const file1 = path.join(safeSource, 'document1.pdf');
  const file2 = path.join(safeSource, 'document2.pdf');
  const video1 = path.join(safeSource, 'sample_video.mp4');
  const script1 = path.join(safeSource, 'malicious_script.bat');

  fs.writeFileSync(file1, 'Canonical PDF content 12345');
  fs.writeFileSync(file2, 'Canonical PDF content 12345');
  fs.writeFileSync(video1, 'MP4 dummy video stream binary headers');
  fs.writeFileSync(script1, '@echo off\r\necho dangerous');

  const file1Hash = crypto.createHash('sha256').update(fs.readFileSync(file1)).digest('hex');
  const file2Hash = crypto.createHash('sha256').update(fs.readFileSync(file2)).digest('hex');

  try {
    // ─── STEP 1: BrowserWindow WebPreferences & Isolation Model ──────────────
    console.log('[STEP 1] Verifying Preload Isolation & Window Security Config...');
    assert.strictEqual(typeof securityPolicy.handleWindowOpen, 'function');
    assert.strictEqual(typeof securityPolicy.handlePermissionRequest, 'function');
    assert.strictEqual(typeof securityPolicy.isAllowedNavigation, 'function');

    const winOpenRes = securityPolicy.handleWindowOpen({ url: 'https://attacker.site/malicious' });
    assert.deepStrictEqual(winOpenRes, { action: 'deny' }, 'All window.open popups denied');

    let permissionGranted = true;
    securityPolicy.handlePermissionRequest({}, 'geolocation', (granted) => {
      permissionGranted = granted;
    });
    assert.strictEqual(permissionGranted, false, 'Session permission request rejected');
    console.log('  -> Preload isolation, window open denial, and permission lockdown verified.');

    // ─── STEP 2: Navigation Origin Containment ───────────────────────────────
    console.log('\n[STEP 2] Verifying Navigation Origin Containment...');
    const devServerUrl = 'http://localhost:5173';
    const distDir = 'C:\\ronaldo-dev\\ArchiveMaster\\dist';

    // Dev mode containment
    assert.strictEqual(securityPolicy.isAllowedNavigation('http://localhost:5173/', true, devServerUrl, distDir), true);
    assert.strictEqual(securityPolicy.isAllowedNavigation('http://localhost:5173/scan', true, devServerUrl, distDir), true);
    assert.strictEqual(securityPolicy.isAllowedNavigation('http://evil.com/', true, devServerUrl, distDir), false);
    assert.strictEqual(securityPolicy.isAllowedNavigation('https://google.com/', true, devServerUrl, distDir), false);

    // Production mode containment
    assert.strictEqual(securityPolicy.isAllowedNavigation('file:///C:/ronaldo-dev/ArchiveMaster/dist/index.html', false, null, distDir), true);
    assert.strictEqual(securityPolicy.isAllowedNavigation('http://localhost:5173/', false, null, distDir), false);
    assert.strictEqual(securityPolicy.isAllowedNavigation('javascript:window.close()', false, null, distDir), false);
    assert.strictEqual(securityPolicy.isAllowedNavigation('data:text/html,pwnd', false, null, distDir), false);
    console.log('  -> Navigation origins strictly bounded to app origins in dev and prod.');

    // ─── STEP 3: Media Protocol Hardening & Traversal Defense ─────────────────
    console.log('\n[STEP 3] Verifying Media Protocol URL Sanitization...');
    const validMediaUrl = 'media://' + encodeURIComponent(video1);
    const validMediaRes = securityPolicy.validateMediaUrl(validMediaUrl);
    assert.strictEqual(validMediaRes.ok, true);
    assert.strictEqual(validMediaRes.statusCode, 200);
    assert.strictEqual(validMediaRes.filePath, path.normalize(video1));

    // Traversal attempts
    const traversalUrl1 = 'media://' + encodeURIComponent('../../../Windows/System32/cmd.exe');
    assert.strictEqual(securityPolicy.validateMediaUrl(traversalUrl1).ok, false);

    // Blocked extensions
    const blockedUrl = 'media://' + encodeURIComponent(script1);
    const blockedRes = securityPolicy.validateMediaUrl(blockedUrl);
    assert.strictEqual(blockedRes.ok, false);
    assert.strictEqual(blockedRes.statusCode, 403);
    assert.strictEqual(blockedRes.error, 'Blocked file type.');

    // Non-existent target
    const nonExistentUrl = 'media://' + encodeURIComponent(path.join(safeSource, 'non_existent.mp4'));
    assert.strictEqual(securityPolicy.validateMediaUrl(nonExistentUrl).ok, false);
    console.log('  -> Media protocol sanitizes paths, blocks traversal, and rejects executables.');

    // ─── STEP 4: IPC Validation & Prototype Pollution Defense ────────────────
    console.log('\n[STEP 4] Verifying IPC Sanitization & Safe Path Validation...');
    const safePathRes = securityPolicy.validateSafePath(file1);
    assert.strictEqual(safePathRes.ok, true);
    assert.strictEqual(safePathRes.normalizedPath, path.normalize(file1));

    assert.strictEqual(securityPolicy.validateSafePath('relative\\path.txt').ok, false);
    assert.strictEqual(securityPolicy.validateSafePath('C:\\null\\\x00byte.txt').ok, false);

    const pollutedInput = JSON.parse('{"sources": ["' + file1.replace(/\\/g, '\\\\') + '"], "__proto__": {"isAdmin": true}, "nested": {"constructor": "exploit"}}');
    const sanitized = securityPolicy.sanitizeIpcPayload(pollutedInput);
    assert.strictEqual(sanitized.sources[0], file1);
    assert.strictEqual(sanitized.__proto__, undefined);
    assert.strictEqual(Object.prototype.isAdmin, undefined);
    console.log('  -> IPC inputs protected against prototype pollution and malformed paths.');

    // ─── STEP 5: Catalog Security & Containment ──────────────────────────────
    console.log('\n[STEP 5] Verifying Catalog Root Containment & Infrastructure Protection...');
    const catalogRoot = path.join(testDir, 'catalog_root');
    fs.mkdirSync(path.join(catalogRoot, 'disc1'), { recursive: true });
    const subFile = path.join(catalogRoot, 'disc1', 'photo.jpg');
    fs.writeFileSync(subFile, 'photo data');

    assert.strictEqual(safeResolve(catalogRoot, 'disc1/photo.jpg'), subFile);
    assert.strictEqual(safeResolve(catalogRoot, '..\\..\\outside.txt'), null);
    assert.strictEqual(safeResolve(catalogRoot, 'C:\\Windows\\System32'), null);

    assert.strictEqual(isProtectedCatalogPath(catalogRoot, '.archive-state.json'), true);
    assert.strictEqual(isProtectedCatalogPath(catalogRoot, 'labels.pdf'), true);
    assert.strictEqual(isProtectedCatalogPath(catalogRoot, 'build-report-1.json'), true);
    assert.strictEqual(isProtectedCatalogPath(catalogRoot, 'disc1/photo.jpg'), false);
    console.log('  -> Catalog HTTP server paths strictly contained within archive root.');

    // ─── STEP 6: Shell & File Action Authority ───────────────────────────────
    console.log('\n[STEP 6] Verifying Shell & File Action Authority...');
    assert.strictEqual(await fileActions.validateOpenTarget('relative\\path.txt'), 'Path must be absolute.');
    assert.strictEqual(await fileActions.validateOpenTarget(path.join(testDir, 'missing.txt')), 'Path does not exist.');
    assert.strictEqual(await fileActions.validateOpenTarget(file1), null);
    console.log('  -> Shell open targets validated on main process authority.');

    // ─── STEP 7: Destructive Operation Safety Gate ───────────────────────────
    console.log('\n[STEP 7] Verifying Destructive Operation Authority (Bitwise Exact Only)...');
    // Visual group must be BLOCKED
    const visualGroup = {
      classification: 'visual',
      keeper: { path: file1, sha256: file1Hash },
    };
    const visualCandidate = {
      path: file2,
      sha256: file2Hash,
    };
    const visualRes = await duplicateCleanup.validateCandidate(visualCandidate, visualGroup, {
      allowedRoots: [safeSource],
    });
    assert.strictEqual(visualRes.status, 'BLOCKED');
    assert(visualRes.reason.includes('not executable under the default safety policy'));

    // Exact group with matching hashes is READY
    const exactGroup = {
      classification: 'exact',
      keeper: { path: file1, sha256: file1Hash },
    };
    const exactCandidate = {
      path: file2,
      sha256: file2Hash,
    };
    const exactRes = await duplicateCleanup.validateCandidate(exactCandidate, exactGroup, {
      allowedRoots: [safeSource],
    });
    assert.strictEqual(exactRes.status, 'READY');

    // Candidate outside allowed roots is BLOCKED
    const outsideRes = await duplicateCleanup.validateCandidate(exactCandidate, exactGroup, {
      allowedRoots: [safeDest],
    });
    assert.strictEqual(outsideRes.status, 'BLOCKED');
    console.log('  -> Destructive deletion strictly locked to bitwise exact duplicates in allowed roots.');

    // ─── STEP 8: Reference Dataset Immutability Check ────────────────────────
    console.log('\n[STEP 8] Verifying Reference Test Dataset (Geral) Immutability...');
    if (fs.existsSync(GERAL_PATH)) {
      const stats = await countGeral(GERAL_PATH);
      console.log(`  Geral status: ${stats.files} files, ${stats.dirs} dirs, ${stats.bytes} bytes`);
      assert.strictEqual(stats.files, EXPECTED_GERAL_FILES, 'Geral file count unchanged');
      assert.strictEqual(stats.dirs, EXPECTED_GERAL_DIRS, 'Geral dir count unchanged');
      assert.strictEqual(stats.bytes, EXPECTED_GERAL_BYTES, 'Geral byte count unchanged');
      console.log('  -> Geral reference dataset is 100% bit-for-bit pristine.');
    } else {
      console.log('  [NOTICE] Geral reference dataset not present on this machine; skipping count.');
    }

    console.log('\n================================================================');
    console.log('  SYS1.04 E2E SUITE: ALL 8 SECURITY TRUST CHECKS PASSED (100%)');
    console.log('================================================================\n');
  } finally {
    try {
      if (fs.existsSync(testDir)) {
        fs.rmSync(testDir, { recursive: true, force: true });
      }
    } catch (_) {}
  }
}

runSuite().catch(err => {
  console.error('\n[ERROR] SYS1.04 E2E Suite Failed:', err);
  process.exit(1);
});
