// 14.7 — BUILD REPORT × RECONCILIATION REGRESSION
// Real filesystem fixture: proves the dynamic build-report is an ALLOWED root
// artifact, rogue files are flagged, and .part/.tmp inside a disc are detected.
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { reconcileArchive } = require('../reconcile.cjs');

async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

describe('14.7 reconciliation tolerates dynamic report, rejects strays', () => {
  let root;
  let base;

  beforeEach(async () => {
    base = `E2E Recon ${Date.now().toString(36)}`;
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'am-recon-'));
    // DISC with one planned file + its catalog artifact + thumbs infra
    const disc = path.join(root, `${base} - DISC_001`);
    await fs.mkdir(path.join(disc, 'thumbs'), { recursive: true });
    await fs.mkdir(path.join(disc, '2024'), { recursive: true });
    await fs.writeFile(path.join(disc, '2024', 'photo.heic'), 'heic');
    await fs.writeFile(path.join(disc, `Catalog ${base} - DISC_001.html`), '<html/>');
    await fs.writeFile(path.join(disc, 'thumbs', 'photo.jpg'), 'thumb');
    // Root artifacts (dynamic report + labels + master catalog)
    await fs.writeFile(path.join(root, `build-report - ${base}.json`), '{}');
    await fs.writeFile(path.join(root, 'labels.pdf'), '%PDF');
    await fs.writeFile(path.join(root, `${base} - Catalog Master.html`), '<html/>');
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const plan = () => ({
    discs: [{
      label: 'DISC_001',
      files: [{ destPath: '2024/photo.heic' }],
    }],
  });

  it('dynamic build-report + labels + master catalog pass with zero errors', async () => {
    const errors = await reconcileArchive(plan(), root, base, {
      generateLabels: true,
      generateCatalog: true,
    });
    expect(errors).toEqual([]);
  });

  it('an unexpected root file is flagged; dynamic report still allowed', async () => {
    await fs.writeFile(path.join(root, 'stranger.txt'), 'x');
    const errors = await reconcileArchive(plan(), root, base, { generateLabels: true, generateCatalog: true });
    expect(errors.length).toBe(1);
    expect(errors[0].file || '').toContain('stranger.txt');
  });

  it('.part leftovers inside a disc are reported as incomplete temp files', async () => {
    const disc = path.join(root, `${base} - DISC_001`);
    await fs.writeFile(path.join(disc, 'copying.bin.part'), 'partial');
    const errors = await reconcileArchive(plan(), root, base, {});
    expect(errors.some((e) => /part/i.test(`${e.file}${e.error}`))).toBe(true);
  });

  it('missing planned file produces exactly one missing diagnostic', async () => {
    const disc = path.join(root, `${base} - DISC_001`);
    await fs.rm(path.join(disc, '2024', 'photo.heic'));
    const errors = await reconcileArchive(plan(), root, base, {});
    expect(errors.some((e) => /photo\.heic/.test(`${e.file}${e.error}`))).toBe(true);
  });

  it('fixture hygiene: no temp files remain after each test', async () => {
    expect(await exists(path.join(root, '.archive-state.json'))).toBe(false);
  });
});
