# ArchiveMaster — Documentação Técnica Real

> Documentação gerada a partir da leitura integral do código-fonte do projeto
> `C:\ronaldo-dev\ArchiveMaster`. Todas as referências (nomes de funções, arquivos,
> handlers IPC, campos de estado, extensões) refletem exatamente o que está implementado.

---

## 1. Visão Geral do Projeto

**ArchiveMaster** é um aplicativo desktop (Electron + React) que organiza e arquiva
arquivos de múltiplas pastas de origem em uma estrutura de diretórios preparada para
gravação em mídias ópticas (DVD, Blu-ray, M-Disc) ou armazenamento de longo prazo.
Cada "disco" do plano corresponde a uma pasta no destino (`DISC_001/`, `DISC_002/`, ...).

O ciclo de uso é:

1. **Configurar** projeto (nome, origens, destino, perfil de mídia, organização, datas, regras).
2. **Escanear** as pastas de origem (indexação em memória + arquivo temporário para grandes volumes).
3. **Planejar** a distribuição dos arquivos em discos (respeitando capacidade efetiva e regras).
4. **Construir** (copiar com verificação por hash, gerar catálogo HTML por disco e labels PDF).
5. **Revisar** resultados (relatório de build, catálogo aberto via servidor local HTTP).

Identidade no código:

- `package.json` → `"name": "@figma/my-make-file"`, `"version": "0.1.0"`.
- UI mostra versão `ArchiveMaster 2.1.0` (`src/app/App.tsx`).
- `electron-builder` → `appId: "com.archivemaster.app"`, `productName: "ArchiveMaster"`.
- Público-alvo Windows: `dist:win` gera instalador NSIS `arm64`.

Stack técnica:

- **Electron 33.2.1** — processo main (`electron/*.cjs`), preload bridge (`preload.cjs`).
- **React 18.3.1 + Vite 6.3.5** — renderer (`src/`), JSX via `react-jsx`.
- **TypeScript 5.8.3** com `strict: true`, `noUnusedLocals`, `noUnusedParameters`.
- **Tailwind CSS 4.1.12** (`@tailwindcss/vite`) + CSS custom (`src/styles/`).
- **Vitest 4.1.10** — testes unitários da engine (`src/engine/__tests__/`).
- **sharp 0.35.3** (opcional) — hashing perceptual de imagens no processo main.
- **pdfkit 0.19.1** — geração de labels PDF.
- **exifr 7.1.3** — extração de EXIF (datas e metadados de catálogo).
- **lucide-react** — ícones da UI.
- **@radix-ui/react-dialog** — modais (Properties, Custom Extensions, Build).

---

## 2. Arquitetura do Sistema

O app segue o modelo **Electron com 3 camadas isoladas**:

```
┌─────────────────────────────────────────────────────────────────────┐
│ Renderer (React, sandbox, sem acesso a FS)                          │
│  src/app/App.tsx  → UI + orquestração de fluxos                     │
│  src/app/projectSchema.ts  → schema v2, defaults, validação         │
│  src/app/i18n/     → traduções (en, pt, es, de, fr)                 │
│  src/engine/*      → lógica compartilhada (plano, dedupe, format)   │
│  window.archiveMaster (tipado em src/types/electron.d.ts)           │
└───────────────┬─────────────────────────────────────────────────────┘
                │ IPC (contextBridge + ipcRenderer.invoke / .on)
┌───────────────▼─────────────────────────────────────────────────────┐
│ Preload Bridge                                                      │
│  electron/preload.cjs  → expõe 'archiveMaster' no window            │
└───────────────┬─────────────────────────────────────────────────────┘
                │ IPC
┌───────────────▼─────────────────────────────────────────────────────┐
│ Processo Main (CJS, acesso a FS, sharp, pdfkit, exifr)             │
│  electron/main.cjs      → window, IPC handlers, scan, build,        │
│                           catálogo, servidor HTTP local, logs       │
│  electron/plan.cjs      → distribuição de arquivos por discos       │
│  electron/extensions.cjs + extensions.json → classificação          │
│  electron/preload.cjs   → expõe 'archiveMaster' no window           │
└─────────────────────────────────────────────────────────────────────┘
```

Princípios observados no código:

- O renderer **nunca** acessa o sistema de arquivos diretamente; tudo passa por
  `ipcRenderer.invoke` no preload.
