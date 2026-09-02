# ArchiveMaster - Lista Completa de 55 Melhorias (Status de Implantacao)

**Document:** improvements-55-status.md
**Status:** HISTORICAL — Roadmap from 2026-07-21
**Note:** Many items have advanced since this document. Consult CURRENT_STATE.md for latest status.

Data de referencia: 2026-07-21
Objetivo: registrar todos os 55 itens discutidos, com detalhes e status atual para continuidade no OpenCode.

Legenda de status:
- Implementado: funcional no codigo atual.
- Parcial: existe base implementada, mas falta fechar fluxo completo.
- Pendente: ainda nao implantado de forma funcional.

## 1) Evolucao do schema de projeto para v2
- O que e: atualizar o formato do projeto para suportar novos recursos.
- Status: Implementado.
- Detalhe: schemaVersion 2 ativo com validacao no carregamento.

## 2) Trocar sourceFolder unico por sourceFolders
- O que e: permitir multiplas pastas de origem no mesmo projeto.
- Status: Implementado.
- Detalhe: UI e scan usam lista de caminhos.

## 3) Remover detectDuplicates de rules
- O que e: retirar duplicatas de rules genericas.
- Status: Implementado.
- Detalhe: controle movido para duplicateSettings.

## 4) Criar duplicateSettings.enabled
- O que e: chave liga/desliga deduplicacao.
- Status: Implementado.
- Detalhe: configuracao presente no schema e consumida no fluxo.

## 5) Criar duplicateSettings.methods.exactHash
- O que e: habilitar metodo de duplicata exata por hash.
- Status: Implementado.
- Detalhe: hash SHA-256 usado no scan/build.

## 6) Criar duplicateSettings.methods.aHash
- O que e: habilitar hash perceptual aHash.
- Status: Implementado.
- Detalhe: metodo exposto e calculado para imagens.

## 7) Criar duplicateSettings.methods.dHash
- O que e: habilitar hash perceptual dHash.
- Status: Implementado.
- Detalhe: metodo exposto e calculado para imagens.

## 8) Criar duplicateSettings.methods.pHash
- O que e: habilitar hash perceptual pHash.
- Status: Implementado.
- Detalhe: metodo exposto e calculado para imagens.

## 9) Criar duplicateSettings.similarityThreshold
- O que e: limiar 0-100 para similaridade.
- Status: Implementado.
- Detalhe: campo existe e validado no schema.

## 10) Criar duplicateSettings.action
- O que e: acao para duplicatas (skip, flag, rename-copy).
- Status: Parcial.
- Detalhe: enum e persistencia existem; aplicacao completa por acao ainda incompleta no build.

## 11) Adicionar customSizeUnit GB/MB
- O que e: escolher unidade GB, MB ou TB para tamanho custom.
- Status: Implementado.
- Detalhe: suporta MB, GB e TB no schema e no motor de planejamento (renderer e main).

## 12) Bump do schemaVersion para 2
- O que e: atualizar versao do esquema.
- Status: Implementado.
- Detalhe: validacao exige v2 e migra v1.

## 13) Migrar projetos v1 para v2
- O que e: compatibilidade com projetos antigos.
- Status: Implementado.
- Detalhe: sourceFolder antigo e convertido para sourceFolders.

## 14) Preload: suporte a scan multipasta
- O que e: bridge do renderer para iniciar scan com array.
- Status: Implementado.
- Detalhe: startScan(paths, options) no preload.

## 15) Preload: scanDirectoryReadOnly para destino
- O que e: endpoint dedicado para varredura read-only do destino.
- Status: Pendente.
- Detalhe: nao ha metodo dedicado com esse nome/contrato.

## 16) Preload: loadImageThumbnail(path)
- O que e: API dedicada para miniatura de imagem.
- Status: Pendente.
- Detalhe: thumbnails aparecem no catalogo, mas sem endpoint IPC dedicado.

## 17) Main: scan handler aceitar paths[]
- O que e: varredura de multiplas origens no processo main.
- Status: Implementado.
- Detalhe: handler scan:start recebe lista de paths.

