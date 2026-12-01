// Robô do xadrez clássico: negamax com poda alfa-beta e quiescência (capturas), numa instância só do chess.js
// (move/undo, sem clonar estado). Avaliação: material + tabelas simples de posição por peça.
// A busca usa a parte interna do chess.js (_moves/_makeMove/_undoMove, tabuleiro 0x88): os lances "verbose"
// montam FEN e SAN de cada lance e deixavam o robô uns 20x mais lento. Versão do chess.js fixa no package.json.
import { Chess, type PieceSymbol } from 'chess.js';
import type { Difficulty } from './ai';
import type { GameState, Kind, Move } from './game';

/** Lance interno do chess.js: casas no 0x88 (linha * 16 + coluna, linha 0 = fileira 8). */
interface CMove {
  from: number;
  to: number;
  piece: PieceSymbol;
  captured?: PieceSymbol;
  promotion?: PieceSymbol;
}
interface Engine {
  _moves(o?: { legal?: boolean }): CMove[];
  _makeMove(m: CMove): void;
  _undoMove(): unknown;
  _board: ({ type: PieceSymbol; color: 'w' | 'b' } | undefined)[];
  _turn: 'w' | 'b';
  inCheck(): boolean;
  fen(): string;
}
const idx = (sq: number) => (sq >> 4) * 8 + (sq & 7);

const VALUE: Record<PieceSymbol, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const MATE = 1_000_000;

// Tabelas do ponto de vista das brancas, índice 0 = a8 (como o GameState); as pretas leem espelhado.
// prettier-ignore
const PST: Record<PieceSymbol, number[]> = {
  p: [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,25,25,10,5,5,
      0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
  n: [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30,
      -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
  b: [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10,
      -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
  r: [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5,
      -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
  q: [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5,
      0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
  k: [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
      -30,-40,-40,-50,-50,-40,-40,-30, -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10,
      20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20],
};

/** Avaliação do ponto de vista de quem joga agora. */
function evaluate(c: Engine): number {
  let score = 0;
  const board = c._board;
  for (let sq = 0; sq < 120; sq++) {
    if (sq & 0x88) {
      sq += 7;
      continue;
    }
    const p = board[sq];
    if (!p) continue;
    const i = p.color === 'w' ? idx(sq) : idx(sq) ^ 56;
    const v = VALUE[p.type] + PST[p.type][i];
    score += p.color === 'w' ? v : -v;
  }
  return c._turn === 'w' ? score : -score;
}

/** Capturas primeiro (a vítima mais valiosa pela peça mais barata), depois promoções. */
const gain = (m: CMove) => (m.captured ? VALUE[m.captured] * 10 - VALUE[m.piece] : 0) + (m.promotion ? VALUE[m.promotion] : 0);
const ordered = (moves: CMove[]) => moves.sort((a, b) => gain(b) - gain(a));

function quiesce(c: Engine, alpha: number, beta: number, depth: number): number {
  const stand = evaluate(c);
  if (stand >= beta || depth === 0) return stand;
  if (stand > alpha) alpha = stand;
  for (const m of ordered(c._moves().filter((x) => x.captured || x.promotion))) {
    c._makeMove(m);
    const v = -quiesce(c, -beta, -alpha, depth - 1);
    c._undoMove();
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

function negamax(c: Engine, depth: number, alpha: number, beta: number, ply: number, qDepth: number): number {
  const moves = c._moves();
  if (!moves.length) return c.inCheck() ? -MATE + ply : 0;
  if (depth === 0) return qDepth ? quiesce(c, alpha, beta, qDepth) : evaluate(c);
  let best = -Infinity;
  for (const m of ordered(moves)) {
    c._makeMove(m);
    const v = -negamax(c, depth - 1, -beta, -alpha, ply + 1, qDepth);
    c._undoMove();
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}

const DEPTH: Record<Difficulty, number> = { easy: 1, medium: 2, hard: 3 };
/** Quantas capturas seguidas a quiescência olha depois da profundidade normal. */
const QDEPTH: Record<Difficulty, number> = { easy: 0, medium: 2, hard: 4 };
/** Margem (em centipeões) dentro da qual o robô escolhe aleatoriamente: menos robótico, e o fácil erra mais. */
const SLACK: Record<Difficulty, number> = { easy: 120, medium: 30, hard: 8 };

export function chooseChessMove(s: GameState, difficulty: Difficulty, random: () => number): Move | null {
  const c = new Chess(s.chess!.fen) as unknown as Engine;
  const moves = ordered(c._moves());
  if (!moves.length || s.winner) return null;
  // repetição: o chess.js da busca não conhece as posições de antes, então a raiz confere pelo histórico
  const repeats = (fen: string) => s.chess!.seen.filter((k) => k === fen.split(' ').slice(0, 4).join(' ')).length >= 2;
  const scored = moves.map((m) => {
    c._makeMove(m);
    const v = repeats(c.fen()) ? 0 : -negamax(c, DEPTH[difficulty] - 1, -Infinity, Infinity, 1, QDEPTH[difficulty]);
    c._undoMove();
    return { m, v };
  });
  const best = Math.max(...scored.map((x) => x.v));
  const slack = Math.abs(best) > MATE / 2 ? 0 : SLACK[difficulty];
  const pool = scored.filter((x) => x.v >= best - slack);
  const m = pool[Math.floor(random() * pool.length)].m;
  return { from: idx(m.from), to: idx(m.to), ...(m.promotion && { promo: m.promotion.toUpperCase() as Kind }) };
}
