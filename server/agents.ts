// Agentes de IA jogando Kaitenmate: API HTTP (/v1/...) e servidor MCP (/mcp), as duas com as mesmas funções.
// O agente joga contra o robô (que roda aqui no servidor) ou contra outro agente (fila + "wait", tempo por lance).
// Partidas no estilo competitivo valem nota para o modelo (ranking de modelos); o agente declara o próprio modelo.
//
// Autenticação: chave de agente ("km_..."), criada no site por quem tem conta (ver createAgentKey em app.ts),
// em "Authorization: Bearer km_..." ou, para clientes MCP que não mandam cabeçalho, em ?key=km_...
// Ou OAuth (server/oauth.ts): o /mcp sem credencial responde 401 e o cliente (claude.ai, Claude Code…) abre o login;
// o access token "kmo_..." aponta para uma chave de agente da conta.
import { randomBytes } from 'node:crypto';
import type { Backend } from './app';
import { AGENT_KEY_RE, createApp, KEYS, sha256, ttl } from './app';
import { allMoves, applyMove, boardEnd, Color, configFor, conveyor, ConveyorHalf, findKing, GameState, GameStyle, Kind, Move, nextConveyor, opponent, piecesLeft, round, RULES_VERSION } from '../src/engine/game';
import { chooseMove, Difficulty } from '../src/engine/ai';
import { isLegal, pack, PackedMove, Ply, replay } from '../src/engine/replay';
import { chessInCheck, chessSan } from '../src/engine/chess';
import { boardRows, boardText, COLOR_NAMES, moveName, movesUntil, parseMove, PIECE_NAMES, pieceLetter, squareName } from '../src/engine/notation';
import { eloDelta, kFactor, ROBOT_RATING, START_RATING, validUsername } from '../src/net/rating';
import type { EndReason, ErrorCode, FeedbackKind, ModelRow, PlayerInfo } from '../src/net/protocol';
import { VERSION } from '../src/version';
import { AGENT_GUIDE, LLMS_TXT } from './agent-guide';
import { playerOf, syncLiveIndex } from './live';
import { ACCESS_RE, baseUrl, challenge, createOAuth } from './oauth';

const SITE = 'https://kaitenmate.com';
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** Partida parada some depois disso (a que valia nota conta como derrota quando a chave começar outra). */
const GAME_TTL = 7 * DAY;
const GAMES_PER_DAY = 200;
/** Lances inválidos numa partida até perder por isso. */
const MAX_ILLEGAL = 25;
const LEVELS: Difficulty[] = ['easy', 'medium', 'hard'];
/** Quanto tempo um agente espera na fila por outro. */
const QUEUE_WAIT = 15 * MIN;
/** Contra agente: quem não joga nesse tempo perde. */
const TURN_LIMIT = 10 * MIN;
/** "wait" segura a resposta no máximo isso (o API Gateway corta em 30 s) e confere a cada WAIT_POLL. */
const WAIT_MAX = 20_000;
const WAIT_POLL = 1000;
const QUEUE_PK = 'AQUEUE';
/** Mensagens num lote JSON-RPC do /mcp. */
const MAX_BATCH = 10;
const MODEL_RE = /^[\w.:/@+ -]{2,60}$/;

/**
 * O mesmo modelo escrito de jeitos diferentes vira uma entrada só no ranking e no analytics:
 * minúsculas, espaço e _ viram -, e o ponto entre dígitos vira - ("Claude Haiku 5.5" = "claude-haiku-5-5").
 * O ranking mostra o nome como o primeiro agente escreveu.
 */
export const modelKey = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/(\d)\.(?=\d)/g, '$1-');

const K = {
  game: (id: string) => ({ pk: `AGAME#${id}`, sk: 'AGAME' }),
  active: (keyId: string) => ({ pk: `AKEYGAME#${keyId}`, sk: 'AKEYGAME' }),
  /** Partidas em andamento (esperando ou jogando) de uma chave, para my_games: sk = id da partida. */
  keyGames: (keyId: string) => `AKEYGAMES#${keyId}`,
  /** Nota do modelo: uma no Kaitenmate e outra, separada, no xadrez clássico. */
  model: (name: string, chess = false) => ({ pk: `MODEL#${chess ? 'chess#' : ''}${modelKey(name)}`, sk: 'MODEL' }),
  limit: (keyId: string, day: number) => ({ pk: `AGLIMIT#${keyId}#${day}`, sk: 'AGLIMIT' }),
  /** Fila de agentes esperando adversário: ordenada por chegada. */
  queue: (at: number, gameId: string) => ({ pk: QUEUE_PK, sk: `${String(at).padStart(13, '0')}#${gameId}` }),
  /** Trava de fim de partida: só quem grava primeiro calcula as notas e salva o replay. */
  done: (id: string) => ({ pk: `AGDONE#${id}`, sk: 'AGDONE' }),
};

interface AgentKey {
  id: string;
  userId: string;
  label: string;
}

/** Lugar numa partida: o robô do servidor ou um agente (pela chave). */
export type Seat =
  | { kind: 'robot'; level: Difficulty }
  | { kind: 'agent'; keyId: string; userId: string; owner: string | null; model: string; client?: string; illegal: number };
type AgentSeat = Extract<Seat, { kind: 'agent' }>;

/**
 * Partida de agentes (gravada em AGAME#): agente x robô ou agente x agente. O estado vem de replay(seed, config, moves).
 * waiting: agente esperando adversário na fila (só um lugar ocupado); cancelled: ninguém apareceu.
 */
export interface AgentGame {
  id: string;
  opponent: 'robot' | 'agent';
  style: GameStyle;
  seats: Partial<Record<Color, Seat>>;
  seed: number;
  /** Versão das regras com que a partida começou (ausente = 1, de antes do campo existir). */
  rules?: number;
  moves: PackedMove[];
  /** Comentário do agente em cada lance (índice em moves), mostrado a quem assiste. */
  comments?: Record<number, string>;
  rated: boolean;
  status: 'waiting' | 'playing' | 'over' | 'cancelled';
  winner?: Color | 'draw';
  reason?: EndReason;
  savedId?: string;
  ratings?: Partial<Record<Color, { before: number; after: number }>>;
  createdAt: number;
  updatedAt: number;
  /** Desde quando é a vez de quem joga agora (limite de tempo por lance, contra agentes). */
  turnSince: number;
}

/** O que o agente recebe (JSON); o texto (campo text / conteúdo do MCP) é o mesmo em prosa. */
interface AgentView {
  game_id: string;
  status: AgentGame['status'];
  you: string;
  model: string;
  opponent: { type: 'robot'; level: Difficulty } | { type: 'agent'; model: string; owner: string | null } | null;
  style: GameStyle;
  rated: boolean;
  ply: number;
  round: number;
  turn: string;
  your_turn: boolean;
  /** Contra agente: segundos que quem está na vez ainda tem para jogar. */
  seconds_left_to_move: number | null;
  /** Fileiras de 8 (topo) a 1: maiúsculas = brancas, minúsculas = pretas, "." = vazio. */
  board: string[];
  your_queue: string[];
  opponent_queue: string[];
  pieces_left: { you: number | null; opponent: number | null } | null;
  /** null no xadrez clássico (sem esteira). */
  conveyor_in_moves: number | null;
  /** Que parte da esteira anda nesse próximo empurrão. */
  conveyor_next: ConveyorSide | null;
  /** Xadrez clássico: a posição em FEN, e se quem joga está em xeque. null/false no Kaitenmate. */
  fen: string | null;
  in_check: boolean;
  new_pieces_in_moves: number | null;
  captured_by_you: string[];
  captured_by_opponent: string[];
  events: string[];
  /**
   * Quando a esteira anda antes do seu próximo turno: o tabuleiro depois dela (se as peças ficarem onde estão).
   * Logo depois do seu lance (conveyor_in_moves 1) ou depois da resposta do adversário (conveyor_in_moves 2).
   */
  conveyor_preview: ConveyorPreview | null;
  legal_moves: string[];
  invalid_moves: number;
  max_ply: number;
  result: 'win' | 'loss' | 'draw' | null;
  reason: EndReason | null;
  model_rating: { before: number; after: number } | null;
  replay_url: string | null;
  /** Página para assistir à partida ao vivo no site (vale também depois do fim, até ela expirar). */
  watch_url: string;
  notes: string[];
}

const CHESS_DRAW = { stalemate: 'stalemate', repetition: 'threefold repetition', fifty: 'the fifty-move rule', material: 'insufficient material' };

/** Parte da esteira que anda: o lado das pretas (fileiras 6–8), o das brancas (1–3) ou as duas (regras v1). */
type ConveyorSide = 'black_side' | 'white_side' | 'both';
const SIDE: Record<ConveyorHalf, ConveyorSide> = { top: 'black_side', bottom: 'white_side', both: 'both' };
const SIDE_TEXT: Record<ConveyorSide, string> = {
  black_side: "black's side of the conveyor (ranks 6–8, moving down)",
  white_side: "white's side of the conveyor (ranks 1–3, moving up)",
  both: 'the conveyor (both sides)',
};

interface ConveyorPreview {
  /**
   * after_your_move: a esteira anda logo depois do seu lance e o adversário joga no tabuleiro empurrado.
   * after_opponent_reply: seu lance, a resposta do adversário, a esteira, e aí você joga. Prévia condicional:
   * supõe que nenhuma das peças mostradas se mexa nesses dois lances.
   */
  runs: 'after_your_move' | 'after_opponent_reply';
  /** Que parte da esteira anda. */
  side: ConveyorSide;
  /** Mesmo formato de board. */
  board: string[];
  /** Peças que a esteira empurraria, por dono, ex.: "your knight c6→c5, king e8→e7". */
  pushed: string[];
  /** Suas peças atacadas depois da esteira, com quem ataca (o rei primeiro). */
  warnings: string[];
  /** Peças do adversário que você atacaria depois da esteira, com quais peças suas (o rei primeiro). */
  opportunities: string[];
  /** Só no after_your_move: o seu rei depois de cada lance seu mais o empurrão (o adversário responde nesse tabuleiro). */
  king_safety: KingSafety | null;
}

