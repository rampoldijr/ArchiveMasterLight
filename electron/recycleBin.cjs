// Windows Recycle Bin metadata — MEGA BATCH 34 (RECOVERY FOUNDATION).
// Pure Node/CommonJS, MAIN PROCESS ONLY. No native addon, no npm dependency.
//
// Purpose: capture enough identity about a file that was just moved to the
// Windows Recycle Bin (shell.trashItem) so a future Recovery/Restore batch can
// locate the EXACT Recycle Bin item without guessing.
//
// Windows stores, per volume, `$Recycle.Bin\<UserSID>\$I<stem>` (binary metadata)
// and `$R<stem>` (payload). The modern (Vista+) `$I` layout is:
//   [0..8)   header (QWORD; 2 = modern, 1 = early Vista without length field)
//   [8..16)  file size (QWORD)
//   [16..24) deletion time (QWORD FILETIME, 100ns since 1601-01-01 UTC)
//   [24..28) original-path length in UTF-16 code units, incl. trailing null (modern)
//   [28..]   original path (UTF-16LE, null-terminated)
// Some `$I` files carry an `FF FE` BOM-like junk prefix before the header.
//
// Design rules (from the MB33 audit):
//   - originalPath alone is NOT identity (repeated same-path deletes).
//   - resolution is CONSERVATIVE: never guess. Exact match => resolved;
//     multiple matches => disambiguate by deletion-time recency only when that
//     yields exactly one candidate, otherwise unresolved; no match => not_available.
//   - all filesystem access is injectable-by-parameter (binRoots) so unit tests
//     run against synthetic %TEMP% bins, never the real Recycle Bin.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const WINDOW_MS = 120000; // recency tolerance used to disambiguate repeated same-path deletes
const FILETIME_EPOCH_OFFSET_MS = 11644473600000; // ticks between 1601-01-01 and 1970-01-01 (100ns units)

// ─── Tiny helpers ─────────────────────────────────────────────────────────────

function normalizeVolume(p) {
  const m = /^([A-Za-z]):/.exec(String(p || ''));
  return m ? `${m[1].toUpperCase()}:` : null;
}

// 100ns FILETIME ticks (since 1601) -> epoch ms.
function filetimeToMs(ft) {
  return Number(ft / 10000n) - FILETIME_EPOCH_OFFSET_MS;
}

// epoch ms -> 100ns FILETIME ticks (exported for tests/forward use).
function msToFiletime(ms) {
  return (BigInt(Math.round(ms)) + BigInt(FILETIME_EPOCH_OFFSET_MS)) * 10000n;
}

// Current user SID (locale-independent): `whoami /user`. Overridable for tests.
function getCurrentUserSid() {
  const override = process.env.ARCHIVEMASTER_CURRENT_USER_SID;
  if (override && /^S-1-/.test(override)) return Promise.resolve(override);
  return new Promise((resolve) => {
    execFile('whoami.exe', ['/user'], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      if (err) return resolve(null);
      const m = /(S-1-[0-9]+(?:-[0-9]+)+)/.exec(String(stdout || ''));
      resolve(m ? m[1] : null);
    });
  });
}

// ─── $I parser ────────────────────────────────────────────────────────────────