- Lógica pesada (scan, hashing, build, PDF, HTTP) roda no processo main.
- Scans grandes são paginados: o main mantém no máximo `MAX_MEMORY_FILES = 1000`
  arquivos em memória e grava o índice completo em `%TEMP%\archivemaster-scan-<scanId>.json`.
- Duas versões do motor de plano existem: `electron/plan.cjs` (usado no main, com
  suporte a unidades MB/GB/TB) e `src/engine/plan.ts` (usado no renderer para
  preview em tempo real). São porta-um-do-outro com pequenas diferenças (ver §8/§10).
- A mesma lógica de extensões é duplicada entre `electron/extensions.cjs` e
  `src/engine/extensions.ts`, ambos alimentados por `electron/extensions.json`.

Configuração de janela (`createMainWindow`):

- `1440x900`, `minWidth: 1180`, `minHeight: 760`, `backgroundColor: '#121214'`.
- `webPreferences`: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`,
  `preload: electron/preload.cjs`.
- Dev: carrega `process.env.VITE_DEV_SERVER_URL || http://localhost:5173` e abre DevTools.
- Produção: `win.loadFile('../dist/index.html')`.

---

## 3. Módulos e Componentes

### 3.1 Processo main — `electron/main.cjs` (~1757 linhas)

| Região | Responsabilidade |
|---|---|
| Log | `initLogger`, `writeLogToFile`, `logDebug/Info/Warn/Error`; arquivo `archivemaster.log` em `app.getPath('userData')`. |
| Sharp opcional | `computeImageHash(filePath, method)` para aHash/dHash/pHash. |
| Helpers | `hammingDistance`, `toFileType`, `isImagePath`, `formatBytes`, `toIsoDate`, `resolveDate`, `computeSha256`, `copyFileWithStreams`, `copyFileAtomically`, `runPool`, `sanitizeBuildPath`, `escapeHtml`, `extractExifCatalog`, `relativeCatalogPath`. |
| Catálogo | `buildCatalogHtml`, `buildLabelsPdf` (pdfkit), `startCatalogServer`, `getOrStartCatalogServer`, `safeResolve`, `mimeForPath`. |
| EXIF | `extractExifDate` (datas) e `extractExifCatalog` (metadados de câmera p/ catálogo). |
| Window | `createMainWindow`. |
| IPC handlers | Diálogos, settings, FS, scan, plan, disk check, build, shell, server, log. |

### 3.2 Processo main — `electron/plan.cjs` (343 linhas)

Motor de distribuição de discos (porta CJS de `src/engine/plan.ts`). Funções:
`buildArchivePlan`, `previewTree`, `resolveGroupKey`, `buildDestinationPath`,
`matchesCustomExtensions`, `formatBytes`, mais helpers `gbToBytes/mbToBytes/tbToBytes`,
`effectiveCapacity`, `normalizeExt`, `extractYear(Month/Day)`, `sanitizePathPart`,
`relativeOriginalPath`, `nextDiscId`.

### 3.3 Preload — `electron/preload.cjs` (43 linhas)

`contextBridge.exposeInMainWorld('archiveMaster', { ... })` com 29 métodos e 2
assinaturas de evento (`onScanProgress`, `onBuildProgress`).

### 3.4 Renderer — `src/app/App.tsx` (2500 linhas)

Componente principal (SPA em arquivo único, sem roteador real). Contém:

- `App()` — estado global, efeitos de IPC, fluxos de scan/build/projeto.
- Páginas: `WorkspacePage`, `FilesPage`, `SearchPage`, `ReportsPage`, `SettingsPage`.
- Helpers de UI: `SectionCard`, `SectionTitle`, `Radio`, `Checkbox`, `ProfileIcon`,
  `FileTypeIcon`, `TypeBadge`, `FolderInput`.
- Dados: `PROFILES`, `BUILD_STEPS`, `BUILD_STEP_MAP`, `INITIAL_LOGS`, `FILE_MENU_ITEMS`.
- Modais: Project Properties, Custom Extensions, Build, Permission.

### 3.5 Renderer — schema e i18n

- `src/app/projectSchema.ts` (279 linhas): tipos `ArchiveProjectV2`, defaults,
  `validateProject`, `migrateV1ToV2`, `validateDuplicateSettings`.
- `src/app/i18n/index.ts` (391 linhas): 5 idiomas, chaves traduzidas, função `t(code, key)`.

### 3.6 Engine — `src/engine/*`

