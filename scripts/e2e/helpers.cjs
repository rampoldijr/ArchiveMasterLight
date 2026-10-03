// Shared helpers for ArchiveMaster real-runtime E2E (Playwright Electron).
const { _electron } = require('playwright');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..');
const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const ANSWERS_PATH = path.join(E2E_DIR, 'dialog-answers.json');
const RESULTS_PATH = path.join(E2E_DIR, 'results.json');
const E2E_SETTINGS_PATH = path.join(E2E_DIR, 'e2e-settings.json');

function ensureDirs() {
  fs.mkdirSync(E2E_DIR, { recursive: true });
  fs.writeFileSync(E2E_SETTINGS_PATH, JSON.stringify({ language: 'en', theme: 'dark' }, null, 2));
}

function setAnswer(channel, payload) {
  ensureDirs();
  let all = {};
  try { all = JSON.parse(fs.readFileSync(ANSWERS_PATH, 'utf8')); } catch {}
  all[channel] = payload;
  fs.writeFileSync(ANSWERS_PATH, JSON.stringify(all, null, 2));
}

function loadResults() {
  try { return JSON.parse(fs.readFileSync(RESULTS_PATH, 'utf8')); } catch { return {}; }
}

function saveResults(results) {
  ensureDirs();
  fs.writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2));
}

async function freePort5173() {
  const { execSync } = require('child_process');
  try {
    const netstatOut = execSync('netstat -ano', { encoding: 'utf8' });
    const pids = [...new Set(
      netstatOut.split('\n')
        .map(l => l.trim())
        .filter(l => l.includes(':5173') && (l.includes('LISTENING') || l.includes('ESTABLISHED')))
        .map(l => l.split(/\s+/).pop().trim())
        .filter(pid => pid && /^\d+$/.test(pid) && pid !== '0')
    )];
    for (const pid of pids) {
      try { execSync(`taskkill /F /PID ${pid} /T`, { stdio: 'ignore' }); } catch {}
    }
    if (pids.length) await sleep(1200);
  } catch {}
}

async function httpOk() {
  return new Promise((resolve) => {
    const http = require('http');
    const req = http.get('http://localhost:5173/', (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.on('error', () => resolve(false));
    req.setTimeout(2000, () => { req.destroy(); resolve(false); });
  });
}

async function portFree() {
  return new Promise((resolve) => {
    const net = require('net');
    const s = net.connect(5173, '127.0.0.1', () => { s.destroy(); resolve(false); });
    s.on('error', () => resolve(true));
    s.setTimeout(800, () => { s.destroy(); resolve(true); });
  });
}

async function startPreviewServer() {
  if (await httpOk()) {
    return { kill: () => {}, exitCode: null };
  }
  await freePort5173();
  const deadlineFree = Date.now() + 10000;
  while (Date.now() < deadlineFree) {
    if (await portFree()) break;
    await sleep(500);
  }
  const proc = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', '5173', '--strictPort'], {
    cwd: REPO,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let serverOutput = '';
  proc.stdout.on('data', (d) => { serverOutput += d; });
  proc.stderr.on('data', (d) => { serverOutput += d; });
  // readiness must hold twice, 600ms apart, and process must stay alive
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (proc.exitCode === null && (await httpOk()) && (await sleep(600).then(httpOk)) && proc.exitCode === null) return proc;
    await sleep(300);
  }
  console.error('preview server output:', serverOutput);
  try { proc.kill(); } catch {}
  throw new Error('preview server failed to start');
}

async function launchApp(extraEnv = {}) {
  ensureDirs();
  const server = await startPreviewServer();
  const app = await _electron.launch({
    args: ['.'],
    cwd: REPO,
    env: { ...process.env, ARCHIVEMASTER_E2E: '1', ARCHIVEMASTER_SETTINGS_PATH: E2E_SETTINGS_PATH, ...extraEnv },
    timeout: 60000,
  });
  const win = await (async () => {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const wins = app.windows();
      const main = wins.find(w => /localhost:5173/.test(w.url()));
      if (main) return main;
      await sleep(300);
    }
    throw new Error('main app window (localhost:5173) never appeared; windows=' + app.windows().map(w => w.url()).join(' | '));
  })();
  const consoleErrors = [];
  win.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
  win.on('pageerror', (e) => consoleErrors.push('pageerror: ' + String(e).slice(0, 300)));
  await win.setViewportSize({ width: 1680, height: 1020 });
  // wait for actual React render, reload once if blank
  const ready = await win
    .waitForFunction(() => document.body && document.body.innerText.includes('ArchiveMaster'), null, { timeout: 20000 })
    .then(() => true)
    .catch(() => false);
  if (!ready) {
    consoleErrors.push('[harness] blank window — reloading once');
    await win.reload();
    await win
      .waitForFunction(() => document.body && document.body.innerText.includes('ArchiveMaster'), null, { timeout: 20000 })
      .catch(() => {});
  }
  const stillBlank = !(await win.evaluate(() => !!(document.body && document.body.innerText.includes('ArchiveMaster'))).catch(() => true));
  if (stillBlank) {
    const url = win.url();
    let htmlHead = '';
    try { htmlHead = await win.evaluate(() => document.documentElement.outerHTML.slice(0, 300)); } catch {}
    try { await win.screenshot({ path: path.join(E2E_DIR, `blank-${Date.now()}.png`) }); } catch {}
    console.error('[harness] BLANK WINDOW', JSON.stringify({ url, consoleErrors, htmlHead }));
    throw new Error('renderer did not mount; see harness log above');
  }
  await win.waitForTimeout(1200);
  return { app, win, server, consoleErrors };
}

async function closeApp(ctx) {
  try { await ctx.app.close(); } catch {}
  try { ctx.server.kill(); } catch {}
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function clickText(win, text, exact = false) {
  const loc = win.getByText(text, { exact });
  await loc.first().click({ timeout: 10000 });
}

async function buttonByText(win, text) {
  const exact = win.getByRole('button', { name: text, exact: true });
  if (await exact.count() > 0) return exact.first();
  return win.getByRole('button', { name: text }).first();
}

async function clickButton(win, text, timeout = 10000) {
  const btn = await buttonByText(win, text);
  await btn.click({ timeout });
}

// MB46 P2: the Analysis Options UI now defaults Minimum size to 1 KB. The E2E
// suites analyse tiny fixture files (< 1 KB), so each suite explicitly clears the
// minimum-size field (0 = unlimited) before starting an analysis. Idempotent.
async function clearMinSize(win) {
  const input = win.locator('input[aria-label="Minimum size value"]');
  if (await input.count()) {
    await input.fill('');
    await input.dispatchEvent('change');
  }
}

module.exports = {
  _electron, REPO, E2E_DIR, ANSWERS_PATH, RESULTS_PATH,
  ensureDirs, setAnswer, loadResults, saveResults,
  launchApp, closeApp, sleep, clickText, clickButton, buttonByText, clearMinSize,
};
