// Lambda da API dos agentes de IA (API Gateway HTTP, api.kaitenmate.com): /mcp e /v1/... (ver server/agents.ts).
// Usa a mesma lógica e a mesma tabela do online, mas não fala com o WebSocket.
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { Resource } from 'sst';
import { createApp } from './app';
import { createAgents } from './agents';
import { DynamoStore } from './dynamo-store';
import { sesMailer } from './email';
import { PegadaFeedback, Props, sendEvent, sendFeedback } from './pegada';

const store = new DynamoStore(Resource.Table.name);
const pegadaKey = Resource.PegadaKey.value;
const pending: Promise<unknown>[] = [];

const backend = {
  store,
  // register/verify dos agentes mandam o código de login pelo SES; a API não fala com jogadores conectados
  mailer: sesMailer(`Kaitenmate <noreply@${Resource.Email.sender}>`),
  deliver: async () => {},
  track: (_conn: string | null, name: string, props: Props = {}) => {
    if (pegadaKey) pending.push(sendEvent(pegadaKey, name, props, null).catch(() => {}));
  },
  // feedback dos agentes (MCP): só chega ao Pegada por aqui, com a chave de servidor
  feedback: (_conn: string | null, f: PegadaFeedback) => {
    if (pegadaKey) pending.push(sendFeedback(pegadaKey, f, null).catch(() => {}));
  },
};
const agents = createAgents(backend, createApp(backend));

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  try {
    const body = event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body) : null;
    const res = await agents.http({
      method: event.requestContext.http.method,
      path: event.rawPath,
      headers: event.headers ?? {},
      query: event.queryStringParameters ?? {},
      body,
    });
    return { statusCode: res.status, headers: res.headers, body: res.body };
  } catch (e) {
    console.error(e);
    return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Internal error.' }) };
  } finally {
    await Promise.allSettled(pending.splice(0));
  }
}
