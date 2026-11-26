<!-- docs-tree: docs/architecture/storage-and-migration.md | parent: docs/architecture/README.md -->
# Armazenamento e migração

> **Árvore:** [docs](../README.md) › [architecture](README.md) › storage-and-migration
> **Resumo:** Todas as chaves de `localStorage`/`sessionStorage`, as migrações (Route Maker → Lapwing, rascunho do editor → rotas salvas) e a compatibilidade de backups.
> **Código:** `src/app/legacy-storage.ts`, `src/data/db.ts`, `src/data/routes.ts`, `src/data/backup.ts`, `src/data/strava.ts`

## Onde cada dado vive

| Mecanismo | Conteúdo |
|---|---|
| IndexedDB `lapwing` | Atividades, trilhas, planos, treinos, configurações, tênis, metas, rotas salvas ([data-model.md](data-model.md)) |
| `localStorage` (`lapwing:*`) | Preferências e qual rota está aberta no editor |
| `sessionStorage` (`lapwing:*`) | Estado temporário do OAuth do Strava, recarga por chunk ausente, rotas com roteamento em segundo plano |
| `BroadcastChannel('lapwing-db')` | Só mensagens (nome da store alterada), nada persistido |
| Cache Storage (`lapwing-precache:*`, `lapwing-meta:*`, `lapwing-shared:*`) | Cópia offline do app, controle do service worker e arquivos compartilhados à espera da importação ([overview.md](overview.md#caches-cache-storage)); nunca dados do usuário nem respostas de rede |
| Memória | Cache de rotas do BRouter (`router.ts`), cache de melhores esforços (`history/efforts.ts`) |

Todo acesso a storage é envolvido em `try/catch`: em modo privado ou com storage bloqueado o app continua funcionando, só sem persistir preferências.

## Chaves de `localStorage`

| Chave | Módulo | Valor |
|---|---|---|
| `lapwing:lang` | `src/i18n/index.ts` | `'en'` ou `'pt-BR'` (texto puro) |
| `lapwing:theme` | `src/ui/theme.ts`, script inline de `index.html` | `'system'`, `'light'` ou `'dark'` |
| `lapwing:route-id` | `src/data/routes.ts` | id (texto puro) da rota salva aberta no editor deste aparelho; ausente com uma rota nova ainda não guardada. Lido também pela ferramenta `get_current_route` do treinador |
| `lapwing:route-migration` | `src/data/routes.ts` | Temporária: id escolhido para o rascunho antigo durante a migração (ver abaixo) |
| `lapwing:route`, `lapwing:name` | — | **Não usadas mais.** Rascunho único das versões antigas (`{ waypoints, segments }` e o nome em JSON); viram uma rota salva e são removidas |
| `lapwing:view` | `src/screens/routes/map.ts` | JSON `{ center: [lng, lat], zoom }` (salvo em `moveend`) |
| `lapwing:pace` | `src/screens/routes/stats.ts` | Texto do campo de pace (ex.: `6:00`), padrão `6:00` |
| `lapwing:insights-window` | `src/screens/insights/index.ts` | `'all'` ou `'90d'` |
| `lapwing:training:active-plan` | `src/screens/training/active-plan.ts` | id do plano ativo (escolhido em Treinos, lido também pela tela Hoje) |
| `lapwing:training:week-span` | `src/screens/training/index.ts` | semanas exibidas na tela de treinos (`1` ou `2`) |

O editor só abre uma rota salva que respeita `segments.length === waypoints.length - 1` (invariante de [routing-engine.md](routing-engine.md); `isValidRoute` em `data/routes.ts`).

## Chaves de `sessionStorage`

| Chave | Módulo | Valor | Vida útil |
|---|---|---|---|
| `lapwing:strava-state` | `src/data/strava.ts` | 16 bytes aleatórios em hex (`state` do OAuth) | De `startAuthorization()` até `captureStravaRedirect()` |
| `lapwing:strava-pending` | `src/data/strava.ts` | JSON `PendingAuth`: `{ code, scope }` ou `{ error: 'denied' \| 'state' }` | Até `takePendingAuth()` na tela de configurações |
| `lapwing:chunk-reload` | `src/pwa/index.ts` | Hora (epoch ms) da última recarga por chunk ausente (`vite:preloadError`) | Evita recarregar mais de uma vez por minuto |
| `lapwing:route-jobs` | `src/screens/routes/background.ts` | JSON: ids das rotas deixadas no meio do roteamento cujo caminho ainda está sendo buscado em segundo plano ([routing-engine.md](routing-engine.md#rota-deixada-no-meio-do-roteamento)) | Até o trabalho terminar ou a rota ser aberta; uma recarga retoma os que sobraram |

## Regras para novas chaves

- Use sempre o prefixo `lapwing:` (é o que o backup copia e o que a migração gera).
- Leia e grave dentro de `try/catch`.
- Dados de usuário que precisam sobreviver/ser sincronizados entre abas vão para o IndexedDB, não para `localStorage`.

## Migração Route Maker → Lapwing

O app se chamava **Route Maker**. Há três migrações dessa época, todas idempotentes, e uma quarta para as rotas salvas.

### 1. Chaves de storage (`src/app/legacy-storage.ts`)

- Executa como efeito colateral do import, que é o segundo import de `main.ts` (antes de qualquer leitura de configuração).
- Para `localStorage` **e** `sessionStorage`: cada chave `route-maker:<x>` vira `lapwing:<x>`.
- Se `lapwing:<x>` já existe, o valor novo é mantido; a chave antiga é removida de qualquer forma.
- `migrateLegacyKeys(storage)` é exportada para testes (`tests/legacy-storage.test.ts`).

### 2. Banco IndexedDB (`src/data/db.ts`)

Na primeira chamada a `open()`:

1. Abre/cria `lapwing` (versão 3) e anota se foi criado agora (`oldVersion === 0`).
2. `legacyDbMayExist(created)`:
   - com `indexedDB.databases()` disponível: verifica se existe um banco `route-maker`;
   - sem essa API: assume que existe só quando `lapwing` acabou de ser criado.
3. `migrateLegacyDb(target)`:
   - lê todas as stores do banco antigo que também existem no novo (uma transação de leitura);
   - grava tudo com `put` no novo (uma transação de escrita; ids iguais são sobrescritos);
   - fecha e apaga `route-maker`.
4. Se a cópia falhar, o banco antigo **é mantido** (com `console.warn`) e a cópia é tentada de novo na próxima abertura onde `indexedDB.databases()` existe.

A migração não chama `notify()`.

### 3. Backups antigos (`src/data/backup.ts`)

`validateBackup` aceita `app: 'lapwing'` e `app: 'route-maker'`. Chaves `route-maker:*` na seção `localStorage` do arquivo são renomeadas para `lapwing:*`; outras chaves sem prefixo conhecido são descartadas.

### 4. Rascunho do editor de rotas → rotas salvas (`src/data/routes.ts`)

Antes da store `routes`, o editor guardava uma única rota em `lapwing:route` (`{ waypoints, segments }`) e o nome em `lapwing:name`. `migrateLegacyDraft()` move esse rascunho para a store:

- Roda sempre que essas chaves existem (não há marcador de “já feito”): ao abrir a tela **Rotas** e nas ferramentas de rota do treinador. Assim um rascunho trazido de volta por um backup antigo também vira rota salva.
- Rascunho sem nome e sem pontos, ou com a invariante quebrada e sem nome: as chaves são só removidas (o editor antigo também o ignorava). Com nome e geometria inválida, vira uma rota salva só com o nome.
- O id da rota nova é sorteado e gravado em `lapwing:route-migration` **antes** de gravar; numa nova tentativa o mesmo id é usado e, se o registro já existe, não é gravado de novo (sem cópias, sem sobrescrever edições). Ids sorteados evitam que dois aparelhos com o mesmo rascunho (de um mesmo backup) gravem a mesma chave e um apague as edições do outro pela sincronização. Janelas abertas ao mesmo tempo migram uma de cada vez (Web Locks, trava `lapwing:route-migration`), e um rascunho idêntico (nome e geometria) a uma rota já salva, como o do mesmo backup antigo restaurado duas vezes, reaproveita essa rota em vez de criar uma cópia.
- Se a gravação falha, as chaves ficam e a migração tenta de novo na próxima vez. Depois de gravar, a rota vira a aberta no editor (`lapwing:route-id`, se ainda não houver uma) e as três chaves são removidas.
- A escrita passa por `db.ts`, então a sincronização a envia, mesmo que aconteça antes de a sincronização ligar seu gancho (escritas anteriores ao primeiro `setWriteHook` são entregues a ele).

As outras chaves do editor (`lapwing:pace`, `lapwing:view`, `lapwing:route-profile`) continuam no `localStorage`.

## Compatibilidade de backups

Formato completo em [file-formats.md](../reference/file-formats.md#backup-json). O backup sempre inclui todas as `STORES` (inclusive `shoes`); o cartão de backup só mostra contagens de `SUMMARY_STORES` (`activities`, `plans`, `workouts`, `goals`, `shoes`, `routes`); ficam de fora de propósito `tracks` (um por corrida, mesma contagem de `activities`) e `settings` (registros únicos, não uma lista). Regras de compatibilidade:

| Situação | Resultado |
|---|---|
| `app` diferente de `lapwing`/`route-maker`, ou JSON que não é objeto | `BackupError('not-a-backup')` |
| `format` ausente, não inteiro ou < 1 | `BackupError('malformed')` |
| `format > BACKUP_FORMAT` (1) | `BackupError('newer-format')` |
| Arquivo gzip sem `DecompressionStream` | `BackupError('no-gzip')` |
| Store desconhecida no arquivo | Listada em `unknownStores`, ignorada na restauração |
| Registro de store conhecida sem `id` string/número finito | `BackupError('malformed')` |
| `dbVersion` maior que `SCHEMA_VERSION` | Restaura, mas `summarizeBackup` marca `newerSchema: true` (a UI avisa) |
| Backup anterior às rotas salvas (`dbVersion` 2, sem `routes`) | Restaura normalmente; mesmo com `replace`, as rotas salvas ficam como estão (a store não está no arquivo). O rascunho `lapwing:route`/`lapwing:name` do arquivo volta ao `localStorage` e vira uma rota salva na próxima vez que a tela **Rotas** abrir |
| Backup sem segredos sobre um dispositivo conectado ao Strava | `planRestore` preserva `clientSecret`, `accessToken` e `refreshToken` locais quando o campo falta no arquivo |

Modos de restauração (`RestoreMode`):

- `merge`: `put` por id; em conflito o arquivo vence.
- `replace`: esvazia cada store **presente no arquivo** e grava (uma única transação para todas as stores).

Após a restauração, as chaves `lapwing:*` do arquivo são gravadas em `localStorage`. A seção de backup aplica o idioma restaurado na hora (`setLang`); as demais preferências passam a valer quando o módulo dono as relê (o tema, por exemplo, é lido por `theme.ts` só no carregamento da página).

## Veja também

- [Modelo de dados](data-model.md)
- [Serviços externos](external-services.md)
- [Formatos de arquivo](../reference/file-formats.md)
- [Guia: backup e restauração](../features/settings/backup.md)
- [Privacidade](../privacy.md)
