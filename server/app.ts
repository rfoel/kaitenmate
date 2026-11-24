// Lógica do servidor online, igual no Node local (server/index.ts) e na Lambda (server/socket.ts).
// Cada um entrega um Store (memória ou DynamoDB), um Mailer e um jeito de mandar mensagens.
//
// Tudo fica num armazenamento chave/valor no formato da tabela do DynamoDB (single-table, pk/sk):
//   sala        ROOM#<código>       ROOM      room (JSON), version, expiresAt
//   conexão     CONN#<conexão>      CONN      code (sala atual), expiresAt
//   usuário     USER#<id>           USER      email, username, rating, games, wins, losses, draws, lb?
//   email       EMAIL#<email>       EMAIL     userId (um usuário por email)
//   username    NAME#<minúsculo>    NAME      userId (username único)
//   login       LOGIN#<email>       LOGIN     codeHash, attempts, sentAt, expiresAt (código de 10 min)
//   sessão      SESSION#<hash>      SESSION   userId, expiresAt (o token em si fica só no navegador)
//   fila        QUEUE               <conexão> userId, username, rating, at, expiresAt
// Usuários com lb = "LB" (já jogaram ranqueada) entram no índice Leaderboard (lb + rating).
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { ClientMsg, ErrorCode, LeaderRow, Profile, ServerMsg } from '../src/net/protocol';
import { VERSION } from '../src/version';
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
  RankedEnd,
  requestRematch,
  Result,
  Room,
} from '../src/net/rooms';
import { eloDelta, kFactor, START_RATING, validUsername } from '../src/net/rating';
import type { Color } from '../src/engine/game';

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
  /** Apaga todos de uma vez, só se todos existirem (senão não apaga nenhum). */
  takeAll(keys: { pk: string; sk: string }[]): Promise<boolean>;
  /** Ranking: maiores notas (lb = "LB"). */
  topRated(limit: number): Promise<Item[]>;
  /** Quantos no ranking têm nota maior que essa. */
  countAbove(rating: number): Promise<number>;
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
}

// ---------- chaves ----------

const K = {
  room: (code: string) => ({ pk: `ROOM#${code}`, sk: 'ROOM' }),
  conn: (conn: string) => ({ pk: `CONN#${conn}`, sk: 'CONN' }),
  user: (id: string) => ({ pk: `USER#${id}`, sk: 'USER' }),
  email: (email: string) => ({ pk: `EMAIL#${email}`, sk: 'EMAIL' }),
  name: (name: string) => ({ pk: `NAME#${name.toLowerCase()}`, sk: 'NAME' }),
  login: (email: string) => ({ pk: `LOGIN#${email}`, sk: 'LOGIN' }),
  session: (hash: string) => ({ pk: `SESSION#${hash}`, sk: 'SESSION' }),
  queue: (conn: string) => ({ pk: 'QUEUE', sk: conn }),
};

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const ROOM_TTL = DAY;
const CODE_TTL = 10 * MIN;
const RESEND_AFTER = 30_000;
const MAX_ATTEMPTS = 5;
const SESSION_TTL = 180 * DAY;
const QUEUE_TTL = 30 * MIN;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** expiresAt em segundos (é o que o TTL do DynamoDB usa). */
const ttl = (now: number, ms: number) => Math.floor((now + ms) / 1000);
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

const profileOf = (u: User): Profile => ({
  email: u.email,
  username: u.username ?? null,
  rating: u.rating,
  games: u.games,
  wins: u.wins,
  losses: u.losses,
  draws: u.draws,
});

