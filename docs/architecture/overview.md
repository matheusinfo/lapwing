<!-- docs-tree: docs/architecture/overview.md | parent: docs/architecture/README.md -->
# Visão geral da arquitetura

> **Árvore:** [docs](../README.md) › [architecture](README.md) › overview
> **Resumo:** Shell da aplicação, roteador por hash, telas carregadas sob demanda, contrato `ScreenMount`, notificações entre telas e mapa de módulos.
> **Código:** `src/main.ts`, `src/app/router.ts`, `src/app/screen.ts`, `src/data/db.ts`, `src/pwa/`, `scripts/sw-plugin.ts`

## Shell (`index.html` + `src/main.ts`)

`index.html` contém o esqueleto fixo:

| Elemento | Papel |
|---|---|
| `nav#app-nav` | Menu lateral/inferior; `.nav-items` é preenchido por `renderNav()` a partir de `NAV_ITEMS` |
| `button#theme-toggle` | Alterna o tema em ciclo `system → light → dark` |
| `select#lang` | Idioma (`en` / `pt-BR`), chama `setLang()`; o rótulo acessível vem de `data-i18n-title="language"` (**Language** / **Idioma**) e o valor acompanha `onLangChange` (inclusive quando a restauração de backup troca o idioma) |
| `main#app-main` | Recebe a tela ativa dentro de um `div.screen` |
| `div#toast` | Alvo de `showToast()` |
| `<script>` inline | Aplica o tema salvo antes da primeira pintura (ver [theming.md](theming.md)) |

Ordem de inicialização em `main.ts`:

