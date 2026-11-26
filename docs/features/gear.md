<!-- docs-tree: docs/features/gear.md | parent: docs/features/README.md -->
# Tênis — quilometragem e hora de trocar

> **Árvore:** [docs](../README.md) › [features](README.md) › gear
> **Resumo:** Cadastre seus tênis, acompanhe quantos km cada par já tem (inclusive os de antes do app) e seja avisado quando um deles chegar ao limite. As corridas importadas a partir do dia em que o tênis entrou em uso recebem o tênis padrão.
> **Tela:** `#/gear` · **Código:** `src/screens/gear/`, `src/data/shoes.ts`

## Para que serve

A tela **Tênis** conta quantos quilômetros cada par já rodou e avisa quando é hora de trocar. A maioria dos tênis de corrida dura de 500 a 800 km.

- Cada tênis mostra os km já rodados, a barra de desgaste, as corridas, o último uso, o pace médio, o tempo de uso e quando ele deve chegar ao limite.
- O **tênis padrão** é marcado sozinho nas corridas novas que você importa.
- Um tênis que chegou ao limite (ou está perto dele) aparece num aviso no topo desta tela e na tela **Hoje**.

## Como usar

### Cadastrar um tênis

1. Abra **Tênis** no menu e clique em **Adicionar tênis**.
2. Preencha:
   - **Nome** (obrigatório), **Marca** e **Modelo**;
   - **Distância já percorrida (km)**: os km que o tênis já tinha antes de você começar a registrá-lo aqui (veja abaixo);
   - **Aposentar com (km)**: o limite. Padrão: **700** km;
   - **Em uso desde**: o dia a partir do qual as corridas importadas recebem este tênis. Padrão: hoje;
   - **Observações**.
3. Deixe **Tênis padrão para novas corridas** marcado se é o tênis que você usa no dia a dia. Enquanto não houver tênis padrão, a opção já vem marcada.
4. Clique em **Salvar**.

### Km de antes do app

Um tênis que você já usava antes de cadastrar chega com quilometragem. Coloque esse total em **Distância já percorrida (km)**: ele entra na conta do desgaste e aparece no cartão como “Inclui *N* km de antes do app.”.

Não é preciso importar corridas antigas para isso. E, se você importar, elas **não** recebem o tênis (veja a próxima seção), então esses km não contam duas vezes.

### Tênis padrão e “a partir de quando”

O tênis padrão é marcado sozinho em toda corrida nova que entra no app: arquivos GPX, FIT e TCX, o `.zip` da conta do Strava e a sincronização com o Strava. Mas só quando:

- a atividade é uma **corrida** ou **trail run** (caminhadas e outras atividades nunca recebem tênis);
- o arquivo tem horário de início;
- a corrida aconteceu **no dia em uso desde ou depois**.

Assim, você pode cadastrar um tênis hoje e importar anos de corridas do Strava sem que todos esses km caiam no tênis novo. O que ele rodou antes já está em **Distância já percorrida**.

- Para mudar o dia, clique em **Editar** e troque **Em uso desde**. A mudança vale para as próximas importações; corridas que já estão no app não mudam.
- Para escolher outro tênis padrão, clique em **Tornar padrão** no cartão dele. **Remover padrão** deixa o app sem tênis padrão: as corridas novas entram sem tênis.
- Só pode haver um tênis padrão, e um tênis aposentado nunca é padrão.

### Trocar o tênis de uma corrida

