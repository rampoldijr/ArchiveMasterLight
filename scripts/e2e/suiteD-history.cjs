// 14.10 — E2E SUITE D: BUILD HISTORY DASHBOARD (real Electron)
// Depends on archives produced by Suite A (E2E Validation A*) existing in DEST_BASE.
const fs = require('fs');
const path = require('path');
const H = require('./helpers.cjs');
const { DEST_BASE } = require('./config.cjs');

async function main() {
  const R = { suite: 'D-history', steps: {}, errors: [] };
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
  const ctx = await H.launchApp();
  const win = ctx.win;
  try {
    // ensure at least one watched root exists in settings: add DEST_BASE via UI
    await step('d-open-page', async () => {
      await win.locator('button:has-text("File")').first().waitFor({ state: 'visible', timeout: 30000 });
      await win.getByText('Build History', { exact: true }).first().click();
      await H.sleep(900);
      const txt = ((await win.evaluate(() => document.body.innerText)) || '').toLowerCase();
      if (!txt.includes('build history') || !txt.includes('watched folders')) throw new Error('history page did not render');
    });

    await step('d-add-root-and-list', async () => {
      const hasAdd = await win.getByRole('button', { name: '+ Add folder' }).isVisible().catch(() => false);
      if (!hasAdd) throw new Error('+ Add folder button missing');
      // stub native folder picker to DEST_BASE
      H.setAnswer('dialog:openDirectory', { canceled: false, path: DEST_BASE });
      await H.clickButton(win, '+ Add folder');
      await H.sleep(2500); // allow listing
      const txt = await win.evaluate(() => document.body.innerText);
      if (!txt.includes(DEST_BASE)) throw new Error('root not shown');
      return 'root added';
    });

    let entryRow = null;
    await step('d-entry-appears-completed-resumed', async () => {
      // wait for any E2E archive row
      entryRow = win.locator('tr', { hasText: 'E2E ' }).first();
      await entryRow.waitFor({ state: 'visible', timeout: 15000 });
      const allRows = await win.locator('tr', { hasText: 'E2E ' }).allInnerTexts();
      const okStatus = allRows.some((t) => /(Completed|Verified|Issues)/.test(t));
      if (!okStatus) throw new Error('no Completed/Verified row: ' + JSON.stringify(allRows).slice(0, 240));
      // Suite C's final build was resumed → its record must expose the marker
      const resumeRows = allRows.filter((t) => /E2E Resume A/.test(t));
      if (resumeRows.length === 0) throw new Error('resumed project row missing');
      if (!resumeRows.some((t) => /\(resumed\)|\bYes\b/.test(t))) {
        throw new Error('resumed marker missing on E2E Resume A row: ' + resumeRows[0].slice(0, 160));
      }
      return { rows: allRows.length, resumedProjectFound: true };
    });

    await step('d-details-identity-and-actions', async () => {
      await entryRow.click();
      await H.sleep(800);
      const body = (await win.evaluate(() => document.body.innerText)).toLowerCase();
      for (const need of ['project id', 'build id', 'source', 'destination', 'open report', 'open archive folder']) {
        if (!body.includes(need)) throw new Error('details missing: ' + need);
      }
      // Open Report click would launch external app — assert enabled only.
      const openReportBtn = win.getByRole('button', { name: 'Open Report' }).first();
      if (!(await openReportBtn.isEnabled())) throw new Error('Open Report disabled');
      return 'identity grid + action buttons present';
    });

    await step('d-search-narrows', async () => {
      const input = win.locator('input[placeholder*="Search by project"]');
      await input.fill('Nonexistent Project ZZ');
      await H.sleep(500);
      let txt = await win.evaluate(() => document.body.innerText);
      if (!/No entries match/.test(txt)) throw new Error('search did not narrow');
      await input.fill('E2E Validation A');
      await H.sleep(600);
      txt = await win.evaluate(() => document.body.innerText);
      if (!/E2E Validation A/.test(txt)) throw new Error('search lost valid entries');
      await input.fill('');
      await H.sleep(400);
      return 'search ok';
    });

    await step('d-filters-toggle', async () => {
      const counts = {};
      for (const f of ['All', 'Completed', 'Interrupted', 'Resumed', 'Verified']) {
        await win.locator('button', { hasText: new RegExp(`^${f}$`) }).first().click();
        await H.sleep(350);
        counts[f] = await win.evaluate(() => document.querySelectorAll('tr[data-history-row]').length);
      }
      if (counts.All < 1) throw new Error('no rows under All');
      await win.locator('button', { hasText: /^All$/ }).first().click();
      return counts;
    });

    await step('d-sort-by-files', async () => {
      await win.getByRole('columnheader', { name: /Files/ }).click(); // desc default first click toggles asc? our impl: same key toggles; initial key=date so click sets files asc
      await H.sleep(400);
      await win.getByRole('columnheader', { name: /Files/ }).click(); // now desc
      await H.sleep(400);
      return 'sorted without error';
    });

    await step('d-empty-state-on-clean-root', async () => {
      const emptyRoot = path.join(H.E2E_DIR, 'empty-root');
      fs.mkdirSync(emptyRoot, { recursive: true });
      H.setAnswer('dialog:openDirectory', { canceled: false, path: emptyRoot });
      // remove existing roots then add empty one
      const removeBtns = win.locator('button[title="Stop watching (does not delete data)"]');
      while (await removeBtns.count()) {
        await removeBtns.first().click();
        await H.sleep(250);
      }
      await H.clickButton(win, '+ Add folder');
      await H.sleep(2000);
      const txt = await win.evaluate(() => document.body.innerText);
      if (!/No build history yet\./.test(txt)) throw new Error('empty state missing');
      // cleanup: remove empty root again and re-add DEST_BASE for other suites/state
      await removeBtns.first().click().catch(() => {});
      await H.sleep(300);
      H.setAnswer('dialog:openDirectory', { canceled: false, path: DEST_BASE });
      await H.clickButton(win, '+ Add folder');
      await H.sleep(1500);
      return 'empty state verified';
    });

    await step('d-security-probe-no-delete', async () => {
      const txt = await win.evaluate(() => document.body.innerText);
      if (/Delete (History|Entry)|Remove history/i.test(txt)) throw new Error('destructive history control exposed');
      return 'read-only dashboard confirmed';
    });
  } finally {
    if (ctx.consoleErrors.length) R.steps['renderer-console-errors'] = ctx.consoleErrors.slice(0, 15);
    H.saveResults(R);
    await H.closeApp(ctx).catch(() => {});
  }
  console.log('\nSUITE D COMPLETE');
}

main().catch((e) => { console.error('SUITE D FAILED:', e.message); process.exit(1); });
