# Kaitenmate

Xadrez de kaiten-zushi (sushi de esteira): as metades do tabuleiro são esteiras que empurram as peças para o centro, e novas peças chegam por uma fila, tipo Tetris. Cada peça capturada vira um pratinho na sua pilha. Capture o rei para vencer — *kaiten* + *mate*.

## Rodando

```bash
pnpm install
pnpm dev           # jogo (http://localhost:5173) + servidor online (porta 8787), ambos recarregam sozinhos
```

No `pnpm dev` não sai email: o código de login aparece no terminal do servidor e já vem preenchido
na tela (`DEV_LOGIN_CODES=1`). Contas, salas e ranking ficam na memória e somem ao reiniciar.

### Histórico, replays e calibração da IA

Toda partida terminada é salva com o seed e os lances (`src/engine/replay.ts`): o motor é determinístico,
então isso refaz a partida inteira. Partidas contra o robô rodam no navegador; no fim, o servidor refaz os
lances antes de salvar (anônimas para quem não entrou na conta). Replays por link: `?replay=<id>`.

Quando uma regra mudar (ou o `DEFAULT_CONFIG`), suba `RULES_VERSION` em `src/engine/replay.ts`: partidas
de regras antigas não podem ser refeitas, e o replay delas mostra só o resultado.

```bash
pnpm ai-stats                          # vitórias/derrotas do robô por dificuldade (últimos 3 meses)
pnpm ai-stats 6 --export robo.jsonl    # 6 meses + as partidas completas para analisar
```

### Emails

