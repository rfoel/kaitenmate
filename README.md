# Xadrez Esteira

Xadrez com esteira: as peças são empurradas para o centro do tabuleiro e novas peças chegam por uma fila, tipo Tetris. Capture o rei para vencer.

## Rodando

```bash
npm install
npm run dev        # jogo (http://localhost:5173) + servidor online (porta 8787)
```

Produção (um só servidor entrega o jogo e o online):

```bash
npm run build
npm start          # http://localhost:8787  (porta configurável com PORT=...)
```

## Estrutura

- `src/engine/game.ts` — regras puras (esteira, fila, lances). `DEFAULT_CONFIG` controla ritmo e pesos das peças.
- `src/engine/ai.ts` — IA (minimax com alpha-beta), roda num Web Worker.
- `src/scene3d.ts` — cena 3D (Three.js): tabuleiro, peças, animações, câmera. Cores em `PAL`.
- `src/audio.ts` — efeitos e música lo-fi sintetizados (Web Audio).
- `src/net/` + `server/index.ts` — online: salas com código de 4 letras, servidor valida e aplica os lances.
