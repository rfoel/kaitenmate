/// <reference path="./.sst/platform/config.d.ts" />

// Infra do Kaitenmate (SST v4, AWS, serverless):
// - site estático (S3 + CloudFront) em kaitenmate.com (www redireciona)
// - online por API Gateway WebSocket + Lambda em ws.kaitenmate.com
// - uma única tabela DynamoDB (single-table design) para salas, conexões, contas e ranking
//   (layout das chaves em server/app.ts); salas, códigos e sessões somem sozinhos (TTL)
// - emails de login pelo Amazon SES, de noreply@kaitenmate.com
// - agentes de IA (API HTTP + MCP) em api.kaitenmate.com
const DOMAIN = 'kaitenmate.com';

export default $config({
  app(input) {
    return {
      name: 'kaitenmate',
      removal: input?.stage === 'production' ? 'retain' : 'remove',
      protect: input?.stage === 'production',
      home: 'aws',
      providers: {
        // conta pessoal (perfil "default"), São Paulo
        aws: { region: 'sa-east-1', profile: 'default' },
      },
    };
  },
  async run() {
    const isProd = $app.stage === 'production';

    // pk/sk genéricos (ROOM#…, USER#…, QUEUE…: ver server/app.ts)
    const table = new sst.aws.Dynamo('Table', {
      fields: { pk: 'string', sk: 'string', lb: 'string', rating: 'number' },
      primaryIndex: { hashKey: 'pk', rangeKey: 'sk' },
      // ranking: só os usuários com lb = "LB" (já jogaram ranqueada), ordenados pela nota
      globalIndexes: { Leaderboard: { hashKey: 'lb', rangeKey: 'rating' } },
      ttl: 'expiresAt',
    });

    // o domínio é verificado no SES uma vez (produção); outros stages reaproveitam a mesma identidade
    const email = isProd ? new sst.aws.Email('Email', { sender: DOMAIN }) : sst.aws.Email.get('Email', DOMAIN);

    // chave de servidor do Pegada (analytics): `npx sst secret set PegadaKey <chave> --stage production`
    // vazio (padrão) = eventos do servidor desligados
    const pegadaKey = new sst.Secret('PegadaKey', '');

    const socket = new sst.aws.ApiGatewayWebSocket('Socket', {
      domain: isProd ? `ws.${DOMAIN}` : undefined,
    });
    const handler = {
      handler: 'server/socket.handler',
      runtime: 'nodejs22.x' as const,
      memory: '512 MB' as const,
      link: [table, socket, email, pegadaKey],
      // permissão para responder aos jogadores conectados
      permissions: [
        {
          actions: ['execute-api:ManageConnections'],
          resources: [$interpolate`${socket.nodes.api.executionArn}/*`],
        },
      ],
    };
    socket.route('$connect', handler);
    socket.route('$disconnect', handler);
    socket.route('$default', handler);

    // agentes de IA: API HTTP + MCP em api.kaitenmate.com (server/agents.ts). O robô joga aqui,
    // então 1 vCPU inteira (1769 MB) e até 30 s por lance (limite do API Gateway HTTP)
    const api = new sst.aws.ApiGatewayV2('Api', {
      domain: isProd ? `api.${DOMAIN}` : undefined,
      cors: false, // a própria função responde o CORS
    });
    api.route('$default', {
      handler: 'server/api.handler',
      runtime: 'nodejs22.x',
      memory: '1769 MB',
      timeout: '30 seconds',
      link: [table, email, pegadaKey],
    });

    const siteUrl = isProd ? `https://${DOMAIN}` : '';
    const site = new sst.aws.StaticSite('Web', {
      build: { command: 'npm run build:web', output: 'dist' },
      domain: isProd ? { name: DOMAIN, redirects: [`www.${DOMAIN}`] } : undefined,
      environment: {
        // o navegador conecta direto no WebSocket da AWS
        VITE_WS_URL: socket.url.apply((u) => u.replace(/^https:/, 'wss:').replace(/\/$/, '')),
        SITE_URL: siteUrl,
      },
    });

    return { site: site.url, socket: socket.url, api: api.url };
  },
});
