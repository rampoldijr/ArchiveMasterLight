const path = require('path');
const os = require('os');
const fs = require('fs');
const {
  SOURCE_ERROR_CODES,
  normalizeRoot,
  sourceIdFor,
  displayNameFor,
  validateSource,
  validateSources,
  attributeFilesToSources,
  buildSourceRecords,
} = require('../sourceDiscovery.cjs');

function makeTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('sourceDiscovery — helpers', () => {
  it('normalizes trailing slashes', () => {
    expect(normalizeRoot('  C:\\Media\\\\ ')).toBe('C:\\Media');
    expect(normalizeRoot('')).toBe('');
  });

  it('produces a deterministic source id and display name', () => {
    const a = sourceIdFor('C:\\Media');
    const b = sourceIdFor('c:/media/');
    expect(a).toMatch(/^src_[0-9a-f]{12}$/);
    expect(a).toBe(b); // normalized + case-insensitive
    expect(displayNameFor('C:\\Media\\Photos')).toBe('Photos');
  });
});

describe('sourceDiscovery — validateSource', () => {
  it('rejects an invalid path', async () => {
    const r = await validateSource('');
    expect(r.ok).toBe(false);
    expect(r.code).toBe(SOURCE_ERROR_CODES.INVALID_PATH);
  });

  it('classifies a missing folder as SOURCE_NOT_FOUND', async () => {
    const missing = path.join(os.tmpdir(), 'am-sd-missing-xyz');
    const r = await validateSource(missing);
    expect(r.ok).toBe(false);
    expect(r.code).toBe(SOURCE_ERROR_CODES.SOURCE_NOT_FOUND);
  });

  it('accepts an existing directory', async () => {
    const dir = makeTmp('am-sd-ok-');
    try {
      const r = await validateSource(dir);
      expect(r.ok).toBe(true);
      expect(r.isDirectory).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a file path as NOT_A_DIRECTORY', async () => {
    const dir = makeTmp('am-sd-file-');
    const file = path.join(dir, 'f.txt');
    fs.writeFileSync(file, 'x');
    try {
      const r = await validateSource(file);
      expect(r.ok).toBe(false);
      expect(r.code).toBe(SOURCE_ERROR_CODES.NOT_A_DIRECTORY);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('sourceDiscovery — attributeFilesToSources', () => {
  it('attributes files to the longest-prefix source', () => {
    const roots = ['C:\\Media', 'C:\\Media\\Sub'];
    const files = [
      { path: 'C:\\Media\\a.txt', sizeBytes: 10 },
      { path: 'C:\\Media\\Sub\\b.txt', sizeBytes: 20 },
      { path: 'C:\\Media\\c.txt', sizeBytes: 30 },
    ];
    const map = attributeFilesToSources(roots, files);
    expect(map.get('c:\\media'.toLowerCase())?.fileCount).toBe(2);
    expect(map.get('c:\\media'.toLowerCase())?.totalBytes).toBe(40);
    expect(map.get('c:\\media\\sub'.toLowerCase())?.fileCount).toBe(1);
    expect(map.get('c:\\media\\sub'.toLowerCase())?.totalBytes).toBe(20);
  });

  it('never counts directories as files', () => {
    const dir = makeTmp('am-sd-attr-');
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.writeFileSync(path.join(dir, 'f.txt'), 'x');
    try {
      const map = attributeFilesToSources([dir], [{ path: path.join(dir, 'f.txt'), sizeBytes: 1 }]);
      expect(map.get(dir.toLowerCase())?.fileCount).toBe(1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('sourceDiscovery — buildSourceRecords', () => {
  it('builds complete source records for valid sources', async () => {
    const dir = makeTmp('am-sd-records-');
    fs.writeFileSync(path.join(dir, 'a.bin'), Buffer.alloc(100));
    try {
      const records = await buildSourceRecords([dir], [{ path: path.join(dir, 'a.bin'), sizeBytes: 100 }]);
      expect(records).toHaveLength(1);
      expect(records[0].status).toBe('valid');
      expect(records[0].scanStatus).toBe('complete');
      expect(records[0].fileCount).toBe(1);
      expect(records[0].totalBytes).toBe(100);
      expect(records[0].sourceId).toMatch(/^src_/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('surfaces a missing source as an error without masking it', async () => {
    const okDir = makeTmp('am-sd-okdir-');
    const missing = path.join(os.tmpdir(), 'am-sd-missing-rec-xyz');
    fs.writeFileSync(path.join(okDir, 'a.bin'), 'x');
    try {
      const records = await buildSourceRecords([okDir, missing], [{ path: path.join(okDir, 'a.bin'), sizeBytes: 1 }]);
      expect(records).toHaveLength(2);
      const bad = records.find((r) => r.rootPath === missing);
      expect(bad.status).toBe('error');
      expect(bad.errorCode).toBe(SOURCE_ERROR_CODES.SOURCE_NOT_FOUND);
      expect(bad.scanStatus).toBe('error');
      expect(bad.errors.length).toBeGreaterThan(0);
      expect(records.find((r) => r.rootPath === okDir).status).toBe('valid');
    } finally {
      fs.rmSync(okDir, { recursive: true, force: true });
    }
  });
});

describe('sourceDiscovery — validateSources', () => {
  it('validates many sources without throwing', async () => {
    const ok = makeTmp('am-sd-multi-ok-');
    const missing = path.join(os.tmpdir(), 'am-sd-multi-missing-xyz');
    try {
      const results = await validateSources([ok, missing]);
      expect(results[0].ok).toBe(true);
      expect(results[1].ok).toBe(false);
    } finally {
      fs.rmSync(ok, { recursive: true, force: true });
    }
  });
});