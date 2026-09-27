// 14.7 — SETTINGS & SECURITY CONTRACT REGRESSION
// Behavior-level guards over production configuration:
//  - Electron isolation flags stay enabled/disabled as designed
//  - preload bridges a single contextBridge namespace
//  - no Sharp / libvips / native .node dependencies return
//  - regression gate + e2e scripts are wired in package.json
//  - Settings UI keeps SHA-256 locked and placebo controls absent
const fs = require('fs');
const path = require('path');

const repo = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(repo, p), 'utf8');
const has = (src, needle) => src.indexOf(needle) !== -1;

describe('14.7 settings & security contract', () => {
  const mainSrc = read('electron/main.cjs');
  const preloadSrc = read('electron/preload.cjs');
  const appSrc = read('src/app/App.tsx');
  const pkg = JSON.parse(read('package.json'));

  describe('Electron isolation', () => {
    it('webPreferences: contextIsolation on, sandbox on, nodeIntegration off', () => {
      expect(has(mainSrc, 'contextIsolation: true')).toBe(true);
      expect(has(mainSrc, 'sandbox: true')).toBe(true);
      expect(has(mainSrc, 'nodeIntegration: false')).toBe(true);
    });

    it('preload exposes exactly one bridge namespace and no raw Node globals', () => {
      expect(has(preloadSrc, "contextBridge.exposeInMainWorld('archiveMaster'")).toBe(true);
      expect((preloadSrc.match(/exposeInMainWorld/g) || []).length).toBe(1);
      expect(has(preloadSrc, 'webSecurity: false')).toBe(false);
    });
  });

  describe('native dependency guard', () => {
    it('package.json has no sharp/libvips/better-sqlite3 dependency of any kind', () => {
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      for (const banned of ['sharp', 'libvips', 'better-sqlite3', '@types/sharp']) {
        expect(deps[banned]).toBeUndefined();
      }
    });

    it('no compiled .node binaries exist under electron/', () => {
      const dir = path.join(repo, 'electron');
      const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(d, e.name);
        return e.isDirectory() ? walk(p) : [p];
      });
      expect(walk(dir).filter((f) => f.endsWith('.node'))).toEqual([]);
    });
  });

  describe('regression gate wiring', () => {
    it('npm scripts point at the real gate/e2e files', () => {
      expect(pkg.scripts['test:baseline']).toBe('node scripts/test-baseline.cjs');
      expect(pkg.scripts['test:e2e']).toBe('node scripts/e2e/run-all.cjs');
      expect(fs.existsSync(path.join(repo, 'scripts/test-baseline.cjs'))).toBe(true);
      expect(fs.existsSync(path.join(repo, 'scripts/e2e/run-all.cjs'))).toBe(true);
      expect(fs.existsSync(path.join(repo, 'scripts/e2e/suiteA-build.cjs'))).toBe(true);
      expect(fs.existsSync(path.join(repo, 'scripts/e2e/suiteB-app.cjs'))).toBe(true);
    });

    it('e2e bridge install is guarded by ARCHIVEMASTER_E2E=1', () => {
      const idx = mainSrc.indexOf("require('./e2eBridge.cjs').install()");
      expect(idx).toBeGreaterThan(-1);
      const guardIdx = mainSrc.lastIndexOf("ARCHIVEMASTER_E2E === '1'", idx);
      expect(guardIdx).toBeGreaterThan(-1);
      expect(idx - guardIdx).toBeLessThan(200);
    });
  });

  describe('Settings UI contract', () => {
    it('placebo controls never return', () => {
      expect(has(appSrc, 'Archive Database')).toBe(false);
      expect(has(appSrc, 'Auto-backup Database')).toBe(false);
    });

    it('14.9: Detect Duplicates OFF reaches the scan pipeline (engine not invoked)', () => {
      expect(has(appSrc, 'detectDuplicates: rules.detectDuplicates')).toBe(true);
      const main = read('electron/main.cjs');
      expect(has(main, "options.detectDuplicates !== false")).toBe(true);
      // exact-hash grouping must live INSIDE the detectDuplicates gate
      const gateIdx = main.indexOf('if (detectDuplicates && imageHashMethods.length > 0)');
      const exactGateIdx = main.indexOf('if (detectDuplicates) {');
      expect(gateIdx).toBeGreaterThan(-1);
      expect(exactGateIdx).toBeGreaterThan(gateIdx);
    });

    it('14.9: build state carries project identity; foreign state is never resumable', () => {
      const bs = read('electron/buildState.cjs');
      expect(has(bs, 'projectId')).toBe(true);
      const bi = read('electron/buildIdentity.cjs');
      expect(has(bi, 'expectedProjectId')).toBe(true);
      expect(has(bi, 'different project')).toBe(true);
      expect(has(bi, 'Source files changed since the build checkpoint')).toBe(true);
      const mainSrc = read('electron/main.cjs');
      expect(has(mainSrc, 'expectedProjectId: options.projectId')).toBe(true);
      expect(has(mainSrc, 'checkpointIfDue')).toBe(true); // batch checkpoints
    });

    it('Hash Algorithm displayed as fixed SHA-256; no selectable MD5/SHA-1/BLAKE2 options', () => {
      expect(has(appSrc, 'SHA-256')).toBe(true);
      expect(has(appSrc, '<option>MD5</option>')).toBe(false);
      expect(has(appSrc, '<option>SHA-1</option>')).toBe(false);
      expect(has(appSrc, '<option>BLAKE2</option>')).toBe(false);
    });

    it('14.8: verification reports are protected like build reports', () => {
      const sec = read('electron/catalogSecurity.cjs');
      expect(has(sec, "startsWith('verification - ')")).toBe(true);
      const rec = read('electron/reconcile.cjs');
      expect(has(rec, "startsWith('verification - ')")).toBe(true);
      // UI entry point exists and is distinct from BUILD ARCHIVE
      expect(has(read('src/app/components/VerifyArchiveCard.tsx'), 'VERIFY ARCHIVE')).toBe(true);
      expect(has(read('src/app/App.tsx'), 'VerifyArchiveCard')).toBe(true);
      // read-only IPC surface only (no mutation channel added)
      expect(has(read('electron/preload.cjs'), 'verifyArchive')).toBe(true);
      expect(has(read('electron/preload.cjs'), 'cancelArchiveVerification')).toBe(true);
    });

    it('14.10: build history is a read-model over existing reports (no second source of truth)', () => {
      const bh = read('electron/buildHistory.cjs');
      expect(has(bh, "require('./buildReportName.cjs')")).toBe(true);
      expect(has(bh, 'isBuildReportFilename')).toBe(true);
      expect(has(bh, 'sha256')).toBe(false); // never hashes archives
      expect(has(bh, 'verification - ')).toBe(true);
      const pre = read('electron/preload.cjs');
      expect(has(pre, 'listBuildHistory')).toBe(true);
      expect(has(pre, 'removeBuildHistoryRecord')).toBe(true);
      expect(has(pre, 'clearBuildHistory')).toBe(true);
      expect(has(pre, "invoke('history:list'")).toBe(true);
    });

    it('parallel threads clamp reaches build start options (1-16)', () => {
      expect(has(appSrc, 'parallelCopies: Math.min(16, Math.max(1,')).toBe(true);
    });

    it('default folders are applied only inside newProject flow', () => {
      const npIdx = appSrc.indexOf('const newProject = async');
      const openIdx = appSrc.indexOf('const openProject = async');
      expect(npIdx).toBeGreaterThan(-1);
      expect(openIdx).toBeGreaterThan(-1);
      const inNew = appSrc.slice(npIdx, npIdx + 4000).includes('appSettingsRef.current.defaultSourceFolder');
      expect(inNew).toBe(true);
      const betweenOpenAndNew = appSrc.slice(Math.min(openIdx, npIdx), Math.max(openIdx, npIdx));
      expect(betweenOpenAndNew.includes('defaultSourceFolder')).toBe(false);
    });
  });

  describe('protected-file enforcement surface', () => {
    it('catalogSecurity is the single protection module, consumed by both backends', () => {
      const dir = path.join(repo, 'electron');
      const cjs = fs.readdirSync(dir).filter((f) => f.endsWith('.cjs'));
      const consumers = cjs.filter((f) => read(path.join('electron', f)).includes("catalogSecurity"));
      expect(consumers.includes('main.cjs')).toBe(true);
      expect(consumers.includes('catalogViewer.cjs')).toBe(true);
      const defs = cjs.filter((f) => f.toLowerCase().endsWith('security.cjs'));
      expect(defs).toEqual(['catalogSecurity.cjs']);
    });
  });
});
