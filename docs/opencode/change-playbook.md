# Playbook de Mudancas

Este guia define como evoluir o projeto sem quebrar fluxos de scan/build.

## 1) Mudancas de schema de projeto

Arquivos:

- `src/app/projectSchema.ts`
- `src/app/App.tsx`

Passos:

1. Atualizar tipos do schema e `DEFAULT_PROJECT`.
2. Atualizar `validateProject` e migracoes de versao antiga.
3. Atualizar UI para novos campos.
4. Validar salvar/abrir projeto no desktop.

Checklist:

- Projeto novo salva e reabre sem perda de dados.
- Projeto antigo migra automaticamente.

## 2) Mudancas de IPC

Arquivos:

- `electron/main.cjs`
- `electron/preload.cjs`
- `src/types/electron.d.ts`
- `src/app/App.tsx`

Passos:

1. Implementar handler no `ipcMain.handle`.
2. Expor metodo no preload.
3. Atualizar tipagem de `window.archiveMaster`.
4. Consumir no renderer.

Checklist:

- Contrato tipado compila.
- Fluxo completo roda em `npm run dev:desktop`.

## 3) Mudancas no scan

Pontos criticos:

- Leitura de diretorios recursiva.
- Hash SHA-256 apenas quando necessario.
- Hash de imagem opcional por metodo.
- Emissao progressiva de eventos.
- Persistencia de pagina em arquivo temporario.

Riscos:

- Consumo alto de memoria ao processar acervos massivos.
- Queda de performance com pHash ligado.

Mitigacoes:

- Manter flush periodico para arquivo temporario.
- Evitar payloads enormes em evento de progresso.
- Tornar paralelismo configuravel se necessario.

## 4) Mudancas no build

Pontos criticos:

- Copia por stream.
- Verificacao de hash opcional.
- Pausa/retomada/cancelamento responsivos.
- Catalogo e labels gerados por disco.

Riscos:

- Retomada parcial inconsistente.
- Custo alto de verify em grandes volumes.

Mitigacoes:

- Persistir estado com granularidade por arquivo no futuro.
- Tratar erros por arquivo sem abortar build inteiro.

## 5) Mudancas em deduplicacao

Arquivos:

- `src/engine/deduplicateV2.ts`
- `src/engine/imageHashes.ts`
- `src/engine/imageHashesBrowser.ts`

Regras:

- Manter algoritmo exato e similar desacoplados.
- Tornar limiar configuravel (ja existe `similarityThreshold`).
- Evitar regressao de false positives.

Testes minimos sugeridos:

- Mesma imagem com pequenas variacoes deve agrupar no limiar esperado.
- Arquivos diferentes nao devem agrupar acima do limiar.
- Duplicatas exatas sempre priorizadas.

## 6) Validacao final de cada PR

1. `npm run typecheck`
2. `npm run lint`
3. `npm run test`
4. Smoke desktop:
   - Criar projeto
   - Scan multipasta
   - Build com catalogo e labels
   - Abrir artefatos gerados
