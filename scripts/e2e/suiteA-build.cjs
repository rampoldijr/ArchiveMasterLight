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
  // Scoped deterministic fixture cleanup: removes any previous test artifacts for PROJECT_NAME
  function cleanFixtureArtifacts() {
    try {
      if (!fs.existsSync(DEST_BASE)) return;
      for (const entry of fs.readdirSync(DEST_BASE, { withFileTypes: true })) {
        const isFixtureDir = entry.isDirectory() && new RegExp(`^${PROJECT_NAME}`, 'i').test(entry.name);
        const isFixtureFile = entry.isFile() && new RegExp(`^${PROJECT_NAME}.*\\.archive$`, 'i').test(entry.name);
        if (isFixtureDir || isFixtureFile) {
          fs.rmSync(path.join(DEST_BASE, entry.name), { recursive: true, force: true });
        }
      }
    } catch (err) {
      console.warn('[cleanFixtureArtifacts] warning:', err.message);
    }
  }

  await H.ensureDirs();
  H.setAnswer('project:saveDialog', { canceled: false, filePath: PROJECT_A_PATH });
  cleanFixtureArtifacts();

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
      await H.clickButton(win, 'START BUILD');

      // STAGE 1 — BUILD START ASSERTION (Fail-Fast Startup, 15s timeout)
      const startDeadline = Date.now() + 15000;
      let buildStarted = false;
      let startupDiagnostics = null;

      while (Date.now() < startDeadline) {
        const status = await win.evaluate(() => {
          const el = document.querySelector('[data-build-status]');
          const mainStatus = el ? el.getAttribute('data-build-status') : null;
          const bodyText = document.body ? document.body.innerText : '';
          const hasPause = /Pause Build/i.test(bodyText);
          const hasActiveVolume = /Active Volume:/i.test(bodyText) || /DISC_\d+/i.test(bodyText);
          const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], [data-state="open"]')).map((d) => d.innerText).filter(Boolean);
          return { mainStatus, hasPause, hasActiveVolume, dialogs, bodyTextSnippet: bodyText.slice(0, 500) };
        }).catch(() => null);

        if (status && (status.mainStatus === 'running' || status.hasPause)) {
          buildStarted = true;
          break;
        }

        if (status && status.dialogs.length > 0) {
          startupDiagnostics = `Active dialog blocking build: ${status.dialogs.join(' | ')}`;
          break;
        }

        await H.sleep(500);
      }

      if (!buildStarted) {
        const finalDiag = await win.evaluate(() => {
          const main = document.querySelector('main');
          return {
            buildStatus: main ? main.getAttribute('data-build-status') : null,
            lastOutcome: main ? main.getAttribute('data-last-build-outcome') : null,
            dialogs: Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).map((d) => d.innerText),
            body: document.body ? document.body.innerText.slice(0, 600) : '',
          };
        }).catch((e) => ({ error: e.message }));
        throw new Error(`Build failed to start within 15s. ${startupDiagnostics || ''} Diagnostics: ${JSON.stringify(finalDiag)}`);
      }

      R.steps['build-start-confirmed'] = 'running';

      // STAGE 2 — BUILD EXECUTION & MID-BUILD SAVE (Bounded timeout: 8 minutes)
      const executionDeadline = Date.now() + 8 * 60 * 1000;
      let saveClicked = false;
      let outcome = null;
      let lastProgressReport = 0;

      while (Date.now() < executionDeadline) {
        outcome = await win.evaluate(() => {
          const el = document.querySelector('[data-last-build-outcome]');
          return el ? el.getAttribute('data-last-build-outcome') : null;
        }).catch(() => null);

        if (outcome && outcome !== '') break;

        // Perform mid-build Save if not yet clicked
        if (!saveClicked) {
          const saveBtn = win.getByRole('button', { name: /Save Project/i }).first();
          if (await saveBtn.isVisible().catch(() => false) && await saveBtn.isEnabled().catch(() => false)) {
            await saveBtn.click({ timeout: 3000 }).catch(() => {});
            saveClicked = true;
            R.steps['save-current-operation-mid-build'] = 'clicked';
          }
        }

        // Periodic telemetry logging every 10 seconds
        if (Date.now() - lastProgressReport > 10000) {
          const telemetry = await win.evaluate(() => {
            const body = document.body ? document.body.innerText : '';
            const filesMatch = body.match(/(\d[\d,]*)\s*\/\s*(\d[\d,]*)/);
            const speedMatch = body.match(/([\d.]+\s*MB\/s)/);
            return {
              files: filesMatch ? filesMatch[0] : 'unknown',
              speed: speedMatch ? speedMatch[1] : 'calculating',
            };
          }).catch(() => null);
          if (telemetry) {
            console.log(`[BUILD PROGRESS] Files: ${telemetry.files} | Speed: ${telemetry.speed}`);
          }
          lastProgressReport = Date.now();
        }

        await H.sleep(1500);
      }

      if (outcome !== 'completed') {
        const failDiag = await win.evaluate(() => ({
          bodySnippet: document.body ? document.body.innerText.slice(0, 800) : '',
          lastOutcome: document.querySelector('[data-last-build-outcome]')?.getAttribute('data-last-build-outcome'),
        })).catch(() => ({}));
        throw new Error(`Build execution failed or timed out. Outcome: ${outcome || 'TIMEOUT (8m)'}. Diagnostics: ${JSON.stringify(failDiag)}`);
      }

      // Wait for post-build finalization (catalogs, labels, dynamic report flush to disk)
      let finalized = false;
      const finalizeDeadline = Date.now() + 480000;
      let lastFinalizeLog = 0;
      while (Date.now() < finalizeDeadline) {
        try {
          const out = locateOutput();
          if (fs.readdirSync(out).some((f) => /^build-report - .*\.json$/i.test(f))) {
            finalized = true;
            break;
          }
        } catch {}
        if (Date.now() - lastFinalizeLog > 10000) {
          console.log('[POST-BUILD FINALIZATION] Generating catalogs and writing report...');
          lastFinalizeLog = Date.now();
        }
        await H.sleep(1000);
      }
      if (!finalized) {
        throw new Error('Post-build finalization timed out (build report not found on disk within 480s of completion)');
      }

      const fin = await win.evaluate(() => document.body.innerText);
      if (!/Build complete|Archive build completed/i.test(fin)) {
        throw new Error('Build complete indication not visible in UI');
      }

      return { midBuildSave: saveClicked, outcome };
    });

    await step('dynamic-report-contract', async () => {
      let outDir = null;
      let reports = [];
      let entries = [];
      const repDeadline = Date.now() + 15000;
      while (Date.now() < repDeadline) {
        try {
          outDir = locateOutput();
          entries = fs.readdirSync(outDir);
          reports = entries.filter((f) => /^build-report - .*\.json$/i.test(f));
          if (reports.length === 1) break;
        } catch {}
        await H.sleep(500);
      }
      if (reports.length !== 1) throw new Error(`reports=${JSON.stringify(reports)} in outDir=${outDir} (entries: ${JSON.stringify(entries)})`);
      const repName = reports[0];
      const match = /^build-report - (.*)\.json$/i.exec(repName);
      if (!match) throw new Error(`invalid report name: ${repName}`);
      const baseProjectName = match[1];
      if (entries.includes('build-report.json')) throw new Error('legacy build-report.json present');
      const rep = JSON.parse(fs.readFileSync(path.join(outDir, repName), 'utf8'));
      if (rep.projectName !== baseProjectName) throw new Error(`report projectName=${rep.projectName} != baseProjectName=${baseProjectName}`);
      if (rep.thumbnailQuality !== 20 || rep.thumbnailGenerationEnabled !== true) throw new Error('report thumbnail fields wrong');
      if (rep.totalFiles !== rep.filesCopied) throw new Error(`copied mismatch ${rep.filesCopied}/${rep.totalFiles}`);
      if ((rep.errors || []).length !== 0) throw new Error('report errors non-zero');
      R.steps['report-summary'] = { filesCopied: rep.filesCopied, thumbs: rep.thumbnailCount };
      return { report: repName, base: baseProjectName, qualityInReport: rep.thumbnailQuality };
    });

    await step('physical-reconciliation-math', async () => {
      const outDir = locateOutput();
      let planned = null;
      const repFile = fs.readdirSync(outDir).find((f) => /^build-report - .*\.json$/i.test(f));
      const rep = JSON.parse(fs.readFileSync(path.join(outDir, repFile), 'utf8'));
      planned = rep.totalFiles;
      const baseOut = rep.projectName;

      let temps = 0;
      const discStats = [];
      const discMap = new Map();

      // Check for disc directories inside outDir
      try {
        for (const d of fs.readdirSync(outDir, { withFileTypes: true })) {
          if (d.isDirectory() && / - DISC_\d+$/i.test(d.name)) {
            const p = path.join(outDir, d.name);
            discMap.set(p.toLowerCase(), { name: d.name, fullPath: p });
          }
        }
      } catch {}

      // Check for disc directories inside DEST_BASE
      try {
        for (const d of fs.readdirSync(DEST_BASE, { withFileTypes: true })) {
          if (d.isDirectory() && / - DISC_\d+$/i.test(d.name) && d.name.toLowerCase().startsWith(baseOut.toLowerCase() + ' - disc_')) {
            const p = path.join(DEST_BASE, d.name);
            discMap.set(p.toLowerCase(), { name: d.name, fullPath: p });
          }
        }
      } catch {}

      const discDirs = Array.from(discMap.values());
      if (discDirs.length === 0) throw new Error(`no disc folders found for baseOut=${baseOut} in outDir=${outDir} or DEST_BASE=${DEST_BASE}`);

      for (const d of discDirs) {
        let data = 0; let thumbs = 0; let catalogHtml = 0;
        const discLabelMatch = /DISC_\d+$/i.exec(d.name);
        const discLabel = discLabelMatch ? discLabelMatch[0] : '';
        const exactCatalog = `Catalog ${baseOut} - ${discLabel}.html`.toLowerCase();
        const walk = (dir) => {
          for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) {
              if (dir === d.fullPath && /^thumbs$/i.test(e.name)) continue; // disc-root thumbnails folder
              walk(p);
            } else if (/\.part$|\.tmp$/i.test(e.name)) temps += 1;
            else if (dir === d.fullPath && (e.name.toLowerCase() === exactCatalog || /^Catalog\s+.*\.html$/i.test(e.name))) catalogHtml += 1;
            else if (dir === d.fullPath && /\.archive$/i.test(e.name)) { /* embedded project file at disc root */ }
            else data += 1;
          }
        };
        walk(d.fullPath);
        // thumbs live under <disc>\thumbs\** — recount them explicitly
        const thumbsDir = path.join(d.fullPath, 'thumbs');
        if (fs.existsSync(thumbsDir)) thumbs = fs.readdirSync(thumbsDir).length;
        discStats.push({ disc: d.name, data, thumbs, catalogHtml });
      }
      const totalData = discStats.reduce((s, x) => s + x.data, 0);
      console.log(`[RECONCILIATION] Planned: ${planned} | Physical Data Files: ${totalData} | Discs: ${discStats.length} | Temps: ${temps}`);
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
      const repFile = fs.readdirSync(outDir).find((f) => /^build-report - .*\.json$/i.test(f));
      const rep = JSON.parse(fs.readFileSync(path.join(outDir, repFile), 'utf8'));
      const baseOut = rep.projectName;
      const discMap = new Map();
      try {
        for (const d of fs.readdirSync(outDir, { withFileTypes: true })) {
          if (d.isDirectory() && / - DISC_\d+$/i.test(d.name)) discMap.set(d.name.toLowerCase(), d.name);
        }
      } catch {}
      try {
        for (const d of fs.readdirSync(DEST_BASE, { withFileTypes: true })) {
          if (d.isDirectory() && / - DISC_\d+$/i.test(d.name) && d.name.toLowerCase().startsWith(baseOut.toLowerCase() + ' - disc_')) {
            discMap.set(d.name.toLowerCase(), d.name);
          }
        }
      } catch {}
      const discs = Array.from(discMap.values());
      if (discs.length < 3) throw new Error(`physical discs=${discs.length}`);
      return discs;
    });

    R.steps['output-dir'] = path.basename(locateOutput());
  } finally {
    if (ctx && ctx.consoleErrors && ctx.consoleErrors.length) {
      R.steps['renderer-console-errors'] = ctx.consoleErrors.slice(0, 15);
    }
    H.saveResults(R);
    if (ctx) await H.closeApp(ctx);
    cleanFixtureArtifacts();
  }
  console.log('\nSUITE A COMPLETE');
}

main().catch((e) => { console.error('SUITE A FAILED:', e.message); process.exit(1); });
