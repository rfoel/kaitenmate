// Motor do Kaitenmate — lógica pura, sem DOM.
// Pensado para rodar igual no navegador, no worker da IA e (futuramente) no servidor online.
// O xadrez clássico (estilo 'chess') usa o mesmo GameState, com as regras em ./chess.
import { chessAllMoves, chessAttacked, ChessInfo, chessMakeMove, chessMovesFrom, chessSetup } from './chess';

export type Color = 'w' | 'b';
export type Kind = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';
export type SpawnKind = Exclude<Kind, 'K'>;

export interface Piece {
  id: number;
  kind: Kind;
  color: Color;
  /** Já fez algum lance (ser empurrado pela esteira não conta). Peão sem lance pode andar 2. */
  moved?: boolean;
}

export interface Move {
  from: number;
  to: number;
  /** Xadrez: peça escolhida na promoção (ausente = dama). */
  promo?: Kind;
}

export interface Config {
  size: number;
  /** A esteira anda nas rodadas em que round % conveyorEvery === conveyorOffset. */
  conveyorEvery: number;
  conveyorOffset: number;
  /** Peças novas entram nas rodadas em que round % spawnEvery === spawnOffset. */
  spawnEvery: number;
  spawnOffset: number;
  queueSize: number;
  /** Peso de sorteio de cada tipo de peça que chega. */
  weights: Record<SpawnKind, number>;
  /** Limite de lances (plies) antes de declarar empate. */
  maxPlies: number;
  /**
   * Modo competitivo: em vez de sortear peças sem fim, as peças que chegam são exatamente estas
   * (embaralhadas pelo seed), na MESMA ordem para os dois jogadores. Acabou o jogo de peças, não chega mais nada.
   * Ausente = modo aleatório (usa `weights`).
   */
  deck?: Partial<Record<SpawnKind, number>>;
  /**
   * Peça nova chega numa casa segura: que o adversário não ataca e de onde ela não ataca a peça nova dele.
   * Sem isso, a peça das pretas podia chegar já atacada e as brancas (que jogam logo depois) capturavam de graça.
   * Ausente nas partidas salvas antes dessa regra (o replay delas continua igual).
   */
  safeSpawn?: boolean;
  /**
   * Quando a esteira anda. Ausente = 'round' (partidas das regras v1).
   * - 'split' (regras v2): a esteira do lado das pretas (fileiras 6–8) anda depois do lance das brancas e a do
   *   lado das brancas (1–3) depois do lance das pretas; cada um reage ao empurrão do próprio lado.
   * - 'round' (regras v1): as duas andam juntas depois do lance das pretas. As brancas reagiam primeiro ao
   *   tabuleiro empurrado e ganhavam bem mais (scripts/balance.ts).
   * - 'alternate': a esteira inteira anda ora depois do lance das brancas, ora depois do das pretas (experimento).
   */
  conveyorTiming?: 'round' | 'split' | 'alternate';
  /** O empurrão nunca leva um rei para uma casa atacada: o rei fica, como se a casa estivesse ocupada. */
  kingSafePush?: boolean;
  /**
   * Começo sorteado (regras v3, estilo aleatório): em vez de rei + 3 peões, rei + 3 peças sorteadas (pesos de
   * `weights`), as mesmas para os dois lados, em casas sorteadas das duas fileiras de trás de cada um, sem nenhuma
   * peça começando atacada (placeRandomStart). Ausente = rei + 3 peões.
   */
  randomStart?: boolean;
  /** Xadrez clássico: tabuleiro inicial e regras da FIDE (xeque-mate, roque, en passant, empates); sem esteira nem fila. */
  chess?: boolean;
}

/** O que os dois estilos têm em comum (regras atuais). */
const BASE_CONFIG: Config = {
  size: 8,
  conveyorEvery: 2,
  conveyorOffset: 0,
  spawnEvery: 2,
  spawnOffset: 1,
  queueSize: 3,
  weights: { P: 34, N: 18, B: 18, R: 18, Q: 7 },
  maxPlies: 300,
  safeSpawn: true,
  conveyorTiming: 'split',
};

