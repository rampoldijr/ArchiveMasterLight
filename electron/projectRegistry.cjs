// MB52 — Project Database Registry (main process).
//
// A small, authoritative registry of project `.archive` databases so the
// Global Search layer knows which indexes exist. It REFERENCES `.archive` files
// (never a second copy of every file record). Registration is deterministic,
// idempotent, corruption-aware and survives restarts (atomic tmp+rename,
// preserve-corrupt-aside like jobState/scanHistory).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SCHEMA_VERSION = 1;

function createProjectRegistry(options) {
  const storePath = options.storePath || path.join(process.cwd(), 'project-registry.json');
  let entries = new Map(); // key: indexPath (lowercased normalized)

  function normalizePath(p) {
    return path.resolve(String(p || '')).toLowerCase();
  }

  function load() {
    let text;
    try {
      text = fs.readFileSync(storePath, 'utf8');
    } catch {
      return; // no store yet → empty registry
    }
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Corrupt/partial file: preserve it aside, start clean (never delete).
      try { fs.renameSync(storePath, `${storePath}.corrupt-${Date.now()}`); } catch { /* ignore */ }
      return;
    }
    if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION || !Array.isArray(parsed.projects)) {
      return;
    }
    for (const p of parsed.projects) {
      if (!p || typeof p.indexPath !== 'string' || p.indexPath.length === 0) continue;
      entries.set(normalizePath(p.indexPath), sanitize(p));
    }
  }

  function sanitize(p) {
    let theme = null;
    if (p && p.theme && typeof p.theme === 'object') {
      theme = {
        preset: typeof p.theme.preset === 'string' ? p.theme.preset : undefined,
        name: typeof p.theme.name === 'string' ? p.theme.name : undefined,
        icon: typeof p.theme.icon === 'string' ? p.theme.icon : undefined,
        accent: typeof p.theme.accent === 'string' ? p.theme.accent : undefined,
        customIconDataUrl: typeof p.theme.customIconDataUrl === 'string' ? p.theme.customIconDataUrl : undefined,
        recentColors: Array.isArray(p.theme.recentColors) ? p.theme.recentColors.filter((c) => typeof c === 'string') : undefined,
        favoriteColors: Array.isArray(p.theme.favoriteColors) ? p.theme.favoriteColors.filter((c) => typeof c === 'string') : undefined,
      };
    }
    return {
      projectId: typeof p.projectId === 'string' ? p.projectId : null,
      projectName: typeof p.projectName === 'string' ? p.projectName : 'Unknown Project',
      indexPath: typeof p.indexPath === 'string' ? p.indexPath : '',
      schemaVersion: typeof p.schemaVersion === 'number' ? p.schemaVersion : null,
      projectStatus: typeof p.projectStatus === 'string' ? p.projectStatus : 'unknown',
      sizeBytes: typeof p.sizeBytes === 'number' ? p.sizeBytes : null,
      registeredAt: typeof p.registeredAt === 'string' ? p.registeredAt : new Date().toISOString(),
      lastCheckedAt: typeof p.lastCheckedAt === 'string' ? p.lastCheckedAt : null,
      availability: typeof p.availability === 'string' ? p.availability : 'available',
      theme: theme || (p.theme === null ? null : undefined),
    };
  }

  function persist() {
    const dir = path.dirname(storePath);
    fs.mkdirSync(dir, { recursive: true });
    const body = JSON.stringify({ schemaVersion: SCHEMA_VERSION, projects: Array.from(entries.values()) }, null, 2);
    const tmp = `${storePath}.tmp`;
    fs.writeFileSync(tmp, body, 'utf8');
    fs.renameSync(tmp, storePath);
  }

  /**
   * Register (or refresh) a project database entry. Idempotent: re-registering
   * the same `.archive` updates the metadata without creating duplicates.
   */
  function register({ indexPath, projectId, projectName, schemaVersion, projectStatus, sizeBytes, theme }) {
    const norm = normalizePath(indexPath);
    const existing = entries.get(norm);
    const entry = sanitize({
      projectId: projectId ?? (existing ? existing.projectId : null),
      projectName: projectName ?? (existing ? existing.projectName : 'Unknown Project'),
      indexPath: path.resolve(indexPath),
      schemaVersion: schemaVersion ?? (existing ? existing.schemaVersion : null),
      projectStatus: projectStatus ?? (existing ? existing.projectStatus : 'unknown'),
      sizeBytes: sizeBytes ?? (existing ? existing.sizeBytes : null),
      registeredAt: existing ? existing.registeredAt : new Date().toISOString(),
      lastCheckedAt: new Date().toISOString(),
      availability: 'available',
      theme: theme !== undefined ? theme : (existing ? existing.theme : undefined),
    });
    entries.set(norm, entry);
    persist();
    return entry;
  }

  function unregister(indexPath) {
    const norm = normalizePath(indexPath);
    if (entries.delete(norm)) persist();
  }

  function setTheme(indexPath, theme) {
    const norm = normalizePath(indexPath);
    const existing = entries.get(norm);
    if (!existing) return null;
    let sanitizedTheme = null;
    if (theme && typeof theme === 'object') {
      sanitizedTheme = {
        preset: typeof theme.preset === 'string' ? theme.preset : undefined,
        name: typeof theme.name === 'string' ? theme.name : undefined,
        icon: typeof theme.icon === 'string' ? theme.icon : undefined,
        accent: typeof theme.accent === 'string' ? theme.accent : undefined,
        customIconDataUrl: typeof theme.customIconDataUrl === 'string' ? theme.customIconDataUrl : undefined,
        recentColors: Array.isArray(theme.recentColors) ? theme.recentColors.filter((c) => typeof c === 'string') : undefined,
        favoriteColors: Array.isArray(theme.favoriteColors) ? theme.favoriteColors.filter((c) => typeof c === 'string') : undefined,
      };
    }
    existing.theme = sanitizedTheme;
    persist();
    return { ...existing };
  }

  function list() {
    return Array.from(entries.values()).map((e) => ({ ...e }));
  }

  /**
   * Re-validate every registered index file and refresh availability.
   * Never throws; corrupted entries are marked `unavailable` (not deleted).
   */
  function refresh() {
    for (const [key, entry] of entries) {
      try {
        const st = fs.statSync(entry.indexPath);
        entry.availability = st.isFile() ? 'available' : 'unavailable';
        entry.sizeBytes = st.isFile() ? st.size : entry.sizeBytes;
      } catch {
        entry.availability = 'unavailable';
      }
      entry.lastCheckedAt = new Date().toISOString();
    }
    persist();
    return list();
  }

  load();

  return { register, unregister, setTheme, list, refresh };
}

function registryEntryId(indexPath) {
  return crypto.createHash('sha256').update(path.resolve(String(indexPath || '')).toLowerCase(), 'utf8').digest('hex').slice(0, 16);
}

module.exports = { createProjectRegistry, SCHEMA_VERSION, registryEntryId };