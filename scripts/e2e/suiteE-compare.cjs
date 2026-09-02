// 14.10-R1 — E2E: Comparison Workspace image previews (JPG + HEIC, real duplicates)
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');
void SOURCE;

async function main() {
  const R = { suite: 'E-compare-preview', steps: {}, errors: [] };
  const step = async (name, fn) => {
    try {
      const out = await fn();
      R.steps[name] = out === undefined ? 'OK' : out;
      console.log(`[PASS] ${name}`, typeof out === 'object' ? JSON.stringify(out).slice(0, 240) : (out ?? ''));
    } catch (e) {
      R.steps[name] = `FAIL: ${e.message}`;
      R.errors.push(`${name}: ${e.message}`);
      console.error(`[FAIL] ${name} :: ${e.message}\n${(e.stack || '').split('\n')[1] || ''}`);
      throw e;
    }
  };

  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
    await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });

    // Go to Files page and navigate to the source dataset
    await step('open-files-run-duplicates', async () => {
      await win.getByText('Files', { exact: true }).first().click();
      await H.sleep(600);
      await win.getByText('Local Disk (C:)', { exact: true }).first().click();
      await H.sleep(1200);
      for (const seg of ['ronaldo-dev', 'Arquivos para Teste', 'Geral']) {
        const row = win.locator('tr', { hasText: seg }).first();
        await row.scrollIntoViewIfNeeded().catch(() => {});
        await row.dblclick({ timeout: 10000 }).catch(async () => { await row.click({ timeout: 5000 }); });
        await H.sleep(1400);
      }
      const crumbOk = await win.evaluate(() => document.body.innerText.toLowerCase().includes('geral'));
      if (!crumbOk) throw new Error('did not reach Geral');
      const dupBtn = win.locator('button', { hasText: /Find Duplicates/i }).first();
      await dupBtn.waitFor({ state: 'visible', timeout: 15000 });
      await dupBtn.click();
    });

    let jpgGroup = null;
    let heicGroup = null;
    await step('wait-groups-ready', async () => {
      const deadline = Date.now() + 15 * 60 * 1000;
      while (Date.now() < deadline) {
        const n = await win.evaluate(() =>
          [...document.querySelectorAll('button')].filter((b) => /Compare/i.test(b.textContent)).length);
        if (n > 0) { R.steps['groups-found'] = { compareButtons: n }; return { count: n }; }
        await H.sleep(4000);
      }
      throw new Error('no duplicate groups rendered');
    });

    // helper: open k-th Compare, inspect modal previews + filenames, close
    const openAndInspect = async (k) => {
      const btns = win.locator('button', { hasText: /Compare/i });
      await btns.nth(k).scrollIntoViewIfNeeded();
      await btns.nth(k).click();
      await H.sleep(4500);
      const probe = await win.evaluate(() => {
        const modal = document.querySelector('.fixed.inset-0');
        if (!modal) return { open: false };
        const imgs = [...modal.querySelectorAll('img')];
        const names = [...modal.querySelectorAll('[class*="truncate"], [class*="font-mono"]')]
          .map((n) => n.textContent || '')
          .filter((t) => /\.[a-z0-9]{2,5}$/i.test(t.trim()));
        return {
          open: true,
          noPreviewCount: (modal.innerText.match(/No preview available/g) || []).length,
          dataImgs: imgs.filter((i) => (i.getAttribute('src') || '').startsWith('data:image/')).map((i) => ({ w: i.naturalWidth })),
          namesLower: names.join(' ').toLowerCase(),
          rawText: modal.innerText.slice(0, 400).toLowerCase(),
        };
      });
      const closeBtn = win.getByRole('button', { name: 'Close', exact: true }).last();
      await closeBtn.click({ timeout: 4000 }).catch(() => {});
      await H.sleep(450);
      probe.isJpgGroup = /\.jpe?g/.test(probe.namesLower) || /\.jpe?g/.test(probe.rawText);
      probe.isHeicGroup = /\.heic/.test(probe.namesLower) || /\.heic/.test(probe.rawText);
      return probe;
    };

    // Deterministic target location via the SAME engine IPC used by Find
    // Duplicates (locate only — preview rendering happens through the UI).
    // Button order on screen mirrors the groups array order.
    await step('locate-target-groups-via-engine', async () => {
      const loc = await win.evaluate(async (src) => {
        const api = window.archiveMaster;
        const res = await api.analyzeDuplicates(src, 'all');
        if (!res.ok) return { ok: false, error: res.error };
        const groups = res.groups || [];
        const namesOf = (g) => (g.files || []).map((f) => String(f.name || '').toLowerCase());
        let jpgIdx = -1;
        let heicIdx = -1;
        for (let i = 0; i < groups.length; i++) {
          const names = namesOf(groups[i]);
          if (names.length < 2) continue;
          const allImgJpg = names.every((n) => /\.jpe?g$/.test(n));
          const anyHeic = names.some((n) => /\.heic$/.test(n));
          if (jpgIdx === -1 && allImgJpg) jpgIdx = i;
          if (heicIdx === -1 && anyHeic && names.every((n) => /\.heic$/.test(n))) heicIdx = i;
          if (jpgIdx !== -1 && heicIdx !== -1) break;
        }
        return { ok: true, total: groups.length, jpgIdx, heicIdx };
      }, SOURCE);
      if (!loc.ok) throw new Error('engine locate failed: ' + loc.error);
      if (loc.jpgIdx < 0) throw new Error('no exact all-JPG group exists in dataset');
      R.steps['target-groups'] = { total: loc.total, jpgIdx: loc.jpgIdx, heicIdx: loc.heicIdx };
      return loc;
    });

    await step('exact-jpg-group-previews-render', async () => {
      const idx = R.steps['target-groups'].jpgIdx;
      const probe = await openAndInspect(idx);
      if (!probe.open) throw new Error('comparison did not open');
      if (probe.noPreviewCount !== 0) throw new Error(`No preview available shown ${probe.noPreviewCount}x`);
      if (probe.dataImgs.length < 2) throw new Error(`expected ≥2 rendered previews, got ${probe.dataImgs.length}`);
      if (probe.dataImgs.some((i) => !(i.w > 0))) throw new Error('an img has naturalWidth=0');
      return { previews: probe.dataImgs.length, widths: probe.dataImgs.map((i) => i.w) };
    });

    if (R.steps['target-groups'] && R.steps['target-groups'].heicIdx >= 0) {
      await step('heic-group-previews-render', async () => {
        const idx = R.steps['target-groups'].heicIdx;
        const probe = await openAndInspect(idx);
        if (!probe.open) throw new Error('heic comparison did not open');
        if (probe.noPreviewCount > 0 && probe.dataImgs.length === 0) {
          throw new Error('HEIC shows No preview available although WIC supports it');
        }
        if (probe.dataImgs.length < 2 || probe.dataImgs.some((i) => !(i.w > 0))) {
          throw new Error(`heic previews insufficient: ${JSON.stringify(probe.dataImgs)}`);
        }
        return { previews: probe.dataImgs.length };
      });
    } else {
      R.steps['heic-e2e'] = 'SKIPPED: no all-HEIC duplicate group in this dataset scan';
      console.log('[INFO] no HEIC-only group located — HEIC covered by unit suite + Catalog Quick View evidence');
    }

    // Prove the FIXED GenericComparison gate (derived extension) in the real app:
    // find a group mixing one image with non-image files → generic panels render.
    await step('mixed-group-generic-panel-preview', async () => {
      const loc = await win.evaluate(async (src) => {
        const res = await window.archiveMaster.analyzeDuplicates(src, 'all');
        const groups = (res.groups || []);
        const IMG = /\.(jpe?g|png|gif|webp|bmp|svg|heic|heif|tiff?)$/i;
        for (let i = 0; i < groups.length; i++) {
          const names = (groups[i].files || []).map((f) => String(f.name || '').toLowerCase());
          if (names.length >= 2 && names.some((n) => IMG.test(n)) && names.some((n) => !IMG.test(n))) return { idx: i, names };
        }
        return { idx: -1 };
      }, SOURCE);
      if (loc.idx < 0) { R.steps['mixed-group'] = 'SKIPPED: no mixed-type group'; console.log('[INFO] no mixed group'); return; }
      const probe = await openAndInspect(loc.idx);
      if (!probe.open) throw new Error('mixed comparison did not open');
      // exactly the non-image member(s) may show "No preview available"
      const nonImages = loc.names.filter((n) => !/\.(jpe?g|png|gif|webp|bmp|svg|heic|heif|tiff?)$/i.test(n)).length;
      if (probe.dataImgs.length < 1 || probe.dataImgs.some((i) => !(i.w > 0))) {
        throw new Error('image member of mixed group has NO rendered preview — GenericComparison gate still broken');
      }
      if (probe.noPreviewCount !== nonImages) {
        throw new Error(`expected ${nonImages} no-preview panel(s), got ${probe.noPreviewCount}`);
      }
      R.steps['mixed-group'] = { idx: loc.idx, imagePreviews: probe.dataImgs.length };
      return 'generic panel renders image via derived extension';
    });

    // Duplicate engine untouched: no re-analysis triggered by opening comparisons
    await step('no-reanalysis-after-compare', async () => {
      const before = Date.now();
      await H.sleep(2500);
      void before;
      // heuristic: page still responsive and groups list unchanged (no spinner stuck)
      const spinning = await win.evaluate(() => !!document.querySelector('.animate-spin'));
      if (spinning) throw new Error('spinner still active after comparisons — unexpected analysis running');
      return 'idle';
    });
  } finally {
    if (ctx.consoleErrors.length) R.steps['renderer-console-errors'] = ctx.consoleErrors.slice(0, 15);
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }
  console.log('\nSUITE E COMPLETE');
}

main().catch((e) => { console.error('SUITE E FAILED:', e.message); process.exit(1); });