| Arquivo | Conteúdo |
|---|---|
| `types.ts` | `FileRecord`, `DiscPlan`, `ArchivePlan`, `PlanOptions`, `ImageHashRecord`, enums. |
| `format.ts` | `parseSizeToBytes`, `formatBytes`, `gbToBytes/mbToBytes/tbToBytes`, `effectiveCapacityGb/Mb`. |
| `classify.ts` | `extractExtension`, `extractYear`, `extractYearMonth`, `extractYearMonthDay`; reexporta classificação. |
| `extensions.ts` | Categoria→extensão a partir de `extensions.json`. |
| `plan.ts` | `buildArchivePlan`, `organizeByUsesDate`, `previewTree` (versão renderer). |
| `deduplicate.ts` | Deduplicação exata por chave (tamanho/extensão/datas/hash). |
| `deduplicateV2.ts` | `deduplicateFilesV2` com hash exato + similaridade perceptual (Union-Find). |
| `imageHashes.ts` | `computeImageHashes` (sharp, aHash/dHash/pHash), `bitsToHex`, `applyDCT`. |
| `imageHashesBrowser.ts` | `hammingDistance`, `hashSimilarityPercent` (sem sharp). |
| `build.ts` | `computeBuildEta` (util compartilhado; build real roda no main). |
| `index.ts` | Reexports da engine. |

### 3.7 Testes — `src/engine/__tests__/`

- `classify.test.ts`, `deduplicate.test.ts`, `format.test.ts`, `plan.test.ts` — 41 testes (Vitest).

---

## 4. Funções e Métodos Principais

### 4.1 Escaneamento (main, handler `scan:start`)

- `resolveDate(stats, filePath, dateSources, extractExif)` → percorre `dateSources`
  na ordem fornecida (exif → creation → modified) e retorna o primeiro valor
  disponível `{ date, source }`; fallback: `creation`, `modified`, `exif`, `'unknown'`.
- `computeSha256(filePath)` → hash SHA-256 via stream (`crypto.createHash`).
- `computeImageHash(filePath, method)` → via sharp:
  - `aHash`: grayscale 8×8, média, bits `1` se `p >= avg`.
  - `dHash`: grayscale 9×9, compara `left > right` em 8×7 → 56 bits.
  - `pHash`: grayscale 32×32, DCT 2D, bloco 8×8 baixas frequências (skip DC), média.
- `flushScanIndex(scanId, files)` → grava o índice em `%TEMP%\archivemaster-scan-<id>.json`.

### 4.2 Plano (main, handler `plan:build` + `plan.cjs`)

- `buildArchivePlan({ files, profileKey, profileSizeGb, options, duplicateCount })`:
  1. Calcula capacidade efetiva (aplica margem de segurança, converte MB/GB/TB).
  2. Se `organizeBy === 'custom-extensions'`, filtra arquivos por extensões.
  3. Enriquece cada arquivo com `destPath` e `groupKey`.
  4. Ordena por `groupKey`, depois (se `neverSplitDay`) por dia, depois por `path`.
  5. Distribui em discos; arquivo maior que a capacidade vai sozinho para um disco próprio.
  6. Se `neverSplitDay` e organização por data, antecipa o fechamento do disco
     quando o dia corrente não cabe por completo.
- `resolveGroupKey(file, organizeBy, customExtensions)` → chave de agrupamento por ano,
  ano/mês, ano/mês/dia, extensão, categoria, categoria+ano ou `original`.
- `buildDestinationPath` / `relativeOriginalPath` → caminho destino; em modo
  `original`, preserva a estrutura relativa às pastas de origem.
- `previewTree` → linhas de texto para preview (3 primeiros grupos + "DISC_004/ ...").

### 4.3 Build (main, handler `build:start`)

- `copyFileAtomically(source, dest)` → copia para `<dest>.part` e renomeia; limpa `.part` em erro.
- `runPool(tasks, concurrency)` → pool de workers (default 4, `parallelCopies`).
- `copyOne(file, discPath, discLabel)` → respeita pausa/cancelamento; se o destino já
  existe e está em `copied`, pula; em erro, registra em `errors` e emite `warning`.
- `writeState` → grava `.archive-state.json` a cada 3s (checkpoint de retomada).
- Verificação pós-cópia (`verifyAfterCopy`): recalcula SHA-256 do destino e compara.
- Geração por disco: `buildCatalogHtml` → `catalog.html`; ao final `buildLabelsPdf`
  → `labels.pdf`; relatório dinâmico `build-report - <Project>.json`
  (`electron/buildReportName.cjs`); remove estado ao concluir.

