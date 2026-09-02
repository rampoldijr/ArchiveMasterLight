// MB34 — Windows Recycle Bin metadata foundation (unit).
// Uses synthetic $I/$R files in %TEMP% so nothing depends on the user's real
// Recycle Bin. Covers the $I parser (modern/legacy/junk/truncated/corrupt/
// unsupported), $R resolution, conservative repeated-path disambiguation,
// deletedAt extraction, and the renderer-access security contract.
const fs = require('fs');
const path = require('path');
const os = require('os');

const RB = require('../recycleBin.cjs');
const { msToFiletime, filetimeToMs } = RB;

function tmpRoot(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `am-rb-${label}-`));
}

// Build a modern (header=2) or legacy (header=1) $I buffer.
function buildIBuffer({ header = 2, size = 3, deletedAtMs = Date.now(), originalPath = 'C:\\Photos\\a.jpg' }) {
  const pathBuf = Buffer.from(`${originalPath}\u0000`, 'utf16le');
  const pathOffset = header === 2 ? 28 : 24;
  const b = Buffer.alloc(pathOffset + pathBuf.length);
  b.writeUInt32LE(header, 0);
  b.writeBigUInt64LE(BigInt(size), 8);
  b.writeBigUInt64LE(msToFiletime(deletedAtMs), 16);
  if (header === 2) b.writeUInt32LE(pathBuf.length / 2, 24);
  pathBuf.copy(b, pathOffset);
  return b;
}

function writeI(root, stem, buf) {
  const p = path.join(root, `$${stem}`);
  fs.writeFileSync(p, buf);
  return p;
}
function writeR(root, stem, content = 'x') {
  const p = path.join(root, `$${stem}`);
  fs.writeFileSync(p, content);
  return p;
}

describe('recycleBin — $I parser', () => {
  it('1. parses valid modern $I metadata (header 2)', () => {
    const buf = buildIBuffer({ header: 2, size: 1024, deletedAtMs: 1700000000000, originalPath: 'C:\\Photos\\img001.jpg' });
    const p = RB.parseRecycleBinBuffer(buf);
    expect(p.valid).toBe(true);
    expect(p.format).toBe('vista');
    expect(p.header).toBe(2);
    expect(p.size).toBe(1024);
    expect(p.originalPath).toBe('C:\\Photos\\img001.jpg');
    expect(p.deletedAtMs).toBe(1700000000000);
    expect(p.deletedAt).toBe(new Date(1700000000000).toISOString());
  });

  it('2. round-trips a UTF-16LE path with non-ASCII characters', () => {
    const originalPath = 'C:\\Photos\\café 2026\\фото-01.jpg';
    const buf = buildIBuffer({ originalPath });
    const p = RB.parseRecycleBinBuffer(buf);
    expect(p.valid).toBe(true);
    expect(p.originalPath).toBe(originalPath);
  });

  it('3. tolerates the FF FE junk prefix before the header', () => {
    const body = buildIBuffer({ size: 7, originalPath: 'C:\\x\\y.txt' });
    const prefixed = Buffer.concat([Buffer.from([0xff, 0xfe]), body]);
    const p = RB.parseRecycleBinBuffer(prefixed);
    expect(p.valid).toBe(true);
    expect(p.size).toBe(7);
    expect(p.originalPath).toBe('C:\\x\\y.txt');
  });

  it('4. truncated $I is invalid, not a crash', () => {
    const full = buildIBuffer({ size: 100, originalPath: 'C:\\a\\b.txt' });
    for (const cut of [0, 4, 20, 26]) {
      const p = RB.parseRecycleBinBuffer(full.subarray(0, cut));
      expect(p.valid).toBe(false);
      expect(p.reason).toMatch(/truncated|empty/);
    }
  });

  it('5. corrupt/garbage $I is invalid', () => {
    const p = RB.parseRecycleBinBuffer(Buffer.from('this is not an $I file at all', 'ascii'));
    expect(p.valid).toBe(false);
    expect(['unsupported', 'truncated']).toContain(p.reason);
  });

  it('6. unsupported header is invalid', () => {
    const buf = buildIBuffer({ header: 3 });
    const p = RB.parseRecycleBinBuffer(buf);
    expect(p.valid).toBe(false);
    expect(p.reason).toBe('unsupported');
  });

  it('7. parses the legacy Vista header-1 format (no length field)', () => {
    const buf = buildIBuffer({ header: 1, size: 9, originalPath: 'D:\\legacy\\file.txt' });
    const p = RB.parseRecycleBinBuffer(buf);
    expect(p.valid).toBe(true);
    expect(p.format).toBe('vista-legacy');
    expect(p.size).toBe(9);
    expect(p.originalPath).toBe('D:\\legacy\\file.txt');
  });

  it('14. deletedAt extraction matches the FILETIME source', () => {
    const at = 1600000000000;
    const buf = buildIBuffer({ deletedAtMs: at, originalPath: 'C:\\t.txt' });
    const p = RB.parseRecycleBinBuffer(buf);
    expect(filetimeToMs(msToFiletime(at))).toBe(at);
    expect(p.deletedAtMs).toBe(at);
    expect(p.deletedAt).toBe(new Date(at).toISOString());
  });
});

