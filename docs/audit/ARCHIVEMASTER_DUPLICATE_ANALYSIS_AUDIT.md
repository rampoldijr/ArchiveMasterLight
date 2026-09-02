\# ARCHIVEMASTER



\## Auditoria Funcional, Correções, Melhorias e Requisitos de Evolução



\*\*Documento destinado à sessão mestre: Projeto – ArchiveMaster\*\*



\---



\# 1. Objetivo desta auditoria



Este documento consolida os problemas identificados durante a utilização do ArchiveMaster, juntamente com propostas de melhoria de funcionalidades, UX/UI, navegação, continuidade de projetos, análise de duplicados, gerenciamento de arquivos, Catalog Viewer, Comparison Workspace, Auto-Save e sistema de idiomas.



As propostas abaixo devem ser tratadas como \*\*requisitos de análise e evolução\*\*, e não como autorização para alterações indiscriminadas no código.



\### Regra fundamental de implementação



Antes de qualquer alteração:



1\. analisar profundamente a arquitetura e o fluxo atual;

2\. identificar como a funcionalidade existente funciona;

3\. verificar quais componentes, serviços, estados, APIs e módulos são afetados;

4\. preservar funcionalidades que já estejam funcionando corretamente;

5\. evitar refatorações grandes ou desnecessárias;

6\. implementar apenas as alterações que façam sentido para o ArchiveMaster;

7\. testar regressões antes de considerar uma alteração concluída;

8\. não substituir uma arquitetura funcional por outra apenas para implementar uma melhoria de UX.



\*\*Princípio central:\*\*



> Melhorar o ArchiveMaster sem quebrar, substituir ou degradar funcionalidades que já funcionam corretamente.



As propostas devem ser avaliadas individualmente. Caso alguma ideia não seja tecnicamente adequada ao fluxo atual do ArchiveMaster, ela deve ser sinalizada antes da implementação e, quando necessário, ajustada para preservar a estabilidade do sistema.



\---



\# 2. Continuidade de projetos já concluídos com novos arquivos



\## 2.1 Objetivo



Permitir que um projeto ArchiveMaster já concluído possa ser posteriormente reaberto e expandido com novos arquivos, sem modificar os DISC\_ anteriormente produzidos.



\### Exemplo



Um projeto foi concluído e produziu:



```text

DISC\_001

DISC\_002

DISC\_003

...

DISC\_012

```



Dias ou semanas depois, o usuário possui novas pastas ou novos arquivos que deseja incorporar ao mesmo projeto.



O usuário deve poder:



```text

File → Open Project

&#x20;       ↓

Abrir projeto existente

&#x20;       ↓

Adicionar novas Source Folders

&#x20;       ↓

Scan Source

&#x20;       ↓

Identificar somente o conteúdo novo

&#x20;       ↓

Continuar Build Archive

&#x20;       ↓

DISC\_013

DISC\_014

DISC\_015

...

```



O projeto deve ser tratado como uma entidade \*\*contínua\*\*, e não como um novo projeto.



\---



\## 2.2 Identificação automática de projeto previamente concluído



Ao abrir um arquivo `.archive`, o sistema deve ser capaz de identificar:



\* se o projeto já foi iniciado;

\* se o projeto foi interrompido;

\* se o projeto foi concluído;

\* quantos DISC\_ foram produzidos;

\* qual foi o último DISC\_ válido;

\* quais arquivos já foram processados;

\* quais fontes já foram analisadas;

\* qual estado do projeto foi salvo.



\### Exemplo



Se o projeto contém:



```text

DISC\_001

...

DISC\_012

```



o ArchiveMaster deve reconhecer:



```text

Last generated DISC = DISC\_012

Next DISC = DISC\_013

```



Não deve iniciar novamente em `DISC\_001`.



\---



\# 3. Preservação dos DISC\_ existentes



Esta é uma regra crítica.



Ao continuar um projeto, o ArchiveMaster \*\*não deve\*\*:



\* sobrescrever DISC\_ existentes;

\* recriar DISC\_ existentes;

\* reorganizar DISC\_ existentes;

\* renomear DISC\_ existentes;

\* reprocessar arquivos já concluídos;

\* copiar novamente arquivos já processados;

\* alterar desnecessariamente a estrutura anterior.



\### Exemplo



Se existem:



```text

DISC\_001 → intacto

DISC\_002 → intacto

...

DISC\_012 → intacto

```



a continuação deve começar exclusivamente em:



