// 14.7 — BUILD REPORT CONTRACT REGRESSION
// Locks the dynamic build-report behavior introduced in 14.6:
//  - name is always `build-report - <Project>.json` (never legacy fixed name)
//  - finalizeBuild success/failure/write-failure paths behave as specified
//  - main.cjs keeps recording output baseName as projectName and quality ||20
const fs = require('fs');
const path = require('path');
const { finalizeBuild } = require('../buildFinalization.cjs');
const {
  sanitizeProjectNameForFilename,
  getBuildReportFilename,
  isBuildReportFilename,
} = require('../buildReportName.cjs');

describe('14.7 buildReport contract', () => {
  describe('naming (dynamic, deterministic)', () => {
    it('produces build-report - <Project>.json', () => {
      expect(getBuildReportFilename('My Archive')).toBe('build-report - My Archive.json');
    });

    it('sanitizes filesystem-illegal characters deterministically', () => {
      const a = getBuildReportFilename('E2E: Validation*A?');
      const b = getBuildReportFilename('E2E: Validation*A?');
      expect(a).toBe(b);
      expect(a).toMatch(/^build-report - E2E_ Validation_A_\.json$/);
      for (const ch of ['\\', '/', ':', '*', '?', '"', '<', '>', '|']) {
        expect(getBuildReportFilename(`x${ch}y`).includes(ch)).toBe(false);
      }
    });

    it('falls back to "project" for empty names', () => {
      expect(getBuildReportFilename('')).toBe('build-report - project.json');
      expect(getBuildReportFilename(null)).toBe('build-report - project.json');
    });

    it('isBuildReportFilename matches dynamic and legacy-protected forms only', () => {
      expect(isBuildReportFilename('build-report - My Archive – 25-08-2026.json')).toBe(true);
      expect(isBuildReportFilename('BUILD-REPORT - X.JSON')).toBe(true);
      expect(isBuildReportFilename('build-report.json')).toBe(true); // protected too
      expect(isBuildReportFilename('report.json')).toBe(false);
      expect(isBuildReportFilename('build-report.txt')).toBe(false);
      expect(isBuildReportFilename('build-report.json.bak')).toBe(false);
      expect(isBuildReportFilename('my build-report notes.json')).toBe(false); // must START with the prefix
    });
  });

  describe('finalizeBuild paths', () => {
    const reportNameFor = (base) => getBuildReportFilename(base);

    it('success: reconciles → writes report → removes state → complete', async () => {
      const calls = [];
      const errors = [];
      const res = await finalizeBuild({
        reconcile: async () => { calls.push('reconcile'); return []; },
        buildReport: (finalErrors) => {
          calls.push('buildReport');
          return { projectName: 'Proj', errors: finalErrors };
        },
        writeReport: async (report) => {
          calls.push('writeReport');
          expect(report.projectName).toBe('Proj');
          // written under the DYNAMIC name in production; assert helper agrees
          expect(reportNameFor(report.projectName)).toBe('build-report - Proj.json');
        },
        removeState: async () => { calls.push('removeState'); },
        onPhase: () => {},
        errors,
      });
      expect(res).toEqual({ success: true, reportWritten: true });
      expect(calls).toEqual(['reconcile', 'buildReport', 'writeReport', 'removeState']);
      expect(errors).toHaveLength(0);
    });

    it('reconciliation failure is recorded but the report is still written', async () => {
      const errors = [];
      let wrote = null;
      const res = await finalizeBuild({
        reconcile: async () => { throw new Error('disc mismatch'); },
        buildReport: (finalErrors) => ({ errors: finalErrors }),
        writeReport: async (r) => { wrote = r; },
        removeState: async () => { throw new Error('must not run'); },
        onPhase: () => {},
        errors,
      });
      expect(res.success).toBe(false);
      expect(res.reportWritten).toBe(true);
      expect(wrote.errors.some((e) => e.file === 'reconciliation' && /disc mismatch/.test(e.error))).toBe(true);
    });

    it('report write failure returns reportWritten:false and tags the error', async () => {
      const errors = [];
      const res = await finalizeBuild({
        reconcile: async () => [],
        buildReport: () => ({}),
        writeReport: async () => { throw new Error('disk full'); },
        removeState: async () => {},
        onPhase: () => {},
        errors,
      });
      expect(res).toEqual({ success: false, reportWritten: false });
      expect(errors.some((e) => e.file === 'build-report.json')).toBe(true);
    });

    it('non-empty final errors prevent state removal', async () => {
      const calls = [];
      const res = await finalizeBuild({
        reconcile: async () => [{ file: 'a.txt', error: 'missing' }],
        buildReport: (e) => ({ errors: e }),
        writeReport: async () => {},
        removeState: async () => { calls.push('removeState'); },
        onPhase: () => {},
        errors: [],
      });
      expect(res.success).toBe(false);
      expect(calls).toEqual([]); // state kept for resume/inspection
    });
  });

  describe('main.cjs canary (production contract)', () => {
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.cjs'), 'utf8');

    it('records output baseName as projectName (not profile label)', () => {
      expect(mainSrc.includes('projectName: baseName')).toBe(true);
      expect(mainSrc.includes('projectName: plan.profileLabel')).toBe(false);
    });

    it('thumbnailQuality fallback is 20 (aligned with new-project default)', () => {
      expect(mainSrc.includes('thumbnailQuality: options.thumbnailQuality || 20')).toBe(true);
      expect(mainSrc.includes('thumbnailQuality: options.thumbnailQuality || 90')).toBe(false);
    });

    it('writes the report via getBuildReportFilename(baseName)', () => {
      expect(mainSrc.includes('getBuildReportFilename(baseName)')).toBe(true);
    });

    it('legacy fixed-name report writer is absent', () => {
      expect(/writeFile\([^)]*'build-report\.json'/.test(mainSrc)).toBe(false);
      expect(mainSrc.includes("path.join(outputPath, 'build-report.json')")).toBe(false);
    });
  });
});
