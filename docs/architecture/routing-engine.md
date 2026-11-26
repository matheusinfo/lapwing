<!-- docs-tree: docs/architecture/routing-engine.md | parent: docs/architecture/README.md -->
# Motor do editor de rotas

> **Árvore:** [docs](../README.md) › [architecture](README.md) › routing-engine
> **Resumo:** Internos do editor de rotas: invariante do `RouteState`, tipos e status de segmento, `RoutingQueue`, BRouter `shortest`, `chooseGeometry`, snapping e histórico de undo compartilhado.
> **Código:** `src/screens/routes/route/state.ts`, `src/screens/routes/route/router.ts`, `src/screens/routes/route/editor.ts`, `src/screens/routes/map.ts`, `src/screens/routes/index.ts`, `src/screens/routes/session.ts`, `src/screens/routes/background.ts`, `src/screens/routes/library.ts`, `src/data/routes.ts`

## Peças

| Módulo | Classe/função | Responsabilidade |
|---|---|---|
| `route/state.ts` | `RouteState` | Waypoints, segmentos, undo/redo, listeners |
| `route/editor.ts` | `RouteEditor` | Cliques no mapa, marcadores, edições (cada uma = um passo de undo) |
| `route/router.ts` | `RoutingQueue`, `routeSegment`, `chooseGeometry` | Requisições ao BRouter, cancelamento, escolha de geometria, snapping |
| `map.ts` | `createRouteMap`, `setRouteData` | Mapa, camadas da rota, vista salva |
| `index.ts` | `mount` | Liga tudo, abre/salva a rota na store `routes`, GPX abrir/exportar, link `?id=` |
| `session.ts` | `OpenRoute` | A rota aberta e seu registro: quando gravar (nome ou 2+ pontos, só se mudou) e quando apagar ao sair |
| `background.ts` | `finishRouting`, `cancelFinishing`, `resumeFinishing` | Termina o roteamento de uma rota deixada com caminhos pendentes e grava o resultado no registro dela ([abaixo](#rota-deixada-no-meio-do-roteamento)) |
| `library.ts` | `createLibrary` | A lista **Minhas rotas** (abrir, renomear, excluir, nova) |

Fluxo a cada mudança (registrado após `ready`):

```
state.change(mutate) ─► emit() ─► routing.sync()     (inicia/cancela requisições)
                               ├► editor.render()    (setRouteData + marcadores)
                               ├► refreshPanel()     (estatísticas + toolbar)
                               └► scheduleSave: 300 ms → OpenRoute.save (store routes)
```

## Invariante do `RouteState`

> `segments[i]` liga `waypoints[i]` a `waypoints[i + 1]`, logo `segments.length === max(0, waypoints.length - 1)`.

- Toda mutação passa por `state.change(mutate)`: tira snapshot para undo, limpa redo, aplica, emite.
- `load(waypoints, segments)` substitui a rota e zera o histórico de undo/redo (ao abrir uma rota salva, uma rota nova ou um GPX: desfazer nunca traz pontos de outra rota).
- `track()` concatena `coords` de todos os segmentos sem repetir o ponto de junção (`joinSegments` em `data/routes.ts`).
- Histórico: `MAX_HISTORY = 100` snapshots.

## Segmentos

```ts
interface Segment { from: LngLat; to: LngLat; kind: SegmentKind; status: SegmentStatus; coords: Coord[] }
```

| `kind` | Origem | Comportamento |
|---|---|---|
| `routed` | Todo segmento novo | Pedido ao BRouter; vira o caminho ou uma reta se o caminho for quase igual |
| `straight` | Botão direito na linha | Reta forçada pelo usuário; continua reta ao mover pontas |
| `imported` | GPX aberto | Geometria exata do arquivo; ao mover uma ponta, vira `routed` |

| `status` | Significado | Desenho (`map.ts`) |
|---|---|---|
| `ready` | `coords` finais | `route-line` laranja sólida |
| `pending` | Aguardando BRouter; `coords` = reta provisória `[from, to]` | `route-dashed` cinza tracejada |
| `failed` | BRouter falhou; mantém a reta como fallback | `route-dashed` laranja tracejada |

Camadas do mapa: `route-casing` (halo, `--map-casing`), `route-line`, `route-dashed`, `route-hit` (linha invisível de 20 px para cliques; `ROUTE_HIT_LAYER`). Cada feature carrega `properties: { status, index }`.

## Edições (`RouteEditor`)

| Ação | Método | Efeito |
|---|---|---|
| Clique no mapa (fora da linha) | `addPoint(p)` | Novo waypoint + segmento `routed/pending` a partir do último |
| Clique na linha | `insertAt(hit)` | Divide o segmento no ponto mais próximo (`nearestOnSegments`), **sem** re-rotear |
| Arrastar marcador | `moveWaypoint(i, p)` | Reconstrói os dois segmentos vizinhos (`rebuild`); durante o arrasto, `previewMove` desenha retas tracejadas |
| Botão direito / toque longo (600 ms) no marcador | `deleteWaypoint(i)` | Remove; no meio, une vizinhos com um novo segmento `routed`; ignora segundo delete em < 1 s |
| Botão direito na linha | `toggleStraight(i)` | `straight ↔ routed/pending` |
| Fechar circuito | `closeLoop()` | `addPoint(waypoints[0])`; requer ≥ 2 pontos e não ser circuito |
| Inverter | `reverse()` | Inverte waypoints, segmentos, `from/to` e `coords` |
| Limpar | `clear()` | Esvazia (desfazível) |
| Abrir GPX | `importedRoute(coords)` (`route/state.ts`) + `state.load` | Uma rota salva nova: dois waypoints + um segmento `imported/ready`, histórico zerado |

Circuito (`isLoop()`): mais de 2 waypoints e o primeiro igual ao último. Mostra um marcador único (`wp-loop`, o último fica `wp-hidden`); mover o início move também o fim. `doubleClickZoom` fica desligado para não criar dois pontos e dar zoom.

## `RoutingQueue`

- `sync()` (chamado em todo `emit`):
  1. Aborta requisições de segmentos que não estão mais em `state.segments`.
  2. Inicia requisições para segmentos `routed` + `pending` sem requisição, até `MAX_CONCURRENT = 4`.
- Ao concluir: aplica `chooseGeometry`, marca `ready` e, se usou o caminho roteado, chama `snapEnds`. Em erro (não abortado): `failed` + callback `onFailure` (toast `routeFailed`). No `finally`, `state.emit()` redesenha e libera vagas.
- `busy` → `inflight.size > 0` (mostra `t('routing')` no painel).
- `cancel()` aborta todas as requisições sem emitir nada (o editor está fechando).

### Requisição ao BRouter (`routeSegment`)

| Parâmetro | Valor |
|---|---|
| URL | `https://brouter.de/brouter` |
| `lonlats` | `lon,lat\|lon,lat` |
| `profile` | `shortest` (caminho mais direto por vias mapeadas) |
| `alternativeidx` | `0` |
| `format` | `geojson` |
| Timeout | `AbortSignal.timeout(15_000)` combinado ao sinal da fila (`AbortSignal.any`) |
| Cache | `Map` em memória por par de pontos com 6 casas decimais (vida da página) |

Resposta: `features[0].geometry.coordinates` → `Coord[]` (altitude quando finita). Status HTTP não-OK ou menos de 2 pontos → erro.

### `chooseGeometry(from, to, routed)`

| Constante | Valor | Regra |
|---|---|---|
| `STRAIGHT_MIN_DISTANCE` | 30 m | Segmento mais curto que isso → sempre reta |
| `STRAIGHT_RATIO` | 1,12 | Caminho ≤ 1,12 × distância direta → reta |

A reta preserva as altitudes que o BRouter informou nas pontas. Caso contrário, usa o caminho completo.

### Snapping (`snapEnds`)

Só quando o caminho roteado é usado. Para cada ponta:

| Distância waypoint → início/fim do caminho | Ação |
|---|---|
| 0 | nada |
| ≤ `SNAP_MAX_DISTANCE` (50 m) | Move o waypoint para a ponta do caminho e ajusta a ponta dos segmentos vizinhos (`moveEnd`); em circuito, move início e fim juntos |
| > 50 m | Waypoint fica; o caminho é estendido com uma reta até ele |

`moveEnd` não altera `coords` de vizinhos `pending` (receberão novas coords ao concluir).

## Histórico de undo compartilhado

- O snapshot copia **os arrays**, mas compartilha os objetos `Segment` e as tuplas de waypoint.
- Edições nunca mudam esses objetos no lugar; criam novos.
- Já a fila **muta no lugar** (`seg.coords`, `seg.status`, tuplas no snapping). Assim, quando uma requisição termina, o resultado aparece também nos snapshots de undo/redo e nunca volta um placeholder obsoleto.
- Depois de restaurar do storage os segmentos podem ter cópias das tuplas; por isso `snapEnds` atualiza `from`/`to` dos vizinhos explicitamente.

## Persistência e ciclo de vida

- A rota aberta é gravada na store `routes` 300 ms após a última mudança, só se nome, waypoints ou segmentos mudaram desde o último carregamento ou gravação ([data-model.md](data-model.md#rotas-salvas-srcdatatypests)); no unmount (inclusive troca de tema) e no `pagehide` um salvamento pendente é feito na hora.
- Abrir outra rota grava antes a atual (`OpenRoute.leave`). Mudanças na store vindas de outra aba ou aparelho (`onDataChange('routes')`) recarregam a rota aberta se ela não tem edições por gravar.
- Segmentos restaurados com `status: 'pending'` são re-roteados no primeiro `sync()`.
- A edição de rotas nunca depende de sucesso do roteamento: falha vira reta `failed`.

### Rota deixada no meio do roteamento

Trocar de rota (`state.load`) ou desmontar a tela (`routing.cancel()`) aborta as requisições da fila do editor, e a rota deixada fica gravada com a reta provisória (`pending`). Para ela não esperar ser aberta de novo (e então mudar `updatedAt` e subir na lista), `background.ts` termina o roteamento fora do editor:

| Quando | Quem chama |
|---|---|
| Abrir outra rota, **Nova rota**, abrir GPX | `leaveCurrent()` em `index.ts`, se a rota deixada tem segmento `routed` + `pending` |
| Sair da tela (inclusive troca de tema) | Cleanup do `mount`, se a rota aberta está salva e tem segmento pendente |
| Recarregar a página no meio | `resumeFinishing(openId)` depois de abrir a primeira rota: retoma os ids guardados em `sessionStorage['lapwing:route-jobs']` (menos a rota aberta) |

O trabalho (`finishRouting(id, after)`):

1. Espera `after`: a gravação feita ao sair (`OpenRoute.leave`) e qualquer gravação anterior ainda em curso (`OpenRoute.settled()`).
2. Lê o registro. Sem segmento pendente, inválido ou apagado: nada a fazer.
3. Roteia uma cópia com um `RouteState` e um `RoutingQueue` próprios, como o editor (`chooseGeometry`, snapping, até 4 requisições, `sync()` a cada emit). As requisições abortadas na troca são feitas de novo.
4. Falha do BRouter: silenciosa (sem toast; ninguém está olhando a rota) e o segmento **volta a `pending`** (não grava `failed`), para ser tentado de novo quando a rota for aberta. Se nenhum segmento achou caminho, não grava nada.
5. Grava com `replaceRoute(atual, novo)` (`writeIfUnchanged` numa transação) só se `waypoints` e `segments` do registro ainda são os que foram roteados. Uma edição feita no meio-tempo (aqui, em outra aba, ou vinda da sincronização) ganha; um novo nome é mantido; uma rota apagada não volta. Até 3 tentativas se outra gravação cair entre a leitura e a escrita.
6. Recalcula `distance` e `elevationGain` e usa `updatedAt + 1`: continua sendo a hora da edição (a lista não muda de ordem nem de data), mas outras abas veem uma versão nova (`checkOpenRoute` compara `updatedAt`).

Uma recarga corta as requisições enquanto os scripts da página ainda rodam (durante o `pagehide`), e o trabalho falha como numa falha do BRouter. Por isso um trabalho que falhou só sai de `lapwing:route-jobs` 1 s depois (`FORGET_FAILED_MS`): um timer nunca roda numa página descarregada, então depois de uma recarga o id continua lá para a página nova retomar.

Abrir a rota no editor (`show()`) chama `cancelFinishing(id)`: o editor roteia o que ainda estiver pendente. Os trabalhos pertencem à página (sobrevivem ao unmount da tela), não ao `mount`. Fechar a aba no meio perde o trabalho; a rota fica `pending` e é roteada quando for aberta (a gravação desse caso muda `updatedAt` como qualquer outra). Recarregar a página com a rota ainda aberta também não precisa de trabalho: ela é reaberta e roteada pelo editor.

## Veja também

- [Serviços externos](external-services.md#brouter)
- [Comandos e atalhos](../reference/commands.md)
- [Guia: rotas](../features/routes.md)
- [Testes](../development/testing.md) (`tests/route-router.test.ts`)
