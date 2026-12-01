// Lógica das salas online, pura (sem rede nem banco): recebe a sala e devolve a sala nova
// + as mensagens a enviar. Usada igual pelo servidor Node local e pela Lambda na AWS.
//
// Cada jogador tem um *token* secreto do seu lugar (guardado no navegador). A conexão pode
// cair e voltar (refresh, internet, limite de 2h do API Gateway): com o token, a pessoa
// reassume o mesmo lugar e recebe o estado atual. Só "Sair da sala" libera o lugar.
import { boardEnd, CHESS_CONFIG, Color, COMPETITIVE_CONFIG, Config, DEFAULT_CONFIG, endOfTurnSteps, GameState, makeMove, Move, newGame, opponent, Step } from '../engine/game';
import { isLegal, pack, PackedMove, randomSeed } from '../engine/replay';
import type { EndReason, Seat, ServerMsg } from './protocol';
import { CLAIM_AFTER_MS } from './rating';

export interface Room {
  code: string;
  /** Conexão atual de cada jogador (ausente = desconectado no momento). */
  players: Partial<Record<Color, string>>;
  /** Token do lugar de cada jogador (ausente = lugar livre). */
  tokens: Partial<Record<Color, string>>;
  state: GameState | null;
  rematch: Color[];
  /** Partida ranqueada (fila): quem é quem. Sem revanche; sair conta como derrota. */
  ranked?: Record<Color, RankedSeat>;
  /** Desde quando (ms) cada jogador está desconectado. */
  awaySince?: Partial<Record<Color, number>>;
  /** Contas de quem está jogando (salas com amigos; quem joga sem conta não aparece). */
  users?: Partial<Record<Color, RoomUser>>;
  /** Sala de xadrez clássico (sem esteira); a revanche também. */
  chess?: boolean;
  /** Partida atual gravada: seed inicial e lances (para salvar e dar replay). */
  seed0?: number;
  moves?: PackedMove[];
}

export interface RoomUser {
  userId: string;
  username: string | null;
}

export interface RankedSeat extends Seat {
  userId: string;
}

export interface Outgoing {
  to: string;
  msg: ServerMsg;
}

export interface Result {
  /** Sala atualizada; null = apagar a sala. */
  room: Room | null;
  out: Outgoing[];
  /** Uma partida acabou agora: o servidor salva (e, se for ranqueada, aplica as notas). */
  finished?: Finished;
}

export interface Finished {
  kind: 'ranked' | 'friend';
  seed: number;
  config: Config;
  moves: PackedMove[];
  winner: Color | 'draw';
  reason: EndReason;
  /** Contas de cada lado (para o histórico). */
  users: Partial<Record<Color, RoomUser>>;
  ranked?: Record<Color, RankedSeat>;
}

function finish(room: Room, winner: Color | 'draw' | null, reason: EndReason): Finished | undefined {
  if (!winner || room.seed0 === undefined || !room.state) return undefined;
  const users = room.ranked
    ? { w: { userId: room.ranked.w.userId, username: room.ranked.w.username }, b: { userId: room.ranked.b.userId, username: room.ranked.b.username } }
    : { ...room.users };
  return {
    kind: room.ranked ? 'ranked' : 'friend',
    seed: room.seed0,
    config: room.state.config,
    moves: room.moves ?? [],
    winner,
    reason,
    users,
    ranked: room.ranked,
  };
}

const COLORS: Color[] = ['w', 'b'];
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export function randomCode(): string {
  return Array.from({ length: 4 }, () => CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)]).join('');
}

export function normalizeCode(code: unknown): string {
  return String(code ?? '').toUpperCase().trim();
}

export function colorOf(room: Room, conn: string): Color | null {
  return COLORS.find((c) => room.players[c] === conn) ?? null;
}

/**
 * Estado como o jogador vê: sem o seed. Com ele (e o código do jogo, que é público) daria para calcular
 * todas as peças que ainda vão chegar e onde vão cair. Só o servidor sorteia, então o navegador não precisa.
 */