describe('recycleBin — identity resolution (synthetic bins)', () => {
  function fresh() {
    const root = tmpRoot('res');
    return { root, binRoots: [root] };
  }

  it('9. exact $I + $R match resolves with iPath/rPath', () => {
    const { root, binRoots } = fresh();
    writeI(root, 'IABC123.txt', buildIBuffer({ size: 55, originalPath: 'C:\\Photos\\img001.jpg' }));
    writeR(root, 'RABC123.txt', 'x');
    const r = RB.resolveRecycleBinItem({ originalPath: 'C:\\Photos\\img001.jpg', size: 55, binRoots });
    expect(r.status).toBe('resolved');
    expect(r.iPath).toBe(path.join(root, '$IABC123.txt'));
    expect(r.rPath).toBe(path.join(root, '$RABC123.txt'));
    expect(r.volume).toBe('C:');
    expect(r.size).toBe(55);
    expect(typeof r.deletedAt).toBe('string');
  });

  it('8. missing $I -> not_available', () => {
    const { root, binRoots } = fresh();
    writeR(root, 'RABC123.txt', 'x'); // payload without metadata
    const r = RB.resolveRecycleBinItem({ originalPath: 'C:\\Photos\\img001.jpg', size: 55, binRoots });
    expect(r.status).toBe('not_available');
    expect(r.reason).toMatch(/No Recycle Bin item/);
  });

  it('7. matching $I but missing $R -> unresolved (payload missing)', () => {
    const { root, binRoots } = fresh();
    writeI(root, 'IABC123.txt', buildIBuffer({ size: 55, originalPath: 'C:\\Photos\\img001.jpg' }));
    const r = RB.resolveRecycleBinItem({ originalPath: 'C:\\Photos\\img001.jpg', size: 55, binRoots });
    expect(r.status).toBe('unresolved');
    expect(r.reason).toMatch(/\$R/);
  });

  it('10. size mismatch -> unresolved, never a wrong-size match', () => {
    const { root, binRoots } = fresh();
    writeI(root, 'IABC123.txt', buildIBuffer({ size: 55, originalPath: 'C:\\Photos\\img001.jpg' }));
    writeR(root, 'RABC123.txt', 'x');
    const r = RB.resolveRecycleBinItem({ originalPath: 'C:\\Photos\\img001.jpg', size: 9999, binRoots });
    expect(r.status).toBe('unresolved');
    expect(r.reason).toMatch(/Size mismatch/);
  });

  it('11a. repeated same-path deletes: recency picks exactly one -> resolved', () => {
    const { root, binRoots } = fresh();
    const oldAt = Date.now() - 3600 * 1000; // 1 hour ago
    const recentAt = Date.now() - 1000; // 1 second ago
    writeI(root, 'IOLD01.jpg', buildIBuffer({ size: 55, deletedAtMs: oldAt, originalPath: 'C:\\Photos\\a.jpg' }));
    writeR(root, 'ROLD01.jpg', 'old');
    writeI(root, 'INEW02.jpg', buildIBuffer({ size: 55, deletedAtMs: recentAt, originalPath: 'C:\\Photos\\a.jpg' }));
    writeR(root, 'RNEW02.jpg', 'new');
    const r = RB.resolveRecycleBinItem({ originalPath: 'C:\\Photos\\a.jpg', size: 55, deletedAfterMs: Date.now(), binRoots });
    expect(r.status).toBe('resolved');
    expect(r.rPath.endsWith('$RNEW02.jpg')).toBe(true);
  });

  it('11b/12. repeated same-path deletes: ambiguous when several are recent -> unresolved', () => {
    const { root, binRoots } = fresh();
    const a = Date.now() - 2000;
    const b = Date.now() - 1000;
    writeI(root, 'IA001.jpg', buildIBuffer({ size: 55, deletedAtMs: a, originalPath: 'C:\\Photos\\a.jpg' }));
    writeR(root, 'RA001.jpg', 'a');
    writeI(root, 'IB002.jpg', buildIBuffer({ size: 55, deletedAtMs: b, originalPath: 'C:\\Photos\\a.jpg' }));
    writeR(root, 'RB002.jpg', 'b');
    const r = RB.resolveRecycleBinItem({ originalPath: 'C:\\Photos\\a.jpg', size: 55, deletedAfterMs: Date.now(), binRoots });
    expect(r.status).toBe('unresolved');
    expect(r.reason).toMatch(/Ambiguous/);
  });

  it('13. same-name different-directory files are distinct (full path disambiguates)', () => {
    const { root, binRoots } = fresh();
    writeI(root, 'IA001.jpg', buildIBuffer({ size: 55, originalPath: 'C:\\Photos\\a.jpg' }));
    writeR(root, 'RA001.jpg', 'a');
    writeI(root, 'IB002.jpg', buildIBuffer({ size: 55, originalPath: 'C:\\Backup\\a.jpg' }));
    writeR(root, 'RB002.jpg', 'b');
    const r = RB.resolveRecycleBinItem({ originalPath: 'C:\\Backup\\a.jpg', size: 55, binRoots });
    expect(r.status).toBe('resolved');
    expect(r.rPath.endsWith('$RB002.jpg')).toBe(true);
  });

  it('12b. ambiguous matches without recency info -> unresolved (never guesses)', () => {
    const { root, binRoots } = fresh();
    writeI(root, 'IA001.jpg', buildIBuffer({ size: 55, originalPath: 'C:\\Photos\\a.jpg' }));
    writeR(root, 'RA001.jpg', 'a');
    writeI(root, 'IB002.jpg', buildIBuffer({ size: 55, originalPath: 'C:\\Photos\\a.jpg' }));
    writeR(root, 'RB002.jpg', 'b');
    const r = RB.resolveRecycleBinItem({ originalPath: 'C:\\Photos\\a.jpg', size: 55, binRoots });
    expect(r.status).toBe('unresolved');
  });

  it('malformed $I entries are skipped during resolution', () => {
    const { root, binRoots } = fresh();
    fs.writeFileSync(path.join(root, '$IBAD.jpg'), Buffer.from('garbage bytes here', 'ascii'));
    writeI(root, 'IGOOD.jpg', buildIBuffer({ size: 55, originalPath: 'C:\\Photos\\ok.jpg' }));
    writeR(root, 'RGOOD.jpg', 'ok');
    const r = RB.resolveRecycleBinItem({ originalPath: 'C:\\Photos\\ok.jpg', size: 55, binRoots });
    expect(r.status).toBe('resolved');
    expect(r.rPath.endsWith('$RGOOD.jpg')).toBe(true);
  });

  it('normalizeVolume derives the drive from an absolute path', () => {
    expect(RB.normalizeVolume('c:\\Users\\a\\b.txt')).toBe('C:');
    expect(RB.normalizeVolume('D:/x/y')).toBe('D:');
    expect(RB.normalizeVolume('relative/path')).toBeNull();
  });
});