// Parse the raw bytes of an $I file. Returns a structured result or a controlled
// `{ valid: false, reason }`. Never throws on malformed input.
function parseRecycleBinBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return { valid: false, reason: 'empty' };
  let off = 0;
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) off = 2; // junk FF FE prefix
  if (buf.length < off + 24) return { valid: false, reason: 'truncated' };
  const header = buf.readUInt32LE(off);
  if (header === 2) {
    if (buf.length < off + 28) return { valid: false, reason: 'truncated' };
    const size = Number(buf.readBigUInt64LE(off + 8));
    const deletedAtMs = filetimeToMs(buf.readBigUInt64LE(off + 16));
    const pathLength = buf.readUInt32LE(off + 24);
    const byteLength = pathLength * 2;
    if (!Number.isFinite(pathLength) || pathLength <= 0 || off + 28 + byteLength > buf.length) {
      return { valid: false, reason: 'truncated' };
    }
    const originalPath = buf.subarray(off + 28, off + 28 + byteLength).toString('utf16le').replace(/\0+$/, '');
    if (!originalPath) return { valid: false, reason: 'invalid' };
    return { valid: true, format: 'vista', header, size, deletedAtMs, deletedAt: new Date(deletedAtMs).toISOString(), pathLength, originalPath };
  }
  if (header === 1) {
    // Early Vista: no length field; path is the remainder, UTF-16LE null-terminated.
    const size = Number(buf.readBigUInt64LE(off + 8));
    const deletedAtMs = filetimeToMs(buf.readBigUInt64LE(off + 16));
    const originalPath = buf.subarray(off + 24).toString('utf16le').split('\u0000')[0];
    if (!originalPath) return { valid: false, reason: 'invalid' };
    return { valid: true, format: 'vista-legacy', header, size, deletedAtMs, deletedAt: new Date(deletedAtMs).toISOString(), originalPath };
  }
  return { valid: false, reason: 'unsupported' };
}

// Read + parse an $I file on disk. Controlled result, never throws.
function parseRecycleBinMetadata(iPath) {
  let buf;
  try {
    buf = fs.readFileSync(iPath);
  } catch {
    return { valid: false, reason: 'unreadable' };
  }
  return parseRecycleBinBuffer(buf);
}

// ─── Recycle Bin enumeration ──────────────────────────────────────────────────

// List parseable $I/$R pairs inside one Recycle Bin root (e.g. `C:\$Recycle.Bin\<SID>`).
function listRecycleBinItems(binRoot) {
  let names;
  try {
    names = fs.readdirSync(binRoot);
  } catch {
    return [];
  }
  const items = [];
  for (const name of names) {
    if (!/^\$I/i.test(name)) continue;
    const iPath = path.join(binRoot, name);
    const rPath = path.join(binRoot, name.replace(/^\$I/i, '$R'));
    const parsed = parseRecycleBinMetadata(iPath);
    if (!parsed.valid) continue;
    items.push({
      iPath,
      rPath,
      rExists: fs.existsSync(rPath),
      root: binRoot,
      originalPath: parsed.originalPath,
      size: parsed.size,
      deletedAtMs: parsed.deletedAtMs,
      deletedAt: parsed.deletedAt,
    });
  }
  return items;
}

// ─── Matching / resolution ────────────────────────────────────────────────────

// All bin items whose original path equals `originalPath` (case-insensitive).
function findRecycleBinItemForOriginalPath({ originalPath, binRoots }) {
  const target = String(originalPath || '');
  if (!target) return [];
  const targetNorm = path.normalize(target).toLowerCase();
  const roots = Array.isArray(binRoots) ? binRoots.filter(Boolean) : [];
  const matches = [];
  for (const root of roots) {
    for (const item of listRecycleBinItems(root)) {
      if (path.normalize(item.originalPath).toLowerCase() === targetNorm) matches.push(item);
    }
  }
  matches.sort((a, b) => a.deletedAtMs - b.deletedAtMs);
  return matches;
}

// Conservative resolution. Never guesses:
//   - no path match                     => not_available
//   - size given but no match on size   => unresolved (size mismatch)
//   - matches but no $R payload         => unresolved (payload missing)
//   - exactly one usable match          => resolved
//   - several usable matches: recency (deletedAfterMs ± window) yields exactly
//     one item                          => resolved (that item)
//   - otherwise                         => unresolved (ambiguous)
function resolveRecycleBinItem({ originalPath, size, deletedAfterMs, binRoots, windowMs }) {
  const volume = normalizeVolume(originalPath);
  const empty = { iPath: null, rPath: null, deletedAt: null, size: null };
  const matches = findRecycleBinItemForOriginalPath({ originalPath, binRoots });
  if (matches.length === 0) {
    return { status: 'not_available', volume, ...empty, reason: 'No Recycle Bin item matches the original path.' };
  }
  let pool = matches;
  if (typeof size === 'number' && Number.isFinite(size)) {
    const sized = matches.filter((m) => m.size === size);
    if (sized.length === 0) {
      return { status: 'unresolved', volume, ...empty, reason: 'Size mismatch: no Recycle Bin item matches both the original path and the size.' };
    }
    pool = sized;
  }
  const usable = pool.filter((m) => m.rExists);
  if (usable.length === 0) {
    return { status: 'unresolved', volume, ...empty, reason: 'Recycle Bin payload ($R) is missing for the matching item(s).' };
  }
  const pick = (m) => ({ status: 'resolved', volume, iPath: m.iPath, rPath: m.rPath, deletedAt: m.deletedAt, size: m.size });
  if (usable.length === 1) return pick(usable[0]);
  if (typeof deletedAfterMs === 'number' && Number.isFinite(deletedAfterMs)) {
    const win = typeof windowMs === 'number' && windowMs > 0 ? windowMs : WINDOW_MS;
    const recent = usable.filter((m) => Math.abs(m.deletedAtMs - deletedAfterMs) <= win);
    if (recent.length === 1) return pick(recent[0]);
  }
  return { status: 'unresolved', volume, ...empty, reason: `Ambiguous: ${usable.length} Recycle Bin items share the same original path.` };
}

