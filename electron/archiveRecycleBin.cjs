// ArchiveMaster — Internal Recycle Bin Service (Pure Node/CommonJS, Main Process Only)
// Storage location: %LOCALAPPDATA%\ArchiveMaster\Recycle Bin
// Manages safe two-stage recovery:
//   1. Duplicate candidates move here first (preserving keeper and original paths).
//   2. User can restore items back to original locations or move them to the native Windows Recycle Bin.

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const fileOperations = require('./fileOperations.cjs');

const SCHEMA_VERSION = 1;

const ITEM_STATUS = {
  IN_BIN: 'IN_BIN',
  RESTORED: 'RESTORED',
  SENT_TO_WINDOWS_BIN: 'SENT_TO_WINDOWS_BIN',
};

function getRecycleBinBaseDir(customDir) {
  if (customDir && typeof customDir === 'string') return customDir;
  if (process.env.ARCHIVEMASTER_RECYCLE_BIN_DIR) return process.env.ARCHIVEMASTER_RECYCLE_BIN_DIR;
  const localAppData = process.env.LOCALAPPDATA || (process.platform === 'win32'
    ? path.join(process.env.USERPROFILE || 'C:\\Users\\Default', 'AppData', 'Local')
    : path.join(require('os').homedir(), '.local', 'share'));
  return path.join(localAppData, 'ArchiveMaster', 'Recycle Bin');
}

function getFilesDir(baseDir) {
  return path.join(baseDir, 'files');
}

function getInventoryPath(baseDir) {
  return path.join(baseDir, 'inventory.json');
}

function sha256OfFile(filePath) {
  return new Promise((resolve) => {
    try {
      const hash = crypto.createHash('sha256');
      const stream = fs.createReadStream(filePath);
      stream.on('data', (d) => hash.update(d));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', () => resolve(null));
    } catch {
      resolve(null);
    }
  });
}

async function moveCrossVolume(sourcePath, destPath) {
  try {
    await fs.promises.rename(sourcePath, destPath);
    return;
  } catch (err) {
    if (err && err.code !== 'EXDEV' && err.code !== 'EPERM') {
      throw err;
    }
  }

  // Cross-volume fallback (e.g. from D: to C:):
  const srcStat = await fs.promises.stat(sourcePath);
  if (srcStat.isDirectory()) {
    await fs.promises.cp(sourcePath, destPath, { recursive: true });
    const dstStat = await fs.promises.stat(destPath);
    if (!dstStat.isDirectory()) {
      throw new Error(`Cross-volume directory move verification failed.`);
    }
    await fs.promises.rm(sourcePath, { recursive: true, force: true });
    return;
  }

  await fs.promises.copyFile(sourcePath, destPath);
  const dstStat = await fs.promises.stat(destPath);
  if (srcStat.size !== dstStat.size) {
    try { await fs.promises.unlink(destPath); } catch { /* ignore */ }
    throw new Error(`Cross-volume move verification failed: size mismatch (expected ${srcStat.size}, got ${dstStat.size})`);
  }
  await fs.promises.unlink(sourcePath);
}

