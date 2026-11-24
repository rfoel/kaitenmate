// Lambda do modo online (API Gateway WebSocket). Mesma lógica do servidor local
// (src/net/rooms.ts), mas as salas ficam no DynamoDB em vez da memória.
//
// Single-table design (uma tabela, chaves pk/sk):
//   sala      pk = ROOM#<código>    sk = ROOM   room (JSON), version, expiresAt
//   conexão   pk = CONN#<conexão>   sk = CONN   code, expiresAt
import type { APIGatewayProxyWebsocketEventV2 } from 'aws-lambda';
import { Resource } from 'sst';
import { DynamoDBClient, ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, DeleteCommand, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import {
  ApiGatewayManagementApiClient,
  GoneException,
  PostToConnectionCommand,
} from '@aws-sdk/client-apigatewaymanagementapi';
import type { ClientMsg, ServerMsg } from '../src/net/protocol';
import { VERSION } from '../src/version';
import { randomUUID } from 'node:crypto';
import {
  createRoom,
  disconnect,
  joinRoom,
  leaveRoom,
  normalizeCode,
  Outgoing,
  playMove,
  randomCode,
  requestRematch,
  Result,
  Room,
} from '../src/net/rooms';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const api = new ApiGatewayManagementApiClient({ endpoint: Resource.Socket.managementEndpoint });

const TABLE = Resource.Table.name;
const roomKey = (code: string) => ({ pk: `ROOM#${code}`, sk: 'ROOM' });
const connKey = (conn: string) => ({ pk: `CONN#${conn}`, sk: 'CONN' });
/** Salas e conexões somem sozinhas 1 dia depois da última atividade. */
const expiresAt = () => Math.floor(Date.now() / 1000) + 24 * 3600;

// ---------- mensagens ----------

async function deliver(out: Outgoing[]) {
  await Promise.all(
    out.map(async ({ to, msg }) => {
      try {
        await api.send(new PostToConnectionCommand({ ConnectionId: to, Data: JSON.stringify(msg) }));
      } catch (e) {
        if (!(e instanceof GoneException)) throw e; // jogador já desconectou
      }
    }),
  );
}

// ---------- salas (com controle de versão para dois jogadores ao mesmo tempo) ----------

async function getRoom(code: string): Promise<{ room: Room; version: number } | null> {
  const r = await db.send(new GetCommand({ TableName: TABLE, Key: roomKey(code), ConsistentRead: true }));
  if (!r.Item) return null;
  return { room: JSON.parse(r.Item.room as string) as Room, version: r.Item.version as number };
}

/** Grava a sala só se ninguém mexeu nela desde a leitura (version). */
async function saveRoom(code: string, room: Room | null, version: number) {
  if (room === null) {
    await db.send(new DeleteCommand({
      TableName: TABLE,
      Key: roomKey(code),
      ConditionExpression: 'version = :v',
      ExpressionAttributeValues: { ':v': version },
    }));
    return;
  }
  await db.send(new PutCommand({
    TableName: TABLE,
    Item: { ...roomKey(code), room: JSON.stringify(room), version: version + 1, expiresAt: expiresAt() },
    ConditionExpression: version === 0 ? 'attribute_not_exists(pk)' : 'version = :v',
    ExpressionAttributeValues: version === 0 ? undefined : { ':v': version },
  }));
}

/** Lê, aplica a regra e grava; se outro jogador gravou no meio, tenta de novo. */
async function mutate(code: string, fn: (room: Room) => Result): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await getRoom(code);
    if (!cur) return false;
    const res = fn(cur.room);
    if (res.room === cur.room && res.out.length) {
      await deliver(res.out); // nada mudou na sala (ex.: erro só para quem enviou)
      return true;
    }
    try {
      await saveRoom(code, res.room, cur.version);
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) continue;
      throw e;
    }
    await deliver(res.out);
    return true;
  }
  throw new Error(`sala ${code}: muitas escritas simultâneas`);
}

// ---------- conexão → sala ----------

async function roomOf(conn: string): Promise<string | null> {
  const r = await db.send(new GetCommand({ TableName: TABLE, Key: connKey(conn) }));
  return (r.Item?.code as string) ?? null;
}

const setRoomOf = (conn: string, code: string) =>
  db.send(new PutCommand({ TableName: TABLE, Item: { ...connKey(conn), code, expiresAt: expiresAt() } }));

const clearRoomOf = (conn: string) => db.send(new DeleteCommand({ TableName: TABLE, Key: connKey(conn) }));

/** Sair de verdade (libera o lugar) ou só cair (lugar continua reservado para voltar). */
async function leave(conn: string, how: 'leave' | 'drop' = 'leave') {
  const code = await roomOf(conn);
  if (!code) return;
  await clearRoomOf(conn);
  await mutate(code, (room) => (how === 'leave' ? leaveRoom(room, conn) : disconnect(room, conn)));
}

// ---------- rotas ----------

async function handle(conn: string, msg: ClientMsg) {
  const reply = (m: ServerMsg) => deliver([{ to: conn, msg: m }]);
  // navegador com versão antiga: pede para recarregar antes de entrar/criar sala
  if ((msg.t === 'create' || msg.t === 'join') && msg.v !== VERSION) return reply({ t: 'outdated', version: VERSION });
  switch (msg.t) {
    case 'create': {
      await leave(conn);
      for (let attempt = 0; attempt < 10; attempt++) {
        const code = randomCode();
        const res = createRoom(code, conn, randomUUID());
        try {
          await saveRoom(code, res.room, 0); // falha se o código já existe
        } catch (e) {
          if (e instanceof ConditionalCheckFailedException) continue;
          throw e;
        }
        await setRoomOf(conn, code);
        await deliver(res.out);
        return;
      }
      return reply({ t: 'error', message: 'Não consegui criar a sala, tente de novo.' });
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
      if (!found) return reply({ t: 'error', message: 'Sala não encontrada.' });
      if (joined) await setRoomOf(conn, code);
      return;
    }
    case 'move':
    case 'rematch': {
      const code = await roomOf(conn);
      if (!code) return;
      await mutate(code, (room) => (msg.t === 'move' ? playMove(room, conn, msg.move) : requestRematch(room, conn)));
      return;
    }
    case 'leave':
      return leave(conn);
    case 'ping':
      return;
  }
}

export async function handler(event: APIGatewayProxyWebsocketEventV2) {
  const conn = event.requestContext.connectionId;
  switch (event.requestContext.routeKey) {
    case '$connect':
      break;
    case '$disconnect':
      await leave(conn, 'drop');
      break;
    default: {
      let msg: ClientMsg;
      try {
        msg = JSON.parse(event.body ?? '');
      } catch {
        break;
      }
      await handle(conn, msg);
    }
  }
  return { statusCode: 200 };
}