```text

DISC\_013

```



\---



\# 4. Continuação inteligente do projeto



Depois que o usuário adicionar novas Source Folders, o sistema deve executar uma nova análise da origem.



O objetivo não é simplesmente executar novamente todo o processo.



O ArchiveMaster deve:



1\. identificar as novas Source Folders;

2\. identificar arquivos ainda não catalogados;

3\. comparar com o catálogo/estado anterior;

4\. identificar arquivos que já foram processados;

5\. evitar processamento duplicado;

6\. atualizar o catálogo interno;

7\. incorporar os novos arquivos ao projeto;

8\. continuar o Build Archive;

9\. utilizar a próxima numeração disponível de DISC\_.



\### Exemplo



Projeto anterior:



```text

DISC\_001 → DISC\_012

```



Novos arquivos encontrados:



```text

1.250 novos arquivos

```



Resultado:



```text

DISC\_013

DISC\_014

DISC\_015

...

```



\---



\# 5. Regras de consistência entre origem e destino



Antes de continuar um Build, o sistema deve verificar a consistência do projeto.



Deve verificar, sempre que aplicável:



\* existência do destino;

\* acessibilidade do destino;

\* integridade dos DISC\_ existentes;

\* existência dos arquivos/processamentos registrados;

\* estado do catálogo;

\* estado do checkpoint;

\* compatibilidade entre o estado salvo e o conteúdo atual.



Se o estado for consistente, o Build deve continuar normalmente.



\---



\# 6. Alterações na origem



Caso arquivos anteriormente conhecidos tenham sido:



\* removidos;

\* renomeados;

\* movidos;

\* modificados;



o sistema deve \*\*alertar o usuário\*\*, mas não transformar automaticamente essas alterações em motivo para destruir ou reiniciar o projeto.



A regra desejada é:



> Alterações na origem devem ser tratadas como informação de consistência e registradas no projeto, não como motivo automático para perder todo o progresso anterior.



O sistema deve:



\* informar o usuário;

\* registrar a alteração no log;

\* preservar os DISC\_ já existentes;

\* permitir a continuação quando tecnicamente segura;

\* evitar exigir um novo Build completo.



\---



\# 7. Erro atualmente identificado na continuidade de projeto



Durante a auditoria foi identificado o seguinte erro:



```text

ArchiveMaster

Error invoking remote method 'build:start': Error: Cannot resume previous build:

Source files changed since the build checkpoint (Changed: 207 files).

Start a new build after rescanning the source.

```



O problema é particularmente grave para projetos grandes.



Um projeto com dezenas de gigabytes pode levar muitas horas para ser processado. Obrigar o usuário a iniciar novamente todo o processo devido a alterações detectadas na origem elimina grande parte do valor do sistema de checkpoint/continuidade.



\### Comportamento desejado



O sistema deve analisar a diferença encontrada e determinar se ela realmente impede a continuação.



A existência de alterações na origem \*\*não deve automaticamente significar\*\*:



```text

Restart entire build

```



O objetivo é chegar a:



```text

Open Project

&#x20;    ↓

Recover State

&#x20;    ↓

Analyze Changes

&#x20;    ↓

Preserve Completed Work

&#x20;    ↓

Continue From Valid Checkpoint

```



\---



\# 8. Comportamento esperado ao abrir um projeto existente



Ao abrir um projeto existente, o ArchiveMaster deve:



1\. carregar as configurações salvas;

2\. carregar o estado do projeto;

3\. carregar o catálogo;

4\. identificar o último checkpoint válido;

5\. identificar o ponto em que o Build parou;

6\. identificar os DISC\_ já concluídos;

7\. verificar origem;

8\. verificar destino;

9\. verificar consistência;

10\. informar eventuais alterações;

11\. permitir continuar quando possível.



Ao selecionar \*\*Build Archive / Continue Project\*\*, o sistema deve continuar do ponto válido mais avançado possível.



Não deve simplesmente iniciar o processo do zero.



\---



\# 9. Auto-Save durante Build Archive



\## 9.1 Objetivo



Criar salvamento automático periódico do estado do projeto durante o Build Archive.



O objetivo é permitir que o usuário:



\* feche o programa;

\* tenha uma interrupção inesperada;

\* precise reiniciar o computador;

\* pause o trabalho;

\* continue posteriormente;



sem perder o progresso já realizado.



\---



\## 9.2 Configuração



O Auto-Save deve possuir configuração dentro do módulo \*\*Build Archive\*\*.



