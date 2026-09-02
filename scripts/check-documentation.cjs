// Automated documentation infrastructure checks for ArchiveMaster
// Detects missing canonical documents and known obsolete references.
// Returns non-zero exit code if a required document is missing.

const fs = require('fs');
const path = require('path');

const DOCS_DIR = path.join(__dirname, '..', 'docs', 'opencode');
const ROOT_DOCS = path.join(__dirname, '..', 'docs');

let fail = false;

// ─── Canonical documents that MUST exist ──────────────────────────────────

const REQUIRED_DOCS = [
  { name: 'PROJECT_MEMORY.md', dir: DOCS_DIR, desc: 'High-level project truth' },
  { name: 'SYSTEM_INDEX.md', dir: DOCS_DIR, desc: 'Subsystem-to-file map' },
  { name: 'CURRENT_STATE.md', dir: DOCS_DIR, desc: 'Live application status' },
  { name: 'DEVELOPMENT_RULES.md', dir: DOCS_DIR, desc: 'Mandatory workflow' },
  { name: 'CHANGELOG.md', dir: DOCS_DIR, desc: 'Feature timeline' },
  { name: 'FILES_ARCHITECTURE.md', dir: DOCS_DIR, desc: 'Files module architecture' },
  { name: 'BUILD_UI_ARCHITECTURE.md', dir: ROOT_DOCS, desc: 'BUILD ARCHIVE UI invariants' },
];

console.log('=== ArchiveMaster Documentation Validator ===\n');

for (const doc of REQUIRED_DOCS) {
  const fullPath = path.join(doc.dir, doc.name);
  const exists = fs.existsSync(fullPath);
  console.log(`${exists ? 'PASS' : 'FAIL'}: ${doc.name} (${doc.desc})${exists ? '' : ' — MISSING'}`);
  if (!exists) fail = true;
}

// ─── SYSTEM_INDEX must reference canonical documents ──────────────────────

const systemIndex = path.join(DOCS_DIR, 'SYSTEM_INDEX.md');
if (fs.existsSync(systemIndex)) {
  const content = fs.readFileSync(systemIndex, 'utf8');

  const indexRefs = [
    { name: 'FILES_ARCHITECTURE', pattern: /FILES_ARCHITECTURE\.md/ },
    { name: 'BUILD_UI_ARCHITECTURE', pattern: /BUILD_UI_ARCHITECTURE\.md/ },
    { name: 'DEVELOPMENT_RULES', pattern: /DEVELOPMENT_RULES/ },
    { name: 'CURRENT_STATE', pattern: /CURRENT_STATE/ },
    { name: 'PROJECT_MEMORY', pattern: /PROJECT_MEMORY/ },
    { name: 'CHANGELOG', pattern: /CHANGELOG/ },
  ];

  for (const ref of indexRefs) {
    const found = ref.pattern.test(content);
    console.log(`${found ? 'PASS' : 'FAIL'}: SYSTEM_INDEX references ${ref.name}${found ? '' : ' — NOT FOUND'}`);
    if (!found) fail = true;
  }
}

// ─── Known obsolete references that must NOT exist ────────────────────────

const APP_TSX = fs.readFileSync(path.join(__dirname, '..', 'src', 'app', 'App.tsx'), 'utf8');

const OBSOLETE_CHECKS = [
  { label: 'No "Building Archive" text', test: !APP_TSX.includes('Building Archive') },
  { label: 'No "Expected Result" text', test: !APP_TSX.includes('Expected Result') },
  { label: 'No buildModalOpen state', test: !APP_TSX.includes('buildModalOpen') },
  { label: 'No FilesPage() plain function call', test: !APP_TSX.includes('activePage === "files"     && FilesPage()') },
  { label: 'FilesPage rendered as JSX component', test: /<FilesPage(?:\s|\/\>)/.test(APP_TSX) },
];

console.log('');
for (const check of OBSOLETE_CHECKS) {
  console.log(`${check.test ? 'PASS' : 'FAIL'}: ${check.label}`);
  if (!check.test) fail = true;
}

// ─── Documentation status headers ─────────────────────────────────────────

const ALL_DOCS = [
  { name: 'PROJECT_MEMORY.md', dir: DOCS_DIR },
  { name: 'SYSTEM_INDEX.md', dir: DOCS_DIR },
  { name: 'CURRENT_STATE.md', dir: DOCS_DIR },
  { name: 'DEVELOPMENT_RULES.md', dir: DOCS_DIR },
  { name: 'CHANGELOG.md', dir: DOCS_DIR },
  { name: 'FILES_ARCHITECTURE.md', dir: DOCS_DIR },
  { name: 'BUILD_UI_ARCHITECTURE.md', dir: ROOT_DOCS },
];

console.log('');
for (const doc of ALL_DOCS) {
  const fullPath = path.join(doc.dir, doc.name);
  if (!fs.existsSync(fullPath)) continue;
  const content = fs.readFileSync(fullPath, 'utf8');
  const hasStatus = /\*\*Status:\*\*/.test(content);
  console.log(`${hasStatus ? 'PASS' : 'FAIL'}: ${doc.name} has status header${hasStatus ? '' : ' — MISSING'}`);
  if (!hasStatus) fail = true;
}

// ─── No hardcoded dark class on root ──────────────────────────────────────

console.log('');
console.log(`${!APP_TSX.includes('className="dark flex') ? 'PASS' : 'FAIL'}: No hardcoded dark class on root`);
if (APP_TSX.includes('className="dark flex')) fail = true;

// ─── suggestProjectName is module-level ───────────────────────────────────

const hasInnerSuggest = APP_TSX.includes('  const suggestProjectName = (): string =>');
console.log(`${!hasInnerSuggest ? 'PASS' : 'FAIL'}: suggestProjectName NOT inside App()`);
if (hasInnerSuggest) fail = true;

// ─── Result ───────────────────────────────────────────────────────────────

console.log(`\n${fail ? 'SOME CHECKS FAILED' : 'ALL CHECKS PASSED'}`);
if (!fail) console.log('Canonical documentation infrastructure is intact.');
process.exit(fail ? 1 : 0);
