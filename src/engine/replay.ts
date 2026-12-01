// Partidas gravadas: seed inicial + lances. O motor é determinístico, então isso basta para refazer
// a partida inteira (esteira e peças novas inclusive). Usado no servidor (validar partidas contra o robô,
// que rodam no navegador) e no navegador (replay).
import { allMoves, Color, Config, endOfTurnSteps, GameState, Kind, makeMove, Move, movesFrom, newGame, RULES_VERSION, Step } from './game';

export { RULES_VERSION };

/**
 * Dá para refazer uma partida destas regras? As da v1 em diante guardam a config com que foram jogadas
 * (sem conveyorTiming = esteira 'round'), então o motor de hoje refaz igual.
 */
export const replayable = (rules: number) => rules >= 1 && rules <= RULES_VERSION;

/** Lance compacto: [de, para], [de, para, peça da promoção] (xadrez), ou null = passou a vez (sem lances). */
export type PackedMove = [number, number] | [number, number, Kind] | null;

export const pack = (m: Move | null): PackedMove => (m ? (m.promo ? [m.from, m.to, m.promo] : [m.from, m.to]) : null);
export const unpack = (p: PackedMove): Move | null =>
  p ? { from: p[0], to: p[1], ...(p.length === 3 && { promo: p[2] }) } : null;

const PROMOS = ['Q', 'R', 'B', 'N'];
/** Lance compacto bem formado (vindo da rede ou do banco)? */
const wellFormed = (p: unknown): p is PackedMove =>
  p === null || (Array.isArray(p) && (p.length === 2 || (p.length === 3 && PROMOS.includes(p[2]))));

export const randomSeed = () => (Math.random() * 2 ** 32) >>> 0;

/** O lance é válido para `color` agora? Passar a vez só vale sem nenhum lance possível. */
export function isLegal(s: GameState, color: Color, move: Move | null): boolean {
  if (s.winner || s.turn !== color) return false;
  if (move === null) return allMoves(s).length === 0;
  if (!Number.isInteger(move?.from) || !Number.isInteger(move?.to)) return false;
  if (move.promo !== undefined && !PROMOS.includes(move.promo)) return false;
  const p = s.board[move.from];
  if (!p || p.color !== color) return false;
  // promoção sem peça escolhida vale (vira dama); peça escolhida só num lance de promoção
  return movesFrom(s, move.from).some((m) => m.to === move.to && (move.promo === undefined || m.promo === move.promo));
}

export interface Ply {
  move: Move | null;
  /** Logo depois do lance (o que a animação do lance mostra). */
  after: GameState;
  /** Esteira / peças novas no fim da rodada. */
  steps: Step[];
  /** Estado final da jogada (depois dos steps). */
  state: GameState;
}

/** Refaz a partida. null se algum lance for ilegal (partida adulterada ou de outras regras). */
export function replay(seed: number, config: Config, moves: PackedMove[]): { start: GameState; plies: Ply[] } | null {
  const start = newGame(seed, config);
  let s = start;
  const plies: Ply[] = [];
  for (const p of moves) {
    if (!wellFormed(p)) return null;
    const move = unpack(p);
    if (!isLegal(s, s.turn, move)) return null;
    const after = makeMove(s, move);
    const steps = endOfTurnSteps(after);
    const state = steps.length ? steps[steps.length - 1].state : after;
    plies.push({ move, after, steps, state });
    s = state;
  }
  return { start, plies };
}
