<!-- docs-tree: docs/getting-started/install-app.md | parent: docs/getting-started/README.md -->
# Instalar o app no celular e no computador

> **Árvore:** [docs](../README.md) › [getting-started](README.md) › install-app
> **Resumo:** Instalar o Lapwing como app (Android, iPhone, computador), usar sem internet e seus limites, mandar um .fit/.gpx de outro app direto para o Lapwing e como chegam as versões novas.
> **Tela:** todas · **Código:** `public/manifest.webmanifest`, `src/pwa/`, `scripts/sw-plugin.ts`, `docker/nginx.conf`

## Para que serve

O Lapwing é um site, mas pode ser **instalado** como app: ganha um ícone na tela inicial (ou no menu do computador), abre numa janela própria, sem barra de endereço, direto na tela **Hoje**, e funciona **sem internet** depois da primeira visita.

Instalar não muda onde ficam seus dados: eles continuam no navegador do aparelho ([Privacidade](../privacy.md)). Nada é enviado a uma loja de apps.

## O que é preciso

- O site precisa estar em **HTTPS** (ou ser aberto em `localhost`). Num endereço `http://` comum o app funciona, mas não pode ser instalado nem usado offline. No Docker, coloque um proxy com HTTPS na frente ([Rodar com Docker](docker.md#https-e-proxy-reverso)).
- Atrás de um login na frente do site (por exemplo, Cloudflare Access), o app continua instalável: o manifesto é pedido com os cookies da sessão. Quando a sessão expira, abrir o app leva de novo à tela de login; depois de entrar, as atualizações voltam a chegar.
- Abrir o site uma vez com internet. Nessa visita o navegador baixa o app inteiro (cerca de 2,5 MB) para usar offline.

## Android

1. Abra o Lapwing no **Chrome**.
2. Toque no menu **⋮** e em **Instalar app** (em algumas versões, **Adicionar à tela inicial → Instalar**).
3. O ícone laranja aparece na tela inicial e na lista de apps.

O app instalado usa os mesmos dados do Lapwing aberto no Chrome.

## iPhone e iPad

1. Abra o Lapwing no **Safari**.
2. Toque em **Compartilhar** (o quadrado com a seta) e em **Adicionar à Tela de Início**.
3. Confirme o nome **Lapwing** e toque em **Adicionar**.

Cuidados no iPhone:

- O app da tela de início tem **dados separados** do Safari: ele abre vazio. Para levar suas corridas, faça um [backup](../features/settings/backup.md) no Safari e restaure no app (ou use a [sincronização](../features/settings/sync.md), se o site tiver).
- O iPhone **não** oferece o Lapwing na folha de compartilhamento (veja abaixo). Para importar, use **Análise → escolher arquivos**.

## Computador (Chrome ou Edge)

1. Abra o Lapwing.
2. Clique no ícone de instalar na barra de endereço (um monitor com uma seta) ou, no menu, em **Transmitir, salvar e compartilhar → Instalar página como app** (Chrome) / **Apps → Instalar este site como um app** (Edge).

Depois de instalado, o sistema passa a oferecer **Abrir com → Lapwing** para arquivos `.gpx`, `.fit`, `.tcx`, `.gz` e `.zip`: o app abre em **Análise** e importa os arquivos, como se você os soltasse na página. O navegador pergunta uma vez se o Lapwing pode abrir esses arquivos.

## Usar sem internet

Depois da primeira visita, o app abre e funciona sem conexão, inclusive no modo avião:

| Funciona offline | Precisa de internet |
|---|---|
| Hoje, Treinos, Histórico, Comparar, Metas, Ajustes | **Mapas** (as "peças" do mapa vêm do OpenFreeMap) |
| Importar arquivos GPX, FIT, TCX e o `.zip` do Strava | **Cálculo de caminhos** no editor de rotas (BRouter): sem internet o trecho vira reta |
| Relatórios de corrida (números, gráficos, parciais, zonas) | **Strava** (conectar e sincronizar) |
| Baixar o treino do dia em FIT, exportar planos, backup | **Sincronização** e **Treinador**, que falam com o servidor do site |

Sem internet, o relatório e a comparação mostram tudo, menos o mapa. Quando a conexão volta, recarregue a tela para o mapa aparecer.

Com internet, o app sempre pergunta ao site primeiro e só usa a cópia guardada se o site não responder (em até 5 segundos).

## Compartilhar um arquivo de corrida com o Lapwing (Android)

Com o app **instalado** no Android, o Lapwing aparece na folha de compartilhamento para arquivos `.gpx`, `.fit`, `.tcx`, `.zip` e `.gz`:

1. Em outro app, escolha **Compartilhar** no arquivo da atividade (não num link).
2. Escolha **Lapwing**.
3. O app abre em **Análise** e importa como se você tivesse soltado o arquivo: com um arquivo, abre o relatório; com vários, mostra o progresso e o **Resultado da importação**. Corridas que já estavam no app são puladas.

De onde costuma funcionar:

- **Arquivos** (Files do Google ou o gerenciador de arquivos do celular), com um `.fit`/`.gpx` baixado: toque e segure o arquivo, **Compartilhar → Lapwing**.
- **Garmin Connect**, **Strava** e outros apps de relógio: só quando o app compartilha **o arquivo** da atividade. Se ele compartilha um link ou uma imagem (o app do Strava, por exemplo), baixe o arquivo pelo site (no Strava, **⋯ → Exportar GPX**; no Garmin Connect, **Exportar original**) e compartilhe-o pelo app **Arquivos**.

Os arquivos ficam guardados no aparelho só até a importação terminar, e são apagados em seguida, deu certo ou não. Se aparecer **Não foi possível receber os arquivos compartilhados**, compartilhe de novo ou solte o arquivo na página.

## Como chegam as atualizações

Quando sai uma versão nova do Lapwing:

1. O app percebe sozinho: ao abrir, ao voltar para ele e a cada hora com ele aberto.
2. A versão nova é baixada em segundo plano. Enquanto isso, a versão aberta **continua funcionando normalmente**, inclusive as telas que você ainda não abriu.
3. Aparece no canto da tela **Nova versão disponível** com o botão **Atualizar**. Tocar em **Atualizar** recarrega o app já na versão nova. **Depois** (×) esconde o aviso até a próxima vez que o app for aberto.

O app só se atualiza **sozinho** (sem o botão) quando está na tela **Hoje**, sem nenhuma janela de diálogo aberta, e:

- fica **5 minutos sem ninguém tocar** (o tablet ou display na parede que fica o dia todo em **Hoje**), ou
- vai para **segundo plano** (você troca de app ou de aba).

Nas outras telas ele nunca recarrega sozinho, para não perder o que você está fazendo; o aviso fica esperando. Fechar todas as janelas do Lapwing também faz a versão nova valer na próxima abertura.

Com várias abas ou janelas do Lapwing abertas:

- Uma aba **aberta depois** da versão nova já vem nela, e a versão nova passa a valer para o app sem aviso nessa aba.
- As abas **antigas** continuam na versão anterior, funcionando (inclusive telas ainda não abertas), e mostram o aviso. A que estiver em **Hoje** se atualiza sozinha pela regra acima.
- Tocar em **Atualizar** numa aba não recarrega as outras.
- Quando a versão nova muda o formato do banco de dados do navegador, as duas versões não podem usá-lo ao mesmo tempo:
  - a aba **nova** mostra **O Lapwing foi atualizado. Feche ou recarregue as outras abas do Lapwing para continuar.** e espera (nada é gravado enquanto isso); assim que as abas antigas fecham ou recarregam, o aviso some e a tela carrega;
  - uma aba antiga que já tenha esse cuidado larga o banco para a nova e mostra **O Lapwing foi atualizado em outra aba** com **Recarregar**; se estiver em segundo plano, recarrega sozinha. Abas de versões anteriores a este aviso não fazem isso: feche ou recarregue-as.

## Problemas comuns

| Sintoma | O que fazer |
|---|---|
| Não aparece a opção de instalar | Confira se o endereço começa com `https://`. No iPhone, use o Safari. No Firefox do computador não há instalação; use Chrome ou Edge. |
| O Lapwing não aparece ao compartilhar | Só no Android e com o app instalado. Confira se o app compartilha o arquivo (e não um link) e se a extensão é `.gpx`, `.fit`, `.tcx`, `.zip` ou `.gz`. |
| No iPhone, o app instalado está vazio | É normal: os dados do app da tela de início são separados dos do Safari. Use backup e restauração. |
| O mapa fica em branco | Sem internet não há mapa. Os números e gráficos continuam lá. |
| Quero forçar a versão nova | Feche todas as janelas do Lapwing e abra de novo, ou toque em **Atualizar** quando o aviso aparecer. |

## Veja também

- [Privacidade](../privacy.md)
- [Análise: importar corridas](../features/analysis.md)
- [Hoje](../features/today.md)
- [Rodar com Docker](docker.md)
- [Visão geral da arquitetura](../architecture/overview.md#app-instalável-e-service-worker-srcpwa)
