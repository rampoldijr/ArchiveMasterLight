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
  let entries = new Map(); // key: primary indexPath (lowercased normalized)

  function normalizePath(p) {
    return path.resolve(String(p || '')).toLowerCase();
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
    const pid = typeof p.projectId === 'string' && p.projectId.trim().length > 0 ? p.projectId.trim() : null;
    const indexPath = typeof p.indexPath === 'string' ? p.indexPath : '';
    const configPath = typeof p.configPath === 'string' && p.configPath.trim().length > 0
      ? path.resolve(p.configPath.trim())
      : null;
    const canonicalIndexPath = typeof p.canonicalIndexPath === 'string' && p.canonicalIndexPath.trim().length > 0
      ? path.resolve(p.canonicalIndexPath.trim())
      : null;

    return {
      projectId: pid,
      projectName: typeof p.projectName === 'string' ? p.projectName : 'Unknown Project',
      indexPath: indexPath ? path.resolve(indexPath) : '',
      configPath: configPath || null,
      canonicalIndexPath: canonicalIndexPath || null,
      schemaVersion: typeof p.schemaVersion === 'number' ? p.schemaVersion : null,
      projectStatus: typeof p.projectStatus === 'string' ? p.projectStatus : 'unknown',
      sizeBytes: typeof p.sizeBytes === 'number' ? p.sizeBytes : null,
      registeredAt: typeof p.registeredAt === 'string' ? p.registeredAt : new Date().toISOString(),
      lastCheckedAt: typeof p.lastCheckedAt === 'string' ? p.lastCheckedAt : null,
      availability: typeof p.availability === 'string' ? p.availability : 'available',
      theme: theme || (p.theme === null ? null : undefined),
    };
  }

  function findExisting(indexPath, projectId) {
    const norm = normalizePath(indexPath);
    if (entries.has(norm)) {
      return { key: norm, entry: entries.get(norm), matchBy: 'path' };
    }
    if (projectId && typeof projectId === 'string' && projectId.trim().length > 0) {
      const cleanId = projectId.trim();
      for (const [key, ent] of entries) {
        if (ent.projectId && ent.projectId === cleanId) {
          return { key, entry: ent, matchBy: 'projectId' };
        }
      }
    }
    return null;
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
      const sanitized = sanitize(p);
      const norm = normalizePath(sanitized.indexPath);

      if (sanitized.projectId) {
        let existingKey = null;
        let existingEntry = null;
        for (const [key, ent] of entries) {
          if (ent.projectId && ent.projectId === sanitized.projectId) {
            existingKey = key;
            existingEntry = ent;
            break;
          }
        }
        if (existingEntry) {
          // Reconcile duplicate entries from legacy registry file
          const isSanitizedCanonical = sanitized.canonicalIndexPath || sanitized.schemaVersion === 1 || !sanitized.configPath;
          const isExistingCanonical = existingEntry.canonicalIndexPath || existingEntry.schemaVersion === 1;

          const canonical = isSanitizedCanonical ? sanitized : (isExistingCanonical ? existingEntry : null);
          const config = !isSanitizedCanonical ? sanitized : (!isExistingCanonical ? existingEntry : null);

          const unified = sanitize({
            projectId: sanitized.projectId,
            projectName: (canonical && canonical.projectName) || existingEntry.projectName || sanitized.projectName,
            indexPath: (canonical && canonical.indexPath) || existingEntry.indexPath || sanitized.indexPath,
            canonicalIndexPath: (canonical && (canonical.canonicalIndexPath || canonical.indexPath)) || null,
            configPath: (config && (config.configPath || config.indexPath)) || existingEntry.configPath || sanitized.configPath || null,
            schemaVersion: (canonical && canonical.schemaVersion) || existingEntry.schemaVersion || sanitized.schemaVersion,
            projectStatus: (canonical && canonical.projectStatus) || existingEntry.projectStatus || sanitized.projectStatus,
            sizeBytes: (canonical && canonical.sizeBytes) || existingEntry.sizeBytes || sanitized.sizeBytes,
            registeredAt: existingEntry.registeredAt || sanitized.registeredAt,
            lastCheckedAt: new Date().toISOString(),
            availability: (canonical && canonical.availability) || sanitized.availability,
            theme: existingEntry.theme || sanitized.theme,
          });

          entries.delete(existingKey);
          entries.set(normalizePath(unified.indexPath), unified);
          continue;
        }
      }

      entries.set(norm, sanitized);
    }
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
   * IMP-003: Reconciles entries with matching `projectId` so saved project configurations
   * and canonical build indexes for the same logical project update a single record.
   */
  function register({
    indexPath,
    configPath,
    canonicalIndexPath,
    projectId,
    projectName,
    schemaVersion,
    projectStatus,
    sizeBytes,
    theme,
    isCanonical,
  }) {
    const norm = normalizePath(indexPath);
    const cleanProjectId = typeof projectId === 'string' && projectId.trim().length > 0 ? projectId.trim() : null;
    const existingMatch = findExisting(indexPath, cleanProjectId);

    const isExplicitCanonical = isCanonical === true || schemaVersion === 1;

    let targetNorm = norm;
    let existingEntry = null;

    if (existingMatch) {
      existingEntry = existingMatch.entry;
      if (existingMatch.matchBy === 'projectId') {
        if (isExplicitCanonical) {
          // Canonical index registration (e.g. from writeIndex):
          // Canonical index becomes primary indexPath; old path key deleted
          entries.delete(existingMatch.key);
          targetNorm = norm;
        } else {
          // Configuration file registration (e.g. Save Project / Save Project As):
          if (existingEntry.canonicalIndexPath) {
            targetNorm = normalizePath(existingEntry.indexPath);
          } else {
            entries.delete(existingMatch.key);
            targetNorm = norm;
          }
        }
      }
    }

    const resolvedCanonical = isExplicitCanonical
      ? path.resolve(canonicalIndexPath || indexPath)
      : (existingEntry ? existingEntry.canonicalIndexPath : (canonicalIndexPath ? path.resolve(canonicalIndexPath) : null));

    const resolvedConfig = (!isExplicitCanonical && !configPath)
      ? path.resolve(indexPath)
      : (configPath ? path.resolve(configPath) : (existingEntry ? existingEntry.configPath : null));

    const resolvedIndexPath = isExplicitCanonical
      ? path.resolve(indexPath)
      : ((existingEntry && existingEntry.canonicalIndexPath) ? existingEntry.indexPath : path.resolve(indexPath));

    const entry = sanitize({
      projectId: cleanProjectId ?? (existingEntry ? existingEntry.projectId : null),
      projectName: projectName ?? (existingEntry ? existingEntry.projectName : 'Unknown Project'),
      indexPath: resolvedIndexPath,
      configPath: resolvedConfig,
      canonicalIndexPath: resolvedCanonical,
      schemaVersion: schemaVersion ?? (existingEntry ? existingEntry.schemaVersion : null),
      projectStatus: projectStatus ?? (existingEntry ? existingEntry.projectStatus : 'unknown'),
      sizeBytes: sizeBytes ?? (existingEntry ? existingEntry.sizeBytes : null),
      registeredAt: existingEntry ? existingEntry.registeredAt : new Date().toISOString(),
      lastCheckedAt: new Date().toISOString(),
      availability: 'available',
      theme: theme !== undefined ? theme : (existingEntry ? existingEntry.theme : undefined),
    });

    entries.set(normalizePath(entry.indexPath), entry);
    persist();
    return entry;
  }

  function unregister(indexPath) {
    const norm = normalizePath(indexPath);
    if (entries.delete(norm)) {
      persist();
      return;
    }
    for (const [key, entry] of entries) {
      if ((entry.configPath && normalizePath(entry.configPath) === norm) ||
          (entry.canonicalIndexPath && normalizePath(entry.canonicalIndexPath) === norm)) {
        entries.delete(key);
        persist();
        return;
      }
    }
  }

  function setTheme(indexPath, theme) {
    const norm = normalizePath(indexPath);
    let existing = entries.get(norm);
    if (!existing) {
      for (const [key, entry] of entries) {
        if ((entry.configPath && normalizePath(entry.configPath) === norm) ||
            (entry.canonicalIndexPath && normalizePath(entry.canonicalIndexPath) === norm)) {
          existing = entry;
          break;
        }
      }
    }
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
      const primaryFile = entry.canonicalIndexPath || entry.indexPath;
      try {
        const st = fs.statSync(primaryFile);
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

/**
 * Reconcile and deduplicate project entries for Global Search.
 * Strictly keyed by stable non-empty `projectId`, falling back to normalized
 * `indexPath` only when `projectId` is missing/empty. Never merges purely by name.
 */
function preferAvailableProjectEntries(entries) {
  if (!Array.isArray(entries)) return [];
  const byId = new Map();
  const result = [];
  for (const entry of entries) {
    if (!entry) continue;
    const cleanId = typeof entry.projectId === 'string' && entry.projectId.trim().length > 0
      ? entry.projectId.trim()
      : null;
    const identityKey = cleanId
      ? `id:${cleanId}`
      : `path:${path.resolve(String(entry.indexPath || '')).toLowerCase()}`;

    const existingIndex = byId.get(identityKey);
    if (existingIndex === undefined) {
      byId.set(identityKey, result.length);
      result.push({ ...entry });
      continue;
    }

    const existing = result[existingIndex];

    const entryIsCanonical = Boolean(
      (entry.canonicalIndexPath && path.resolve(entry.indexPath).toLowerCase() === path.resolve(entry.canonicalIndexPath).toLowerCase()) ||
      entry.schemaVersion === 1
    );
    const existingIsCanonical = Boolean(
      (existing.canonicalIndexPath && path.resolve(existing.indexPath).toLowerCase() === path.resolve(existing.canonicalIndexPath).toLowerCase()) ||
      existing.schemaVersion === 1
    );

    const entryAvailable = entry.status === 'ok' || entry.availability === 'available';
    const existingAvailable = existing.status === 'ok' || existing.availability === 'available';

    let preferred = existing;
    let secondary = entry;

    if (!existingIsCanonical && entryIsCanonical) {
      preferred = entry;
      secondary = existing;
    } else if (existingIsCanonical && !entryIsCanonical) {
      preferred = existing;
      secondary = entry;
    } else {
      if (entryAvailable && !existingAvailable) {
        preferred = entry;
        secondary = existing;
      } else {
        preferred = existing;
        secondary = entry;
      }
    }

    const merged = { ...preferred };
    merged.configPath = preferred.configPath || secondary.configPath || (!preferred.canonicalIndexPath ? preferred.indexPath : secondary.indexPath);
    merged.canonicalIndexPath = preferred.canonicalIndexPath || secondary.canonicalIndexPath || (preferred.schemaVersion === 1 ? preferred.indexPath : (secondary.schemaVersion === 1 ? secondary.indexPath : null));

    if (preferred.canonicalIndexPath || secondary.canonicalIndexPath) {
      const canonicalRecord = entryIsCanonical ? entry : (existingIsCanonical ? existing : null);
      if (canonicalRecord && (canonicalRecord.status === 'offline' || canonicalRecord.status === 'unavailable' || canonicalRecord.availability === 'unavailable')) {
        merged.status = canonicalRecord.status || 'offline';
        merged.availability = 'unavailable';
      }
    }

    result[existingIndex] = merged;
  }
  return result;
}

module.exports = { createProjectRegistry, SCHEMA_VERSION, registryEntryId, preferAvailableProjectEntries };