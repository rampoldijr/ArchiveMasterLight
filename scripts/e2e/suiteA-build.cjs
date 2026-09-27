// 14.7 — E2E SUITE A: REAL BUILD LIFECYCLE
// New Project defaults → configure → Scan → SAVE PROJECT → plan (3 DISCs) →
// BUILD (full pipeline) with mid-build Save → dynamic report contract →
// physical reconciliation math → thumbnails on disk → no temp leftovers.
// Output dir is pre-created empty ON PURPOSE to also lock collision suffixing.
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { SOURCE, DEST_BASE, PROJECT_NAME, PROJECT_A_PATH, locateOutput } = require('./config.cjs');

async function main() {
  const R = { suite: 'A-build', steps: {}, errors: [] };
  const step = async (name, fn) => {
    try {
      const out = await fn();
      R.steps[name] = out === undefined ? 'OK' : out;
      console.log(`[PASS] ${name}`, typeof out === 'object' ? JSON.stringify(out).slice(0, 400) : (out ?? ''));
    } catch (e) {
      R.steps[name] = `FAIL: ${e.message}`;
      R.errors.push(`${name}: ${e.message}`);
      console.error(`[FAIL] ${name} :: ${e.message}`);
      throw e;
    }
  };

  await H.ensureDirs();
  H.setAnswer('project:saveDialog', { canceled: false, filePath: PROJECT_A_PATH });
  // clean up any previous runs
  try {
    for (const d of fs.readdirSync(DEST_BASE, { withFileTypes: true })) {
      if (d.isDirectory() && new RegExp(`^${PROJECT_NAME}(-\\d+)?$`, 'i').test(d.name)) {
        fs.rmSync(path.join(DEST_BASE, d.name), { recursive: true, force: true });
      }
    }
  } catch {}
  // deterministic collision: pre-create the natural output folder
  const naturalOutput = path.join(DEST_BASE, PROJECT_NAME);
  fs.mkdirSync(naturalOutput, { recursive: true });

  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
    await step('open-file-menu+new-project', async () => {
      await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
      await H.clickButton(win, 'File', 15000);
      await win.getByText('New Project', { exact: true }).first().click();
      await H.sleep(800);
    });

    await step('defaults-thumbnails-on-quality-20', async () => {
      const cb = win.locator('label:has-text("Generate thumbnails") input[type=checkbox]');
      await cb.waitFor({ state: 'visible', timeout: 5000 });
      if (!(await cb.isChecked())) throw new Error('generateThumbnails default is not ON');
      const q = Number(await win.locator('label:has-text("Quality") input[type=number]').first().inputValue());
      if (q !== 20) throw new Error(`quality default ${q} != 20`);
      return 20;
    });

    await step('configure-project', async () => {
      const inputs = win.locator('input');
      const n = await inputs.count();
      let named = false;
      for (let i = 0; i < n; i++) {
        const el = inputs.nth(i);
        const val = await el.inputValue().catch(() => null);
        if (typeof val === 'string' && /^My Archive – \d{2}-\d{2}-\d{4}$/.test(val)) { await el.fill(PROJECT_NAME); named = true; break; }
      }
      if (!named) throw new Error('project name input not found');
      await win.locator('input[placeholder*="Browse"]').first().fill(SOURCE);
      await win.locator('input[placeholder*="Browse"]').nth(1).fill(DEST_BASE);
    });

    await step('custom-profile-200mb', async () => {
      // Default profile is already "custom" with customSize=25, so the Custom Size input is already visible.
      // Set to 200 MB: large enough to hold every file (incl. 100MB.bin) so the build COMPLETES
      // while still producing multiple DISCs (5 for the 0.6GB dataset).
      const nums = win.locator('input[type=number]');
      let target = null;
      for (let i = 0; i < await nums.count(); i++) {
        const el = nums.nth(i);
        const val = await el.inputValue().catch(() => null);
        if (val === '25' && await el.isVisible()) { target = el; break; }
      }
      if (!target) throw new Error('custom size input not found');
      await target.fill('200');
      // Also set the unit to MB
      const unitSelect = win.locator('select').first();
      if (await unitSelect.isVisible()) {
        await unitSelect.selectOption('MB');
      }
    });

    await step('scan-source', async () => {
      await H.clickButton(win, 'Scan Source', 10000);
      await win.locator('button:has-text("SAVE PROJECT")').first().waitFor({ state: 'visible', timeout: 600000 });
      await H.sleep(800);
    });

    await step('save-project-real-click', async () => {
      await H.clickButton(win, 'SAVE PROJECT');
      await H.sleep(1500);
      if (!fs.existsSync(PROJECT_A_PATH)) throw new Error('.archive missing');
      const j = JSON.parse(fs.readFileSync(PROJECT_A_PATH, 'utf8'));
      if (j.thumbnailQuality !== 20 || j.generateThumbnails !== true || !j.sourceFolders[0].includes('Geral')) {
        throw new Error(`saved project mismatch: q=${j.thumbnailQuality} t=${j.generateThumbnails}`);
      }
      return { saved: true };
    });

    await step('plan-multi-disc', async () => {
      await win.locator('text=DISC_001').first().waitFor({ state: 'visible', timeout: 120000 });
      await H.sleep(1000);
      const txt = await win.evaluate(() => document.body.innerText);
      const discs = [...new Set([...txt.matchAll(/DISC_(\d+)/g)].map((m) => `DISC_${m[1]}`))];
      if (discs.length < 2) throw new Error(`plan discs=${discs.length}, expected >=2 with 50MB custom size`);
      return discs.slice(0, 15);
    });

    await step('build-with-midbuild-save', async () => {
      await H.clickButton(win, 'BUILD ARCHIVE');
      // Wait for the build to actually start (renderer reflects running state).
      await win.waitForFunction(() => {
        const el = document.querySelector('[data-build-status]');
        return el && el.getAttribute('data-build-status') === 'running';
      }, null, { timeout: 30000 }).catch(() => {});
      const deadline = Date.now() + 40 * 60 * 1000;
      let saveClicked = false;
      let outcome = null;
      while (Date.now() < deadline) {
        outcome = await win.evaluate(() => {
          const el = document.querySelector('[data-last-build-outcome]');
          return el ? el.getAttribute('data-last-build-outcome') : null;
        }).catch(() => null);
        if (outcome) break;
        if (!saveClicked) {
          const txt = await win.evaluate(() => document.body.innerText).catch(() => '');
          if (/Pause/i.test(txt)) {
            const s = win.getByRole('button', { name: 'Save', exact: true }).first();
            if (await s.isVisible().catch(() => false) && await s.isEnabled().catch(() => false)) {
              await s.click({ timeout: 3000 }).catch(() => {});
              saveClicked = true; R.steps['save-current-operation-mid-build'] = 'clicked';
            }
          }
        }
        await H.sleep(2000);
      }
      if (outcome !== 'completed') {
        throw new Error(`build terminal outcome = ${outcome || 'TIMEOUT'}; expected "completed"`);
      }
      const fin = await win.evaluate(() => document.body.innerText);
      if (!/Build complete/.test(fin)) throw new Error('Build complete not visible in UI');
      return { midBuildSave: saveClicked, outcome };
    });

    await step('dynamic-report-contract', async () => {
      const outDir = locateOutput();
      const entries = fs.readdirSync(outDir);
      const reports = entries.filter((f) => /^build-report - .*\.json$/i.test(f));
      if (reports.length !== 1) throw new Error(`reports=${JSON.stringify(reports)}`);
      const repName = reports[0];
      if (repName !== `build-report - ${path.basename(outDir)}.json`) {
        throw new Error(`report name does not mirror output base: ${repName}`);
      }
      if (entries.includes('build-report.json')) throw new Error('legacy build-report.json present');
      const rep = JSON.parse(fs.readFileSync(path.join(outDir, repName), 'utf8'));
      if (rep.projectName !== path.basename(outDir)) throw new Error(`report projectName=${rep.projectName}`);
      if (rep.thumbnailQuality !== 20 || rep.thumbnailGenerationEnabled !== true) throw new Error('report thumbnail fields wrong');
      if (rep.totalFiles !== rep.filesCopied) throw new Error(`copied mismatch ${rep.filesCopied}/${rep.totalFiles}`);
      if ((rep.errors || []).length !== 0) throw new Error('report errors non-zero');
      R.steps['report-summary'] = { filesCopied: rep.filesCopied, thumbs: rep.thumbnailCount };
      return { report: repName, base: path.basename(outDir), qualityInReport: rep.thumbnailQuality };
    });

    await step('physical-reconciliation-math', async () => {
      const outDir = locateOutput();
      let planned = null;
      const repFile = fs.readdirSync(outDir).find((f) => /^build-report - .*\.json$/i.test(f));
      const rep = JSON.parse(fs.readFileSync(path.join(outDir, repFile), 'utf8'));
      planned = rep.totalFiles;

      let temps = 0;
      const discStats = [];
      const discDirs = fs.readdirSync(outDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && / - DISC_\d+$/.test(d.name));
      if (discDirs.length === 0) throw new Error('no disc folders');
      const baseOut = path.basename(outDir);
      for (const d of discDirs) {
        let data = 0; let thumbs = 0; let catalogHtml = 0;
        const discLabel = /DISC_\d+$/.exec(d.name)[0];
        const exactCatalog = `Catalog ${baseOut} - ${discLabel}.html`;
        const walk = (dir) => {
          for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) {
              if (/^thumbs$/i.test(e.name)) continue; // counted separately below
              walk(p);
            } else if (/\.part$|\.tmp$/i.test(e.name)) temps += 1;
            else if (/\\thumbs\\/i.test(p)) thumbs += 1;
            else if (e.name === exactCatalog) catalogHtml += 1;
            else if (/\.archive$/i.test(e.name)) { /* embedded project file */ }
            else data += 1;
          }
        };
        walk(d.path || path.join(outDir, d.name));
        // thumbs live under <disc>\thumbs\** — recount them explicitly
        const thumbsDir = path.join(d.path || path.join(outDir, d.name), 'thumbs');
        if (fs.existsSync(thumbsDir)) thumbs = fs.readdirSync(thumbsDir).length;
        discStats.push({ disc: d.name, data, thumbs, catalogHtml });
      }
      const totalData = discStats.reduce((s, x) => s + x.data, 0);
      if (temps !== 0) throw new Error(`${temps} temp files left`);
      if (totalData !== planned) throw new Error(`physical data ${totalData} != planned ${planned}`);
      // root artifacts: dynamic report (+ labels.pdf when enabled)
      const rootFiles = fs.readdirSync(outDir).filter((f) => fs.statSync(path.join(outDir, f)).isFile());
      if (!rootFiles.some((f) => /^labels\.pdf$/i.test(f))) throw new Error('labels.pdf missing at root');
      R.steps['reconciliation-detail'] = { planned, totalData, discs: discStats.length, thumbsTotal: discStats.reduce((s, x) => s + x.thumbs, 0) };
      return { planned, physicalData: totalData, discs: discStats.length };
    });

    await step('disc-folders-exist', async () => {
      const outDir = locateOutput();
      const discs = fs.readdirSync(outDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && / - DISC_\d+$/.test(d.name)).map((d) => d.name);
      if (discs.length < 3) throw new Error(`physical discs=${discs.length}`);
      return discs;
    });

    R.steps['output-dir'] = path.basename(locateOutput());
  } finally {
    if (ctx.consoleErrors.length) R.steps['renderer-console-errors'] = ctx.consoleErrors.slice(0, 15);
    H.saveResults(R);
    await H.closeApp(ctx);
  }
  console.log('\nSUITE A COMPLETE');
}

main().catch((e) => { console.error('SUITE A FAILED:', e.message); process.exit(1); });
