const { buildScanCompletionPayload } = require('../scanPayload.cjs');

function file(index) {
  return {
    id: index,
    name: `file-${index}.jpg`,
    path: `C:/source/file-${index}.jpg`,
    size: `${index} B`,
    sizeBytes: index,
    sha256: 'hash'.repeat(16),
    imageHash: { aHash: '1'.repeat(64), dHash: '0'.repeat(64) },
  };
}

describe('scan completion payload', () => {
  it('removes full repeated FileRecords while preserving duplicate review fields', () => {
    const files = [file(1), file(2), file(3)];
    const groups = [{
      id: 'exact-1',
      files,
      kept: files[0],
      removed: files.slice(1),
      reason: 'exact',
      similarity: 100,
    }];
    const payload = buildScanCompletionPayload({ scanId: 'scan-1', scanned: 3, directories: 1, files, duplicateGroups: groups });

    expect(payload.duplicateGroupCount).toBe(1);
    expect(payload.duplicateFileCount).toBe(2);
    expect(payload.duplicateGroups[0].files[0]).toEqual({ name: files[0].name, path: files[0].path, size: files[0].size });
    expect(payload.duplicateGroups[0].files[0].sha256).toBeUndefined();
    expect(payload.duplicateGroups[0].removed).toBeUndefined();
  });

  it('keeps completion payload bounded for 949 groups', () => {
    const files = Array.from({ length: 10399 }, (_, index) => file(index));
    const groups = Array.from({ length: 949 }, (_, index) => {
      const kept = files[index];
      const removed = files[index + 949];
      return { id: `exact-${index}`, files: [kept, removed], kept, removed: [removed], reason: 'exact', similarity: 100 };
    });
    const payload = buildScanCompletionPayload({ scanId: 'large', scanned: files.length, directories: 659, files, duplicateGroups: groups });
    const serialized = JSON.stringify(payload);

    expect(payload.files).toHaveLength(1000);
    expect(payload.duplicateGroups).toHaveLength(949);
    expect(payload.duplicateFileCount).toBe(949);
    expect(serialized.length).toBeLessThan(2_000_000);
  });
});