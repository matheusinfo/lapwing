<!-- docs-tree: docs/features/training.md | parent: docs/features/README.md -->
# Treinos — planos, treinos estruturados e exportação

> **Árvore:** [docs](../README.md) › [features](README.md) › training
> **Resumo:** Crie ou importe um plano de treino, veja cada semana, remarque treinos quando perder dias, ligue um treino a uma rota salva, deixe o app ligar suas corridas aos treinos e mande os treinos para o calendário ou o relógio.
> **Tela:** `#/training` (semana escolhida: `#/training?week=AAAA-MM-DD`) · **Código:** `src/screens/training/`

## Para que serve

A tela **Treinos** guarda seus **planos de treino**: uma lista de treinos com data, tipo e meta (distância, tempo ou pace). Quando você importa uma corrida, o app procura o treino daquele dia e marca se ele foi feito. Assim você vê, sem esforço, quanto do plano já cumpriu.

## Como usar

### 1. Criar um plano

Há três jeitos (botões no topo da tela):

- **Gerar plano**: o app monta um plano até a sua prova.
  1. Escolha o **Objetivo** (**5K**, **10K**, **Meia maratona** ou **Maratona**), a **Data da prova** e as **Corridas por semana** (3, 4 ou 5).
  2. Se quiser, informe o **Tempo alvo** (por exemplo `55:00`). Ele define os paces alvo. Vazio = treinar por sensação.
  3. Clique em **Pré-visualizar** para ver as semanas, os km e o longão de cada uma.
  4. Clique em **Salvar plano**.
- **Importar**: traga um plano de uma planilha CSV ou de um arquivo JSON. Baixe o **Modelo CSV** ou o **Modelo JSON** para ver o formato. Depois de escolher o arquivo, o app mostra quantos treinos encontrou e quais linhas têm erro; confira **Nome**, **Objetivo** e **Data da prova** e clique em **Importar *N* treinos**.
- **Plano em branco**: dê um **Nome**, um **Objetivo** e, se quiser, a **Data da prova**. Depois adicione os treinos à mão.

