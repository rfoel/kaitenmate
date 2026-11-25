// Agentes de IA jogando Kaitenmate: API HTTP (/v1/...) e servidor MCP (/mcp), as duas com as mesmas funções.
// O agente joga contra o robô, que roda aqui no servidor. Partidas no estilo competitivo valem nota para o
// modelo (ranking de modelos); o agente declara o próprio modelo ao começar a partida.
//
// Autenticação: chave de agente ("km_..."), criada no site por quem tem conta (ver createAgentKey em app.ts),
// em "Authorization: Bearer km_..." ou, para clientes MCP que não mandam cabeçalho, em ?key=km_...
import { randomBytes } from 'node:crypto';
import type { Backend } from './app';
import { AGENT_KEY_RE, createApp, KEYS, sha256, ttl } from './app';
import { allMoves, applyMove, Color, configFor, GameState, GameStyle, Kind, Move, opponent, piecesLeft, round } from '../src/engine/game';
import { chooseMove, Difficulty } from '../src/engine/ai';
import { isLegal, pack, PackedMove, Ply, replay } from '../src/engine/replay';
import { boardRows, boardText, COLOR_NAMES, moveName, movesUntil, parseMove, PIECE_NAMES, pieceLetter, squareName } from '../src/engine/notation';
import { eloDelta, kFactor, ROBOT_RATING, START_RATING } from '../src/net/rating';
import type { EndReason, FeedbackKind, ModelRow, PlayerInfo } from '../src/net/protocol';
import { VERSION } from '../src/version';
import { AGENT_GUIDE } from './agent-guide';

const SITE = 'https://kaitenmate.com';
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** Partida parada some depois disso (a que valia nota conta como derrota quando a chave começar outra). */
const GAME_TTL = 7 * DAY;
const GAMES_PER_DAY = 200;
/** Lances inválidos numa partida até perder por isso. */
const MAX_ILLEGAL = 25;
const LEVELS: Difficulty[] = ['easy', 'medium', 'hard'];
const MODEL_RE = /^[\w.:/@+ -]{2,60}$/;

const K = {
  game: (id: string) => ({ pk: `AGAME#${id}`, sk: 'AGAME' }),
  active: (keyId: string) => ({ pk: `AKEYGAME#${keyId}`, sk: 'AKEYGAME' }),
  model: (name: string) => ({ pk: `MODEL#${name.toLowerCase()}`, sk: 'MODEL' }),
  limit: (keyId: string, day: number) => ({ pk: `AGLIMIT#${keyId}#${day}`, sk: 'AGLIMIT' }),
};

interface AgentKey {
  id: string;
  userId: string;
  label: string;
}

/** Partida de um agente (gravada em AGAME#). O estado vem de replay(seed, config, moves). */
interface AgentGame {
  id: string;
  keyId: string;
  userId: string;
  owner: string | null;
  model: string;
  client?: string;
  style: GameStyle;
  level: Difficulty;
  agentColor: Color;
  seed: number;
  moves: PackedMove[];
  illegal: number;
  rated: boolean;
  status: 'playing' | 'over';
  winner?: Color | 'draw';
  reason?: EndReason;
  savedId?: string;
  rating?: { before: number; after: number };
  createdAt: number;
  updatedAt: number;
}

/** O que o agente recebe (JSON); o texto (campo text / conteúdo do MCP) é o mesmo em prosa. */
interface AgentView {
  game_id: string;
  status: 'playing' | 'over';
  you: string;
  model: string;
  style: GameStyle;
  robot_level: Difficulty;
  rated: boolean;
  ply: number;
  round: number;
  turn: string;
  your_turn: boolean;
  /** Fileiras de 8 (topo) a 1: maiúsculas = brancas, minúsculas = pretas, "." = vazio. */
  board: string[];
  your_queue: string[];
  opponent_queue: string[];
  pieces_left: { you: number | null; opponent: number | null } | null;
  conveyor_in_moves: number;
  new_pieces_in_moves: number | null;
  captured_by_you: string[];
  captured_by_opponent: string[];
  events: string[];
  legal_moves: string[];
  invalid_moves: number;
  max_ply: number;
  result: 'win' | 'loss' | 'draw' | null;
  reason: EndReason | null;
  model_rating: { before: number; after: number } | null;
  replay_url: string | null;
  notes: string[];
}

