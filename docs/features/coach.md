<!-- docs-tree: docs/features/coach.md | parent: docs/features/README.md -->
# Treinador — converse sobre seus treinos

> **Árvore:** [docs](../README.md) › [features](README.md) › coach
> **Resumo:** Um chat com um treinador de corrida (via GitHub Copilot CLI, Antigravity CLI, Codex CLI, API compatível com OpenAI ou Claude/Anthropic) que lê suas corridas, seu plano, suas metas e suas zonas para responder dúvidas, avaliar treinos e simular provas. Precisa do servidor do treinador configurado.
> **Tela:** `#/coach` · **Código:** `src/screens/coach/`, `coach/` (servidor), `scripts/build-coach.mjs`

## Para que serve

O **Treinador** é um chat com um treinador de corrida que conhece os seus dados. Exemplos do que perguntar:

- “Como foi minha última semana de treinos?”
- “Simule minha prova na rota aberta no editor de rotas: tempo final, estratégia de ritmo e parciais.”
- “Simule minha prova na rota *Meia de Maringá*.” (qualquer rota de **Minhas rotas**)
- “Estou no caminho certo para o objetivo do meu plano?”
- “Quais paces devo usar nos treinos leves, de limiar e intervalados?”
- “O que achou do longão de domingo? Minha frequência cardíaca subiu muito no fim?”

As respostas usam os seus números: volume das últimas semanas, corridas recentes, melhores esforços, previsões de prova e VDOT (de **Metas**), forma e alertas de carga, o plano ativo de **Treinos** e as zonas de **Ajustes**.

## Como usar

1. Clique em **Treinador** no menu.
2. Escolha uma das sugestões ou escreva sua pergunta. **Enter** envia; **Shift+Enter** pula linha.
3. A resposta aparece enquanto é escrita. Quando o treinador precisa de mais detalhes, ele consulta seus dados sozinho e mostra o que olhou (por exemplo **Consultou suas corridas**).
4. Para interromper, clique no botão quadrado (**Parar**). A pergunta volta para a caixa de texto.
5. **Nova conversa** apaga a conversa atual e faz o treinador ler seus dados de novo.

### Simular uma prova num percurso

1. Em **Rotas**, abra o GPX da prova (ou desenhe o percurso). Ele fica salvo em **Minhas rotas**; dê um nome fácil de reconhecer.
2. No **Treinador**, peça a simulação:
   - “na rota aberta no editor” (ou “nesta rota”): ele lê a rota aberta em **Rotas** neste aparelho;
   - “na rota *nome*”: ele procura o nome entre as suas rotas salvas e lê aquela. Se nenhum nome bater (ou vários baterem), ele mostra as opções e pergunta.
3. Ele usa a altimetria quilômetro a quilômetro da rota e cruza com seus treinos.