1. `import './style.css'`.
2. `import './app/legacy-storage'` — **precisa** vir antes de qualquer módulo que leia configurações (migra `route-maker:*` → `lapwing:*`).
3. Importa router, i18n, `dismissConfirms` e tema; renderiza o menu e o botão de tema.
4. Registra `hashchange` → `show()` e `onThemeChange` → remonta a tela.
5. Se `location.search` tem `state`, importa `data/strava` e chama `captureStravaRedirect()` antes do primeiro `show()`.
6. Só no build de produção (`import.meta.env.PROD`): `startPwa()` (`src/pwa/index.ts`) registra o service worker depois do `load` ([App instalável e service worker](#app-instalável-e-service-worker-srcpwa)). Nunca no `npm run dev` nem nos testes.

## Roteador por hash (`src/app/router.ts`)

URLs têm a forma `#/<caminho>?<query>`. `:nome` captura um segmento (decodificado com `decodeURIComponent`).

| Caminho | Item do menu (`nav`) | Módulo |
|---|---|---|
| `/today` (padrão, `DEFAULT_PATH`) | `today` | `screens/today` |
| `/routes` | `routes` | `screens/routes` |
| `/activity` | `activity` | `screens/activity` (importação + lista) |
| `/activity/:id` | `activity` | `screens/activity` (relatório) |
| `/training` | `training` | `screens/training` |
| `/history` | `history` | `screens/history` |
| `/compare`, `/compare/:a`, `/compare/:a/:b` | `history` | `screens/compare` |
| `/insights` | `insights` | `screens/insights` |
| `/gear` | `gear` | `screens/gear` |
| `/settings` | `settings` | `screens/settings` |

`NavId = 'today' | 'routes' | 'activity' | 'training' | 'history' | 'insights' | 'gear' | 'coach' | 'settings'`. Caminhos desconhecidos e o endereço vazio vão para `/today`, que também é o destino do logotipo do menu (`index.html`).

API exportada:

| Função | Descrição |
|---|---|
| `navigate(path)` | `location.hash = '#' + path` |
| `currentPath()` | Caminho sem query; `DEFAULT_PATH` se vazio |
| `currentQuery()` | `URLSearchParams` do que vem após `?` no hash |
| `matchRoute(path)` | `{ route, params }` ou `null` (número de segmentos precisa bater) |
| `NAV_ITEMS` | `{ id, path, label: MessageKey, icon }[]` do menu |
| `ROUTES` | `RouteDef[]` com `path`, `nav`, `load()` |

### Ciclo de `show()`

1. Sem rota correspondente → `navigate(DEFAULT_PATH)`.
2. **Mesma rota e mesmos params** (`JSON.stringify(params)`) → não faz nada. Mudar só a query (ex.: filtros em `#/history?q=…`) **não remonta** a tela; a própria tela escuta `hashchange` se precisar reagir.
3. Marca o item ativo do menu (`.nav-item.active`).
4. Incrementa `loadId`, chama `dismissConfirms()`, executa o cleanup da tela anterior e limpa `main`.
5. Mostra `t('loadingScreen')`, aguarda `route.load()` (import dinâmico → chunk separado no build).
6. Se `loadId` mudou nesse meio tempo, descarta. Senão chama `mod.mount(root, params)` e guarda o cleanup.
7. Erro de carregamento → `console.error` + `t('screenError')`.

Mudança de tema zera `currentRoute` e chama `show()`, forçando remontagem (gráficos e mapas leem cores na criação).

## Contrato `ScreenMount` (`src/app/screen.ts`)

```ts
export type ScreenMount = (root: HTMLElement, params: Record<string, string>) => void | (() => void);
```

- `root` é um `div.screen` vazio; `params` vêm do padrão da rota.
- O retorno é a função de cleanup, chamada na navegação. Ela deve liberar:
  - mapas (`map.remove()`), gráficos (`chart.destroy()`);
  - listeners em `window`/`document`, timers;
  - assinaturas `onLangChange` / `onDataChange` / `onThemePrefChange`;
  - classes adicionadas ao `root` (ex.: `root.classList.remove('his-root')`).
- Trabalho assíncrono deve checar um flag (`disposed`), um `AbortController` (`lifetime.signal`) ou um `loadId` antes de tocar no DOM.

Padrões usados nas telas:

| Padrão | Exemplo |
|---|---|
| Lista de `cleanups` + `AbortController` | `screens/routes/index.ts` |
| `disposed` + `loadId` | `screens/history/index.ts` (`reload()`) |
| Sub-montagens que retornam cleanup | `screens/settings/index.ts` (seções), `screens/activity/index.ts` (import vs. relatório) |

## Notificações entre telas e abas

`src/data/db.ts` emite um evento por store após cada escrita (`put`, `putMany`, `remove`, `putAndRemove`, `writeIfUnchanged` quando grava, `saveActivity`, `deleteActivity`, `bulkWrite`).

- `onDataChange(fn: (store: StoreName) => void)` → retorna a função que cancela.
- O evento vai aos listeners locais **e** para um `BroadcastChannel('lapwing-db')`, então outras abas abertas recebem o mesmo nome de store.
- `saveActivity`/`deleteActivity` notificam apenas `'activities'` (não `'tracks'`).

Stores que cada tela observa:

| Tela | Recarrega quando muda |
|---|---|
| activity (lista) | `activities` |
| training | `activities`, `plans`, `workouts` |
| history | `activities`, `settings` (recarga total); `plans`, `workouts` (extras) |
| compare | `activities`, `tracks`, `settings` |
| insights | `goals` (só metas); `activities`, `settings` (recarga total) |
| settings/backup | qualquer store (recontagem) |
| settings/zones | `settings` (só sem edição pendente nem cálculo em andamento) |
| settings/strava | `settings` (fora de carregamento/conexão/sincronização) |

## App instalável e service worker (`src/pwa/`)

O app é um PWA: `public/manifest.webmanifest` (todas as URLs relativas à base: `start_url: "./#/today"`, `scope: "./"`), ícones em `public/icons/` (gerados de `icon.svg` por `node scripts/make-icons.mjs`) e um service worker escrito à mão. Guia do usuário: [Instalar o app](../getting-started/install-app.md).

| Arquivo | Papel |
|---|---|
| `scripts/sw-plugin.ts` | Plugin do Vite (`apply: 'build'`). No `closeBundle`, lista **todos** os arquivos do `outDir` (menos `sw.js`), empacota `src/pwa/sw.ts` com o rolldown num script clássico e grava `dist/sw.js` começando por `self.__LAPWING_SW__ = { build, precache }`. `build` é um hash do conteúdo dos arquivos e do código do worker: o mesmo código gera o mesmo `sw.js` (deploy sem mudança não oferece atualização). |
| `src/pwa/sw-core.ts` | Lógica pura, testada no Node: `routeRequest`, nomes de cache, `cachesToDelete`, `pageIsCurrent`, `indexAssets`, `precacheEntries`, `sharedFiles`, `shareRedirect` |
| `src/pwa/sw.ts` | O worker (eventos `install`, `activate`, `fetch`, `message`). O lib DOM não tem tipos de service worker; os poucos usados são declarados no arquivo |
| `src/pwa/update.ts` | Lado da página das atualizações (`watchUpdates`) e a regra de atualização automática (`shouldAutoUpdate`) |
| `src/pwa/banner.ts`, `i18n.ts`, `pwa.css` | Aviso **Nova versão disponível → Atualizar** (prefixo CSS `pwa-`) |
| `src/pwa/shared-files.ts` | Arquivos compartilhados (Android) ou abertos com o app (computador, `launchQueue`), lidos pela tela Análise |
| `src/pwa/index.ts` | `startPwa()`: registro (`updateViaCache: 'none'`), verificações de versão, `launchQueue`, recarga única em `vite:preloadError` |

### Caches (Cache Storage)

Os nomes levam o caminho base, para duas cópias do app no mesmo domínio não se misturarem.

| Cache | Conteúdo |
|---|---|
| `lapwing-precache:<base>:<build>` | Todos os arquivos de um build (index.html, chunks, CSS, worker do MapLibre `.mjs`, manifesto, ícones), baixados no `install` com `cache: 'no-cache'`. O install falha se o `index.html` baixado for de outro build (deploy no meio). |
| `lapwing-meta:<base>` | Controle do worker: hora de instalação de cada precache e, por aba aberta (`clientId`), os scripts/estilos do build que ela roda |
| `lapwing-shared:<base>` | Arquivos recebidos pelo share target até a importação terminar |

### Requisições (`routeRequest`)

| Requisição | Estratégia |
|---|---|
| Navegação para a base ou `index.html` (com qualquer query, ex.: retorno do Strava `/?state=…&code=…`) | Rede primeiro com a requisição intacta; se falhar, não for OK (deploy esvaziando o `dist/`) ou passar de 5 s, o `index.html` do precache do próprio worker |
| `GET` em `<base>assets/…` e nos outros arquivos do precache | Cache primeiro: precache atual, depois um precache antigo ainda mantido, depois a rede |
| `POST <base>share-target` | Share target (abaixo) |
| Todo o resto: `/api/` e `<base>api/` (sincronização e treinador, inclusive o streaming NDJSON), outras origens (OpenFreeMap, BRouter, Strava), outros métodos, outras navegações | Não intercepta (`respondWith` não é chamado) |

### Atualizações sem quebrar a página aberta

Cada deploy apaga o `dist/` antigo, e as telas são chunks carregados sob demanda. Por isso o worker novo **nunca** se ativa sozinho (`skipWaiting` só a pedido) e nenhum precache em uso é apagado:

1. Ao iniciar, a página manda `MSG_HELLO` com seus scripts e estilos (`pageAssets`) ao worker no controle e ao que estiver esperando. O worker responde se a página é do build dele (`pageIsCurrent`) e grava a página no `lapwing-meta`.
2. Worker esperando **é** o build da página (ela veio da rede depois do deploy): a página manda `MSG_SKIP_WAITING`; nada recarrega.
3. Worker esperando é **mais novo**, ou outra aba ativou um build mais novo (`controllerchange`) que não é o desta página: a página fica "desatualizada", mostra o aviso e continua funcionando com o precache antigo.
4. **Atualizar**: `MSG_SKIP_WAITING` ao worker esperando e recarga no `controllerchange` (ou recarga direta, se o novo já está no controle).
5. No `activate`, o worker apaga os precaches antigos, menos os que alguma aba viva ainda roda (`clients.get(id)` dos registros do meta) e os instalados depois dele (`cachesToDelete`); depois chama `clients.claim()`, que só muda algo para páginas sem controle (a primeira visita), já que as controladas passaram para ele no `skipWaiting`.

Regra automática (`shouldAutoUpdate`): página desatualizada na tela **Hoje**, sem `dialog[open]`, e oculta (`document.hidden`) ou sem entrada (ponteiro, tecla, roda, toque) há 5 min (`IDLE_MS`). Verificada a cada 30 s e ao ficar oculta. A página procura versão nova (`registration.update()`) ao voltar a ficar visível e a cada hora.

Rede de segurança para páginas sem controle (navegador sem service worker, recarga forçada): no evento `vite:preloadError` (chunk sumiu), `startPwa` recarrega uma vez por minuto no máximo (`sessionStorage` `lapwing:chunk-reload`).

### Share target e "Abrir com"

O manifesto declara `share_target` (`POST multipart/form-data`, campo `files`, `.gpx .fit .tcx .zip .gz` e tipos MIME, inclusive `application/octet-stream`) e `file_handlers`. O worker lê o `formData()`, guarda os arquivos em `lapwing-shared:<base>` (nome em `x-lapwing-name`) e responde `303` para `./#/activity?shared=1` (`=0` se nada chegou). A tela Análise vê `shared` na URL, troca o endereço por `#/activity` (`history.replaceState`), pega os arquivos (`takeSharedFiles`), chama a mesma importação de um drop (sem filtrar por nome: `importActivityFiles` reconhece pelo conteúdo) e os apaga ao terminar, em qualquer resultado. No computador, `launchQueue` entrega os arquivos em memória pelo mesmo caminho (`addLaunchedFiles`).

## Mapa de dependências

```
                   index.html
                       │
                   src/main.ts ──► app/legacy-storage (efeito colateral)
                       │
          ┌────────────┼──────────────┬──────────────┐
     app/router     i18n/index     ui/theme      ui/confirm
          │ import() dinâmico
          ▼
   screens/<tela>/index.ts  (mount)
      │        │         │            │
      │        │         │            └─► ui/{toast,confirm,chart-theme} ─► chart.js
      │        │         └─► map/base ─► maplibre-gl, ui/theme
      │        └─► i18n (defineMessages), format.ts
      ▼
   data/ ─────────────► gpx/parse (GpxError), geo.ts
   (db, types, analysis, metrics, import, parse-activity, parse-fit, parse-tcx,
    strava-archive, zip, gzip, shoes, strava, backup)

Dependências entre telas (só módulos puros):
   compare  ──► activity/{calc,charts,dom}
   history  ──► training/{dates,matching,types}
   insights ──► history/{aggregate,efforts}
```

Regras: `data/` não importa telas; telas não importam `main.ts`; `src/types.ts` (`LngLat`, `Coord`) é usado por `geo.ts`, `gpx/` e pelo editor de rotas.

## Árvore de `src/`

```
src/
├── main.ts                 shell: menu, idioma, botão de tema, show() e retorno do Strava
├── style.css               tokens de cor, shell e blocos CSS compartilhados
├── types.ts                LngLat [lon, lat] e Coord [lon, lat, ele?]
├── geo.ts                  haversine, distância, ganho/perda de altitude, bounds, ponto mais próximo
├── format.ts               formatação de distância, duração, pace, número, data (Intl)
├── vite-env.d.ts           tipos do Vite
├── app/
│   ├── router.ts           ROUTES, NAV_ITEMS, navigate, currentPath, currentQuery, matchRoute
│   ├── screen.ts           tipo ScreenMount
│   └── legacy-storage.ts   migra chaves route-maker: → lapwing:
├── data/
│   ├── types.ts            TrackPoint, Activity, ActivitySummary, Shoe, AthleteSettings
│   ├── db.ts               IndexedDB, onDataChange, acesso genérico e em lote, migração do DB antigo
│   ├── parse-activity.ts   GPX de atividade (hr, cad, temp, power)
│   ├── parse-fit.ts        FIT de atividade (decodificador próprio); dropAltitudePlaceholders
│   ├── parse-tcx.ts        TCX de atividade
│   ├── analysis.ts         distância/tempo em movimento cumulativos, bestEffort, computeSummary
│   ├── metrics.ts          zonas de FC, TRIMP
│   ├── zones.ts            zonas de FC e de pace (bpm/s por km), zonas de Friel, tempo em cada zona
│   ├── import.ts           importActivityFiles: GPX/FIT/TCX (+ .gz) e ZIP; detecção de formato e de duplicatas
│   ├── strava-archive.ts   .zip de exportação da conta do Strava (activities.csv + activities/); carregado sob demanda
│   ├── zip.ts              leitor de ZIP por fatias do Blob (stored/deflate, ZIP64, CRC-32)
│   ├── gzip.ts             gunzip/deflate-raw com DecompressionStream
│   ├── shoes.ts            tênis: CRUD, estatísticas, avisos, tênis padrão na importação (shoeForImport)
│   ├── strava.ts           OAuth e sincronização com o Strava
│   ├── routes.ts           rotas salvas (store routes): acesso, rota aberta, migração do rascunho antigo
│   └── backup.ts           backup/restauração JSON (+ gzip)
├── gpx/
│   ├── parse.ts            GPX de rota → Coord[]; GpxError('invalid' | 'empty')
│   └── export.ts           Coord[] → GPX 1.1; fileNameFor, downloadGpx
├── i18n/
│   ├── index.ts            t, defineMessages, setLang, onLangChange, translateDom
│   ├── en.ts               dicionário global (MessageKey)
│   └── pt-BR.ts            dicionário global em português
├── map/base.ts             worker do MapLibre, createBaseMap, whenLoaded, estilos OpenFreeMap
├── pwa/                    app instalável: service worker (sw.ts + sw-core.ts), atualizações, arquivos compartilhados
├── ui/
│   ├── theme.ts            preferência de tema, data-theme, cssVar
│   ├── chart-theme.ts      Chart.js registrado + cores dos tokens
│   ├── confirm.ts          confirmDialog, dismissConfirms
│   └── toast.ts            showToast
└── screens/
    ├── routes/             editor de rotas (prefixo CSS rm-); route/{state,editor,router}.ts, session.ts (rota aberta), library.ts (Minhas rotas)
    ├── activity/           importação e relatório de corrida (act-)
    ├── training/           planos, treinos estruturados, exportações (trn-)
    ├── history/            tendências, recordes, filtros na URL (his-)
    ├── compare/            duas corridas lado a lado (cmp-)
    ├── insights/           metas, previsões, alertas de sobrecarga (ins-)
    ├── gear/               tênis: quilometragem, desgaste, avisos (gear-)
    └── settings/           aparência (ap-), zonas de treino (zn-), Strava (strava), backup (bk-), página (set-)
```

## Veja também

- [Modelo de dados](data-model.md)
- [Componentes de UI](ui-components.md)
- [Como adicionar uma tela](../development/adding-a-screen.md)
- [Convenções](../development/conventions.md)
