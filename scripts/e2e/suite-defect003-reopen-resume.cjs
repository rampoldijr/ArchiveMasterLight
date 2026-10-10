// DEFECT-003A GUI regression — exact user lifecycle with real continuation.
//
// Create project → scan → start build → cancel after physical writes → save →
// New Project → Open Project → Resume Build → completion → independent physical
// reconciliation.
//
// Launches the PACKAGED/configured application when AM_PACKAGED_EXE is set,
// otherwise falls back to the dev app (helpers.launchApp). Evidence is written
// under docs/opencode/evidence 07/.../gui/.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');

const PACKAGED_EXE = process.env.AM_PACKAGED_EXE || null;
const EV = 'C:/ronaldo-dev/ArchiveMaster/docs/opencode/evidence 07/defect-003-implementation-and-regression';
const GUI = path.join(EV, 'gui');
for (const d of [path.join(GUI, 'screenshots'), path.join(GUI, 'filesystem'), path.join(GUI, 'logs')]) fs.mkdirSync(d, { recursive: true });

const TOTAL = 2800;
const SRC = fs.mkdtempSync(path.join(os.tmpdir(), 'd3fix-'));
const DEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'd3dest-'));
const DEST = path.join(DEST_ROOT, 'out');
const USERDATA = fs.mkdtempSync(path.join(os.tmpdir(), 'd3ud-'));
const PROJECT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'd3proj-'));
const ARCHIVE = path.join(PROJECT_DIR, 'My Archive - 10-10-2026.archive');
const STATE_PATH = path.join(DEST, '.archive-state.json');
fs.mkdirSync(DEST, { recursive: true });
const log = (m) => { const l = `[${new Date().toISOString()}] ${m}`; console.log(l); fs.appendFileSync(path.join(GUI, 'logs', 'suite.log'), l + '\n'); };
const R = { suite: 'defect003-reopen-resume', env: { packaged: !!PACKAGED_EXE, exe: PACKAGED_EXE, total: TOTAL }, items: {}, errors: [] };
const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); log(`[PASS] ${n} ${d || ''}`); };
const fail = (n, e) => { R.items[n] = 'FAIL: ' + e; R.errors.push(`${n}: ${e}`); log(`[FAIL] ${n} :: ${e}`); };
const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

let seed = 7;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
for (let g = 0; g < 56; g++) {
  const grp = path.join(SRC, g % 2 ? 'docs' : 'media', 'grp' + g);
  fs.mkdirSync(grp, { recursive: true });
  for (let i = 0; i < 50; i++) {
    const size = 1800 + Math.floor(rand() * 1800);
    const buf = crypto.randomBytes(size);
    fs.writeFileSync(path.join(grp, `f_${g}_${i}.${i % 2 ? 'txt' : 'bin'}`), buf);
  }
}

function stateOf() { try { return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')); } catch { return null; } }
function destPayloadCount() { let n = 0; (function w(d) { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const f = path.join(d, e.name); if (e.isDirectory()) w(f); else if (!/\.part$/.test(e.name)) n++; } })(DEST); return n; }
function snap(tag) {
  const s = stateOf();
  const o = { tag, at: new Date().toISOString(), copied: s && Array.isArray(s.copied) ? s.copied.length : 0, stateStatus: s && s.status, paused: s && s.paused, planTotal: s && s.plan && s.plan.totalFiles, destPayload: destPayloadCount() };
  fs.writeFileSync(path.join(GUI, 'filesystem', `snap-${tag}.json`), JSON.stringify(o, null, 2));
  return o;
}
async function waitFor(win, fn, timeout, step) { const start = Date.now(); while (Date.now() - start < timeout) { const v = await fn(win).catch(() => null); if (v) return v; await H.sleep(step || 300); } return null; }
async function body(win) { return await win.evaluate(() => document.body.innerText).catch(() => ''); }
async function attr(win, sel, a) { try { return await win.evaluate(([s, an]) => { const el = document.querySelector(s); return el ? el.getAttribute(an) : null; }, [sel, a]); } catch { return null; } }
async function ss(win, n) { try { await win.screenshot({ path: path.join(GUI, 'screenshots', n) }); } catch {} }
function sha(f) { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); }

