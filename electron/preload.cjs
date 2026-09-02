const { contextBridge, ipcRenderer } = require('electron');

// Test-only Recovery Service bridge (MEGA BATCH 35). Active exclusively when the
// app runs under the E2E harness (ARCHIVEMASTER_E2E=1); never present in normal
// use. Returns structured recovery results only — no filesystem/Recycle Bin access.
const e2eRecovery = (process.env && process.env.ARCHIVEMASTER_E2E === '1')
  ? (payload) => ipcRenderer.invoke('e2e:recovery', payload)
  : undefined;

contextBridge.exposeInMainWorld('archiveMaster', {
  ping: () => ipcRenderer.invoke('app:ping'),
  getVersion: () => ipcRenderer.invoke('app:getVersion'),
  detectOllama: () => ipcRenderer.invoke('ollama:detect'),
  discoverOllamaModels: () => ipcRenderer.invoke('ollama:model-discovery'),
  ollamaInfer: (payload) => ipcRenderer.invoke('ollama:infer', payload),
  cancelOllamaInfer: (requestId) => ipcRenderer.invoke('ollama:infer:cancel', { requestId }),
  openDirectoryDialog: () => ipcRenderer.invoke('dialog:openDirectory'),
  openDirectoriesDialog: () => ipcRenderer.invoke('dialog:openDirectories'),
  openProjectDialog: () => ipcRenderer.invoke('project:openDialog'),
  saveProjectDialog: (payload) => ipcRenderer.invoke('project:saveDialog', payload),
  readProjectFile: (filePath) => ipcRenderer.invoke('project:readFile', filePath),
  writeProjectFile: (filePath, text) => ipcRenderer.invoke('project:writeFile', { filePath, text }),
  saveReportDialog: (payload) => ipcRenderer.invoke('dialog:saveReport', payload),
  writeReportFile: (filePath, text) => ipcRenderer.invoke('report:writeFile', { filePath, text }),
  validateCleanup: (payload) => ipcRenderer.invoke('cleanup:validate', payload),
  executeCleanup: (payload) => ipcRenderer.invoke('cleanup:execute', payload),
  listCleanupHistory: () => ipcRenderer.invoke('cleanup:history:list'),
  getCleanupHistoryEntry: (id) => ipcRenderer.invoke('cleanup:history:get', { id }),
  clearCleanupHistory: () => ipcRenderer.invoke('cleanup:history:clear'),
  getRecoveryStatus: (entryId, candidatePath) => ipcRenderer.invoke('cleanup:recovery:status', { entryId, candidatePath }),
  validateRecovery: (entryId, candidatePath) => ipcRenderer.invoke('cleanup:recovery:validate', { entryId, candidatePath }),
  restoreCleanupItem: (entryId, candidatePath) => ipcRenderer.invoke('cleanup:recovery:restore', { entryId, candidatePath }),
  restoreManyCleanupItems: (entryId, candidatePaths) => ipcRenderer.invoke('cleanup:recovery:restoreMany', { entryId, candidatePaths }),
  readSettingsFile: () => ipcRenderer.invoke('settings:read'),
  writeSettingsFile: (settings) => ipcRenderer.invoke('settings:write', settings),
  readRecentProjects: () => ipcRenderer.invoke('settings:readRecentProjects'),
  listIgnoreList: () => ipcRenderer.invoke('ignore:list'),
  addToIgnoreList: (paths) => ipcRenderer.invoke('ignore:add', { paths }),
  moveMarkedTo: (sources, destDir) => ipcRenderer.invoke('fileActions:moveTo', { sources, destDir }),
  copyMarkedTo: (sources, destDir) => ipcRenderer.invoke('fileActions:copyTo', { sources, destDir }),
  listJobs: () => ipcRenderer.invoke('jobs:list'),
  getJob: (id) => ipcRenderer.invoke('jobs:get', { id }),
  listScanHistory: () => ipcRenderer.invoke('scanHistory:list'),
  clearScanHistory: () => ipcRenderer.invoke('scanHistory:clear'),
  validateDirectory: (dirPath, mode) => ipcRenderer.invoke('fs:validateDirectory', { path: dirPath, mode }),
  startScan: (paths, options) => ipcRenderer.invoke('scan:start', { paths, options }),
  cancelScan: (scanId) => ipcRenderer.invoke('scan:cancel', { scanId }),
  loadScanPage: (scanId, offset, limit) => ipcRenderer.invoke('scan:loadPage', { scanId, offset, limit }),
  scanHasData: (scanId) => ipcRenderer.invoke('scan:hasData', { scanId }),
  closeScan: (scanId) => ipcRenderer.invoke('scan:close', { scanId }),
  onScanProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('scan:progress', handler);
    return () => ipcRenderer.removeListener('scan:progress', handler);
  },
  startBuild: (planId, options) => ipcRenderer.invoke('build:start', { planId, options }),
  cancelBuild: (buildId) => ipcRenderer.invoke('build:cancel', { buildId }),
  pauseBuild: (buildId) => ipcRenderer.invoke('build:pause', { buildId }),
  resumeBuild: (buildId) => ipcRenderer.invoke('build:resume', { buildId }),
  saveBuildProgress: (buildId) => ipcRenderer.invoke('build:saveProgress', { buildId }),
  onBuildProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('build:progress', handler);
    return () => ipcRenderer.removeListener('build:progress', handler);
  },
  checkDiskSpace: (targetPath) => ipcRenderer.invoke('disk:checkSpace', { path: targetPath }),
  openPath: (targetPath) => ipcRenderer.invoke('shell:openPath', { path: targetPath }),
  getLogPath: () => ipcRenderer.invoke('app:getLogPath'),
  listFolders: (dirPath) => ipcRenderer.invoke('fs:listFolders', { path: dirPath }),
  buildTargetStatus: (dirPath, projectId) => ipcRenderer.invoke('fs:buildTargetStatus', { path: dirPath, projectId }),
  buildPlan: (payload) => ipcRenderer.invoke('plan:build', payload),
  startCatalogServer: (rootPath) => ipcRenderer.invoke('server:start', { rootPath }),
  stopCatalogServer: (rootPath) => ipcRenderer.invoke('server:stop', { rootPath }),
  openCatalog: (rootPath, rel) => ipcRenderer.invoke('shell:openCatalog', { rootPath, rel }),
  listDirectory: (dirPath) => ipcRenderer.invoke('files:list', { path: dirPath }),
  getFileInfo: (filePath) => ipcRenderer.invoke('files:info', { path: filePath }),
  getLocations: () => ipcRenderer.invoke('files:locations'),
  getBreadcrumbs: (dirPath) => ipcRenderer.invoke('files:breadcrumbs', { path: dirPath }),
  getParentPath: (dirPath) => ipcRenderer.invoke('files:parent', { path: dirPath }),
  discoverProjects: () => ipcRenderer.invoke('projects:discover'),
  deleteItems: (paths) => ipcRenderer.invoke('files:delete', { paths }),
  renameItem: (itemPath, newName) => ipcRenderer.invoke('files:rename', { path: itemPath, newName }),
  createFolder: (parentDir) => ipcRenderer.invoke('files:createFolder', { path: parentDir }),
  copyItems: (sources, destDir) => ipcRenderer.invoke('files:copy', { sources, destDir }),
  moveItems: (sources, destDir) => ipcRenderer.invoke('files:move', { sources, destDir }),
  getThumbnail: (filePath, size) => ipcRenderer.invoke('files:thumbnail', { path: filePath, size }),
  searchFiles: (rootPath, query) => ipcRenderer.invoke('files:search', { path: rootPath, query }),
  getFileMetadata: (filePath) => ipcRenderer.invoke('files:metadata', { path: filePath }),
  analyzeDuplicates: (paths, type, options) => ipcRenderer.invoke('files:duplicates', { path: Array.isArray(paths) && paths.length > 0 ? paths[0] : paths, paths: Array.isArray(paths) ? paths : undefined, type: type || 'exact', options }),
  cancelDuplicateAnalysis: () => ipcRenderer.invoke('files:duplicates:cancel'),
  readTextFile: (filePath) => ipcRenderer.invoke('files:readText', { path: filePath }),
  getFileDataUrl: (filePath) => ipcRenderer.invoke('files:dataUrl', { path: filePath }),
  getWicPreview: (filePath, opts) => ipcRenderer.invoke('files:wicPreview', { path: filePath, ...(opts||{}) }),
  onDuplicateProgress: (callback) => { const h = (_e, d) => callback(d); ipcRenderer.on('files:duplicate:progress', h); return () => ipcRenderer.removeListener('files:duplicate:progress', h); },
  // 14.8 Verify Archive (read-only health check)
  verifyArchive: (archiveRoot, mode) => ipcRenderer.invoke('archive:verify', { archiveRoot, mode }),
  cancelArchiveVerification: () => ipcRenderer.invoke('archive:verifyCancel'),
  onVerifyProgress: (callback) => { const h = (_e, d) => callback(d); ipcRenderer.on('archive:verifyProgress', h); return () => ipcRenderer.removeListener('archive:verifyProgress', h); },
  // 14.10 Build History (read-only)
  listBuildHistory: (roots) => ipcRenderer.invoke('history:list', { roots }),
  // Integrated Catalog Viewer (14.2.1) — preview supports sized thumbnails via WIC
  listCatalogs: (archiveRoot) => ipcRenderer.invoke('catalog:list', { archiveRoot }),
  loadCatalogFiles: (archiveRoot, discLabel) => ipcRenderer.invoke('catalog:load', { archiveRoot, discLabel }),
  getCatalogPreview: (archiveRoot, relPath, opts) => ipcRenderer.invoke('catalog:preview', { archiveRoot, relPath, ...(opts||{}) }),
  openCatalogFile: (archiveRoot, relPath) => ipcRenderer.invoke('catalog:open', { archiveRoot, relPath }),
  deleteCatalogFile: (archiveRoot, relPath) => ipcRenderer.invoke('catalog:delete', { archiveRoot, relPath }),
  renameCatalogFile: (archiveRoot, relPath, newName) => ipcRenderer.invoke('catalog:rename', { archiveRoot, relPath, newName }),
  moveCatalogFile: (archiveRoot, relPath, destDisc) => ipcRenderer.invoke('catalog:move', { archiveRoot, relPath, destDisc }),
  openSourceFolder: (archiveRoot, relPath) => ipcRenderer.invoke('catalog:openFolder', { archiveRoot, relPath }),
  getCatalogCapabilities: (file) => ipcRenderer.invoke('catalog:capabilities', { file }),
  ...(e2eRecovery ? { e2eRecovery } : {}),
});
