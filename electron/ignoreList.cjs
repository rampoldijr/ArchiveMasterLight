// Ignore List authority (MEGA BATCH 43).
//
// The project uses absolute paths as the operational identity everywhere
// (selection, cleanup, recovery). The Ignore List therefore persists normalized
// absolute paths inside the EXISTING settings file — no second database, no
// second settings file, no parallel store. Writes are merge-safe: every other
// settings key (including the merge-safe `analysis` sub-object) is preserved.
//
// Normalization contract (documented in the MB43 design doc):
//   - entries are trimmed, must be absolute, and are stored via path.normalize
//     (backslashes on Windows); the display value keeps the original case;
//   - deduplication is case-insensitive via a lowercased normalized key
//     (Windows file systems are case-insensitive; ArchiveMaster is Windows-only);
//   - because identity is path-based, moving/renaming a file invalidates its
//     ignore entry (documented limitation, consistent with cleanup/recovery).
//
// The list never touches files: no delete, no move, no copy, no attribute
// change. It is only consulted as a cheap pre-hash filter during analysis and
// as a session quick filter over already-loaded results.

const fs = require('fs/promises');
const path = require('path');

// ─── Identity helpers ────────────────────────────────────────────────────────

function normalizePath(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (trimmed.length === 0) return null;
  const absolute = path.isAbsolute(trimmed) ? trimmed : null;
  if (!absolute) return null;
  return path.normalize(absolute);
}

// Case-insensitive key for dedupe/lookup on Windows.
function normalizeKey(entry) {
  return normalizePath(entry)?.toLowerCase() || null;
}

// Dedupe a list preserving order; keeps the FIRST occurrence per key.
function dedupe(entries) {
  const seen = new Set();
  const out = [];
  for (const e of entries) {
    const key = normalizeKey(e);
    if (key === null) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalizePath(e));
  }
  return out;
}

// ─── Persistence (merge-safe over the existing settings file) ───────────────

async function readSettingsObject(settingsPath) {
  try {
    const text = await fs.readFile(settingsPath, 'utf8');
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

// Load the persisted ignore list (valid absolute entries, deduped). Empty on
// malformed settings / missing file — never throws.
async function loadList(settingsPath) {
  const settings = await readSettingsObject(settingsPath);
  const raw = Array.isArray(settings.ignoreList) ? settings.ignoreList : [];
  return dedupe(raw.filter((e) => typeof e === 'string'));
}

// O(1)-ish lookup Set (lowercased keys). Empty list → empty set (no-op).
function toLookup(list) {
  const set = new Set();
  for (const e of list) {
    const key = normalizeKey(e);
    if (key !== null) set.add(key);
  }
  return set;
}

// Add entries, merge-safe, deduped against the existing list and within the
// batch. Returns honest per-input results:
//   added   — paths actually persisted
//   skipped — duplicates (already ignored) or invalid (non-absolute) paths
async function addEntries(settingsPath, paths) {
  const input = Array.isArray(paths) ? paths : [];
  const current = await loadList(settingsPath);
  const lookup = toLookup(current);
  const added = [];
  const skipped = [];
  for (const p of input) {
    const norm = normalizePath(p);
    if (norm === null) { skipped.push({ path: p, reason: 'INVALID_PATH' }); continue; }
    const key = normalizeKey(norm);
    if (lookup.has(key)) { skipped.push({ path: norm, reason: 'ALREADY_IGNORED' }); continue; }
    lookup.add(key);
    added.push(norm);
  }
  if (added.length === 0) return { ok: true, added: [], skipped, list: current, changed: false };
  const merged = [...current, ...added];
  const settings = await readSettingsObject(settingsPath);
  settings.ignoreList = merged;
  try {
    await fs.mkdir(path.dirname(settingsPath), { recursive: true });
    await fs.writeFile(settingsPath, JSON.stringify(settings, null, 2), 'utf8');
    return { ok: true, added, skipped, list: merged, changed: true };
  } catch (error) {
    return {
      ok: false,
      added: [],
      skipped,
      list: current,
      changed: false,
      error: error instanceof Error ? error.message : 'Write failed.',
    };
  }
}

module.exports = {
  normalizePath,
  normalizeKey,
  dedupe,
  loadList,
  toLookup,
  addEntries,
};