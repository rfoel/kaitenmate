// Lambda do modo online (API Gateway WebSocket). A lógica fica em server/app.ts (a mesma do
// servidor Node local); aqui só ligamos o DynamoDB, o SES e o envio de mensagens.
import type { APIGatewayProxyWebsocketEventV2 } from 'aws-lambda';
import { Resource } from 'sst';
import {
  ApiGatewayManagementApiClient,
  GoneException,
  PostToConnectionCommand,
} from '@aws-sdk/client-apigatewaymanagementapi';
import type { ClientMsg } from '../src/net/protocol';
import type { Outgoing } from '../src/net/rooms';
import { createApp } from './app';
import { DynamoStore } from './dynamo-store';
import { sesMailer } from './email';
import { PegadaFeedback, Props, sendEvent, sendFeedback, Visitor } from './pegada';

const api = new ApiGatewayManagementApiClient({ endpoint: Resource.Socket.managementEndpoint });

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

// ---------- analytics (Pegada) ----------
// Secret PegadaKey vazio = desligado (nada é enviado e o IP não é guardado).
const pegadaKey = Resource.PegadaKey.value;
const store = new DynamoStore(Resource.Table.name);
const visitKey = (conn: string) => ({ pk: `VISIT#${conn}`, sk: 'VISIT' });
// a conexão WebSocket dura no máximo 2 h no API Gateway
const VISIT_TTL_S = 3 * 60 * 60;
/** Envios desta requisição: aguardados no fim, depois de responder aos jogadores. */
const pending: Promise<unknown>[] = [];

async function visitorOf(conn: string | null): Promise<Visitor | null> {
  const visit = conn ? await store.get(visitKey(conn).pk, 'VISIT') : null;
  return visit ? { ip: visit.ip as string, userAgent: visit.ua as string } : null;
}

function track(conn: string | null, name: string, props: Props = {}) {
  if (!pegadaKey) return;
  pending.push((async () => sendEvent(pegadaKey, name, props, await visitorOf(conn)))().catch(() => {}));
}

/** O feedback só existe no Pegada: aguarda a entrega para responder ao jogador (sem chave, indisponível). */
async function feedback(conn: string | null, f: PegadaFeedback): Promise<string | null> {
  if (!pegadaKey) return null;
  return sendFeedback(pegadaKey, f, await visitorOf(conn).catch(() => null));
}

async function flush() {
  await Promise.allSettled(pending.splice(0));
}

// sender é o domínio verificado no SES (ver sst.config.ts)
const app = createApp({
  store,
  mailer: sesMailer(`Kaitenmate <noreply@${Resource.Email.sender}>`),
  deliver,
  track,
  feedback,
});

export async function handler(event: APIGatewayProxyWebsocketEventV2) {
  const conn = event.requestContext.connectionId;
  switch (event.requestContext.routeKey) {
    case '$connect': {
      if (!pegadaKey) break;
      // IP e navegador do jogador, só para ligar os eventos à visita dele no site
      const id = (event.requestContext as { identity?: { sourceIp?: string; userAgent?: string } }).identity;
      if (id?.sourceIp) {
        await store
          .put({ ...visitKey(conn), ip: id.sourceIp, ua: id.userAgent ?? '', expiresAt: Math.floor(Date.now() / 1000) + VISIT_TTL_S })
          .catch(() => {});
      }
      break;
    }
    case '$disconnect':
      try {
        await app.drop(conn);
      } finally {
        await flush();
        if (pegadaKey) await store.remove(visitKey(conn).pk, 'VISIT').catch(() => {});
      }
      break;
    default: {
      let msg: ClientMsg;
      try {
        msg = JSON.parse(event.body ?? '');
      } catch {
        break;
      }
      try {
        await app.handle(conn, msg);
      } finally {
        await flush();
      }
    }
  }
  return { statusCode: 200 };
}
