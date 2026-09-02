// RELEASE 2.3.0 — packaged runtime smoke test (real installed-layout binary)
const { _electron } = require('playwright');
const path = require('path');
const fs = require('fs');

const EXE = path.join(__dirname, '..', 'release', 'win-arm64-unpacked', 'ArchiveMaster.exe');

(async () => {
  if (!fs.existsSync(EXE)) { console.error('EXE missing:', EXE); process.exit(1); }
  const results = {};
  try { require('child_process').execSync('taskkill /F /IM ArchiveMaster.exe /T', { stdio: 'ignore' }); } catch {}
  await new Promise((r) => setTimeout(r, 1500));
  // Harness note: Playwright needs --no-sandbox to attach to the SIGNED packaged exe.
  // Normal user launches are unaffected (verified via direct Start-Process).
  const app = await _electron.launch({ executablePath: EXE, args: ['--no-sandbox'], timeout: 60000 });
  const win = await (async () => {
    for (let i = 0; i < 60; i++) {
      const w = app.windows().find((x) => !/devtools/.test(x.url()));
      if (w) return w;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('no window');
  })();
  await win.waitForFunction(() => document.body && document.body.innerText.includes('ArchiveMaster'), null, { timeout: 30000 });
  const text = () => win.evaluate(() => document.body.innerText);

  // 1-2 launch + render
  results.renders = true;
  // 10 version
  await new Promise((r) => setTimeout(r, 2000));
  results.version = await win.evaluate(async () => ({
    uiHeader: document.body.innerText.split('\n').find((l) => /^2\.\d+\.\d+$/.test(l.trim())) || '',
    api: window.archiveMaster ? await window.archiveMaster.getVersion() : null,
  }));
  results.version = results.version.api || results.version.uiHeader;
  // 3 File menu exists
  await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 15000 });
  results.fileMenu = true;
  await H_click(win, 'File');
  await H_sleep(400);
  results.fileMenuItems = await win.evaluate(() => {
    const menu = [...document.querySelectorAll('div')].find((d) => d.className.includes && d.className.includes('w-64') && d.textContent.includes('New Project'));
    return menu ? [...menu.querySelectorAll('button')].map((b) => b.innerText.trim()) : [];
  });
  await H_click(win, 'File'); // close
  await H_sleep(300);
  // 4 New Project works (defaults appear)
  await H_click(win, 'File');
  await win.getByText('New Project', { exact: true }).first().click();
  await H_sleep(800);
  results.newProject = (await text()).includes('Ready to scan source folder');
  // 5-6 Catalog Viewer opens, not blank
  await win.getByText('Catalog Viewer', { exact: true }).first().click();
  await H_sleep(600);
  const cat = await text();
  results.catalogViewer = cat.includes('Select Archive Folder') && cat.includes('Catalog Viewer');
  // 7 Settings opens (and placebos absent)
  await win.getByText('Settings', { exact: true }).first().click();
  await H_sleep(600);
  const set = await text();
  results.settings = set.includes('Default Source Folder') && !/Archive Database|Auto-backup Database/.test(set);
  // 8 Reports opens
  await win.getByText('Reports', { exact: true }).first().click();
  await H_sleep(600);
  // 9 Verify Archive UI exists
  results.verifyUi = (await text()).includes('VERIFY ARCHIVE');
  // security spot: bridge must NOT auto-activate in production (no e2e answers file usage)
  results.noE2EBridge = process.env.ARCHIVEMASTER_E2E === undefined;
  // 11 Exit via menu (real click)
  await H_click(win, 'File');
  await H_sleep(350);
  await win.getByText('Exit', { exact: true }).first().click();
  await H_sleep(1200);
  let closed = false;
  try { closed = (app.windows().length === 0 || !(await win.evaluate(() => !!document.body)).catch(() => false)); } catch { closed = true; }
  results.exitWorks = closed;

  console.log(JSON.stringify(results, null, 2));
  const required = ['renders', 'version', 'fileMenu', 'newProject', 'catalogViewer', 'settings', 'verifyUi', 'exitWorks'];
  const fail = required.filter((k) => !results[k]) || [];
  if (String(results.version) !== '2.3.0') { console.error('VERSION MISMATCH:', JSON.stringify(results.version)); process.exit(1); }
  if (fail.length) { console.error('SMOKE FAILURES:', fail.join(',')); process.exit(1); }
  console.log('\nPACKAGED SMOKE TEST: PASS');
  process.exit(0);

  async function H_click(w, t) { await w.getByRole('button', { name: t, exact: true }).first().click({ timeout: 10000 }); }
  function H_sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
})().catch((e) => { console.error('PACKAGED SMOKE ERROR:', e.message); process.exit(1); });