Intervalos disponíveis:



```text

1 minuto

3 minutos

5 minutos

10 minutos

60 minutos

```



Configuração padrão:



```text

Auto-Save: Enabled

Interval: 3 minutes

```



\---



\## 9.3 O Auto-Save deve salvar



O Auto-Save deve funcionar de forma equivalente ao botão \*\*Save\*\* existente durante o Build.



Deve preservar:



\* configurações do projeto;

\* estado atual do Build;

\* checkpoint;

\* arquivos já processados;

\* DISC\_ já gerados;

\* próxima numeração de DISC\_;

\* ponto exato do processamento;

\* informações necessárias para recuperação.



\---



\# 10. Recuperação automática



Ao abrir novamente o projeto, o ArchiveMaster deve:



1\. carregar o estado salvo;

2\. identificar o último checkpoint;

3\. verificar origem;

4\. verificar destino;

5\. verificar DISC\_ existentes;

6\. identificar arquivos já processados;

7\. determinar o próximo ponto válido;

8\. continuar sem repetir trabalho concluído.



\### Exemplo



Se o último estado válido foi:



```text

DISC\_001

DISC\_002

...

DISC\_012

```



a continuação deve começar em:



```text

DISC\_013

```



e não:



```text

DISC\_001

```



\---



\# 11. Importância do Auto-Save



Esta funcionalidade é considerada \*\*crítica para projetos grandes\*\*.



O ArchiveMaster foi concebido para trabalhar com grandes volumes de dados, potencialmente dezenas ou centenas de gigabytes.



Consequentemente:



> Perder horas de processamento por falta de checkpoint confiável é um problema crítico de produto.



A recuperação precisa ser:



\* confiável;

\* automática;

\* transparente;

\* previsível;

\* segura;

\* compatível com os projetos existentes.



\---



\# 12. Files — padronização da navegação



\## 12.1 Problema



Foi identificado comportamento inconsistente na abertura de arquivos e pastas dentro do menu \*\*Files\*\*.



O comportamento observado varia entre:



\* 1 clique;

\* 2 cliques.



Isso causa confusão e não corresponde ao comportamento esperado de um gerenciador de arquivos Windows.



\---



\## 12.2 Comportamento definitivo desejado



Para o menu \*\*Files\*\*, deve ser adotado:



\### 1 clique



```text

Selecionar item

```



\### 2 cliques



```text

Abrir item

```



Isso deve ser aplicado consistentemente a:



\* arquivos;

\* pastas.



\### Regra



```text

Single Click → Select

Double Click → Open

```



Essa regra deve ser uniforme em todas as áreas do Files.



\---



\# 13. Files — abertura de arquivos com o programa padrão do Windows



\## Problema



Atualmente, ao realizar double-click em determinados arquivos, nada acontece.



O comportamento desejado é equivalente ao Windows Explorer.



\### Exemplo



```text

.pdf  → programa padrão para PDF

.docx → Microsoft Word/editor padrão

.xlsx → Microsoft Excel/editor padrão

.jpg  → visualizador padrão

.png  → visualizador padrão

.txt  → Notepad/editor padrão

```



O ArchiveMaster não deve precisar implementar seu próprio visualizador para cada tipo de arquivo apenas para executar a ação de abertura.



Quando o usuário realizar:



```text

Double Click

```



o sistema deve solicitar ao sistema operacional a abertura do arquivo utilizando o aplicativo padrão associado à extensão.



\---



\# 14. Files — DETAILS



\## 14.1 Problema atual



Ao clicar uma vez em um arquivo ou pasta, o painel \*\*DETAILS\*\* lateral é automaticamente aberto.



Esse comportamento altera o layout da tela e provoca deslocamento da área de arquivos.



As informações atualmente apresentadas incluem:



\* tamanho;

\* tipo;

\* data de criação;

\* data de modificação;

\* demais informações atualmente existentes no DETAILS.



\---



\# 15. Novo comportamento do DETAILS



O painel lateral permanente deve deixar de ser utilizado como comportamento automático de seleção.



O comportamento desejado é:



```text

1 clique

&#x20;   ↓

Item selecionado

&#x20;   ↓

Mouse permanece sobre o item

&#x20;   ↓

DETAILS Note aparece

```



Ao sair do item:



```text

Mouse Leave

&#x20;   ↓

DETAILS Note desaparece

```



O Note deve:



\* não alterar o layout;

\* não abrir painel lateral;

\* não deslocar a lista;