Os emails ficam no pacote `packages/emails` (workspace do pnpm), feitos com [React Email](https://react.email):
um componente por email em `packages/emails/emails/`, em inglês, português e japonês. Para ver e ajustar:

```bash
pnpm emails        # preview em http://localhost:3001 (recarrega ao salvar)
```

O servidor usa `loginCodeEmail(code, lang)` de `@kaitenmate/emails`, que devolve assunto, HTML e texto puro,
e manda pelo SES (`server/email.ts`).

### Testar o online no seu computador

1. `pnpm dev`
2. Abra http://localhost:5173 em **duas janelas separadas** (uma normal e uma anônima, ou dois navegadores).
3. Na primeira: aba **Online → Criar sala → Copiar link**.
4. Cole o link na segunda janela (ou digite o código de 4 letras). A partida começa sozinha.

Na mesma rede Wi-Fi: `pnpm dev --host` e abra o endereço "Network" que aparece no terminal no celular/outro computador.

## Produção (AWS, SST v4)

Publicado em **https://kaitenmate.com** (online em `wss://ws.kaitenmate.com`), conta AWS pessoal (perfil `default`, região `sa-east-1`):

O deploy é feito pelo GitHub Actions a cada push na `main` (`.github/workflows/release.yml`, papel
`DeployRole` por OIDC). À mão, se precisar:

```bash
pnpm run deploy # = sst deploy --stage production ("pnpm deploy" sozinho é um comando do pnpm)
```

Infra em `sst.config.ts`: site estático (S3 + CloudFront), API Gateway WebSocket + Lambda (`server/socket.ts`),
uma tabela DynamoDB única (salas, conexões, contas, sessões, fila e ranking; layout em `server/app.ts`)
com o índice `Leaderboard`, e o Amazon SES para os emails de login (de `noreply@kaitenmate.com`, domínio
verificado pelo SST no Route 53).

## Lançando uma versão nova

As versões saem sozinhas pelo [semantic-release](https://semantic-release.gitbook.io) no push para a `main`
(`release.config.js`), com o número calculado pelos commits ([Conventional Commits](https://www.conventionalcommits.org)):

- `feat: ...` → `0.x+1.0`; `fix: ...` → `0.x.y+1`; `BREAKING CHANGE` no corpo → `1.0.0`
  (`0.x.y`: o "0." indica que as regras ainda podem mudar).
- `chore:`, `refactor:`, `docs:`, `ci:`, `test:`… não lançam versão (o deploy acontece igual).

Mudou algo para quem joga: no mesmo commit `feat:`/`fix:`, adicione no topo de `src/changelog.ts` uma entrada
com `version: NEXT` e `date: ''` (texto para jogadores, em inglês e português; o japonês é opcional e, sem ele, o jogo mostra o inglês). Ao lançar, o semantic-release
troca o `NEXT` pelo número e pela data, sobe o `package.json`, gera o `CHANGELOG.md`, cria a tag `v0.x.y` e o
Release no GitHub com as notas do changelog. Sem entrada `NEXT`, um `feat:`/`fix:` não é lançado e o workflow falha
(nada vai para produção). Depois do lançamento, o workflow publica no registro de MCP e faz o deploy.

O que a versão nova tem de especial para o jogador: o aviso de "recarregue" no online (ver abaixo),
então suba a versão quando algo mudar para quem joga.

No jogo: quem já tinha jogado uma versão anterior vê um cartão de **Novidades** com o que mudou;
a versão aparece em "Como jogar". No online, um navegador com versão diferente da do servidor
recebe o aviso para recarregar (e volta para a partida em que estava).

## Publicando em outro lugar (servidor Node)

Um único servidor Node entrega o jogo e o online (WebSocket em `/ws`):

```bash
SITE_URL=https://kaitenmate.com pnpm build   # SITE_URL vai para as tags de SEO/prévia (URL absoluta)
pnpm start                                        # porta em PORT (padrão 8787)
```

Funciona em qualquer hospedagem que rode Node e aceite WebSocket (Render, Railway, Fly.io, um VPS…).
Salas, contas e ranking ficam na memória do servidor: reiniciar apaga tudo. Esse servidor não manda
email (o código de login só aparece no log), então o login e o ranking são para a versão na AWS.

## Cassette (cassette.gg)

O jogo também está na Cassette, em https://cassette.gg/g/kaitenmate. Lá ele roda num frame sem origem (`null`), com o
`localStorage` da Cassette, que só fica pronto depois de `Cassette.ready`. Por isso o build tem uma entrada própria
(`src/cassette.ts`), que espera o `Cassette.ready`, manda os links de fora pelo `openExternal` da Cassette e só
depois carrega o `main.ts`. O worker do robô vai embutido no JS (`src/ai-worker.cassette.ts`), porque o `Worker` do
frame não busca o arquivo do worker. O online usa o mesmo WebSocket do site (`.env.cassette`).

```bash
pnpm build:cassette  # gera kaitenmate-cassette.zip (caminhos relativos, script da Cassette, worker embutido)
```

A ficha da loja fica em `cassette/metadata.json`, e as imagens em `cassette/media/` (vão no zip). O servidor recusa
partidas online de uma versão diferente da dele, então o job `cassette` do Release sobe o zip a cada versão nova,
depois do deploy (`POST https://cassette.gg/v1/games/kaitenmate/builds`, com a chave de agente do estúdio no secret
`CASSETTE_AGENT_KEY`; a chave vale 180 dias desde o último uso). O passo a passo está em
https://cassette.gg/agents/guide.md.

## Estrutura

- `src/engine/game.ts` — regras puras (esteira, fila, lances). `DEFAULT_CONFIG` controla ritmo e pesos das peças.
- `src/engine/ai.ts` — IA (minimax com alpha-beta), roda num Web Worker.
- `src/engine/replay.ts` — partidas gravadas (seed + lances), validação e replay.
- `src/scene3d.ts` — cena 3D (Three.js): tabuleiro, peças, animações, câmera. Cores em `PAL`.
- `src/audio.ts` — efeitos e música lo-fi sintetizados (Web Audio).
- `src/net/` — regras do online, puras: salas (`rooms.ts`), Elo e username (`rating.ts`), mensagens (`protocol.ts`).
- `server/app.ts` — servidor online (salas, login por código, fila ranqueada, ranking), igual no Node local
  (`server/index.ts`, memória) e na Lambda (`server/socket.ts`, DynamoDB + SES).
- `server/agents.ts` — API HTTP + MCP dos agentes de IA (api.kaitenmate.com). O guia deles fica em `server/agent-guide.ts`
- `server/oauth.ts` — OAuth 2.1 do MCP (claude.ai, Claude Code…): descoberta, registro de cliente, página de login/consentimento e tokens
  e vira também o `llms.txt` / `llms-full.txt` do site (gerados no build pelo `vite.config.ts`).
- `src/i18n.ts` — textos em inglês (padrão), português e japonês. O blog sai só em inglês e português.
- `packages/emails/` — emails em React Email (login por código).
- `src/textures.ts` — texturas e imagens geradas por código (arroz, nori, aquarela, céu, papel).
- `public/` — favicon, ícones, manifesto (instalar como app), imagem de prévia (`og-image.png`), robots.txt.
