// MB40 — Windows attributes helper (unit). Synthetic PowerShell output injected via
// the `run` parameter; no real PowerShell / Windows required.
const { readDirectoryAttributes, getAttributes, parseAttributesLine, normalizeKey } = require('../attributes.cjs');

describe('attributes — directory read (one PowerShell call)', () => {
  it('parses FullName<TAB>Attributes lines into a path-keyed map', async () => {
    const fakeRun = async () => [
      'C:\\fx\\normal.txt\tNormal',
      'C:\\fx\\hidden.txt\tHidden, Archive',
      'C:\\fx\\readonly.txt\tReadOnly',
      'C:\\fx\\sys.txt\tSystem, Hidden',
    ].join('\n');
    const map = await readDirectoryAttributes('C:\\fx', fakeRun);
    expect(map[normalizeKey('C:\\fx\\normal.txt')]).toEqual({ readOnly: false, hidden: false, system: false });
    expect(map[normalizeKey('C:\\fx\\hidden.txt')]).toEqual({ readOnly: false, hidden: true, system: false });
    expect(map[normalizeKey('C:\\fx\\readonly.txt')]).toEqual({ readOnly: true, hidden: false, system: false });
    expect(map[normalizeKey('C:\\fx\\sys.txt')]).toEqual({ readOnly: false, hidden: true, system: true });
  });

  it('fail-open on runner error (never hides legitimate files)', async () => {
    const map = await readDirectoryAttributes('C:\\fx', async () => { throw new Error('boom'); });
    expect(map).toEqual({});
  });

  it('ignore malformed lines', async () => {
    const map = await readDirectoryAttributes('C:\\fx', async () => ['no-tab-here', '', '\t'].join('\n'));
    expect(map).toEqual({});
  });
});

describe('attributes — single file', () => {
  it('returns the parsed attributes', async () => {
    const fakeRun = async () => 'C:\\fx\\a.txt\tReadOnly, System';
    const a = await getAttributes('C:\\fx\\a.txt', fakeRun);
    expect(a).toEqual({ readOnly: true, hidden: false, system: true });
  });

  it('fail-open on runner error', async () => {
    const a = await getAttributes('C:\\fx\\a.txt', async () => { throw new Error('boom'); });
    expect(a).toEqual({ readOnly: false, hidden: false, system: false });
  });
});

describe('attributes — security contract (main-only)', () => {
  it('has no electron / ipcRenderer / renderer surface', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'attributes.cjs'), 'utf8');
    expect(src).not.toMatch(/require\(['"]electron['"]\)/);
    expect(src).not.toMatch(/ipcRenderer/);
    expect(src).not.toMatch(/contextBridge/);
  });
});