\* não modificar o tamanho da área de conteúdo;

\* mostrar as informações atualmente disponíveis no DETAILS.



\---



\# 16. Search integrado ao Files



\## Objetivo



O Search deve deixar de existir como função isolada no menu lateral e passar a fazer parte do próprio \*\*Files\*\*.



O objetivo é transformar Files em um verdadeiro:



> \*\*File Navigation + Search Workspace\*\*



\---



\## 16.1 Padrões de busca



O sistema deve permitir padrões como:



```text

\*.pdf

\*.doc

\*.xlsx

\*.jpg

relatorio\*.pdf

\*2024\*

```



\---



\## 16.2 Filtros



O usuário deve poder filtrar por:



\* nome;

\* extensão;

\* tipo;

\* data;

\* tamanho.



\---



\## 16.3 Escopo



A busca deve respeitar o contexto atual do Files.



Se o usuário estiver em:



```text

Project Root

```



a busca cobre a raiz/profundidade definida para esse contexto.



Se estiver em:



```text

Project Root\\Photos\\2024

```



a busca deve ocorrer dentro desse contexto.



O escopo deve ser previsível para o usuário e não procurar silenciosamente fora da localização selecionada.



\---



\# 17. Resultados do Search



Os resultados devem aparecer na própria área utilizada para exibir arquivos.



O usuário deve poder executar sobre os resultados as mesmas operações disponíveis no Files:



\* 1 clique → selecionar;

\* 2 cliques → abrir;

\* DETAILS Note;

\* copiar;

\* mover;

\* excluir;

\* renomear;

\* adicionar ao projeto.



O objetivo é que Search não pareça um módulo separado.



Ele deve ser uma extensão natural da navegação Files.



\---



\# 18. Find Duplicates



\## 18.1 Princípio arquitetural importante



\*\*Não criar um novo Duplicate Engine.\*\*



A proposta é \*\*melhorar e expandir o Duplicate Analysis existente\*\*.



O mecanismo atual deve continuar sendo a base tecnológica.



O novo \*\*Find Duplicates\*\* deve ser uma interface/fluxo independente que reutiliza:



\* Duplicate Engine existente;

\* SHA-256;

\* perceptual hash;

\* classificações;

\* Local Intelligence;

\* evidências existentes;

\* lógica de análise existente.



Portanto:



```text

Duplicate Analysis existente

&#x20;          ↓

&#x20;     mesmo Engine

&#x20;          ↓

Find Duplicates

```



O objetivo é evoluir a funcionalidade primordial existente, e não duplicar sua implementação.



\---



\# 19. Find Duplicates — independência do projeto



Criar no menu lateral:



```text

Find Duplicates

```



A funcionalidade deve ser independente do Build Archive.



O usuário poderá utilizá-la:



\### Antes do projeto



Para limpar e organizar a origem.



\### Durante a vida do projeto



Para analisar novas fontes.



\### Depois do projeto



Para manutenção do acervo.



Não deve ser obrigatório existir um projeto ArchiveMaster para utilizar o Find Duplicates.



\---



\# 20. Seleção de pastas



O usuário poderá selecionar:



\* uma pasta;

\* várias pastas;

\* pastas do sistema;

\* pastas utilizadas por projetos;

\* pastas relacionadas ao projeto atual.



A análise deve ser independente do Build Archive.



\---



\# 21. Filtros antes da análise



Esta é uma melhoria importante para desempenho.



Antes de iniciar a análise, o usuário poderá limitar o escopo.



Por exemplo:



```text

Extensão:

☑ JPG

☑ PNG

☐ PDF

☐ DOCX

```



ou:



```text

Tipo:

☑ Images

☐ Documents

☐ Videos

☐ Audio

```



O objetivo é reduzir a quantidade de arquivos processados quando o usuário não precisa analisar todo o conteúdo.



\---



\# 22. Varredura inteligente



O sistema deve preservar a tecnologia existente e expor seus resultados de maneira mais completa.



Deve detectar:



\### Exact Duplicates



Arquivos com hash idêntico.



\### Near / Similar



Arquivos semelhantes através do mecanismo de perceptual hash existente.



\### Possible



Possíveis correspondências identificadas pela combinação de evidências.



\### Name Similarity



Arquivos com nomes semelhantes.



\### Size + Extension



Arquivos com tamanho e extensão iguais, utilizados como evidência adicional.



A classificação existente deve ser preservada.



\---



\# 23. Progresso da análise



Durante a análise, apresentar:



