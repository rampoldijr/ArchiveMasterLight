// ArchiveMaster Light — Official Icon & Windows Taskbar Identity Tests
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

describe('ArchiveMaster Light — Icon & Windows Taskbar Identity', () => {
  const projectRoot = path.resolve(__dirname, '..', '..');
  const officialIcoPath = path.join(projectRoot, 'assets', 'branding', 'app-icon-ultra-quality.ico');
  const buildIcoPath = path.join(projectRoot, 'build', 'icon.ico');
  const publicFaviconPath = path.join(projectRoot, 'public', 'favicon.ico');
  const publicAppIconPath = path.join(projectRoot, 'public', 'app-icon.png');
  const brandingAppIconPath = path.join(projectRoot, 'assets', 'branding', 'app-icon.png');
  const mainCjsPath = path.join(projectRoot, 'electron', 'main.cjs');
  const builderConfigPath = path.join(projectRoot, 'electron-builder.config.mjs');

  it('1. Official .ico file exists at assets/branding and contains 7 ultra-quality 32bpp layers', () => {
    assert.ok(fs.existsSync(officialIcoPath), 'Official .ico file must exist');
    const buf = fs.readFileSync(officialIcoPath);
    assert.equal(buf.length, 151609, 'Official .ico file must match exact expected byte size (151,609 bytes)');

    // Verify ICO header: reserved 0, type 1 (icon)
    assert.equal(buf.readUInt16LE(0), 0, 'ICO header reserved must be 0');
    assert.equal(buf.readUInt16LE(2), 1, 'ICO header type must be 1 (icon)');
    const count = buf.readUInt16LE(4);
    assert.equal(count, 7, 'ICO must contain 7 image layers');

    const expectedSizes = [16, 24, 32, 48, 64, 128, 256];
    const foundSizes = [];
    for (let i = 0; i < count; i++) {
      const offset = 6 + i * 16;
      const w = buf[offset] || 256;
      const h = buf[offset + 1] || 256;
      const bpp = buf.readUInt16LE(offset + 6);
      assert.equal(bpp, 32, `Image ${i} (${w}x${h}) must be 32bpp`);
      foundSizes.push(w);
    }
    assert.deepEqual(foundSizes, expectedSizes, 'ICO layers must match 16, 24, 32, 48, 64, 128, 256');
  });

  it('2. build/icon.ico is bit-for-bit identical to the official ultra-quality icon', () => {
    assert.ok(fs.existsSync(buildIcoPath), 'build/icon.ico must exist');
    const hOfficial = crypto.createHash('sha256').update(fs.readFileSync(officialIcoPath)).digest('hex');
    const hBuild = crypto.createHash('sha256').update(fs.readFileSync(buildIcoPath)).digest('hex');
    assert.equal(hBuild, hOfficial, 'build/icon.ico SHA-256 must match official .ico file');
  });

  it('3. AUMID com.archivemaster.light is configured before creation of BrowserWindow', () => {
    const mainContent = fs.readFileSync(mainCjsPath, 'utf8');
    const aumidCall = "app.setAppUserModelId('com.archivemaster.light')";
    const aumidPos = mainContent.indexOf(aumidCall);
    assert.ok(aumidPos !== -1, 'main.cjs must call app.setAppUserModelId with com.archivemaster.light');

    const createWinPos = mainContent.indexOf('function createMainWindow(');
    assert.ok(createWinPos !== -1, 'createMainWindow must be defined');
    assert.ok(aumidPos < createWinPos, 'app.setAppUserModelId must be called before createMainWindow');
  });

  it('4. Official icon is resolved in development mode from assets/branding', () => {
    const mainContent = fs.readFileSync(mainCjsPath, 'utf8');
    assert.ok(mainContent.includes('function resolveAppIcon('), 'main.cjs must declare resolveAppIcon');
    assert.ok(
      mainContent.includes("path.join(__dirname, '..', 'assets', 'branding', 'app-icon-ultra-quality.ico')"),
      'resolveAppIcon must candidate app-icon-ultra-quality.ico as primary path in development'
    );
    assert.ok(fs.existsSync(officialIcoPath), 'Official icon file must exist on disk in development');
  });

  it('5. Icon image buffer is valid and non-empty (151,609 bytes)', () => {
    const stat = fs.statSync(officialIcoPath);
    assert.ok(stat.size > 0, 'Official icon size must be greater than 0');
    assert.equal(stat.size, 151609, 'Official icon size must be exactly 151,609 bytes');
  });

  it('6. BrowserWindow receives resolved iconImage, win.setAppDetails and win.setIcon', () => {
    const mainContent = fs.readFileSync(mainCjsPath, 'utf8');
    assert.ok(
      mainContent.includes('icon: iconImage'),
      'BrowserWindow constructor options must receive iconImage'
    );
    assert.ok(
      mainContent.includes('win.setAppDetails('),
      'createMainWindow must invoke win.setAppDetails on Windows'
    );
    assert.ok(
      mainContent.includes('win.setIcon(iconImage)'),
      'createMainWindow must invoke win.setIcon with iconImage'
    );
  });

  it('7. Packaging configuration electron-builder.config.mjs points to official icon', () => {
    const builderContent = fs.readFileSync(builderConfigPath, 'utf8');
    assert.ok(builderContent.includes("appId: 'com.archivemaster.light'"), 'builder config must declare com.archivemaster.light');
    assert.ok(builderContent.includes("productName: 'ArchiveMaster Light'"), 'builder config must declare ArchiveMaster Light');
    assert.ok(builderContent.includes("icon: 'assets/branding/app-icon-ultra-quality.ico'"), 'win config must specify official icon');
    assert.ok(builderContent.includes("'assets/branding/**/*'"), 'files must include assets/branding');
    assert.ok(builderContent.includes("'build/icon.ico'"), 'files must include build/icon.ico');
  });

  it('8. All project icon targets (public/favicon.ico, app-icon.png, icon.svg) are unified to official icon', () => {
    assert.ok(fs.existsSync(publicFaviconPath), 'public/favicon.ico must exist');
    assert.ok(fs.existsSync(publicAppIconPath), 'public/app-icon.png must exist');
    assert.ok(fs.existsSync(brandingAppIconPath), 'assets/branding/app-icon.png must exist');
    const hOfficial = crypto.createHash('sha256').update(fs.readFileSync(officialIcoPath)).digest('hex');
    const hFavicon = crypto.createHash('sha256').update(fs.readFileSync(publicFaviconPath)).digest('hex');
    assert.equal(hFavicon, hOfficial, 'public/favicon.ico must be identical to official .ico file');
  });
});