// ─── Recycle Bin root discovery (runtime, Windows only) ───────────────────────

// Roots for the volume where `volumeOrPath` lives: `<Drive>:\$Recycle.Bin\<SID>`.
// Falls back to enumerating the volume's bin SID directories when the SID is unknown.
async function getRecycleBinRootsForVolume(volumeOrPath) {
  const v = normalizeVolume(volumeOrPath);
  if (!v) return [];
  const bin = path.join(`${v}\\`, '$Recycle.Bin');
  const roots = [];
  const sid = await getCurrentUserSid();
  if (sid) {
    roots.push(path.join(bin, sid));
    return [...new Set(roots.map((r) => path.normalize(r)))];
  }
  try {
    const dirs = fs.readdirSync(bin);
    for (const d of dirs) {
      const p = path.join(bin, d);
      try {
        if (fs.statSync(p).isDirectory()) roots.push(p);
      } catch { /* skip unreadable */ }
    }
  } catch { /* bin not accessible */ }
  return [...new Set(roots.map((r) => path.normalize(r)))];
}

// All current-user Recycle Bin roots across fixed drives (read-only discovery).
async function getCurrentUserRecycleBinRoots() {
  const sid = await getCurrentUserSid();
  const roots = [];
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const bin = path.join(`${letter}:\\`, '$Recycle.Bin');
    try {
      if (!fs.statSync(bin).isDirectory()) continue;
      if (sid) roots.push(path.join(bin, sid));
      else {
        for (const d of fs.readdirSync(bin)) {
          const p = path.join(bin, d);
          try { if (fs.statSync(p).isDirectory()) roots.push(p); } catch { /* skip */ }
        }
      }
    } catch { /* skip */ }
  }
  return [...new Set(roots.map((r) => path.normalize(r)))];
}

// ─── Delete-time capture (used by duplicateCleanup after a successful trash) ──
// Best-effort by design: callers must never let a failed resolution fail the
// cleanup. `deletedAt` defaults to "now" (the trash just happened).
async function captureAfterTrash({ originalPath, size, deletedAt, binRoots, windowMs }) {
  const volume = normalizeVolume(originalPath);
  const roots = Array.isArray(binRoots) && binRoots.length > 0
    ? binRoots
    : await getRecycleBinRootsForVolume(volume);
  const deletedAfterMs = typeof deletedAt === 'number' && Number.isFinite(deletedAt) ? deletedAt : Date.now();
  return resolveRecycleBinItem({ originalPath, size, deletedAfterMs, binRoots: roots, windowMs });
}

module.exports = {
  WINDOW_MS,
  FILETIME_EPOCH_OFFSET_MS,
  normalizeVolume,
  filetimeToMs,
  msToFiletime,
  getCurrentUserSid,
  parseRecycleBinBuffer,
  parseRecycleBinMetadata,
  listRecycleBinItems,
  findRecycleBinItemForOriginalPath,
  resolveRecycleBinItem,
  getRecycleBinRootsForVolume,
  getCurrentUserRecycleBinRoots,
  captureAfterTrash,
};