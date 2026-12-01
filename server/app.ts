// Lógica do servidor online, igual no Node local (server/index.ts) e na Lambda (server/socket.ts).
// Cada um entrega um Store (memória ou DynamoDB), um Mailer e um jeito de mandar mensagens.
//
// Tudo fica num armazenamento chave/valor no formato da tabela do DynamoDB (single-table, pk/sk):
//   sala        ROOM#<código>       ROOM      room (JSON), version, expiresAt
//   conexão     CONN#<conexão>      CONN      code (sala atual), expiresAt
//   usuário     USER#<id>           USER      email, username, rating, games, wins, losses, draws, lb?
//   email       EMAIL#<email>       EMAIL     userId (um usuário por email)
//   username    NAME#<minúsculo>    NAME      userId (username único)
//   login       LOGIN#<email>       LOGIN     codeHash, sentAt, expiresAt (código de 10 min)
//   tentativas  LOGINTRY#<codeHash> LOGINTRY  count, expiresAt (palpites de um código, contados antes de conferir)
//   limite      LOGINLIMIT#<email>#<dia>  LOGINLIMIT  codes, tries, expiresAt (códigos mandados e palpites por dia)
//   sessão      SESSION#<hash>      SESSION   userId, expiresAt (o token em si fica só no navegador)
//   fila        QUEUE               <conexão> userId, username, rating, at, expiresAt
//   partida     GAME#<id>           GAME      game (JSON: seed, lances, jogadores, resultado — ver SavedGame)
//   histórico   UGAMES#<userId>     <fim>#<id>  summary (JSON: GameSummary do ponto de vista desse jogador)
//   robô        ROBOT#<AAAA-MM>     <fim>#<id>  difficulty, winner, plies, rules (estatísticas da IA)
//   vs robô     RGOPEN#<userId>     RGOPEN    seed, level, rules, startedAt (partida contra o robô valendo nota em andamento)
//   seed usado  RSEED#<userId>#<seed>  RSEED  expiresAt (o mesmo seed não vale nota duas vezes)
//   limite      FBLIMIT#<quem>#<janela>  FBLIMIT  count, expiresAt (quantos feedbacks nessa janela de 10 min)
//   chave       AKEY#<hash>         AKEY      id, userId, label (chave de agente de IA; o segredo só fica com o dono)
//   chaves      UAKEYS#<userId>     <id>      hash, label, prefix, createdAt, lastUsedAt?, oauthApp? (as chaves de uma conta)
//   OAuth       OCLIENT#, OAREQ#, OCODE#, OTOKEN#, OREFRESH#: clientes, pedidos de login, códigos e tokens (server/oauth.ts)
//   jogo agente AGAME#<id>          AGAME     game (JSON: partida de agente em andamento), version, expiresAt
//   ativo       AKEYGAME#<id chave> AKEYGAME  gameId (partida valendo nota em andamento dessa chave)
//   modelo      MODEL#<modelKey>    MODEL     model, rating, games, wins, losses, draws, illegal, lb = "MLB"
//   limite      AGLIMIT#<chave>#<dia>  AGLIMIT  count, expiresAt (partidas de agente por dia)
//   visita      VISIT#<conexão>     VISIT     ip, ua, expiresAt (só na Lambda e com o Pegada ligado: liga os eventos
//                                             do servidor à visita no site; apagado ao desconectar, ver server/socket.ts)
// Usuários com lb = "LB" (já jogaram ranqueada ou valendo nota contra o robô) entram no índice Leaderboard (lb + rating); modelos com lb = "MLB".
// Agentes de IA (API HTTP e MCP): server/agents.ts.
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type {
  AgentKeyInfo,
  ClientMsg,
  ErrorCode,
  FeedbackContext,
  FeedbackKind,
  FeedbackSource,
  GameSummary,
  LeaderRow,
  ModelRow,
  PlayerInfo,
  Profile,
  RobotGameMsg,
  RobotLevel,
  SavedGame,
  ServerMsg,
} from '../src/net/protocol';
import { VERSION } from '../src/version';
import { NOT_THE_WEBSOCKET } from './agent-guide';
import {
  claimWin,
  createRankedRoom,
  createRoom,
  disconnect,
  joinRoom,
  leaveRoom,
  normalizeCode,
  Outgoing,
  playMove,
  randomCode,
  Finished,
  RankedSeat,
  requestRematch,
  Result,
  Room,
  RoomUser,
} from '../src/net/rooms';
import { eloDelta, kFactor, ROBOT_RATING, START_RATING, validUsername } from '../src/net/rating';
import { chooseMove, Difficulty, robotRandom } from '../src/engine/ai';
import { boardEnd, Color, Config, configFor, GameState, GameStyle, rulesOf } from '../src/engine/game';
import { pack, PackedMove, Ply, replay, replayable, RULES_VERSION } from '../src/engine/replay';
import type { PegadaFeedback, Props } from './pegada';
import { listLive, readLive } from './live';

// ---------- o que cada servidor precisa entregar ----------

export interface Item {
  pk: string;
  sk: string;
  [field: string]: unknown;
}

/** Condição de escrita: o item não existe, existe, ou um campo tem certo valor. */
export type Cond = { absent: true } | { exists: true } | { field: string; equals: unknown };

export interface Store {
  get(pk: string, sk: string): Promise<Item | null>;
  /** false = a condição não bateu (nada foi gravado). */
  put(item: Item, cond?: Cond): Promise<boolean>;
  remove(pk: string, sk: string, cond?: Cond): Promise<boolean>;
  /** Soma (add) e define (set) campos de uma vez, sem corrida. Devolve o item novo. */
  update(pk: string, sk: string, change: { add?: Record<string, number>; set?: Record<string, unknown> }): Promise<Item>;
  /** Todos os itens com esse pk. */
  query(pk: string): Promise<Item[]>;
  /** Página de itens de um pk, do maior sk para o menor (mais recentes primeiro). before: só sk menores. */
  page(pk: string, limit: number, before?: string): Promise<Item[]>;
  /** Apaga todos de uma vez, só se todos existirem (senão não apaga nenhum). */
  takeAll(keys: { pk: string; sk: string }[]): Promise<boolean>;
  /** Ranking: maiores notas de uma lista (lb = "LB": pessoas; "MLB": modelos de IA). */
  topRated(limit: number, board?: string): Promise<Item[]>;
  /** Quantos na lista têm nota maior que essa. */
  countAbove(rating: number, board?: string): Promise<number>;
}

