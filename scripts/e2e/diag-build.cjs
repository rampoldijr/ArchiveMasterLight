// DIAGNOSTIC — REAL build finalization test (200 MB / 50 MB).
// Drives the real Electron app: New Project → configure → scan → plan → BUILD.
// Captures: UI state samples, main-process stdout, renderer console, and a
// physical filesystem probe of the output dir (report / .archive-state.json).
// Usage: node scripts/e2e/diag-build.cjs [--size 200] [--label diag200]
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE, DEST_BASE } = require('./config.cjs');

const args = process.argv.slice(2);
const sizeArg = args.includes('--size') ? Number(args[args.indexOf('--size') + 1]) : 200;
const labelArg = args.includes('--label') ? args[args.indexOf('--label') + 1] : `diag${sizeArg}`;
const MONITOR_MS = Number(args.includes('--monitor') ? args[args.indexOf('--monitor') + 1] : 900000);
const PROJ_NAME = `Diag ${labelArg}`;

const OUTPUT = path.join(DEST_BASE, PROJ_NAME);
const E2E_DIR = H.E2E_DIR;

function findMainLog() {
  const candidates = [
    path.join(os.homedir(), 'AppData', 'Roaming', 'archivemaster', 'archivemaster.log'),
    path.join(os.homedir(), 'AppData', 'Roaming', 'ArchiveMaster', 'archivemaster.log'),
    path.join(os.homedir(), 'AppData', 'Roaming', 'ArchiveMaster', 'logs', 'archivemaster.log'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

function tailFile(p, n = 60) {
  try {
    const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean);
    return lines.slice(-n);
  } catch { return []; }
}

function probeOutput() {
  if (!fs.existsSync(OUTPUT)) return { exists: false };
  const root = fs.readdirSync(OUTPUT, { withFileTypes: true });
  const discDirs = root.filter((d) => d.isDirectory() && / - DISC_\d+$/.test(d.name)).map((d) => d.name).sort();
  const files = root.filter((d) => d.isFile()).map((d) => d.name);
  const reports = files.filter((f) => /^build-report .*\.json$/i.test(f));
  const state = files.includes('.archive-state.json');
  const labels = files.includes('labels.pdf');
  const master = files.filter((f) => /^Catalog .*\.html$/i.test(f) && !/ - DISC_\d+\.html$/.test(f));
  const perDisc = {};
  for (const d of discDirs) {
    const dp = path.join(OUTPUT, d);
    let dataFiles = 0; let temps = 0; let hasCatalog = false; let thumbs = 0;
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (/^thumbs$/i.test(e.name)) { thumbs = fs.readdirSync(p).length; continue; } walk(p); }
        else if (/\.part$|\.tmp$/i.test(e.name)) temps += 1;
        else if (/^Catalog .* - DISC_\d+\.html$/i.test(e.name)) hasCatalog = true;
        else if (/\\thumbs\\/i.test(p)) thumbs += 1;
        else dataFiles += 1;
      }
    };
    walk(dp);
    perDisc[d] = { dataFiles, temps, hasCatalog, thumbs };
  }
  return {
    exists: true, discCount: discDirs.length, discDirs, reports, state, labels, master,
    rootFiles: files, perDisc,
  };
}

