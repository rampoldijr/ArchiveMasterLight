# Workflow de Desenvolvimento

## Requisitos

- Node.js (LTS) + npm
- Windows (principal alvo de distribuicao)

## Instalacao

1. `npm i`

## Comandos principais

- Dev web: `npm run dev`
- Dev desktop: `npm run dev:desktop`
- Build web: `npm run build:web`
- Build desktop (unpacked): `npm run build:desktop`
- Instalador Windows: `npm run dist:win`

## Qualidade

- Typecheck: `npm run typecheck`
- Lint: `npm run lint`
- Testes: `npm run test`
- Fluxo completo recomendado antes de merge:
  1. `npm run typecheck`
  2. `npm run lint`
  3. `npm run test`

## Estrategia de alteracao segura

1. Ajustar tipos/schema primeiro.
2. Ajustar preload/electron.d.ts em seguida.
3. Ajustar main handlers.
4. Ajustar renderer para novo contrato.
5. Executar quality gates.
6. Validar manualmente no desktop.

## Testes atuais

- Runner: Vitest (`vitest.config.ts`)
- Cobertura principal atual: `src/engine/__tests__`
- Foco existente: plan e deduplicate legada.

## Gaps de testes (prioridade alta)

- Fluxo de scan em `electron/main.cjs` (unit/integration).
- Fluxo de build com pause/resume/cancel.
- Duplicacao similar da v2 (`deduplicateV2.ts`).
- Validacao/migracao de schema com casos invalidos.

## Dicas para debug

- Logs renderer sao espelhados em `renderer-console.log`.
- Em dev, o Electron abre DevTools automaticamente.
- Problemas de permissao de pasta aparecem via `validateDirectory`.

## Convencoes

- UI em TSX, backend desktop em CommonJS.
- Funcoes pesadas de arquivo/hashes no main process.
- Sem acesso direto ao FS no renderer.