async function launch() {
  if (PACKAGED_EXE) {
    H.ensureDirs();
    const app = await H._electron.launch({ executablePath: PACKAGED_EXE, args: [], env: { ...process.env, ARCHIVEMASTER_USER_DATA: USERDATA, ARCHIVEMASTER_E2E: '1' }, timeout: 90000 });
    const win = await (async () => { const dl = Date.now() + 40000; while (Date.now() < dl) { const ws = app.windows(); if (ws.length) return ws[0]; await H.sleep(300); } throw new Error('no window'); })();
    const consoleErrors = [];
    win.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
    win.on('pageerror', (e) => consoleErrors.push('pageerror: ' + String(e).slice(0, 300)));
    win.on('close', () => log('WINDOW CLOSED unexpectedly'));
    win.on('crash', () => log('RENDERER CRASH'));
    await win.setViewportSize({ width: 1680, height: 1020 });
    await win.waitForFunction(() => document.body && document.body.innerText.includes('ArchiveMaster'), null, { timeout: 20000 }).catch(() => {});
    await H.sleep(1200);
    return { app, win, server: null, consoleErrors };
  }
  const ctx = await H.launchApp({ ARCHIVEMASTER_USER_DATA: USERDATA });
  return ctx;
}
async function close(ctx) { try { await H.closeApp(ctx); } catch {} }

function copyAppLogs() {
  try { const p = path.join(USERDATA, 'logs', 'application.log'); if (fs.existsSync(p)) fs.copyFileSync(p, path.join(GUI, 'logs', 'application.log')); } catch {}
  try { const e = path.join(USERDATA, 'logs', 'error.log'); if (fs.existsSync(e)) fs.copyFileSync(e, path.join(GUI, 'logs', 'error.log')); } catch {}
  try { const h = path.join(USERDATA, 'error-history.json'); if (fs.existsSync(h)) fs.copyFileSync(h, path.join(GUI, 'filesystem', 'error-history.json')); } catch {}
}