export interface Mailer {
  sendLoginCode(email: string, code: string, lang: string): Promise<void>;
}

export interface Backend {
  store: Store;
  mailer: Mailer;
  deliver(out: Outgoing[]): Promise<void>;
  /** Só no servidor local de desenvolvimento: devolve o código de login na resposta. */
  devCodes?: boolean;
  now?: () => number;
  /**
   * Evento de analytics (Pegada). conn = de qual jogador (null = sem visitante). Não espera o envio:
   * quem implementa junta os envios e aguarda no fim da requisição.
   */
  track?: (conn: string | null, name: string, props?: Props) => void;
  /**
   * Entrega o feedback na caixa de entrada do Pegada (o único lugar onde ele fica). Devolve o id dado
   * pelo Pegada, ou null se não deu para entregar. Sem isto, o feedback fica indisponível.
   */
  feedback?: (conn: string | null, f: PegadaFeedback) => Promise<string | null>;
}

// ---------- chaves ----------

const K = {
  room: (code: string) => ({ pk: `ROOM#${code}`, sk: 'ROOM' }),
  conn: (conn: string) => ({ pk: `CONN#${conn}`, sk: 'CONN' }),
  user: (id: string) => ({ pk: `USER#${id}`, sk: 'USER' }),
  email: (email: string) => ({ pk: `EMAIL#${email}`, sk: 'EMAIL' }),
  name: (name: string) => ({ pk: `NAME#${name.toLowerCase()}`, sk: 'NAME' }),
  login: (email: string) => ({ pk: `LOGIN#${email}`, sk: 'LOGIN' }),
  loginTry: (codeHash: string) => ({ pk: `LOGINTRY#${codeHash}`, sk: 'LOGINTRY' }),
  loginLimit: (email: string, day: number) => ({ pk: `LOGINLIMIT#${email}#${day}`, sk: 'LOGINLIMIT' }),
  session: (hash: string) => ({ pk: `SESSION#${hash}`, sk: 'SESSION' }),
  queue: (conn: string) => ({ pk: 'QUEUE', sk: conn }),
  game: (id: string) => ({ pk: `GAME#${id}`, sk: 'GAME' }),
  userGames: (userId: string) => `UGAMES#${userId}`,
  robotMonth: (at: number) => `ROBOT#${new Date(at).toISOString().slice(0, 7)}`,
  robotOpen: (userId: string) => ({ pk: `RGOPEN#${userId}`, sk: 'RGOPEN' }),
  robotSeed: (userId: string, seed: number) => ({ pk: `RSEED#${userId}#${seed}`, sk: 'RSEED' }),
  feedbackLimit: (who: string, window: number) => ({ pk: `FBLIMIT#${who}#${window}`, sk: 'FBLIMIT' }),
  agentKey: (hash: string) => ({ pk: `AKEY#${hash}`, sk: 'AKEY' }),
  userAgentKeys: (userId: string) => `UAKEYS#${userId}`,
};
export { K as KEYS };
const MAX_AGENT_KEYS = 5;
/** Chave de agente: "km_" + 32 bytes aleatórios. No servidor fica só o hash. */
export const AGENT_KEY_RE = /^km_[\w-]{43}$/;
const HISTORY_PAGE = 20;
/** sk do histórico: momento do fim (13 dígitos, ordena como texto) + id. */
const historyKey = (endedAt: number, id: string) => `${String(endedAt).padStart(13, '0')}#${id}`;

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const ROOM_TTL = DAY;
const CODE_TTL = 10 * MIN;
const RESEND_AFTER = 30_000;
/** Palpites por código. */
const MAX_ATTEMPTS = 5;
/**
 * Por email e por dia (UTC): códigos mandados e palpites, somando todos os códigos. Segura spam pelo SES e a
 * força bruta lenta (pedir código novo a cada 5 palpites): 30 palpites por dia em 1 milhão de códigos.
 */
const CODES_PER_DAY = 10;
const TRIES_PER_DAY = 30;
const SESSION_TTL = 180 * DAY;
const ROBOT_SEED_TTL = 365 * DAY;
const RATED_LEVELS: Difficulty[] = ['easy', 'medium', 'hard'];
const QUEUE_TTL = 30 * MIN;
const FEEDBACK_MAX = 4000; // caracteres
const FEEDBACK_WINDOW = 10 * MIN;
const FEEDBACK_PER_WINDOW = 5;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** expiresAt em segundos (é o que o TTL do DynamoDB usa). */
export const ttl = (now: number, ms: number) => Math.floor((now + ms) / 1000);
const expired = (item: Item | null, now: number) => !item || (typeof item.expiresAt === 'number' && item.expiresAt * 1000 < now);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normEmail = (e: unknown) => String(e ?? '').trim().toLowerCase();

interface User extends Item {
  id: string;
  email: string;
  username: string | null;
  rating: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  createdAt: number;
}

/** Feedback vindo do site ou dos agentes de IA (MCP/API). Vai para o Pegada; aqui não fica guardado. */
export interface FeedbackInput {
  source: FeedbackSource;
  kind: unknown;
  text: unknown;
  contact?: unknown;
  context?: unknown;
  /** Quem mandou: a conta logada (site) ou o agente/modelo (MCP). */
  user?: { id: string; username: string | null } | null;
  agent?: string;
  version?: unknown;
  /** Para o limite de envios: conexão, conta ou agente. */
  limitKey: string;
  /** Conexão WebSocket de quem mandou (site), para o Pegada ligar à visita. */
  conn?: string;
  /** Print anexado (data URL PNG/JPEG/WebP). Do site vem pela API HTTP: não cabe numa mensagem do WebSocket. */
  image?: unknown;
}

const PEGADA_KIND = { bug: 'problema', idea: 'ideia', other: 'outro' } as const;

