// File Operations Service — Cross-platform file operations through IPC
// Rename, Delete (trash), Copy, Move, Create Folder, Open

const path = require('path');
const fs = require('fs/promises');
const { existsSync, statSync, createReadStream, createWriteStream } = require('fs');
const { shell } = require('electron');
const fileSystem = require('./fileSystem.cjs');

// ─── Validation ──

function validateFileName(name) {
  if (!name || typeof name !== 'string') return 'Name is required.';
  if (name.trim().length === 0) return 'Name cannot be empty.';
  if (name === '.' || name === '..') return 'Name cannot be "." or "..".';
  if (/[<>:"/\\|?*\x00-\x1f]/.test(name)) return 'Name contains invalid characters.';
  return null;
}

function validatePath(p) {
  if (!p || typeof p !== 'string') return false;
  return true;
}

// ─── Delete (Trash) ──

async function deleteItems(itemPaths) {
  const results = { ok: true, deleted: [], errors: [] };
  for (const itemPath of itemPaths) {
    try {
      const st = await fs.stat(itemPath);
      if (!st.isFile() && !st.isDirectory()) { results.errors.push({ path: itemPath, error: 'Not a file or directory.' }); continue; }
      await shell.trashItem(itemPath);
      results.deleted.push(itemPath);
    } catch (err) {
      results.errors.push({ path: itemPath, error: err instanceof Error ? err.message : 'Delete failed.' });
    }
  }
  results.ok = results.deleted.length > 0;
  return results;
}

// ─── Rename ──

async function renameItem(itemPath, newName) {
  // MB43 hardening: single-file rename is the ONLY supported rename mode.
  // - name validated (Windows invalid chars, no "." / ".." directory escape)
  // - source must be absolute and must exist (honest NOT_FOUND, never a throw)
  // - destination never overwrites (collision returns an honest error)
  const validationError = validateFileName(newName);
  if (validationError) return { ok: false, error: validationError };
  if (!itemPath || typeof itemPath !== 'string' || !path.isAbsolute(itemPath)) {
    return { ok: false, error: 'Source path must be absolute.' };
  }
  let sourceStat = null;
  try {
    sourceStat = await fs.stat(itemPath);
  } catch {
    return { ok: false, error: 'Source file does not exist.', code: 'NOT_FOUND' };
  }
  if (!sourceStat.isFile()) return { ok: false, error: 'Source is not a file.' };
  const dir = path.dirname(itemPath);
  const newPath = path.join(dir, newName);
  if (existsSync(newPath)) return { ok: false, error: `"${newName}" already exists.`, code: 'CONFLICT' };
  try {
    await fs.rename(itemPath, newPath);
    return { ok: true, newPath };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Rename failed.', code: 'FAILED' };
  }
}

// ─── Create Folder ──

async function createFolder(parentDir) {
  const baseName = 'New Folder';
  let folderPath = path.join(parentDir, baseName);
  if (!existsSync(folderPath)) { await fs.mkdir(folderPath); return { ok: true, path: folderPath, name: baseName }; }
  let i = 2;
  while (existsSync(path.join(parentDir, `${baseName} (${i})`))) i++;
  folderPath = path.join(parentDir, `${baseName} (${i})`);
  await fs.mkdir(folderPath);
  return { ok: true, path: folderPath, name: `${baseName} (${i})` };
}

// ─── Copy / Move ──

async function copyRecursive(source, dest) {
  const st = await fs.stat(source);
  if (st.isFile()) {
    await fs.cp(source, dest);
    return { ok: true };
  }
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(source, entry.name);
    const dstPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyRecursive(srcPath, dstPath);
    } else {
      await fs.cp(srcPath, dstPath);
    }
  }
  return { ok: true };
}

async function resolveDest(sourcePath, destDir) {
  const baseName = path.basename(sourcePath);
  let destPath = path.join(destDir, baseName);
  if (!existsSync(destPath)) return destPath;
  const ext = path.extname(baseName);
  const stem = path.basename(baseName, ext);
  let i = 2;
  while (existsSync(path.join(destDir, `${stem} (${i})${ext}`))) i++;
  return path.join(destDir, `${stem} (${i})${ext}`);
}

async function copyItems(sources, destDir, options) {
  const noOverwrite = !!(options && options.noOverwrite);
  const results = { ok: false, copied: [], errors: [], conflicts: [] };
  const resultsPerItem = [];
  for (const src of sources) {
    try {
      const dest = noOverwrite ? path.join(destDir, path.basename(src)) : await resolveDest(src, destDir);
      if (noOverwrite && existsSync(dest)) {
        results.conflicts.push({ path: src, dest });
        resultsPerItem.push({ path: src, dest, status: 'CONFLICT' });
        continue;
      }
      await copyRecursive(src, dest);
      results.copied.push(dest);
      resultsPerItem.push({ path: src, dest, status: 'SUCCESS' });
    } catch (err) {
      results.errors.push({ path: src, error: err instanceof Error ? err.message : 'Copy failed.' });
      resultsPerItem.push({ path: src, status: 'FAILED', error: err instanceof Error ? err.message : 'Copy failed.' });
    }
  }
  results.ok = results.copied.length > 0;
  results.results = resultsPerItem;
  return results;
}

async function moveItems(sources, destDir, options) {
  const noOverwrite = !!(options && options.noOverwrite);
  const results = { ok: false, moved: [], errors: [], conflicts: [] };
  const resultsPerItem = [];
  for (const src of sources) {
    try {
      const dest = noOverwrite ? path.join(destDir, path.basename(src)) : await resolveDest(src, destDir);
      if (noOverwrite && existsSync(dest)) {
        results.conflicts.push({ path: src, dest });
        resultsPerItem.push({ path: src, dest, status: 'CONFLICT' });
        continue;
      }
      await fs.rename(src, dest);
      results.moved.push(dest);
      resultsPerItem.push({ path: src, dest, status: 'SUCCESS' });
    } catch (err) {
      results.errors.push({ path: src, error: err instanceof Error ? err.message : 'Move failed.' });
      resultsPerItem.push({ path: src, status: 'FAILED', error: err instanceof Error ? err.message : 'Move failed.' });
    }
  }
  results.ok = results.moved.length > 0;
  results.results = resultsPerItem;
  return results;
}

module.exports = {
  deleteItems,
  renameItem,
  createFolder,
  copyItems,
  moveItems,
  validateFileName,
};