\* barra de progresso;

\* percentual;

\* tempo estimado;

\* arquivos analisados;

\* arquivos restantes;

\* quantidade de duplicados encontrados;

\* grupos encontrados;

\* estado atual da análise.



\---



\# 24. Controles durante Find Duplicates



O usuário deve poder:



```text

Pause

Resume

Cancel

Save Progress

```



\---



\# 25. Checkpoint e continuação do Find Duplicates



Assim como o Build Archive, a análise de duplicados deve possuir mecanismo de checkpoint.



O usuário deve poder:



1\. iniciar análise;

2\. pausar;

3\. salvar;

4\. fechar o programa;

5\. abrir posteriormente;

6\. recuperar a análise;

7\. continuar de onde parou.



O Auto-Save deve permitir recuperar o estado automaticamente.



O objetivo é evitar a necessidade de repetir uma análise de milhares ou milhões de arquivos.



\---



\# 26. Gerenciamento dos duplicados



Após a análise, o usuário poderá:



\* excluir;

\* mover;

\* renomear;

\* abrir;

\* visualizar DETAILS;

\* comparar;

\* revisar grupos.



A abertura deve respeitar a mesma regra do Files:



```text

1 clique → selecionar

2 cliques → abrir

```



O DETAILS deve utilizar o novo comportamento de Note.



\---



\# 27. Comparison dentro do Find Duplicates



O usuário deve poder selecionar um grupo e utilizar a \*\*Comparison Workspace existente\*\*.



Não criar outro mecanismo de comparação.



O Find Duplicates deve reutilizar o Compare/Comparison Workspace já existente.



\---



\# 28. Find Duplicates — filtros avançados



Permitir filtrar resultados por:



\* extensão;

\* tamanho;

\* tipo;

\* data;

\* similaridade visual.



Permitir ordenar por:



\* maior espaço desperdiçado;

\* maior quantidade de duplicados;

\* mais recentes.



\---



\# 29. Relatório do Find Duplicates



Ao finalizar uma análise, apresentar:



\* total de arquivos analisados;

\* total de duplicados;

\* quantidade de grupos;

\* espaço potencialmente recuperável;

\* classificação dos resultados;

\* arquivos envolvidos;

\* ações executadas;

\* histórico/log das ações.



\---



\# 30. Integração com o projeto



O Find Duplicates continua independente, mas pode integrar-se ao ArchiveMaster quando necessário.



O usuário poderá:



\* enviar arquivos selecionados para o projeto atual;

\* utilizar o Find Duplicates antes do Build;

\* limpar a origem antes de criar um projeto;

\* analisar o acervo depois da criação do projeto.



A independência não deve impedir integração.



\---



\# 31. Comparison Workspace — objetivo da melhoria



A Comparison Workspace existente deve ser \*\*melhorada\*\*, não substituída.



A lógica do Duplicate Engine não deve ser modificada como consequência das melhorias de UX.



\---



\# 32. Comparison Workspace — responsividade



A interface deve adaptar-se a:



\* monitores grandes;

\* ultrawide;

\* 4K;

\* monitores menores;

\* janelas redimensionadas.



Implementar layout fluido.



Os elementos devem se reorganizar sem:



\* cortar botões;

\* esconder controles;

\* sobrepor informações;

\* perder metadata;

\* quebrar os painéis de comparação.



Os painéis devem ser ajustáveis quando apropriado.



\---



\# 33. Comparison Workspace — ações principais



Os controles principais devem ser visualmente diferenciados:



```text

KEEP    → verde

DELETE  → vermelho

SKIP    → neutro/cinza

```



Os botões devem possuir:



\* tamanho adequado;

\* ícones;

\* labels claros;

\* espaçamento suficiente;

\* posição consistente.



O objetivo é reduzir erros de decisão.



\---



\# 34. Correção do botão Skip



Atualmente, o botão \*\*Skip\*\* não executa a ação esperada.



Novo comportamento:



```text

Skip

&#x20;↓

Registrar grupo como Skip

&#x20;↓

Não excluir arquivo

&#x20;↓

Não selecionar Keep

&#x20;↓

Avançar para próximo grupo

```



O usuário está apenas dizendo:



> Não quero decidir este grupo agora.



O estado Skip deve ser registrado para a sessão/revisão.



\---



\# 35. Navegação Next / Previous



Adicionar controles visíveis:



```text

← Previous

Next →

```



Devem permanecer acessíveis mesmo em telas menores.