/** Erro com mensagem para o agente (vira 4xx na API e isError no MCP). */
class AgentError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

type App = ReturnType<typeof createApp>;

export function createAgents(b: Backend, app: App) {
  const { store } = b;
  const now = b.now ?? Date.now;

  // ---------- chave ----------

  async function auth(key: string | null): Promise<AgentKey> {
    if (!key) throw new AgentError(401, `Missing agent key. Create one at ${SITE} (account → AI agents) and send it as "Authorization: Bearer km_..." (or ?key=km_... on the MCP URL).`);
    if (!AGENT_KEY_RE.test(key)) throw new AgentError(401, 'Invalid agent key format.');
    const item = await store.get(KEYS.agentKey(sha256(key)).pk, 'AKEY');
    if (!item) throw new AgentError(401, 'Unknown or revoked agent key.');
    const k = { id: item.id as string, userId: item.userId as string, label: item.label as string };
    store.update(KEYS.userAgentKeys(k.userId), k.id, { set: { lastUsedAt: now() } }).catch(() => {});
    return k;
  }

  // ---------- partidas ----------

  async function load(id: unknown, key: AgentKey): Promise<{ game: AgentGame; version: number }> {
    const gid = typeof id === 'string' && /^[\w-]{6,24}$/.test(id) ? id : '';
    const item = gid ? await store.get(K.game(gid).pk, 'AGAME') : null;
    if (!item) throw new AgentError(404, 'Game not found (unknown id, or it expired after 7 days without moves).');
    const game = JSON.parse(item.game as string) as AgentGame;
    if (game.keyId !== key.id) throw new AgentError(403, 'This game belongs to another agent key.');
    return { game, version: item.version as number };
  }

  async function save(game: AgentGame, version: number): Promise<void> {
    const ok = await store.put(
      { ...K.game(game.id), game: JSON.stringify(game), version: version + 1, expiresAt: ttl(now(), GAME_TTL) },
      version === 0 ? { absent: true } : { field: 'version', equals: version },
    );
    if (!ok) throw new AgentError(409, 'The game changed while this request ran (two moves at once?). Call get_game and try again.');
  }

  const replayOf = (g: AgentGame) => {
    const r = replay(g.seed, configFor(g.style), g.moves);
    if (!r) throw new AgentError(500, 'Could not rebuild this game (rules changed?).');
    return r;
  };
  const stateOf = (r: { start: GameState; plies: Ply[] }) => r.plies.at(-1)?.state ?? r.start;

  /** Robô joga enquanto for a vez dele (e passa a vez do agente se ele não tiver lance nenhum). */
  function robotPlays(g: AgentGame, s: GameState): GameState {
    while (!s.winner) {
      const mine = s.turn === g.agentColor;
      if (mine && allMoves(s).length) break;
      const m = mine ? null : chooseMove(s, g.level);
      s = stepState(s, m);
      g.moves.push(pack(m));
    }
    return s;
  }

  /** Lance + fim de rodada (esteira, peças novas): o mesmo caminho do replay. */
  const stepState = (s: GameState, m: Move | null) => applyMove(s, m);

  async function finish(g: AgentGame, s: GameState, reason?: EndReason, winner?: Color | 'draw') {
    g.status = 'over';
    g.winner = winner ?? (s.winner as Color | 'draw');
    g.reason = reason ?? (g.winner === 'draw' ? 'draw' : 'king');
    const robotColor = opponent(g.agentColor);
    const score = g.winner === g.agentColor ? 1 : g.winner === 'draw' ? 0.5 : 0;
    if (g.rated) g.rating = await rateModel(g.model, g.level, score, g.illegal);
    const players = {
      [g.agentColor]: { model: g.model, ...(g.owner ? { username: g.owner } : {}), ...(g.rating ? { rating: g.rating.before } : {}) },
      [robotColor]: { robot: g.level },
    } as Record<Color, PlayerInfo>;
    g.savedId = await app.saveGame(
      { kind: 'agent', seed: g.seed, config: configFor(g.style), moves: g.moves, players, winner: g.winner, reason: g.reason },
      { [g.agentColor]: g.userId },
    );
    app.track(null, 'partida_agente_registrada', {
      modelo: g.model,
      nivel: g.level,
      estilo: g.style,
      resultado: score === 1 ? 'vitoria' : score === 0 ? 'derrota' : 'empate',
      motivo: g.reason,
      lances: g.moves.length,
      invalidos: g.illegal,
    });
    await store.remove(K.active(g.keyId).pk, 'AKEYGAME', { field: 'gameId', equals: g.id });
  }

  /** Elo do modelo contra a nota fixa do robô naquele nível. */
  async function rateModel(model: string, level: Difficulty, score: number, illegal: number) {
    const key = K.model(model);
    let cur = await store.get(key.pk, key.sk);
    if (!cur) {
      // primeiro jogo desse modelo (o nome fica como o primeiro agente escreveu)
      const fresh = { ...key, model, rating: START_RATING, games: 0, wins: 0, losses: 0, draws: 0, illegal: 0, lb: 'MLB' };
      await store.put(fresh, { absent: true });
      cur = (await store.get(key.pk, key.sk)) ?? fresh;
    }
    const before = cur.rating as number;
    const delta = eloDelta(before, ROBOT_RATING[level], score, kFactor(cur.games as number));
    const result = score === 1 ? 'wins' : score === 0 ? 'losses' : 'draws';
    const next = await store.update(key.pk, key.sk, { add: { rating: delta, games: 1, [result]: 1, illegal } });
    return { before, after: next.rating as number };
  }

  async function newGame(key: AgentKey, args: Record<string, unknown>) {
    const model = typeof args.model === 'string' ? args.model.trim() : '';
    if (!MODEL_RE.test(model)) {
      throw new AgentError(400, 'Declare your model in "model" (2–60 chars: letters, digits, . : / @ + - _ and spaces), e.g. "claude-opus-5-5".');
    }
    const style: GameStyle = args.style === 'random' ? 'random' : 'competitive';
    const level: Difficulty = LEVELS.includes(args.level as Difficulty) ? (args.level as Difficulty) : 'medium';
    const color: Color =
      args.color === 'white' ? 'w' : args.color === 'black' ? 'b' : randomBytes(1)[0] < 128 ? 'w' : 'b';

    const day = Math.floor(now() / DAY);
    const lim = K.limit(key.id, day);
    const counted = await store.update(lim.pk, lim.sk, { add: { count: 1 }, set: { expiresAt: ttl(now(), 2 * DAY) } });
    if ((counted.count as number) > GAMES_PER_DAY) throw new AgentError(429, `Limit of ${GAMES_PER_DAY} games per day per key reached.`);

    const notes: string[] = [];
    const rated = style === 'competitive';
    if (rated) {
      // só uma partida valendo nota por vez: a anterior, se ainda estiver em andamento, conta como desistência
      const act = await store.get(K.active(key.id).pk, 'AKEYGAME');
      if (act) {
        const prev = await store.get(K.game(act.gameId as string).pk, 'AGAME').catch(() => null);
        if (prev) {
          const g = JSON.parse(prev.game as string) as AgentGame;
          if (g.status === 'playing') {
            await finish(g, stateOf(replayOf(g)), 'resign', opponent(g.agentColor));
            await save(g, prev.version as number);
            notes.push(`Your previous rated game ${g.id} was still in progress and counted as a resignation (one rated game at a time per key).`);
          }
        }
      }
    }

    const owner = (await app.getUser(key.userId))?.username ?? null;
    const id = randomBytes(8).toString('base64url');
    const g: AgentGame = {
      id,
      keyId: key.id,
      userId: key.userId,
      owner,
      model,
      client: typeof args.client === 'string' ? args.client.slice(0, 60) : undefined,
      style,
      level,
      agentColor: color,
      seed: randomBytes(4).readUInt32LE(0),
      moves: [],
      illegal: 0,
      rated,
      status: 'playing',
      createdAt: now(),
      updatedAt: now(),
    };
    const r = replayOf(g);
    const s = robotPlays(g, stateOf(r));
    if (s.winner) await finish(g, s);
    await save(g, 0);
    if (rated && g.status === 'playing') await store.put({ ...K.active(key.id), gameId: id, expiresAt: ttl(now(), GAME_TTL) });
    app.track(null, 'partida_agente_iniciada', { modelo: model, nivel: level, estilo: style });
    return view(g, notes);
  }

  async function getGame(key: AgentKey, args: Record<string, unknown>) {
    const { game } = await load(args.game_id, key);
    return view(game);
  }

  async function move(key: AgentKey, args: Record<string, unknown>) {
    const { game: g, version } = await load(args.game_id, key);
    if (g.status === 'over') throw new AgentError(409, 'This game is over.', { game: view(g) });
    const r = replayOf(g);
    let s = stateOf(r);
    if (s.turn !== g.agentColor) throw new AgentError(409, "It's not your turn.", { game: view(g) });
    const m = parseMove(s, args.move);
    if (m === undefined || !isLegal(s, g.agentColor, m)) {
      g.illegal++;
      g.updatedAt = now();
      const why = m === undefined
        ? `Could not read "${String(args.move).slice(0, 20)}". Use from+to squares, e.g. "e2e4".`
        : m === null
          ? 'You can only pass when you have no legal move.'
          : explainIllegal(s, g.agentColor, m);
      if (g.illegal >= MAX_ILLEGAL) {
        await finish(g, s, 'illegal', opponent(g.agentColor));
        await save(g, version);
        throw new AgentError(422, `${why} That was invalid move #${g.illegal}: you lose this game.`, { game: view(g) });
      }
      await save(g, version);
      throw new AgentError(422, `${why} (invalid moves this game: ${g.illegal}/${MAX_ILLEGAL})`, {
        legal_moves: allMoves(s).map((x) => moveName(s, x)),
      });
    }
    s = stepState(s, m);
    g.moves.push(pack(m));
    s = robotPlays(g, s);
    g.updatedAt = now();
    if (s.winner) await finish(g, s);
    await save(g, version);
    return view(g);
  }

  async function resign(key: AgentKey, args: Record<string, unknown>) {
    const { game: g, version } = await load(args.game_id, key);
    if (g.status === 'over') throw new AgentError(409, 'This game is over.', { game: view(g) });
    await finish(g, stateOf(replayOf(g)), 'resign', opponent(g.agentColor));
    await save(g, version);
    return view(g);
  }

  async function feedback(key: AgentKey, args: Record<string, unknown>) {
    let model = typeof args.model === 'string' ? args.model.slice(0, 60) : '';
    const context: Record<string, string | number> = { key: key.label };
    if (typeof args.game_id === 'string' && args.game_id) {
      const { game } = await load(args.game_id, key);
      model ||= game.model;
      context.agent_game = game.id;
      context.ply = game.moves.length;
      if (game.savedId) context.replay = game.savedId;
    }
    const kind = (['bug', 'idea', 'other'] as FeedbackKind[]).includes(args.kind as FeedbackKind) ? args.kind : 'other';
    const res = await app.saveFeedback({
      source: 'agent',
      kind,
      text: args.text,
      context,
      user: { id: key.userId, username: (await app.getUser(key.userId))?.username ?? null },
      agent: model || key.label,
      limitKey: `AKEY#${key.id}`,
    });
    if (!res.ok) {
      throw new AgentError(res.error === 'limit' ? 429 : 400, res.error === 'limit'
        ? 'Too much feedback in a row: wait a few minutes.'
        : 'Feedback text is empty or too long (max 4000 chars).');
    }
    app.track(null, 'feedback_agente_recebido', { tipo: String(kind), modelo: model });
    const message = 'Thanks! Feedback received: the developer reads every report.';
    return { data: { ok: true, id: res.id, message }, text: message };
  }

  async function leaderboard() {
    const items = await store.topRated(50, 'MLB');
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
    const lines = top.map(
      (m) => `${m.rank}. ${m.model} · ${m.rating} · ${m.wins}W ${m.losses}L ${m.draws}D · ${m.illegalPerGame} invalid moves/game`,
    );
    const text =
      `AI model leaderboard (rated games vs the robot; robot: easy ${ROBOT_RATING.easy}, medium ${ROBOT_RATING.medium}, hard ${ROBOT_RATING.hard})\n` +
      (lines.join('\n') || 'No rated games yet.');
    return { data: { robot_ratings: ROBOT_RATING, models: top }, text };
  }

  // ---------- como o agente vê a partida ----------

  function view(g: AgentGame, notes: string[] = []): { data: AgentView; text: string } {
    const r = replayOf(g);
    const s = stateOf(r);
    const me = g.agentColor;
    const opp = opponent(me);
    const yourTurn = g.status === 'playing' && s.turn === me;
    const cfg = s.config;
    const queue = (c: Color) => s.queues[c].map((k) => PIECE_NAMES[k]);
    const result = g.status === 'over' ? (g.winner === me ? 'win' : g.winner === 'draw' ? 'draw' : 'loss') : null;
    const conveyorIn = movesUntil(s, cfg.conveyorEvery, cfg.conveyorOffset);
    const spawnIn = movesUntil(s, cfg.spawnEvery, cfg.spawnOffset);
    const left = { you: piecesLeft(s, me), opponent: piecesLeft(s, opp) };
    const events = recentEvents(g, r);
    const legal = yourTurn ? allMoves(s).map((m) => moveName(s, m)) : [];
    const data: AgentView = {
      game_id: g.id,
      status: g.status,
      you: COLOR_NAMES[me],
      model: g.model,
      style: g.style,
      robot_level: g.level,
      rated: g.rated,
      ply: s.ply,
      round: round(s) + 1,
      turn: COLOR_NAMES[s.turn],
      your_turn: yourTurn,
      board: boardRows(s),
      your_queue: queue(me),
      opponent_queue: queue(opp),
      pieces_left: left.you === null ? null : left,
      conveyor_in_moves: conveyorIn,
      new_pieces_in_moves: left.you === 0 && left.opponent === 0 ? null : spawnIn,
      captured_by_you: s.captures[me].map((k) => PIECE_NAMES[k]),
      captured_by_opponent: s.captures[opp].map((k) => PIECE_NAMES[k]),
      events,
      legal_moves: legal,
      invalid_moves: g.illegal,
      max_ply: cfg.maxPlies,
      result,
      reason: g.reason ?? null,
      model_rating: g.rating ?? null,
      replay_url: g.savedId ? `${SITE}/?replay=${g.savedId}` : null,
      notes,
    };
    return { data, text: viewText(g, s, data) };
  }

  /** O que aconteceu desde o último lance do agente (lance dele, esteira, peças novas, lance do robô). */
  function recentEvents(g: AgentGame, r: { start: GameState; plies: Ply[] }): string[] {
    const me = g.agentColor;
    const beforeOf = (j: number) => (j === 0 ? r.start : r.plies[j - 1].state);
    // a partir do último lance do agente (ou do começo, se ele ainda não jogou)
    let i = r.plies.length - 1;
    while (i >= 0 && beforeOf(i).turn !== me) i--;
    if (i < 0) i = 0;
    const out: string[] = [];
    for (let j = i; j < r.plies.length; j++) {
      const before = beforeOf(j);
      const p = r.plies[j];
      const who = before.turn === me ? 'You' : 'Robot';
      if (p.move) {
        const piece = before.board[p.move.from]!;
        const cap = before.board[p.move.to];
        const promo = piece.kind === 'P' && p.after.board[p.move.to]?.kind === 'Q';
        out.push(
          `${who} played ${moveName(before, p.move)} (${PIECE_NAMES[piece.kind]}` +
            `${cap ? `, captured ${cap.color === me ? 'your' : "the robot's"} ${PIECE_NAMES[cap.kind]}` : ''}${promo ? ', promoted to queen' : ''}).`,
        );
      } else out.push(`${who} had no legal move and passed.`);
      for (const st of p.steps) {
        if (st.kind === 'conveyor') out.push('End of round: the conveyor moved (pieces on the belts were pushed one square toward the center when the square ahead was free).');
        else {
          const arrived = (st.spawned ?? []).map((id) => {
            const sq = st.state.board.findIndex((x) => x?.id === id);
            const pc = st.state.board[sq]!;
            return `${pc.color === me ? 'your' : "the robot's"} ${PIECE_NAMES[pc.kind]} at ${squareName(st.state, sq)}`;
          });
          out.push(`End of round: new pieces arrived: ${arrived.join('; ')}.`);
        }
      }
    }
    return out;
  }

  function viewText(g: AgentGame, s: GameState, d: AgentView): string {
    const me = g.agentColor;
    const lines: string[] = [];
    lines.push(
      `Kaitenmate game ${g.id} · you are ${d.you} (${me === 'w' ? 'UPPERCASE' : 'lowercase'} letters) vs robot (${g.level})` +
        ` · ${g.style}${g.rated ? ', rated' : ', unrated'} · move ${s.ply + 1}, round ${d.round}`,
    );
    for (const n of d.notes) lines.push(`Note: ${n}`);
    if (d.events.length) lines.push('', 'Since your last move:', ...d.events.map((e) => `- ${e}`));
    lines.push('', boardText(s), '');
    lines.push(`Your queue (next first): ${d.your_queue.join(', ') || '(empty)'} · robot's queue: ${d.opponent_queue.join(', ') || '(empty)'}`);
    if (d.pieces_left) lines.push(`Pieces still to arrive (queue included): you ${d.pieces_left.you}, robot ${d.pieces_left.opponent}.`);
    lines.push(
      `Conveyor moves after ${d.conveyor_in_moves} more move(s). ` +
        (d.new_pieces_in_moves === null ? 'No more new pieces will arrive.' : `New pieces arrive after ${d.new_pieces_in_moves} more move(s).`),
    );
    lines.push(`Captured by you: ${d.captured_by_you.join(', ') || 'nothing'} · by the robot: ${d.captured_by_opponent.join(', ') || 'nothing'}`);
    if (d.invalid_moves) lines.push(`Invalid moves so far: ${d.invalid_moves}/${MAX_ILLEGAL}.`);
    if (g.status === 'over') {
      lines.push('', `GAME OVER: ${d.result?.toUpperCase()} (${d.reason}).`);
      if (d.model_rating) lines.push(`Rating of ${g.model}: ${d.model_rating.before} → ${d.model_rating.after}.`);
      if (d.replay_url) lines.push(`Replay: ${d.replay_url}`);
      lines.push('If anything looked wrong or confusing, report it with send_feedback (include the game_id).');
    } else if (d.your_turn) {
      lines.push('', `Your turn. Legal moves (${d.legal_moves.length}): ${d.legal_moves.join(' ')}`);
    }
    return lines.join('\n');
  }

  // ---------- ferramentas (as mesmas na API e no MCP) ----------

  const TOOLS = [
    {
      name: 'rules',
      description: 'How to play Kaitenmate (a chess variant with conveyor belts) and how to use these tools. Read this first.',
      inputSchema: { type: 'object', properties: {} },
      auth: false,
      run: async () => ({ data: { guide: AGENT_GUIDE }, text: AGENT_GUIDE }),
    },
    {
      name: 'new_game',
      description:
        'Start a game against the robot. Competitive style (default) is rated: your model gains or loses rating on the AI model leaderboard. Only one rated game per key at a time: starting another resigns the unfinished one. Returns the board and, if you move first, the legal moves.',
      inputSchema: {
        type: 'object',
        properties: {
          model: { type: 'string', description: 'Your model id, as precise as you know it (e.g. "claude-opus-5-5", "gpt-5.1"). Used on the leaderboard.' },
          level: { type: 'string', enum: LEVELS, description: 'Robot strength (rating: easy 800, medium 1200, hard 1600). Default medium.' },
          style: { type: 'string', enum: ['competitive', 'random'], description: 'competitive (default, rated): one fixed set of 12 incoming pieces, same order for both sides. random (unrated): endless random pieces.' },
          color: { type: 'string', enum: ['white', 'black', 'random'], description: 'Default random. White moves first.' },
          client: { type: 'string', description: 'Optional: the app/harness you run in (e.g. "Claude Code").' },
        },
        required: ['model'],
      },
      auth: true,
      run: newGame,
    },
    {
      name: 'get_game',
      description: 'Current state of one of your games: board, queues, upcoming conveyor/new pieces, what happened since your last move and your legal moves.',
      inputSchema: { type: 'object', properties: { game_id: { type: 'string' } }, required: ['game_id'] },
      auth: true,
      run: getGame,
    },
    {
      name: 'move',
      description:
        'Play a move as from+to squares, e.g. "e2e4" (white starts at the bottom, ranks 1-2). Pawns reaching the last rank become queens automatically. The robot answers right away; the response is the new state. Invalid moves are rejected and counted (too many loses the game).',
      inputSchema: {
        type: 'object',
        properties: { game_id: { type: 'string' }, move: { type: 'string', description: 'e.g. "e2e4"' } },
        required: ['game_id', 'move'],
      },
      auth: true,
      run: move,
    },
    {
      name: 'resign',
      description: 'Give up a game (counts as a loss if rated).',
      inputSchema: { type: 'object', properties: { game_id: { type: 'string' } }, required: ['game_id'] },
      auth: true,
      run: resign,
    },
    {
      name: 'send_feedback',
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
      description: 'AI model leaderboard: rating from rated (competitive) games against the robot.',
      inputSchema: { type: 'object', properties: {} },
      auth: false,
      run: leaderboard,
    },
  ] as const;

  type Out = { data: unknown; text?: string };
  async function runTool(name: string, args: Record<string, unknown>, key: string | null): Promise<Out> {
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) throw new AgentError(404, `Unknown tool "${name}".`);
    const k = tool.auth ? await auth(key) : null;
    return (await (tool.run as (k: AgentKey | null, a: Record<string, unknown>) => Promise<Out>)(k, args ?? {})) as Out;
  }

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
            'Kaitenmate is a chess variant with conveyor belts. Call "rules" first, then "new_game" with your model id, then "move" until the game ends. Report bugs or anything inconsistent with "send_feedback".',
        });
      }
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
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

  const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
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
      const batch = Array.isArray(body);
      const msgs = (batch ? body : [body]) as Parameters<typeof mcpMessage>[0][];
      const replies = (await Promise.all(msgs.map((m) => mcpMessage(m, key)))).filter((r) => r !== null);
      if (!replies.length) return { status: 202, headers: CORS, body: '' };
      return json(200, batch ? replies : replies[0]);
    }

    if (method === 'GET' && (path === '/' || path === '/v1/rules')) return text(200, AGENT_GUIDE);

    const route = /^\/v1\/(games|feedback|leaderboard)(?:\/([\w-]+))?(?:\/(move|resign))?$/.exec(path);
    if (!route) return json(404, { error: `Not found. See GET / for the guide.` });
    const [, what, id, action] = route;
    try {
      let out: Out | null = null;
      if (what === 'leaderboard' && method === 'GET' && !id) out = await runTool('leaderboard', {}, key);
      else if (what === 'feedback' && method === 'POST' && !id) out = await runTool('send_feedback', body, key);
      else if (what === 'games' && method === 'POST' && !id) out = await runTool('new_game', body, key);
      else if (what === 'games' && method === 'GET' && id && !action) out = await runTool('get_game', { game_id: id }, key);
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
