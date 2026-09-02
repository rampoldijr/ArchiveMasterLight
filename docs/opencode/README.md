# OpenCode Handoff

**Document:** README.md
**Status:** CURRENT

Este pacote documenta o ArchiveMaster para continuidade de desenvolvimento com OpenCode.

## Comece por aqui (canonical docs)

1. Leia `PROJECT_MEMORY.md` para entender o projeto, arquitetura e invariantes.
2. Leia `SYSTEM_INDEX.md` para localizar todos os subsistemas.
3. Leia `CURRENT_STATE.md` para saber o que funciona AGORA.
4. Leia `DEVELOPMENT_RULES.md` para as regras obrigatorias de desenvolvimento.
5. Leia `CHANGELOG.md` para o historico de implementacoes.

## Documentos tecnicos de apoio

6. Leia `architecture.md` para entender o desenho do sistema.
7. Leia `ipc-contracts.md` para contratos entre UI e Electron.
8. Leia `development-workflow.md` para setup, comandos e rotina de trabalho.
9. Leia `change-playbook.md` para padrões de alteração e validação.
10. Leia `release-and-versioning.md` para empacotar instalador Windows.
11. Leia `TECNICAL.md` para documentação técnica detalhada.
12. Leia `AUDIT.md` para auditoria histórica do código (stalked, veja CURRENT_STATE.md).

## Historico

13. Leia `improvements-55-status.md` para a lista histórica das 55 melhorias.

## Escopo atual do produto

- App desktop Electron + React para organizar arquivos em estruturas por disco.
- Suporte a múltiplas pastas de origem.
- Planejamento de discos com margem de segurança.
- Build com cópia, verificação por hash, catálogo HTML e labels PDF.
- Detecção de duplicatas exatas e similares por hash de imagem.
- Persistência de projeto e configurações do app.

## Arquivos-chave do código

- `src/app/App.tsx`: UI principal e orquestração de fluxos.
- `src/app/projectSchema.ts`: schema v2, defaults e validação/migração.
- `src/types/electron.d.ts`: contratos tipados para `window.archiveMaster`.
- `electron/preload.cjs`: bridge segura para IPC.
- `electron/main.cjs`: handlers IPC, scan, build, relatórios, settings.
- `src/engine/*`: plano de arquivamento, deduplicação e utilitários.

## Decisões importantes

- Lógica de arquivo pesado fica no processo main do Electron.
- Renderer não acessa FS diretamente; usa IPC estrito.
- Scans grandes usam arquivo temporário em `%TEMP%` para paginação.
- Deduplicação similar usa limiar percentual (default 95).

## Checklist de continuidade rápida

- Confirmar estado atual com `npm run typecheck`, `npm run lint`, `npm run test`.
- Validar fluxo desktop com `npm run dev:desktop`.
- Para release: `npm run dist:win`.
