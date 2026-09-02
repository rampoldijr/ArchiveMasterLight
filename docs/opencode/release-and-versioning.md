# Release e Versionamento

**Document:** release-and-versioning.md
**Status:** CANONICAL
**Canonical For:** Release and versioning process
**Last Verified:** 2026-08-25 (release 2.3.0)

## Fonte de versao

- Arquivo: `package.json`
- Campo: `version`
- Versao atual: **2.3.0**

## Identidade do aplicativo

- **Product name:** ArchiveMaster (`package.json → productName`)
- **App ID:** `com.archivemaster.app`
- **Canal de distribuicao:** Instalador Windows ARM64 via NSIS
- **Entry point:** `electron/main.cjs`

## Comandos de release

1. `npm run typecheck` — verifica TypeScript
2. `npm run lint` — verifica ESLint (max-warnings 0)
3. `npx vitest run` — executa todos os testes (522 atualmente)
4. `npm run build:web` — build Vite do renderer
5. `npm run dist:win` — build web + electron-builder NSIS ARM64 + signing

## Distribuicao

- **Target:** Windows ARM64 apenas (`package.json → build.win.target`)
- **Instalador:** NSIS (oneClick: false, instalacao customizada)
- **Output:** `release/` com `ArchiveMaster Setup X.Y.Z.exe`
- **Signing:** `scripts/sign-release.ps1` (PowerShell)

## Checklist pre-release

- Versao atualizada em `package.json`
- Fluxos de scan e build testados manualmente
- Labels/catalogo gerando sem erro
- Testes automatizados verdes (`npx vitest run`)
- Sem erros de lint/typecheck
- BUILD UI invariants pass (`node scripts/check-build-ui.cjs`)
- Documentation checks pass (`node scripts/check-documentation.cjs`)

## Checklist pos-release

- Validar instalacao em maquina limpa Windows ARM64
- Validar permissao de leitura/escrita em pastas reais
- Validar abertura de projetos salvos de versao anterior
- Verificar que o instalador exibe a versao correta no nome do arquivo

## Regra de identificacao de build

Todo instalador de teste/lancamento deve ter um identificador de versao nao ambiguo
no nome do arquivo do aplicativo/pacote para que a build mais recente possa ser
claramente identificada. O formato do electron-builder (`ArchiveMaster Setup X.Y.Z.exe`)
ja atende este requisito — a versao deve ser incrementada em `package.json` antes
de cada release.

## Historico

- 2.3.0: Release minor - Verify Archive / Archive Health Check (Structure + Full SHA-256, relatorios protegidos), Catalog Viewer paridade + lazy thumbnails + selecao Windows, lifecycle/report/settings closure das rodadas 14.6-14.8, suite de regressao permanente (722 testes + E2E).

- 2.2.2: Release patch — runtime version display, package-lock metadata sync, Windows code-signing pipeline correction (signed installer).
- 2.2.1: Release patch — UI/UX modernization (11.0.2), BUILD-before-scan continuation + AlertDialogOverlay fix (11.0.4), multi-disc build execution fix (11.0.5).
- 2.0.0: Versao atual. Schema v2, multipasta, Files 06.1-R2, BUILD UI recovery, Pause/Save/Resume UI, documentacao canonica.
