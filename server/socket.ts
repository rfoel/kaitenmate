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

// sender é o domínio verificado no SES (ver sst.config.ts)
const app = createApp({
  store: new DynamoStore(Resource.Table.name),
  mailer: sesMailer(`Kaitenmate <noreply@${Resource.Email.sender}>`),
  deliver,
});

export async function handler(event: APIGatewayProxyWebsocketEventV2) {
  const conn = event.requestContext.connectionId;
  switch (event.requestContext.routeKey) {
    case '$connect':
      break;
    case '$disconnect':
      await app.drop(conn);
      break;
    default: {
      let msg: ClientMsg;
      try {
        msg = JSON.parse(event.body ?? '');
      } catch {
        break;
      }
      await app.handle(conn, msg);
    }
  }
  return { statusCode: 200 };
}