### 4.4 Catálogo e servidor

- `buildCatalogHtml(disc, discIndex, exifMap)` → HTML autossuficiente (CSS + JS inline).
- `startCatalogServer(rootPath)` → HTTP na `127.0.0.1` com porta aleatória.
- `safeResolve(root, rel)` → resolve caminho e impede escape do diretório raiz
  (rejeita `..`, caminhos absolutos).
- `POST /api/delete` → apaga arquivo via catálogo, protegendo `catalog.html`,
  `labels.pdf` e `build-report - <Project>.json` (nome dinâmico).
- `MIME_MAP` → tipo MIME por extensão; default `application/octet-stream`.

### 4.5 Renderer (App.tsx) — funções de fluxo

- `startScan`, `cancelScan`, `loadFilesPage` — controle de scan com paginação (250/página).
- `runBuild` — valida destino/espaço, calcula `outputPath` com auto-sufixo
  (`-01`, `-02`, ...) quando já existe, chama `buildPlan` + `startBuild`.
- `startBuild` — se não há scan concluído, agenda scan e build (`pendingBuildRef`).
- `pauseBuild`, `resumeBuild`, `saveBuildProgress`, `stopBuild` — controle de build.
- `saveProjectAs`, `saveProject`, `openProject`, `openRecentProject`, `newProject`,
  `closeProject`, `maybeConfirmUnsaved` — ciclo de projeto.
- `suggestProjectName` → `Archive-YYYY-MM-DD`.
- `sanitizeProjectName` → remove `\/:*?"<>|`.
- `applyProjectData` / `buildProjectData` → conversão estado ↔ schema v2.
- `toggleRule` → alterna regras; liga/desliga `detectDuplicates` ↔ `duplicateSettings.enabled`.

---

## 5. Estruturas de Dados

### 5.1 Schema de projeto — `src/app/projectSchema.ts`

```ts
type ArchiveProfile = "dvd-4.7" | "dvd-8.5" | "bluray-25" | "bluray-50"
                    | "mdisc-25" | "mdisc-50" | "mdisc-100" | "custom";
type OrganizeBy = "original" | "year" | "year-month" | "year-month-day"
                | "extension" | "custom-extensions" | "category" | "category-year";
type DateSource = "exif" | "creation" | "modified";
type CustomSizeUnit = "GB" | "MB" | "TB";
type DuplicateAction = "skip" | "flag" | "rename-copy";

interface DuplicateSettings {
  enabled: boolean;
  methods: { exactHash: boolean; aHash: boolean; dHash: boolean; pHash: boolean };
  similarityThreshold: number; // 0-100
  action: DuplicateAction;
}
interface ProjectRules {
  neverSplitDay: boolean; detectDuplicates: boolean;
  includeExifInCatalog: boolean; generateCatalog: boolean;
  generateLabels: boolean; verifyAfterCopy: boolean;
}
interface ArchiveProjectV2 {
  schemaVersion: 2;
  projectName: string; sourceFolders: string[]; destFolder: string;
  archiveProfile: ArchiveProfile; customSize: number; customSizeUnit: CustomSizeUnit;
  safetyMargin: number; organizeBy: OrganizeBy; dateSource: DateSource;
  dateSources: DateSource[]; customExtensions: string[];
  rules: ProjectRules; duplicateSettings: DuplicateSettings;
}
```

`DEFAULT_PROJECT` (valores reais): `projectName: "My Archive 2024"`,
`archiveProfile: "bluray-25"`, `customSize: 25`, `customSizeUnit: "GB"`,
`safetyMargin: 5`, `organizeBy: "year-month-day"`, `dateSource: "exif"`,
`dateSources: ["exif", "creation", "modified"]`, `customExtensions: []`.

`validateProject` lança `Error` para versão não suportada ou campos inválidos, e
migra `schemaVersion: 1` via `migrateV1ToV2` (converte `sourceFolder` → `sourceFolders`,
preenche novos campos com defaults).

### 5.2 Engine — `src/engine/types.ts`

