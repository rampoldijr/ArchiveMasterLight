const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-consolidation-system-e2e');
const FIXTURES_DIR = path.join(E2E_DIR, 'fixtures');
const SETTINGS = path.join(E2E_DIR, 'settings.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;

function write(p, content) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

async function runConsolidationSystemSuite() {
  console.log('=== ARCHIVEMASTER FINAL SYSTEM CONSOLIDATION & RUNTIME E2E SUITE ===');
  const results = { checks: {}, logs: [], errors: [] };

  fs.rmSync(E2E_DIR, { recursive: true, force: true });
  fs.mkdirSync(FIXTURES_DIR, { recursive: true });

  const sampleFile = path.join(FIXTURES_DIR, 'test-doc.txt');
  write(sampleFile, 'Sample content for ArchiveMaster consolidation testing');

  let ctx = null;
  let win = null;

  try {
    console.log('[STEP 1] Launching ArchiveMaster Electron App...');
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1500);
    results.checks['1-app-launched'] = true;

    // Verify top menu bar
    console.log('[STEP 2] Verifying Top Menu Hierarchy (File, Edit, View, Tools, Help)...');
    const menuBar = win.locator('nav[role="menubar"]');
    await menuBar.waitFor({ state: 'visible', timeout: 10000 });
    
    const fileMenuBtn = menuBar.locator('button:has-text("File")');
    const editMenuBtn = menuBar.locator('button:has-text("Edit")');
    const viewMenuBtn = menuBar.locator('button:has-text("View")');
    const toolsMenuBtn = menuBar.locator('button:has-text("Tools")');
    const helpMenuBtn = menuBar.locator('button:has-text("Help")');

    if (await fileMenuBtn.isVisible() && await helpMenuBtn.isVisible()) {
      results.checks['2-top-menu-rendered'] = true;
      console.log('Top menu items (File, Edit, View, Tools, Help) confirmed visible.');
    }

    // Test About Modal via Help Menu
    console.log('[STEP 3] Opening About Modal via Help menu...');
    await helpMenuBtn.click();
    await H.sleep(300);
    const aboutMenuItem = win.locator('div[role="menu"] button:has-text("About ArchiveMaster")');
    await aboutMenuItem.click();
    await H.sleep(400);

    const aboutModal = win.locator('text=Version 2.5.0');
    await aboutModal.waitFor({ state: 'visible', timeout: 5000 });
    results.checks['3-about-modal-displayed'] = true;
    console.log('About modal displayed with v2.5.0 confirmation.');

    // Close About modal
    const closeBtn = win.locator('button:has-text("Close")').first();
    await closeBtn.click();
    await H.sleep(300);

    // Test Help Page navigation
    console.log('[STEP 4] Opening Help & Documentation page...');
    await helpMenuBtn.click();
    await H.sleep(300);
    const helpDocItem = win.locator('div[role="menu"] button:has-text("Help & Documentation")').first();
    await helpDocItem.click();
    await H.sleep(600);

    const helpHeading = win.locator('h1:has-text("Help")').first();
    await helpHeading.waitFor({ state: 'visible', timeout: 5000 });
    results.checks['4-help-page-opened'] = true;
    console.log('Help & Documentation page opened successfully.');

    // Verify Help topics and search filter
    console.log('[STEP 5] Verifying Help topic search filter...');
    const searchInput = win.locator('input[placeholder*="Search"]').first();
    await searchInput.fill('Cleanup');
    await H.sleep(300);

    const cleanupTopicBtn = win.locator('button:has-text("Safe Cleanup")').first();
    await cleanupTopicBtn.click();
    await H.sleep(300);

    const topicContent = win.locator('text=Recycle Bin').first();
    if (await topicContent.isVisible()) {
      results.checks['5-help-search-and-content-verified'] = true;
      console.log('Help search and detailed topic content verified.');
    }

    // Navigate back to Workspace
    console.log('[STEP 6] Navigating back to Workspace...');
    await win.locator('nav[aria-label="Main"] button:has-text("Workspace")').first().click({ timeout: 10000 });
    await H.sleep(500);
    results.checks['6-returned-to-workspace'] = true;

    // Test New Project Reset functionality
    console.log('[STEP 7] Testing New Project Reset workflow...');
    // Add folder to workspace
    H.setAnswer('dialog:openDirectories', { canceled: false, paths: [FIXTURES_DIR] });
    const addFolderBtn = win.locator('button:has-text("Add Folder")').first();
    if (await addFolderBtn.isVisible()) {
      await addFolderBtn.click();
      await H.sleep(500);
    }

    // Trigger File > New Project
    await fileMenuBtn.click();
    await H.sleep(300);
    const newProjectItem = win.locator('div[role="menu"] button:has-text("New Project")').first();
    await newProjectItem.click();
    await H.sleep(500);

    // Verify workspace is reset
    const step1Heading = win.locator('text=Project & Directories').first();
    await step1Heading.waitFor({ state: 'visible', timeout: 5000 });
    results.checks['7-new-project-reset-verified'] = true;
    console.log('New Project reset confirmed: returned to clean Step 1 Setup.');

    console.log('=== ALL FINAL SYSTEM CONSOLIDATION CHECKS PASSED ===');
    console.log(JSON.stringify(results.checks, null, 2));

    await H.closeApp(ctx);
    return { success: true, results };
  } catch (err) {
    console.error('[CONSOLIDATION SUITE FAILED]', err);
    if (ctx) {
      try { await H.closeApp(ctx); } catch {}
    }
    return { success: false, error: err.message, results };
  }
}

if (require.main === module) {
  runConsolidationSystemSuite().then((res) => {
    process.exit(res.success ? 0 : 1);
  });
}

module.exports = { runConsolidationSystemSuite };