/** O feedback no formato da caixa de entrada do Pegada: contexto em uma linha, link do replay quando houver. */
function toPegada(f: FeedbackInput, kind: FeedbackKind, text: string, contact: string, ctx: FeedbackContext, version: string, image?: string): PegadaFeedback {
  const account = f.user?.username ? `@${f.user.username}` : f.user ? 'conta sem username' : 'convidado';
  const who = f.agent ? `agente ${f.agent} (${account})` : account;
  const { ua: _ua, ...rest } = ctx; // o navegador inteiro só ocupa espaço (tela e idioma já vão)
  const extra = Object.entries(rest).map(([k, v]) => `${k}=${v}`);
  const context = [f.source === 'agent' ? 'MCP' : 'site', who, `v${version}`, ...extra].join(' · ').slice(0, 1000);
  const game = (rest.replay ?? rest.lastGame) as string | undefined;
  const where = game ? `https://kaitenmate.com/?replay=${encodeURIComponent(game)}` : 'https://kaitenmate.com/';
  return { kind: PEGADA_KIND[kind], message: text, context, where, ...(contact ? { contact } : {}), ...(image ? { image } : {}) };
}

const FEEDBACK_KINDS: FeedbackKind[] = ['bug', 'idea', 'other'];
/** O Pegada aceita até 2 MB de imagem; em base64 isso dá uns 2,8 milhões de caracteres. */
const FEEDBACK_IMAGE_MAX = Math.ceil((2 * 1024 * 1024 * 4) / 3) + 40;
const FEEDBACK_IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;