async function main() {
  let ctx = null;
  try {
    H.setAnswer('project:saveDialog', { canceled: false, filePath: ARCHIVE });
    ctx = await launch();
    const win = ctx.win;

    // 1) New project
    await H.clickButton(win, 'File', 15000);
    await H.clickText(win, 'New Project');
    await H.sleep(700);
    const inputs = win.locator('input');
    for (let i = 0; i < await inputs.count(); i++) { const el = inputs.nth(i); const v = await el.inputValue().catch(() => null); if (typeof v === 'string' && /^My Archive . \d{2}-\d{2}-\d{4}$/.test(v)) { await el.fill('My Archive - 10-10-2026'); break; } }
    await win.locator('input[placeholder*="Browse"]').first().fill(SRC);
    await win.locator('input[placeholder*="Browse"]').nth(1).fill(DEST);
    await H.clearMinSize(win);

    // 2) Scan + plan
    await H.clickButton(win, 'SCAN SOURCE', 15000);
    const planReady = await waitFor(win, async (w) => { const t = await body(w); return /DISC_001/.test(t) && /START BUILD|BUILD ARCHIVE|SAVE PROJECT/i.test(t); }, 300000, 500);
    result('plan-ready', !!planReady, 'scan → plan ready');
    const allFileCounts = [...(await body(win)).matchAll(/([\d,]+)\s+files/g)].map((m) => Number(m[1].replace(/,/g, '')));
    const maxCount = allFileCounts.length ? Math.max(...allFileCounts) : -1;
    result('scan-count', maxCount === TOTAL, `planned files max=${maxCount} vs ${TOTAL} (matches: ${JSON.stringify(allFileCounts)})`);
    await ss(win, '1-plan.png');

    // 3) Save project
    await H.clickButton(win, 'SAVE PROJECT', 15000).catch(() => {});
    await H.sleep(1000);
    result('project-saved', fs.existsSync(ARCHIVE), ARCHIVE);
    await ss(win, '2-saved.png');

    // 4) Start build
    await H.clickButton(win, 'BUILD ARCHIVE', 20000).catch(() => H.clickButton(win, 'START BUILD', 20000));
    const running = await waitFor(win, async (w) => (await attr(w, '[data-build-status]', 'data-build-status')) === 'running', 60000, 400);
    result('build-running', !!running, `data-build-status=running (pre-cancel)`);

    // 5) Partial progress
    const partial = await waitFor(win, async () => { const s = stateOf(); return s && s.copied && s.copied.length >= 12 && s.copied.length < TOTAL && s.status !== 'COMPLETED' ? snap('pre-cancel') : null; }, 300000, 200);
    result('partial-progress', !!partial, `pre-cancel copied=${partial && partial.copied} destPayload=${partial && partial.destPayload}`);
    await ss(win, '3-building.png');

    // 6) Cancel via real GUI
    await H.clickButton(win, 'Cancel Build', 15000);
    await H.sleep(600);
    const dlgText = await body(win);
    const contractShown = /resumed later from this checkpoint/i.test(dlgText);
    const confirmBtn = win.getByRole('button', { name: 'Cancel Build', exact: true }).last();
    await confirmBtn.click();
    // Wait until the engine reports the run stopped (cancel is async; in-flight
    // workers may finish a few files while winding down).
    await waitFor(win, async (w) => { const st = await attr(w, '[data-build-status]', 'data-build-status'); return (st && st !== 'running') ? st : null; }, 60000, 400).catch(() => {});
    // Deterministic stability poll: two consecutive equal payload samples.
    let stableA = destPayloadCount(); let stableB = -1;
    for (let i = 0; i < 20; i++) { await H.sleep(1000); stableB = destPayloadCount(); if (stableB === stableA) break; stableA = stableB; }
    const postCancelA = snap('post-cancel');
    result('cancel-stops-copy', stableB === stableA && stableA < TOTAL, `payload stabilised A=${stableA} B=${stableB} (< ${TOTAL})`);
    result('cancel-contract-text', contractShown, 'cancel dialog describes resumable checkpoint');
    result('cancel-checkpoint-preserved', postCancelA.stateStatus !== 'COMPLETED' && postCancelA.copied > 0 && postCancelA.copied < TOTAL, `copied=${postCancelA.copied}/${TOTAL}`);
    await ss(win, '4-cancelled.png');

    // 7) Save, 8) New Project
    await H.clickButton(win, 'File');
    await H.clickText(win, 'Save Project');
    await H.sleep(1000);
    await H.clickButton(win, 'File');
    await H.clickText(win, 'New Project');
    await H.sleep(800);
    const maybeDialog = win.getByRole('alertdialog');
    if (await maybeDialog.count()) { await maybeDialog.getByRole('button').last().click().catch(() => {}); await H.sleep(400); }
    await ss(win, '5-new-project.png');

    // Open the exact saved project
    H.setAnswer('project:openDialog', { canceled: false, filePath: ARCHIVE });
    await H.clickButton(win, 'File');
    await H.clickText(win, 'Open Project');
    await H.sleep(2500);
    const maybeDialog2 = win.getByRole('alertdialog');
    if (await maybeDialog2.count()) { await maybeDialog2.getByRole('button').last().click().catch(() => {}); await H.sleep(400); }
    await ss(win, '6-reopened.png');
    const restored = await waitFor(win, async (w) => {
      const t = await body(w);
      const st = await attr(w, '[data-build-status]', 'data-build-status');
      const outc = await attr(w, '[data-last-build-outcome]', 'data-last-build-outcome');
      return /My Archive - 10-10-2026/.test(t) && st === 'paused' && outc === 'interrupted' ? { st, outc } : null;
    }, 60000, 400);
    result('reopen-restores-interrupted', !!restored, JSON.stringify(restored));
    const interruptedMsg = await waitFor(win, async (w) => /Interrupted operation detected/.test(await body(w)), 30000, 400);
    result('continuation-advertised', !!interruptedMsg, 'Interrupted operation detected … available');

    // 9/14) Resume Build visible + enabled (DEFECT-003A fix: restored shows Resume immediately)
    let resumeBtn = win.getByRole('button', { name: 'Resume Build', exact: true }).first();
    if (!(await resumeBtn.count())) resumeBtn = win.getByRole('button', { name: 'Resume Build' }).first();
    const resumeVisible = await waitFor(win, async (w) => { const b = w.getByRole('button', { name: 'Resume Build' }).first(); return (await b.count()) ? b : null; }, 30000, 300);
    result('resume-build-visible', !!resumeVisible, 'Resume Build control present after reopen');
    const enabled = resumeVisible ? await resumeVisible.isEnabled() : false;
    result('resume-build-enabled', !!enabled, 'Resume Build enabled');
    await ss(win, '7-resume-ready.png');

    // 15) Click Resume Build
    const preResume = snap('before-resume');
    await resumeBtn.click({ timeout: 15000 });
    // 16) engine actually reaches running via the real continuation path
    const resumedRunning = await waitFor(win, async (w) => (await attr(w, '[data-build-status]', 'data-build-status')) === 'running', 90000, 400);
    result('resume-reaches-running', !!resumedRunning, 'data-build-status=running after Resume Build');
    // 17) physical advance after continuation
    const advanced = await waitFor(win, async () => { const s = stateOf(); const c = s && Array.isArray(s.copied) ? s.copied.length : 0; const p = destPayloadCount(); return (c > preResume.copied || p > preResume.destPayload) ? { copied: c, payload: p } : null; }, 180000, 500);
    result('resume-advances', !!advanced, `pre={${preResume.copied}},${preResume.destPayload} -> post={${advanced && advanced.copied}},${advanced && advanced.payload}`);
    await ss(win, '8-resuming.png');

    // 19) Completion (do not close early)
    const outcome = await waitFor(win, async (w) => (await attr(w, '[data-last-build-outcome]', 'data-last-build-outcome')), 20 * 60 * 1000, 2000);
    result('completes', outcome === 'completed', `outcome=${outcome}`);
    if (outcome === 'completed') await H.sleep(10000);
    await ss(win, '9-complete.png');
    try { if (fs.existsSync(path.join(USERDATA, 'logs', 'application.log'))) fs.copyFileSync(path.join(USERDATA, 'logs', 'application.log'), path.join(GUI, 'logs', 'application.log')); } catch {}
    const finalSnap = snap('final');

    // 20/21) Independent physical reconciliation + report/state agreement
    const st = stateOf();
    const srcShaMap = {}; let srcTotal = 0;
    (function w(d, base) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); const rp = base + e.name; if (e.isDirectory()) w(f, rp + '\\'); else { const s = fs.statSync(f).size, sh = sha(f); (srcShaMap[sh] = srcShaMap[sh] || []).push({ rp, size: s }); srcTotal++; } } })(SRC, '');
    let payload = 0, matchOk = 0, mismatch = 0, part = 0, unexpected = 0; const used = {};
    (function wd(d) { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const f = path.join(d, e.name); if (e.isDirectory()) { wd(f); continue; } if (/\.part$/.test(e.name)) { part++; continue; } const sh = sha(f); const cands = srcShaMap[sh]; const rp = cands && cands.find((c) => !used[c.rp]); if (rp) { payload++; matchOk++; used[rp.rp] = true; continue; } if (cands && cands.length) { mismatch++; continue; } const n = e.name.toLowerCase(); const pth = f.replace(/\\/g, '/'); const gen = n === '.archive-state.json' || n.startsWith('build-report ') || /^catalog .*\.html$/.test(n) || /catalog.*index/.test(n) || (/\.html$/.test(n) && /catalog|index/.test(pth)) || (/\.pdf$/i.test(n) && /label/i.test(n)) || /thumbnail/i.test(n) || pth.includes('/thumbnails/') || n === 'catalog-index.json' || /\.archive$/i.test(n); if (!gen) unexpected++; } })(DEST);
    const missingCount = srcTotal - payload;
    const projDir = fs.readdirSync(DEST, { withFileTypes: true }).find((e) => e.isDirectory() && !/ - DISC_\d+$/.test(e.name));
    let rep = null;
    if (projDir) { const repName = fs.readdirSync(path.join(DEST, projDir.name)).find((f) => /^build-report .*\.json$/i.test(f)); if (repName) rep = JSON.parse(fs.readFileSync(path.join(DEST, projDir.name, repName), 'utf8')); }
    const agree = payload === TOTAL && srcTotal === TOTAL && matchOk === TOTAL && mismatch === 0 && missingCount === 0 && unexpected === 0 && part === 0 && st && st.status === 'COMPLETED' && st.copied.length === TOTAL && rep && rep.success === true && rep.filesArchived === TOTAL;
    result('reconciliation', agree, JSON.stringify({ source: srcTotal, payload, matchOk, mismatch: mismatch, missing: missingCount, unexpected, part, stateStatus: st && st.status, stateCopied: st && st.copied.length, reportArchived: rep && rep.filesArchived, reportResumed: rep && rep.resumed }));
    fs.writeFileSync(path.join(GUI, 'filesystem', 'reconciliation.json'), JSON.stringify({ total: TOTAL, payload, matchOk, mismatch, missing: missingCount, unexpected, part, state: st, report: rep, preResume, finalSnap }, null, 2));

    // No duplicate workers / no renderer errors
    result('renderer-errors', ctx.consoleErrors && ctx.consoleErrors.length === 0, JSON.stringify(ctx.consoleErrors || []));
    H.saveResults({ suite: 'defect003-reopen-resume', items: R.items, errors: R.errors });
    log('DEFECT-003 SUITE COMPLETE');
  } finally {
    if (ctx) await close(ctx);
    if (typeof copyAppLogs === "function") copyAppLogs();
    try { fs.rmSync(SRC, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(DEST_ROOT, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(USERDATA, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(PROJECT_DIR, { recursive: true, force: true }); } catch {}
  }
  console.log('RESULT', JSON.stringify(R.items));
  process.exit(R.errors.length ? 1 : 0);
}
main().catch((e) => { console.error('DEFECT-003 SUITE FAILED', e && (e.stack || e.message)); process.exit(2); });