async function main() {
  const R = { suite: `diag-build ${labelArg}`, size: sizeArg, steps: {}, samples: [], errors: [] };
  const step = async (name, fn) => {
    try {
      const out = await fn();
      R.steps[name] = out === undefined ? 'OK' : out;
      console.log(`[PASS] ${name}`, typeof out === 'object' ? JSON.stringify(out).slice(0, 500) : (out ?? ''));
    } catch (e) {
      R.steps[name] = `FAIL: ${e.message}`;
      R.errors.push(`${name}: ${e.message}`);
      console.error(`[FAIL] ${name} :: ${e.message}`);
      throw e;
    }
  };

  console.log(`\n===== DIAG BUILD ${labelArg} (custom size ${sizeArg} MB) =====`);
  console.log(`Output target: ${OUTPUT}`);
  fs.rmSync(OUTPUT, { recursive: true, force: true });

  const mainOut = [];
  const mainErr = [];

  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
    const proc = ctx.app.process();
    proc.stdout.on('data', (d) => { mainOut.push(String(d).trim()); if (mainOut.length > 400) mainOut.shift(); });
    proc.stderr.on('data', (d) => { mainErr.push(String(d).trim()); if (mainErr.length > 200) mainErr.shift(); });

    await step('open-file-menu+new-project', async () => {
      await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
      await H.clickButton(win, 'File', 15000);
      await win.getByText('New Project', { exact: true }).first().click();
      await H.sleep(800);
    });

    await step('configure-project', async () => {
      const inputs = win.locator('input');
      const n = await inputs.count();
      let named = false;
      for (let i = 0; i < n; i++) {
        const el = inputs.nth(i);
        const val = await el.inputValue().catch(() => null);
        if (typeof val === 'string' && /^My Archive . \d{2}-\d{2}-\d{4}$/.test(val)) { await el.fill(PROJ_NAME); named = true; break; }
      }
      if (!named) throw new Error('project name input not found');
      await win.locator('input[placeholder*="Browse"]').first().fill(SOURCE);
      await win.locator('input[placeholder*="Browse"]').nth(1).fill(DEST_BASE);
    });

    await step('custom-size-mb', async () => {
      const nums = win.locator('input[type=number]');
      let target = null;
      for (let i = 0; i < await nums.count(); i++) {
        const el = nums.nth(i);
        const val = await el.inputValue().catch(() => null);
        if (val === '25' && await el.isVisible()) { target = el; break; }
      }
      if (!target) throw new Error('custom size input not found');
      await target.fill(String(sizeArg));
      const unitSelect = win.locator('select').first();
      if (await unitSelect.isVisible()) await unitSelect.selectOption('MB');
    });

    await step('scan-source', async () => {
      await H.clickButton(win, 'Scan Source', 10000);
      await win.locator('button:has-text("SAVE PROJECT")').first().waitFor({ state: 'visible', timeout: 600000 });
      await H.sleep(800);
    });

    await step('plan-ready', async () => {
      await win.locator('text=DISC_001').first().waitFor({ state: 'visible', timeout: 120000 });
      const txt = await win.evaluate(() => document.body.innerText);
      const discs = [...new Set([...txt.matchAll(/DISC_(\d+)/g)].map((m) => `DISC_${m[1]}`))];
      return { discs: discs.slice(0, 20), count: discs.length };
    });

    await step('build-archive', async () => {
      await H.clickButton(win, 'BUILD ARCHIVE');
      await H.sleep(1000);
    });

    // ---- Monitor loop ----
    console.log('\n----- MONITOR: sampling UI + filesystem every 2s -----');
    const deadline = Date.now() + MONITOR_MS;
    let completedByUi = false;
    let completedByLog = false;
    let lastSample = null;
    while (Date.now() < deadline) {
      const sample = {};
      try {
        const ui = await win.evaluate(() => {
          const t = document.body.innerText;
          const details = Array.from(document.querySelectorAll('details')).map((d) => ({ open: d.open }));
          const main = document.querySelector('main');
          const scrollable = Array.from(document.querySelectorAll('*')).filter((el) => {
            const s = getComputedStyle(el);
            return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1;
          }).slice(0, 8).map((el) => ({ tag: el.tagName, cls: (el.className && String(el.className).slice(0, 40)) || '', sh: el.scrollHeight, ch: el.clientHeight }));
          return {
            t, details,
            main: main ? { sh: main.scrollHeight, ch: main.clientHeight, st: main.scrollTop } : null,
            body: { sh: document.body.scrollHeight, ch: document.body.clientHeight },
            scrollable,
          };
        });
        sample.scroll = { main: ui.main, body: ui.body, scrollable: ui.scrollable };
        sample.detailsOpen = ui.details.map((d) => d.open);
        const hasBuildComplete = /Build complete/.test(ui.t);
        const hasBuilding = /Building . \d+%/.test(ui.t);
        const logMsg = /Archive build completed successfully/.test(ui.t);
        sample.hasBuildComplete = hasBuildComplete;
        sample.hasBuilding = hasBuilding;
        sample.logMsgVisible = logMsg;
        const stepMatch = /Current Step\n([^\n]+)/.exec(ui.t);
        sample.currentStep = stepMatch ? stepMatch[1] : null;
        const discMatch = /Disc\n(DISC_\d+)/.exec(ui.t);
        sample.currentDisc = discMatch ? discMatch[1] : null;
        const pctMatch = /Overall Progress\n(\d+)%/.exec(ui.t);
        sample.percent = pctMatch ? pctMatch[1] : null;
        const fcMatch = /(\d[\d,]*)\s*\/\s*(\d[\d,]*) files/.exec(ui.t);
        sample.filesCopied = fcMatch ? fcMatch[1] : null;
        sample.totalFiles = fcMatch ? fcMatch[2] : null;
        if (logMsg) completedByLog = true;
        if (hasBuildComplete) completedByUi = true;
      } catch (e) {
        sample.err = String(e).slice(0, 200);
      }
      sample.output = probeOutput();
      sample.elapsed = Math.round((Date.now() - deadline + MONITOR_MS) / 1000);
      const dbOutcome = await win.evaluate(() => {
        const el = document.querySelector('[data-last-build-outcome]');
        return el ? el.getAttribute('data-last-build-outcome') : null;
      }).catch(() => null);
      sample.dbOutcome = dbOutcome;
      R.samples.push(sample);
      lastSample = sample;
      const flag = completedByLog ? ' [LOG COMPLETE]' : completedByUi ? ' [UI COMPLETE]' : dbOutcome ? ` [TERMINAL ${dbOutcome}]` : '';
      console.log(
        `t=${sample.elapsed}s step=${sample.currentStep} disc=${sample.currentDisc} pct=${sample.percent}% ` +
        `files=${sample.filesCopied}/${sample.totalFiles} logVisible=${sample.logMsgVisible} ` +
        `detailsOpen=${JSON.stringify(sample.detailsOpen)} outDiscs=${sample.output.exists ? sample.output.discCount : '-'} ` +
        `report=${sample.output.exists ? sample.output.reports.length : '-'} state=${sample.output.exists ? sample.output.state : '-'} outcome=${dbOutcome}${flag}`
      );
      if (completedByUi || dbOutcome) {
        await H.sleep(5000);
        const fin = probeOutput();
        R.steps['post-complete-probe'] = fin;
        R.steps['terminal-outcome'] = dbOutcome || (completedByUi ? 'completed' : null);
        console.log('Post-terminal probe:', JSON.stringify({ discCount: fin.discCount, reports: fin.reports, state: fin.state, labels: fin.labels, master: fin.master }, null, 1));
        break;
      }
      await H.sleep(2000);
    }

    const timedOut = !completedByUi && !completedByLog && !lastSample?.dbOutcome;
    R.steps['completion-detected'] = { completedByUi, completedByLog, terminalOutcome: lastSample?.dbOutcome || null, timedOut };
    R.steps['sample-count'] = R.samples.length;

    // ---- Final UI state: expand logs and read full log content ----
    try {
      await win.evaluate(() => {
        const details = document.querySelectorAll('details');
        for (const d of details) { if (!d.open) d.open = true; }
      });
      await H.sleep(500);
      const finalTxt = await win.evaluate(() => document.body.innerText);
      const logLines = finalTxt.split('\n').filter((l) => /\[\d{2}:\d{2}:\d{2}\]/.test(l) || /success|warn|error/i.test(l));
      R.steps['renderer-log-lines'] = logLines.slice(-30);
      R.steps['final-ui-markers'] = {
        hasBuildComplete: /Build complete/.test(finalTxt),
        hasCompletedMsg: /Archive build completed successfully/.test(finalTxt),
        currentStep: (/Current Step\n([^\n]+)/.exec(finalTxt) || [])[1] || null,
      };
    } catch (e) { R.errors.push(`final ui read: ${e.message}`); }

    // ---- Physical final probe ----
    await H.sleep(1000);
    R.steps['final-output-probe'] = probeOutput();

    // ---- Main-process log tail ----
    const logPath = findMainLog();
    if (logPath) {
      const tail = tailFile(logPath, 80);
      R.steps['main-log-tail'] = tail;
      R.steps['main-log-path'] = logPath;
      console.log('\n----- MAIN PROCESS LOG TAIL -----');
      tail.slice(-40).forEach((l) => console.log(l));
    } else {
      R.errors.push('main log file not found');
    }

    R.steps['main-stdout-tail'] = mainOut.slice(-40);
    R.steps['main-stderr-tail'] = mainErr.slice(-20);
    if (ctx.consoleErrors.length) R.steps['renderer-console-errors'] = ctx.consoleErrors.slice(0, 15);
  } finally {
    H.saveResults(R);
    await H.closeApp(ctx);
  }

  console.log(`\n===== DIAG BUILD ${labelArg} COMPLETE =====`);
  console.log('Results written to', path.join(E2E_DIR, 'results.json'));
}

main().catch((e) => { console.error('DIAG FAILED:', e.message); process.exit(1); });