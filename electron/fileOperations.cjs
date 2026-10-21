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

const { execFile } = require('child_process');

function trashItemWindowsFallback(filePath) {
  return new Promise((resolve, reject) => {
    const escaped = filePath.replace(/'/g, "''");
    const psCmd = `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${escaped}', [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], { windowsHide: true }, (err) => {
      if (err) return reject(err);
      if (existsSync(filePath)) return reject(new Error('File still exists after Recycle Bin operation.'));
      resolve();
    });
  });
}

async function deleteItems(itemPaths) {
  const results = { ok: true, deleted: [], errors: [] };
  if (!Array.isArray(itemPaths)) return results;
  for (const rawPath of itemPaths) {
    if (!rawPath || typeof rawPath !== 'string') continue;
    const normalizedPath = path.resolve(rawPath);
    try {
      const st = await fs.stat(normalizedPath);
      if (!st.isFile() && !st.isDirectory()) {
        results.errors.push({ path: rawPath, error: 'Not a file or directory.' });
        continue;
      }
      try {
        await shell.trashItem(normalizedPath);
      } catch (trashErr) {
        // On Windows (especially removable / FAT32 / network volumes), shell.trashItem may throw
        // "Failed to perform delete operation". Use Windows FileSystem.DeleteFile fallback.
        if (process.platform === 'win32') {
          await trashItemWindowsFallback(normalizedPath);
        } else {
          throw trashErr;
        }
      }
      results.deleted.push(rawPath);
    } catch (err) {
      results.errors.push({ path: rawPath, error: err instanceof Error ? err.message : 'Delete failed.' });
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

function isPathEqualOrChild(childPath, parentPath) {
  if (!childPath || !parentPath) return false;
  const normChild = path.resolve(childPath).replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
  const normParent = path.resolve(parentPath).replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
  return normChild === normParent || normChild.startsWith(normParent + '/');
}

async function copyItems(sources, destDir, options) {
  const noOverwrite = !!(options && options.noOverwrite);
  const results = { ok: false, copied: [], errors: [], conflicts: [] };
  const resultsPerItem = [];
  for (const src of sources) {
    try {
      if (existsSync(src) && statSync(src).isDirectory() && isPathEqualOrChild(destDir, src)) {
        const msg = 'Cannot copy a folder into itself or one of its subfolders.';
        results.errors.push({ path: src, error: msg });
        resultsPerItem.push({ path: src, status: 'FAILED', error: msg });
        continue;
      }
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

async function moveSafe(source, dest) {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fs.rename(source, dest);
    return;
  } catch (err) {
    if (err && err.code !== 'EXDEV' && err.code !== 'EPERM') {
      throw err;
    }
  }

  // Cross-device link fallback (e.g. across drives or partitions)
  const st = await fs.stat(source);
  if (st.isDirectory()) {
    await copyRecursive(source, dest);
    const dstStat = await fs.stat(dest);
    if (!dstStat.isDirectory()) {
      throw new Error('Destination directory verification failed.');
    }
    await fs.rm(source, { recursive: true, force: true });
    return;
  }

  await fs.copyFile(source, dest);
  const dstStat = await fs.stat(dest);
  if (st.size !== dstStat.size) {
    try { await fs.unlink(dest); } catch {}
    throw new Error('Destination file verification failed: size mismatch.');
  }
  await fs.unlink(source);
}

async function moveItems(sources, destDir, options) {
  const noOverwrite = !!(options && options.noOverwrite);
  const results = { ok: false, moved: [], errors: [], conflicts: [] };
  const resultsPerItem = [];
  for (const src of sources) {
    try {
      if (existsSync(src) && statSync(src).isDirectory() && isPathEqualOrChild(destDir, src)) {
        const msg = 'Cannot move a folder into itself or one of its subfolders.';
        results.errors.push({ path: src, error: msg });
        resultsPerItem.push({ path: src, status: 'FAILED', error: msg });
        continue;
      }
      const dest = noOverwrite ? path.join(destDir, path.basename(src)) : await resolveDest(src, destDir);
      if (noOverwrite && existsSync(dest)) {
        results.conflicts.push({ path: src, dest });
        resultsPerItem.push({ path: src, dest, status: 'CONFLICT' });
        continue;
      }
      await moveSafe(src, dest);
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
  moveSafe,
  validateFileName,
  resolveDest,
  isPathEqualOrChild,
};
