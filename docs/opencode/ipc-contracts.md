# Contratos IPC (Renderer <-> Electron)

**Document:** ipc-contracts.md
**Status:** CURRENT
**Last Verified:** 2026-08-14 (matches preload.cjs 53-method API)

Fonte de verdade:

- Runtime: `electron/preload.cjs` e `electron/main.cjs`
- Tipos: `src/types/electron.d.ts`

## Regras de contrato

- Renderer acessa apenas `window.archiveMaster`.
- Cada acao de longa duracao usa evento de progresso (`scan:progress`, `build:progress`).
- IDs (`scanId`, `buildId`) identificam execucoes concorrentes.

## Metodos expostos

### Diagnostico

- `ping()` -> `{ ok, timestamp }`
- `detectOllama()` -> `OllamaDetectionReport` — non-invasive Ollama runtime detection (no install/download/inference); main-process only, localhost HTTP
- `discoverOllamaModels()` -> `LocalModelDiscoveryResult` — model discovery + metadata + conservative capability mapping (no inference/downloads/selection); main-process only, endpoint not controllable by renderer

`LocalModelDiscoveryResult`:

- `ok`, `available`, `installed`, `version`, `endpoint`, `checkedAt`
- `models[]` (`LocalModelInfo`), `modelCount`, `metadataComplete`
- `health` — `healthy | degraded | unavailable`
- `message`, `error`

`LocalModelInfo`:

- `name`, `model`, `size`, `digest`, `modifiedAt`
- `family`, `parameterSize`, `quantizationLevel`
- `capabilities` (`text`/`vision`/`embedding`/`toolUse`, each `verified | unsupported | unknown`)
- `availability` (`available | unavailable | unknown`), `source` (`ollama`)

### Local model inference (10.9.4)

- `ollamaInfer({ requestId, model, prompt })` -> `OllamaInferenceResult` — minimal local inference (`POST /api/generate`); main-process only; endpoint application-controlled (never supplied by the renderer)
- `cancelOllamaInfer(requestId)` -> `{ ok }` — aborts an in-flight inference request

`OllamaInferenceResult`:

- `ok`, `text` (`string | null`), `error?`

Regras: renderer nunca acessa Ollama diretamente; apenas `model` + `prompt` + `requestId` são aceitos (sem URL/endpoint/opções arbitrárias); `prompt` é bounded (16 KB no main process); resposta validada (sem JSON/objetos crus vazando para a UI).

`OllamaDetectionReport`:

- `available` — runtime reachable (endpoint responded)
- `installed` — `true` (running/installed) / `false` (not detected) / `null` (unknown)
- `version`, `endpoint`, `endpointsProbed`, `httpStatus`, `latencyMs`
- `models[]` (`{ name, digest, size, modifiedAt }`), `modelCount`, `modelsAvailable`
- `health` — `healthy | degraded | unavailable`
- `message`, `error`

### Dialogs e projeto

- `openDirectoryDialog()`
- `openProjectDialog()`
- `saveProjectDialog()`
- `readProjectFile(filePath)`
- `writeProjectFile(filePath, text)`

### Settings

- `readSettingsFile()`
- `writeSettingsFile(settings)`
- `readRecentProjects()`

### FS utilitarios

- `validateDirectory(path, mode)` com `mode: read | write`
- `checkDiskSpace(path)`
- `openPath(path)`

### Comparison Workspace (09.1+)

- `readTextFile(path)` — bounded text read, 512 KB max, `{ ok, content, error }`
- `getFileDataUrl(path)` — file to base64 data URL, `{ ok, dataUrl, error }`

### Scan

- `startScan(paths, options)`
- `cancelScan(scanId)`
- `loadScanPage(scanId, offset, limit)`
- `closeScan(scanId)`
- `onScanProgress(callback)`

`startScan.options` relevantes:

- `dateSource`: `exif | creation | modified`
- `extractExif`: boolean
- `imageHashMethods`: `aHash | dHash | pHash`[]

### Build

- `startBuild(plan, options)`
- `cancelBuild(buildId)`
- `pauseBuild(buildId)`
- `resumeBuild(buildId)`
- `saveBuildProgress(buildId)`
- `onBuildProgress(callback)`

`startBuild.options`:

- `outputPath`, `projectPath`, `statePath`
- `verifyAfterCopy`, `generateCatalog`, `generateLabels`
- `includeExifInCatalog`
- `sourceFolders`

## Eventos de progresso

### Scan

Status esperados:

- `started`
- `running` (com fases: `discovering`, `hashing`)
- `complete`
- `canceled`
- `error`

Payload pode incluir:

- contadores (`scanned`, `directories`, `filesCount`)
- amostra de arquivos (`files`)
- `duplicateGroups`

### Build

Status esperados:

- `started`
- `running`
- `complete`
- `canceled`
- `error`

Payload pode incluir:

- `percent`, `currentStepName`, `currentDisc`, `currentFile`
- `filesCopied`, `totalFiles`, `etaSeconds`
- `discs`, `errors`, `warning`

## Cuidados ao evoluir IPC

- Sempre atualizar `preload.cjs` e `electron.d.ts` juntos.
- Evitar breaking changes silenciosas em payload.
- Se adicionar campos, manter compatibilidade com valores default.
- Se remover campos, ajustar listeners no `App.tsx` na mesma PR.
