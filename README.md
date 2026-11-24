# Kaitenmate

Xadrez de kaiten-zushi (sushi de esteira): as metades do tabuleiro são esteiras que empurram as peças para o centro, e novas peças chegam por uma fila, tipo Tetris. Cada peça capturada vira um pratinho na sua pilha. Capture o rei para vencer — *kaiten* + *mate*.

## Rodando

```bash
npm install
npm run dev        # jogo (http://localhost:5173) + servidor online (porta 8787), ambos recarregam sozinhos
```

### Testar o online no seu computador

1. `npm run dev`
2. Abra http://localhost:5173 em **duas janelas separadas** (uma normal e uma anônima, ou dois navegadores).
3. Na primeira: aba **Online → Criar sala → Copiar link**.
4. Cole o link na segunda janela (ou digite o código de 4 letras). A partida começa sozinha.

Na mesma rede Wi-Fi: `npm run dev -- --host` e abra o endereço "Network" que aparece no terminal no celular/outro computador.

## Produção (AWS, SST v4)

Publicado em **https://kaitenmate.com** (online em `wss://ws.kaitenmate.com`), conta AWS pessoal (perfil `default`, região `sa-east-1`):

```bash
npm run deploy     # = sst deploy --stage production
```

Infra em `sst.config.ts`: site estático (S3 + CloudFront), API Gateway WebSocket + Lambda (`server/socket.ts`) e uma tabela DynamoDB única (single-table: `ROOM#<código>` e `CONN#<conexão>`).

## Publicando em outro lugar (servidor Node)

Um único servidor Node entrega o jogo e o online (WebSocket em `/ws`):

```bash
SITE_URL=https://kaitenmate.com npm run build   # SITE_URL vai para as tags de SEO/prévia (URL absoluta)
npm start                                        # porta em PORT (padrão 8787)
```

Funciona em qualquer hospedagem que rode Node e aceite WebSocket (Render, Railway, Fly.io, um VPS…).
As salas ficam na memória do servidor: reiniciar o servidor encerra as partidas em andamento.

## Estrutura

- `src/engine/game.ts` — regras puras (esteira, fila, lances). `DEFAULT_CONFIG` controla ritmo e pesos das peças.
- `src/engine/ai.ts` — IA (minimax com alpha-beta), roda num Web Worker.
- `src/scene3d.ts` — cena 3D (Three.js): tabuleiro, peças, animações, câmera. Cores em `PAL`.
- `src/audio.ts` — efeitos e música lo-fi sintetizados (Web Audio).
- `src/net/` + `server/index.ts` — online: salas com código de 4 letras, servidor valida e aplica os lances.
- `src/textures.ts` — texturas e imagens geradas por código (arroz, nori, aquarela, céu, papel).
- `public/` — favicon, ícones, manifesto (instalar como app), imagem de prévia (`og-image.png`), robots.txt.
