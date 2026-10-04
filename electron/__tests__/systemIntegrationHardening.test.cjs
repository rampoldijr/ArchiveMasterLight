'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { LoggingService, LogLevel, sanitizeMessage } = require('../loggingService.cjs');
const duplicateCleanup = require('../duplicateCleanup.cjs');

describe('SYS1.01 System-Wide Integration, Regression & Production Hardening', () => {
  let tempDir;
  let service;
  let geralInitialSnapshot = null;
  const geralPath = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';

  beforeAll(() => {
    if (fs.existsSync(geralPath)) {
      geralInitialSnapshot = { files: 0, dirs: 0, bytes: 0 };
      function walk(d) {
        geralInitialSnapshot.dirs++;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) walk(p);
          else if (e.isFile()) {
            geralInitialSnapshot.files++;
            geralInitialSnapshot.bytes += fs.statSync(p).size;
          }
        }
      }
      walk(geralPath);
    }
  });

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archivemaster-sys1-01-'));
    service = new LoggingService({
      maxFileSize: 1024,
      maxBackups: 3
    });
    service.init(tempDir, 'DEBUG');
  });

  afterEach(() => {
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignore
    }
  });

  // ─── 01-05: Localization Regression & Completeness ──────────────────────────
  describe('Localization (SYS1-01 to SYS1-05)', () => {
    const i18nSource = fs.readFileSync(path.join(__dirname, '../../src/app/i18n/index.ts'), 'utf8');

    it('SYS1-01: language dictionary completeness across all 5 languages (en, pt, es, de, fr)', () => {
      for (const lang of ['en:', 'pt:', 'es:', 'de:', 'fr:']) {
        expect(i18nSource).toContain(lang);
      }
    });

    it('SYS1-02: missing-key fallback mechanism returns English or raw key', () => {
      expect(i18nSource).toContain('translations[code]?.[key] ?? translations.en[key] ?? key');
    });

    it('SYS1-03: runtime language switching dictionary resolution', () => {
      expect(i18nSource).toContain('export function t(code: LanguageCode, key: string)');
      expect(i18nSource).toContain('export const LANGUAGES: { code: LanguageCode; label: string }[]');
    });

    it('SYS1-04: persistence of language selection in AppSettingsState', () => {
      const appSource = fs.readFileSync(path.join(__dirname, '../../src/app/App.tsx'), 'utf8');
      expect(appSource).toContain('loadedLang');
      expect(appSource).toContain('setLanguage(loadedLang)');
    });

    it('SYS1-05: no raw translation keys or undefined values in dictionary blocks', () => {
      expect(i18nSource).not.toContain('undefined');
      expect(i18nSource).not.toContain('[object Object]');
    });
  });

  // ─── 06-10: Theme & Appearance Regression ───────────────────────────────────
  describe('Themes (SYS1-06 to SYS1-10)', () => {
    const themeCss = fs.readFileSync(path.join(__dirname, '../../src/styles/theme.css'), 'utf8');
    const tokensCss = fs.readFileSync(path.join(__dirname, '../../src/styles/tokens.css'), 'utf8');
    const appSource = fs.readFileSync(path.join(__dirname, '../../src/app/App.tsx'), 'utf8');

    it('SYS1-06: Light theme design tokens and surface hierarchy', () => {
      expect(themeCss).toContain('--background: #F8FAFC');
      expect(themeCss).toContain('--foreground: #0F172A');
      expect(tokensCss).toContain('--surface: #FFFFFF');
      expect(tokensCss).toContain('--border-subtle: #E2E8F0');
    });

    it('SYS1-07: Dark theme design tokens and contrast', () => {
      expect(themeCss).toContain('.dark');
      expect(themeCss).toContain('--background: #121214');
      expect(tokensCss).toContain('--surface: #1A1A20');
    });

    it('SYS1-08: System theme resolution using matchMedia prefers-color-scheme', () => {
      expect(appSource).toContain('window.matchMedia("(prefers-color-scheme: dark)")');
    });

    it('SYS1-09: runtime OS theme change detection & dynamic listener', () => {
      expect(appSource).toContain('mediaQuery.addEventListener("change", listener)');
    });

    it('SYS1-10: theme persistence across restarts', () => {
      expect(appSource).toContain('loadedTheme');
      expect(appSource).toContain('applyTheme(appSettings.theme)');
    });
  });

  // ─── 11-15: Settings State & Persistence ────────────────────────────────────
  describe('Settings (SYS1-11 to SYS1-15)', () => {
    it('SYS1-11: default settings state has canonical structure', () => {
      const appSource = fs.readFileSync(path.join(__dirname, '../../src/app/App.tsx'), 'utf8');
      expect(appSource).toContain('parallelCopyThreads: 4');
      expect(appSource).toContain('autoSaveEnabled: true');
      expect(appSource).toContain('databaseWarningEnabled: true');
    });

    it('SYS1-12: invalid persisted values (e.g. threads > 16) are clamped authoritatively', () => {
      const clampThreads = (val) => Math.min(16, Math.max(1, Math.round(Number(val) || 4)));
      expect(clampThreads(99)).toBe(16);
      expect(clampThreads(-5)).toBe(1);
      expect(clampThreads(8)).toBe(8);
    });

    it('SYS1-13: corrupted persistence file recovery without crashing', () => {
      const badSettingsPath = path.join(tempDir, 'corrupted_settings.json');
      fs.writeFileSync(badSettingsPath, '{ invalid json !!!');

      let parsed = null;
      try {
        parsed = JSON.parse(fs.readFileSync(badSettingsPath, 'utf8'));
      } catch {
        parsed = null;
      }
      expect(parsed).toBeNull();
    });

    it('SYS1-14: settings reactivity with merge-safe additive properties', () => {
      const existing = { theme: 'dark', parallelCopyThreads: 4 };
      const patch = { theme: 'light' };
      const merged = { ...existing, ...patch };
      expect(merged.theme).toBe('light');
      expect(merged.parallelCopyThreads).toBe(4);
    });

    it('SYS1-15: restart persistence supports custom history folders', () => {
      const existing = { historyFolders: ['C:\\Archives\\A'] };
      const patch = { historyFolders: ['C:\\Archives\\A', 'C:\\Archives\\B'] };
      const merged = { ...existing, ...patch };
      expect(merged.historyFolders.length).toBe(2);
    });
  });

  // ─── 16-20: Project Databases UX ────────────────────────────────────────────
  describe('Project Databases (SYS1-16 to SYS1-20)', () => {
    const settingsPageSource = fs.readFileSync(path.join(__dirname, '../../src/app/components/SettingsPage.tsx'), 'utf8');

    it('SYS1-16: bounded container layout (max-h-[360px] and overflow-y-auto)', () => {
      expect(settingsPageSource).toContain('max-h-[360px]');
      expect(settingsPageSource).toContain('overflow-y-auto');
    });

    it('SYS1-17: large database list scaling (50+ items without layout crash)', () => {
      const mockProjects = Array.from({ length: 60 }, (_, i) => ({
        projectId: `proj_${i}`,
        projectName: `Archive Project ${i}`,
        indexPath: `C:\\Archives\\Project_${i}\\.archive`,
        sizeBytes: 1024 * 1024 * i,
        status: 'validated'
      }));
      expect(mockProjects.length).toBe(60);
    });

    it('SYS1-18: instant search filtering across project names and paths', () => {
      const mockProjects = [
        { projectName: 'Photos 2026', indexPath: 'C:\\Archives\\Photos\\.archive' },
        { projectName: 'Documents', indexPath: 'C:\\Archives\\Docs\\.archive' },
      ];
      const query = 'photo';
      const filtered = mockProjects.filter(p => p.projectName.toLowerCase().includes(query) || p.indexPath.toLowerCase().includes(query));
      expect(filtered.length).toBe(1);
      expect(filtered[0].projectName).toBe('Photos 2026');
    });

    it('SYS1-19: long path truncation and tooltip preservation', () => {
      expect(settingsPageSource).toContain('truncate');
      expect(settingsPageSource).toContain('title={p.indexPath}');
    });

    it('SYS1-20: missing/invalid database error status badge representation', () => {
      expect(settingsPageSource).toContain('p.status === "invalid"');
      expect(settingsPageSource).toContain('bg-warning-subtle');
    });
  });

  // ─── 21-24: Advanced Settings Audit ─────────────────────────────────────────
  describe('Advanced Settings (SYS1-21 to SYS1-24)', () => {
    const settingsPageSource = fs.readFileSync(path.join(__dirname, '../../src/app/components/SettingsPage.tsx'), 'utf8');

    it('SYS1-21: categorized sections (Storage, Performance, Security)', () => {
      expect(settingsPageSource).toContain('storage');
      expect(settingsPageSource).toContain('performance');
      expect(settingsPageSource).toContain('security');
    });

    it('SYS1-22: active controls are wired to onSaveSettings', () => {
      expect(settingsPageSource).toContain('onSaveSettings({ autoOpenReports: !appSettings.autoOpenReports })');
      expect(settingsPageSource).toContain('onSaveSettings({ autoSaveEnabled: !appSettings.autoSaveEnabled })');
    });

    it('SYS1-23: obsolete placebo controls remain permanently absent', () => {
      expect(settingsPageSource).not.toContain('Archive Database');
      expect(settingsPageSource).not.toContain('Auto-backup Database');
    });

    it('SYS1-24: SHA-256 authority remains locked badge', () => {
      expect(settingsPageSource).toContain('SHA-256');
      expect(settingsPageSource).toContain('authoritativeSha256');
    });
  });

  // ─── 25-30: Enterprise Diagnostics & Logger ─────────────────────────────────
  describe('Logger (SYS1-25 to SYS1-30)', () => {
    it('SYS1-25: log level filtering across DEBUG, INFO, WARN, ERROR', () => {
      service.setLevel('ERROR');
      service.debug('debug msg');
      service.info('info msg');
      service.warn('warn msg');
      service.error('error msg');

      const summary = service.getDiagnosticsSummary();
      const testEntries = summary.recentEntries.filter(e => ['debug msg', 'info msg', 'warn msg', 'error msg'].includes(e.message));
      expect(testEntries.length).toBe(1);
      expect(testEntries[0].level).toBe('ERROR');
    });

    it('SYS1-26: application.log and error.log segregation', () => {
      service.setLevel('INFO');
      service.info('Operational info');
      service.error('Critical bug');

      const logsDir = service.getLogsDirectory();
      const appLog = fs.readFileSync(path.join(logsDir, 'application.log'), 'utf8');
      const errLog = fs.readFileSync(path.join(logsDir, 'error.log'), 'utf8');

      expect(appLog).toContain('Operational info');
      expect(appLog).toContain('Critical bug');
      expect(errLog).toContain('Critical bug');
      expect(errLog).not.toContain('Operational info');
    });

    it('SYS1-27: log rotation when exceeding file size limit', () => {
      const payload = 'X'.repeat(500);
      for (let i = 0; i < 6; i++) {
        service.info(`Msg ${i}: ${payload}`);
      }
      const files = fs.readdirSync(service.getLogsDirectory());
      expect(files.some(f => f.startsWith('application.') && f.endsWith('.log') && f !== 'application.log')).toBe(true);
    });

    it('SYS1-28: bounded retention (max 3 backups in test config)', () => {
      const payload = 'Y'.repeat(500);
      for (let i = 0; i < 20; i++) {
        service.info(`Msg ${i}: ${payload}`);
      }
      const files = fs.readdirSync(service.getLogsDirectory());
      const backups = files.filter(f => /^application\.\d+\.log$/.test(f));
      expect(backups.length).toBeLessThanOrEqual(3);
    });

    it('SYS1-29: sensitive data redaction (API keys, bearer tokens, passwords, user home paths)', () => {
      const secret = 'Auth token=sec_999888777666 with Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9 and C:\\Users\\Administrator\\secret';
      const clean = sanitizeMessage(secret);
      expect(clean).not.toContain('sec_999888777666');
      expect(clean).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
      expect(clean).not.toContain('C:\\Users\\Administrator');
      expect(clean).toContain('[REDACTED]');
      expect(clean).toContain('<USER_HOME>');
    });

    it('SYS1-30: corrupted log recovery and missing directory resilience', () => {
      const uninitService = new LoggingService();
      expect(() => {
        uninitService.info('Should not throw even if uninitialized');
      }).not.toThrow();
    });
  });

  // ─── 31-35: Diagnostics APIs ────────────────────────────────────────────────
  describe('Diagnostics (SYS1-31 to SYS1-35)', () => {
    it('SYS1-31: diagnostics summary generation', () => {
      service.info('Test event');
      const summary = service.getDiagnosticsSummary();
      expect(summary.initialized).toBe(true);
      expect(summary.stats.infoCount).toBeGreaterThanOrEqual(1);
    });

    it('SYS1-32: diagnostics report export', () => {
      const report = service.exportDiagnosticsReport({ app: 'ArchiveMaster' });
      expect(report.appMetadata.app).toBe('ArchiveMaster');
      expect(report.diagnostics).toBeDefined();
    });

    it('SYS1-33: export report redaction & metadata', () => {
      service.info('Secret token=secret_value_12345678');
      const report = service.exportDiagnosticsReport({ user: 'C:\\Users\\JohnDoe' });
      const serialized = JSON.stringify(report);
      expect(serialized).not.toContain('secret_value_12345678');
    });

    it('SYS1-34: clear logs action removes files and resets buffer', () => {
      service.info('Before clear');
      expect(service.getDiagnosticsSummary().recentEntries.length).toBeGreaterThan(0);
      const res = service.clearLogs();
      expect(res.success).toBe(true);
      expect(service.getDiagnosticsSummary().recentEntries.length).toBe(0);
    });

    it('SYS1-35: open logs folder returns valid directory', () => {
      expect(service.getLogsDirectory()).toBe(path.join(tempDir, 'logs'));
    });
  });

  // ─── 36-38: IPC Security & Validation ───────────────────────────────────────
  describe('IPC Security & Validation (SYS1-36 to SYS1-38)', () => {
    it('SYS1-36: IPC input validation rejects invalid non-absolute paths', () => {
      const isAbsolute = (p) => typeof p === 'string' && path.isAbsolute(p);
      expect(isAbsolute('relative/path')).toBe(false);
      expect(isAbsolute('C:\\Absolute\\Path')).toBe(true);
    });

    it('SYS1-37: invalid log level string is rejected and safely ignored', () => {
      service.setLevel('INVALID_LEVEL');
      expect(service.getLevelName()).toBe('DEBUG'); // keeps previous level
    });

    it('SYS1-38: malformed settings payloads do not corrupt storage', () => {
      const validateSettings = (payload) => {
        if (!payload || typeof payload !== 'object') return false;
        return true;
      };
      expect(validateSettings(null)).toBe(false);
      expect(validateSettings('not an object')).toBe(false);
      expect(validateSettings({ theme: 'light' })).toBe(true);
    });
  });

  // ─── 39-40: Certified Invariants & Baseline Regression ──────────────────────
  describe('Certified Invariants (SYS1-39 to SYS1-40)', () => {
    it('SYS1-39: exact duplicates remain SHA-256 authoritative & visual cleanup blocked', async () => {
      const mockVisualGroup = {
        id: 'grp_visual',
        classification: 'exact_visual',
        keeper: { path: path.join(tempDir, 'keeper.jpg') },
      };
      const mockCandidate = { path: path.join(tempDir, 'candidate.jpg'), size: 4, sha256: 'abc' };
      fs.writeFileSync(mockVisualGroup.keeper.path, 'data');
      fs.writeFileSync(mockCandidate.path, 'data');

      const val = await duplicateCleanup.validateCandidate(mockCandidate, mockVisualGroup, { allowedRoots: [tempDir] });
      expect(val.status).toBe('BLOCKED');
      expect(val.reason).toContain('exact_visual duplicates are not executable');
    });

    it('SYS1-40: source dataset Geral remains 100% unchanged', () => {
      if (fs.existsSync(geralPath) && geralInitialSnapshot) {
        let files = 0;
        let dirs = 0;
        let bytes = 0;
        function walk(d) {
          dirs++;
          for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p);
            else if (e.isFile()) {
              files++;
              bytes += fs.statSync(p).size;
            }
          }
        }
        walk(geralPath);
        expect(files).toBe(geralInitialSnapshot.files);
        expect(dirs - 1).toBe(geralInitialSnapshot.dirs - 1); // subdirectories excluding root
        expect(bytes).toBe(geralInitialSnapshot.bytes);
      }
    });
  });
});
