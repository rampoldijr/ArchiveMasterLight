// ArchiveMaster Light Phase 3 — Main Process Quota Integration Test
// Validates 250 GB source quota enforcement in electron/main.cjs and electron/buildExecution.cjs.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {
  LIGHT_SOURCE_QUOTA_BYTES,
  LIGHT_SOURCE_QUOTA_ERROR_CODE,
  LIGHT_SOURCE_QUOTA_MESSAGE,
  checkLightSourceQuota,
} = require('../lightQuota.cjs');
const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');

describe('Main Process & Build Execution Light Quota — Phase 3', () => {
  let tmpRoot;
  let userDataDir;
  let srcDir;
  let destDir;
  let handlers = {};
  let sentEvents = [];
  let mockWin;

  beforeAll(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'am-quota-phase3-'));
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
          setPermissionRequestHandler: () => {},
        },
      },
      shell: {
        openPath: async () => '',
        trashItem: async () => {},
      },
      dialog: {
        showMessageBox: async () => ({ response: 0 }),
        showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
        showSaveDialog: async () => ({ canceled: true, filePath: '' }),
      },
      clipboard: { writeText: () => {} },
    };

    require.cache[require.resolve('electron')] = {
      id: require.resolve('electron'),
      filename: require.resolve('electron'),
      loaded: true,
      exports: mockElectron,
    };

    delete require.cache[require.resolve('../main.cjs')];
    require('../main.cjs');
  });

  afterAll(async () => {
    try {
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  beforeEach(() => {
    sentEvents = [];
  });

  it('1. Exatamente 250.000.000.000 bytes: processo principal aceita o build Light', async () => {
    const testDest = path.join(tmpRoot, 'run_quota_exact');
    await fsp.mkdir(testDest, { recursive: true });

    // File with real on-disk content
    const realContent = Buffer.from('Exact 250 GB quota boundary test content');
    const fReal = path.join(srcDir, 'file_exact.bin');
    await fsp.writeFile(fReal, realContent);

    // Plan declares totalBytes = exactly 250,000,000,000 bytes
    const plan = {
      totalFiles: 1,
      totalBytes: 250000000000,
      discs: [
        {
          label: 'DISC_001',
          files: [{ path: fReal, name: 'file_exact.bin', sizeBytes: realContent.length }],
          totalFiles: 1,
          totalBytes: realContent.length,
        },
      ],
    };

    // build:start in sessionOnly mode must accept this build
    const res = await handlers['build:start']({}, {
      options: {
        outputPath: testDest,
        destinations: [{ id: 'd1', path: testDest }],
        sourceFolders: [srcDir],
        projectId: 'proj_exact_250gb',
        projectName: 'ExactQuotaProject',
        sessionOnly: true,
        persistenceEnabled: false,
        plan,
        parallelCopies: 1,
      },
    });

    assert.ok(res.buildId, 'build:start must return buildId for exactly 250 GB');

    // Wait for completion event
    let completionEvent = null;
    for (let i = 0; i < 150; i++) {
      completionEvent = sentEvents.find(
        (e) => e.channel === 'build:progress' && (e.data.status === 'complete' || e.data.status === 'completed-with-exclusions')
      );
      if (completionEvent) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    assert.ok(completionEvent, 'Build must complete successfully at exactly 250 GB');
  });

  it('2. 250.000.000.001 bytes: processo principal rejeita build:start diretamente com LIGHT_SOURCE_QUOTA_EXCEEDED', async () => {
    const testDest = path.join(tmpRoot, 'run_quota_exceeded');
    await fsp.mkdir(testDest, { recursive: true });

    const fFake = path.join(srcDir, 'file_exceeded.bin');
    await fsp.writeFile(fFake, 'content');

    // Plan with 250,000,000,001 bytes
    const plan = {
      totalFiles: 1,
      totalBytes: 250000000001,
      discs: [
        {
          label: 'DISC_001',
          files: [{ path: fFake, name: 'file_exceeded.bin', sizeBytes: 250000000001 }],
          totalFiles: 1,
          totalBytes: 250000000001,
        },
      ],
    };

    let caughtError = null;
    try {
      await handlers['build:start']({}, {
        options: {
          outputPath: testDest,
          destinations: [{ id: 'd1', path: testDest }],
          sourceFolders: [srcDir],
          projectId: 'proj_exceeded_quota',
          projectName: 'ExceededQuotaProject',
          sessionOnly: true,
          persistenceEnabled: false,
          plan,
          parallelCopies: 1,
        },
      });
    } catch (err) {
      caughtError = err;
    }

    assert.ok(caughtError, 'build:start must throw error when quota is exceeded');
    assert.equal(caughtError.code, LIGHT_SOURCE_QUOTA_ERROR_CODE, 'Error code must be LIGHT_SOURCE_QUOTA_EXCEEDED');
    assert.equal(caughtError.totalBytes, 250000000001, 'Error must report exact totalBytes');
    assert.equal(caughtError.quotaBytes, LIGHT_SOURCE_QUOTA_BYTES, 'Error must report quotaBytes');

    // Verify zero files copied in destination
    const filesInDest = await fsp.readdir(testDest);
    assert.equal(filesInDest.length, 0, 'Zero files must be copied when quota is exceeded');
  });

  it('3. buildExecution.cjs rejeita diretamente chamadas acima da quota em modo isSessionOnly', async () => {
    const testDest = path.join(tmpRoot, 'run_engine_quota');
    await fsp.mkdir(testDest, { recursive: true });

    const plan = {
      totalFiles: 1,
      totalBytes: 250000000001,
      discs: [
        {
          label: 'DISC_001',
          files: [{ path: path.join(srcDir, 'dummy.bin'), name: 'dummy.bin', sizeBytes: 250000000001 }],
          totalFiles: 1,
          totalBytes: 250000000001,
        },
      ],
    };

    let caughtErr = null;
    try {
      await executeBuild({
        plan,
        outputPath: testDest,
        destinations: [{ id: 'd1', path: testDest }],
        sourceFolders: [srcDir],
        options: {
          sessionOnly: true,
          persistenceEnabled: false,
        },
      });
    } catch (err) {
      caughtErr = err;
    }

    assert.ok(caughtErr, 'executeBuild must reject builds exceeding quota in sessionOnly mode');
    assert.equal(caughtErr.code, BUILD_ERROR_CODES.LIGHT_SOURCE_QUOTA_EXCEEDED);
  });

  it('4. Edição completa (sessionOnly: false): projeto acima de 250 GB NÃO é bloqueado pela regra Light', async () => {
    const testDest = path.join(tmpRoot, 'run_pro_above_quota');
    await fsp.mkdir(testDest, { recursive: true });

    const content = Buffer.from('Pro edition can copy any size');
    const fPro = path.join(srcDir, 'pro_file_above.bin');
    await fsp.writeFile(fPro, content);

    // Plan with 300 GB totalBytes
    const plan = {
      totalFiles: 1,
      totalBytes: 300000000000,
      discs: [
        {
          label: 'DISC_001',
          files: [{ path: fPro, name: 'pro_file_above.bin', sizeBytes: content.length }],
          totalFiles: 1,
          totalBytes: content.length,
        },
      ],
    };

    // In Pro edition (sessionOnly: false), build:start MUST accept and not throw LIGHT_SOURCE_QUOTA_EXCEEDED
    const res = await handlers['build:start']({}, {
      options: {
        outputPath: testDest,
        destinations: [{ id: 'd1', path: testDest }],
        sourceFolders: [srcDir],
        projectId: 'proj_pro_above_250gb',
        projectName: 'ProAboveQuota',
        sessionOnly: false,
        persistenceEnabled: true,
        plan,
        parallelCopies: 1,
      },
    });

    assert.ok(res.buildId, 'Pro edition must start build even if above 250 GB');

    let completionEvent = null;
    for (let i = 0; i < 150; i++) {
      completionEvent = sentEvents.find(
        (e) => e.channel === 'build:progress' && (e.data.status === 'complete' || e.data.status === 'completed-with-exclusions')
      );
      if (completionEvent) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    assert.ok(completionEvent, 'Pro build above 250 GB must complete');
  });

  it('5. Não regressão da Fase 2: execução Light abaixo da quota preserva ausência de estado, .archive e projectRegistry', async () => {
    const testDest = path.join(tmpRoot, 'run_phase2_regression');
    await fsp.mkdir(testDest, { recursive: true });

    const content = Buffer.from('Phase 2 preservation check');
    const fTest = path.join(srcDir, 'phase2_check.txt');
    await fsp.writeFile(fTest, content);

    const plan = {
      totalFiles: 1,
      totalBytes: content.length,
      discs: [
        {
          label: 'DISC_001',
          files: [{ path: fTest, name: 'phase2_check.txt', sizeBytes: content.length }],
          totalFiles: 1,
          totalBytes: content.length,
        },
      ],
    };

    const res = await handlers['build:start']({}, {
      options: {
        outputPath: testDest,
        destinations: [{ id: 'd1', path: testDest }],
        sourceFolders: [srcDir],
        projectId: 'proj_phase2_preserved',
        projectName: 'Phase2Preserved',
        sessionOnly: true,
        persistenceEnabled: false,
        plan,
        parallelCopies: 1,
      },
    });

    assert.ok(res.buildId);

    for (let i = 0; i < 150; i++) {
      const ev = sentEvents.find((e) => e.channel === 'build:progress' && (e.data.status === 'complete' || e.data.status === 'completed-with-exclusions'));
      if (ev) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    // Verify NO .archive index in testDest
    const files = await fsp.readdir(testDest);
    assert.equal(files.some((f) => f.endsWith('.archive')), false, 'No .archive index should be written');
    assert.equal(files.includes('.archive-state.json'), false, 'No .archive-state.json should be written');

    // Verify NOT in projectRegistry
    const registryRes = await handlers['registry:list']();
    assert.equal(registryRes.ok, true);
    assert.equal(registryRes.projects.some((p) => p.projectId === 'proj_phase2_preserved'), false);
  });

  it('6. Caso de ficheiro alterado após scan: preserva integridade e impede cópia silenciosa ou ultrapassagem', async () => {
    const testDest = path.join(tmpRoot, 'run_modified_check');
    await fsp.mkdir(testDest, { recursive: true });

    const fMod = path.join(srcDir, 'mod_test.bin');
    await fsp.writeFile(fMod, Buffer.alloc(1024, 88));

    // Plan says file size is 512 bytes, but real file on disk is 1024 bytes
    const plan = {
      totalFiles: 1,
      totalBytes: 512,
      discs: [
        {
          label: 'DISC_001',
          files: [{ path: fMod, name: 'mod_test.bin', sizeBytes: 512 }],
          totalFiles: 1,
          totalBytes: 512,
        },
      ],
    };

    const startRes = await handlers['build:start']({}, {
      options: {
        outputPath: testDest,
        destinations: [{ id: 'd1', path: testDest }],
        sourceFolders: [srcDir],
        projectId: 'proj_modified_file',
        projectName: 'ModifiedFileProject',
        sessionOnly: true,
        persistenceEnabled: false,
        plan,
        parallelCopies: 1,
      },
    });

    assert.ok(startRes.buildId, 'build:start returns buildId');

    // Wait for the asynchronous pre-build validation error event
    let errorEvent = null;
    for (let i = 0; i < 150; i++) {
      errorEvent = sentEvents.find((e) => e.channel === 'build:progress' && e.data.status === 'error');
      if (errorEvent) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    assert.ok(errorEvent, 'Build must emit error event when source file changed size on disk');
    assert.equal(errorEvent.data.code, BUILD_ERROR_CODES.PRE_BUILD_VALIDATION_FAILED);

    // Verify no file was copied to destination
    const filesInDest = await fsp.readdir(testDest);
    assert.equal(filesInDest.filter((f) => f.endsWith('.bin')).length, 0, 'No modified file should be copied');
  });
});