Atalhos:



```text

← = grupo anterior

→ = próximo grupo

```



Isso permitirá revisar grandes quantidades de duplicados com rapidez.



\---



\# 36. Tecla ESC



Adicionar:



```text

ESC → fechar Comparison Workspace

```



O fechamento não deve eliminar progresso.



Não deve haver confirmação desnecessária quando não existir risco de perda de dados.



\---



\# 37. Organização visual da Comparison Workspace



Organizar:



\* imagens;

\* vídeos;

\* textos;

\* metadata;

\* controles;

\* zoom;

\* sincronização;

\* ações.



Os controles de zoom e sync devem ficar agrupados em uma barra superior ou área equivalente.



A interface deve seguir uma linguagem visual moderna baseada em Fluent/Windows 11.



\---



\# 38. Informações da comparação



A interface deve deixar claro:



```text

FILE A

vs.

FILE B

```



Também deve mostrar:



```text

Group 12 of 87

```



Quando aplicável:



```text

Potential space saving: 2.4 GB

```



E:



```text

Similarity: 87%

```



A similaridade perceptual deve possuir representação visual, como uma barra.



\---



\# 39. RECOMMENDED



Quando o Local Intelligence indicar uma recomendação, exibir:



```text

RECOMMENDED

```



com um ícone discreto.



A recomendação deve ser visualmente diferente de:



```text

KEEP

```



\### Regra importante



\*\*RECOMMENDED não significa decisão automática.\*\*



O usuário continua sendo a autoridade final.



\---



\# 40. Duplicate Engine — preservação absoluta



As melhorias de UI/UX não devem modificar a lógica existente.



Devem permanecer:



\* SHA-256 como autoridade para duplicação exata;

\* perceptual hash;

\* Exact;

\* Near;

\* Possible;

\* Local Intelligence;

\* interpretação de evidências;

\* decisão final do usuário.



\### Princípio



> O Engine fornece evidências e recomendações. O usuário toma a decisão final.



\---



\# 41. Catalog Viewer — persistência durante a sessão



\## Problema



Quando o usuário utiliza:



```text

Catalog Viewer

→ Select Archive Folder

```



e posteriormente navega para outra área, por exemplo:



```text

Review → Report

```



ao retornar ao Catalog Viewer o sistema exige novamente:



```text

Select Archive Folder

```



Isso não deveria acontecer enquanto o programa permanece aberto.



\---



\# 42. Comportamento desejado



Depois que o usuário abriu um Catalog:



```text

Select Archive Folder

&#x20;      ↓

Catalog carregado

```



o sistema deve manter essa referência durante a sessão.



Se o usuário navegar:



```text

Catalog Viewer

→ Review

→ Report

→ Catalog Viewer

```



o Catalog anteriormente aberto deve continuar disponível.



\### Exceção



Se o programa for completamente fechado:



```text

Application Close

```



é aceitável limpar o estado temporário e solicitar novamente o Catalog na próxima execução, salvo se futuramente for decidido persistir esse estado.



\---



\# 43. View — Files e Catalog Viewer



\## Problema



O botão:



```text

View

```



atualmente não apresenta o comportamento esperado.



\---



\# 44. Comportamento desejado do View



O botão \*\*View\*\* deve apresentar opções de visualização semelhantes às disponíveis em um gerenciador de arquivos Windows.



O usuário deve poder escolher como os arquivos/pastas serão apresentados.



O conteúdo deve adaptar-se imediatamente à visualização escolhida.



O objetivo é oferecer diferentes modos de apresentação, mantendo o contexto atual.



O comportamento deve ser consistente entre:



\* Files;

\* Catalog Viewer.



\---



\# 45. Settings — Language



Implementar efetivamente todos os idiomas atualmente apresentados na seção:



```text

Settings → Language

```



Quando o usuário selecionar um idioma, a alteração deve ocorrer imediatamente.



Não deve ser necessário reiniciar o programa.



\---



\# 46. Escopo da tradução



A tradução deve atingir a interface.



Incluindo:



\* menus;

\* botões;

\* labels;

\* tooltips;

\* mensagens;

\* mensagens de erro;

\* confirmações;

\* telas;

\* Files;

\* Build Archive;

\* Find Duplicates;

\* Comparison Workspace;

\* Catalog Viewer;

\* Settings;

\* demais interfaces do sistema.



\---



\# 47. Backend



O backend não precisa ser traduzido.



A internacionalização deve concentrar-se na camada de apresentação/interface.



