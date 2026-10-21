// electron/__tests__/archiveRecycleBin.test.cjs
// Unit tests for ArchiveMaster internal Recycle Bin service.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { createArchiveRecycleBin, ITEM_STATUS } = require('../archiveRecycleBin.cjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `am-test-bin-${prefix}-`));
}

function computeHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('ArchiveRecycleBin Service', () => {
  let tempRoot;
  let storageDir;
  let sourceDir;
  let binService;

  beforeEach(() => {
    tempRoot = makeTempDir('root');
    storageDir = path.join(tempRoot, 'ArchiveRecycleBin');
    sourceDir = path.join(tempRoot, 'source');
    fs.mkdirSync(sourceDir, { recursive: true });

    binService = createArchiveRecycleBin({
      baseDir: storageDir,
      fileOperations: {
        deleteItems: async (paths) => {
          const deleted = [];
          for (const p of paths) {
            if (fs.existsSync(p)) {
              fs.unlinkSync(p);
              deleted.push(p);
            }
          }
          return { deleted, errors: [] };
        },
      },
    });
  });

  afterEach(() => {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  });

  it('1. initializes storage directory and empty inventory', async () => {
    const items = binService.listAllItems();
    expect(items).toEqual([]);
    expect(fs.existsSync(storageDir)).toBe(true);
    expect(fs.existsSync(path.join(storageDir, 'inventory.json'))).toBe(true);
  });

  it('2. moves candidate file to internal recycle bin, leaving keeper untouched', async () => {
    const keeperPath = path.join(sourceDir, 'keeper.txt');
    const candidatePath = path.join(sourceDir, 'duplicate.txt');
    const content = 'Identical content across duplicate files';
    const hash = computeHash(content);

    fs.writeFileSync(keeperPath, content);
    fs.writeFileSync(candidatePath, content);

    const result = await binService.moveToArchiveBin({
      filePath: candidatePath,
      keeperPath,
      sha256: hash,
      operationId: 'op-001',
      groupId: 'grp-001',
    });

    expect(result.ok).toBe(true);
    expect(result.item).toBeDefined();
    expect(result.item.fileName).toBe('duplicate.txt');
    expect(result.item.originalPath).toBe(path.resolve(candidatePath));
    expect(result.item.sha256).toBe(hash);
    expect(result.item.status).toBe(ITEM_STATUS.IN_BIN);

    // Candidate should NO longer exist at original path
    expect(fs.existsSync(candidatePath)).toBe(false);

    // Keeper must still exist and be completely untouched
    expect(fs.existsSync(keeperPath)).toBe(true);
    expect(fs.readFileSync(keeperPath, 'utf8')).toBe(content);

    // Candidate must physically exist in the internal bin storage
    expect(fs.existsSync(result.item.storagePath)).toBe(true);
    expect(fs.readFileSync(result.item.storagePath, 'utf8')).toBe(content);

    // Inventory listing
    const inBin = binService.listRecoverableItems();
    expect(inBin).toHaveLength(1);
    expect(inBin[0].id).toBe(result.item.id);
  });

  it('3. handles name collisions with different original paths gracefully', async () => {
    const sub1 = path.join(sourceDir, 'folder1');
    const sub2 = path.join(sourceDir, 'folder2');
    fs.mkdirSync(sub1, { recursive: true });
    fs.mkdirSync(sub2, { recursive: true });

    const file1 = path.join(sub1, 'photo.jpg');
    const file2 = path.join(sub2, 'photo.jpg');
    fs.writeFileSync(file1, 'photo 1 data');
    fs.writeFileSync(file2, 'photo 2 data');

    const res1 = await binService.moveToArchiveBin({
      filePath: file1,
      sha256: computeHash('photo 1 data'),
      operationId: 'op-name-collision',
    });
    const res2 = await binService.moveToArchiveBin({
      filePath: file2,
      sha256: computeHash('photo 2 data'),
      operationId: 'op-name-collision',
    });

    expect(res1.ok).toBe(true);
    expect(res2.ok).toBe(true);
    expect(res1.item.id).not.toBe(res2.item.id);
    expect(res1.item.storagePath).not.toBe(res2.item.storagePath);
    expect(fs.existsSync(res1.item.storagePath)).toBe(true);
    expect(fs.existsSync(res2.item.storagePath)).toBe(true);

    const items = binService.listRecoverableItems();
    expect(items).toHaveLength(2);
  });

  it('4. restores item back to original location and updates status', async () => {
    const candidatePath = path.join(sourceDir, 'restore_me.txt');
    const content = 'Restorable content';
    fs.writeFileSync(candidatePath, content);

    const moveRes = await binService.moveToArchiveBin({
      filePath: candidatePath,
      sha256: computeHash(content),
      operationId: 'op-restore-test',
    });
    expect(moveRes.ok).toBe(true);
    expect(fs.existsSync(candidatePath)).toBe(false);

    // Restore the file
    const restoreRes = await binService.restoreItem(moveRes.item.id);
    expect(restoreRes.ok).toBe(true);
    expect(restoreRes.restoredPath).toBe(path.resolve(candidatePath));

    // File should exist again at original location with exact content
    expect(fs.existsSync(candidatePath)).toBe(true);
    expect(fs.readFileSync(candidatePath, 'utf8')).toBe(content);

    // Item status should be RESTORED
    const updated = binService.getItem(moveRes.item.id);
    expect(updated.status).toBe(ITEM_STATUS.RESTORED);
    expect(binService.listRecoverableItems()).toHaveLength(0);
  });

  it('5. prevents restore if target path has a conflict', async () => {
    const candidatePath = path.join(sourceDir, 'conflict.txt');
    fs.writeFileSync(candidatePath, 'original');

    const moveRes = await binService.moveToArchiveBin({
      filePath: candidatePath,
      sha256: computeHash('original'),
    });

    // Create a new file at candidatePath before restoring
    fs.writeFileSync(candidatePath, 'a new file has taken this place');

    const restoreRes = await binService.restoreItem(moveRes.item.id);
    expect(restoreRes.ok).toBe(false);
    expect(restoreRes.reason).toBe('CONFLICT');
    expect(binService.getItem(moveRes.item.id).status).toBe(ITEM_STATUS.IN_BIN);
  });

  it('6. deletes item to Windows Recycle Bin via trashItem', async () => {
    const candidatePath = path.join(sourceDir, 'delete_to_win.txt');
    fs.writeFileSync(candidatePath, 'payload');

    const moveRes = await binService.moveToArchiveBin({
      filePath: candidatePath,
      sha256: computeHash('payload'),
    });
    expect(moveRes.ok).toBe(true);

    const delRes = await binService.deleteToWindowsBin(moveRes.item.id);
    expect(delRes.ok).toBe(true);

    const item = binService.getItem(moveRes.item.id);
    expect(item.status).toBe(ITEM_STATUS.SENT_TO_WINDOWS_BIN);
    expect(binService.listRecoverableItems()).toHaveLength(0);
  });

  it('7. inspects item state correctly', async () => {
    const candidatePath = path.join(sourceDir, 'inspect.txt');
    fs.writeFileSync(candidatePath, 'data');

    const moveRes = await binService.moveToArchiveBin({
      filePath: candidatePath,
      sha256: computeHash('data'),
    });

    const insp = await binService.inspectRestore(moveRes.item.id);
    expect(insp.ok).toBe(true);
    expect(insp.state).toBe('AVAILABLE');
  });

  it('8. survives corrupted inventory.json gracefully', () => {
    const invPath = path.join(storageDir, 'inventory.json');
    fs.writeFileSync(invPath, 'INVALID JSON CONTENT {{{', 'utf8');

    // Instantiating a new service pointing to the corrupted inventory
    const newService = createArchiveRecycleBin({ baseDir: storageDir });
    expect(newService.listAllItems()).toEqual([]);
  });

  it('9. integrates with executeCleanup: candidate moved to ArchiveMaster Recycle Bin, keeper untouched', async () => {
    const { executeCleanup } = require('../duplicateCleanup.cjs');
    const keeperPath = path.join(sourceDir, 'keeper_integration.txt');
    const candPath = path.join(sourceDir, 'cand_integration.txt');
    const content = 'Bitwise identical integration content';
    const hash = computeHash(content);

    fs.writeFileSync(keeperPath, content);
    fs.writeFileSync(candPath, content);

    const request = {
      roots: [sourceDir],
      operationId: 'op-integration-123',
      groups: [{
        groupId: 'grp-int-1',
        classification: 'exact',
        keeper: { path: keeperPath, sha256: hash, size: Buffer.byteLength(content) },
        candidates: [{ path: candPath, sha256: hash, size: Buffer.byteLength(content) }],
      }],
    };

    const cleanupRes = await executeCleanup(request, () => false, null, null, binService);
    expect(cleanupRes.status).toBe('completed');
    expect(cleanupRes.filesMoved).toBe(1);
    expect(cleanupRes.results[0].status).toBe('MOVED');
    expect(cleanupRes.results[0].archiveRecycleBin).toBeDefined();

    // Source candidate file is gone
    expect(fs.existsSync(candPath)).toBe(false);
    // Keeper is untouched
    expect(fs.existsSync(keeperPath)).toBe(true);
    expect(fs.readFileSync(keeperPath, 'utf8')).toBe(content);

    // File is in ArchiveMaster Recycle Bin inventory
    const items = binService.listRecoverableItems();
    expect(items).toHaveLength(1);
    expect(items[0].originalPath).toBe(path.resolve(candPath));
    expect(items[0].operationId).toBe('op-integration-123');
  });

  it('10. handles multi-item batch restoration and batch deletion to Windows Recycle Bin', async () => {
    const f1 = path.join(sourceDir, 'batch1.txt');
    const f2 = path.join(sourceDir, 'batch2.txt');
    fs.writeFileSync(f1, 'content 1');
    fs.writeFileSync(f2, 'content 2');

    const m1 = await binService.moveToArchiveBin({ filePath: f1, sha256: computeHash('content 1') });
    const m2 = await binService.moveToArchiveBin({ filePath: f2, sha256: computeHash('content 2') });
    expect(m1.ok && m2.ok).toBe(true);

    // Batch restore item 1
    const restoreBatch = await binService.restoreItems([m1.item.id]);
    expect(restoreBatch.ok).toBe(true);
    expect(restoreBatch.restoredCount).toBe(1);
    expect(fs.existsSync(f1)).toBe(true);
    expect(binService.getItem(m1.item.id).status).toBe(ITEM_STATUS.RESTORED);

    // Batch delete item 2 to Windows Recycle Bin
    const delBatch = await binService.deleteToWindowsBinMany([m2.item.id]);
    expect(delBatch.ok).toBe(true);
    expect(delBatch.deletedCount).toBe(1);
    expect(binService.getItem(m2.item.id).status).toBe(ITEM_STATUS.SENT_TO_WINDOWS_BIN);

    // No recoverable items remaining in bin
    expect(binService.listRecoverableItems()).toHaveLength(0);
  });

  it('11. reconciles returned file from Windows Recycle Bin safely to original location', async () => {
    const f1 = path.join(sourceDir, 'reconcile_target.txt');
    const content = 'Data returned by Windows Recycle Bin';
    const hash = computeHash(content);
    fs.writeFileSync(f1, content);

    // 1. Move to ArchiveMaster bin
    const m1 = await binService.moveToArchiveBin({ filePath: f1, sha256: hash });
    expect(m1.ok).toBe(true);

    // 2. Delete to Windows Bin (status becomes SENT_TO_WINDOWS_BIN)
    const delRes = await binService.deleteToWindowsBin(m1.item.id);
    expect(delRes.ok).toBe(true);
    expect(binService.getItem(m1.item.id).status).toBe(ITEM_STATUS.SENT_TO_WINDOWS_BIN);

    // 3. User restores in Windows Explorer -> Windows puts file back into bin storage path
    fs.writeFileSync(m1.item.storagePath, content);

    // 4. Run reconciliation
    const reconRes = await binService.reconcileWindowsRestorations();
    expect(reconRes.ok).toBe(true);
    expect(reconRes.reconciledCount).toBe(1);
    expect(reconRes.conflictCount).toBe(0);

    // File must be back at original path
    expect(fs.existsSync(f1)).toBe(true);
    expect(fs.readFileSync(f1, 'utf8')).toBe(content);

    // Storage path should no longer have the file
    expect(fs.existsSync(m1.item.storagePath)).toBe(false);

    // Inventory status updated to RESTORED
    const updated = binService.getItem(m1.item.id);
    expect(updated.status).toBe(ITEM_STATUS.RESTORED);
    expect(updated.reconciliationState).toBe('RESTORED');
  });

  it('12. flags conflict and prevents overwrite if destination has different content', async () => {
    const f1 = path.join(sourceDir, 'reconcile_conflict.txt');
    const content = 'Original data';
    const hash = computeHash(content);
    fs.writeFileSync(f1, content);

    const m1 = await binService.moveToArchiveBin({ filePath: f1, sha256: hash });
    await binService.deleteToWindowsBin(m1.item.id);

    // Create a new file with different content at original destination
    fs.writeFileSync(f1, 'Brand new file created at original location');

    // User restores in Windows Explorer -> file returns to storage path
    fs.writeFileSync(m1.item.storagePath, content);

    // Run reconciliation
    const reconRes = await binService.reconcileWindowsRestorations();
    expect(reconRes.ok).toBe(true);
    expect(reconRes.reconciledCount).toBe(0);
    expect(reconRes.conflictCount).toBe(1);

    // File at original path MUST NOT have been overwritten
    expect(fs.readFileSync(f1, 'utf8')).toBe('Brand new file created at original location');

    // File in storage path is kept safe in bin
    expect(fs.existsSync(m1.item.storagePath)).toBe(true);

    // Inventory status is IN_BIN with CONFLICT state
    const updated = binService.getItem(m1.item.id);
    expect(updated.status).toBe(ITEM_STATUS.IN_BIN);
    expect(updated.reconciliationState).toBe('CONFLICT');
  });

  it('13. handles destination with identical content as ALREADY_RESTORED without duplicate error', async () => {
    const f1 = path.join(sourceDir, 'reconcile_identical.txt');
    const content = 'Exact same content';
    const hash = computeHash(content);
    fs.writeFileSync(f1, content);

    const m1 = await binService.moveToArchiveBin({ filePath: f1, sha256: hash });
    await binService.deleteToWindowsBin(m1.item.id);

    // Destination already has identical content (e.g. restored from another backup)
    fs.writeFileSync(f1, content);
    fs.writeFileSync(m1.item.storagePath, content);

    const reconRes = await binService.reconcileWindowsRestorations();
    expect(reconRes.ok).toBe(true);
    expect(reconRes.reconciledCount).toBe(1);
    expect(reconRes.reconciled[0].status).toBe('ALREADY_RESTORED');

    const updated = binService.getItem(m1.item.id);
    expect(updated.status).toBe(ITEM_STATUS.RESTORED);
    expect(updated.reconciliationState).toBe('ALREADY_RESTORED');
  });

  it('14. does not create duplicate history events or reconcile twice on successive runs', async () => {
    const historyEvents = [];
    const mockHistoryStore = {
      get: () => ({ recoveryEvents: historyEvents }),
      appendRecoveryEvent: (_opId, ev) => { historyEvents.push(ev); },
    };

    const binWithHist = createArchiveRecycleBin({
      baseDir: path.join(tempRoot, 'ArchiveRecycleBin2'),
      cleanupHistoryStore: mockHistoryStore,
    });

    const f1 = path.join(sourceDir, 'hist_test.txt');
    const content = 'Test history audit';
    const hash = computeHash(content);
    fs.writeFileSync(f1, content);

    const m1 = await binWithHist.moveToArchiveBin({
      filePath: f1,
      sha256: hash,
      operationId: 'op-hist-1',
    });
    await binWithHist.deleteToWindowsBin(m1.item.id);

    // Returned to storage
    fs.writeFileSync(m1.item.storagePath, content);

    // First reconciliation run
    const res1 = await binWithHist.reconcileWindowsRestorations();
    expect(res1.reconciledCount).toBe(1);
    expect(historyEvents).toHaveLength(2); // 1 from SENT_TO_WINDOWS_BIN, 1 from RESTORED
    expect(historyEvents[0].status).toBe('SENT_TO_WINDOWS_BIN');
    expect(historyEvents[1].status).toBe('RESTORED');

    // Second reconciliation run (e.g. on focus or restart)
    const res2 = await binWithHist.reconcileWindowsRestorations();
    expect(res2.reconciledCount).toBe(0);
    expect(historyEvents).toHaveLength(2); // No duplicates on rerun!
  });
});