```ts
interface FileRecord {
  id: number; name: string; type: string; size: string; sizeBytes: number;
  date: string; createdAt?: string; modifiedAt?: string; path: string;
  category: string; extension: string; sha256?: string;
  dateSourceUsed?: DateSource | null; destPath?: string; imageHash?: ImageHashRecord;
}
interface DiscPlan { id: string; label: string; files: FileRecord[]; totalBytes: number; formattedSize: string; }
interface ArchivePlan {
  profileLabel: string; rawCapacityGb: number; safetyMarginPercent: number;
  effectiveCapacityGb: number; effectiveCapacityBytes: number;
  totalFiles: number; totalBytes: number; formattedTotalSize: string;
  duplicateCount: number; excludedCount?: number; discs: DiscPlan[];
}
interface PlanOptions {
  organizeBy: OrganizeBy; dateSource: DateSource; dateSources?: DateSource[];
  safetyMargin: number; customSize?: number; customSizeUnit?: "GB"|"MB"|"TB";
  neverSplitDay: boolean; customExtensions?: string[]; sourceRoots?: string[];
}
```

### 5.3 Contratos IPC — `src/types/electron.d.ts`

- `ScanFile`, `DuplicateGroupPayload`, `ScanProgressPayload`, `BuildTaskPayload`,
  `BuildProgressPayload`, `BuildPlanPayload`, `BuildPlanDiscInfo`, `BuildPlanResult`,
  `BuildStartOptions`.
- `Window.archiveMaster` tipado com os 29 métodos + 2 eventos.
- Estados: `ScanStatus = started|running|complete|canceled|error`;
  `BuildStatus = idle|running|complete|canceled|error`;
  `ScanPhase = discovering|metadata|hashing|complete`.

### 5.4 Estado do renderer (App.tsx)

`Page = "workspace"|"files"|"search"|"reports"|"settings"`;
`LogEntry { id, level: info|success|warn|error, message, time }`;
`IndexedFile` (similar a `ScanFile`); `BuildStatus = idle|running|complete`.

---

## 6. Regras de Negócio

1. **Capacidade efetiva** — `effectiveCapacity = tamanho × (1 − margem/100)`, margem
   limitada a `[0, 30]`; unidades MB/GB/TB convertidas com base 1024.
2. **Resolução de data** — percorre `dateSources` na ordem de prioridade do usuário;
   primeiro valor presente vence; registro em `dateSourceUsed`.
3. **Nunca dividir o dia** (`neverSplitDay`) — em organização por data, o disco é
   fechado antes se o dia inteiro não couber junto.
4. **Extensões personalizadas** (`custom-extensions`) — apenas arquivos cuja extensão
   está em `customExtensions` entram no plano; os demais contam em `excludedCount`.
5. **Arquivo maior que a capacidade** — vai sozinho para um disco dedicado.
6. **Deduplicação exata** (scan, main) — mesmo `sizeBytes|sha256` → grupo; mantém o
   primeiro (`kept`), remove os demais. Só calcula SHA-256 quando o tamanho se repete
   (`sizeCounts`).
7. **Deduplicação perceptual** (scan, main) — para imagens com hash: similaridade
   `pairBest ≥ 95%` (Hamming) agrupa; apenas quando `imageHashMethods` informado.
8. **`deduplicateFiles` (engine)** — grupos por chave estrita `size|ext|createdAt|modifiedAt`
   (ou `sha256:` quando `useHash`); par é duplicata se tamanho+extensão iguais e
   datas iguais; se só uma data coincide, exige nome (sem extensão) igual; com hashes,
   exige hash igual e ao menos uma data coincidente.
9. **`deduplicateFilesV2` (engine)** — hash exato primeiro; depois similaridade
   perceptual por imagem com Union-Find e limiar `similarityThreshold` (default 95).
   `selectKeeper` prioriza: quem tem hash → mais antigo → mais antigo modificado →
   caminho mais curto.
10. **Auto-nome de pasta de saída** — `Archive-YYYY-MM-DD` (projeto novo); se a pasta
    destino já existe e não é resumível, tenta `-01`, `-02`, ... (`fs:buildTargetStatus`).
11. **Retomada de build** — se existe `.archive-state.json` válido com o mesmo
    `outputPath`, o build continua pulando arquivos já copiados (`copied`).
12. **Verificação pós-cópia** — opcional; compara SHA-256 do destino com o da origem.
13. **Proteção do catálogo** — o servidor rejeita exclusão de `catalog.html`,
    `labels.pdf`, `build-report - <Project>.json` e qualquer caminho fora da raiz.
14. **Espaço em disco** — `disk:checkSpace` usa PowerShell (`Get-Volume`/`Get-PSDrive`);
    o renderer bloqueia o build se `availableBytes < totalBytes` do plano.

---

## 7. Extensões Suportadas

Fonte única: `electron/extensions.json` — **131 extensões em 10 categorias**
(compartilhado entre `extensions.cjs` e `extensions.ts`).

