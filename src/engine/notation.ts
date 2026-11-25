// Notação para quem joga por texto (agentes de IA): casas como no xadrez (a1..h8, brancas embaixo),
// lances como "e2e4", e o tabuleiro desenhado em texto. Puro, sem DOM.
import { Color, GameState, Kind, Move, opponent, Piece, roundsUntil } from './game';

const FILES = 'abcdefghijklmnopqrstuvwxyz';

/** Casa → nome ("e4"). Linha 0 do tabuleiro (topo, lado das pretas) é a fileira 8. */
export function squareName(s: GameState, sq: number): string {
  const n = s.config.size;
  return `${FILES[sq % n]}${n - Math.floor(sq / n)}`;
}

/** Nome → casa, ou -1 se não existir. */
export function parseSquare(s: GameState, name: string): number {
  const n = s.config.size;
  const m = /^([a-z])(\d{1,2})$/.exec(name);
  if (!m) return -1;
  const c = FILES.indexOf(m[1]);
  const rank = Number(m[2]);
  if (c < 0 || c >= n || rank < 1 || rank > n) return -1;
  return (n - rank) * n + c;
}

export const moveName = (s: GameState, m: Move | null) => (m ? `${squareName(s, m.from)}${squareName(s, m.to)}` : 'pass');

/** "e2e4", "e2-e4", "E2 E4" → lance. 'pass' → null. undefined = não entendi. */
export function parseMove(s: GameState, raw: unknown): Move | null | undefined {
  if (typeof raw !== 'string') return undefined;
  const t = raw.trim().toLowerCase().replace(/[\s\-x:]/g, '');
  if (t === 'pass') return null;
  const m = /^([a-z]\d{1,2})([a-z]\d{1,2})$/.exec(t);
  if (!m) return undefined;
  const from = parseSquare(s, m[1]);
  const to = parseSquare(s, m[2]);
  return from < 0 || to < 0 ? undefined : { from, to };
}

/** Letra da peça: maiúscula = brancas, minúscula = pretas (como no FEN). */
export const pieceLetter = (p: Pick<Piece, 'kind' | 'color'>) => (p.color === 'w' ? p.kind : p.kind.toLowerCase());

export const PIECE_NAMES: Record<Kind, string> = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' };
export const COLOR_NAMES: Record<Color, string> = { w: 'white', b: 'black' };

/** Fileiras de cima para baixo (8 → 1), uma string por fileira: "....k..." */
export function boardRows(s: GameState): string[] {
  const n = s.config.size;
  const rows: string[] = [];
  for (let r = 0; r < n; r++) {
    let line = '';
    for (let c = 0; c < n; c++) {
      const p = s.board[r * n + c];
      line += p ? pieceLetter(p) : '.';
    }
    rows.push(line);
  }
  return rows;
}

/** Tabuleiro em texto, com coordenadas e o que cada fileira faz na esteira. */
export function boardText(s: GameState): string {
  const n = s.config.size;
  const half = n / 2;
  const rows = boardRows(s);
  const files = FILES.slice(0, n).split('').join(' ');
  const out = [`    ${files}`];
  rows.forEach((line, r) => {
    const rank = n - r;
    let note = '';
    if (r === 0) note = 'black back row (black pieces arrive here) · belt ↓';
    else if (r < half - 1) note = 'belt ↓ (toward the center)';
    else if (r === half - 1 || r === half) note = 'fixed tray (does not move)';
    else if (r === n - 1) note = 'white back row (white pieces arrive here) · belt ↑';
    else note = 'belt ↑ (toward the center)';
    out.push(`${String(rank).padStart(2)}  ${line.split('').join(' ')}   ${note}`);
  });
  out.push(`    ${files}`);
  return out.join('\n');
}

/** Lances que faltam até o próximo evento de fim de rodada (1 = logo depois do próximo lance). */
export function movesUntil(s: GameState, every: number, offset: number): number {
  return 2 - (s.ply % 2) + 2 * roundsUntil(s, every, offset);
}

export { opponent };