O código interno, logs técnicos e estruturas internas podem permanecer em sua linguagem técnica atual, salvo quando uma mensagem for destinada diretamente ao usuário.



\---



\# 48. Persistência do idioma



A escolha do idioma deve ser persistida.



O idioma selecionado deve permanecer disponível:



\* durante a sessão;

\* após navegação entre módulos;

\* conforme a configuração do usuário;

\* conforme o contexto do projeto quando aplicável.



A mudança deve ser imediata.



\---



\# 49. Auto-Save — limpeza da interface de Settings



Existem atualmente opções antigas no Settings relacionadas ao Auto-Save:



```text

Auto-save During Build



Automatically save project state during build



Auto-save Interval



How often to save during build

```



Essas opções devem deixar de aparecer no Settings porque a funcionalidade passou a ser administrada dentro dos módulos correspondentes.



\---



\# 50. Regra crítica sobre as opções antigas



\*\*Esconder não significa remover.\*\*



As opções não devem ser simplesmente apagadas do código.



Devem ser ocultadas da interface enquanto:



\* dependências internas continuarem existindo;

\* módulos ainda utilizarem esses valores;

\* a compatibilidade interna precisar ser preservada.



A funcionalidade deve continuar disponível internamente nos módulos apropriados.



Exemplo:



```text

Settings

&#x20;   ↓

Auto-Save antigo

&#x20;   ↓

OCULTO

```



Enquanto:



```text

Build Archive

&#x20;   ↓

Auto-Save

&#x20;   ↓

ATIVO

```



e:



```text

Find Duplicates

&#x20;   ↓

Auto-Save

&#x20;   ↓

ATIVO

```



\---



\# 51. Diretriz visual — Fluent Design



Todas as melhorias visuais devem seguir uma linguagem coerente com Windows 11 / Fluent Design.



A referência visual fornecida para o projeto estabelece como base:



\* Segoe UI Variable;

\* materiais Mica/Acrylic quando apropriado;

\* espaçamento consistente;

\* bordas arredondadas;

\* sombras suaves;

\* Fluent Icons;

\* estados claros de hover/pressed/focus;

\* layouts responsivos;

\* acessibilidade;

\* navegação por teclado.



A referência deve ser utilizada como \*\*diretriz visual\*\*, não como motivo para reescrever componentes que já estejam funcionando.



\---



\# 52. Princípio de UX geral do ArchiveMaster



As melhorias desta auditoria convergem para um princípio único:



> O ArchiveMaster deve comportar-se como uma aplicação profissional do Windows, com navegação previsível, estado persistente, operações reversíveis quando possível e nenhuma perda desnecessária de progresso.



Os comportamentos principais devem seguir regras previsíveis.



\### Files



```text

1 clique  → selecionar

2 cliques → abrir

```



\### Project



```text

Open Project

&#x20;    ↓

Recover State

&#x20;    ↓

Validate

&#x20;    ↓

Continue

```



\### Build Archive



```text

Process

&#x20;↓

Checkpoint

&#x20;↓

Auto-Save

&#x20;↓

Continue

```



\### Find Duplicates



```text

Select folders

&#x20;↓

Apply filters

&#x20;↓

Analyze

&#x20;↓

Pause/Resume

&#x20;↓

Review

&#x20;↓

Compare

&#x20;↓

User decision

```



\### Comparison



```text

Previous ← Group → Next

&#x20;             ↓

&#x20;      Keep / Delete / Skip

```



\---



\# 53. Princípios de segurança funcional



Nenhuma das melhorias deve permitir que uma ação de UX cause perda acidental de dados.



Particularmente:



\### DISC\_



Nunca sobrescrever automaticamente DISC\_ existentes.



\### Build



Nunca reiniciar um Build completo simplesmente porque existe uma alteração que pode ser reconciliada.



\### Duplicate Analysis



Nunca transformar uma recomendação automática em exclusão automática.



\### Comparison



KEEP, DELETE e SKIP devem ser ações explicitamente diferenciadas.



\### Files



Excluir/mover deve continuar sendo uma ação deliberada.



\---



\# 54. Princípio de preservação da arquitetura existente



As funcionalidades existentes devem ser reutilizadas sempre que possível.



Especialmente:



```text

Duplicate Analysis

&#x20;       ↓

Duplicate Engine existente

&#x20;       ↓

Find Duplicates

```



e:



```text

Comparison Workspace existente

&#x20;       ↓

Find Duplicates

```



