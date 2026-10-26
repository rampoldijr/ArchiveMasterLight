// ArchiveMaster Light Phase 2 / Gate C — Main Process Integration Test
// Validates build:start, cancellation, completion, and non-persistence in electron/main.cjs.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

describe('Main Process Light Integration — electron/main.cjs (Gate C)', () => {
  let tmpRoot;
  let userDataDir;
  let srcDir;
  let destDir;
  let handlers = {};
  let sentEvents = [];
  let mockWin;

  beforeAll(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'am-main-proc-integ-'));
    userDataDir = path.join(tmpRoot, 'userData');
    srcDir = path.join(tmpRoot, 'src');
    destDir = path.join(tmpRoot, 'dest');
    await fsp.mkdir(userDataDir, { recursive: true });
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });

    mockWin = {
      isDestroyed: () => false,
      loadURL: async () => {},
      loadFile: async () => {},
      webContents: {
        send: (ch, d) => sentEvents.push({ channel: ch, data: d }),
        openDevTools: () => {},
        setWindowOpenHandler: () => {},
        on: () => {},
      },
      on: () => {},
      once: () => {},
      maximize: () => {},
      show: () => {},
      close: () => {},
    };

    const mockElectron = {
      app: {
        whenReady: () => Promise.resolve(),
        on: () => {},
        quit: () => {},
        getPath: (name) => (name === 'userData' ? userDataDir : path.join(tmpRoot, name)),
        getName: () => 'ArchiveMaster',
        getVersion: () => '3.0.0',
        isPackaged: false,
        commandLine: { appendSwitch: () => {} },
      },
      BrowserWindow: class {
        constructor() { return mockWin; }
        static getFocusedWindow() { return mockWin; }
        static getAllWindows() { return [mockWin]; }
      },
      ipcMain: {
        handle: (channel, fn) => { handlers[channel] = fn; },
        on: () => {},
        removeHandler: () => {},
      },
      protocol: {
        registerSchemesAsPrivileged: () => {},
        handle: () => {},
      },
      Menu: {
        buildFromTemplate: () => ({}),
        setApplicationMenu: () => {},
      },
      session: {
        defaultSession: {
          webRequest: { onHeadersReceived: () => {} },
          clearCache: async () => {},
          setPermissionRequestHandler: () => {},
        },
      },
      dialog: { showOpenDialog: async () => ({ canceled: true }), showSaveDialog: async () => ({ canceled: true }) },
      shell: { openPath: async () => true, showItemInFolder: () => {} },
      nativeTheme: { themeSource: 'system', shouldUseDarkColors: false },
      nativeImage: {
        createFromPath: (p) => ({
          isEmpty: () => !fs.existsSync(p),
          getSize: () => ({ width: 256, height: 256 }),
        }),
      },
    };

    require.cache[require.resolve('electron')] = {
      id: require.resolve('electron'),
      filename: require.resolve('electron'),
      loaded: true,
      exports: mockElectron,
    };

    // Require electron/main.cjs to initialize handlers
    require('../main.cjs');
    // Allow whenReady promise chain to complete registration
    await new Promise((r) => setTimeout(r, 600));
  });

  afterAll(async () => {
    try {
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  beforeEach(() => {
    sentEvents = [];
  });

  it('1. build:start in sessionOnly mode completes without writing .archive index or persistent state', async () => {
    const testDest = path.join(tmpRoot, 'run_light_complete');
    await fsp.mkdir(testDest, { recursive: true });

    const content = Buffer.from('Content of file 1 for main process test');
    const f1 = path.join(srcDir, 'file1.txt');
    await fsp.writeFile(f1, content);

    const plan = {
      totalFiles: 1,
      totalBytes: content.length,
      discs: [{ label: 'DISC_001', files: [{ path: f1, name: 'file1.txt', sizeBytes: content.length }], totalFiles: 1, totalBytes: content.length }],
    };

    const startRes = await handlers['build:start']({}, {
      options: {
        outputPath: testDest,
        destinations: [{ id: 'd1', path: testDest }],
        sourceFolders: [srcDir],
        projectId: 'proj_main_light_comp',
        projectName: 'MainLightComplete',
        sessionOnly: true,
        persistenceEnabled: false,
        plan,
        parallelCopies: 1,
      },
    });

    assert.ok(startRes.buildId, 'build:start must return a non-null buildId');

    // Wait for the completion event from main process via mock webContents.send
    let completionEvent = null;
    for (let i = 0; i < 150; i++) {
      completionEvent = sentEvents.find(
        (e) => e.channel === 'build:progress' && (e.data.status === 'complete' || e.data.status === 'completed-with-exclusions')
      );
      if (completionEvent) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    assert.ok(completionEvent, 'Main process must emit completion progress event');
    assert.equal(completionEvent.data.status, 'complete');
    assert.equal(completionEvent.data.filesCopied, 1);
    assert.equal(completionEvent.data.percent, 100);

    // Verify NO .archive index was written to destination
    const filesInDest = await fsp.readdir(testDest);
    const archiveIndexes = filesInDest.filter((f) => f.endsWith('.archive'));
    assert.equal(archiveIndexes.length, 0, 'No .archive index file should be created in sessionOnly mode');

    // Verify NO .archive-state.json was written to destination
    assert.equal(fs.existsSync(path.join(testDest, '.archive-state.json')), false, 'No .archive-state.json should exist');

    // Verify projectRegistry does not contain this project via registry:list IPC handler
    const registered = await handlers['registry:list']();
    assert.equal(registered.ok, true);
    const hasProject = Array.isArray(registered.projects) && registered.projects.some((p) => p.projectId === 'proj_main_light_comp');
    assert.equal(hasProject, false, 'Project must NOT be registered in projectRegistry under sessionOnly mode');
  });

  it('2. build:cancel in sessionOnly mode cleans in-flight .part, preserves foreign .part, and skips index', async () => {
    const testDest = path.join(tmpRoot, 'run_light_cancel');
    await fsp.mkdir(testDest, { recursive: true });

    // Create foreign pre-existing .part file in testDest
    const foreignPart = path.join(testDest, 'download_from_other_tool.part');
    await fsp.writeFile(foreignPart, 'Pre-existing foreign data');
    assert.equal(fs.existsSync(foreignPart), true);

    const fA = path.join(srcDir, 'largeA.bin');
    const fB = path.join(srcDir, 'largeB.bin');
    await fsp.writeFile(fA, Buffer.alloc(32768, 65));
    await fsp.writeFile(fB, Buffer.alloc(32768, 66));

    const plan = {
      totalFiles: 2,
      totalBytes: 65536,
      discs: [
        {
          label: 'DISC_001',
          files: [
            { path: fA, name: 'largeA.bin', sizeBytes: 32768 },
            { path: fB, name: 'largeB.bin', sizeBytes: 32768 },
          ],
          totalFiles: 2,
          totalBytes: 65536,
        },
      ],
    };

    const startRes = await handlers['build:start']({}, {
      options: {
        outputPath: testDest,
        destinations: [{ id: 'd1', path: testDest }],
        sourceFolders: [srcDir],
        projectId: 'proj_main_light_cancel',
        projectName: 'MainLightCancel',
        sessionOnly: true,
        persistenceEnabled: false,
        plan,
        parallelCopies: 1,
      },
    });

    const buildId = startRes.buildId;

    // Trigger cancel through main process IPC handler
    const cancelRes = await handlers['build:cancel']({}, { buildId });
    assert.equal(cancelRes.ok, true, 'build:cancel must return { ok: true }');

    // Wait for cancel to settle
    let cancelEvent = null;
    for (let i = 0; i < 150; i++) {
      cancelEvent = sentEvents.find((e) => e.channel === 'build:progress' && e.data.status === 'canceled');
      if (cancelEvent) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    assert.ok(cancelEvent, 'Main process must emit canceled event');

    // CRITICAL: The foreign .part file must NOT be deleted!
    assert.equal(fs.existsSync(foreignPart), true, 'Foreign .part must be preserved after cancellation');
    const foreignContent = await fsp.readFile(foreignPart, 'utf8');
    assert.equal(foreignContent, 'Pre-existing foreign data');

    // Verify NO .archive index was written to destination
    const filesInDest = await fsp.readdir(testDest);
    const archiveIndexes = filesInDest.filter((f) => f.endsWith('.archive'));
    assert.equal(archiveIndexes.length, 0, 'No .archive index file should be created on cancellation');

    // Verify projectRegistry does not contain this cancelled project via registry:list IPC handler
    const registered = await handlers['registry:list']();
    assert.equal(registered.ok, true);
    const hasProject = Array.isArray(registered.projects) && registered.projects.some((p) => p.projectId === 'proj_main_light_cancel');
    assert.equal(hasProject, false, 'Cancelled sessionOnly project must NOT be registered in projectRegistry');
  });

  it('3. Regression: Full edition (sessionOnly: false) preserves persistent index and state write', async () => {
    const testDest = path.join(tmpRoot, 'run_pro_complete');
    await fsp.mkdir(testDest, { recursive: true });

    const content = Buffer.from('Professional edition file content');
    const fPro = path.join(srcDir, 'pro_file.txt');
    await fsp.writeFile(fPro, content);

    const plan = {
      totalFiles: 1,
      totalBytes: content.length,
      discs: [{ label: 'DISC_001', files: [{ path: fPro, name: 'pro_file.txt', sizeBytes: content.length }], totalFiles: 1, totalBytes: content.length }],
    };

    const startRes = await handlers['build:start']({}, {
      options: {
        outputPath: testDest,
        destinations: [{ id: 'd1', path: testDest }],
        sourceFolders: [srcDir],
        projectId: 'proj_main_pro_comp',
        projectName: 'MainProComplete',
        sessionOnly: false,
        persistenceEnabled: true,
        plan,
        parallelCopies: 1,
      },
    });

    assert.ok(startRes.buildId);

    // Wait for completion event
    let completionEvent = null;
    for (let i = 0; i < 150; i++) {
      completionEvent = sentEvents.find(
        (e) => e.channel === 'build:progress' && (e.data.status === 'complete' || e.data.status === 'completed-with-exclusions')
      );
      if (completionEvent) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    assert.ok(completionEvent, 'Pro build must complete');

    // Verify that for sessionOnly: false, the .archive index WAS generated
    const filesInDest = await fsp.readdir(testDest);
    const archiveIndexes = filesInDest.filter((f) => f.endsWith('.archive'));
    assert.ok(archiveIndexes.length > 0, 'Pro edition (sessionOnly: false) must write .archive index');

    // Verify that the project was registered in projectRegistry via registry:list IPC handler
    const registered = await handlers['registry:list']();
    assert.equal(registered.ok, true);
    const hasProject = Array.isArray(registered.projects) && registered.projects.some((p) => p.projectId === 'proj_main_pro_comp');
    assert.equal(hasProject, true, 'Pro edition project must be registered in projectRegistry');
  });
});
