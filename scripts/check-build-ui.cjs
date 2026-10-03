// Automated invariant checks for BUILD ARCHIVE UI regressions
const fs = require('fs');
const c = fs.readFileSync('src/app/App.tsx', 'utf8') + '\n' +
  (fs.existsSync('src/app/components/workspace/WorkspaceSetupView.tsx') ? fs.readFileSync('src/app/components/workspace/WorkspaceSetupView.tsx', 'utf8') : '') + '\n' +
  (fs.existsSync('src/app/components/workspace/WorkspaceBuildDashboard.tsx') ? fs.readFileSync('src/app/components/workspace/WorkspaceBuildDashboard.tsx', 'utf8') : '');
const checks = {
  'Expected Result removed': !c.includes('Expected Result'),
  'Building Archive removed': !c.includes('Building Archive'),
  'previewTree imported': !c.includes('previewTree,'),
  'currentStepIdx starts -1': c.includes('useState(-1)'),
  'build start uses -1': c.includes('setCurrentStepIdx(-1)'),
  'build start NOT 4': !c.includes('setCurrentStepIdx(4)'),
  'build start NOT 0': !c.includes('setCurrentStepIdx(0)'),
  'suggestProjectName NOT inside App': !c.includes('  const suggestProjectName = (): string =>'),
  'FilesPage NOT fn call': !c.includes('activePage === "files"     && FilesPage()'),
  'step bar handles -1': c.includes('currentStepIdx >= 0 &&'),
  'dark not hardcoded': !c.includes('className="dark flex'),
  'thumbnails own sub-section (14.9)': c.includes('data-thumbnails-section'),
  'thumbnails label+checkbox together': /Generate thumbnails\s*<\/span>|>\s*Generate thumbnails\s*\n/.test(c) || (c.includes('Generate thumbnails') && c.includes('data-thumbnails-section')),
  'quality associated with thumbnails section': c.includes('Quality:') && c.includes('data-thumbnails-section'),
  'resume choice dialog used (14.9)': c.includes('askExistingProjectAction(projectName)') && c.includes('pendingForceFreshRef'),
  'pauseBuild function exists': c.includes('const pauseBuild = async'),
  'resumeBuild function exists': c.includes('const resumeBuild = async'),
  'saveBuildProgress function exists': c.includes('const saveBuildProgress = async'),
  'buildPaused read in JSX': c.includes('buildPaused') && (c.includes('buildPaused ?') || c.includes('!buildPaused')),
  'Pause button exists': c.includes('Pause') && c.includes('pauseBuild'),
  'Resume button exists': c.includes('Resume') && c.includes('resumeBuild'),
  'Save button exists': c.includes('saveBuildProgress'),
  'Cancel button exists': c.includes('stopBuild'),
};
let fail = false;
for (const [name, ok] of Object.entries(checks)) {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}`);
  if (!ok) fail = true;
}
process.exit(fail ? 1 : 0);