export const forClient = (state: GameState): GameState => ({
  ...state,
  seed: 0,
  // competitivo: quais peças ainda vêm é público (um jogo de xadrez), a ordem não
  ...(state.deck && { deck: { w: state.deck.w.slice().sort(), b: state.deck.b.slice().sort() } }),
});
const stepsForClient = (steps: Step[]): Step[] => steps.map((st) => ({ ...st, state: forClient(st.state) }));

const tell = (room: Room, c: Color, msg: ServerMsg): Outgoing[] => {
  const to = room.players[c];
  return to ? [{ to, msg }] : [];
};

function startMsg(room: Room, c: Color, resumed = false): ServerMsg {
  const ranked = room.ranked && {
    w: { username: room.ranked.w.username, rating: room.ranked.w.rating },
    b: { username: room.ranked.b.username, rating: room.ranked.b.rating },
  };
  return { t: 'start', code: room.code, color: c, state: forClient(room.state!), token: room.tokens[c]!, resumed, ranked };
}

export function createRoom(code: string, conn: string, token: string, user?: RoomUser, chess = false): Result {
  const room: Room = { code, players: { w: conn }, tokens: { w: token }, state: null, rematch: [], users: user ? { w: user } : {}, ...(chess && { chess }) };
  return { room, out: [{ to: conn, msg: { t: 'created', code, token } }] };
}

/** Ranqueada: os dois jogadores já vêm da fila, a partida começa na hora. */
export function createRankedRoom(
  code: string,
  seats: Record<Color, { conn: string; token: string; seat: RankedSeat }>,
): Result {
  return start({
    code,
    players: { w: seats.w.conn, b: seats.b.conn },
    tokens: { w: seats.w.token, b: seats.b.token },
    state: null,
    rematch: [],
    ranked: { w: seats.w.seat, b: seats.b.seat },
  });
}

function start(room: Room): Result {
  const seed = randomSeed();
  const next: Room = { ...room, state: newGame(seed, room.ranked ? COMPETITIVE_CONFIG : room.chess ? CHESS_CONFIG : DEFAULT_CONFIG), seed0: seed, moves: [], rematch: [] };
  return { room: next, out: COLORS.flatMap((c) => tell(next, c, startMsg(next, c))) };
}

/**
 * Entrar na sala. Com o token de um lugar, reassume esse lugar (volta à partida).
 * Sem token, ocupa um lugar livre com o novo token `fresh`.
 */
export function joinRoom(room: Room, conn: string, token: string | undefined, fresh: string, user?: RoomUser): Result {
  const mine = token ? COLORS.find((c) => room.tokens[c] === token) : undefined;
  if (mine) {
    const awaySince = { ...room.awaySince };
    delete awaySince[mine];
    const users = user && !room.ranked ? { ...room.users, [mine]: user } : room.users;
    const next: Room = { ...room, players: { ...room.players, [mine]: conn }, awaySince, users };
    const other = opponent(mine);
    const out: Outgoing[] = next.state
      ? [{ to: conn, msg: startMsg(next, mine, true) }, ...tell(next, other, { t: 'opponent-back' })]
      : [{ to: conn, msg: { t: 'created', code: room.code, token: token! } }]; // ainda esperando oponente
    return { room: next, out };
  }
  if (colorOf(room, conn)) return { room, out: [] };
  const free = COLORS.find((c) => !room.tokens[c]);
  if (!free) return { room, out: [{ to: conn, msg: { t: 'error', code: 'room-full' } }] };
  const users = { ...room.users };
  if (user) users[free] = user;
  else delete users[free];
  const next: Room = {
    ...room,
    players: { ...room.players, [free]: conn },
    tokens: { ...room.tokens, [free]: fresh },
    users,
  };
  return next.tokens.w && next.tokens.b ? start(next) : { room: next, out: [] };
}