/** Só pares simples e curtos (até 20 chaves, textos de até 200 caracteres). */
function cleanContext(raw: unknown): FeedbackContext {
  const out: FeedbackContext = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw).slice(0, 20)) {
    if (!/^[\w.-]{1,40}$/.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 200);
    else if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

const profileOf = (u: User): Profile => ({
  email: u.email,
  username: u.username ?? null,
  rating: u.rating,
  games: u.games,
  wins: u.wins,
  losses: u.losses,
  draws: u.draws,
});

/**
 * Id da sala para o analytics (Pegada): liga sala_criada, sala_partida_iniciada e partida_online_registrada
 * (funil com join_by prop:sala) sem mandar o código, que serve para entrar na sala.
 */
export const salaId = (code: string) => createHash('sha256').update(`kaitenmate-sala:${code}`).digest('hex').slice(0, 12);

export function createApp(b: Backend) {
  const { store, deliver } = b;
  const now = b.now ?? Date.now;
  const send = (conn: string, msg: ServerMsg) => deliver([{ to: conn, msg }]);
  const fail = (conn: string, code: ErrorCode) => send(conn, { t: 'error', code });
  const track = (conn: string | null, name: string, props: Props = {}) => {
    try {
      b.track?.(conn, name, props);
    } catch {
      // analytics nunca atrapalha o jogo
    }
  };

  // ---------- salas (com controle de versão: dois jogadores podem gravar ao mesmo tempo) ----------

  async function getRoom(code: string) {
    const item = await store.get(K.room(code).pk, 'ROOM');
    return item ? { room: JSON.parse(item.room as string) as Room, version: item.version as number } : null;
  }

  /** Grava a sala só se ninguém mexeu nela desde a leitura (version). */
  function saveRoom(code: string, room: Room | null, version: number): Promise<boolean> {
    const key = K.room(code);
    if (room === null) return store.remove(key.pk, key.sk, { field: 'version', equals: version });
    return store.put(
      { ...key, room: JSON.stringify(room), version: version + 1, expiresAt: ttl(now(), ROOM_TTL) },
      version === 0 ? { absent: true } : { field: 'version', equals: version },
    );
  }

  /** Lê, aplica a regra e grava; se outro jogador gravou no meio, tenta de novo. null = sala não existe. */
  async function mutate(code: string, fn: (room: Room) => Result): Promise<Result | null> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const cur = await getRoom(code);
      if (!cur) return null;
      const res = fn(cur.room);
      // nada mudou na sala (ex.: erro só para quem enviou): não precisa gravar
      if (res.room !== cur.room && !(await saveRoom(code, res.room, cur.version))) continue;
      await deliver(res.out);
      if (res.finished) await onFinished(res.finished, res.room, code);
      return res;
    }
    throw new Error(`sala ${code}: muitas escritas simultâneas`);
  }

  const roomOf = async (conn: string) => ((await store.get(K.conn(conn).pk, 'CONN'))?.code as string) ?? null;
  const setRoomOf = (conn: string, code: string) => store.put({ ...K.conn(conn), code, expiresAt: ttl(now(), ROOM_TTL) });
  const clearRoomOf = (conn: string) => store.remove(K.conn(conn).pk, 'CONN');

  /** Sair de verdade (libera o lugar) ou só cair (lugar continua reservado para voltar). */
  async function leave(conn: string, how: 'leave' | 'drop' = 'leave') {
    await store.remove('QUEUE', conn);
    const code = await roomOf(conn);
    if (!code) return;
    await clearRoomOf(conn);
    await mutate(code, (room) => (how === 'leave' ? leaveRoom(room, conn) : disconnect(room, conn, now())));
  }

  async function newRoom(make: (code: string) => Result): Promise<Result | null> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const code = randomCode();
      const res = make(code);
      if (await saveRoom(code, res.room, 0)) return res; // falha se o código já existe
    }
    return null;
  }

  // ---------- contas ----------

  async function getUser(id: string) {
    return (await store.get(K.user(id).pk, 'USER')) as User | null;
  }

  async function userOf(session: unknown): Promise<User | null> {
    if (typeof session !== 'string' || !session) return null;
    const s = await store.get(K.session(sha256(session)).pk, 'SESSION');
    if (expired(s, now())) return null;
    return getUser(s!.userId as string);
  }

  /** Soma 1 no contador do dia desse email (códigos mandados ou palpites) e devolve o total. */
  async function bumpLoginLimit(email: string, field: 'codes' | 'tries'): Promise<number> {
    const k = K.loginLimit(email, Math.floor(now() / DAY));
    const item = await store.update(k.pk, k.sk, { add: { [field]: 1 }, set: { expiresAt: ttl(now(), 2 * DAY) } });
    return item[field] as number;
  }

  /** Manda o código de login para o email (site e agentes). devCode: só no servidor local. */
  async function sendCode(rawEmail: unknown, lang: unknown): Promise<{ email: string; devCode?: string } | { error: ErrorCode }> {
    const email = normEmail(rawEmail);
    if (!EMAIL_RE.test(email) || email.length > 254) return { error: 'bad-email' };
    const key = K.login(email);
    const prev = await store.get(key.pk, key.sk);
    if (!expired(prev, now()) && now() - (prev!.sentAt as number) < RESEND_AFTER) return { error: 'wait-to-resend' };
    if ((await bumpLoginLimit(email, 'codes')) > CODES_PER_DAY) return { error: 'login-limit' };
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await store.put({ ...key, codeHash: sha256(`${email}:${code}`), sentAt: now(), expiresAt: ttl(now(), CODE_TTL) });
    try {
      await b.mailer.sendLoginCode(email, code, lang === 'pt' || lang === 'ja' ? lang : 'en');
    } catch (e) {
      console.error('falha ao mandar email', e);
      await store.remove(key.pk, key.sk);
      return { error: 'email-failed' };
    }
    return { email, devCode: b.devCodes ? code : undefined };
  }

  async function loginStart(conn: string, rawEmail: unknown, lang: unknown) {
    const r = await sendCode(rawEmail, lang);
    if ('error' in r) return fail(conn, r.error);
    return send(conn, { t: 'login-sent', email: r.email, devCode: r.devCode });
  }

  /** Confere o código e devolve a conta desse email (cria se não existir). */
  async function checkCode(rawEmail: unknown, rawCode: unknown, conn: string | null): Promise<{ user: User } | { error: ErrorCode }> {
    const email = normEmail(rawEmail);
    const code = String(rawCode ?? '').replace(/\D/g, '');
    const key = K.login(email);
    const item = await store.get(key.pk, key.sk);
    if (expired(item, now())) return { error: 'code-expired' };
    // Conta o palpite ANTES de conferir, com soma atômica: palpites em paralelo (várias conexões, lote do MCP)
    // não leem todos o mesmo contador zerado. Só o valor devolvido pela soma decide.
    if ((await bumpLoginLimit(email, 'tries')) > TRIES_PER_DAY) return { error: 'login-limit' };
    const tries = K.loginTry(item!.codeHash as string);
    const counted = await store.update(tries.pk, tries.sk, { add: { count: 1 }, set: { expiresAt: ttl(now(), CODE_TTL) } });
    if ((counted.count as number) > MAX_ATTEMPTS) return { error: 'too-many-attempts' };
    if (item!.codeHash !== sha256(`${email}:${code}`)) return { error: 'bad-code' };
    // uso único: só quem apaga primeiro leva (dois palpites certos ao mesmo tempo não viram duas sessões)
    if (!(await store.remove(key.pk, key.sk, { field: 'codeHash', equals: item!.codeHash }))) return { error: 'code-expired' };

    // acha a conta pelo email, ou cria uma nova
    let user: User | null = null;
    const link = await store.get(K.email(email).pk, 'EMAIL');
    if (link) user = await getUser(link.userId as string);
    if (!user) {
      const id = randomUUID();
      if (await store.put({ ...K.email(email), userId: id }, { absent: true })) {
        user = { ...K.user(id), id, email, username: null, rating: START_RATING, games: 0, wins: 0, losses: 0, draws: 0, createdAt: now() };
        await store.put(user);
        track(conn, 'conta_criada');
      } else {
        // outra aba criou a conta ao mesmo tempo
        user = await getUser((await store.get(K.email(email).pk, 'EMAIL'))!.userId as string);
      }
    }
    return { user: user! };
  }

  async function loginVerify(conn: string, rawEmail: unknown, rawCode: unknown) {
    const r = await checkCode(rawEmail, rawCode, conn);
    if ('error' in r) return fail(conn, r.error);
    const user = r.user;
    const session = randomBytes(32).toString('base64url');
    await store.put({ ...K.session(sha256(session)), userId: user!.id, expiresAt: ttl(now(), SESSION_TTL) });
    return send(conn, { t: 'login-ok', session, profile: profileOf(user!) });
  }

  /** Conta já existente desse email (sem criar). */
  async function userByEmail(rawEmail: unknown): Promise<User | null> {
    const link = await store.get(K.email(normEmail(rawEmail)).pk, 'EMAIL');
    return link ? getUser(link.userId as string) : null;
  }
  const nameTaken = async (name: string) => !!(await store.get(K.name(name).pk, 'NAME'));

  /** Escolhe o username (uma vez só, para sempre). */
  async function setUsername(user: User, name: unknown, conn: string | null): Promise<{ user: User } | { error: ErrorCode }> {
    if (user.username) return { user };
    if (!validUsername(name)) return { error: 'name-invalid' };
    if (!(await store.put({ ...K.name(name), userId: user.id }, { absent: true }))) return { error: 'name-taken' };
    const next = (await store.update(user.pk, user.sk, { set: { username: name } })) as User;
    track(conn, 'username_registrado');
    return { user: next };
  }

  async function claimUsername(conn: string, session: unknown, name: unknown) {
    const user = await userOf(session);
    if (!user) return send(conn, { t: 'logged-out' });
    const r = await setUsername(user, name, conn);
    if ('error' in r) return fail(conn, r.error);
    return send(conn, { t: 'profile', profile: profileOf(r.user) });
  }

  // ---------- ranking ----------

  const rowOf = (u: Item, rank: number): LeaderRow => ({
    rank,
    username: u.username as string,
    rating: u.rating as number,
    wins: u.wins as number,
    losses: u.losses as number,
    draws: u.draws as number,
  });

  async function leaderboard(conn: string, session: unknown) {
    const items = await store.topRated(50);
    // empate na nota = mesma posição
    const top: LeaderRow[] = [];
    items.forEach((u, i) => {
      const prev = top[i - 1];
      top.push(rowOf(u, prev && prev.rating === u.rating ? prev.rank : i + 1));
    });
    const user = await userOf(session);
    let me: LeaderRow | null = null;
    if (user?.lb) me = rowOf(user, (await store.countAbove(user.rating)) + 1);
    return send(conn, { t: 'leaderboard', top, me });
  }

  /** Fim de ranqueada: Elo para os dois (cada um com seu fator K). */
  async function applyRating(seats: Record<Color, RankedSeat>, winner: Color | 'draw', room: Room | null) {
    const [w, bl] = await Promise.all([getUser(seats.w.userId), getUser(seats.b.userId)]);
    if (!w || !bl) return undefined;
    const scoreW = winner === 'w' ? 1 : winner === 'draw' ? 0.5 : 0;
    const result = (score: number) => (score === 1 ? 'wins' : score === 0 ? 'losses' : 'draws');
    const dW = eloDelta(w.rating, bl.rating, scoreW, kFactor(w.games));
    const dB = eloDelta(bl.rating, w.rating, 1 - scoreW, kFactor(bl.games));
    const [nw, nb] = await Promise.all([
      store.update(w.pk, w.sk, { add: { rating: dW, games: 1, [result(scoreW)]: 1 }, set: { lb: 'LB' } }),
      store.update(bl.pk, bl.sk, { add: { rating: dB, games: 1, [result(1 - scoreW)]: 1 }, set: { lb: 'LB' } }),
    ]);
    const changes = {
      w: { username: w.username!, before: w.rating, after: nw.rating as number },
      b: { username: bl.username!, before: bl.rating, after: nb.rating as number },
    };
    // quem saiu da sala não está mais nela: manda para as conexões que ainda estão
    const out: Outgoing[] = [];
    for (const c of ['w', 'b'] as Color[]) {
      const to = room?.players[c];
      if (to) out.push({ to, msg: { t: 'rated', changes } });
    }
    await deliver(out);
    return { w: { before: changes.w.before, after: changes.w.after }, b: { before: changes.b.before, after: changes.b.after } };
  }

  // ---------- histórico e replays ----------

  /**
   * Salva a partida, o histórico de cada conta que jogou e (robô) a linha de estatística da IA.
   * id fixo opcional: a mesma partida mandada duas vezes vira uma só.
   */
  async function saveGame(
    g: Omit<SavedGame, 'id' | 'rules' | 'version' | 'endedAt'>,
    userIds: Partial<Record<Color, string>>,
    fixedId?: string,
  ): Promise<string> {
    const id = fixedId ?? randomBytes(8).toString('base64url');
    // as regras vêm da config: uma partida que começou antes de uma mudança de regras é salva com as dela
    const game: SavedGame = { ...g, id, rules: rulesOf(g.config), version: VERSION, endedAt: now() };
    if (!(await store.put({ ...K.game(id), game: JSON.stringify(game) }, { absent: true }))) return id;
    const sk = historyKey(game.endedAt, id);
    await Promise.all(
      (['w', 'b'] as Color[]).flatMap((c) => {
        const userId = userIds[c];
        if (!userId) return [];
        const opp = c === 'w' ? 'b' : 'w';
        const summary: GameSummary = {
          id,
          kind: game.kind,
          color: c,
          opponent: game.players[opp],
          winner: game.winner,
          reason: game.reason,
          endedAt: game.endedAt,
          plies: game.moves.length,
          delta: game.ratings ? game.ratings[c].after - game.ratings[c].before : undefined,
        };
        return [store.put({ pk: K.userGames(userId), sk, summary: JSON.stringify(summary) })];
      }),
    );
    if (game.kind === 'robot') {
      await store.put({
        pk: K.robotMonth(game.endedAt),
        sk,
        difficulty: game.players.b.robot!,
        winner: game.winner,
        plies: game.moves.length,
        rules: game.rules,
      });
    }
    return id;
  }

  const infoOf = (u?: RoomUser): PlayerInfo => (u?.username ? { username: u.username } : {});

  /** Fim de partida online: notas (ranqueada), salva e manda o link do replay para quem está na sala. */
  async function onFinished(f: Finished, room: Room | null, code: string) {
    const ratings = f.ranked ? await applyRating(f.ranked, f.winner, room) : undefined;
    const players: Record<Color, PlayerInfo> = f.ranked
      ? { w: { username: f.ranked.w.username, rating: f.ranked.w.rating }, b: { username: f.ranked.b.username, rating: f.ranked.b.rating } }
      : { w: infoOf(f.users.w), b: infoOf(f.users.b) };
    const id = await saveGame(
      { kind: f.kind, seed: f.seed, config: f.config, moves: f.moves, players, winner: f.winner, reason: f.reason, ratings },
      { w: f.users.w?.userId, b: f.users.b?.userId },
    );
    const out: Outgoing[] = [];
    for (const c of ['w', 'b'] as Color[]) {
      const to = room?.players[c];
      if (to) out.push({ to, msg: { t: 'game-saved', id } });
      // um evento por jogador (quem já saiu da sala vai sem visitante)
      track(to ?? null, 'partida_online_registrada', {
        tipo: f.kind === 'ranked' ? 'ranqueada' : 'amigo',
        resultado: f.winner === c ? 'vitoria' : f.winner === 'draw' ? 'empate' : 'derrota',
        motivo: f.reason,
        lances: f.moves.length,
        com_conta: !!f.users[c]?.userId,
        variacao: ratings ? ratings[c].after - ratings[c].before : undefined,
        sala: salaId(code),
      });
    }
    await deliver(out);
  }

  const LEVELS: RobotLevel[] = ['easy', 'medium', 'hard', 'mixed'];

  /**
   * Partida contra o robô (roda no navegador): só salva se os lances, refeitos aqui com o mesmo motor,
   * forem todos válidos e a partida tiver terminado. Quem joga contra o robô é sempre as brancas.
   * Se ela valia nota (robot-start), confere também que cada lance do robô é o que ele jogaria e aplica o Elo
   * contra a nota fixa do nível. quiet: sem resposta para o navegador (a partida anterior, vinda no robot-start).
   */
  async function saveRobotGame(conn: string, msg: RobotGameMsg, quiet = false) {
    if (msg.v !== VERSION) return; // outras regras: não dá para conferir
    const style: GameStyle = msg.style === 'competitive' || msg.style === 'chess' ? msg.style : 'random';
    // a partida pode ter começado antes de uma mudança de regras (fica salva no navegador)
    const rules = msg.rules ?? RULES_VERSION;
    if (!Number.isInteger(rules) || !replayable(rules)) return;
    const config: Config = configFor(style, rules);
    const { seed, moves, difficulty } = msg;
    if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32) return;
    if (!LEVELS.includes(difficulty) || !Array.isArray(moves) || moves.length > config.maxPlies) return;
    const game = replay(seed, config, moves as PackedMove[]);
    const end = game?.plies.at(-1)?.state;
    if (!game || !end?.winner) return;
    const user = await userOf(msg.session);
    let ratings: SavedGame['ratings'];
    const open = user ? await store.get(K.robotOpen(user.id).pk, 'RGOPEN') : null;
    if (user && open && open.seed === seed && style === 'competitive' && open.rules === rules) {
      const level = open.level as Difficulty;
      // lances do robô que não são dele = partida adulterada: conta como derrota
      const fair = difficulty === level && robotPlayedFair(game.start, game.plies, level, seed);
      const change = await settleRobot(user.id, open, fair ? end.winner : 'b');
      // outra mensagem (o save ou o robot-start seguinte) já acertou esta: ela salva
      if (!change) return;
      if (!fair) return;
      const robot = ROBOT_RATING[level];
      ratings = { w: change, b: { before: robot, after: robot } };
      if (!quiet) await send(conn, { t: 'rated', changes: { w: { username: user.username!, ...change }, b: { username: '', before: robot, after: robot } } });
    }
    // id vem do conteúdo: mandar a mesma partida de novo não duplica
    const id = createHash('sha256').update(`${seed}:${JSON.stringify(moves)}`).digest('base64url').slice(0, 11);
    await saveGame(
      {
        kind: 'robot',
        seed,
        config,
        moves,
        players: { w: user?.username ? { username: user.username, ...(ratings ? { rating: ratings.w.before } : {}) } : {}, b: { robot: difficulty } },
        winner: end.winner,
        reason: boardEnd(end),
        ratings,
      },
      { w: user?.id },
      id,
    );
    track(conn, 'partida_robo_registrada', {
      dificuldade: difficulty,
      estilo: style,
      resultado: end.winner === 'w' ? 'vitoria' : end.winner === 'draw' ? 'empate' : 'derrota',
      lances: moves.length,
      com_conta: !!user,
      valendo_nota: !!ratings,
      variacao: ratings ? ratings.w.after - ratings.w.before : undefined,
    });
    if (!quiet) return send(conn, { t: 'game-saved', id });
  }

  /** Cada lance das pretas é o que o robô desse nível joga na posição (com o sorteio fixo pelo seed). */
  function robotPlayedFair(start: GameState, plies: Ply[], level: Difficulty, seed: number): boolean {
    let s = start;
    for (const p of plies) {
      if (s.turn === 'b' && JSON.stringify(pack(chooseMove(s, level, robotRandom(seed, s.ply)))) !== JSON.stringify(pack(p.move))) return false;
      s = p.state;
    }
    return true;
  }

  /**
   * Fecha a partida valendo nota contra o robô e aplica o Elo contra a nota fixa do nível. null = já fechada
   * (por outra mensagem): só uma aplica a nota.
   */
  async function settleRobot(userId: string, open: Item, winner: Color | 'draw'): Promise<{ before: number; after: number } | null> {
    const key = K.robotOpen(userId);
    if (!(await store.remove(key.pk, key.sk, { field: 'seed', equals: open.seed }))) return null;
    const user = await getUser(userId);
    if (!user) return null;
    const score = winner === 'w' ? 1 : winner === 'draw' ? 0.5 : 0;
    const delta = eloDelta(user.rating, ROBOT_RATING[open.level as Difficulty], score, kFactor(user.games));
    const result = score === 1 ? 'wins' : score === 0 ? 'losses' : 'draws';
    const next = await store.update(user.pk, user.sk, { add: { rating: delta, games: 1, [result]: 1 }, set: { lb: 'LB' } });
    return { before: user.rating, after: next.rating as number };
  }

  /**
   * Começo de partida competitiva contra o robô (com conta e username): passa a valer nota. A anterior ainda
   * aberta fecha aqui: com o resultado, se veio junto (prev) e terminou; senão, abandonada, como derrota.
   */
  async function robotStart(conn: string, msg: Extract<ClientMsg, { t: 'robot-start' }>) {
    const user = await userOf(msg.session);
    if (!user?.username) return;
    if (msg.prev?.t === 'save-robot-game') await saveRobotGame(conn, { ...msg.prev, session: msg.session }, true);
    const key = K.robotOpen(user.id);
    const open = await store.get(key.pk, key.sk);
    if (open) {
      const change = await settleRobot(user.id, open, 'b');
      if (change) track(conn, 'partida_robo_abandonada', { dificuldade: open.level as string, variacao: change.after - change.before });
    }
    const { seed, difficulty } = msg;
    const rules = msg.rules ?? RULES_VERSION;
    if (msg.v !== VERSION || rules !== RULES_VERSION) return;
    if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32 || !RATED_LEVELS.includes(difficulty as Difficulty)) return;
    // o robô joga igual com o mesmo seed: cada seed vale nota uma vez só
    if (!(await store.put({ ...K.robotSeed(user.id, seed), expiresAt: ttl(now(), ROBOT_SEED_TTL) }, { absent: true }))) return;
    await store.put({ ...key, seed, level: difficulty, rules, startedAt: now() });
    return send(conn, { t: 'robot-rated', seed });
  }

  async function getGame(conn: string, id: unknown) {
    const key = typeof id === 'string' && /^[\w-]{6,24}$/.test(id) ? id : '';
    const item = key ? await store.get(K.game(key).pk, 'GAME') : null;
    return send(conn, { t: 'game', id: key, game: item ? (JSON.parse(item.game as string) as SavedGame) : null });
  }

  /** Histórico de um jogador (por username, público) ou o meu (por sessão). */
  async function history(conn: string, msg: Extract<ClientMsg, { t: 'history' }>) {
    let userId: string | null = null;
    let username: string | null = null;
    if (typeof msg.username === 'string' && msg.username) {
      const link = await store.get(K.name(msg.username).pk, 'NAME');
      userId = (link?.userId as string) ?? null;
      username = userId ? (await getUser(userId))?.username ?? null : null;
    } else {
      const user = await userOf(msg.session);
      userId = user?.id ?? null;
      username = user?.username ?? null;
    }
    if (!userId) return send(conn, { t: 'history', username, games: [], next: null });
    const before = typeof msg.before === 'string' ? msg.before : undefined;
    const items = await store.page(K.userGames(userId), HISTORY_PAGE + 1, before);
    const page = items.slice(0, HISTORY_PAGE);
    return send(conn, {
      t: 'history',
      username,
      games: page.map((it) => JSON.parse(it.summary as string) as GameSummary),
      next: items.length > HISTORY_PAGE ? (page.at(-1)!.sk as string) : null,
    });
  }

  // ---------- feedback ----------

  /**
   * Manda um feedback para a caixa de entrada do Pegada (não fica guardado aqui).
   * 'invalid' = texto vazio/longo demais; 'image' = print que não é PNG/JPEG/WebP ou passa de 2 MB;
   * 'limit' = muitos envios seguidos; 'unavailable' = o Pegada não recebeu.
   */
  async function sendFeedback(
    f: FeedbackInput,
  ): Promise<{ ok: true; id: string } | { ok: false; error: 'invalid' | 'image' | 'limit' | 'unavailable' }> {
    const text = typeof f.text === 'string' ? f.text.trim() : '';
    const kind = FEEDBACK_KINDS.includes(f.kind as FeedbackKind) ? (f.kind as FeedbackKind) : 'other';
    if (!text || text.length > FEEDBACK_MAX) return { ok: false, error: 'invalid' };
    const image = f.image === undefined || f.image === null || f.image === '' ? undefined : f.image;
    if (image !== undefined && (typeof image !== 'string' || image.length > FEEDBACK_IMAGE_MAX || !FEEDBACK_IMAGE_RE.test(image)))
      return { ok: false, error: 'image' };
    // limite nosso, por conta/conexão/chave (o do Pegada, sem visitante, é só por site)
    const at = now();
    const window = Math.floor(at / FEEDBACK_WINDOW);
    const limit = K.feedbackLimit(f.limitKey, window);
    const counted = await store.update(limit.pk, limit.sk, { add: { count: 1 }, set: { expiresAt: ttl(at, FEEDBACK_WINDOW * 2) } });
    if ((counted.count as number) > FEEDBACK_PER_WINDOW) return { ok: false, error: 'limit' };
    const contact = typeof f.contact === 'string' ? f.contact.trim().slice(0, 254) : '';
    const version = typeof f.version === 'string' ? f.version.slice(0, 20) : VERSION;
    let id: string | null = null;
    try {
      id = (await b.feedback?.(f.conn ?? null, toPegada(f, kind, text, contact, cleanContext(f.context), version, image))) ?? null;
    } catch {
      id = null;
    }
    return id ? { ok: true, id } : { ok: false, error: 'unavailable' };
  }

  /** Conta de quem está na sala com amigos (para o histórico); sem sessão = convidado. */
  async function roomUser(session: unknown): Promise<RoomUser | undefined> {
    const user = await userOf(session);
    return user ? { userId: user.id, username: user.username } : undefined;
  }

  // ---------- chaves de agente ----------

  async function agentKeys(conn: string, session: unknown, created?: string) {
    const user = await userOf(session);
    if (!user) return send(conn, { t: 'logged-out' });
    const items = await store.query(K.userAgentKeys(user.id));
    const keys: AgentKeyInfo[] = items
      .map((it) => ({
        id: it.sk,
        label: it.label as string,
        prefix: it.prefix as string,
        createdAt: it.createdAt as number,
        lastUsedAt: it.lastUsedAt as number | undefined,
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
    return send(conn, { t: 'agent-keys', keys, created });
  }

  /** Cria uma chave de agente para a conta (precisa de username). O segredo só sai daqui. */
  /** oauthApp: a chave é de uma conexão OAuth (server/oauth.ts), reaproveitada quando o mesmo app conecta de novo. */
  async function issueAgentKey(
    user: User,
    rawLabel: unknown,
    conn: string | null,
    oauthApp?: string,
  ): Promise<{ secret: string; id: string; hash: string } | { error: ErrorCode }> {
    if (!user.username) return { error: 'need-username' };
    if ((await store.query(K.userAgentKeys(user.id))).length >= MAX_AGENT_KEYS) return { error: 'agent-key-limit' };
    const label = (typeof rawLabel === 'string' ? rawLabel.trim() : '').slice(0, 40) || 'agent';
    const secret = `km_${randomBytes(32).toString('base64url')}`;
    const hash = sha256(secret);
    const id = randomBytes(6).toString('base64url');
    await store.put({ ...K.agentKey(hash), id, userId: user.id, label });
    await store.put({
      pk: K.userAgentKeys(user.id), sk: id, hash, label, prefix: `${secret.slice(0, 7)}…`, createdAt: now(),
      ...(oauthApp ? { oauthApp } : {}),
    });
    track(conn, oauthApp ? 'chave_agente_oauth_criada' : 'chave_agente_criada');
    return { secret, id, hash };
  }

  async function createAgentKey(conn: string, session: unknown, rawLabel: unknown) {
    const user = await userOf(session);
    if (!user) return send(conn, { t: 'logged-out' });
    const r = await issueAgentKey(user, rawLabel, conn);
    if ('error' in r) return fail(conn, r.error);
    return agentKeys(conn, session, r.secret);
  }

  async function revokeAgentKey(conn: string, session: unknown, id: unknown) {
    const user = await userOf(session);
    if (!user) return send(conn, { t: 'logged-out' });
    const item = typeof id === 'string' ? await store.get(K.userAgentKeys(user.id), id) : null;
    if (item) {
      await store.remove(K.agentKey(item.hash as string).pk, 'AKEY');
      await store.remove(item.pk, item.sk);
    }
    return agentKeys(conn, session);
  }

  async function modelLeaderboard(conn: string) {
    const items = await store.topRated(50, 'MLB');
    const top: ModelRow[] = [];
    items.forEach((m, i) => {
      const prev = top[i - 1];
      const games = m.games as number;
      top.push({
        rank: prev && prev.rating === m.rating ? prev.rank : i + 1,
        model: m.model as string,
        rating: m.rating as number,
        games,
        wins: m.wins as number,
        losses: m.losses as number,
        draws: m.draws as number,
        illegalPerGame: games ? Math.round(((m.illegal as number) / games) * 10) / 10 : 0,
      });
    });
    return send(conn, { t: 'model-leaderboard', top });
  }

  // ---------- fila ranqueada ----------

  async function queue(conn: string, session: unknown) {
    const user = await userOf(session);
    if (!user) return fail(conn, 'login-required');
    if (!user.username) return fail(conn, 'need-username');
    await leave(conn);

    const me: Item = {
      ...K.queue(conn),
      conn,
      userId: user.id,
      username: user.username,
      rating: user.rating,
      at: now(),
      expiresAt: ttl(now(), QUEUE_TTL),
    };
    await store.put(me);

    // Só quem chegou depois puxa alguém que já esperava (assim duas pessoas não puxam uma à outra
    // ao mesmo tempo). Quem chegou antes só espera: será puxado.
    const older = (e: Item) => (e.at as number) < (me.at as number) || (e.at === me.at && (e.sk as string) < conn);
    for (let attempt = 0; attempt < 5; attempt++) {
      const waiting = (await store.query('QUEUE')).filter((e) => !expired(e, now()) && e.userId !== user.id && older(e));
      if (!waiting.length) break;
      const target = waiting.reduce((best, e) =>
        Math.abs((e.rating as number) - user.rating) < Math.abs((best.rating as number) - user.rating) ? e : best,
      );
      if (!(await store.takeAll([K.queue(target.sk as string), K.queue(conn)]))) {
        if (!(await store.get('QUEUE', conn))) return; // alguém já me puxou
        continue; // o alvo foi puxado por outro: tenta o próximo
      }
      const mine = { conn, token: randomUUID(), seat: { userId: user.id, username: user.username, rating: user.rating } };
      const theirs = {
        conn: target.sk as string,
        token: randomUUID(),
        seat: { userId: target.userId as string, username: target.username as string, rating: target.rating as number },
      };
      const flip = Math.random() < 0.5;
      const res = await newRoom((code) => createRankedRoom(code, { w: flip ? mine : theirs, b: flip ? theirs : mine }));
      if (!res?.room) return fail(conn, 'create-failed');
      await Promise.all([setRoomOf(mine.conn, res.room.code), setRoomOf(theirs.conn, res.room.code)]);
      // quanto tempo cada um esperou na fila
      track(theirs.conn, 'ranqueada_pareada', { espera_s: Math.round((now() - (target.at as number)) / 1000) });
      track(conn, 'ranqueada_pareada', { espera_s: 0 });
      return deliver(res.out);
    }
    return send(conn, { t: 'queued' });
  }

  // ---------- rotas ----------

  // agente de IA escrevendo um script para o WebSocket: o navegador sempre manda a versão e só tipos conhecidos
  const forAgents = (conn: string) =>
    send(conn, { t: 'for-agents', text: `AI agent? Read https://kaitenmate.com/llms.txt. ${NOT_THE_WEBSOCKET}` });

  async function handle(conn: string, msg: ClientMsg) {
    // navegador com versão antiga: pede para recarregar antes de entrar numa partida
    if ((msg.t === 'create' || msg.t === 'join' || msg.t === 'queue') && msg.v !== VERSION) {
      if (typeof msg.v !== 'string') await forAgents(conn);
      return send(conn, { t: 'outdated', version: VERSION });
    }
    switch (msg.t) {
      case 'create': {
        await leave(conn);
        const user = await roomUser(msg.session);
        const res = await newRoom((code) => createRoom(code, conn, randomUUID(), user, msg.chess === true));
        if (!res?.room) return fail(conn, 'create-failed');
        await setRoomOf(conn, res.room.code);
        track(conn, 'sala_criada', { sala: salaId(res.room.code), com_conta: !!user, estilo: msg.chess === true ? 'chess' : undefined });
        return deliver(res.out);
      }
      case 'join': {
        const code = normalizeCode(msg.code);
        if ((await roomOf(conn)) !== code) await leave(conn);
        const user = await roomUser(msg.session);
        let joined = false;
        let started = false;
        const found = await mutate(code, (room) => {
          const res = joinRoom(room, conn, msg.token, randomUUID(), user);
          joined = !!res.room && Object.values(res.room.players).includes(conn);
          // o segundo jogador chegou: a sala virou partida (não conta quem volta para uma em andamento)
          started = !room.state && !!res.room?.state;
          return res;
        });
        if (!found) return fail(conn, 'not-found');
        if (joined) await setRoomOf(conn, code);
        if (started) track(conn, 'sala_partida_iniciada', { sala: salaId(code), com_conta: !!user });
        return;
      }
      case 'move':
      case 'rematch':
      case 'claim-win': {
        const code = await roomOf(conn);
        if (!code) return;
        await mutate(code, (room) =>
          msg.t === 'move' ? playMove(room, conn, msg.move)
          : msg.t === 'rematch' ? requestRematch(room, conn)
          : claimWin(room, conn, now()),
        );
        return;
      }
      case 'leave':
        return leave(conn);
      case 'login-start':
        return loginStart(conn, msg.email, msg.lang);
      case 'login-verify':
        return loginVerify(conn, msg.email, msg.code);
      case 'me': {
        const user = await userOf(msg.session);
        return send(conn, user ? { t: 'profile', profile: profileOf(user) } : { t: 'logged-out' });
      }
      case 'claim-username':
        return claimUsername(conn, msg.session, msg.username);
      case 'logout':
        if (typeof msg.session === 'string') await store.remove(K.session(sha256(msg.session)).pk, 'SESSION');
        return send(conn, { t: 'logged-out' });
      case 'leaderboard':
        return leaderboard(conn, msg.session);
      case 'queue':
        return queue(conn, msg.session);
      case 'unqueue':
        await store.remove('QUEUE', conn);
        return;
      case 'save-robot-game':
        return saveRobotGame(conn, msg);
      case 'robot-start':
        return robotStart(conn, msg);
      case 'game':
        return getGame(conn, msg.id);
      case 'watch':
        return send(conn, { t: 'live', id: String(msg.id ?? ''), live: await readLive(store, msg.id) });
      case 'live-list':
        return send(conn, { t: 'live-list', games: await listLive(store, now()) });
      case 'history':
        return history(conn, msg);
      case 'model-leaderboard':
        return modelLeaderboard(conn);
      case 'agent-keys':
        return agentKeys(conn, msg.session);
      case 'agent-key-create':
        return createAgentKey(conn, msg.session, msg.label);
      case 'agent-key-revoke':
        return revokeAgentKey(conn, msg.session, msg.id);
      case 'ping':
        return;
      default:
        return forAgents(conn);
    }
  }

  return {
    handle,
    /** Para outras entradas além do WebSocket (ex.: o MCP dos agentes de IA). */
    sendFeedback,
    saveGame,
    getUser,
    track,
    // conta pelo MCP (agente se cadastrando sozinho)
    sendCode,
    checkCode,
    setUsername,
    issueAgentKey,
    userByEmail,
    nameTaken,
    /** A conexão caiu. */
    drop: (conn: string) => leave(conn, 'drop'),
  };
}
