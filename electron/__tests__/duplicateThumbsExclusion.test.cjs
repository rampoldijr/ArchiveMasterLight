const fs=require('fs/promises'), path=require('path'), os=require('os');
const { analyzeDuplicates } = require('../duplicateEngine.cjs');

describe('duplicateEngine — thumbs exclusion', ()=>{
  let tmp;
  beforeEach(async()=>{
    tmp=await fs.mkdtemp(path.join(os.tmpdir(), 'am-thumbs-'));
    await fs.mkdir(path.join(tmp,'DISC_001','thumbs'),{recursive:true});
    await fs.writeFile(path.join(tmp,'DISC_001','photo.heic'),'heic-content');
    await fs.writeFile(path.join(tmp,'DISC_001','thumbs','photo.jpg'),'thumb-content');
    await fs.writeFile(path.join(tmp,'DISC_001','other.txt'),'hello');
  });
  afterEach(async()=>{ await fs.rm(tmp,{recursive:true,force:true}); });

  it('ignores files inside thumbs/ for exact duplicates', async()=>{
    const res=await analyzeDuplicates(tmp);
    expect(res.ok).toBe(true);
    const allPaths=res.groups.flatMap(g=>g.files.map(f=>f.path));
    // thumbs file should not be in any group nor counted as file
    expect(allPaths.some(p=>p.includes('thumbs'))).toBe(false);
    // also totalFiles should not include thumbs
    // totalFiles is number of files discovered (excluding thumbs)
    expect(res.totalFiles).toBe(2); // photo.heic + other.txt, not thumb
  });

  it('isThumbsPath check is case-insensitive', async()=>{
    await fs.mkdir(path.join(tmp,'DISC_002','THUMBS'),{recursive:true});
    await fs.writeFile(path.join(tmp,'DISC_002','THUMBS','a.jpg'),'x');
    const res=await analyzeDuplicates(tmp);
    const allPaths=res.groups.flatMap(g=>g.files.map(f=>f.path));
    expect(allPaths.some(p=>p.toLowerCase().includes('thumbs'))).toBe(false);
  });
});
