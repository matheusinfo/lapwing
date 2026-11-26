<!-- docs-tree: docs/features/routes.md | parent: docs/features/README.md -->
# Rotas — criar percursos no mapa

> **Árvore:** [docs](../README.md) › [features](README.md) › routes
> **Resumo:** Desenhe um percurso de corrida clicando no mapa, veja distância, elevação e tempo estimado, guarde quantas rotas quiser em **Minhas rotas** e exporte como GPX.
> **Tela:** `#/routes` (uma rota salva: `#/routes?id=<id>`) · **Código:** `src/screens/routes/`, `src/data/routes.ts`

## Para que serve

A tela **Rotas** é um editor de percursos. Você clica no mapa e o app liga os pontos seguindo ruas e caminhos. Serve para:

- descobrir quanto mede uma volta antes de sair para correr;
- planejar um treino longo com a distância certa;
- guardar seus percursos em **Minhas rotas** e abri-los de novo quando quiser (também em outro aparelho, com a [sincronização](settings/sync.md));
- ligar um percurso a um treino do plano, para abri-lo direto de **Treinos** ou de **Hoje** ([veja como](#ligar-uma-rota-a-um-treino));
- salvar o percurso como arquivo **GPX** (o formato de trajeto que relógios e apps como Strava e Garmin entendem).

É a tela que abre quando você entra no app.

## Como usar

1. Navegue no mapa até a sua região (arraste e use a roda do mouse ou dois dedos para aproximar).
2. **Clique no mapa** para pôr o primeiro ponto (a largada).
3. Clique de novo para pôr o próximo ponto. O app busca o caminho entre os dois (aparece **Buscando caminho…** no painel).
4. Continue clicando até terminar o percurso.
5. Para voltar ao ponto de partida, use o botão **Fechar circuito (voltar ao início)**.
6. Dê um nome à rota no campo **Nome da rota** (se ficar vazio, o nome é **Rota de corrida**).
7. Digite o seu **Pace** (ritmo, em minutos por quilômetro) para ver o **Tempo estimado**.
8. Clique em **Exportar GPX** para baixar o arquivo.

Não há botão de salvar: a rota entra em **Minhas rotas** sozinha assim que tem um nome ou 2 pontos, e cada mudança é guardada logo em seguida.

### Editar a rota

| Você quer… | Faça assim |
|---|---|
| Adicionar um ponto no fim | Clique no mapa |
| Mover um ponto | Arraste o ponto |
| Inserir um ponto no meio | Clique em cima da linha |
| Apagar um ponto | Botão direito no ponto (no celular: toque longo) |
| Deixar um trecho reto | Botão direito em cima da linha |
| Fazer o trecho voltar a seguir caminhos | Botão direito de novo na mesma linha |
| Desfazer / refazer | **Desfazer (Ctrl+Z)** / **Refazer (Ctrl+Y)** (também Ctrl+Shift+Z) |
| Correr no sentido contrário | **Inverter sentido** |
| Tirar todos os pontos desta rota | **Limpar rota** |
| Começar outra rota (a atual fica guardada) | **Nova rota** (botão **+** no painel) |

### Minhas rotas

O botão **Minhas rotas** (ícone de lista no topo do painel; no celular, ao lado do nome da rota) abre a lista das rotas salvas, da mais recente para a mais antiga, com nome, distância, subida e data da última mudança. A rota que está no editor aparece marcada como **aberta**.

| Você quer… | Faça assim |
|---|---|
| Abrir uma rota | Clique nela. O mapa se ajusta ao percurso |
| Renomear | Lápis ao lado da rota, digite e tecle **Enter** (**Esc** cancela). O campo **Nome da rota** também renomeia a rota aberta |
| Excluir | Lixeira ao lado da rota e confirme em **Excluir rota**. Não pode ser desfeito; se era a rota aberta, o editor começa uma rota nova. Treinos ligados a ela continuam no plano, só que sem rota |
| Começar uma rota nova | **Nova rota** no topo da lista (ou o botão **+** do painel) |
| Fechar a lista | **×**, **Esc** ou abrindo uma rota |

Como as rotas são guardadas:

- **Salva sozinha.** Uma rota entra na lista quando ganha um nome ou o segundo ponto. Daí em diante, toda mudança nela (pontos, caminho, nome) é guardada cerca de 0,3 s depois. Uma rota sem nome e com um ponto só não é guardada.
- **O caminho vai junto.** A rota salva guarda os pontos e o desenho do caminho já buscado, então abrir uma rota não consulta o BRouter de novo.
- **Saiu enquanto buscava o caminho?** Se você abrir outra rota, começar uma nova ou ir para outra tela enquanto aparece **Buscando caminho…**, o app termina a busca sozinho e guarda o caminho na rota que ficou para trás (recarregar a página no meio também continua a busca). A rota não muda de data nem de lugar em **Minhas rotas**. Se ela for editada nesse meio-tempo (em outra aba ou aparelho), vale a edição. Se o BRouter falhar ou você fechar a aba antes, o trecho fica reto e o caminho é buscado de novo quando você abrir a rota.
- **Rota vazia some.** Se uma rota salva fica sem nome e com menos de 2 pontos (por exemplo, depois de **Limpar rota**, ou renomeada para nada), ela não aparece em **Minhas rotas** (só enquanto está aberta) e, quando você passa para outra, é apagada.
- **Nome de GPX.** O nome vem do `<name>` do arquivo (ou do nome do arquivo), cortado em 80 caracteres, como o campo de nome.
- **A última rota volta.** O app lembra qual rota estava aberta neste aparelho e a abre de novo na próxima visita.
- **Desfazer vale para a rota aberta.** Ao abrir outra rota ou começar uma nova, o histórico de desfazer recomeça.
- **Link direto.** `#/routes?id=<id da rota>` abre aquela rota. O endereço da página acompanha a rota aberta, então dá para guardar o link nos favoritos.
- **Em outros aparelhos.** Com a [sincronização](settings/sync.md), a lista é a mesma em todos os aparelhos. Se a rota aberta mudar em outro aparelho ou aba enquanto você não mexe nela, o editor mostra a versão nova; se ela for excluída lá, o editor começa uma rota nova e avisa (**Esta rota foi excluída em outro aparelho ou aba.**). Se você estiver editando, a sua versão é a que fica.
- **Rotas de versões antigas.** Antes, o editor guardava uma rota só. Na primeira vez que a versão nova abre, essa rota vira uma rota salva (e continua aberta no editor). O mesmo acontece se você restaurar um [backup](settings/backup.md) antigo.

### Ligar uma rota a um treino

Um treino do plano pode ter uma rota salva: o percurso do longão, do treino de subida ou da prova.

1. Desenhe a rota (ou abra o GPX) e dê um nome a ela. Ela fica em **Minhas rotas**.
2. Em **Treinos**, abra o treino (ou **Adicionar treino**) e escolha a rota em **Rota**. A lista mostra o nome e a distância de cada rota, da mais recente para a mais antiga.
3. Se o treino ainda não tinha distância, ele fica com a distância da rota. Clique em **Salvar**.

Depois disso:

- na semana de **Treinos**, o treino mostra um pequeno ícone de rota; ao abrir o treino, **Abrir rota** leva para cá, com a rota aberta no editor (`#/routes?id=<id>`);
- em **Hoje**, o treino do dia mostra **Abrir rota** com o nome e a distância, e os **Próximos treinos** ganham um ícone de rota;
- o [Treinador](coach.md) vê qual rota cada treino usa e pode ler a altimetria dela (“como devo correr o longão de domingo?”).

Renomear ou mudar a rota aparece nos treinos na hora. Excluir a rota não apaga nem altera os treinos: eles só deixam de mostrá-la. Mais detalhes em [Treinos](training.md#2-adicionar-e-editar-treinos).

### Abrir um GPX que você já tem

- Clique em **Abrir GPX** e escolha o arquivo, ou
- arraste o arquivo para cima do mapa (aparece **Solte um arquivo GPX para abri-lo**).

O GPX vira uma **rota salva nova**, com o nome do arquivo; a rota que estava aberta continua em **Minhas rotas**. O mapa se ajusta ao percurso e aparece o aviso “*nome* aberto (*distância*)”.

### Ver o perfil de elevação

Quando o percurso tem altitude (um GPX com `<ele>` ou uma rota desenhada, que recebe a altitude do BRouter), aparece embaixo do mapa o **Perfil de elevação**: um gráfico da altitude (m) ao longo da distância (km), com um resumo ao lado (distância, ↗ subida, ↘ descida e altitude mínima–máxima).

- Passe o mouse (ou o dedo) sobre o gráfico para ver a distância, a altitude e a **Inclinação** naquele ponto. Um marcador mostra o lugar no mapa.
- A seta no canto do gráfico esconde o perfil. O botão de montanha na barra de ferramentas mostra ou esconde de novo. O app lembra a sua escolha.

## Detalhes

- **Como o caminho é escolhido.** Cada trecho novo entre dois pontos é pedido ao serviço gratuito **BRouter**, no modo “mais curto” (`shortest`), que segue ruas e trilhas sem dar voltas por caminhos “mais bonitos”.
- **Linha reta automática.** O trecho fica reto quando:
  - o caminho pelas ruas é no máximo **12% mais longo** que a linha reta (quase a mesma coisa), ou
  - os dois pontos estão a menos de **30 m** um do outro.
- **Encaixe no caminho.** Se você clicar perto de uma rua (até **50 m**), o ponto “pula” para cima dela. Se clicar mais longe, o ponto fica onde você clicou e a linha é estendida até ele.
- **Trecho reto forçado.** Com o botão direito na linha, o trecho fica reto e continua reto mesmo se você mover os pontos. Útil para pista de atletismo, praia, parque aberto.
- **Quando o caminho falha.** Se o BRouter não responder em 15 segundos ou não achar caminho, o app usa uma linha reta e avisa: **Não foi possível achar um caminho ali, então foi usada uma linha reta.**
- **Inserir no meio não refaz o caminho.** Clicar na linha divide o trecho naquele ponto, sem buscar o caminho de novo.
- **Mover um ponto refaz o caminho** dos dois trechos ligados a ele (menos os trechos retos forçados).
- **GPX aberto fica como está.** Um percurso aberto de arquivo mantém o desenho exato do arquivo. Pontos que você adicionar depois seguem as regras normais.
- **Circuito fechado.** Depois de **Fechar circuito**, a largada e a chegada viram um único marcador. Mover esse marcador move as duas pontas.
- **Desfazer** guarda até 100 passos.
- **Botões desligados.** **Exportar GPX**, **Inverter sentido** e **Fechar circuito** só funcionam com pelo menos 2 pontos.
- **Estatísticas.** **Distância** em km; **Elevação** mostra quanto o percurso sobe (↑) e desce (↓), em metros, quando há dados de altitude; **Tempo estimado** = distância × pace. No celular elas ficam em duas colunas; uma subida e descida grandes ocupam duas linhas.
- **Perfil de elevação.** Usa no máximo 800 pontos, igualmente espaçados pela distância, e suaviza de leve o ruído do GPS (média em janelas de pelo menos 30 m). A inclinação é medida em cerca de 100 m. Subida e descida no resumo são os mesmos números do painel (calculados nos pontos originais, ignorando variações menores que 2 m). Some quando a rota tem menos de 2 pontos ou não tem altitude.
- **Pace.** Formato `m:ss` (por exemplo `5:30`). O padrão é `6:00`. Se o valor for inválido, o campo fica marcado e o tempo some.
- **Arquivo exportado.** GPX 1.1 com o nome da rota. O nome do arquivo vem do nome da rota, sem acentos (por exemplo, “Volta no Parque” vira `volta-no-parque.gpx`).
- **Onde fica guardado.** As rotas ficam no banco do navegador (IndexedDB), entram no [backup](settings/backup.md) e na [sincronização](settings/sync.md). O pace, a posição do mapa e qual rota está aberta ficam só neste navegador. Se você fechar a aba e voltar, a rota continua lá.
- **Mapa.** O mapa vem do OpenFreeMap (baseado no OpenStreetMap). No tema escuro, o mapa também fica escuro.

## Dicas

- Para medir uma volta no quarteirão, clique em 3 ou 4 esquinas e use **Fechar circuito**.
- Ponha pontos em todas as curvas importantes. Assim o caminho não “inventa” um atalho.
- Errou? Ctrl+Z desfaz na hora. **Limpar rota** não pede confirmação, mas também pode ser desfeito com Ctrl+Z (enquanto a rota estiver aberta).
- Dê nomes às rotas (“Prova 10K”, “Longão do parque”): fica fácil achar na lista e pedir ao [Treinador](coach.md) para simular uma prova nelas.
- O GPX exportado pode ser enviado para o relógio (pelo app do fabricante) para seguir o percurso durante a corrida.

## Perguntas comuns

**Preciso de internet?**
Sim, para carregar o mapa e buscar os caminhos. Sem internet, os trechos ficam retos.

**Por que um trecho ficou reto se existe uma rua ali?**
Porque o caminho pela rua era quase igual à linha reta (até 12% mais longo) ou os pontos estavam muito perto. A distância quase não muda. Se o BRouter falhou, aparece um aviso.

**A rota some quando eu fecho o navegador?**
Não. Ela fica em **Minhas rotas**, neste navegador. Mas some se você limpar os dados do site, a não ser que você tenha um [backup](settings/backup.md) ou use a [sincronização](settings/sync.md).

**Posso salvar várias rotas?**
Sim. Todas as rotas com nome ou com pelo menos 2 pontos ficam em **Minhas rotas**. Use **Nova rota** para começar outra sem perder a atual.

**Desenhei uma rota no computador. Ela aparece no celular?**
Sim, se o site tiver o servidor de [sincronização](settings/sync.md): ela aparece em **Minhas rotas** no outro aparelho.

**Atualizei o app e minha rota sumiu?**
Não deveria: a rota que estava no editor vira uma rota salva e continua aberta. Procure em **Minhas rotas**.

**Posso analisar a rota como uma corrida?**
Não aqui. Rotas desenhadas não têm horário. Para ver relatórios, importe uma corrida gravada em **Análise** ([analysis.md](analysis.md)).

## Veja também

- [Análise — importar corridas](analysis.md)
- [Primeiros passos](../getting-started/first-steps.md)
- [Atalhos do editor de rotas](../reference/commands.md)
- [Formato GPX](../reference/file-formats.md)
- [Motor de rotas (técnico)](../architecture/routing-engine.md)
- [Modelo de dados: `SavedRoute` (técnico)](../architecture/data-model.md#rotas-salvas-srcdatatypests)
- [Treinador — simular uma prova numa rota](coach.md)
- [Treinos — ligar uma rota a um treino](training.md#2-adicionar-e-editar-treinos)
- [Serviços externos: OpenFreeMap e BRouter](../architecture/external-services.md)