function createArchiveRecycleBin(options = {}) {
  const baseDir = getRecycleBinBaseDir(options.baseDir);
  const filesDir = getFilesDir(baseDir);
  const inventoryFile = getInventoryPath(baseDir);
  const cleanupHistoryStore = options.cleanupHistoryStore || null;
  const fileOps = options.fileOperations || fileOperations;

  function ensureStorageDirs() {
    if (!fs.existsSync(baseDir)) {
      fs.mkdirSync(baseDir, { recursive: true });
    }
    if (!fs.existsSync(filesDir)) {
      fs.mkdirSync(filesDir, { recursive: true });
    }
    if (!fs.existsSync(inventoryFile)) {
      try {
        fs.writeFileSync(inventoryFile, JSON.stringify({ schemaVersion: SCHEMA_VERSION, updatedAt: new Date().toISOString(), items: [] }, null, 2), 'utf8');
      } catch { /* ignore */ }
    }
  }

  ensureStorageDirs();

  function readInventory() {
    try {
      if (!fs.existsSync(inventoryFile)) {
        return { schemaVersion: SCHEMA_VERSION, items: [] };
      }
      const raw = fs.readFileSync(inventoryFile, 'utf8');
      const parsed = JSON.parse(raw);
      const items = Array.isArray(parsed && parsed.items) ? parsed.items : [];
      return { schemaVersion: SCHEMA_VERSION, items };
    } catch (err) {
      // Corruption resilience: preserve corrupted file and start clean
      try {
        if (fs.existsSync(inventoryFile)) {
          fs.renameSync(inventoryFile, `${inventoryFile}.corrupt-${Date.now()}`);
        }
      } catch { /* ignore */ }
      return { schemaVersion: SCHEMA_VERSION, items: [] };
    }
  }

  function writeInventory(items) {
    ensureStorageDirs();
    const payload = {
      schemaVersion: SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      items: Array.isArray(items) ? items : [],
    };
    const tmp = `${inventoryFile}.tmp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, inventoryFile);
  }

  async function moveToArchiveBin(params = {}) {
    const { filePath, candidate = {}, group = {}, operationId = null } = params;
    if (!filePath || typeof filePath !== 'string') {
      return { ok: false, error: 'File path is required.' };
    }
    const resolvedPath = path.resolve(filePath);
    if (!fs.existsSync(resolvedPath)) {
      return { ok: false, error: 'File does not exist.', code: 'ENOENT' };
    }

    ensureStorageDirs();

    let st;
    try {
      st = await fs.promises.stat(resolvedPath);
      if (!st.isFile() && !st.isDirectory()) {
        return { ok: false, error: 'Path is not a regular file or directory.' };
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Cannot stat file.' };
    }

    const itemId = `amb_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const originalFileName = path.basename(resolvedPath);
    // Unique storage filename preserving original extension for previews
    const storageFileName = `${itemId}_${originalFileName}`;
    const storagePath = path.join(filesDir, storageFileName);

    try {
      await moveCrossVolume(resolvedPath, storagePath);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to move file to internal Recycle Bin.' };
    }

    // Verify storage file exists
    if (!fs.existsSync(storagePath)) {
      return { ok: false, error: 'Internal Recycle Bin storage verification failed.' };
    }

    const resolvedSha256 = (candidate && candidate.sha256) || params.sha256 || null;
    const resolvedOpId = operationId || (candidate && candidate.operationId) || params.operationId || null;
    const resolvedGrpId = (group && group.groupId) || params.groupId || null;
    const resolvedKeeperPath = (group && group.keeper && group.keeper.path)
      ? path.resolve(group.keeper.path)
      : (params.keeperPath ? path.resolve(params.keeperPath) : null);
    const resolvedClass = (group && group.classification) || params.classification || 'exact';

    const item = {
      id: itemId,
      fileName: originalFileName,
      originalPath: resolvedPath,
      storagePath,
      size: st.size,
      sha256: resolvedSha256,
      mtimeMs: st.mtimeMs,
      deletedAt: new Date().toISOString(),
      status: ITEM_STATUS.IN_BIN,
      restoredAt: null,
      restoredPath: null,
      sentToWindowsBinAt: null,
      windowsRecycleBin: null,
      operationId: resolvedOpId,
      groupId: resolvedGrpId,
      keeperPath: resolvedKeeperPath,
      classification: resolvedClass,
    };

    const inv = readInventory();
    inv.items.unshift(item);
    writeInventory(inv.items);

    return { ok: true, item };
  }

  function listRecoverableItems() {
    const inv = readInventory();
    return inv.items.filter((item) => {
      if (item.status !== ITEM_STATUS.IN_BIN) return false;
      return fs.existsSync(item.storagePath);
    });
  }

  function listAllItems() {
    return readInventory().items;
  }

  function getItem(idOrPath, operationId) {
    if (!idOrPath) return null;
    const inv = readInventory();
    if (operationId) {
      const match = inv.items.find((item) =>
        item.operationId === operationId &&
        (item.id === idOrPath ||
         path.normalize(item.originalPath).toLowerCase() === path.normalize(idOrPath).toLowerCase())
      );
      if (match) return match;
    }
    return inv.items.find((item) =>
      item.id === idOrPath ||
      path.normalize(item.originalPath).toLowerCase() === path.normalize(idOrPath).toLowerCase() ||
      path.normalize(item.storagePath).toLowerCase() === path.normalize(idOrPath).toLowerCase()
    ) || null;
  }

  async function inspectRestore(idOrPath, operationId) {
    const item = getItem(idOrPath, operationId);
    if (!item) return { ok: false, state: 'NOT_FOUND', reason: 'Item not found in internal Recycle Bin.' };
    if (item.status !== ITEM_STATUS.IN_BIN) {
      return { ok: false, state: item.status, reason: `Item is not currently in the internal Recycle Bin (${item.status}).` };
    }
    if (!fs.existsSync(item.storagePath)) {
      return { ok: false, state: 'MISSING_SOURCE', reason: 'Stored file is missing from internal Recycle Bin storage.' };
    }

    if (fs.existsSync(item.originalPath)) {
      let sameHash = false;
      if (item.sha256) {
        try {
          const crypto = require('crypto');
          const buf = await fs.promises.readFile(item.originalPath);
          const h = crypto.createHash('sha256').update(buf).digest('hex');
          sameHash = (h === item.sha256);
        } catch { /* ignore */ }
      }
      if (sameHash) {
        return { ok: false, state: 'ALREADY_RESTORED', reason: 'A file with identical content is already present at the original location.' };
      }
      return { ok: false, state: 'CONFLICT', reason: 'A different file already exists at the original location.' };
    }

    // Inspect parent drive
    const parsed = path.parse(item.originalPath);
    if (parsed.root && !fs.existsSync(parsed.root)) {
      return { ok: false, state: 'BLOCKED', reason: `Destination drive (${parsed.root}) is currently not available.` };
    }

    return { ok: true, state: 'AVAILABLE', reason: 'Safe to restore.' };
  }

  async function restoreItem(idOrPath, operationId) {
    const item = getItem(idOrPath, operationId);
    if (!item) return { ok: false, id: idOrPath, error: 'Item not found in internal Recycle Bin.', status: 'FAILED' };

    const check = await inspectRestore(item.id);
    if (!check.ok) {
      if (check.state === 'ALREADY_RESTORED') {
        const inv = readInventory();
        const idx = inv.items.findIndex((x) => x.id === item.id);
        if (idx !== -1) {
          inv.items[idx].status = ITEM_STATUS.RESTORED;
          inv.items[idx].restoredAt = new Date().toISOString();
          inv.items[idx].restoredPath = item.originalPath;
          writeInventory(inv.items);
        }
        if (cleanupHistoryStore && item.operationId) {
          try {
            cleanupHistoryStore.appendRecoveryEvent(item.operationId, {
              cleanupId: item.operationId,
              candidatePath: item.originalPath,
              status: 'ALREADY_RESTORED',
              restoredPath: item.originalPath,
              timestamp: new Date().toISOString(),
              sha256verified: true,
              reason: 'File with identical content is already present at the original location.',
            });
          } catch { /* auxiliary */ }
        }
        return {
          ok: true,
          id: item.id,
          candidatePath: item.originalPath,
          restoredPath: item.originalPath,
          status: 'ALREADY_RESTORED',
          reason: check.reason,
        };
      }
      return { ok: false, id: item.id, error: check.reason, reason: check.state, status: check.state, item };
    }

    const parentDir = path.dirname(item.originalPath);
    try {
      await fs.promises.mkdir(parentDir, { recursive: true });
    } catch (err) {
      return { ok: false, id, error: `Failed to create destination directory: ${err.message}`, status: 'FAILED', item };
    }

    try {
      await moveCrossVolume(item.storagePath, item.originalPath);
    } catch (err) {
      return { ok: false, id, error: `Failed to restore file: ${err.message}`, status: 'FAILED', item };
    }

    if (!fs.existsSync(item.originalPath)) {
      return { ok: false, id, error: 'Restored file could not be verified at original location.', status: 'FAILED', item };
    }

    // Update inventory
    const inv = readInventory();
    const idx = inv.items.findIndex((x) => x.id === item.id);
    if (idx !== -1) {
      inv.items[idx].status = ITEM_STATUS.RESTORED;
      inv.items[idx].restoredAt = new Date().toISOString();
      inv.items[idx].restoredPath = item.originalPath;
      writeInventory(inv.items);
    }

    // Append to Cleanup History if associated with an operation
    if (cleanupHistoryStore && item.operationId) {
      try {
        cleanupHistoryStore.appendRecoveryEvent(item.operationId, {
          cleanupId: item.operationId,
          candidatePath: item.originalPath,
          status: 'RESTORED',
          restoredPath: item.originalPath,
          timestamp: new Date().toISOString(),
          sha256verified: true,
          reason: `Restored from ArchiveMaster Recycle Bin to ${item.originalPath}.`,
        });
      } catch { /* history is auxiliary */ }
    }

    return {
      ok: true,
      id: item.id,
      candidatePath: item.originalPath,
      restoredPath: item.originalPath,
      status: 'RESTORED',
      reason: `Restored to ${item.originalPath}.`,
    };
  }

  async function restoreItems(ids) {
    const list = Array.isArray(ids) ? ids : [ids];
    const results = [];
    let restoredCount = 0;
    let failedCount = 0;

    for (const id of list) {
      const res = await restoreItem(id);
      results.push(res);
      if (res.ok && res.status === 'RESTORED') {
        restoredCount += 1;
      } else {
        failedCount += 1;
      }
    }

    const overallStatus = restoredCount === list.length
      ? 'completed'
      : (restoredCount > 0 ? 'partial' : 'failed');

    return {
      ok: restoredCount > 0,
      status: overallStatus,
      restoredCount,
      failedCount,
      results,
    };
  }

  async function deleteToWindowsBin(idOrPath, operationId) {
    const item = getItem(idOrPath, operationId);
    if (!item) return { ok: false, id: idOrPath, error: 'Item not found in internal Recycle Bin.' };
    if (item.status !== ITEM_STATUS.IN_BIN) {
      return { ok: false, id, error: `Item is not in the internal Recycle Bin (${item.status}).` };
    }
    if (!fs.existsSync(item.storagePath)) {
      return { ok: false, id, error: 'Stored file is missing from internal Recycle Bin storage.' };
    }

    let delResult;
    try {
      delResult = await fileOps.deleteItems([item.storagePath]);
    } catch (err) {
      return { ok: false, id, error: err instanceof Error ? err.message : 'Failed to move item to Windows Recycle Bin.' };
    }

    const wasDeleted = Array.isArray(delResult.deleted) && delResult.deleted.length > 0;
    if (!wasDeleted || fs.existsSync(item.storagePath)) {
      const errMsg = (delResult.errors && delResult.errors[0] && delResult.errors[0].error) || 'Failed to move item to Windows Recycle Bin.';
      return { ok: false, id, error: errMsg };
    }

    // Update inventory item
    const inv = readInventory();
    const idx = inv.items.findIndex((x) => x.id === item.id);
    if (idx !== -1) {
      inv.items[idx].status = ITEM_STATUS.SENT_TO_WINDOWS_BIN;
      inv.items[idx].sentToWindowsBinAt = new Date().toISOString();
      writeInventory(inv.items);
    }

    // Append to Cleanup History if associated with an operation
    if (cleanupHistoryStore && item.operationId) {
      try {
        cleanupHistoryStore.appendRecoveryEvent(item.operationId, {
          cleanupId: item.operationId,
          candidatePath: item.originalPath,
          status: 'SENT_TO_WINDOWS_BIN',
          restoredPath: null,
          timestamp: new Date().toISOString(),
          sha256verified: null,
          reason: 'Moved from ArchiveMaster Recycle Bin to Windows Recycle Bin.',
        });
      } catch { /* history is auxiliary */ }
    }

    return {
      ok: true,
      id: item.id,
      candidatePath: item.originalPath,
      status: 'SENT_TO_WINDOWS_BIN',
      reason: 'Moved to Windows Recycle Bin.',
    };
  }

  async function deleteToWindowsBinMany(ids) {
    const list = Array.isArray(ids) ? ids : [ids];
    const results = [];
    let deletedCount = 0;
    let failedCount = 0;

    for (const id of list) {
      const res = await deleteToWindowsBin(id);
      results.push(res);
      if (res.ok) {
        deletedCount += 1;
      } else {
        failedCount += 1;
      }
    }

    const overallStatus = deletedCount === list.length
      ? 'completed'
      : (deletedCount > 0 ? 'partial' : 'failed');

    return {
      ok: deletedCount > 0,
      status: overallStatus,
      deletedCount,
      failedCount,
      results,
    };
  }

  function recordReconciliationEvent(item, status, reason) {
    if (!cleanupHistoryStore || !item.operationId) return;
    try {
      const entry = cleanupHistoryStore.get(item.operationId);
      if (entry && Array.isArray(entry.recoveryEvents)) {
        const alreadyHas = entry.recoveryEvents.some((ev) =>
          ev.candidatePath === item.originalPath &&
          ev.status === status &&
          (ev.reason && ev.reason.includes('Windows Recycle Bin'))
        );
        if (alreadyHas) return;
      }
      cleanupHistoryStore.appendRecoveryEvent(item.operationId, {
        cleanupId: item.operationId,
        candidatePath: item.originalPath,
        status,
        restoredPath: item.originalPath,
        timestamp: new Date().toISOString(),
        sha256verified: !!item.sha256,
        reason,
      });
    } catch { /* history is auxiliary */ }
  }

  async function reconcileWindowsRestorations(opts = {}) {
    ensureStorageDirs();
    const inv = readInventory();
    let hasModifications = false;
    const reconciled = [];
    const conflicts = [];
    const unresolved = [];

    // Find all items that were sent to the Windows Recycle Bin or returned with conflict
    const candidates = inv.items.filter((it) =>
      it.status === ITEM_STATUS.SENT_TO_WINDOWS_BIN ||
      (it.status === ITEM_STATUS.IN_BIN && it.reconciliationState === 'CONFLICT')
    );

    for (const item of candidates) {
      let currentStoragePath = item.storagePath;
      let exists = fs.existsSync(currentStoragePath);

      if (!exists) {
        const fileName = path.basename(item.storagePath);
        const altInFiles = path.join(filesDir, fileName);
        const altInBase = path.join(baseDir, fileName);
        if (fs.existsSync(altInFiles)) {
          currentStoragePath = altInFiles;
          exists = true;
        } else if (fs.existsSync(altInBase)) {
          currentStoragePath = altInBase;
          exists = true;
        }
      }

      if (!exists) {
        continue;
      }

      // Identity verification:
      // Filename match alone is insufficient. Verify size and SHA-256.
      let st;
      try {
        st = await fs.promises.stat(currentStoragePath);
      } catch {
        continue;
      }

      if (!st.isDirectory() && typeof item.size === 'number' && st.size !== item.size) {
        // Size mismatch — not our recorded item
        continue;
      }

      if (item.sha256 && !st.isDirectory()) {
        const liveHash = await sha256OfFile(currentStoragePath);
        if (liveHash !== item.sha256) {
          // SHA-256 mismatch — content modified or unrelated file
          continue;
        }
      }

      item.storagePath = currentStoragePath;

      // Destination safety check
      const parsed = path.parse(item.originalPath);
      if (parsed.root && !fs.existsSync(parsed.root)) {
        item.status = ITEM_STATUS.IN_BIN;
        item.reconciliationState = 'BLOCKED';
        item.reconciliationReason = `Destination drive (${parsed.root}) is currently unavailable.`;
        item.returnedFromWindowsBinAt = item.returnedFromWindowsBinAt || new Date().toISOString();
        unresolved.push({ id: item.id, path: item.originalPath, reason: item.reconciliationReason });
        hasModifications = true;
        continue;
      }

      // Conflict handling: Destination already exists?
      if (fs.existsSync(item.originalPath)) {
        let sameHash = false;
        if (item.sha256) {
          const destHash = await sha256OfFile(item.originalPath);
          sameHash = (destHash === item.sha256);
        }
        if (sameHash) {
          // File with identical content is already present at the original location
          try { await fs.promises.unlink(currentStoragePath); } catch {}
          item.status = ITEM_STATUS.RESTORED;
          item.restoredAt = item.restoredAt || new Date().toISOString();
          item.restoredPath = item.originalPath;
          item.reconciliationState = 'ALREADY_RESTORED';
          item.reconciliationSource = 'WINDOWS_RECYCLE_BIN';
          item.returnedFromWindowsBinAt = null;
          hasModifications = true;
          reconciled.push({ id: item.id, path: item.originalPath, status: 'ALREADY_RESTORED' });
          recordReconciliationEvent(item, 'ALREADY_RESTORED', 'File with identical content is already present at the original location.');
          continue;
        } else {
          // CONFLICT: Different file exists at original location!
          // Never overwrite silently, keep available in Recovery & Recycle Bin.
          item.status = ITEM_STATUS.IN_BIN;
          item.reconciliationState = 'CONFLICT';
          item.reconciliationReason = 'A different file already exists at the original location.';
          item.returnedFromWindowsBinAt = item.returnedFromWindowsBinAt || new Date().toISOString();
          conflicts.push({ id: item.id, path: item.originalPath, reason: item.reconciliationReason });
          hasModifications = true;
          continue;
        }
      }

      // Safe to restore!
      try {
        const parentDir = path.dirname(item.originalPath);
        await fs.promises.mkdir(parentDir, { recursive: true });
        await moveCrossVolume(currentStoragePath, item.originalPath);

        const restoredStat = await fs.promises.stat(item.originalPath);
        if (!st.isDirectory() && typeof item.size === 'number' && restoredStat.size !== item.size) {
          throw new Error('Size verification failed after restore.');
        }

        item.status = ITEM_STATUS.RESTORED;
        item.restoredAt = new Date().toISOString();
        item.restoredPath = item.originalPath;
        item.reconciliationState = 'RESTORED';
        item.reconciliationSource = 'WINDOWS_RECYCLE_BIN';
        item.returnedFromWindowsBinAt = null;
        hasModifications = true;
        reconciled.push({ id: item.id, path: item.originalPath, status: 'RESTORED' });

        recordReconciliationEvent(item, 'RESTORED', 'Automatically restored after recovery from Windows Recycle Bin.');
      } catch (err) {
        item.status = ITEM_STATUS.IN_BIN;
        item.reconciliationState = 'FAILED';
        item.reconciliationReason = err instanceof Error ? err.message : 'Automatic restore failed.';
        item.returnedFromWindowsBinAt = item.returnedFromWindowsBinAt || new Date().toISOString();
        unresolved.push({ id: item.id, path: item.originalPath, reason: item.reconciliationReason });
        hasModifications = true;
      }
    }

    if (hasModifications) {
      writeInventory(inv.items);
    }

    return {
      ok: true,
      reconciledCount: reconciled.length,
      conflictCount: conflicts.length,
      unresolvedCount: unresolved.length,
      reconciled,
      conflicts,
      unresolved,
    };
  }

  let watcher = null;
  let debounceTimer = null;

  function startWatcher(onReconciled) {
    if (watcher || !fs.existsSync(filesDir)) return;
    try {
      watcher = fs.watch(filesDir, () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          reconcileWindowsRestorations().then((res) => {
            if ((res.reconciledCount > 0 || res.conflictCount > 0) && typeof onReconciled === 'function') {
              onReconciled(res);
            }
          }).catch(() => {});
        }, 500);
      });
      if (watcher.unref) watcher.unref();
    } catch { /* best effort */ }
  }

  function stopWatcher() {
    if (watcher) {
      try { watcher.close(); } catch {}
      watcher = null;
    }
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  return {
    baseDir,
    filesDir,
    inventoryFile,
    moveToArchiveBin,
    listRecoverableItems,
    listAllItems,
    getItem,
    inspectRestore,
    restoreItem,
    restoreItems,
    deleteToWindowsBin,
    deleteToWindowsBinMany,
    reconcileWindowsRestorations,
    startWatcher,
    stopWatcher,
    readInventory,
    writeInventory,
    ITEM_STATUS,
  };
}

module.exports = {
  createArchiveRecycleBin,
  getRecycleBinBaseDir,
  ITEM_STATUS,
  SCHEMA_VERSION,
};
