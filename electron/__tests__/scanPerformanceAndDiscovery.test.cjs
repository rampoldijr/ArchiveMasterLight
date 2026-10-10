// AM-SCAN-BUILD-PERFORMANCE-AUDIT-001 — Fast Discovery vs Deep Analysis and Duplicate Bypass Tests
'use strict';
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const { detectFormatFromExtension, detectFormat } = require('../fileProviders.cjs');

describe('Scan Performance & Fast Discovery Engine Tests', () => {
  let tmpRoot;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'am-scan-perf-'));
  });

  afterEach(async () => {
    try { await fsp.rm(tmpRoot, { recursive: true, force: true }); } catch {}
  });

  it('detectFormatFromExtension maps known extensions accurately without disk I/O', () => {
    assert.equal(detectFormatFromExtension('.jpg').detectedFormat, 'jpeg');
    assert.equal(detectFormatFromExtension('.PNG').detectedFormat, 'png');
    assert.equal(detectFormatFromExtension('.mp4').detectedFormat, 'mp4');
    assert.equal(detectFormatFromExtension('.mkv').detectedFormat, 'mkv');
    assert.equal(detectFormatFromExtension('.mp3').detectedFormat, 'mp3');
    assert.equal(detectFormatFromExtension('.flac').detectedFormat, 'flac');
    assert.equal(detectFormatFromExtension('.pdf').detectedFormat, 'pdf');
    assert.equal(detectFormatFromExtension('.zip').detectedFormat, 'zip');
    assert.equal(detectFormatFromExtension('.unknownext').detectedFormat, 'unknown');
    assert.equal(detectFormatFromExtension('').detectedFormat, 'unknown');
  });

  it('detectFormat fast vs deep mode handles files appropriately', async () => {
    const testFile = path.join(tmpRoot, 'sample.jpg');
    // Write valid JPEG header
    const headerBuf = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46]);
    await fsp.writeFile(testFile, headerBuf);

    const fastFormat = detectFormatFromExtension(path.extname(testFile));
    assert.equal(fastFormat.detectedFormat, 'jpeg');
    assert.equal(fastFormat.detectionMethod, 'extension');

    const deepFormat = detectFormat(headerBuf);
    assert.equal(deepFormat.detectedFormat, 'jpeg');
    assert.equal(deepFormat.detectionMethod, 'magic');
  });
});