export function playMove(room: Room, conn: string, move: Move | null): Result {
  const c = colorOf(room, conn);
  if (!c || !room.state) return { room, out: [] };
  if (!isLegal(room.state, c, move)) {
    return { room, out: [{ to: conn, msg: { t: 'error', code: 'invalid-move' } }] };
  }
  const after = makeMove(room.state, move);
  const steps = endOfTurnSteps(after);
  const next: Room = {
    ...room,
    state: steps.length ? steps[steps.length - 1].state : after,
    moves: [...(room.moves ?? []), pack(move)],
  };
  const msg: ServerMsg = { t: 'turn', after: forClient(after), steps: stepsForClient(steps) };
  const finished = finish(next, after.winner, boardEnd(after));
  return { room: next, out: COLORS.flatMap((p) => tell(next, p, msg)), finished };
}

/** Quem fica leva a vitória (o outro saiu ou sumiu). */
function forfeit(room: Room, winner: Color, reason: 'left' | 'away'): { room: Room; out: Outgoing[] } {
  const state = { ...room.state!, winner };
  const next: Room = { ...room, state };
  return { room: next, out: tell(next, winner, { t: 'forfeit', state: forClient(state), reason }) };
}

const inProgress = (room: Room) => !!room.state && !room.state.winner;

/** Ranqueada: o oponente está fora há CLAIM_AFTER_MS ou mais, quem ficou pede a vitória. */
export function claimWin(room: Room, conn: string, now: number): Result {
  const c = colorOf(room, conn);
  if (!c || !room.ranked || !inProgress(room)) return { room, out: [] };
  const opp = opponent(c);
  const since = room.awaySince?.[opp];
  if (room.players[opp] || since === undefined || now - since < CLAIM_AFTER_MS) {
    return { room, out: [{ to: conn, msg: { t: 'error', code: 'cannot-claim' } }] };
  }
  return { ...forfeit(room, c, 'away'), finished: finish(room, c, 'away') };
}

export function requestRematch(room: Room, conn: string): Result {
  const c = colorOf(room, conn);
  if (!c || !room.state?.winner || room.ranked) return { room, out: [] };
  const rematch = room.rematch.includes(c) ? room.rematch : [...room.rematch, c];
  if (rematch.length < 2) return { room: { ...room, rematch }, out: tell(room, opponent(c), { t: 'rematch-wait' }) };
  // revanche: troca as cores (cada um leva o seu token junto)
  return start({
    ...room,
    players: { w: room.players.b, b: room.players.w },
    tokens: { w: room.tokens.b, b: room.tokens.w },
    users: { w: room.users?.b, b: room.users?.w },
  });
}

/** A conexão caiu (refresh, internet...): o lugar continua reservado. */
export function disconnect(room: Room, conn: string, now: number): Result {
  const c = colorOf(room, conn);
  if (!c) return { room, out: [] };
  const players = { ...room.players };
  delete players[c];
  const next: Room = { ...room, players, awaySince: { ...room.awaySince, [c]: now } };
  return { room: next, out: next.state ? tell(next, opponent(c), { t: 'opponent-away' }) : [] };
}

/** "Sair da sala": libera o lugar de verdade. Sala sem ninguém com lugar é apagada. */
export function leaveRoom(room: Room, conn: string): Result {
  const c = colorOf(room, conn);
  if (!c) return { room, out: [] };
  const players = { ...room.players };
  const tokens = { ...room.tokens };
  const users = { ...room.users };
  delete players[c];
  delete tokens[c];
  delete users[c];
  // sair de uma ranqueada em andamento é desistir: o oponente vence
  const quit = !!room.ranked && inProgress(room);
  const finished = quit ? finish(room, opponent(c), 'left') : undefined;
  if (!tokens[opponent(c)]) return { room: null, out: [], finished };
  const next: Room = { ...room, players, tokens, users };
  if (quit) {
    const f = forfeit(next, opponent(c), 'left');
    return { room: f.room, out: [...f.out, ...tell(f.room, opponent(c), { t: 'opponent-left' })], finished };
  }
  return { room: next, out: tell(next, opponent(c), { t: 'opponent-left' }) };
}