Com mais de um plano, troque entre eles no seletor **Plano**. Os botões ao lado servem para **Mover treinos** (veja [Remarcar treinos](#5-remarcar-treinos-dias-perdidos)), **Editar plano**, **Exportar** e **Excluir plano**.

### 2. Adicionar e editar treinos

1. Clique em **Adicionar treino**, ou no **+** de um dia da semana.
2. Preencha **Data**, **Tipo**, **Título** (opcional), **Distância (km)**, **Duração (h:mm:ss)**, **Pace alvo (min/km)**, **Rota** (opcional, veja abaixo) e **Descrição**.
3. Clique em **Salvar**.

Para editar, clique no treino. Na edição aparecem também **Situação** e **Corrida vinculada**, o botão **Excluir** e, se houver corrida ligada, **Abrir relatório da corrida**.

**Rota do treino.** Vai correr num percurso que você desenhou em **Rotas** (o longão no parque, o percurso da prova)? Escolha-o em **Rota**. A lista mostra as rotas de **Minhas rotas**, da mais recente para a mais antiga, com o nome e a distância; **Nenhuma** tira a rota do treino.

- Se o treino ainda não tem **Distância**, ela é preenchida com a distância da rota. Uma distância que você digitou nunca é trocada.
- Ao lado da escolha aparece **Abrir rota**, que abre o percurso no editor de **Rotas**. Se você mudou algo no formulário e ainda não salvou, o app pergunta antes (**Descartar alterações?**): **Cancelar** volta ao formulário (clique em **Salvar** primeiro para manter as mudanças) e **Descartar e abrir** abre a rota sem salvar. O mesmo vale para **Abrir relatório da corrida**. Sem mudanças, o link abre direto; aberto numa nova aba (Ctrl/⌘ + clique), o formulário fica como está.
- Na semana, o treino ganha um pequeno ícone de rota depois do tipo (passe o mouse sobre ele para ver o nome). Na tela **Hoje**, o treino do dia mostra **Abrir rota** com o nome e a distância ([today.md](today.md)).
- Renomeou ou mudou a rota? O treino mostra o nome e a distância novos. Excluiu a rota? O treino continua igual, só que sem rota; ao editar o treino, aparece **Rota excluída** (salvar mantém assim, escolha **Nenhuma** ou outra rota para trocar). Se a rota voltar (por exemplo, quando chega pela [sincronização](settings/sync.md)), o treino volta a mostrá-la.
- Sem rotas salvas, aparece **Nenhuma rota salva ainda: desenhe uma em Rotas.** Veja [Rotas](routes.md#ligar-uma-rota-a-um-treino).

**Tipos de treino:** **Corrida leve**, **Longão** (corrida longa), **Tempo run** (ritmo forte e controlado), **Intervalado** (tiros), **Regenerativo** (bem leve), **Prova**, **Descanso** e **Fortalecimento / cross** (academia, bike etc.).

### 3. Treinos estruturados

Um treino estruturado é dividido em **etapas**: aquecimento, tiros, recuperação, desaquecimento.

1. No formulário do treino, marque **Treino estruturado**. O app cria um começo: 10 min de aquecimento, a corrida principal e 10 min de desaquecimento.
2. Use **Etapa** para adicionar uma etapa, **Bloco de repetições** para um bloco que se repete (**Repetir** *N* **vezes**) e **Etapa no bloco** para pôr etapas dentro dele.
3. Em cada etapa escolha o **Tipo de etapa** (**Aquecimento**, **Esforço**, **Recuperação**, **Desaquecimento**, **Pausa**), o **Tipo de duração** (**km**, **m**, **Tempo** ou **Até o lap**, que dura até você apertar o botão de volta do relógio) e o **Alvo** (**Sem alvo**, **Pace**, **Zona de FC** ou **FC (bpm)**). Há também um campo de **Nota**.
4. Reordene com **Mover para cima** / **Mover para baixo** e apague com **Remover**.

Ou escolha um modelo em **Usar um modelo…**: **Intervalado 8 × 400 m**, **Intervalado 6 × 800 m**, **Intervalado 5 × 1000 m**, **Fartlek 8 × 1 min**, **Tempo 3 × 10 min**, **Progressivo** e **Longão com final forte**. Se já houver etapas, o app pergunta antes de substituir (**Substituir etapas**).

A distância e a duração do treino são estimadas a partir das etapas (aparece **Estimativa …**). Na semana, o treino mostra um pequeno desenho de barras com a intensidade de cada etapa.

### 4. Acompanhar a semana

- **Cartão do plano**: barra de progresso, os números **Plano concluído**, **Consistência** (treinos feitos entre os que já passaram) e **Sequência** (treinos feitos seguidos) e dois quadros com barra colorida e cada número por extenso (passe o mouse sobre um item para ver a explicação). Com data de prova, mostra quantos dias faltam.
  - **Treinos** (“*X* de *Y* encerrados”, ou seja, os que já não estão pendentes: feitos, parciais, perdidos e pulados; chega a *Y* de *Y* no fim do plano): **Feitos**, **Parciais**, **Perdidos** (a data passou sem corrida), **Pulados** (só aparece se houver) e **Pendentes** (hoje ou depois, ainda não feitos).
  - **Distância** (“*X* de *Y* km”): **Feita**, **Pendente** (distância planejada dos treinos que faltam) e **Perdida** (a dos treinos perdidos e pulados, mais o que faltou nos parciais). **Ainda possível** = feita + pendente, ou seja, até onde o plano chega se todos os treinos que faltam forem feitos como planejado, também em % do plano.
- **Semana**: os 7 dias, de segunda a domingo, com cada treino e a sua situação. Correu em outro dia? **Arraste** a corrida (uma **Corrida extra** ou a corrida já ligada a um treino) até o treino certo, mesmo que seja de outro dia da semana: ela passa a valer para aquele treino. Soltar no dia, fora de um treino, liga a corrida ao primeiro treino daquele dia ainda sem corrida. Fez o treino sem corrida importada (esteira, academia)? Toque no círculo com **✓** no canto do treino (**Marcar como feito**): ele fica verde e o treino passa a **Feito**; toque de novo para desmarcar (volta para automático). O círculo aparece nos treinos de hoje e dos dias que já passaram, sem corrida ligada e fora dos dias de descanso. Vai fazer o treino em outro dia? Arraste o **treino** até o dia certo (veja [Remarcar treinos](#5-remarcar-treinos-dias-perdidos)). Use **1 semana** / **2 semanas** para ver uma ou duas semanas de cada vez (a escolha fica salva neste navegador); com **2 semanas** dá para arrastar uma corrida de uma semana para a outra, como o longão de domingo feito na segunda seguinte. Use as setas **Semana anterior** / **Próxima semana** (que andam uma semana) e **Hoje** para voltar à semana atual. Etiquetas **Esta semana** e **Semana leve** aparecem quando cabem. No topo: **Planejado**, **Corrido** e **Treinos feitos**.
- **Distância semanal: planejado x corrido**: gráfico de barras do plano inteiro. Clique numa semana para ir até ela. **Ver como tabela** mostra os números.
- **Corridas x metas**: as últimas 12 corridas ligadas a treinos, com a meta, o que você fez e **Pace x meta** (**Na meta** quando a diferença é de até 10 s/km).

### 5. Remarcar treinos (dias perdidos)

Perdeu alguns dias, ou precisa trocar um treino de dia? Há dois jeitos rápidos.

**Arrastar um treino** até outro dia, na semana. Ele muda de data e todo o resto continua igual. Funciona em **1 semana** e em **2 semanas** (de uma semana para a outra). Para mudar a data pelo teclado, abra o treino e troque a **Data**.

- Só se arrastam treinos **sem nada registrado**: sem corrida ligada (à mão ou automática), sem **Marcar como feito** e não pulados. Assim uma corrida nunca fica para trás no dia antigo. Para trocar a corrida de treino, arraste a corrida (veja [Acompanhar a semana](#4-acompanhar-a-semana)).
- A **Prova** não se arrasta: a data dela muda editando o treino (e a **Data da prova** em **Editar plano**).
- Dias de descanso também se arrastam.
- Soltar no dia, mesmo em cima de outro treino, só muda a data do treino arrastado (ele não recebe a corrida de ninguém). Se no novo dia houver uma corrida sem treino, ela passa a contar para ele automaticamente, como em qualquer treino daquele dia. Já uma corrida que conta para outro treino daquele dia fica com ele: o app a liga a esse treino (como em **Corrida vinculada**), para que o treino que chegou não a tome.
- O dia da prova não limita o arrastar: dá para soltar um treino no dia da prova ou depois dele (quem impede isso é só **Mover treinos**, abaixo).
- Se o treino acabou de mudar em outra aba ou pela [sincronização](settings/sync.md) e a tela ainda não mostrou a mudança, nada é gravado: aparece **O treino mudou enquanto isso…**; tente de novo.

**Mover treinos** (botão ao lado de **Concluir plano**; no celular, o ícone de seta) passa todos os treinos que faltam, a partir de uma data, alguns dias para frente:

1. Escolha **A partir de** (hoje, por padrão; para recuperar dias perdidos, escolha o primeiro dia perdido) e **Dias** (por exemplo `2`; um número negativo, como `-1`, traz os treinos para antes).
2. Confira a prévia: cada treino que **muda de dia**, com a data atual e a nova; os que **chegariam ao dia da prova**, com o dia para onde iriam; e quantos **ficam onde estão**. Datas fora do ano atual (ou uma mudança que passa de um ano para o outro) aparecem com o ano. A prévia acompanha o que muda enquanto ela está aberta (em outra aba ou pela sincronização); se o plano for concluído ou excluído nesse meio-tempo, a janela fecha.
3. Escolha o que fazer com os que não cabem mais antes da prova:
   - **Marcar como pulados** (o padrão): ficam no dia deles como **Pulado**, e o plano mostra que eles não serão feitos. Dá para voltar atrás em **Situação**, editando o treino;
   - **Tirar do plano**: são apagados;
   - **Manter no dia deles, a fazer**: nada muda neles (o dia pode ficar com dois treinos).
4. Clique em **Mover treinos**. Tudo é gravado de uma vez: ou muda tudo, ou nada. Antes de gravar, o app lê os treinos de novo: se algo mudou desde a prévia, nada é gravado, a prévia nova aparece com **Os treinos mudaram enquanto isso…** e você confere e clica em **Mover treinos** de novo.

As regras de **Mover treinos**:

- Muda de dia só o que está **sem nada registrado** (a mesma regra do arrastar). Treinos com corrida ligada, marcados como feitos ou pulados ficam onde estão.
- **A prova não muda de dia**. O dia da prova é a **Data da prova** do plano ou, sem ela, o dia do último treino do tipo **Prova**. Nada que esteja nesse dia muda, e outras provas do plano (de preparação, por exemplo) também ficam onde estão.
- Nenhum treino cai no dia da prova nem passa dele. Os que cairiam aparecem em **Chegariam ao dia da prova**, com a escolha do passo 3.
- Começando antes da prova, só mudam os treinos até a véspera; treinos depois da prova (se houver) ficam com ela. Começando depois da prova, os treinos não voltam para o dia dela nem para antes.
- Dias de descanso mudam junto com os outros, para manter o ritmo da semana.
- Uma corrida que já conta para um treino continua com ele, mesmo que um treino que mudou de dia tenha a meta mais parecida com ela: o app liga essa corrida ao treino dela (como em **Corrida vinculada**).
- Treinos de dias que já passaram mudam também (é assim que se recuperam dias perdidos). Com um número negativo, um treino pode cair num dia que já passou e virar **Não feito**: confira a prévia.

Depois de arrastar ou mover, aparece **Desfazer** na parte de baixo da tela, por alguns segundos ou até a próxima alteração: ele volta tudo como estava, inclusive os treinos tirados do plano. O **Desfazer** nunca apaga o que foi feito depois: ele só volta os treinos que continuam exatamente como o arrastar ou o **Mover treinos** os deixou. Se um deles mudou (nesta aba, em outra aba ou pela [sincronização](settings/sync.md)), o botão some; e se a mudança ainda não tinha chegado à tela, aparece **Os treinos mudaram desde então; não dá para desfazer.** e nada é gravado. Mudanças em outros treinos do plano não atrapalham.

Em um plano concluído, o arrastar de treinos e **Mover treinos** não aparecem.

### 6. Concluir um plano

Quando o plano acaba (a prova passou, ou você desistiu dele), clique em **Concluir plano**, no topo do cartão do plano, e confirme. A partir daí o plano fica **só para consulta**:

- As corridas feitas depois da conclusão **não entram mais nele**: não são ligadas aos treinos, não aparecem como **Corrida extra** e não somam em **Corrido** nem no gráfico. As corridas de antes continuam valendo, mesmo que você as importe depois.
- Os treinos não podem ser alterados: somem **Adicionar treino**, o **+** dos dias, o **✓** de **Marcar como feito**, o arrastar de corridas e de treinos, **Mover treinos** e o **Editar plano**. Clicar num treino abre **Ver treino**, com tudo bloqueado, mas ainda dá para exportar o treino (FIT, TCX, ICS) e, se ele tiver rota, usar **Abrir rota**.
- No lugar da contagem da prova aparece **✓ Concluído em *data***, e no seletor **Plano** o nome ganha um **✓** na frente.
- **Exportar** e **Excluir plano** continuam disponíveis.
- **Hoje** e o **Treinador** deixam de usar o plano concluído e passam para o plano aberto mais recente (se houver).

Para desfazer, clique em **Reabrir plano**: o plano volta a contar todas as corridas e a aceitar alterações. Os treinos que ainda estavam por fazer quando o plano foi concluído seguem as regras normais: quando a data passa, viram **Não feito**.

### 7. Exportar

Clique no ícone **Exportar** do plano, escolha o formato e clique em **Baixar**:

| Formato | Para quê |
|---|---|
| **Calendário (.ics)** | Um evento de dia inteiro por treino, para Google Agenda, Calendário da Apple, Outlook etc. |
| **Treinos Garmin (.tcx)** | Treinos com etapas, repetições e paces alvo, agendados nas datas. Importe no Garmin Connect (versão web). |
| **Planilha (.csv)** | Uma linha por treino; etapas na coluna `steps`. |
| **Lapwing (.json)** | Cópia completa do plano, para importar de novo aqui ou em outro aparelho. |

Opções: **Somente treinos de hoje em diante** (ligada por padrão para .ics e .tcx) e **Incluir dias de descanso** (ligada por padrão para .csv e .json; não existe no .tcx, que só leva treinos de corrida).

**Treinos com rota.** A rota vai pelo nome e pela distância, porque o link de uma rota só funciona dentro do app:

- **.ics** e **.tcx**: a descrição (as notas, no .tcx) ganha a linha **Rota: *nome* · *distância***.
- **.csv**: uma coluna `route` com o nome da rota (só aparece se algum treino tiver rota). Ela é só para leitura: ao importar o CSV, nenhum treino é ligado a rota.
- **.json**: cada treino com rota leva `routeId` (o identificador da rota) e `route` (o nome). Ao importar, o treino volta a ser ligado à rota **só se essa rota existir neste aparelho** (o mesmo aparelho, ou outro com a [sincronização](settings/sync.md)); vinda de outra instalação, o treino entra sem rota. Assim nunca fica um treino ligado a uma rota que não existe aqui.

Para **um treino só**, abra o treino e use **Exportar treino**: **FIT (relógio)**, **TCX** ou **ICS** (só para tipos de corrida).

### Colocar um treino FIT no relógio Garmin

1. Abra o treino e clique em **FIT (relógio)**. Um arquivo `.fit` é baixado.
2. Ligue o relógio ao computador com o cabo USB.
3. Copie o arquivo para a pasta **GARMIN/NewFiles** do relógio.
4. Desconecte o relógio com segurança. O treino aparece na lista de treinos do relógio (o caminho no menu varia de modelo para modelo).

## Detalhes

- **Ligação automática com corridas.** Para cada dia, o app liga cada treino de corrida à corrida daquele dia com distância mais parecida com a meta. Só entram treinos dos tipos leve, longão, tempo, intervalado, regenerativo e prova, e corridas do tipo corrida ou trail. Descanso, fortalecimento e treinos pulados nunca são ligados.
- **Ligação à mão** (**Corrida vinculada**, ou arrastar a corrida até o treino) sempre vence a automática e pode ser com uma corrida de outro dia: arrastando, qualquer dia visível na tela; em **Corrida vinculada**, até 7 dias antes ou depois do treino. Uma corrida fica ligada a um só treino: arrastá-la para outro treino a tira do anterior. Ligar uma corrida a um treino **Pulado** volta a situação dele para automática. Treinos de descanso não recebem corrida. **Nenhuma (não vincular corrida)** impede a ligação para aquele treino; **Automático** desfaz a ligação à mão.
- **Situações:**
  - **Feito**: há corrida ligada com pelo menos 80% da meta (ou o treino foi marcado à mão).
  - **Parcial**: há corrida ligada, mas com menos de 80% da distância planejada (ou do tempo, quando não há distância).
  - **Não feito**: a data já passou e não houve corrida.
  - **A fazer**: hoje ou no futuro, ainda sem corrida.
  - **Descanso**: treinos do tipo descanso.
  - **Pulado**: você marcou como pulado.
  - Corridas que não combinam com nenhum treino aparecem na semana como **Corrida extra**.
- **Marcar como feito** (o **✓** no treino, na semana, ou em **Situação**, ao editar) serve para um treino feito sem corrida importada. Marcar como feito um treino **Pulado** troca a situação para **Feito**; desmarcar volta para automática. Se depois uma corrida for ligada ao treino, vale a corrida. A **distância planejada** dele conta como corrida na distância **Feita**, em **Corrido** e no gráfico (menos para fortalecimento / cross, que não é corrida).
- **Corrido** da semana soma todas as suas corridas da semana, ligadas ou não, mais os treinos marcados como feitos à mão.
- **Plano concluído** = (feitos + parciais) ÷ todos os treinos, sem contar os de descanso.
- **Gerador de plano:**
  - Duração ideal: 5K 8 semanas, 10K 10, Meia 12, Maratona 16. Se faltar tempo até a prova, o plano é encurtado e o app avisa.
  - A distância cresce aos poucos, com uma **semana leve** (75%) a cada 4 semanas e um **polimento** (semanas mais leves) antes da prova.
  - Na semana da prova, só corridas curtas e leves com acelerações.
  - Dias da semana: com 3 corridas, terça, quinta e domingo; com 4, terça, quarta, sexta e domingo; com 5, terça, quarta, quinta, sábado e domingo. O longão é sempre no domingo.
  - Dias antes de hoje ficam de fora. O gerador não cria treinos de descanso.
  - Depois de salvo, qualquer treino pode ser editado.
- **Importação de CSV:** cabeçalho obrigatório com as colunas `date` e `kind` (aceita nomes em português, como `data` e `tipo`). Opcionais: `title`, `distance_km`, `duration`, `pace`, `description`, `steps` e `status` (`feito` ou `pulado`). Separador vírgula, ponto e vírgula ou tab. Data em `AAAA-MM-DD` ou `DD/MM/AAAA`. Tipos também em português (leve, longão, intervalado, regenerativo, prova, descanso…). Linhas com erro são ignoradas.
- **Formato curto de etapas** (coluna `steps` e arquivos JSON), por exemplo:
  `wu 15min; 8x(run 400m @4:00-4:10, rec 200m); cd 10min`
  - tipo: `wu` (aquecimento), `run` (esforço), `rec` (trote), `cd` (desaquecimento), `rest` (pausa); também em português (`aquecimento`, `tiro`, `trote`, `desaquecimento`, `pausa`). Sem tipo = esforço.
  - duração: `400m`, `1.5km`, `10min`, `90s`, `1:30` ou `lap` (até o lap).
  - alvo depois de `@`: pace `4:00-4:10`, zona `z2` ou `140-150bpm`.
  - repetição: `8x( … )`; nota entre colchetes `[ … ]`.
- **Limites:** repetições de 1 a 99, com um nível de bloco; zona de FC de 1 a 5 ou 30–250 bpm.
- **Estimativas** sem pace alvo usam o pace leve do plano (a mediana dos treinos leves, longões e regenerativos) ou 6:00 min/km.
- **Excluir plano** pede confirmação e apaga também todos os treinos dele. As corridas continuam salvas.
- **Rota do treino:** guardada como o identificador da rota salva (`routeId`). Arrastar o treino, **Mover treinos**, marcar como feito, ligar uma corrida e **Concluir plano** mantêm a rota. Excluir a rota não muda o treino: ele só deixa de mostrá-la.

## Dicas

- Gere o plano e depois ajuste os dias que não combinam com a sua rotina: arraste cada treino para o dia certo.
- Fez um treino na esteira e não tem GPS? Toque no **✓** do treino na semana (**Marcar como feito**).
- Duas corridas no mesmo dia? Escolha a certa em **Corrida vinculada**.
- Trocou o treino de dia (por exemplo, fez na segunda o leve de terça)? Arraste a **Corrida extra** até o treino de terça. Se o treino era da semana anterior, mude para **2 semanas** antes de arrastar.
- Perdeu dois dias de treino e quer manter a sequência do plano? Use **Mover treinos** a partir do primeiro dia perdido, com `2` dias. Os treinos que já não cabem antes da prova ficam como **Pulados** (ou escolha tirá-los do plano).
- Vai correr na quinta em vez de terça? Arraste o treino de terça até a quinta antes de correr: a corrida de quinta passa a contar para ele sozinha.
- Antes de trocar de aparelho, exporte o plano em **Lapwing (.json)** ou faça um backup completo. O backup leva também as rotas, então os treinos continuam ligados a elas.
- Vai correr a prova num percurso conhecido? Desenhe-o (ou abra o GPX) em **Rotas** e escolha-o em **Rota** no treino da prova. Na véspera, peça ao [Treinador](coach.md) para simular a prova nele.

## Perguntas comuns

**Corri, importei, mas o treino continua “A fazer”.**
A ligação automática só junta corrida e treino do mesmo dia (no horário local), e a corrida precisa ser do tipo corrida ou trail. Se correu em outro dia, arraste a corrida até o treino ou escolha-a em **Corrida vinculada**.

**Por que ficou “Parcial”?**
A corrida teve menos de 80% da distância planejada.

**Terminei o plano. Como impeço que as corridas novas caiam nele?**
Clique em **Concluir plano** (veja [Concluir um plano](#6-concluir-um-plano)). Ele fica só para consulta e ignora as corridas feitas depois disso.

**Perdi alguns dias. Como empurro o resto do plano?**
Use **Mover treinos** (veja [Remarcar treinos](#5-remarcar-treinos-dias-perdidos)). Os treinos feitos e a prova ficam onde estão, e nada passa do dia da prova.

**Excluí uma rota. O que acontece com os treinos ligados a ela?**
Nada muda neles: só deixam de mostrar a rota. Ao editar um desses treinos, **Rota** mostra **Rota excluída**; escolha outra rota ou **Nenhuma**.

**Consigo mandar o plano inteiro para o relógio?**
Em .tcx, pelo Garmin Connect (web). O arquivo FIT é feito um treino por vez.

## Veja também

- [Hoje — o treino do dia na tela inicial](today.md)
- [Rotas — desenhar o percurso de um treino](routes.md#ligar-uma-rota-a-um-treino)
- [Análise — importar corridas](analysis.md) · [Histórico](history.md) · [Metas](insights.md)
- [Formatos de arquivo: CSV/JSON de plano, ICS, TCX e FIT](../reference/file-formats.md)
- [Modelo de dados (técnico)](../architecture/data-model.md)
- [Glossário](../reference/glossary.md)