| Categoria (key) | Label | # | Extensões |
|---|---|---|---|
| `text` | Text | 11 | txt, doc, docx, rtf, pdf, odt, md, csv, json, xml, yaml |
| `sheets` | Spreadsheets | 4 | xls, xlsx, ods, tsv |
| `presentations` | Presentations | 3 | ppt, pptx, odp |
| `images` | Images | 17 | jpg, jpeg, png, gif, webp, bmp, tiff, tif, heic, heif, jfif, ico, avif, svg, psd, ai, eps |
| `raw` | RAW | 19 | cr2, cr3, nef, arw, raf, rw2, orf, sr2, srw, pef, kdc, mos, rwl, 3fr, erf, mef, mrw, x3f, dng |
| `videos` | Videos | 21 | mp4, mov, avi, mkv, m4v, mts, m2ts, 3gp, 3g2, wmv, mpg, mpeg, mxf, flv, f4v, webm, ts, hevc, h265, h264, ogv |
| `audio` | Audio | 12 | mp3, wav, flac, aac, ogg, wma, m4a, opus, amr, aiff, midi, mid |
| `archives` | Archives | 12 | zip, rar, 7z, tar, gz, bz2, xz, iso, cab, dmg, arj, lzma |
| `executables` | Executables | 13 | exe, msi, bat, cmd, ps1, sh, appimage, apk, jar, com, scr, cpl, bin |
| `other` | Other | 19 | html, htm, css, js, php, asp, aspx, dll, ini, cfg, log, ttf, otf, woff, woff2, eot, tmp, bak, dat |

Mapeamentos derivados:

- **Categoria legada** (`getCategory`): text→Documents, sheets→Sheets,
  presentations→Presentations, images→Photos, raw→RAW, videos→Videos,
  audio→Audio, archives→Archives, executables→Executables, other→Other.
- **Tipo** (`getFileType`): images/raw→`image`, videos→`video`, audio→`audio`,
  sheets→`sheet`, presentations→`doc`, archives→`archive`, executables→`executable`,
  text→`pdf` (se pdf) senão `doc`, default→`file`.
- `isImageExtension` → `images` ou `raw`.
- Extensão é normalizada (minúscula, sem ponto inicial) antes do lookup.

---

## 8. Fluxo de Execução Real

### 8.1 Scan (`scan:start`)

```
valida paths → cria scanId → envia 'started'
   ↓
pilha DFS: readdir → recursão em diretórios
   por arquivo: stat → resolveDate → monta ScanFile
   progresso a cada 500 arquivos; flush do índice a cada 2000 (arquivo em %TEMP%)
   ↓
fase 'hashing': SHA-256 (só p/ tamanhos repetidos) + hashes de imagem (se pedidos)
   ↓
detecção de duplicatas: similaridade perceptual ≥ 95 → grupos 'similar'
                      ; sizeBytes|sha256 iguais        → grupos 'exact'
   ↓
flush final → 'scan:progress' { status: 'complete', files[:1000], duplicateGroups }
```

### 8.2 Plano (`plan:build`)

```
scanId → carrega índice (memória ou arquivo)
  ↓
exclui arquivos removidos de grupos de duplicata (removedPaths)
  ↓
planEngine.buildArchivePlan({ files, profileKey, profileSizeGb, options, duplicateCount })
  ↓
armazena plano em planDatabases[planId] → retorna resumo + previewTree
```

### 8.3 Build (`build:start`)

```
valida outputPath → tenta ler .archive-state.json (retomada) ou usa planDatabases[planId]
  ↓
verifica acessibilidade de todos os arquivos do plano (faltantes ⇒ erro)
  ↓
inicia timers: estado a cada 3s; progresso a cada 500ms (se arquivo corrente)
  ↓
para cada disco: cria pasta → runPool(copyOne, parallelCopies||4)
  copyOne: pausa/cancelamento → destino existe? pula → copia atômica (.part)
           → verifyAfterCopy? sha256 → registra em copied/errors
  ↓
generateCatalog? → buildCatalogHtml → catalog.html por disco
  ↓
generateLabels? → buildLabelsPdf → labels.pdf
  ↓
build-report - <Project>.json → remove .archive-state.json → 'build:progress' complete/error
```

### 8.4 Renderer → Main (orquestração real)

1. `startScan` → `scan:start`; eventos `scan:progress` atualizam UI;
   ao completar, se `pendingBuildRef`, agenda `runBuild`.
