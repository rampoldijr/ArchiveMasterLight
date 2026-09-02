# Arquitetura do Sistema

**Document:** architecture.md
**Status:** REVIEW — References pre-06.1-R2 architecture. Files model is outdated.
**Note:** For current architecture, see PROJECT_MEMORY.md and SYSTEM_INDEX.md.

## Visao geral

ArchiveMaster e um aplicativo desktop para organizar acervos grandes em estruturas prontas para midias oticas ou armazenamento de longo prazo.

Arquitetura em 3 camadas:

1. Renderer (React + Vite): UI, estado de projeto e acionamento de operacoes.
2. Bridge (preload): exposicao controlada de APIs para o renderer.
3. Main (Electron): IO de disco, scan, hash, build e geracao de artefatos.

## Fluxo principal

1. Usuario configura projeto (origens, destino, perfil, regras).
2. Renderer chama `startScan` via bridge.
3. Main varre diretorios, calcula metadados/hashes e emite progresso.
4. Renderer monta plano com engine (`buildArchivePlan`).
5. Renderer chama `startBuild` com plano e opcoes.
6. Main copia arquivos, verifica hash, gera catalogo/labels e report final.

## Modulos e responsabilidades

### UI

- `src/app/App.tsx`
- Responsavel por:
  - Paginas (Workspace, Files, Search, Reports, Settings).
  - Estado de scan/build.
  - CRUD de projeto (novo, abrir, salvar, salvar como).
  - Acionamento de scan/build e escuta de eventos de progresso.

### Schema e validacao

- `src/app/projectSchema.ts`
- Responsavel por:
  - Schema v2 (`ArchiveProjectV2`).
  - Defaults do projeto.
  - Validacao de arquivo de projeto.
  - Migracao de schema v1 para v2.

### Engine (renderer-safe)

- `src/engine/plan.ts`: distribuicao de arquivos por discos.
- `src/engine/classify.ts`: classificacao por extensao/categoria.
- `src/engine/format.ts`: utilitarios de tamanho/capacidade.
- `src/engine/deduplicate.ts`: deduplicacao legada.
- `src/engine/deduplicateV2.ts`: deduplicacao v2 (exata + similaridade).
- `src/engine/imageHashes.ts`: hash de imagem (aHash/dHash/pHash, Node).
- `src/engine/imageHashesBrowser.ts`: similaridade de hash no browser.

### Electron main

- `electron/main.cjs`
- Responsavel por:
  - Dialogs de arquivo/pasta.
  - Leitura/escrita de projeto e settings.
  - Validacao de permissao de diretorio.
  - Scan multipasta com hash e agrupamento de duplicatas.
  - Build com pausa/retomada/cancelamento.
  - Catalogo HTML por disco, labels PDF e report JSON.

### Bridge IPC

- `electron/preload.cjs`
- Exposicao de `window.archiveMaster` com superficie minima necessaria.

### Tipagem da bridge

- `src/types/electron.d.ts`
- Contratos TS para payloads e callbacks de scan/build.

## Persistencia

- Projeto: arquivo `*.archivemaster.json` salvo pelo usuario.
- Settings: `%APPDATA%/ArchiveMaster/settings.json` (via `app.getPath('userData')`).
- Scan temporario: `%TEMP%/archivemaster-scan-<scanId>.json`.
- Estado de build salvo: caminho definido por `statePath` (ou fallback em userData).

## Artefatos de build

Dentro da pasta de destino escolhida:

- `DISC_001`, `DISC_002`, ... com arquivos organizados.
- `catalog.html` em cada disco (se habilitado).
- `labels.pdf` na raiz do output (se habilitado).
- `build-report - <Project>.json` (nome dinâmico, protegido) com resumo do processamento.

## Observacoes importantes

- O calculo de hash em scan usa processamento concorrente; para acervos muito grandes pode consumir RAM/CPU.
- A paginacao de arquivos escaneados evita manter tudo no estado React.
- O renderer monta plano com todos os arquivos indexados e configuracao vigente.
