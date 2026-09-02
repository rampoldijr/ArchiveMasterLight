const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const { getViewerCapabilities, resolveRelative, listCatalogs, loadCatalogFiles } = require('../catalogViewer.cjs');
const { safeResolve, isProtectedCatalogPath } = require('../catalogSecurity.cjs');

describe('catalog viewer — capability classification (catalogability != previewability)', () => {
  it('All file types are catalogable', () => {
    const samples = [
      { name:'a.jpg', extension:'jpg', type:'image' },
      { name:'b.heic', extension:'heic', type:'image' },
      { name:'c.pdf', extension:'pdf', type:'document' },
      { name:'d.mp4', extension:'mp4', type:'video' },
      { name:'e.txt', extension:'txt', type:'document' },
      { name:'f.exe', extension:'exe', type:'executable' },
      { name:'noext', extension:'', type:'file' },
      { name:'u.xyz', extension:'xyz', type:'file' },
    ];
    for (const s of samples) {
      const caps = getViewerCapabilities(s);
      expect(caps.catalogable).toBe(true);
    }
  });
  it('HEIC flagged for in-memory WIC preview', () => {
    const caps = getViewerCapabilities({ name:'a.heic', extension:'heic', type:'image' });
    expect(caps.heicPreview).toBe(true);
    expect(caps.previewable).toBe(true);
  });
  it('EXE preview false but catalogable true and openable true', () => {
    const caps = getViewerCapabilities({ name:'a.exe', extension:'exe', type:'executable' });
    expect(caps.catalogable).toBe(true);
    expect(caps.previewable).toBe(false);
    expect(caps.openable).toBe(true);
  });
  it('PDF previewable', () => {
    const caps = getViewerCapabilities({ name:'a.pdf', extension:'pdf', type:'document' });
    expect(caps.previewable).toBe(true);
  });
});

describe('catalog viewer — relative path resolution', () => {
  it('archive moved to another root still resolves relative', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'am-viewer-'));
    const disc = path.join(tmp, 'DISC_001');
    await fs.mkdir(disc, { recursive:true });
    await fs.writeFile(path.join(disc,'hello.txt'), 'hello');
    const rel = 'DISC_001/hello.txt';
    const resolved = resolveRelative(tmp, rel);
    expect(resolved).toBe(path.join(tmp, 'DISC_001','hello.txt'));
    // Move archive root (rename)
    const tmp2 = tmp + '_moved';
    await fs.rename(tmp, tmp2);
    const resolved2 = resolveRelative(tmp2, rel);
    expect(resolved2).toBe(path.join(tmp2,'DISC_001','hello.txt'));
    const st = await fs.stat(resolved2);
    expect(st.isFile()).toBe(true);
    await fs.rm(tmp2, { recursive:true, force:true });
  });
  it('absolute path rejected', () => {
    const r = resolveRelative('C:/archive', 'C:/windows/system.exe');
    expect(r).toBeNull();
  });
  it('traversal rejected', () => {
    const r = resolveRelative('C:/archive', '../evil.txt');
    expect(r).toBeNull();
  });
  it('protected catalog infrastructure isProtected', () => {
    expect(isProtectedCatalogPath('C:/archive','DISC_001/catalog.html')).toBe(true);
    expect(isProtectedCatalogPath('C:/archive','build-report.json')).toBe(true);
    expect(isProtectedCatalogPath('C:/archive','.archive-state.json')).toBe(true);
    expect(isProtectedCatalogPath('C:/archive','labels.pdf')).toBe(true);
    expect(isProtectedCatalogPath('C:/archive','DISC_001/hello.txt')).toBe(false);
  });
  it('thumbnail != original: relPath distinct from thumb path', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'am-viewer-thumb-'));
    const disc = path.join(tmp, 'DISC_001');
    await fs.mkdir(path.join(disc,'thumbs'), { recursive:true });
    await fs.writeFile(path.join(disc,'photo.jpg'), 'fake');
    await fs.writeFile(path.join(disc,'thumbs','photo.jpg'), 'thumb');
    const files = await loadCatalogFiles(tmp, 'DISC_001').catch(()=>[]);
    // Original should be loadable, thumb dir should be skipped
    const hasPhoto = files.some(f=> f.name==='photo.jpg');
    const hasThumbEntry = files.some(f=> f.relPath.includes('thumbs'));
    expect(hasPhoto).toBe(true);
    expect(hasThumbEntry).toBe(false);
    await fs.rm(tmp,{recursive:true,force:true});
  });
});