/** Estilo aleatório: começo sorteado e peças sorteadas sem fim. */
export const DEFAULT_CONFIG: Config = { ...BASE_CONFIG, randomStart: true };

/** Um jogo de xadrez completo, tirando o que já começa no tabuleiro (rei + 3 peões): 12 peças. */
export const COMPETITIVE_CONFIG: Config = {
  ...BASE_CONFIG,
  deck: { P: 5, N: 2, B: 2, R: 2, Q: 1 },
};

/** Xadrez clássico: o resto da config não vale (sem esteira, sem fila); maxPlies é só uma trava. */
export const CHESS_CONFIG: Config = { ...BASE_CONFIG, queueSize: 0, maxPlies: 1000, safeSpawn: false, chess: true };

/**
 * Estilo de partida: aleatório (peças sorteadas sem fim), competitivo (mesmas peças, mesma ordem, acabam)
 * ou xadrez clássico (sem esteira).
 */
export type GameStyle = 'random' | 'competitive' | 'chess';
export const GAME_STYLES: GameStyle[] = ['random', 'competitive', 'chess'];

/**
 * Versão das regras. Suba sempre que uma regra (ou o DEFAULT_CONFIG) mudar, e faça configFor dar a config
 * antiga para as versões anteriores: partidas em andamento e salvas continuam com as regras com que começaram.
 * 1: esteira inteira depois do lance das pretas. 2: cada metade anda antes da vez do seu lado (split).
 * 3: o estilo aleatório começa com rei + 3 peças sorteadas (randomStart); o competitivo é igual ao da v2.
 */
export const RULES_VERSION = 3;

/**
 * Versão das regras de uma config (o contrário de configFor). O competitivo da v2 e o da v3 são iguais:
 * conta como v3, que é a que configFor devolve igual.
 */
export const rulesOf = (cfg: Config): number => (cfg.chess ? RULES_VERSION : cfg.conveyorTiming !== 'split' ? 1 : cfg.randomStart || cfg.deck ? 3 : 2);

/** Config de um estilo nas regras `rules` (padrão: as atuais). */
export function configFor(style: GameStyle, rules = RULES_VERSION): Config {
  if (style === 'chess') return CHESS_CONFIG;
  let cfg = style === 'competitive' ? COMPETITIVE_CONFIG : DEFAULT_CONFIG;
  if (rules < 3) {
    const { randomStart: _, ...before } = cfg;
    cfg = before;
  }
  return rules < 2 ? { ...cfg, conveyorTiming: 'round' } : cfg;
}
/** Como a partida acabou pelo tabuleiro: xeque-mate (xadrez), rei capturado ou empate. */
export const boardEnd = (s: GameState): 'checkmate' | 'king' | 'draw' =>
  s.winner === 'draw' ? 'draw' : s.chess ? 'checkmate' : 'king';
export const styleOf = (s: GameState): GameStyle => (s.config.chess ? 'chess' : s.config.deck ? 'competitive' : 'random');

export type Winner = Color | 'draw' | null;

export interface GameState {
  config: Config;
  /** Índice = linha * size + coluna. Linha 0 é o topo (lado das pretas). */
  board: (Piece | null)[];
  turn: Color;
  /** Número de lances já feitos (cada jogador conta 1). */
  ply: number;
  queues: Record<Color, SpawnKind[]>;
  /** Modo competitivo: peças que ainda vão entrar na fila depois das que estão nela (em ordem). */
  deck?: Record<Color, SpawnKind[]>;
  nextId: number;
  seed: number;
  winner: Winner;
  lastMove: Move | null;
  /** Peças capturadas POR cada cor (os "pratinhos" que cada um pegou). */
  captures: Record<Color, Kind[]>;
  /** Xadrez clássico: posição (FEN) e histórico para os empates. */
  chess?: ChessInfo;
}

export type StepKind = 'conveyor' | 'spawn';
/** Que parte da esteira anda: 'top' = lado das pretas (fileiras 6–8), 'bottom' = lado das brancas (1–3). */
export type ConveyorHalf = 'both' | 'top' | 'bottom';
export interface Step {
  kind: StepKind;
  state: GameState;
  /** Para spawn: ids das peças que entraram. */
  spawned?: number[];
  /** Para conveyor: que metade andou. */
  half?: ConveyorHalf;
}

