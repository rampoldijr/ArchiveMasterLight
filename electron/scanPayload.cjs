function compactScanFile(file) {
  return {
    name: file.name,
    path: file.path,
    size: file.size,
  };
}

function buildScanCompletionPayload({ scanId, scanned, directories, files, duplicateGroups, scanResult }) {
  const compactGroups = duplicateGroups.map((group) => ({
    id: group.id,
    files: group.files.map(compactScanFile),
    kept: compactScanFile(group.kept),
    reason: group.reason,
    similarity: group.similarity,
  }));

  return {
    scanId,
    status: 'complete',
    phase: 'complete',
    scanned,
    directories,
    filesCount: files.length,
    duplicateGroupCount: duplicateGroups.length,
    duplicateFileCount: duplicateGroups.reduce((count, group) => count + group.removed.length, 0),
    files: files.slice(0, 1000),
    duplicateGroups: compactGroups,
    // MB50.03 — Source Discovery & Scan result (sources, dates, statistics,
    // destinations, capacity preview, reconciliation). Optional and additive.
    scanResult: scanResult || null,
  };
}

module.exports = { buildScanCompletionPayload };