2. `runBuild` → `buildPlan` (resumo + preview) → verifica espaço → `startBuild`.
3. `onBuildProgress` atualiza %/disco/arquivo/ETA/erros; "complete" grava logs e
   (se `autoOpenReports`) abre catálogo via `openCatalog`.
4. `ReportsPage` lista o relatório dinâmico `build-report - <Project>.json`, `labels.pdf` e `catalog.html` de cada disco;
   catálogo abre via servidor HTTP (`openCatalog`), demais via `openPath`.

---

## 9. `catalog.html` (Catálogo por Disco)

Gerado por `buildCatalogHtml(disc, discIndex, exifMap)` e escrito como
`<outputPath>/<DISC_label>/catalog.html`.

Características reais do arquivo gerado:

- **Cabeçalho**: título = `disc.label`, meta "Disc N · X files · formattedSize".
- **Stats**: Files, Types, Categories.
- **Toolbar**: busca por nome (case-insensitive) + botão "Delete Selected (N)".
- **Filtros**: grupos por Type e Category (botões `data-filter`), com "All".
- **Grade**: `.file-card` por arquivo com:
  - preview de imagem (img com `loading="lazy"`, `onerror` esconde) ou placeholder `TYPE`;
  - checkbox e botão Delete;
  - nome, `size · date · category` e (se habilitado) linha de EXIF em destaque.
- **Lightbox**: clicar na imagem abre visualização ampliada (fecha com clique/Esc).
- **Toast** para feedback de exclusão.
- **API de exclusão**: `POST /api/delete` (JSON `{ path }`) disponível somente quando
  aberto via HTTP (servidor do ArchiveMaster); em `file://` mostra aviso.
- **Proteção**: o servidor recusa exclusão de arquivos protegidos e fora da raiz.
- **Segurança de saída**: todo texto interpolado passa por `escapeHtml`.

Servidor: `startCatalogServer` liga em `127.0.0.1:<porta-aleatória>`; serve arquivos
estáticos com MIME por extensão e `Cache-Control: no-store`.

---

## 10. Sistema de Projeto e Retomada

### 10.1 Arquivos de estado

| Arquivo | Onde | Propósito |
|---|---|---|
| `project.archivemaster.json` | escolhido pelo usuário | Projeto salvo (schema v2) |
| `<userData>/settings.json` | `app.getPath('userData')` | Tema, idioma, `recentProjects` (10 máx.) |
| `<userData>/archivemaster.log` | `app.getPath('userData')` | Log de execução do main |
| `%TEMP%/archivemaster-scan-<scanId>.json` | `app.getPath('temp')` | Índice de scan para paginação |
| `<output>/.archive-state.json` | pasta de destino | Checkpoint de build (retomada) |
| `<output>/build-report - <Project>.json` | pasta de destino | Relatório final do build (nome dinâmico via `buildReportName.cjs`) |
| `<output>/verification - <Project>.json` | pasta de destino | Relatório de verificação (14.8), protegido, gerado pelos modos Structure/Full Integrity |
| `<output>/labels.pdf` | pasta de destino | Etiquetas PDF |
| `<output>/<DISC>/catalog.html` | pasta de destino | Catálogo HTML por disco |

### 10.2 Persistência de projeto

- Salvar: `project:writeFile` (cria diretórios e grava JSON).
- Abrir: `project:readFile` → `JSON.parse` → `validateProject` (migra v1→v2) →
  `applyProjectData`.
- Dirty tracking: compara snapshot do estado atual com `lastSavedSnapshotRef`;
  `suppressDirtyRef` evita sujar ao carregar/abrir.
- Recentes: `settings:write` com `{ recentProjects }`; carregados no boot.

### 10.3 Retomada de build

- `build:start` com `forceFresh: false`: lê `.archive-state.json`; se `plan` e
  `outputPath` coincidirem, continua com `copied` já marcado (`resumed: true`).
- Checkpoint escrito a cada 3s; removido ao concluir com sucesso.
- `fs:buildTargetStatus`: `isResumable = existe .archive-state.json`;
  `isCompleted = existe algum `build-report - *.json` (prefixo dinâmico) && !existe estado`.
- Auto-sufixo de pasta: `runBuild` consulta `buildTargetStatus` e incrementa
  `-01`, `-02`, ... até encontrar pasta livre.
- `build:saveProgress` grava um marcador `{ buildId, paused: true }` (estado de pausa
  manual solicitado pela UI).

---