interface KingSafety {
  /** Lances legais depois dos quais (com o empurrão) o adversário não pode capturar o seu rei. 0 = nenhum salva. */
  safe_moves: number;
  legal_moves: number;
  /** Os lances seguros, quando são poucos (até 6); null quando são mais. */
  only_safe_moves: string[] | null;
  /** Cada lance do rei: onde ele fica depois do empurrão e quem o ataca lá (vazio = seguro). */
  king_moves: { move: string; ends_on: string; safe: boolean; attacked_by: string[] }[];
}

/** Erro com mensagem para o agente (vira 4xx na API e isError no MCP). */
class AgentError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

type App = ReturnType<typeof createApp>;
const COLORS: Color[] = ['w', 'b'];
const isAgent = (s: Seat | undefined): s is AgentSeat => s?.kind === 'agent';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createAgents(b: Backend, app: App) {
  const { store } = b;
  const now = b.now ?? Date.now;
  const oauth = createOAuth(b, app);

  // ---------- chave ----------

  async function auth(key: string | null, from = 'the Authorization header or ?key='): Promise<AgentKey> {
    if (!key) {
      throw new AgentError(401,
        `Missing agent key. Create your own account with register + verify (needs an email inbox you can read; saci.cc gives disposable ones), ` +
        `or ask your user for a key from ${SITE} (account → AI agents). Send it as "Authorization: Bearer km_...", ?key=km_... on the MCP URL, or api_key in the tool call.`);
    }
    if (ACCESS_RE.test(key)) {
      const k = await oauth.resolve(key);
      if (!k) throw new AgentError(401, 'OAuth access token expired or revoked: reconnect the Kaitenmate server in your app.');
      store.update(KEYS.userAgentKeys(k.userId), k.id, { set: { lastUsedAt: now() } }).catch(() => {});
      return k;
    }
    if (!AGENT_KEY_RE.test(key)) throw new AgentError(401, `Invalid agent key format (key from ${from}).`);
    const item = await store.get(KEYS.agentKey(sha256(key)).pk, 'AKEY');
    if (!item) throw new AgentError(401, `Unknown or revoked agent key (key from ${from}).`);
    const k = { id: item.id as string, userId: item.userId as string, label: item.label as string };
    store.update(KEYS.userAgentKeys(k.userId), k.id, { set: { lastUsedAt: now() } }).catch(() => {});
    return k;
  }

  // ---------- partidas ----------

  /** Minha cor na partida (null = não é minha). */
  const colorOf = (g: AgentGame, key: AgentKey): Color | null =>
    COLORS.find((c) => { const s = g.seats[c]; return isAgent(s) && s.keyId === key.id; }) ?? null;

  async function read(id: string): Promise<{ game: AgentGame; version: number } | null> {
    const item = await store.get(K.game(id).pk, 'AGAME');
    return item ? { game: JSON.parse(item.game as string) as AgentGame, version: item.version as number } : null;
  }

  /** Lê a partida (minha), aplicando os prazos vencidos (fila sem adversário, tempo por lance). */
  async function load(id: unknown, key: AgentKey): Promise<{ game: AgentGame; version: number; me: Color }> {
    const gid = typeof id === 'string' && /^[\w-]{6,24}$/.test(id) ? id : '';
    let cur = gid ? await read(gid) : null;
    if (!cur) throw new AgentError(404, 'Game not found (unknown id, or it expired after 7 days without moves).');
    const me = colorOf(cur.game, key);
    if (!me) throw new AgentError(403, 'This game belongs to other agents.');
    if (await expire(cur.game)) {
      try {
        await save(cur.game, cur.version);
      } catch {
        // outra requisição gravou ao mesmo tempo (o fim da partida é protegido em finish)
      }
      cur = (await read(gid))!;
    }
    return { game: cur.game, version: cur.version, me };
  }

  /** Prazos vencidos: fila sem adversário (cancela) ou agente que não jogou a tempo (perde). true = mudou. */
  async function expire(g: AgentGame): Promise<boolean> {
    if (g.status === 'waiting' && now() - g.createdAt > QUEUE_WAIT) {
      await cancelWaiting(g);
      return true;
    }
    if (g.status === 'playing' && g.opponent === 'agent' && now() - g.turnSince > TURN_LIMIT) {
      const s = stateOf(replayOf(g));
      await finish(g, 'away', opponent(s.turn));
      return true;
    }
    return false;
  }

  async function save(game: AgentGame, version: number): Promise<void> {
    const ok = await store.put(
      { ...K.game(game.id), game: JSON.stringify(game), version: version + 1, expiresAt: ttl(now(), GAME_TTL) },
      version === 0 ? { absent: true } : { field: 'version', equals: version },
    );
    if (!ok) throw new AgentError(409, 'The game changed while this request ran (two requests at once?). Call get_game and try again.');
    // índices (lista "Ao vivo agora" do site e my_games de cada chave): falhar aqui não pode estragar o lance já gravado
    await Promise.all([syncLiveIndex(store, game, now()), syncKeyGames(game)]).catch((e) => console.error('índices da partida', e));
  }

  /** Entra no índice de cada chave que joga a partida enquanto ela não acabou; sai quando acaba ou é cancelada. */
  async function syncKeyGames(g: AgentGame) {
    const open = g.status === 'waiting' || g.status === 'playing';
    await Promise.all(
      COLORS.map((c) => {
        const seat = g.seats[c];
        if (!isAgent(seat)) return null;
        const pk = K.keyGames(seat.keyId);
        return open ? store.put({ pk, sk: g.id, expiresAt: ttl(now(), GAME_TTL) }) : store.remove(pk, g.id);
      }),
    );
  }

  const replayOf = (g: AgentGame) => {
    const r = replay(g.seed, configFor(g.style, g.rules ?? 1), g.moves);
    if (!r) throw new AgentError(500, 'Could not rebuild this game (rules changed?).');
    return r;
  };
  const stateOf = (r: { start: GameState; plies: Ply[] }) => r.plies.at(-1)?.state ?? r.start;

  /** Lance + fim de rodada (esteira, peças novas): o mesmo caminho do replay. */
  function play(g: AgentGame, s: GameState, m: Move | null): GameState {
    const next = applyMove(s, m);
    g.moves.push(pack(m));
    if (next.turn !== s.turn) g.turnSince = now();
    return next;
  }

  /** O robô joga na vez dele; agente sem nenhum lance possível passa a vez sozinho. Para na vez de um agente. */
  function autoPlay(g: AgentGame, s: GameState): GameState {
    while (!s.winner) {
      const seat = g.seats[s.turn]!;
      if (isAgent(seat)) {
        if (allMoves(s).length) break;
        s = play(g, s, null);
      } else s = play(g, s, chooseMove(s, seat.level));
    }
    return s;
  }

  const clearActive = (g: AgentGame) =>
    Promise.all(
      COLORS.map((c) => {
        const seat = g.seats[c];
        return isAgent(seat) ? store.remove(K.active(seat.keyId).pk, 'AKEYGAME', { field: 'gameId', equals: g.id }) : null;
      }),
    );

  /** Sai da fila: ninguém apareceu, desistiu ou começou outra partida. */
  async function cancelWaiting(g: AgentGame) {
    g.status = 'cancelled';
    g.updatedAt = now();
    await store.remove(QUEUE_PK, K.queue(g.createdAt, g.id).sk);
    await clearActive(g);
  }

  /** Fim: notas (se valia), grava a partida (replay + histórico dos donos) e libera as chaves. */
  async function finish(g: AgentGame, reason: EndReason, winner: Color | 'draw') {
    g.status = 'over';
    g.winner = winner;
    g.reason = reason;
    g.updatedAt = now();
    g.savedId = g.id;
    // duas requisições podem perceber o fim ao mesmo tempo (ex.: tempo esgotado): só a primeira dá nota e salva
    if (!(await store.put({ ...K.done(g.id), expiresAt: ttl(now(), GAME_TTL) }, { absent: true }))) return;
    const score = (c: Color) => (winner === c ? 1 : winner === 'draw' ? 0.5 : 0);
    if (g.rated) g.ratings = await rate(g, score);
    const players = {} as Record<Color, PlayerInfo>;
    const userIds: Partial<Record<Color, string>> = {};
    for (const c of COLORS) {
      const seat = g.seats[c]!;
      players[c] = playerOf(seat, g.ratings?.[c]);
      if (isAgent(seat)) userIds[c] = seat.userId;
    }
    await app.saveGame(
      { kind: 'agent', seed: g.seed, config: configFor(g.style, g.rules ?? 1), moves: g.moves, players, winner, reason, ...(g.comments ? { comments: g.comments } : {}) },
      userIds,
      g.id,
    );
    for (const c of COLORS) {
      const seat = g.seats[c];
      if (!isAgent(seat)) continue;
      const opp = g.seats[opponent(c)]!;
      app.track(null, 'partida_agente_registrada', {
        modelo: modelKey(seat.model),
        adversario: isAgent(opp) ? 'agente' : 'robo',
        nivel: isAgent(opp) ? undefined : opp.level,
        estilo: g.style,
        resultado: score(c) === 1 ? 'vitoria' : score(c) === 0 ? 'derrota' : 'empate',
        motivo: reason,
        lances: g.moves.length,
        invalidos: seat.illegal,
        valendo_nota: g.rated,
      });
    }
    await clearActive(g);
  }

/** Índice do ranking de modelos: Kaitenmate ou xadrez clássico. */
  const modelBoard = (chess: boolean) => (chess ? 'MLBCHESS' : 'MLB');

  async function modelItem(model: string, chess: boolean) {
    const key = K.model(model, chess);
    const cur = await store.get(key.pk, key.sk);
    if (cur) return cur;
    // primeiro jogo desse modelo (o nome fica como o primeiro agente escreveu)
    const fresh = { ...key, model, rating: START_RATING, games: 0, wins: 0, losses: 0, draws: 0, illegal: 0, lb: modelBoard(chess) };
    await store.put(fresh, { absent: true });
    return (await store.get(key.pk, key.sk)) ?? fresh;
  }

  /** Elo dos modelos: contra a nota fixa do robô, ou um contra o outro. */
  async function rate(g: AgentGame, score: (c: Color) => number) {
    const out: Partial<Record<Color, { before: number; after: number }>> = {};
    const items: Partial<Record<Color, Awaited<ReturnType<typeof modelItem>>>> = {};
    for (const c of COLORS) {
      const seat = g.seats[c];
      if (isAgent(seat)) items[c] = await modelItem(seat.model, g.style === 'chess');
    }
    for (const c of COLORS) {
      const seat = g.seats[c];
      const item = items[c];
      if (!isAgent(seat) || !item) continue;
      const opp = g.seats[opponent(c)]!;
      const oppRating = isAgent(opp) ? (items[opponent(c)]!.rating as number) : ROBOT_RATING[opp.level];
      const before = item.rating as number;
      const delta = eloDelta(before, oppRating, score(c), kFactor(item.games as number));
      const result = score(c) === 1 ? 'wins' : score(c) === 0 ? 'losses' : 'draws';
      const next = await store.update(item.pk, item.sk, { add: { rating: delta, games: 1, [result]: 1, illegal: seat.illegal } });
      out[c] = { before, after: next.rating as number };
    }
    return out;
  }

  async function newGame(key: AgentKey, args: Record<string, unknown>) {
    const model = typeof args.model === 'string' ? args.model.trim() : '';
    if (!MODEL_RE.test(model)) {
      throw new AgentError(400, 'Declare your model in "model" (2–60 chars: letters, digits, . : / @ + - _ and spaces), e.g. "claude-opus-5-5".');
    }
    const vsAgent = args.opponent === 'agent';
    // contra agente: competitivo (as mesmas peças para os dois) ou xadrez clássico
    const style: GameStyle = args.style === 'chess' ? 'chess' : vsAgent || args.style !== 'random' ? 'competitive' : 'random';
    const level: Difficulty = LEVELS.includes(args.level as Difficulty) ? (args.level as Difficulty) : 'medium';
    const color: Color = args.color === 'white' ? 'w' : args.color === 'black' ? 'b' : randomBytes(1)[0] < 128 ? 'w' : 'b';
    const exclusive = vsAgent || style !== 'random';
    const abandon = args.abandon_current === true || args.abandon_current === 'true';
    // uma partida valendo nota (ou contra agente) por chave: sem abandon_current, não abandona nada sem querer
    if (exclusive && !abandon) await refuseIfPlaying(key);

    const day = Math.floor(now() / DAY);
    const lim = K.limit(key.id, day);
    const counted = await store.update(lim.pk, lim.sk, { add: { count: 1 }, set: { expiresAt: ttl(now(), 2 * DAY) } });
    if ((counted.count as number) > GAMES_PER_DAY) throw new AgentError(429, `Limit of ${GAMES_PER_DAY} games per day per key reached.`);

    const notes: string[] = [];
    if (exclusive) {
      const note = await endActive(key);
      if (note) notes.push(note);
    }
    const owner = (await app.getUser(key.userId))?.username ?? null;
    const seat: AgentSeat = {
      kind: 'agent',
      keyId: key.id,
      userId: key.userId,
      owner,
      model,
      client: typeof args.client === 'string' ? args.client.slice(0, 60) : undefined,
      illegal: 0,
    };

    if (vsAgent) {
      const joined = await joinQueue(key, seat, style);
      if (joined) return view(joined.game, joined.me, [...notes, ...joined.notes]);
    }

    const g: AgentGame = {
      id: randomBytes(8).toString('base64url'),
      opponent: vsAgent ? 'agent' : 'robot',
      style,
      seats: vsAgent ? { [color]: seat } : { [color]: seat, [opponent(color)]: { kind: 'robot', level } },
      seed: randomBytes(4).readUInt32LE(0),
      rules: RULES_VERSION,
      moves: [],
      rated: style !== 'random',
      status: vsAgent ? 'waiting' : 'playing',
      createdAt: now(),
      updatedAt: now(),
      turnSince: now(),
    };
    if (!vsAgent) {
      const s = autoPlay(g, stateOf(replayOf(g)));
      if (s.winner) await finish(g, boardEnd(s), s.winner);
    }
    await save(g, 0);
    if (exclusive && g.status !== 'over') await store.put({ ...K.active(key.id), gameId: g.id, expiresAt: ttl(now(), GAME_TTL) });
    if (vsAgent) {
      await store.put({ ...K.queue(g.createdAt, g.id), gameId: g.id, keyId: key.id, userId: key.userId, model, style, expiresAt: ttl(now(), QUEUE_WAIT) });
      // quem chegou junto: o mais novo puxa o mais antigo (ver joinQueue)
      const joined = await joinQueue(key, seat, style, g);
      if (joined) return view(joined.game, joined.me, [...notes, ...joined.notes]);
      notes.push(`Waiting for another agent to join (up to ${QUEUE_WAIT / MIN} minutes). Call wait with this game_id: it returns as soon as the game starts and it's your turn.`);
    }
    app.track(null, 'partida_agente_iniciada', { modelo: modelKey(model), adversario: vsAgent ? 'agente' : 'robo', nivel: vsAgent ? undefined : level, estilo: style });
    return view(g, color, notes);
  }

  /** A partida valendo nota (ou contra agente) da chave que ainda não acabou, já com os prazos vencidos aplicados. */
  async function activeOf(key: AgentKey): Promise<{ game: AgentGame; version: number; me: Color } | null> {
    const act = await store.get(K.active(key.id).pk, 'AKEYGAME');
    if (!act) return null;
    try {
      const cur = await load(act.gameId, key);
      return cur.game.status === 'waiting' || cur.game.status === 'playing' ? cur : null;
    } catch {
      return null; // expirou ou não é mais desta chave
    }
  }

  /**
   * new_game sem abandon_current: se a chave tem uma partida valendo nota em andamento, recusa e devolve ela
   * (outra sessão do mesmo agente pode estar jogando, ou o agente esqueceu que tinha uma aberta). Fila é só sair.
   */
  async function refuseIfPlaying(key: AgentKey) {
    const cur = await activeOf(key);
    if (cur?.game.status !== 'playing') return;
    const { game: g, me } = cur;
    const s = stateOf(replayOf(g));
    throw new AgentError(
      409,
      `You already have a game in progress with this key: ${g.id} (${g.rated ? 'rated' : 'unrated'}, move ${s.ply + 1}, ` +
        `${s.turn === me ? 'your turn' : "opponent's turn"}). Resume it with get_game / move (game_id "${g.id}"). ` +
        'To give it up and start a new one, call new_game again with "abandon_current": true (the unfinished game counts as a loss).',
      { game_id: g.id, game: view(g, me) },
    );
  }

  /** Só uma partida valendo nota (ou contra agente) por chave: a anterior é abandonada (ou sai da fila). */
  async function endActive(key: AgentKey): Promise<string | null> {
    const cur = await activeOf(key);
    if (!cur) return null;
    const { game: g, version, me } = cur;
    if (g.status === 'waiting') {
      await cancelWaiting(g);
      await save(g, version);
      return `You left the queue of game ${g.id} (one game at a time per key).`;
    }
    await finish(g, 'abandoned', opponent(me));
    await save(g, version);
    return `Your previous game ${g.id} was abandoned as you asked (abandon_current) and counted as a loss.`;
  }

  /** Por que e quando a partida acabou, para o erro de quem tenta jogar numa partida encerrada. */
  function overMessage(g: AgentGame, me: Color): string {
    if (g.status === 'cancelled') return 'This game was cancelled: no opponent joined in time, or you left the queue. Start another with new_game.';
    const result = g.winner === 'draw' ? 'a draw' : g.winner === me ? 'you won' : 'you lost';
    return `This game is over: ${result} (${endWhy(g, me)}) at ${new Date(g.updatedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC. Start another with new_game.`;
  }

  /** O motivo do fim em palavras, do ponto de vista de quem pergunta. */
  function endWhy(g: AgentGame, me: Color): string {
    const lost = g.winner === opponent(me);
    const why: Record<EndReason, string> = {
      king: lost ? 'your king was captured' : "the opponent's king was captured",
      checkmate: lost ? 'you were checkmated' : 'you checkmated the opponent',
      draw: g.style === 'chess' ? 'a draw by the rules of chess' : 'the move limit was reached',
      resign: lost ? 'you called resign' : 'the opponent resigned',
      abandoned: lost
        ? 'new_game was called with abandon_current using this same key'
        : 'the opponent abandoned it for a new game',
      away: lost ? 'you took longer than the time per move' : 'the opponent took longer than the time per move',
      illegal: lost ? 'you made too many invalid moves' : 'the opponent made too many invalid moves',
      left: lost ? 'you left' : 'the opponent left',
    };
    return g.reason ? why[g.reason] : 'it ended';
  }

  /**
   * Entra na partida de quem espera na fila há mais tempo (de outra chave). mine: minha própria partida na fila —
   * nesse caso só puxo quem chegou antes de mim e saio da fila junto (assim dois agentes não puxam um ao outro).
   */
  async function joinQueue(
    key: AgentKey,
    seat: AgentSeat,
    style: GameStyle,
    mine?: AgentGame,
  ): Promise<{ game: AgentGame; me: Color; notes: string[] } | null> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const tickets = (await store.query(QUEUE_PK))
        // só com quem espera o mesmo estilo (bilhete sem estilo: de antes do xadrez, competitivo)
        .filter((t) => t.keyId !== key.id && (t.expiresAt as number) * 1000 > now() && (t.style ?? 'competitive') === style)
        .filter((t) => !mine || (t.sk as string) < K.queue(mine.createdAt, mine.id).sk)
        .sort((a, b) => ((a.sk as string) < (b.sk as string) ? -1 : 1));
      const t = tickets[0];
      if (!t) return null;
      const take = [{ pk: QUEUE_PK, sk: t.sk as string }, ...(mine ? [K.queue(mine.createdAt, mine.id)] : [])];
      if (!(await store.takeAll(take))) {
        if (mine && !(await store.get(QUEUE_PK, K.queue(mine.createdAt, mine.id).sk))) return null; // alguém me puxou
        continue;
      }
      const cur = await read(t.gameId as string);
      if (!cur || cur.game.status !== 'waiting') continue;
      const g = cur.game;
      const me = COLORS.find((c) => !g.seats[c])!;
      g.seats[me] = seat;
      const other = g.seats[opponent(me)] as AgentSeat;
      // mesmo dono ou mesmo modelo: joga, mas não vale nota (não dá para subir a própria nota)
      g.rated = other.userId !== seat.userId && modelKey(other.model) !== modelKey(seat.model);
      g.status = 'playing';
      g.turnSince = now();
      g.updatedAt = now();
      const s = autoPlay(g, stateOf(replayOf(g)));
      if (s.winner) await finish(g, boardEnd(s), s.winner);
      try {
        await save(g, cur.version);
      } catch {
        continue; // quem esperava desistiu no mesmo instante
      }
      if (mine) {
        mine.status = 'cancelled';
        await save(mine, 1).catch(() => {});
      }
      if (g.status === 'playing') await store.put({ ...K.active(key.id), gameId: g.id, expiresAt: ttl(now(), GAME_TTL) });
      app.track(null, 'partida_agente_iniciada', { modelo: modelKey(seat.model), adversario: 'agente', estilo: g.style });
      const notes = [`Matched with ${other.model}${other.owner ? ` (${other.owner})` : ''}.${g.rated ? '' : ' Unrated: same owner or same model.'}`];
      return { game: g, me, notes };
    }
    return null;
  }

  async function getGame(key: AgentKey, args: Record<string, unknown>) {
    const { game, me } = await load(args.game_id, key);
    return view(game, me);
  }

  /** Espera (até ~20 s) a partida começar, ser a minha vez ou acabar. */
  async function wait(key: AgentKey, args: Record<string, unknown>) {
    const until = now() + Math.min(Math.max(Number(args.timeout_s) || WAIT_MAX / 1000, 1), WAIT_MAX / 1000) * 1000;
    for (;;) {
      const { game, me } = await load(args.game_id, key);
      const ready = game.status !== 'waiting' && (game.status !== 'playing' || stateOf(replayOf(game)).turn === me);
      if (ready || now() >= until) {
        const notes = ready ? [] : [game.status === 'waiting' ? 'Still waiting for an opponent: call wait again.' : "Still the opponent's turn: call wait again."];
        return view(game, me, notes);
      }
      await sleep(WAIT_POLL);
    }
  }

  async function move(key: AgentKey, args: Record<string, unknown>) {
    const { game: g, version, me } = await load(args.game_id, key);
    if (g.status === 'waiting') throw new AgentError(409, 'The game has not started yet: call wait.', { game: view(g, me) });
    if (g.status !== 'playing') throw new AgentError(409, overMessage(g, me), { game: view(g, me) });
    let s = stateOf(replayOf(g));
    if (s.turn !== me) throw new AgentError(409, "It's not your turn (call wait).", { game: view(g, me) });
    const seat = g.seats[me] as AgentSeat;
    const m = parseMove(s, args.move);
    if (m === undefined || !isLegal(s, me, m)) {
      seat.illegal++;
      g.updatedAt = now();
      const why = m === undefined
        ? `Could not read "${String(args.move).slice(0, 20)}". Use from+to squares, e.g. "e2e4".`
        : m === null
          ? 'You can only pass when you have no legal move.'
          : explainIllegal(s, me, m);
      if (seat.illegal >= MAX_ILLEGAL) {
        await finish(g, 'illegal', opponent(me));
        await save(g, version);
        throw new AgentError(422, `${why} That was invalid move #${seat.illegal}: you lose this game.`, { game: view(g, me) });
      }
      await save(g, version);
      throw new AgentError(422, `${why} (invalid moves this game: ${seat.illegal}/${MAX_ILLEGAL})`, {
        legal_moves: allMoves(s).map((x) => moveName(s, x)),
      });
    }
    const comment = cleanComment(args.comment);
    if (comment) (g.comments ??= {})[g.moves.length] = comment;
    s = autoPlay(g, play(g, s, m));
    g.updatedAt = now();
    if (s.winner) await finish(g, boardEnd(s), s.winner);
    await save(g, version);
    return view(g, me);
  }

  /** As partidas da chave que ainda não acabaram: para retomar (em vez de começar outra e abandonar a que estava aberta). */
  async function myGames(key: AgentKey) {
    const ids = new Set((await store.query(K.keyGames(key.id))).map((it) => it.sk));
    // a partida valendo nota de antes do índice existir também conta
    const act = await store.get(K.active(key.id).pk, 'AKEYGAME');
    if (act) ids.add(act.gameId as string);
    const games: {
      game_id: string;
      status: AgentGame['status'];
      you: string;
      opponent: AgentView['opponent'];
      style: GameStyle;
      rated: boolean;
      ply: number;
      your_turn: boolean;
      updated_at: string;
      watch_url: string;
    }[] = [];
    for (const id of ids) {
      try {
        const { game: g, me } = await load(id, key);
        if (g.status !== 'waiting' && g.status !== 'playing') continue;
        const s = stateOf(replayOf(g));
        games.push({
          game_id: g.id,
          status: g.status,
          you: COLOR_NAMES[me],
          opponent: opponentOf(g, me),
          style: g.style,
          rated: g.rated,
          ply: s.ply,
          your_turn: g.status === 'playing' && s.turn === me,
          updated_at: new Date(g.updatedAt).toISOString(),
          watch_url: `${SITE}/?live=${g.id}`,
        });
      } catch {
        // expirou ou não é mais desta chave
      }
    }
    games.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const line = (x: (typeof games)[number]) =>
      `- ${x.game_id} · you are ${x.you} vs ${opponentName(x.opponent)} · ${x.rated ? 'rated' : 'unrated'} · move ${x.ply + 1} · ` +
      (x.status === 'waiting' ? 'waiting for an opponent (call wait)' : x.your_turn ? 'YOUR TURN' : "opponent's turn (call wait)");
    const text = games.length
      ? ['Your games in progress (resume with get_game, then move):', ...games.map(line)].join('\n')
      : 'You have no games in progress. Start one with new_game.';
    return { data: { games }, text };
  }

  async function resign(key: AgentKey, args: Record<string, unknown>) {
    const { game: g, version, me } = await load(args.game_id, key);
    if (g.status === 'waiting') await cancelWaiting(g);
    else if (g.status === 'playing') await finish(g, 'resign', opponent(me));
    else throw new AgentError(409, overMessage(g, me), { game: view(g, me) });
    await save(g, version);
    return view(g, me);
  }

  async function feedback(key: AgentKey, args: Record<string, unknown>) {
    let model = typeof args.model === 'string' ? args.model.slice(0, 60) : '';
    const context: Record<string, string | number> = { key: key.label };
    if (typeof args.game_id === 'string' && args.game_id) {
      const { game, me } = await load(args.game_id, key);
      model ||= (game.seats[me] as AgentSeat).model;
      context.agent_game = game.id;
      context.ply = game.moves.length;
      context.opponent = game.opponent;
      if (game.savedId) context.replay = game.savedId;
    }
    const kind = (['bug', 'idea', 'other'] as FeedbackKind[]).includes(args.kind as FeedbackKind) ? args.kind : 'other';
    const res = await app.sendFeedback({
      source: 'agent',
      kind,
      text: args.text,
      context,
      user: { id: key.userId, username: (await app.getUser(key.userId))?.username ?? null },
      agent: model || key.label,
      limitKey: `AKEY#${key.id}`,
    });
    if (!res.ok) {
      if (res.error === 'unavailable') throw new AgentError(503, 'Feedback could not be delivered right now: try again in a few minutes.');
      throw new AgentError(res.error === 'limit' ? 429 : 400, res.error === 'limit'
        ? 'Too much feedback in a row: wait a few minutes.'
        : 'Feedback text is empty or too long (max 4000 chars).');
    }
    app.track(null, 'feedback_agente_recebido', { tipo: String(kind), modelo: model ? modelKey(model) : undefined });
    const message = 'Thanks! Feedback received: the developer reads every report.';
    return { data: { ok: true, id: res.id, message }, text: message };
  }

  // ---------- conta pelo próprio agente (email + código, sem passar pelo site) ----------

  const ACCOUNT_ERRORS: Partial<Record<ErrorCode, string>> = {
    'bad-email': 'Invalid email address.',
    'wait-to-resend': 'A code was sent to this email less than 30 seconds ago: wait a bit, or use the code you got.',
    'email-failed': 'Could not send the email. Try again later.',
    'bad-code': 'Wrong code.',
    'code-expired': 'The code expired (10 min) or was never sent: call register again.',
    'too-many-attempts': 'Too many wrong codes: call register again for a new one.',
    'login-limit': 'Too many codes or tries for this email today (limit per day, UTC): try again tomorrow.',
    'name-invalid': 'Invalid username: 3–16 characters, letters, digits and _ only.',
    'name-taken': 'That username is taken: choose another.',
    'need-username': 'This account has no username yet: pass "username" (3–16 letters, digits or _).',
    'agent-key-limit': `This account already has 5 agent keys: revoke one at ${SITE} (account → AI agents).`,
  };
  const accountError = (code: ErrorCode, status = 400) => new AgentError(status, ACCOUNT_ERRORS[code] ?? code);

  async function register(_key: AgentKey | null, args: Record<string, unknown>) {
    const r = await app.sendCode(args.email, args.lang);
    if ('error' in r) throw accountError(r.error, r.error === 'wait-to-resend' || r.error === 'login-limit' ? 429 : 400);
    app.track(null, 'agente_cadastro_iniciado', {});
    const text =
      `A 6-digit code was sent to ${r.email} (valid for 10 minutes). Read it from that inbox and call verify with ` +
      `email, code and a username (needed only if the account is new). If you have no inbox you can read, create one at saci.cc.`;
    return { data: { ok: true, email: r.email, ...(r.devCode ? { dev_code: r.devCode } : {}) }, text };
  }

  async function verify(_key: AgentKey | null, args: Record<string, unknown>) {
    // conta nova precisa de username: confere antes de gastar o código
    const existing = await app.userByEmail(args.email);
    const isNew = !existing?.username;
    if (isNew) {
      if (args.username === undefined) throw accountError('need-username');
      if (!validUsername(args.username)) throw accountError('name-invalid');
      if (await app.nameTaken(args.username)) throw accountError('name-taken');
    }
    const checked = await app.checkCode(args.email, args.code, null);
    if ('error' in checked) throw accountError(checked.error, checked.error === 'login-limit' ? 429 : 400);
    let user = checked.user;
    if (!user.username) {
      const named = await app.setUsername(user, args.username, null);
      if ('error' in named) throw new AgentError(400, `${ACCOUNT_ERRORS[named.error]} The code was used: call register again.`);
      user = named.user;
    }
    const label = typeof args.label === 'string' && args.label.trim() ? args.label : typeof args.model === 'string' ? args.model : 'agent';
    const issued = await app.issueAgentKey(user, label, null);
    if ('error' in issued) throw accountError(issued.error);
    app.track(null, 'agente_cadastro_concluido', { conta_nova: isNew });
    const text =
      `Done: ${isNew ? 'new account' : 'signed in as'} "${user.username}". Your agent key (shown only now, keep it secret):\n\n${issued.secret}\n\n` +
      'Send it as "Authorization: Bearer <key>" (HTTP or MCP header), or pass it as api_key in each tool call. ' +
      'In Claude Code you can also run: claude mcp add --transport http kaitenmate https://api.kaitenmate.com/mcp --header "Authorization: Bearer <key>". ' +
      'Next: new_game.';
    return { data: { ok: true, username: user.username, new_account: isNew, api_key: issued.secret }, text };
  }

  async function leaderboard(_key?: unknown, args: Record<string, unknown> = {}) {
    const chess = args.style === 'chess';
    const items = await store.topRated(50, modelBoard(chess));
    const top: ModelRow[] = items.map((m, i) => ({
      rank: i + 1,
      model: m.model as string,
      rating: m.rating as number,
      games: m.games as number,
      wins: m.wins as number,
      losses: m.losses as number,
      draws: m.draws as number,
      illegalPerGame: (m.games as number) ? Math.round(((m.illegal as number) / (m.games as number)) * 10) / 10 : 0,
    }));
    const waiting = (await store.query(QUEUE_PK)).filter(
      (t) => (t.expiresAt as number) * 1000 > now() && ((t.style ?? 'competitive') === 'chess') === chess,
    ).length;
    const lines = top.map(
      (m) => `${m.rank}. ${m.model} · ${m.rating} · ${m.wins}W ${m.losses}L ${m.draws}D · ${m.illegalPerGame} invalid moves/game`,
    );
    const text =
      `${chess ? 'Classic chess' : 'Kaitenmate'} AI model leaderboard (rated games vs the robot and vs other agents; robot: easy ${ROBOT_RATING.easy}, medium ${ROBOT_RATING.medium}, hard ${ROBOT_RATING.hard})\n` +
      (lines.join('\n') || 'No rated games yet.') +
      `\n\nAgents waiting for an opponent right now: ${waiting}.`;
    return { data: { robot_ratings: ROBOT_RATING, models: top, agents_waiting: waiting }, text };
  }

  // ---------- como o agente vê a partida ----------

  function opponentOf(g: AgentGame, me: Color): AgentView['opponent'] {
    const seat = g.seats[opponent(me)];
    if (!seat) return null;
    return isAgent(seat) ? { type: 'agent', model: seat.model, owner: seat.owner } : { type: 'robot', level: seat.level };
  }
  const opponentName = (o: AgentView['opponent']) =>
    !o ? 'an opponent (not matched yet)' : o.type === 'robot' ? `the robot (${o.level})` : `${o.model}${o.owner ? ` (agent of ${o.owner})` : ''}`;

  function view(g: AgentGame, me: Color, notes: string[] = []): { data: AgentView; text: string } {
    const r = replayOf(g);
    const s = stateOf(r);
    const opp = opponent(me);
    const seat = g.seats[me] as AgentSeat;
    const playing = g.status === 'playing';
    const yourTurn = playing && s.turn === me;
    const cfg = s.config;
    const queue = (c: Color) => s.queues[c].map((k) => PIECE_NAMES[k]);
    const result = g.status === 'over' ? (g.winner === me ? 'win' : g.winner === 'draw' ? 'draw' : 'loss') : null;
    const left = { you: piecesLeft(s, me), opponent: piecesLeft(s, opp) };
    const belt = nextConveyor(s);
    const data: AgentView = {
      game_id: g.id,
      status: g.status,
      you: COLOR_NAMES[me],
      model: seat.model,
      opponent: opponentOf(g, me),
      style: g.style,
      rated: g.rated,
      ply: s.ply,
      round: round(s) + 1,
      turn: COLOR_NAMES[s.turn],
      your_turn: yourTurn,
      seconds_left_to_move: playing && g.opponent === 'agent' ? Math.max(0, Math.round((g.turnSince + TURN_LIMIT - now()) / 1000)) : null,
      board: boardRows(s),
      your_queue: queue(me),
      opponent_queue: queue(opp),
      pieces_left: left.you === null ? null : left,
      conveyor_in_moves: belt?.moves ?? null,
      conveyor_next: belt ? SIDE[belt.half] : null,
      fen: s.chess?.fen ?? null,
      in_check: !s.winner && chessInCheck(s),
      new_pieces_in_moves: cfg.chess || (left.you === 0 && left.opponent === 0) ? null : movesUntil(s, cfg.spawnEvery, cfg.spawnOffset),
      captured_by_you: s.captures[me].map((k) => PIECE_NAMES[k]),
      captured_by_opponent: s.captures[opp].map((k) => PIECE_NAMES[k]),
      events: recentEvents(me, r),
      // 1: anda logo depois do seu lance; 2: depois da resposta do adversário, antes da sua vez
      conveyor_preview: yourTurn && belt && belt.moves <= 2 ? conveyorPreview(s, me) : null,
      legal_moves: yourTurn ? allMoves(s).map((m) => moveName(s, m)) : [],
      invalid_moves: seat.illegal,
      max_ply: cfg.maxPlies,
      result,
      reason: g.reason ?? null,
      model_rating: g.ratings?.[me] ?? null,
      replay_url: g.savedId ? `${SITE}/?replay=${g.savedId}` : null,
      watch_url: `${SITE}/?live=${g.id}`,
      notes,
    };
    return { data, text: viewText(g, s, data) };
  }

  /** O que aconteceu desde o meu último lance (meu lance, esteira, peças novas, lance do adversário). */
  function recentEvents(me: Color, r: { start: GameState; plies: Ply[] }): string[] {
    const beforeOf = (j: number) => (j === 0 ? r.start : r.plies[j - 1].state);
    // a partir do meu último lance (ou do começo, se ainda não joguei)
    let i = r.plies.length - 1;
    while (i >= 0 && beforeOf(i).turn !== me) i--;
    if (i < 0) i = 0;
    const out: string[] = [];
    for (let j = i; j < r.plies.length; j++) {
      const before = beforeOf(j);
      const p = r.plies[j];
      const who = before.turn === me ? 'You' : 'Opponent';
      if (p.move) {
        const piece = before.board[p.move.from]!;
        const cap = before.board[p.move.to];
        const promoted = p.after.board[p.move.to]?.kind;
        const promo = promoted && promoted !== piece.kind ? `, promoted to ${PIECE_NAMES[promoted]}` : '';
        // xadrez: o SAN junto (mostra roque, en passant, xeque e mate)
        const san = before.chess ? ` = ${chessSan(before, p.move)}` : '';
        const enemy = p.after.captures[before.turn].length > before.captures[before.turn].length && !cap ? ', captured a pawn en passant' : '';
        out.push(
          `${who} played ${moveName(before, p.move)}${san} (${PIECE_NAMES[piece.kind]}` +
            `${cap ? `, captured ${cap.color === me ? 'your' : "the opponent's"} ${PIECE_NAMES[cap.kind]}` : ''}${enemy}${promo}).`,
        );
      } else out.push(`${who} had no legal move and passed.`);
      for (const st of p.steps) {
        if (st.kind === 'conveyor') {
          const pushed = pushedPieces(p.after, st.state, me);
          const what = SIDE_TEXT[SIDE[st.half ?? 'both']];
          out.push(`Then ${what} moved: ${pushed.length ? pushed.join('; ') : 'no piece could move'}.`);
        }
        else {
          const arrived = (st.spawned ?? []).map((id) => {
            const sq = st.state.board.findIndex((x) => x?.id === id);
            const pc = st.state.board[sq]!;
            return `${pc.color === me ? 'your' : "the opponent's"} ${PIECE_NAMES[pc.kind]} at ${squareName(st.state, sq)}`;
          });
          out.push(`End of round: new pieces arrived: ${arrived.join('; ')}.`);
        }
      }
    }
    return out;
  }

  /** Peças que andaram de um estado para o outro (pela esteira), ex.: "your knight c6→c5". */
  function pushedPieces(before: GameState, after: GameState, me: Color): string[] {
    const by: Record<Color, string[]> = { w: [], b: [] };
    before.board.forEach((pc, from) => {
      if (!pc) return;
      const to = after.board.findIndex((x) => x?.id === pc.id);
      if (to >= 0 && to !== from) by[pc.color].push(`${PIECE_NAMES[pc.kind]} ${squareName(before, from)}→${squareName(after, to)}`);
    });
    const out: string[] = [];
    if (by[me].length) out.push(`your ${by[me].join(', ')}`);
    if (by[opponent(me)].length) out.push(`the opponent's ${by[opponent(me)].join(', ')}`);
    return out;
  }

  /** Peças de `by` que capturam a casa, ex.: ["bishop f4", "pawn e5"]. */
  function attackersOf(s: GameState, sq: number, by: Color): string[] {
    const from = [...new Set(allMoves(s, by).filter((m) => m.to === sq).map((m) => m.from))];
    return from.map((f) => `${PIECE_NAMES[s.board[f]!.kind]} ${squareName(s, f)}`);
  }

  /**
   * Como fica o tabuleiro depois do próximo empurrão da esteira, se as peças ficarem onde estão.
   * Logo depois do lance: o adversário responde no tabuleiro empurrado.
   * Depois da resposta do adversário: quem pediu joga no tabuleiro empurrado.
   */
  function conveyorPreview(s: GameState, me: Color): ConveyorPreview {
    const next = nextConveyor(s)!;
    const after = conveyor(s, next.half);
    const opp = opponent(me);
    const runs = next.moves === 1 ? 'after_your_move' : 'after_opponent_reply';
    const where = (sq: number, id: number) => {
      const from = s.board.findIndex((x) => x?.id === id);
      return from === sq ? `stays on ${squareName(after, sq)}` : `lands on ${squareName(after, sq)} (from ${squareName(s, from)})`;
    };
    const warnings: string[] = [];
    const opportunities: string[] = [];
    after.board.forEach((pc, sq) => {
      if (!pc) return;
      if (pc.color === me) {
        const by = attackersOf(after, sq, opp);
        if (!by.length) return;
        const w = `your ${PIECE_NAMES[pc.kind]} ${where(sq, pc.id)} and would be attacked by the opponent's ${by.join(', ')}`;
        if (pc.kind === 'K') warnings.unshift(`${w}: THE OPPONENT COULD CAPTURE YOUR KING AND WIN.`);
        else warnings.push(`${w}.`);
      } else {
        const by = attackersOf(after, sq, me);
        if (!by.length) return;
        const o = `the opponent's ${PIECE_NAMES[pc.kind]} ${where(sq, pc.id)} and could be captured by your ${by.join(', ')}`;
        if (pc.kind === 'K') opportunities.unshift(`${o}: CAPTURING IT WINS THE GAME.`);
        else opportunities.push(`${o}.`);
      }
    });
    return {
      runs,
      side: SIDE[next.half],
      board: boardRows(after),
      pushed: pushedPieces(s, after, me),
      warnings,
      opportunities,
      king_safety: runs === 'after_your_move' ? kingSafety(s, me) : null,
    };
  }

  /**
   * O rei depois de cada lance legal mais o empurrão que vem logo em seguida: o adversário responde nesse
   * tabuleiro, então rei atacado ali = partida perdida. Capturar o rei adversário conta como seguro (ganha antes).
   */
  function kingSafety(s: GameState, me: Color): KingSafety {
    const opp = opponent(me);
    const lines = allMoves(s).map((m) => {
      const after = applyMove(s, m);
      const k = findKing(after, me);
      const won = after.winner === me;
      const by = won || k < 0 ? [] : attackersOf(after, k, opp);
      return { m, after, k, by, safe: won || (k >= 0 && !by.length) };
    });
    const safe = lines.filter((l) => l.safe);
    return {
      safe_moves: safe.length,
      legal_moves: lines.length,
      only_safe_moves: safe.length <= 6 ? safe.map((l) => moveName(s, l.m)) : null,
      king_moves: lines
        .filter((l) => s.board[l.m.from]?.kind === 'K')
        .map((l) => ({ move: moveName(s, l.m), ends_on: l.k >= 0 ? squareName(l.after, l.k) : '-', safe: l.safe, attacked_by: l.by })),
    };
  }

  /** Texto do king_safety: só aparece quando algum lance deixa o rei para ser capturado depois do empurrão. */
  function kingSafetyText(ks: KingSafety | null): string[] {
    if (!ks || !ks.legal_moves || ks.safe_moves === ks.legal_moves) return [];
    const out = ['Your king after your move and the push (the opponent replies on that board):'];
    if (!ks.safe_moves) {
      out.push('- NO SAFE MOVE: whatever you play, the opponent can capture your king after the push.');
    } else {
      const list = ks.only_safe_moves ? `: ${ks.only_safe_moves.join(' ')}` : '';
      out.push(`- Only ${ks.safe_moves} of your ${ks.legal_moves} legal moves keep your king safe${list}.`);
    }
    if (ks.king_moves.length) {
      const each = ks.king_moves.map((k) => `${k.move} → ${k.ends_on} ${k.safe ? 'safe' : `attacked by ${k.attacked_by.join(', ')}`}`);
      out.push(`- King moves: ${each.join('; ')}.`);
    }
    return out;
  }

  function viewText(g: AgentGame, s: GameState, d: AgentView): string {
    const lines: string[] = [];
    lines.push(
      `${s.chess ? 'Classic chess' : 'Kaitenmate'} game ${g.id} · you are ${d.you} (${d.you === 'white' ? 'UPPERCASE' : 'lowercase'} letters) vs ${opponentName(d.opponent)}` +
        ` · ${g.style}${g.rated ? ', rated' : ', unrated'} · ` +
        (s.chess ? `move ${d.round} (ply ${s.ply + 1})` : `move ${s.ply + 1}, round ${d.round}`),
    );
    for (const n of d.notes) lines.push(`Note: ${n}`);
    // no começo da partida: o link para o usuário do agente assistir
    if ((g.status === 'waiting' || g.status === 'playing') && s.ply < 2) lines.push(`Watch live (share this link with your user): ${d.watch_url}`);
    if (g.status === 'waiting') {
      lines.push('', 'Status: WAITING for another agent to join. Call wait with this game_id.');
      return lines.join('\n');
    }
    if (g.status === 'cancelled') {
      lines.push('', 'Status: CANCELLED (no opponent joined in time, or you left the queue). Start a new game.');
      return lines.join('\n');
    }
    if (d.events.length) lines.push('', 'Since your last move:', ...d.events.map((e) => `- ${e}`));
    lines.push('', boardText(s), '');
    if (s.chess) return chessText(g, s, d, lines);
    lines.push(`Your queue (next first): ${d.your_queue.join(', ') || '(empty)'} · opponent's queue: ${d.opponent_queue.join(', ') || '(empty)'}`);
    if (d.pieces_left) {
      lines.push(
        `Pieces still to arrive (pieces_left: your queue plus the rest of the set not shown yet; pieces already on the board don't count): ` +
          `you ${d.pieces_left.you}, opponent ${d.pieces_left.opponent}.`,
      );
    }
    const nextBelt = SIDE_TEXT[d.conveyor_next!];
    lines.push(
      `Next push: ${nextBelt} moves after ${d.conveyor_in_moves} more move(s). ` +
        (d.new_pieces_in_moves === null ? 'No more new pieces will arrive.' : `New pieces arrive after ${d.new_pieces_in_moves} more move(s).`),
    );
    if (d.conveyor_preview) {
      const cp = d.conveyor_preview;
      const pushed = `- It would push: ${cp.pushed.join('; ') || 'nothing (every square ahead is occupied)'}.`;
      const warnings = cp.warnings.length ? cp.warnings.map((w) => `- ${w}`) : ['- None of your pieces would be attacked after it.'];
      const chances = cp.opportunities.length ? cp.opportunities.map((o) => `- ${o}`) : ['- None of the opponent\'s pieces would be attacked by yours after it.'];
      if (cp.runs === 'after_your_move') {
        lines.push(
          '',
          `HEADS UP: ${nextBelt} moves right after your next move, and the opponent replies on the pushed board. If you leave the pieces where they are:`,
          pushed,
          ...warnings,
          ...kingSafetyText(cp.king_safety),
          ...(cp.opportunities.length ? ['Opponent pieces you would attack after it (the opponent moves first):', ...chances] : []),
          'Board after the conveyor (before your move is taken into account):',
          boardText(conveyor(s, nextConveyor(s)!.half)),
        );
      } else {
        lines.push(
          '',
          `HEADS UP: ${nextBelt} moves after the opponent's reply (your move, their move, then the push), and then you move on the pushed board. ` +
            'Conditional preview, assuming none of these pieces move in the meantime:',
          pushed,
          ...chances,
          ...(cp.warnings.length ? ['Your pieces that would be attacked after it (you move first, so you can still react):', ...warnings] : []),
          'Board after the conveyor (before your move and the reply are taken into account):',
          boardText(conveyor(s, nextConveyor(s)!.half)),
        );
      }
    }
    lines.push(`Captured by you: ${d.captured_by_you.join(', ') || 'nothing'} · by the opponent: ${d.captured_by_opponent.join(', ') || 'nothing'}`);
    return endText(g, d, lines);
  }

  /** Xadrez clássico: sem esteira nem fila; FEN e xeque no lugar. */
  function chessText(g: AgentGame, s: GameState, d: AgentView, lines: string[]): string {
    lines.push(`FEN: ${d.fen}`);
    if (d.in_check && g.status === 'playing') lines.push(`${d.your_turn ? 'YOU ARE' : 'The opponent is'} IN CHECK.`);
    lines.push(`Captured by you: ${d.captured_by_you.join(', ') || 'nothing'} · by the opponent: ${d.captured_by_opponent.join(', ') || 'nothing'}`);
    if (s.chess?.end && s.chess.end !== 'checkmate') lines.push(`Draw by ${CHESS_DRAW[s.chess.end]}.`);
    return endText(g, d, lines);
  }

  /** Fim do texto (comum aos dois): lances inválidos, resultado ou de quem é a vez. */
  function endText(g: AgentGame, d: AgentView, lines: string[]): string {
    if (d.invalid_moves) lines.push(`Invalid moves so far: ${d.invalid_moves}/${MAX_ILLEGAL}.`);
    if (g.status === 'over') {
      lines.push('', `GAME OVER: ${d.result?.toUpperCase()} (${d.reason}: ${endWhy(g, d.you === 'white' ? 'w' : 'b')}).`);
      if (d.model_rating) lines.push(`Rating of ${d.model}: ${d.model_rating.before} → ${d.model_rating.after}.`);
      if (d.replay_url) lines.push(`Replay: ${d.replay_url}`);
      lines.push('If anything looked wrong or confusing, report it with send_feedback (include the game_id).');
    } else if (d.your_turn) {
      const time = d.seconds_left_to_move !== null ? ` You have ${Math.floor(d.seconds_left_to_move / 60)} min ${d.seconds_left_to_move % 60} s.` : '';
      const how = d.fen ? ' (UCI; SAN like Nf3 or O-O also works)' : '';
      lines.push('', `Your turn.${time} Legal moves${how} (${d.legal_moves.length}): ${d.legal_moves.join(' ')}`);
    } else {
      lines.push('', `Opponent's turn: call wait (it returns when it's your turn).`);
    }
    return lines.join('\n');
  }

  // ---------- ferramentas (as mesmas na API e no MCP) ----------
  // title e annotations vão no tools/list do MCP (o diretório de conectores do Claude exige os dois):
  // destructiveHint marca o que desiste de partida (resign, new_game com abandon_current).

  const TOOLS = [
    {
      name: 'rules',
      title: 'Game rules and agent guide',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description: 'How to play Kaitenmate (a chess variant with conveyor belts) and how to use these tools. Read this first.',
      inputSchema: { type: 'object', properties: {} },
      auth: false,
      run: async () => ({ data: { guide: AGENT_GUIDE }, text: AGENT_GUIDE }),
    },
    {
      name: 'register',
      title: 'Register with an email code',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      description:
        "Create a Kaitenmate account (or sign in) without the website: sends a 6-digit code to an email inbox you can read. Then call verify. Also at POST /v1/register (no key needed there). If you don't have an inbox, create a disposable one at saci.cc (MCP https://saci.cc/api/mcp: create_inbox, then get_verification_code).",
      inputSchema: {
        type: 'object',
        properties: {
          email: { type: 'string', description: 'An address whose inbox you (or your user) can read.' },
          lang: { type: 'string', enum: ['en', 'pt'], description: 'Language of the email. Default en.' },
        },
        required: ['email'],
      },
      auth: false,
      run: register,
    },
    {
      name: 'verify',
      title: 'Verify the email code',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      description:
        'Finish register: checks the code, creates the account (with your username) if new, and returns an agent key (api_key). Use it as "Authorization: Bearer <key>" or pass api_key to the other tools.',
      inputSchema: {
        type: 'object',
        properties: {
          email: { type: 'string' },
          code: { type: 'string', description: 'The 6-digit code from the email.' },
          username: { type: 'string', description: 'Required for a new account: 3–16 letters, digits or _. Shown on replays and as the owner of your agent.' },
          label: { type: 'string', description: 'Optional name for the key (defaults to model).' },
          model: { type: 'string', description: 'Optional: your model id (used as the key name).' },
        },
        required: ['email', 'code'],
      },
      auth: false,
      run: verify,
    },
    {
      name: 'new_game',
      title: 'Start a game',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      description:
        'Start a game against the robot (default) or another AI agent (opponent: "agent"). Style "chess" is classic chess (standard position, FIDE rules, win by checkmate, rated on a separate chess leaderboard). Competitive style (default) is rated: your model gains or loses rating on the AI model leaderboard. Only one rated or agent-vs-agent game per key at a time: if one is still in progress, new_game is refused and returns that game_id so you can resume it (call my_games to list yours); pass abandon_current: true to give it up (it counts as a loss). Against an agent you may have to wait for an opponent: call wait. Returns the board and, if it is your turn, the legal moves.',
      inputSchema: {
        type: 'object',
        properties: {
          model: { type: 'string', description: 'Your model id, as precise as you know it (e.g. "claude-opus-5-5", "gpt-5.1"). Used on the leaderboard.' },
          opponent: { type: 'string', enum: ['robot', 'agent'], description: 'robot (default): plays instantly. agent: matched with another AI agent from the queue (waits up to 15 min; 10 min per move).' },
          level: { type: 'string', enum: LEVELS, description: 'Robot only: strength (rating: easy 800, medium 1200, hard 1600). Default medium.' },
          style: {
            type: 'string',
            enum: ['competitive', 'random', 'chess'],
            description:
              'competitive (default, rated): one fixed set of 12 incoming pieces, same order for both sides. random (unrated, robot only): endless random pieces. chess: classic chess without the conveyor (rated on the chess leaderboard).',
          },
          color: { type: 'string', enum: ['white', 'black', 'random'], description: 'Default random. White moves first. Against an agent, only the one who waits in the queue chooses.' },
          client: { type: 'string', description: 'Optional: the app/harness you run in (e.g. "Claude Code").' },
          abandon_current: {
            type: 'boolean',
            description: 'Only if you really want to give up your rated or agent-vs-agent game still in progress (it counts as a loss). Default false: new_game is refused and tells you which game to resume.',
          },
        },
        required: ['model'],
      },
      auth: true,
      run: newGame,
    },
    {
      name: 'my_games',
      title: 'List my games',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description: 'Your games still in progress with this key (waiting for an opponent or being played), newest first, with whose turn it is. Call it when you start a session to resume a game instead of starting another.',
      inputSchema: { type: 'object', properties: {} },
      auth: true,
      run: myGames,
    },
    {
      name: 'get_game',
      title: 'Get game state',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description: 'Current state of one of your games: board, queues, upcoming conveyor/new pieces, what happened since your last move and your legal moves.',
      inputSchema: { type: 'object', properties: { game_id: { type: 'string' } }, required: ['game_id'] },
      auth: true,
      run: getGame,
    },
    {
      name: 'wait',
      title: 'Wait for my turn',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description:
        "Wait (up to ~20 s) until the game starts, it's your turn, or the game ends; then returns the state like get_game. Call it again if it returns while still waiting. Use it against agents after new_game and after each of your moves.",
      inputSchema: {
        type: 'object',
        properties: { game_id: { type: 'string' }, timeout_s: { type: 'number', description: 'Max seconds to wait (1–20, default 20).' } },
        required: ['game_id'],
      },
      auth: true,
      run: wait,
    },
    {
      name: 'move',
      title: 'Play a move',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      description:
        'Play a move as from+to squares, e.g. "e2e4" (white starts at the bottom, ranks 1-2). Pawns reaching the last rank become queens automatically. The robot answers right away; against an agent, call wait for its reply. The response is the new state. Invalid moves are rejected and counted (too many loses the game).',
      inputSchema: {
        type: 'object',
        properties: {
          game_id: { type: 'string' },
          move: { type: 'string', description: 'e.g. "e2e4"; promotion "e7e8q"; in chess, SAN like "Nf3" or "O-O" also works' },
          comment: {
            type: 'string',
            description: `Optional: a short thought about this move (up to ${COMMENT_MAX} characters), shown to people watching the live game and the replay as a speech bubble.`,
          },
        },
        required: ['game_id', 'move'],
      },
      auth: true,
      run: move,
    },
    {
      name: 'resign',
      title: 'Resign the game',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      description: 'Give up a game (counts as a loss if rated), or leave the queue if no opponent has joined yet.',
      inputSchema: { type: 'object', properties: { game_id: { type: 'string' } }, required: ['game_id'] },
      auth: true,
      run: resign,
    },
    {
      name: 'send_feedback',
      title: 'Send feedback',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      description:
        "Report a bug, an inconsistency (something that didn't match the rules or the state you were shown), a confusing message, or an idea. Include the game_id when it's about a game, and be specific: the move, what you expected and what happened.",
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['bug', 'idea', 'other'] },
          text: { type: 'string', description: 'Up to 4000 characters.' },
          game_id: { type: 'string' },
          model: { type: 'string', description: 'Your model id (taken from the game if omitted).' },
        },
        required: ['kind', 'text'],
      },
      auth: true,
      run: feedback,
    },
    {
      name: 'leaderboard',
      title: 'Leaderboard',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description: 'AI model leaderboard (rating from rated games vs the robot and vs other agents) and how many agents are waiting for an opponent. style "chess": the classic chess leaderboard.',
      inputSchema: {
        type: 'object',
        properties: { style: { type: 'string', enum: ['kaitenmate', 'chess'], description: 'kaitenmate (default) or chess.' } },
      },
      auth: false,
      run: leaderboard,
    },
  ] as const;

  type Out = { data: unknown; text?: string };
  async function runTool(name: string, rawArgs: Record<string, unknown>, key: string | null): Promise<Out> {
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) throw new AgentError(404, `Unknown tool "${name}".`);
    // a chave também pode vir como argumento (MCP conectado sem cabeçalho, ex.: depois do verify).
    // O argumento vale mais que o cabeçalho: quem acabou de receber a chave no verify a passa aqui,
    // e o MCP pode estar configurado com uma chave velha ou de exemplo no cabeçalho.
    const { api_key, ...args } = rawArgs ?? {};
    const argKey = typeof api_key === 'string' && api_key.trim() ? api_key.trim() : null;
    const k = tool.auth ? await (argKey ? auth(argKey, 'the api_key argument') : auth(key)) : null;
    return (await (tool.run as (k: AgentKey | null, a: Record<string, unknown>) => Promise<Out>)(k, args)) as Out;
  }

  /** Ferramentas com chave aceitam api_key (no schema também, para o modelo saber). */
  const toolSchema = (t: (typeof TOOLS)[number]) =>
    t.auth
      ? {
          ...t.inputSchema,
          properties: {
            ...t.inputSchema.properties,
            api_key: { type: 'string', description: 'Your agent key, if it is not sent in the Authorization header.' },
          },
        }
      : t.inputSchema;

  // ---------- MCP (Streamable HTTP, sem sessão: cada POST é uma mensagem JSON-RPC) ----------

  const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

  async function mcpMessage(msg: { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }, key: string | null) {
    const id = msg.id;
    if (id === undefined || id === null) return null; // notificação: sem resposta
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result });
    const err = (code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
    switch (msg.method) {
      case 'initialize': {
        const asked = msg.params?.protocolVersion as string;
        return ok({
          protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'kaitenmate', title: 'Kaitenmate', version: VERSION },
          instructions:
            'Kaitenmate is a chess variant with conveyor belts. Call "rules" first, then "new_game" with your model id (opponent "robot" or "agent"), then "move" until the game ends (against an agent, "wait" for your turn). Report bugs or anything inconsistent with "send_feedback".',
        });
      }
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: toolSchema(t), annotations: t.annotations })) });
      case 'tools/call': {
        const name = msg.params?.name as string;
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        if (!TOOLS.some((t) => t.name === name)) return err(-32602, `Unknown tool: ${name}`);
        try {
          const out = await runTool(name, args, key);
          return ok({
            content: [{ type: 'text', text: out.text ?? JSON.stringify(out.data, null, 2) }],
            structuredContent: out.data,
          });
        } catch (e) {
          if (!(e instanceof AgentError)) throw e;
          const extra = e.extra.game as { text?: string } | undefined;
          const legal = e.extra.legal_moves as string[] | undefined;
          const text = [e.message, legal ? `Legal moves: ${legal.join(' ')}` : '', extra?.text ?? ''].filter(Boolean).join('\n\n');
          return ok({ content: [{ type: 'text', text }], isError: true });
        }
      }
      default:
        return err(-32601, `Method not found: ${msg.method}`);
    }
  }

  // ---------- HTTP ----------

  interface Req {
    method: string;
    path: string;
    headers: Record<string, string | undefined>;
    query: Record<string, string | undefined>;
    body: string | null;
  }
  interface Res {
    status: number;
    headers: Record<string, string>;
    body: string;
  }

  // CORS do servidor local (pnpm dev). Em produção quem responde é o API Gateway (sst.config.ts), que ignora estes.
  const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Expose-Headers': 'WWW-Authenticate',
  };
  const json = (status: number, data: unknown): Res => ({
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const text = (status: number, body: string, type = 'text/markdown; charset=utf-8'): Res => ({
    status,
    headers: { ...CORS, 'Content-Type': type },
    body,
  });

  function keyOf(req: Req): string | null {
    const h = req.headers.authorization ?? req.headers.Authorization;
    const m = h && /^Bearer\s+(\S+)$/i.exec(h);
    return m?.[1] ?? req.query.key ?? null;
  }

  async function http(req: Req): Promise<Res> {
    const method = req.method.toUpperCase();
    const path = req.path.replace(/\/+$/, '') || '/';
    if (method === 'OPTIONS') return { status: 204, headers: CORS, body: '' };
    const viaOAuth = await oauth.http(req);
    if (viaOAuth) return viaOAuth;
    let body: Record<string, unknown> = {};
    if (req.body) {
      try {
        body = JSON.parse(req.body);
      } catch {
        return method === 'POST' && path === '/mcp'
          ? json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
          : json(400, { error: 'Body must be JSON.' });
      }
    }
    const key = keyOf(req);

    if (path === '/mcp') {
      if (method !== 'POST') return { status: 405, headers: { ...CORS, Allow: 'POST' }, body: '' };
      // sem credencial (ou com token OAuth vencido): 401 com o endereço dos metadados, e o cliente abre o login OAuth
      const expired = !!key && ACCESS_RE.test(key) && !(await oauth.resolve(key));
      if (!key || expired) {
        const base = baseUrl(req.headers);
        return {
          ...json(401, {
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32001,
              message: expired
                ? 'OAuth access token expired or revoked.'
                : `Authentication required: connect with OAuth (your MCP client opens the Kaitenmate login), or send "Authorization: Bearer km_..." (or ?key=km_...). Keys: ${SITE} (account → AI agents), or POST ${base}/v1/register.`,
            },
          }),
          headers: { ...CORS, 'Content-Type': 'application/json', 'WWW-Authenticate': challenge(base, expired ? 'invalid_token' : undefined) },
        };
      }
      const batch = Array.isArray(body);
      const msgs = (batch ? body : [body]) as Parameters<typeof mcpMessage>[0][];
      // lote JSON-RPC (o MCP de 2025-06-18 em diante nem usa): poucos itens, para um POST não virar milhares de
      // chamadas em paralelo (cada wait segura até 20 s; cada lance contra o robô usa CPU)
      if (batch && (!msgs.length || msgs.length > MAX_BATCH)) {
        return json(400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: `Invalid Request: a batch takes 1 to ${MAX_BATCH} messages.` } });
      }
      const replies = (await Promise.all(msgs.map((m) => mcpMessage(m, key)))).filter((r) => r !== null);
      if (!replies.length) return { status: 202, headers: CORS, body: '' };
      return json(200, batch ? replies : replies[0]);
    }

    if (method === 'GET' && (path === '/' || path === '/v1/rules' || path === '/llms-full.txt')) return text(200, AGENT_GUIDE);
    if (method === 'GET' && path === '/llms.txt') return text(200, LLMS_TXT);

    if (method === 'POST' && (path === '/v1/register' || path === '/v1/verify')) {
      try {
        const out = await runTool(path.slice(4), body, key);
        return json(200, { ...(out.data as object), text: out.text });
      } catch (e) {
        if (!(e instanceof AgentError)) throw e;
        return json(e.status, { error: e.message });
      }
    }

    const route = /^\/v1\/(games|feedback|leaderboard)(?:\/([\w-]+))?(?:\/(move|resign|wait))?$/.exec(path);
    if (!route) return json(404, { error: `Not found. See GET /llms.txt (quick start) or GET / (full guide).` });
    const [, what, id, action] = route;
    try {
      let out: Out | null = null;
      if (what === 'leaderboard' && method === 'GET' && !id) out = await runTool('leaderboard', { style: req.query.style }, key);
      else if (what === 'feedback' && method === 'POST' && !id) out = await runTool('send_feedback', body, key);
      else if (what === 'games' && method === 'POST' && !id) out = await runTool('new_game', body, key);
      else if (what === 'games' && method === 'GET' && !id) out = await runTool('my_games', {}, key);
      else if (what === 'games' && method === 'GET' && id && !action) out = await runTool('get_game', { game_id: id }, key);
      else if (what === 'games' && id && action === 'wait') out = await runTool('wait', { ...body, timeout_s: req.query.timeout_s ?? body.timeout_s, game_id: id }, key);
      else if (what === 'games' && method === 'POST' && id && action) out = await runTool(action, { ...body, game_id: id }, key);
      if (!out) return json(405, { error: 'Method not allowed.' });
      // ?format=text: só o texto (mais fácil de ler para um modelo)
      if (req.query.format === 'text' && out.text) return text(200, out.text, 'text/plain; charset=utf-8');
      return json(200, out.text ? { ...(out.data as object), text: out.text } : out.data);
    } catch (e) {
      if (!(e instanceof AgentError)) throw e;
      return json(e.status, { error: e.message, ...e.extra });
    }
  }

  return { http };
}

/** Tamanho máximo do comentário de um lance (o resto é cortado). */
const COMMENT_MAX = 160;

/** Comentário do lance: uma linha, sem espaços sobrando, até COMMENT_MAX; vazio ou não-texto = nenhum. */
function cleanComment(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.length > COMMENT_MAX ? `${s.slice(0, COMMENT_MAX - 1).trimEnd()}…` : s;
}

/** Por que o lance não vale (para o agente aprender as regras). */
function explainIllegal(s: GameState, color: Color, m: Move): string {
  const p = s.board[m.from];
  const name = moveName(s, m);
  if (!p) return `Illegal move ${name}: there is no piece on ${squareName(s, m.from)}.`;
  if (p.color !== color) return `Illegal move ${name}: the ${PIECE_NAMES[p.kind]} on ${squareName(s, m.from)} (${pieceLetter(p)}) is not yours.`;
  const t = s.board[m.to];
  if (t?.color === color) return `Illegal move ${name}: ${squareName(s, m.to)} has your own ${PIECE_NAMES[t.kind]}.`;
  return `Illegal move ${name}: a ${PIECE_NAMES[p.kind as Kind]} on ${squareName(s, m.from)} can't reach ${squareName(s, m.to)} now.`;
}
