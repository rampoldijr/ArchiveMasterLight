// one-off: append 14.10 contract canary + docs rows
const fs = require('fs');

let sc = fs.readFileSync('electron/__tests__/settingsContract.regression.test.cjs', 'utf8');
const canary = `
    it('14.10: build history is a read-model over existing reports (no second source of truth)', () => {
      const bh = read('electron/buildHistory.cjs');
      expect(has(bh, "require('./buildReportName.cjs')")).toBe(true);
      expect(has(bh, 'isBuildReportFilename')).toBe(true);
      expect(has(bh, 'sha256')).toBe(false); // never hashes archives
      expect(has(bh, 'verification - ')).toBe(true);
      const pre = read('electron/preload.cjs');
      expect(has(pre, 'listBuildHistory')).toBe(true);
      // read-only channel only
      expect(has(pre, "invoke('history:list'")).toBe(true);
      expect(/history:(add|remove|delete|write)/.test(pre)).toBe(false);
    });
`;
const anchorSC = "    it('parallel threads clamp reaches build options (1-16)', () => {";
if (!sc.includes(anchorSC)) { console.error('sc anchor missing'); process.exit(1); }
sc = sc.replace(anchorSC, canary + '\n' + anchorSC);
fs.writeFileSync('electron/__tests__/settingsContract.regression.test.cjs', sc);

let si = fs.readFileSync('docs/opencode/SYSTEM_INDEX.md', 'utf8');
si = si.replace('**Last Verified:** 2026-08-25 (14.9-R0)', '**Last Verified:** 2026-08-25 (14.10)');
const verRow = '| Archive verification | `electron/archiveVerifier.cjs`';
const idx = si.indexOf(verRow);
if (idx < 0) { console.error('SI anchor missing'); process.exit(1); }
const eol = si.indexOf('\n', idx);
const row = '\n| Build History | `electron/buildHistory.cjs` + `src/app/components/BuildHistoryDashboard.tsx` + IPC `history:list` | READ-MODEL over dynamic build/verification reports and `.archive-state.json`; search/filter/sort; statuses derived (Completed/Interrupted/Failed/In Progress/Verified/Issues + resumed flag); no deletion, no hashing, live view reuses `build:progress` |';
si = si.slice(0, eol) + row + si.slice(eol);
fs.writeFileSync('docs/opencode/SYSTEM_INDEX.md', si);

let pm = fs.readFileSync('docs/opencode/PROJECT_MEMORY.md', 'utf8');
const pmAnchor = '| ARCHIVE VERIFICATION |';
if (!pm.includes(pmAnchor)) { console.error('PM anchor missing'); process.exit(1); }
const pmRow = '| BUILD HISTORY | `electron/buildHistory.cjs` (+ BuildHistoryDashboard UI, `history:list`) | Read-model dashboard deriving records from existing build/verification reports and state files; watched-folders list persisted in settings.json; strictly observational |\n';
pm = pm.replace(pmAnchor, pmRow + pmAnchor);
const invAnchor = '- Detect Duplicates OFF means the duplicate engine is NOT invoked for that scan/plan/build.';
if (!pm.includes(invAnchor)) { console.error('PM inv anchor missing'); process.exit(1); }
pm = pm.replace(invAnchor, invAnchor + '\n- Build History is a derived READ MODEL: it consumes existing reports/state and must never become a second source of truth or gain destructive powers.');
fs.writeFileSync('docs/opencode/PROJECT_MEMORY.md', pm);

console.log('canary + SYSTEM_INDEX + PROJECT_MEMORY updated');