e:



```text

Build Archive existente

&#x20;       ↓

Checkpoint

&#x20;       ↓

Auto-Save

&#x20;       ↓

Resume

```



O objetivo é evolução incremental, não duplicação de sistemas.



\---



\# 55. Prioridade funcional sugerida



As funcionalidades desta auditoria possuem diferentes níveis de criticidade.



\## CRÍTICO



\### 1. Continuidade do Build



Corrigir o problema:



```text

Cannot resume previous build

Source files changed since checkpoint

```



\### 2. Checkpoint / Auto-Save



Garantir recuperação confiável de Builds.



\### 3. Preservação dos DISC\_



Garantir que a continuação nunca destrua ou recrie resultados anteriores.



\---



\## ALTA PRIORIDADE



\### 4. Find Duplicates



Evoluir o Duplicate Analysis existente para uma funcionalidade independente e central do ArchiveMaster.



\### 5. Comparison Workspace



Corrigir Skip, navegação, responsividade e usabilidade.



\### 6. Files



Corrigir abertura de arquivos e padronizar:



```text

1 clique = selecionar

2 cliques = abrir

```



\---



\## MÉDIA PRIORIDADE



\### 7. Search integrado ao Files



Unificar navegação e pesquisa.



\### 8. Catalog Viewer



Preservar o Catalog durante a sessão.



\### 9. View



Implementar os modos de visualização.



\### 10. Settings → Language



Implementar internacionalização completa.



\---



\# 56. Estratégia de implementação



Antes de alterar qualquer módulo, executar:



```text

READ

&#x20; ↓

ANALYZE

&#x20; ↓

IDENTIFY DEPENDENCIES

&#x20; ↓

PLAN

&#x20; ↓

PATCH

&#x20; ↓

TEST

&#x20; ↓

REGRESSION TEST

&#x20; ↓

DOCUMENT

```



Evitar:



```text

Large Refactor

```



quando uma alteração localizada for suficiente.



\---



\# 57. Critério de aceitação



Uma melhoria só deve ser considerada concluída quando:



1\. o comportamento solicitado estiver funcionando;

2\. a funcionalidade anterior continuar funcionando;

3\. não houver regressões identificadas;

4\. o estado do projeto continuar consistente;

5\. os fluxos de navegação forem testados;

6\. o comportamento em diferentes tamanhos de janela for validado quando aplicável;

7\. o comportamento de fechamento/reabertura for testado quando aplicável;

8\. os checkpoints forem testados;

9\. as ações críticas forem testadas;

10\. a documentação técnica correspondente for atualizada.



\---



\# 58. Resultado esperado do ArchiveMaster



Ao final dessas melhorias, o ArchiveMaster deverá oferecer uma experiência significativamente mais madura:



\### Project Management



Projetos podem ser interrompidos, retomados e posteriormente expandidos.



\### Build Archive



O processamento possui checkpoint e recuperação confiável.



\### Files



Funciona de maneira previsível e semelhante ao Windows Explorer.



\### Search



Faz parte do Files em vez de ser uma ferramenta isolada.



\### Find Duplicates



É uma ferramenta independente, poderosa e baseada no Duplicate Engine existente.



\### Comparison Workspace



Permite revisão rápida, segura e profissional de grandes volumes de duplicados.



\### Catalog Viewer



Mantém o estado durante a sessão.



\### View



Permite diferentes modos de visualização.



\### Settings



Possui internacionalização funcional e interface limpa.



\### UI/UX



Segue uma linguagem moderna, consistente e profissional baseada no Fluent Design.



\---



\# 59. Regra final da auditoria



Todas as propostas deste documento devem ser interpretadas como:



> \*\*Melhorias sobre uma aplicação existente e funcional.\*\*



O objetivo não é reconstruir o ArchiveMaster.



O objetivo é:



```text

Preservar

&#x20;   +

Corrigir

&#x20;   +

Melhorar

&#x20;   +

Integrar

&#x20;   +

Aumentar confiabilidade

&#x20;   +

Melhorar UX

```



sem sacrificar funcionalidades já existentes.



Especialmente no caso de \*\*Duplicate Analysis, Build Archive, Comparison Workspace e Catalog Viewer\*\*, a abordagem deve ser incremental e baseada na implementação atual.



Qualquer proposta que possa alterar significativamente o comportamento interno deve primeiro ser analisada tecnicamente antes de ser implementada.



\*\*A estabilidade do ArchiveMaster é prioridade.\*\*