Ligou a rota ao treino da prova (ou a outro treino) em **Treinos**? Então basta perguntar “como devo correr a prova?” ou “o longão de domingo tem muita subida?”: o treinador vê a rota no plano e lê a altimetria dela ([como ligar](routes.md#ligar-uma-rota-a-um-treino)).

## Detalhes

- **O que o treinador recebe.** No começo de cada conversa o app monta um resumo dos seus dados (perfil e zonas, volume semanal das últimas 12 semanas, as 15 atividades mais recentes, melhores esforços e previsões dos últimos 90 dias, forma e alertas, plano ativo e metas). Um treino ligado a uma rota salva aparece com o nome, o id e a distância da rota (`route "Nome" (id …, 10.20 km)`), para o treinador poder ler a altimetria dela com `get_saved_route`; uma rota excluída não aparece. O plano ativo é o escolhido em **Treinos**, se ainda estiver aberto; senão, o plano aberto mais recente. Planos concluídos entram só como lista, com a data de conclusão. Esse resumo vale para a conversa inteira.
- **Consultas.** Durante a conversa ele pode pedir ao app: a lista de corridas de um período, os detalhes de uma corrida (parciais por km, FC, altimetria, tempo nas zonas), o plano de treino completo, a lista das suas rotas salvas, uma rota salva (distância, subida, descida e altimetria por km) e a rota aberta em **Rotas**. Essas consultas rodam no seu navegador, com os dados mais recentes.

  | Ferramenta (`src/screens/coach/tools.ts`) | O que devolve |
  |---|---|
  | `list_runs` | Atividades de um período |
  | `get_run_details` | Uma atividade em detalhe |
  | `get_training_plan` | O plano ativo (ou outro, por id), com a rota salva de cada treino (nome, id e distância) |
  | `get_current_route` | A rota aberta no editor deste aparelho (`lapwing:route-id`), com a altimetria por km |
  | `list_saved_routes` | Rotas salvas: id, nome, distância, subida, data da última mudança e qual está aberta |
  | `get_saved_route` | Uma rota salva por id, com a altimetria por km |

  Os nomes e entradas das ferramentas em `coach/prompt.ts` precisam bater com `tools.ts`. As ferramentas de rota movem antes o rascunho de versões antigas para as rotas salvas, como a tela **Rotas** faz.
- **Onde fica a conversa.** Só neste navegador (`localStorage`, chave `lapwing-coach:conversation`). Ela não entra no backup nem na sincronização entre aparelhos.
- **Provedores suportados.** O servidor do treinador aceita CLIs locais já autenticados (`copilot`, `agy`, `codex`), qualquer API HTTP compatível com OpenAI (`openai`) ou a API da Anthropic (`anthropic`). O provedor ativo aparece no topo da tela.
- **Limites.** Até 20 perguntas por minuto (todas as abas e aparelhos juntos) e 3 respostas ao mesmo tempo. Conversas muito longas podem passar do limite: comece uma **Nova conversa**.
- **Saúde.** O treinador não é médico. Para dor que não passa, dor no peito, tontura ou lesão, ele orienta procurar um profissional.

## Privacidade

Cada pergunta envia ao **provedor de IA configurado no servidor** (`copilot`, `agy`, `codex`, `openai` ou `anthropic`), pelo servidor do treinador do próprio site, o resumo dos seus treinos (inclusive o nome e a distância das rotas ligadas aos treinos do plano), a conversa e o resultado das consultas (nomes, datas, distâncias, paces, FC e anotações das corridas consultadas, e os nomes, distâncias e altimetria das rotas consultadas). Nada disso é enviado enquanto você não usa o Treinador. Ver [Privacidade](../privacy.md).

## Para quem publica o app

O treinador precisa do **servidor do treinador** (`coach/`), um pequeno servidor Node que conversa com o provedor de IA escolhido sem expor chaves nem CLIs locais ao navegador. O navegador fala só com `/api/coach/` do próprio site.

### Configurar o provedor

Copie `.env.example` para `.env` na raiz do projeto (o `.env` está no `.gitignore` e nunca vai para o repositório) e escolha um provedor:

- **CLIs locais (sem chave de API extra, usando seu login local):**
  - `COACH_PROVIDER=copilot` — usa o GitHub Copilot CLI (`copilot`, com streaming e suporte às ferramentas do Lapwing).
  - `COACH_PROVIDER=agy` — usa o Antigravity CLI (`agy`).
  - `COACH_PROVIDER=codex` — usa o OpenAI Codex CLI (`codex`).
- **API compatível com OpenAI (funciona também em containers/Docker e na Echo):**
  - `COACH_PROVIDER=openai`, `OPENAI_API_KEY=…` e opcionalmente `OPENAI_BASE_URL=…` (OpenAI, endpoint OpenAI do Gemini, OpenRouter, Ollama, etc.).
- **Anthropic (Claude):**
  - `COACH_PROVIDER=anthropic` e `ANTHROPIC_API_KEY=…` (opcionalmente `ANTHROPIC_WORKSPACE_ID=…`).

### Rodar

```bash
npm run coach                                    # gera coach/dist/server.mjs e sobe em 127.0.0.1:8001, lendo o .env
LAPWING_COACH_URL=http://127.0.0.1:8001 npm run dev   # o Vite repassa /api/coach/ para ele
```

Em produção, `npm run build:coach` gera um único arquivo, `coach/dist/server.mjs` (com o SDK da Anthropic embutido), que roda com `node` 20 ou mais novo, sem `node_modules`. Também há uma imagem:

```bash
docker build -f coach/Dockerfile -t lapwing-coach .
docker run -d --env-file .env -p 127.0.0.1:8001:8001 lapwing-coach
```

O servidor web do app deve repassar `/api/coach/` para ele **sem buffer** (a resposta chega em partes). No nginx:

```nginx
location /api/coach/ {
    proxy_pass http://127.0.0.1:8001;
    proxy_http_version 1.1;
    proxy_buffering off;
    client_max_body_size 8m;
    proxy_read_timeout 600s;
}
```

**Proteja o endereço.** O servidor não tem login: quem alcança `/api/coach/` gasta a sua chave. Deixe o site atrás de algo que autentique (por exemplo, Cloudflare Access), como no servidor de [sincronização](settings/sync.md).

### Variáveis

| Variável | Padrão | O que faz |
|---|---|---|
| `COACH_PROVIDER` | automático | `copilot`, `agy`, `codex`, `openai` ou `anthropic` (sem ela, detecta `OPENAI_API_KEY` e depois `ANTHROPIC_API_KEY`) |
| `COACH_CLI_PATH` | nome do provedor | Caminho explícito do executável `copilot`, `agy` ou `codex` |
| `OPENAI_API_KEY` | — | Chave da API para o provedor `openai` |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Endpoint compatível com Chat Completions |
| `ANTHROPIC_API_KEY` | — | Chave da API para o provedor `anthropic` |
| `ANTHROPIC_AUTH_TOKEN` | — | Alternativa à chave da Anthropic, enviada como `Authorization: Bearer` |
| `ANTHROPIC_WORKSPACE_ID` | — | ID do workspace (`wrkspc_…`) para chaves de usuário da Anthropic (`sk-ant-usr-…`) |
| `COACH_MODEL` | padrão do provedor | Modelo (para `copilot`/`agy`/`codex`, deixar vazio usa o padrão do CLI; `gpt-4.1-mini` no `openai`; `claude-opus-5-5` no `anthropic`) |
| `COACH_EFFORT` | `medium` | Esforço do raciocínio: `low`, `medium`, `high`, `xhigh` ou `max` |
| `COACH_MAX_TOKENS` | `64000` | Tamanho máximo de cada resposta |
| `COACH_RATE_PER_MIN` | `20` | Perguntas por minuto aceitas |
| `COACH_FALLBACKS` | ligado | `off` desliga o modelo reserva da Anthropic em caso de recusa |
| `COACH_HOST` / `COACH_PORT` | `127.0.0.1` / `8001` | Endereço do servidor (`0.0.0.0` na imagem Docker) |

### API

| Endpoint | O que faz |
|---|---|
| `GET /api/coach/status` | `{ app: "lapwing-coach", configured, provider, model }`; o app usa para saber se há treinador e qual provedor está ativo |
| `POST /api/coach/chat` | `{ messages, context, lang }` → linhas NDJSON: `{t:"text"}` (trecho da resposta), `{t:"tool"}` (consulta iniciada), `{t:"done", message}` (mensagem final) ou `{t:"error", code}` |
| `GET /healthz` | Verificação de saúde |

O navegador guarda a conversa e roda as consultas (`src/screens/coach/tools.ts`); o servidor fixa as instruções e as ferramentas (`coach/prompt.ts`), aplica os limites e repassa a resposta em streaming (`coach/app.ts` e `coach/providers.ts`).

## Perguntas comuns

**A tela diz que o treinador não está configurado.** O site não tem o servidor do treinador, ou o provedor escolhido em `COACH_PROVIDER` não tem credenciais/CLI disponíveis no ambiente. Veja [Para quem publica o app](#para-quem-publica-o-app).

**“O provedor de IA recusou a autenticação.”** Confira as credenciais no `.env` (ou o login local do CLI `copilot`/`agy`/`codex`) e reinicie o servidor.

**“Esta chave de API não está presa a um workspace.”** Chaves de usuário (`sk-ant-usr-…`) agem em nome da pessoa e não de um workspace, então cada pedido precisa dizer qual workspace usar. Copie o ID (`wrkspc_…`) na página **Workspaces** do Console e coloque em `ANTHROPIC_WORKSPACE_ID` no `.env`. Outra saída é criar uma chave dentro de um workspace.

**Importei uma corrida no meio da conversa e ele não viu no resumo.** O resumo é do começo da conversa, mas o treinador consulta os dados atuais quando precisa. Peça para ele olhar a corrida, ou comece uma **Nova conversa**.

## Veja também

- [Metas — previsões de prova e alertas](insights.md)
- [Treinos — planos e treinos estruturados](training.md)
- [Rotas — abrir o GPX da prova e Minhas rotas](routes.md#minhas-rotas)
- [Zonas de treino](settings/zones.md)
- [Privacidade](../privacy.md)
