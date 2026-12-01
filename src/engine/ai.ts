import { allMoves, applyMove, Color, GameState, Kind, Move, opponent, row, col } from './game';
import { chooseChessMove } from './chess-ai';

export type Difficulty = 'easy' | 'medium' | 'hard';

const VALUE: Record<Kind, number> = { P: 100, N: 300, B: 320, R: 500, Q: 900, K: 0 };
const WIN = 1_000_000;

/** Avaliação do ponto de vista de `me`. */
function evaluate(s: GameState, me: Color): number {
  const n = s.config.size;
  const c = (n - 1) / 2;
  let score = 0;
  for (let i = 0; i < s.board.length; i++) {
    const p = s.board[i];
    if (!p) continue;
    const r = row(s, i), cc = col(s, i);
    const center = -(Math.abs(r - c) + Math.abs(cc - c)) * 4;
    let v = VALUE[p.kind];
    if (p.kind === 'K') v = center * -0.5; // rei prefere ficar longe da confusão do centro
    else v += center;
    if (p.kind === 'P') v += (p.color === 'w' ? n - 1 - r : r) * 6;
    score += p.color === me ? v : -v;
  }
  // peças que estão por vir valem um pouquinho
  for (const k of s.queues[me]) score += VALUE[k] * 0.05;
  for (const k of s.queues[opponent(me)]) score -= VALUE[k] * 0.05;
  return score;
}

function ordered(s: GameState, moves: Move[]): Move[] {
  const gain = (m: Move) => {
    const t = s.board[m.to];
    if (!t) return 0;
    return t.kind === 'K' ? 1e6 : VALUE[t.kind] * 10 - VALUE[s.board[m.from]!.kind];
  };
  return moves.sort((a, b) => gain(b) - gain(a));
}

function negamax(s: GameState, depth: number, alpha: number, beta: number, ply: number): number {
  if (s.winner) {
    if (s.winner === 'draw') return 0;
    return s.winner === s.turn ? WIN - ply : -WIN + ply;
  }
  if (depth === 0) return evaluate(s, s.turn);
  const moves = ordered(s, allMoves(s));
  if (!moves.length) return -negamax(applyMove(s, null), depth - 1, -beta, -alpha, ply + 1);
  let best = -Infinity;
  for (const m of moves) {
    const v = -negamax(applyMove(s, m), depth - 1, -beta, -alpha, ply + 1);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}

const DEPTH: Record<Difficulty, number> = { easy: 1, medium: 2, hard: 4 };
/** Margem (em centipeões) dentro da qual a IA escolhe aleatoriamente — deixa o jogo menos robótico. */
const SLACK: Record<Difficulty, number> = { easy: 150, medium: 40, hard: 10 };

/**
 * Sorteio do robô fixo pelo seed da partida e pelo número do lance: a mesma posição dá sempre o mesmo lance.
 * Assim o servidor refaz as jogadas do robô de uma partida que rodou no navegador e confere se são dele.
 */
export function robotRandom(seed: number, ply: number): () => number {
  let a = (seed ^ Math.imul(ply + 1, 0x9e3779b1)) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function chooseMove(s: GameState, difficulty: Difficulty, random: () => number = Math.random): Move | null {
  if (s.config.chess) return chooseChessMove(s, difficulty, random);
  const moves = ordered(s, allMoves(s));
  if (!moves.length) return null;
  const depth = DEPTH[difficulty];
  const scored = moves.map((m) => ({
    m,
    v: -negamax(applyMove(s, m), depth - 1, -Infinity, Infinity, 1),
  }));
  const best = Math.max(...scored.map((x) => x.v));
  // nunca ignora uma vitória ou uma derrota iminente
  const slack = Math.abs(best) > WIN / 2 ? 0 : SLACK[difficulty];
  const pool = scored.filter((x) => x.v >= best - slack);
  return pool[Math.floor(random() * pool.length)].m;
}