describe('recycleBin — renderer access security contract (MB34)', () => {
  it('20. recycleBin.cjs is main-process only: no electron/ipcRenderer/preload exports', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'recycleBin.cjs'), 'utf8');
    expect(src).not.toMatch(/require\(['"]electron['"]\)/);
    expect(src).not.toMatch(/ipcRenderer/);
    expect(src).not.toMatch(/contextBridge/);
  });

  it('20b. preload exposes ONLY identity-based recovery APIs (no fs/shell/bin manipulation)', () => {
    const pre = fs.readFileSync(path.join(__dirname, '..', 'preload.cjs'), 'utf8');
    // Renderer recovery surface is limited to entryId+candidatePath over whitelisted channels.
    expect(pre).toMatch(/cleanup:recovery:(status|validate|restore|restoreMany)/);
    expect(pre).not.toMatch(/recycleBin/);
    expect(pre).not.toMatch(/ipcRenderer\.send|nodeIntegration|require\(['"]fs['"]\)/);
    // The e2e test bridge remains guarded.
    expect(pre).toMatch(/ARCHIVEMASTER_E2E === '1'/);
  });

  it('20c. main recovery IPC is additive and identity-based (no arbitrary paths)', () => {
    const main = fs.readFileSync(path.join(__dirname, '..', 'main.cjs'), 'utf8');
    expect(main).toMatch(/cleanup:recovery:(status|validate|restore|restoreMany)/);
    expect(main).not.toMatch(/cleanup:recovery:restore.*payload\.path/i);
    expect(main).toMatch(/historyStore: cleanupHistoryStore/); // facade trusts persisted history
  });
});