export function createApp(b: Backend) {
  const { store, deliver } = b;
  const now = b.now ?? Date.now;
  const send = (conn: string, msg: ServerMsg) => deliver([{ to: conn, msg }]);
  const fail = (conn: string, code: ErrorCode) => send(conn, { t: 'error', code });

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
      if (res.ended) await applyRating(res.ended, res.room);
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

  async function loginStart(conn: string, rawEmail: unknown, lang: unknown) {
    const email = normEmail(rawEmail);
    if (!EMAIL_RE.test(email) || email.length > 254) return fail(conn, 'bad-email');
    const key = K.login(email);
    const prev = await store.get(key.pk, key.sk);
    if (!expired(prev, now()) && now() - (prev!.sentAt as number) < RESEND_AFTER) return fail(conn, 'wait-to-resend');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await store.put({ ...key, codeHash: sha256(`${email}:${code}`), attempts: 0, sentAt: now(), expiresAt: ttl(now(), CODE_TTL) });
    try {
      await b.mailer.sendLoginCode(email, code, lang === 'pt' ? 'pt' : 'en');
    } catch (e) {
      console.error('falha ao mandar email', e);
      await store.remove(key.pk, key.sk);
      return fail(conn, 'email-failed');
    }
    return send(conn, { t: 'login-sent', email, devCode: b.devCodes ? code : undefined });
  }

  async function loginVerify(conn: string, rawEmail: unknown, rawCode: unknown) {
    const email = normEmail(rawEmail);
    const code = String(rawCode ?? '').replace(/\D/g, '');
    const key = K.login(email);
    const item = await store.get(key.pk, key.sk);
    if (expired(item, now())) return fail(conn, 'code-expired');
    if ((item!.attempts as number) >= MAX_ATTEMPTS) return fail(conn, 'too-many-attempts');
    if (item!.codeHash !== sha256(`${email}:${code}`)) {
      await store.update(key.pk, key.sk, { add: { attempts: 1 } });
      return fail(conn, 'bad-code');
    }
    await store.remove(key.pk, key.sk);

    // acha a conta pelo email, ou cria uma nova
    let user: User | null = null;
    const link = await store.get(K.email(email).pk, 'EMAIL');
    if (link) user = await getUser(link.userId as string);
    if (!user) {
      const id = randomUUID();
      if (await store.put({ ...K.email(email), userId: id }, { absent: true })) {
        user = { ...K.user(id), id, email, username: null, rating: START_RATING, games: 0, wins: 0, losses: 0, draws: 0, createdAt: now() };
        await store.put(user);
      } else {
        // outra aba criou a conta ao mesmo tempo
        user = await getUser((await store.get(K.email(email).pk, 'EMAIL'))!.userId as string);
      }
    }
    const session = randomBytes(32).toString('base64url');
    await store.put({ ...K.session(sha256(session)), userId: user!.id, expiresAt: ttl(now(), SESSION_TTL) });
    return send(conn, { t: 'login-ok', session, profile: profileOf(user!) });
  }

  async function claimUsername(conn: string, session: unknown, name: unknown) {
    const user = await userOf(session);
    if (!user) return send(conn, { t: 'logged-out' });
    if (user.username) return send(conn, { t: 'profile', profile: profileOf(user) }); // já escolheu (é para sempre)
    if (!validUsername(name)) return fail(conn, 'name-invalid');
    if (!(await store.put({ ...K.name(name), userId: user.id }, { absent: true }))) return fail(conn, 'name-taken');
    const next = (await store.update(user.pk, user.sk, { set: { username: name } })) as User;
    return send(conn, { t: 'profile', profile: profileOf(next) });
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
  async function applyRating(end: RankedEnd, room: Room | null) {
    const [w, bl] = await Promise.all([getUser(end.seats.w.userId), getUser(end.seats.b.userId)]);
    if (!w || !bl) return;
    const scoreW = end.winner === 'w' ? 1 : end.winner === 'draw' ? 0.5 : 0;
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
      return deliver(res.out);
    }
    return send(conn, { t: 'queued' });
  }

  // ---------- rotas ----------

  async function handle(conn: string, msg: ClientMsg) {
    // navegador com versão antiga: pede para recarregar antes de entrar numa partida
    if ((msg.t === 'create' || msg.t === 'join' || msg.t === 'queue') && msg.v !== VERSION) {
      return send(conn, { t: 'outdated', version: VERSION });
    }
    switch (msg.t) {
      case 'create': {
        await leave(conn);
        const res = await newRoom((code) => createRoom(code, conn, randomUUID()));
        if (!res?.room) return fail(conn, 'create-failed');
        await setRoomOf(conn, res.room.code);
        return deliver(res.out);
      }
      case 'join': {
        const code = normalizeCode(msg.code);
        if ((await roomOf(conn)) !== code) await leave(conn);
        let joined = false;
        const found = await mutate(code, (room) => {
          const res = joinRoom(room, conn, msg.token, randomUUID());
          joined = !!res.room && Object.values(res.room.players).includes(conn);
          return res;
        });
        if (!found) return fail(conn, 'not-found');
        if (joined) await setRoomOf(conn, code);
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
      case 'ping':
        return;
    }
  }

  return {
    handle,
    /** A conexão caiu. */
    drop: (conn: string) => leave(conn, 'drop'),
  };
}
