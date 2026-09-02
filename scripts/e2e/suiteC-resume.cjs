// 14.9 — E2E SUITE C: BUILD RESUME LIFECYCLE (real interruption + isolation)
// 1. New project, Detect Duplicates OFF, thumbnails ON @20 → scan → save →
//    BUILD → SIGKILL mid-copy.
// 2. Relaunch → reopen project → BUILD click → resume choice dialog →
//    Continue Build → completes; report.resumed === true; state file removed.
// 3. NEW-PROJECT ISOLATION: immediately create another project with the SAME
//    name/destination as the interrupted one and build it — it must start in a
//    fresh suffixed folder (never attempt the other project's state).
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { SOURCE, DEST_BASE } = require('./config.cjs');

const NAME = 'E2E Resume A';
const ARCHIVE_PATH = path.join(DEST_BASE, `${NAME}.archive`);

async function main() {
  const R = { suite: 'C-resume', steps: {}, errors: [] };
  const step = async (name, fn) => {
    try {
      const out = await fn();
      R.steps[name] = out === undefined ? 'OK' : out;
      console.log(`[PASS] ${name}`, typeof out === 'object' ? JSON.stringify(out).slice(0, 300) : (out ?? ''));
    } catch (e) {
      R.steps[name] = `FAIL: ${e.message}`;
      R.errors.push(`${name}: ${e.message}`);
      console.error(`[FAIL] ${name} :: ${e.message}`);
      throw e;
    }
  };

  await H.ensureDirs();
  // clean slate for this suite's folders
  fs.rmSync(path.join(DEST_BASE, NAME), { recursive: true, force: true });
  let idx = 1;
  while (true) {
    const cand = path.join(DEST_BASE, `${NAME}-${String(idx).padStart(2, '0')}`);
    if (!fs.existsSync(cand)) { break; }
    fs.rmSync(cand, { recursive: true, force: true });
    idx += 1;
  }
  fs.rmSync(ARCHIVE_PATH, { force: true });

  const safeEval = async (fn, fallback) => {
    try { return await fn(); }
    catch (e) {
      if (/has been closed|Target page/i.test(e.message)) {
        await H.sleep(800);
        try { return await fn(); } catch (e2) {
          if (/has been closed|Target page/i.test(e2.message)) return fallback;
          throw e2;
        }
      }
      throw e;
    }
  };
  const configure = async (win, projectName) => {
    const inputs = win.locator('input');
    const n = await inputs.count();
    for (let i = 0; i < n; i++) {
      const el = inputs.nth(i);
      const val = await el.inputValue().catch(() => null);
      if (typeof val === 'string' && /^My Archive – \d{2}-\d{2}-\d{4}$/.test(val)) { await el.fill(projectName); return true; }
    }
    return false;
  };
  const setCustom15 = async (win) => {
    await win.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Custom');
      if (b) b.click();
    });
    await H.sleep(350);
    const nums = win.locator('input[type=number]');
    for (let i = 0; i < await nums.count(); i++) {
      const el = nums.nth(i);
      if ((await el.inputValue()) === '25' && await el.isVisible()) { await el.fill('1.5'); break; }
    }
  };
  const setDupsOff = async (win) => {
    const cb = win.locator('label:has-text("Detect Duplicates") input[type=checkbox]');
    if (await cb.count() && await cb.first().isChecked()) await cb.first().uncheck();
    await H.sleep(250);
  };

  // ═══ SESSION 1: build then abrupt kill ═══
  H.setAnswer('project:saveDialog', { canceled: false, filePath: ARCHIVE_PATH });
  let ctx = await H.launchApp();
  try {
    const win = ctx.win;
    await step('s1-new-project-dups-off', async () => {
      await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
      await H.clickButton(win, 'File', 15000);
      await win.getByText('New Project', { exact: true }).first().click();
      await H.sleep(800);
      if (!(await configure(win, NAME))) throw new Error('name input missing');
      await win.locator('input[placeholder*="Browse"]').first().fill(SOURCE);
      await win.locator('input[placeholder*="Browse"]').nth(1).fill(DEST_BASE);
      await setDupsOff(win);
      const q = Number(await win.locator('label:has-text("Quality") input[type=number]').first().inputValue());
      if (q !== 20) throw new Error(`quality ${q} != 20`);
      await setCustom15(win);
      return { dupsOff: true, quality: q };
    });

    await step('s1-scan-save-build', async () => {
      await H.clickButton(win, 'Scan Source', 10000);
      await win.locator('button:has-text("SAVE PROJECT")').first().waitFor({ state: 'visible', timeout: 600000 });
      await H.sleep(800);
      await H.clickButton(win, 'SAVE PROJECT');
      await H.sleep(1200);
      if (!fs.existsSync(ARCHIVE_PATH)) throw new Error('.archive not saved');
      await H.clickButton(win, 'BUILD ARCHIVE');
    });

    await step('s1-abrupt-kill-mid-copy', async () => {
      // wait until copy is meaningfully underway
      const deadline = Date.now() + 180000;
      let pct = 0;
      while (Date.now() < deadline) {
        const txt = await safeEval(() => win.evaluate(() => document.body.innerText), '');
        pct = Number(txt.match(/(\d+)%/)?.[1] ?? 0);
        if (pct >= 18) break;
        await H.sleep(500);
      }
      if (pct < 10) throw new Error('build never reached 10% before kill window closed');
      R.steps['kill-at-percent'] = pct;
      // hard-kill the Electron process tree (power-loss simulation)
      try { ctx.app.process().kill('SIGKILL'); } catch { /* may already be gone */ }
      await H.sleep(1500);
      try { require('child_process').execSync('taskkill /F /IM ArchiveMaster.exe /T', { stdio: 'ignore' }); } catch {}
      await H.sleep(1000);
      // checkpoint atomicity evidence: canonical state parses after SIGKILL
      const outDir = path.join(DEST_BASE, NAME);
      const st = JSON.parse(fs.readFileSync(path.join(outDir, '.archive-state.json'), 'utf8'));
      if (!Array.isArray(st.copied) || st.copied.length < 5) throw new Error(`checkpoint too small: ${st.copied?.length}`);
      if (!st.projectId) throw new Error('checkpoint lacks projectId binding');
      return { killedAtPct: pct, checkpointFiles: st.copied.length, hasProjectId: !!st.projectId };
    });
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }

  // ═══ SESSION 2: reopen → resume dialog → continue → completion ═══
  H.setAnswer('project:openDialog', { canceled: false, filePath: ARCHIVE_PATH });
  ctx = await H.launchApp();
  try {
    const win = ctx.win;
    await step('s2-reopen-and-resume-continue', async () => {
      await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
      await H.clickButton(win, 'File', 15000);
      await win.getByText('Open Project', { exact: true }).first().click();
      await H.sleep(2000);
      await H.clickButton(win, 'BUILD ARCHIVE', 15000);
      // resume-choice dialog must appear (no silent resume)
      const contBtn = win.getByRole('button', { name: 'Continue Project', exact: true });
      await contBtn.waitFor({ state: 'visible', timeout: 20000 });
      await contBtn.click();
      // completion
      const deadline = Date.now() + 40 * 60 * 1000;
      while (Date.now() < deadline) {
        const txt = await safeEval(() => win.evaluate(() => document.body.innerText), '');
        if (/Archive build completed successfully/i.test(txt)) break;
        if (/Cannot resume previous build/.test(txt)) throw new Error('resume rejected on unchanged source!');
        await H.sleep(4000);
      }
      const fin = await win.evaluate(() => document.body.innerText);
      if (!/Archive build completed successfully/i.test(fin)) throw new Error('resumed build did not complete');
      // report contract: resumed flag + full copy
      const outDir = path.join(DEST_BASE, NAME);
      const repName = fs.readdirSync(outDir).find((f) => /^build-report - .*\.json$/i.test(f));
      const rep = JSON.parse(fs.readFileSync(path.join(outDir, repName), 'utf8'));
      if (rep.resumed !== true) throw new Error('report.resumed !== true');
      if (rep.filesCopied !== rep.totalFiles) throw new Error(`copied ${rep.filesCopied}/${rep.totalFiles}`);
      if (!fs.existsSync(path.join(outDir, 'labels.pdf'))) throw new Error('labels missing after resume');
      // state cleaned after success
      if (fs.existsSync(path.join(outDir, '.archive-state.json'))) throw new Error('.archive-state.json survived completion');
      return { resumed: true, filesCopied: rep.filesCopied };
    });
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }

  // ═══ SESSION 3: NEW-PROJECT ISOLATION against leftover interrupted folder ═══
  // Recreate an interrupted foreign state by building a tiny orphan state file
  // into the natural output folder of a DIFFERENT project id, then verify a new
  // project with the same name starts in a fresh suffixed folder instead of
  // attempting that state.
  ctx = await H.launchApp();
  try {
    const win = ctx.win;
    await step('s3-new-project-isolation', async () => {
      // plant a foreign interrupted state at the natural output folder
      const natural = path.join(DEST_BASE, 'E2E Isolation Target');
      fs.rmSync(natural, { recursive: true, force: true });
      fs.mkdirSync(natural, { recursive: true });
      fs.writeFileSync(path.join(natural, '.archive-state.json'), JSON.stringify({
        buildId: 'b_foreign', outputPath: natural, projectId: 'foreign-project-id',
        projectName: 'Someone Else', plan: { discs: [], totalFiles: 1 },
        copied: [], errors: [], paused: false,
        sourceFingerprint: 'aa', planFingerprint: 'bb', updatedAt: Date.now(),
      }));
      await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
      await H.clickButton(win, 'File', 15000);
      await win.getByText('New Project', { exact: true }).first().click();
      await H.sleep(700);
      if (!(await configure(win, 'E2E Isolation Target'))) throw new Error('name input missing');
      await win.locator('input[placeholder*="Browse"]').first().fill(SOURCE);
      await win.locator('input[placeholder*="Browse"]').nth(1).fill(DEST_BASE);
      await H.clickButton(win, 'Scan Source', 10000);
      await win.locator('button:has-text("BUILD ARCHIVE")').first().waitFor({ state: 'visible', timeout: 600000 });
      await H.sleep(600);
      await H.clickButton(win, 'BUILD ARCHIVE');
      // resume dialog must NOT appear for a foreign state; fresh suffixed folder used
      const dlgVisible = await win.getByRole('button', { name: 'Continue Project', exact: true })
        .isVisible({ timeout: 4000 }).catch(() => false);
      if (dlgVisible) throw new Error('foreign state offered for resume!');
      const deadline = Date.now() + 40 * 60 * 1000;
      while (Date.now() < deadline) {
        const txt = await safeEval(() => win.evaluate(() => document.body.innerText), '');
        if (/Archive build completed successfully/i.test(txt)) break;
        if (/Cannot resume previous build/.test(txt)) throw new Error('foreign-state resume attempted!');
        await H.sleep(4000);
      }
      const fin = await win.evaluate(() => document.body.innerText);
      if (!/Archive build completed successfully/i.test(fin)) throw new Error('isolation build did not complete');
      const suffixed = path.join(DEST_BASE, 'E2E Isolation Target-01');
      if (!fs.existsSync(suffixed)) throw new Error('fresh suffixed folder not used');
      if (fs.existsSync(path.join(natural, '.archive-state.json'))) {
        // foreign state must remain untouched
      } else {
        throw new Error('foreign project state was modified!');
      }
      fs.rmSync(suffixed, { recursive: true, force: true });
      fs.rmSync(natural, { recursive: true, force: true });
      return 'fresh -01 folder used; foreign state untouched';
    });
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }
  console.log('\nSUITE C COMPLETE');
}

main().catch((e) => { console.error('SUITE C FAILED:', e.message); process.exit(1); });
