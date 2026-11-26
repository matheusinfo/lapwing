<!-- docs-tree: docs/reference/commands.md | parent: docs/reference/README.md -->
# Comandos e atalhos

> **Árvore:** [docs](../README.md) › [reference](README.md) › commands
> **Resumo:** Todos os scripts npm do projeto e todos os atalhos de teclado, mouse e toque do editor de rotas.
> **Código:** `package.json`, `compose.yaml`, `Dockerfile`, `scripts/make-fixtures.mjs`, `src/screens/routes/toolbar.ts`, `src/screens/routes/route/editor.ts`, `src/screens/routes/index.ts`, `src/ui/confirm.ts`

## Scripts npm

| Script | Comando real | Uso |
|---|---|---|
| `npm run dev` | `vite` | Servidor de desenvolvimento |
| `npm run build` | `tsc --noEmit && tsc --noEmit -p tests && eslint . && vite build` | Typecheck de app e testes, lint e build de produção em `dist/` |
| `npm run preview` | `vite preview` | Serve o `dist/` gerado |
| `npm test` | `vitest run` | Suíte completa uma vez |
| `npm run typecheck` | `tsc --noEmit && tsc --noEmit -p tests` | Só TypeScript |
| `npm run lint` | `eslint .` | ESLint (`eslint.config.js`): regras recomendadas de JS e TypeScript, sem regras de estilo |
| `npm run fixtures` | `node scripts/make-fixtures.mjs` | Regenera `tests/fixtures/runs/` (apaga os arquivos existentes) |
| `npm run build:coach` | `node scripts/build-coach.mjs` | Gera o servidor do treinador num arquivo só, `coach/dist/server.mjs` |
| `npm run coach` | `build:coach` + `node --env-file-if-exists=.env coach/dist/server.mjs` | Sobe o servidor do treinador em `127.0.0.1:8001`, lendo a chave do `.env` ([coach.md](../features/coach.md)) |

Variações úteis:

```bash
npm test -- tests/geo.test.ts                                # um arquivo
npm test -- tests/training-screen.test.ts -t "matches a run" # um teste pelo nome
npx vitest                                                   # modo watch
npm run fixtures -- 2026-10-31                               # fixtures até essa data (padrão 2026-10-31)
node scripts/make-icons.mjs                                  # regera public/icons/*.png a partir de icon.svg (usa o Chrome headless; CHROME=… escolhe outro)
```

Não há formatter: o lint só aponta prováveis erros, nunca reformata o código. Exceções pontuais vão com `// eslint-disable-next-line <regra> -- motivo`.

## Docker

| Comando | Uso |
|---|---|
| `docker compose up -d --build` | Compila a imagem e sobe o app em http://localhost:8080 |
| `docker compose ps` / `docker compose logs -f` | Estado (healthcheck) e logs |
| `docker compose down` | Para e remove o container |
| `LAPWING_PORT=3000 docker compose up -d` | Outra porta no host |
| `LAPWING_BASE_PATH=/lapwing/ docker compose up -d --build` | Servir em subpasta |
| `docker build --build-arg RUN_TESTS=true -t lapwing .` | Build só com `docker`, rodando a suíte de testes antes |

Detalhes em [Rodar com Docker](../getting-started/docker.md).

## Editor de rotas

### Mouse

| Gesto | Onde | Ação |
|---|---|---|
| Clique | Mapa (fora da rota) | Adiciona um ponto no fim da rota |
| Clique | Linha da rota | Insere um ponto naquele lugar, sem recalcular o trecho |
| Arrastar | Marcador | Move o ponto (prévia tracejada; os trechos vizinhos são recalculados ao soltar) |
| Botão direito | Marcador | Apaga o ponto |
| Botão direito | Linha da rota | Alterna o trecho entre **reto forçado** e **seguindo caminhos** |
| Duplo clique | Mapa | Nada (zoom por duplo clique desativado para não criar dois pontos) |
| Arrastar arquivo | Tela | Solta um `.gpx` para abri-lo (sobreposição "Solte um arquivo GPX para abri-lo") |

### Toque

| Gesto | Onde | Ação |
|---|---|---|
| Toque | Mapa / linha | Igual ao clique |
| Toque longo (600 ms) | Marcador | Apaga o ponto |
| Toque longo | Linha da rota | Alterna reto/caminho (via evento `contextmenu`, que a maioria dos navegadores móveis dispara) |
| Arrastar | Marcador | Move o ponto |

Um segundo "apagar" no mesmo marcador em menos de 1 s é ignorado (alguns navegadores disparam toque longo e `contextmenu` juntos).

### Teclado

| Atalho | Ação |
|---|---|
| `Ctrl+Z` / `⌘Z` | Desfazer |
| `Ctrl+Y` / `⌘Y` | Refazer |
| `Ctrl+Shift+Z` / `⌘⇧Z` | Refazer |

Os atalhos não agem enquanto o foco está em `input`, `textarea`, `select` ou elemento editável (ex.: o campo de nome da rota). Histórico de até 100 passos.

### Barra de ferramentas

| Botão | Ação | Desabilitado quando |
|---|---|---|
| Open GPX / Abrir GPX | Abre um arquivo `.gpx` como trecho importado | — |
| Export GPX / Exportar GPX | Baixa a rota como `<nome>.gpx` | < 2 pontos |
| Desfazer / Refazer | Histórico | Nada a desfazer/refazer |
| Inverter sentido | Inverte a rota | < 2 pontos |
| Fechar circuito | Adiciona um trecho de volta ao início | < 2 pontos ou já é circuito |
| Limpar rota | Apaga tudo (desfazível) | Sem pontos |

### Controles do mapa

- Zoom (`+`/`−`) e escala métrica: `createBaseMap()`.
- Geolocalização (canto superior direito, alta precisão): centraliza na posição do usuário.
- A vista (centro e zoom) é lembrada em `lapwing:view`.

### Campos do painel

| Campo | Comportamento |
|---|---|
| Nome da rota | Até 80 caracteres; renomeia a rota aberta em **Minhas rotas** (store `routes`); vira o nome do GPX exportado |
| **Minhas rotas** (ícone de lista) / **Nova rota** (`+`) | Lista das rotas salvas (abrir, renomear com Enter/Esc, excluir) / começa uma rota vazia; `Esc` fecha a lista |
| Pace | `m:ss` ou minutos (`6`, `5.5`, `5,5`); calcula o tempo estimado; borda de erro se inválido; salvo em `lapwing:pace` |

## Diálogos de confirmação (todas as telas)

| Tecla / gesto | Ação |
|---|---|
| `Esc` | Cancela |
| Clique fora do painel | Cancela |
| `Tab` | Navega; o foco inicial é **Cancelar** |

Trocar de tela cancela qualquer confirmação aberta.

## Veja também

- [Motor do editor de rotas](../architecture/routing-engine.md)
- [Ambiente e implantação](../development/setup.md)
- [Testes](../development/testing.md)
- [Guia: rotas](../features/routes.md)
