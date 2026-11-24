/// <reference path="./.sst/platform/config.d.ts" />

// Infra do Kaitenmate (SST v4, AWS, serverless):
// - site estático (S3 + CloudFront) em kaitenmate.com (www redireciona)
// - online por API Gateway WebSocket + Lambda em ws.kaitenmate.com
// - uma única tabela DynamoDB (single-table design) para salas e conexões,
//   que somem sozinhas após 1 dia sem uso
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

    // pk/sk genéricos: ROOM#<código>/ROOM e CONN#<conexão>/CONN (ver server/socket.ts)
    const table = new sst.aws.Dynamo('Table', {
      fields: { pk: 'string', sk: 'string' },
      primaryIndex: { hashKey: 'pk', rangeKey: 'sk' },
      ttl: 'expiresAt',
    });

    const socket = new sst.aws.ApiGatewayWebSocket('Socket', {
      domain: isProd ? `ws.${DOMAIN}` : undefined,
    });
    const handler = {
      handler: 'server/socket.handler',
      runtime: 'nodejs22.x' as const,
      memory: '512 MB' as const,
      link: [table, socket],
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

    return { site: site.url, socket: socket.url };
  },
});