## 18) Main: destination scan read-only
- O que e: scan especifico da pasta destino para comparacoes.
- Status: Pendente.
- Detalhe: nao existe handler dedicado para esse fluxo.

## 19) Main: perceptual hash de imagem
- O que e: calcular aHash/dHash/pHash no scan.
- Status: Implementado.
- Detalhe: calculo no main com sharp e DCT para pHash.

## 20) Main: pause/resume do build
- O que e: pausar e retomar processamento de copia.
- Status: Implementado.
- Detalhe: build:pause e build:resume ativos.

## 21) Main: auto-save periodico de estado (.archivestate)
- O que e: checkpoint automatico durante build.
- Status: Implementado.
- Detalhe: build grava .archive-state.json a cada 3s durante a copia (setInterval) e ao cancelar/falhar.

## 22) Main: save-build-state manual via IPC
- O que e: salvar estado por acao do usuario.
- Status: Implementado.
- Detalhe: build:saveProgress grava arquivo de estado.

## 23) Main: continue-build lendo estado e pulando copiados
- O que e: retomada inteligente de build interrompido.
- Status: Implementado.
- Detalhe: build:start le .archive-state.json, retoma do plano salvo e pula arquivos ja copiados (destino existe). Copia paralela com pool (options.parallelCopies).

## 24) Engine deduplicate: estender para hashes perceptuais
- O que e: deduplicacao com similaridade de imagem.
- Status: Implementado.
- Detalhe: deduplicateV2 combina exato + similar.

## 25) Criar computeImageHashes(path)
- O que e: funcao de hashes de imagem.
- Status: Implementado.
- Detalhe: presente no motor de hashes de imagem.

## 26) Adicionar hammingDistance(a,b)
- O que e: distancia binaria para comparar hashes.
- Status: Implementado.
- Detalhe: utilitario presente em modulos de hash.

## 27) Adicionar merge transitive groups
- O que e: mesclar grupos similares transitivos.
- Status: Parcial.
- Detalhe: agrupamento similar existe, mas merge transitivo completo ainda pode falhar em cenarios encadeados.

## 28) App state: sourceFolder -> sourceFolders
- O que e: estado de UI com varias origens.
- Status: Implementado.
- Detalhe: estado e formularios atualizados.

## 29) UI lista de pastas origem (+) e (x)
- O que e: adicionar/remover entradas de origem.
- Status: Implementado.
- Detalhe: controles presentes na tela Workspace.

## 30) Progresso de scan por fases
- O que e: fases discovering, metadata, hashing, complete.
- Status: Parcial.
- Detalhe: discovering/hashing/complete presentes; metadata nao aparece de forma consistente.

## 31) Modal de build com pause/resume/save/cancel/progresso
- O que e: controle operacional do build em tempo real.
- Status: Implementado.
- Detalhe: comandos e UI de controle ativos.

## 32) Confirmacao ao fechar janela
- O que e: proteger contra perda de alteracoes.
- Status: Parcial.
- Detalhe: confirmacao de saida no fluxo principal existe; cobertura total de todos os gatilhos de fechamento pode melhorar.

## 33) Nova pagina duplicates na navegacao
- O que e: area dedicada para revisar duplicatas.
- Status: Parcial.
- Detalhe: estrutura de duplicatas existe; pagina dedicada completa nao esta totalmente consolidada.

## 34) Botao Build dispara scan se necessario
- O que e: automacao de pre-condicao de build.
- Status: Implementado.
- Detalhe: build inicia scan quando indexacao ainda nao esta pronta.

## 35) Auto-save de projeto durante build
- O que e: salvar projeto automaticamente enquanto build roda.
- Status: Parcial.
- Detalhe: salvar manual e save state existem; auto-save continuo de projeto precisa consolidacao.

## 36) Duplicates page: mostrar grupos duplicados/similares
- O que e: visualizacao de clusters para decisao.
- Status: Parcial.
- Detalhe: dados de grupos chegam do scan; UX completa de revisao ainda incompleta.

## 37) Duplicates page: selecionar arquivo a manter por grupo
- O que e: decisao manual por grupo.
- Status: Pendente.
- Detalhe: mecanismo robusto de escolha por grupo ainda nao fechado ponta a ponta.