No relatório da corrida, em **Como foi?**, escolha o tênis em **Tênis** (ou **Sem tênis**). Os tênis aposentados ficam no fim da lista, em **Aposentados**. O campo só aparece em corridas e trail runs ([analysis.md](analysis.md#ler-o-relatório)).

### Atribuir a corridas antigas

Para marcar várias corridas de uma vez (por exemplo, as que você fez com o tênis antes de cadastrá-lo):

1. Clique em **Atribuir a corridas antigas** (no topo ou no cartão do tênis).
2. Escolha o **Tênis** e o período (**De** e **Até**). **De** começa no dia em uso desde do tênis; apague o campo para ir mais para trás.
3. Deixe **Só corridas sem tênis** marcado para não mexer nas corridas que já têm outro tênis.
4. Confira a prévia (“*N* corrida(s) serão atribuídas · *km*”) e clique em **Atribuir**.

Se você atribuir corridas de antes do dia em uso desde, diminua a **Distância já percorrida** para os mesmos km não contarem duas vezes.

Quando há corridas sem tênis desde que seus tênis entraram em uso, aparece o aviso “*N* corrida(s) desde que seus tênis entraram em uso estão sem tênis.” com o botão **Atribuir**.

### Aposentar

Clique em **Aposentar** no cartão (ou no aviso do topo). O tênis vai para **Tênis aposentados**, deixa de ser padrão e para de aparecer nos avisos. As corridas dele continuam marcadas. **Voltar a usar** desfaz.

### Ver as corridas de um tênis

**Ver corridas** no cartão abre o **Histórico** de todo o período filtrado por aquele tênis ([history.md](history.md#filtros-avançados)).

## Detalhes

- **Km do tênis** = **Distância já percorrida** + a distância de todas as corridas marcadas com ele.
- **Desgaste** = km do tênis ÷ **Aposentar com**. A etiqueta do cartão:
  - **Bom**: abaixo de 75%;
  - **Desgastando**: de 75% até antes de 100%;
  - **Trocar**: a partir de 100% (chegou ao limite);
  - **Aposentado**.
- **Avisos** (topo desta tela e cartão **Tênis** em **Hoje**), só para tênis em uso:
  - **Trocar**: “*Nome* chegou a *X* km de *Y* km: hora de aposentar.”, a partir de 100%;
  - **Desgastando**: “*Nome* está com *X* km de *Y* km: faltam *Z* km.”, a partir de 90%.
- **Aposentar por volta de**: uma previsão da data em que o tênis chega ao limite, pelo ritmo de uso das últimas 8 semanas. Sem corridas nesse período, aparece “—”; depois do limite, **Passou do limite**.
- **Pace médio** e **Tempo de uso** somam só as corridas marcadas com o tênis (sem os km de antes do app).
- O gráfico de barras mostra os km por mês nos últimos 6 meses.
- **Excluir** pede confirmação (**Excluir tênis**). As corridas continuam salvas, mas ficam sem tênis.
- Os tênis entram no backup e na sincronização entre aparelhos, como o resto dos dados ([settings/backup.md](settings/backup.md)).

## Dicas

- Cadastre o tênis antes de importar ou sincronizar as corridas novas, com o **Em uso desde** certo.
- Ao trocar de tênis, cadastre o novo como padrão e aposente o antigo quando parar de usá-lo.
- Tem dois pares em rodízio? Deixe o mais usado como padrão e troque o tênis no relatório das corridas do outro.

## Perguntas comuns

**Importei o `.zip` do Strava e o tênis novo não recebeu as corridas antigas. Por quê?**
É de propósito: só as corridas a partir do **Em uso desde** recebem o tênis padrão. Os km de antes ficam em **Distância já percorrida**. Se quiser as corridas antigas marcadas, use **Atribuir a corridas antigas** e diminua a **Distância já percorrida**.

**Corri hoje cedo e cadastrei o tênis à tarde. A corrida vai receber o tênis?**
Sim. O **Em uso desde** é um dia inteiro: valem todas as corridas daquele dia.

**A corrida entrou sem tênis. O que houve?**
Ou não havia tênis padrão, ou a corrida é de antes do **Em uso desde**, ou é uma caminhada, ou o arquivo não tem horário. Escolha o tênis no relatório da corrida.

**Por que o aviso não aparece em Hoje?**
Ele só aparece quando um tênis em uso passa de 90% do limite. Tênis aposentados não geram aviso.

## Veja também

- [Análise](analysis.md) · [Histórico](history.md) · [Hoje](today.md)
- [Sincronizar com o Strava](settings/strava.md)
- [Modelo de dados: `Shoe` (técnico)](../architecture/data-model.md#shoe)
- [Métricas e cálculos (técnico)](../architecture/analysis-and-metrics.md#tênis)
