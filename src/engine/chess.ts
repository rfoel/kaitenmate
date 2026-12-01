// Xadrez clássico (estilo 'chess', config.chess): tabuleiro inicial e regras da FIDE, sem esteira e sem fila.
// As regras vêm do chess.js; aqui só traduzimos entre o GameState do Kaitenmate (casas 0..63, peças com id
// para o 3D animar) e o FEN. Só importa tipos de game.ts (game.ts chama estas funções).
import { Chess, type Move as CMove, type Square } from 'chess.js';
import type { Color, GameState, Kind, Move, Piece } from './game';

export const CHESS_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Como uma partida de xadrez terminou (além do mate, os empates). */
export type ChessEnd = 'checkmate' | 'stalemate' | 'repetition' | 'fifty' | 'material';

/** O que o xadrez guarda além do tabuleiro: a posição em FEN e as posições desde o último lance irreversível. */
export interface ChessInfo {
  fen: string;
  /** Posições (FEN sem os relógios) desde o último lance de peão ou captura, para a tripla repetição. */
  seen: string[];
  end?: ChessEnd;
}

const FILES = 'abcdefgh';
/** Casa 0..63 (linha 0 = fileira 8) → "e4". */
export const sqName = (sq: number) => `${FILES[sq % 8]}${8 - Math.floor(sq / 8)}` as Square;
export const sqIndex = (name: string) => (8 - Number(name[1])) * 8 + FILES.indexOf(name[0]);
const posKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

/** Lances legais por posição: o mesmo FEN aparece muitas vezes (UI, validação, notação). */
const cache = new Map<string, CMove[]>();
function legal(fen: string): CMove[] {
  let moves = cache.get(fen);
  if (!moves) {
    if (cache.size > 2000) cache.clear();
    moves = new Chess(fen).moves({ verbose: true });
    cache.set(fen, moves);
  }
  return moves;
}

const toMove = (m: CMove): Move => ({
  from: sqIndex(m.from),
  to: sqIndex(m.to),
  ...(m.promotion && { promo: m.promotion.toUpperCase() as Kind }),
});

/** Monta o tabuleiro inicial em `s` (que acabou de ser criado vazio). */
export function chessSetup(s: GameState) {
  const c = new Chess(CHESS_START);
  c.board().forEach((rank, r) =>
    rank.forEach((p, col) => {
      if (p) s.board[r * 8 + col] = { id: s.nextId++, kind: p.type.toUpperCase() as Kind, color: p.color };
    }),
  );
  s.chess = { fen: CHESS_START, seen: [posKey(CHESS_START)] };
}

export const chessMovesFrom = (s: GameState, from: number): Move[] =>
  s.winner ? [] : legal(s.chess!.fen).filter((m) => sqIndex(m.from) === from).map(toMove);

export const chessAllMoves = (s: GameState): Move[] => (s.winner ? [] : legal(s.chess!.fen).map(toMove));

export const chessAttacked = (s: GameState, sq: number, by: Color) => new Chess(s.chess!.fen).isAttacked(sqName(sq), by);

/** O lance de xadrez de `m` (promoção sem peça escolhida = dama), ou undefined se for ilegal. */
export function findChessMove(s: GameState, m: Move): CMove | undefined {
  const options = legal(s.chess!.fen).filter((x) => x.from === sqName(m.from) && x.to === sqName(m.to));
  if (options.length <= 1) return options[0];
  const promo = (m.promo ?? 'Q').toLowerCase();
  return options.find((x) => x.promotion === promo);
}

/** SAN do lance ("Nf3", "exd8=Q+", "O-O"), ou null se for ilegal. */
export const chessSan = (s: GameState, m: Move) => findChessMove(s, m)?.san ?? null;

/** Aplica o lance em `s` (já clonado): tabuleiro com os ids, capturas, FEN, fim de jogo. */
export function chessMakeMove(s: GameState, m: Move) {
  const cm = findChessMove(s, m);
  if (!cm) throw new Error(`lance ilegal: ${sqName(m.from)}${sqName(m.to)}`);
  const c = new Chess(s.chess!.fen);
  c.move(cm);
  const piece = s.board[m.from]!;
  const color = piece.color;
  const moved: Piece = { ...piece, moved: true, ...(cm.promotion && { kind: cm.promotion.toUpperCase() as Kind }) };
  s.board[m.from] = null;
  s.board[m.to] = moved;
  // en passant: o peão capturado está ao lado, não na casa de destino
  if (cm.flags.includes('e')) s.board[Math.floor(m.from / 8) * 8 + (m.to % 8)] = null;
  // roque: a torre pula para o outro lado do rei
  if (cm.flags.includes('k') || cm.flags.includes('q')) {
    const r = Math.floor(m.from / 8) * 8;
    const [rf, rt] = cm.flags.includes('k') ? [r + 7, r + 5] : [r, r + 3];
    s.board[rt] = { ...s.board[rf]!, moved: true };
    s.board[rf] = null;
  }
  if (cm.captured) s.captures[color].push(cm.captured.toUpperCase() as Kind);

  const fen = c.fen();
  const key = posKey(fen);
  const halfmoves = Number(fen.split(' ')[4]);
  const seen = halfmoves === 0 ? [key] : [...s.chess!.seen, key];
  const info: ChessInfo = { fen, seen };
  if (c.isCheckmate()) info.end = 'checkmate';
  else if (c.isStalemate()) info.end = 'stalemate';
  else if (c.isInsufficientMaterial()) info.end = 'material';
  else if (seen.filter((k) => k === key).length >= 3) info.end = 'repetition';
  else if (halfmoves >= 100) info.end = 'fifty';
  if (info.end) s.winner = info.end === 'checkmate' ? color : 'draw';
  s.chess = info;
}

/** Lance em SAN ("Nf3", "O-O", "exd8=Q+") na posição de `s`, ou undefined se não for um lance legal. */
export function parseSan(s: GameState, san: string): Move | undefined {
  try {
    const m = new Chess(s.chess!.fen).move(san);
    return toMove(m);
  } catch {
    return undefined;
  }
}

/** O rei de quem joga agora está em xeque? */
export const chessInCheck = (s: GameState) => !!s.chess && new Chess(s.chess.fen).inCheck();