## 11. Pontos Fracos e Melhorias Possíveis

Análise crítica baseada no código real:

1. **Duplicação de lógica de plano/extensões** — `electron/plan.cjs` vs `src/engine/plan.ts`
   e `extensions.cjs` vs `extensions.ts` são portas manuais que podem divergir
   (ex.: `plan.ts` não possui `buildDestinationPath` para `custom-extensions` com
   multi-nível, e `rawCapacityGb`/`effectiveBytes` no caso TB são calculados de forma
   diferente). Risco de comportamento inconsistente entre preview (renderer) e build (main).
2. **`tsconfig.json` exclui `src/engine/build.ts`** — `computeBuildEta` não é verificado
   por `tsc`; módulo é mantido apenas como utilidade documental.
3. **Memória no scan** — `Promise.allSettled` lança todas as promises de hashing de
   uma vez; em conjuntos enormes pode pressionar a memória (ainda que o índice seja
   paginado).
4. **`imageHashes.ts` vs `computeImageHash` do main** — implementação duplicada do
   hashing perceptual (uma em TS com sharp, outra em CJS no main); manter uma única
   fonte reduziria drift.
5. **Servidor HTTP expõe exclusão** — `POST /api/delete` está protegido por `safeResolve`
   e lista de arquivos protegidos, mas depende de o servidor estar ligado; recomenda-se
   documentar o comportamento de segurança no readme.
6. **UI Settings (14.6/14.7)** - Settings auditado: Default Source/Destination Folder persistidos e aplicados somente a novos projetos; Parallel Copy Threads funcional (parallelCopies no pool de copia, 1-16); Auto-open Reports persistido; placebos Archive Database / Auto-backup Database REMOVIDOS; Hash Algorithm fixo SHA-256 (padrao estrutural).
7. **`BUILD_STEPS` é indicativo** — o mapa `BUILD_STEP_MAP` só conhece
   "Copying files", "Generating catalog", "Generating labels"; os demais passos são
   apenas visuais.
8. **`neverSplitDay`** — a verificação de "dia não divide" usa o primeiro dia da lista
   (`sorted.filter` recomputado por arquivo) → O(n²) em datasets grandes.
9. **Hash condicional** — SHA-256 só é calculado quando o tamanho se repete; builds com
   `verifyAfterCopy` para arquivos únicos não têm hash de origem (verificação fica
   sem comparação).
10. **Testes cobrem apenas a engine** — não há testes para `main.cjs`/IPC/schema.
11. **`excludedCount`/`duplicateCount`** — são informativos; a exclusão de duplicatas
    ocorre no plano (main) e a de extensões no filtro, sem feedback detalhado na UI
    de quantos arquivos foram excluídos por motivo.
12. **Internacionalização parcial** — `t(language, key)` é usado apenas em alguns
    pontos (permission dialog); a maioria dos rótulos está hardcoded em inglês.

---

## 12. Conclusão Técnica

O ArchiveMaster é uma aplicação Electron bem estruturada para o fluxo
**organizar → planejar → copiar → verificar → relatar** arquivos em mídia de
armazenamento de longo prazo. O processo main concentra toda a operação pesada
(scan com paginação, hashing exato/perceptual, cópia paralela atômica com retomada,
geração de catálogo HTML, labels PDF e servidor HTTP local), enquanto o renderer
orquestra a experiência por meio de uma ponte IPC estrita e tipada.

Os pontos mais fortes observados no código:

- **Resiliência do build**: retomada via `.archive-state.json`, cópia atômica,
  verificação SHA-256 opcional, pausa/cancelamento limpos e relatório de erros.
- **Escalabilidade do scan**: índice em arquivo temporário + paginação no renderer
  (evita travar a UI em coleções grandes).
- **Dedução de duplicatas**: combina hash exato com similaridade perceptual
  (aHash/dHash/pHash) e organização por prioridade de datas.
- **Configuração rica**: perfis de mídia, margem de segurança, 8 modos de organização,
  extensões personalizadas, unidades MB/GB/TB e regras individuais.
- **Segurança de IPC**: renderer sem acesso a Node (`sandbox`, `contextIsolation`),
  validação de caminhos no servidor de catálogo.

As melhorias prioritárias (conforme §11) são de **consolidação** (eliminar a duplicação
entre os motores CJS/TS) e **completude de UI/estado** (persistir toggles de settings e
ligar campos avançados). A arquitetura geral, no entanto, está sólida e pronta para
evolução incremental.