## 38) Bulk action: keep newest
- O que e: acao em lote por data mais recente.
- Status: Pendente.
- Detalhe: nao encontrado fluxo completo aplicando essa politica em lote.

## 39) Bulk action: keep oldest
- O que e: acao em lote por data mais antiga.
- Status: Pendente.
- Detalhe: nao encontrado fluxo completo aplicando essa politica em lote.

## 40) Bulk action: keep biggest
- O que e: acao em lote por maior tamanho.
- Status: Pendente.
- Detalhe: nao encontrado fluxo completo aplicando essa politica em lote.

## 41) Bulk action: keep shortest path
- O que e: acao em lote por menor caminho.
- Status: Pendente.
- Detalhe: criterio existe em selecao de keeper tecnica, mas acao de UI em lote nao esta concluida.

## 42) Gerar duplicates-review.html com thumbnails
- O que e: relatorio visual de duplicatas.
- Status: Pendente.
- Detalhe: catalogo por disco existe; relatorio dedicado de duplicatas ainda nao.

## 43) Relatorio de duplicatas com acao de delete
- O que e: interface de limpeza orientada por review.
- Status: Pendente.
- Detalhe: nao implementado como fluxo pronto para uso.

## 44) Settings persistence: settings:read
- O que e: leitura de configuracoes persistidas.
- Status: Implementado.
- Detalhe: handler no main com leitura de settings.json.

## 45) Settings persistence: settings:write
- O que e: escrita/merge de configuracoes persistidas.
- Status: Implementado.
- Detalhe: handler no main com merge de campos.

## 46) Local de settings em APPDATA/userData
- O que e: persistencia no diretorio de dados do app.
- Status: Implementado.
- Detalhe: uso de app.getPath('userData').

## 47) Theme dark/light aplicado no root
- O que e: troca de tema de interface.
- Status: Implementado.
- Detalhe: classe dark aplicada/removida no document root.

## 48) i18n com dicionarios en, pt, es, de, fr
- O que e: base de traducao multilanguage.
- Status: Implementado.
- Detalhe: arquivo de i18n com 5 idiomas ativos.

## 49) Envolver strings da UI com helper de traducao
- O que e: internacionalizar telas integralmente.
- Status: Parcial.
- Detalhe: base de i18n existe, mas cobertura total de strings ainda precisa fechamento.

## 50) Menu File: Save Project As
- O que e: salvar projeto em novo caminho.
- Status: Implementado.
- Detalhe: fluxo de dialogo e escrita funcional.

## 51) Menu File: Recent Projects submenu
- O que e: reabrir projetos recentes com rapidez.
- Status: Implementado.
- Detalhe: leitura/escrita de recentes em settings.

## 52) Menu File: Project Properties modal
- O que e: visualizar/editar propriedades do projeto.
- Status: Parcial.
- Detalhe: gatilho de abertura existe; nivel de completude do modal pode variar.

## 53) Confirmacao em Exit/fechamento
- O que e: confirmar saida com alteracoes pendentes.
- Status: Implementado.
- Detalhe: confirmacao no fluxo de menu e acoes criticas.

## 54) Reports: corrigir thumbnails no catalogo HTML
- O que e: garantir preview correto em catalogos de disco.
- Status: Implementado.
- Detalhe: catalogo atual gera cards com preview de imagem.

## 55) Version bump para 0.1.0
- O que e: atualizar versao para marco de features.
- Status: Pendente.
- Detalhe: versao atual permanece em 0.0.3.

---

## Resumo Executivo
- Implementado: 36 itens
- Parcial: 11 itens
- Pendente: 8 itens

## Prioridade Recomendada (para proxima fase no OpenCode)
1. Fechar retomada completa de build por estado (itens 21 e 23).
2. Fechar pagina de duplicatas com decisao por grupo e acoes em lote (itens 33, 36-41).
3. Gerar duplicates-review.html completo (itens 42 e 43).
4. Fechar internacionalizacao total das strings (item 49).
5. Revisar bump de versao para 0.1.0 apos validacao final (item 55).