// ---------- utilidades ----------

export const opponent = (c: Color): Color => (c === 'w' ? 'b' : 'w');
export const row = (s: GameState, sq: number) => Math.floor(sq / s.config.size);
export const col = (s: GameState, sq: number) => sq % s.config.size;
export const round = (s: GameState) => Math.floor(s.ply / 2);

/** PRNG determinístico (mulberry32). Muta s.seed — só usar em estados já clonados. */
function rand(s: GameState): number {
  let t = (s.seed = (s.seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function randomKind(s: GameState): SpawnKind {
  const entries = Object.entries(s.config.weights) as [SpawnKind, number][];
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let r = rand(s) * total;
  for (const [k, w] of entries) {
    r -= w;
    if (r < 0) return k;
  }
  return 'P';
}

export function clone(s: GameState): GameState {
  return {
    ...s,
    board: s.board.slice(),
    queues: { w: s.queues.w.slice(), b: s.queues.b.slice() },
    ...(s.deck && { deck: { w: s.deck.w.slice(), b: s.deck.b.slice() } }),
    captures: { w: s.captures.w.slice(), b: s.captures.b.slice() },
  };
}

// ---------- criação ----------

export function newGame(seed = (Math.random() * 2 ** 32) >>> 0, config: Config = DEFAULT_CONFIG): GameState {
  const n = config.size;
  const s: GameState = {
    config,
    board: new Array(n * n).fill(null),
    turn: 'w',
    ply: 0,
    queues: { w: [], b: [] },
    nextId: 1,
    seed,
    winner: null,
    lastMove: null,
    captures: { w: [], b: [] },
  };
  const put = (r: number, c: number, kind: Kind, color: Color) => {
    s.board[r * n + c] = { id: s.nextId++, kind, color };
  };
  if (config.chess) {
    chessSetup(s);
    return s;
  }
  const mid = Math.floor(n / 2);
  // Começo enxuto: rei + 3 peças (peões, ou sorteadas no estilo aleatório). O resto chega pela fila.
  put(n - 1, mid, 'K', 'w');
  put(0, mid, 'K', 'b');
  if (!config.randomStart || !placeRandomStart(s)) {
    for (const dc of [-1, 0, 1]) {
      put(n - 2, mid + dc, 'P', 'w');
      put(1, mid + dc, 'P', 'b');
    }
  }
  if (config.deck) {
    // um embaralhamento só, copiado para os dois: mesma ordem para brancas e pretas
    const all: SpawnKind[] = [];
    for (const [k, count] of Object.entries(config.deck) as [SpawnKind, number][]) for (let i = 0; i < count; i++) all.push(k);
    for (let i = all.length - 1; i > 0; i--) {
      const j = Math.floor(rand(s) * (i + 1));
      [all[i], all[j]] = [all[j], all[i]];
    }
    s.queues = { w: all.slice(0, config.queueSize), b: all.slice(0, config.queueSize) };
    s.deck = { w: all.slice(config.queueSize), b: all.slice(config.queueSize) };
    return s;
  }
  for (let i = 0; i < config.queueSize; i++) {
    s.queues.w.push(randomKind(s));
    s.queues.b.push(randomKind(s));
  }
  return s;
}

/**
 * Começo sorteado (config.randomStart): as mesmas 3 peças sorteadas para os dois lados, cada lado em casas
 * sorteadas das suas duas fileiras de trás (peão só na da frente). As casas não são espelhadas: espelhadas, toda
 * coluna teria peça dos dois lados e uma torre ou dama sempre começaria atacando. Sorteia de novo enquanto alguma
 * peça começar atacada, porque as brancas jogam primeiro e capturariam de graça. false se não achar.
 */
function placeRandomStart(s: GameState): boolean {
  const n = s.config.size;
  const free = (color: Color, kind: SpawnKind) => {
    const back = color === 'w' ? n - 1 : 0;
    const front = color === 'w' ? n - 2 : 1;
    const out: number[] = [];
    for (const r of kind === 'P' ? [front] : [front, back]) for (let c = 0; c < n; c++) if (!s.board[r * n + c]) out.push(r * n + c);
    return out;
  };
  for (let tries = 0; tries < 200; tries++) {
    const kinds = [randomKind(s), randomKind(s), randomKind(s)];
    const placed: number[] = [];
    for (const color of ['w', 'b'] as Color[]) {
      for (const kind of kinds) {
        const options = free(color, kind);
        const sq = options[Math.floor(rand(s) * options.length)];
        s.board[sq] = { id: s.nextId + placed.length, kind, color };
        placed.push(sq);
      }
    }
    if (!s.board.some((p, sq) => p && isAttacked(s, sq, opponent(p.color)))) {
      s.nextId += placed.length;
      return true;
    }
    for (const sq of placed) s.board[sq] = null;
  }
  return false;
}

/** Modo competitivo: quantas peças ainda vão chegar para `color` (fila + resto do jogo). null no modo aleatório. */
export function piecesLeft(s: GameState, color: Color): number | null {
  return s.deck ? s.queues[color].length + s.deck[color].length : null;
}

// ---------- movimentos ----------

const KNIGHT = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const ROOK = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const BISHOP = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

/** Movimentos pseudo-legais: não existe xeque formal, perder o rei = perder o jogo. */
export function movesFrom(s: GameState, from: number): Move[] {
  if (s.config.chess) return chessMovesFrom(s, from);
  const p = s.board[from];
  if (!p) return [];
  const n = s.config.size;
  const r0 = row(s, from);
  const c0 = col(s, from);
  const out: Move[] = [];
  const inside = (r: number, c: number) => r >= 0 && r < n && c >= 0 && c < n;
  const at = (r: number, c: number) => s.board[r * n + c];

  const step = (deltas: number[][]) => {
    for (const [dr, dc] of deltas) {
      const r = r0 + dr, c = c0 + dc;
      if (!inside(r, c)) continue;
      const t = at(r, c);
      if (!t || t.color !== p.color) out.push({ from, to: r * n + c });
    }
  };
  const slide = (dirs: number[][]) => {
    for (const [dr, dc] of dirs) {
      let r = r0 + dr, c = c0 + dc;
      while (inside(r, c)) {
        const t = at(r, c);
        if (t) {
          if (t.color !== p.color) out.push({ from, to: r * n + c });
          break;
        }
        out.push({ from, to: r * n + c });
        r += dr;
        c += dc;
      }
    }
  };

  switch (p.kind) {
    case 'K': step(KING); break;
    case 'N': step(KNIGHT); break;
    case 'R': slide(ROOK); break;
    case 'B': slide(BISHOP); break;
    case 'Q': slide(ROOK); slide(BISHOP); break;
    case 'P': {
      const dir = p.color === 'w' ? -1 : 1;
      const r = r0 + dir;
      if (inside(r, c0) && !at(r, c0)) {
        out.push({ from, to: r * n + c0 });
        // primeiro lance do peão: pode andar 2 casas se as duas estiverem livres
        const r2 = r0 + 2 * dir;
        if (!p.moved && inside(r2, c0) && !at(r2, c0)) out.push({ from, to: r2 * n + c0 });
      }
      for (const dc of [-1, 1]) {
        const c = c0 + dc;
        if (!inside(r, c)) continue;
        const t = at(r, c);
        if (t && t.color !== p.color) out.push({ from, to: r * n + c });
      }
      break;
    }
  }
  return out;
}

export function allMoves(s: GameState, color: Color = s.turn): Move[] {
  if (s.config.chess) return color === s.turn ? chessAllMoves(s) : [];
  const out: Move[] = [];
  for (let i = 0; i < s.board.length; i++) {
    const p = s.board[i];
    if (p && p.color === color) out.push(...movesFrom(s, i));
  }
  return out;
}

export function findKing(s: GameState, color: Color): number {
  return s.board.findIndex((p) => p?.kind === 'K' && p.color === color);
}

export function isAttacked(s: GameState, sq: number, by: Color): boolean {
  if (s.config.chess) return chessAttacked(s, sq, by);
  return allMoves(s, by).some((m) => m.to === sq);
}

// ---------- aplicar lance ----------

/** Só o lance em si (sem esteira/spawn). Retorna novo estado. */
export function makeMove(s0: GameState, m: Move | null): GameState {
  const s = clone(s0);
  if (m && s.config.chess) {
    chessMakeMove(s, m);
    s.lastMove = { from: m.from, to: m.to };
  } else if (m) {
    const p = s.board[m.from]!;
    const captured = s.board[m.to];
    let moved: Piece = p.moved ? p : { ...p, moved: true };
    const lastRow = p.color === 'w' ? 0 : s.config.size - 1;
    if (p.kind === 'P' && row(s, m.to) === lastRow) moved = { ...moved, kind: 'Q' };
    s.board[m.to] = moved;
    s.board[m.from] = null;
    s.lastMove = m;
    if (captured) s.captures[p.color].push(captured.kind);
    if (captured?.kind === 'K') s.winner = p.color;
  } else {
    s.lastMove = null; // sem lances possíveis: passa a vez
  }
  s.ply++;
  s.turn = opponent(s.turn);
  if (!s.winner && s.ply >= s.config.maxPlies) s.winner = 'draw';
  return s;
}

/** Efeitos de fim de rodada (esteira e chegada de peças), em etapas para a UI animar. */
export function endOfTurnSteps(s0: GameState): Step[] {
  if (s0.winner || s0.ply === 0 || s0.config.chess) return [];
  const afterBlack = s0.ply % 2 === 0;
  // a rodada que o lance das pretas fecha; o lance das brancas pertence a ela também
  const rd = Math.ceil(s0.ply / 2);
  const cfg = s0.config;
  const steps: Step[] = [];
  let s = s0;

  const half = conveyorHalf(cfg, rd, afterBlack);
  if (half) {
    s = conveyor(s, half);
    steps.push({ kind: 'conveyor', state: s, half });
  }
  if (afterBlack && rd % cfg.spawnEvery === cfg.spawnOffset % cfg.spawnEvery) {
    const res = spawn(s);
    if (res.spawned.length) {
      s = res.state;
      steps.push({ kind: 'spawn', state: s, spawned: res.spawned });
    }
  }
  return steps;
}

/** Lance completo: movimento + efeitos de fim de rodada. */
export function applyMove(s: GameState, m: Move | null): GameState {
  const after = makeMove(s, m);
  const steps = endOfTurnSteps(after);
  return steps.length ? steps[steps.length - 1].state : after;
}

/** Quantas rodadas faltam até o próximo evento (0 = acontece ao fim desta rodada). */
export function roundsUntil(s: GameState, every: number, offset: number): number {
  const rd = round(s) + 1; // rodada que termina após o lance das pretas
  return (((offset % every) - rd) % every + every) % every;
}

/**
 * Próximo empurrão da esteira: em quantos lances (1 = logo depois do próximo lance) e que metade anda.
 * Vale para qualquer conveyorTiming (no 'split' as metades andam em lances diferentes).
 */
export function nextConveyor(s: GameState): { moves: number; half: ConveyorHalf } | null {
  if (s.config.chess) return null;
  for (let k = 1; ; k++) {
    const ply = s.ply + k;
    const half = conveyorHalf(s.config, Math.ceil(ply / 2), ply % 2 === 0);
    if (half) return { moves: k, half };
  }
}

/** Que parte da esteira anda depois do lance que leva a partida a este ply, ou null. */
function conveyorHalf(cfg: Config, rd: number, afterBlack: boolean): ConveyorHalf | null {
  if (rd % cfg.conveyorEvery !== cfg.conveyorOffset % cfg.conveyorEvery) return null;
  switch (cfg.conveyorTiming ?? 'round') {
    case 'round':
      return afterBlack ? 'both' : null;
    case 'split':
      return afterBlack ? 'bottom' : 'top';
    case 'alternate':
      return (Math.floor(rd / cfg.conveyorEvery) % 2 === 0) === afterBlack ? 'both' : null;
  }
}

/**
 * Esteira: a metade de cima desce, a metade de baixo sobe, as 2 linhas centrais ficam paradas.
 * Processa do centro para fora — se a casa da frente está ocupada, a peça não anda.
 */
export function conveyor(s0: GameState, which: ConveyorHalf = 'both'): GameState {
  const s = clone(s0);
  const n = s.config.size;
  const half = n / 2;
  // metade de cima: linhas half-2 .. 0 descem
  if (which !== 'bottom') for (let r = half - 2; r >= 0; r--) shiftRow(s, r, +1);
  // metade de baixo: linhas half+1 .. n-1 sobem
  if (which !== 'top') for (let r = half + 1; r < n; r++) shiftRow(s, r, -1);
  s.lastMove = null;
  return s;
}

function shiftRow(s: GameState, r: number, dir: number) {
  const n = s.config.size;
  for (let c = 0; c < n; c++) {
    const from = r * n + c;
    const to = (r + dir) * n + c;
    const p = s.board[from];
    if (!p || s.board[to]) continue;
    s.board[to] = p;
    s.board[from] = null;
    // rei empurrado para casa atacada: volta e fica (como se a casa da frente estivesse ocupada)
    if (p.kind === 'K' && s.config.kingSafePush && isAttacked(s, to, opponent(p.color))) {
      s.board[from] = p;
      s.board[to] = null;
    }
  }
}

/** Cada jogador recebe a próxima peça da fila numa casa livre da sua última linha. */
function spawn(s0: GameState): { state: GameState; spawned: number[] } {
  if (s0.deck) return spawnDeck(s0);
  const s = clone(s0);
  const n = s.config.size;
  const spawned: number[] = [];
  for (const color of ['w', 'b'] as Color[]) {
    const r = color === 'w' ? n - 1 : 0;
    let free: number[] = [];
    for (let c = 0; c < n; c++) if (!s.board[r * n + c]) free.push(r * n + c);
    if (!free.length) continue; // fileira cheia: a peça espera na fila
    const kind = s.queues[color][0];
    if (s.config.safeSpawn) free = safeOrAll(s, color, kind, free, spawned);
    const sq = free[Math.floor(rand(s) * free.length)];
    s.queues[color].shift();
    s.queues[color].push(randomKind(s));
    const id = s.nextId++;
    s.board[sq] = { id, kind, color };
    spawned.push(id);
  }
  return { state: s, spawned };
}

/**
 * Modo competitivo: um sorteio só de coluna para os dois (justo dos dois lados). Cada um recebe a peça
 * na coluna sorteada ou na livre mais perto dela (empate: a da esquerda). Fila vazia = não chega mais nada.
 */
function spawnDeck(s0: GameState): { state: GameState; spawned: number[] } {
  const s = clone(s0);
  const n = s.config.size;
  const spawned: number[] = [];
  const want = Math.floor(rand(s) * n);
  for (const color of ['w', 'b'] as Color[]) {
    if (!s.queues[color].length) continue;
    const r = color === 'w' ? n - 1 : 0;
    let free: number[] = [];
    for (let c = 0; c < n; c++) if (!s.board[r * n + c]) free.push(r * n + c);
    if (!free.length) continue; // fileira cheia: a peça espera na fila
    const kind = s.queues[color][0];
    if (s.config.safeSpawn) free = safeOrAll(s, color, kind, free, spawned);
    let best = free[0];
    for (const sq of free) if (Math.abs(col(s, sq) - want) < Math.abs(col(s, best) - want)) best = sq;
    s.queues[color].shift();
    const more = s.deck![color].shift();
    if (more) s.queues[color].push(more);
    const id = s.nextId++;
    s.board[best] = { id, kind, color };
    spawned.push(id);
  }
  return { state: s, spawned };
}

/**
 * Casas (entre `free`) onde a peça nova de `color` chega em segurança: o adversário não a ataca e ela não
 * ataca uma peça que acabou de chegar para ele (`fresh`). Se nenhuma servir, todas valem.
 */
function safeOrAll(s: GameState, color: Color, kind: SpawnKind, free: number[], fresh: number[]): number[] {
  const opp = opponent(color);
  const safe = free.filter((sq) => {
    s.board[sq] = { id: -1, kind, color };
    const ok =
      !isAttacked(s, sq, opp) &&
      !movesFrom(s, sq).some((m) => fresh.includes(s.board[m.to]?.id ?? 0));
    s.board[sq] = null;
    return ok;
  });
  return safe.length ? safe : free;
}
