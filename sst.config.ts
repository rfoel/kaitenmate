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
        // conta pessoal (perfil "default"), São Paulo; no GitHub Actions as credenciais vêm do OIDC
        aws: { region: 'sa-east-1', profile: process.env.GITHUB_ACTIONS ? undefined : 'default' },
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
      // Teto de vazão contra abuso (o pico real é ~1 leitura e ~1 escrita por segundo): passou, a chamada falha em vez de cobrar
      transform: {
        table: (args) => {
          args.onDemandThroughput = { maxReadRequestUnits: 500, maxWriteRequestUnits: 200 };
        },
      },
    });

    // o domínio é verificado no SES uma vez (produção); outros stages reaproveitam a mesma identidade
    const email = isProd ? new sst.aws.Email('Email', { sender: DOMAIN }) : sst.aws.Email.get('Email', DOMAIN);

    // chave de servidor do Pegada (analytics): `pnpm exec sst secret set PegadaKey <chave> --stage production`
    // vazio (padrão) = eventos do servidor desligados
    const pegadaKey = new sst.Secret('PegadaKey', '');

    const socket = new sst.aws.ApiGatewayWebSocket('Socket', {
      domain: isProd ? `ws.${DOMAIN}` : undefined,
      // Limite de mensagens para todos os jogadores juntos, contra abuso: o pico real é bem menos de 1 por segundo
      transform: {
        stage: (args) => {
          args.defaultRouteSettings = { throttlingRateLimit: 50, throttlingBurstLimit: 100 };
        },
      },
    });
    // no fim de uma partida valendo nota contra o robô, o servidor refaz as jogadas dele (o difícil pesa):
    // 1 vCPU inteira (1769 MB) e folga no tempo
    const handler = {
      handler: 'server/socket.handler',
      runtime: 'nodejs22.x' as const,
      memory: '1769 MB' as const,
      timeout: '30 seconds' as const,
      // No máximo 30 execuções ao mesmo tempo por rota (o pico real é 2): segura o custo se alguém martelar o socket
      concurrency: { reserved: 30 },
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
      // CORS respondido pelo API Gateway. Não dá para deixar só com a função: "cors: false" no SST vira uma
      // configuração vazia, e aí o API Gateway responde o preflight sozinho, sem cabeçalho nenhum, e o navegador
      // barra. Com CORS configurado, ele ignora o CORS que a função devolve.
      cors: {
        allowOrigins: ['*'],
        allowMethods: ['GET', 'POST'],
        allowHeaders: ['authorization', 'content-type', 'mcp-protocol-version', 'mcp-session-id'],
        exposeHeaders: ['www-authenticate', 'mcp-session-id'],
        maxAge: '1 day',
      },
      // Limite de requisições para todos os agentes juntos (não por IP), contra abuso. O pico real foi 570 num
      // minuto (~10 por segundo), então a folga é maior que a dos outros projetos
      transform: {
        stage: (args) => {
          args.defaultRouteSettings = { throttlingRateLimit: 100, throttlingBurstLimit: 200 };
        },
      },
    });
    api.route('$default', {
      handler: 'server/api.handler',
      runtime: 'nodejs22.x',
      memory: '1769 MB',
      timeout: '30 seconds',
      // No máximo 100 execuções ao mesmo tempo (o pico real é 21): segura o custo se alguém martelar a API
      concurrency: { reserved: 100 },
      link: [table, email, pegadaKey],
    });

    const siteUrl = isProd ? `https://${DOMAIN}` : '';
    const site = new sst.aws.StaticSite('Web', {
      build: { command: 'pnpm build:web', output: 'dist' },
      domain: isProd ? { name: DOMAIN, redirects: [`www.${DOMAIN}`] } : undefined,
      environment: {
        // o navegador conecta direto no WebSocket da AWS
        VITE_WS_URL: socket.url.apply((u) => u.replace(/^https:/, 'wss:').replace(/\/$/, '')),
        SITE_URL: siteUrl,
      },
    });

    // O Release (.github/workflows/release.yml) faz o deploy de produção com este papel depois de lançar
    // a versão. O SST cria e muda todo tipo de recurso (papéis do IAM inclusive), então ele tem
    // AdministratorAccess; quem protege é a confiança: só jobs no environment "production" do repositório.
    // O provedor OIDC do GitHub já existe na conta (criado pelo saci.cc), então só é procurado.
    let deployRole: aws.iam.Role | undefined;
    if (isProd) {
      const github = aws.iam.getOpenIdConnectProviderOutput({ url: 'https://token.actions.githubusercontent.com' });
      deployRole = new aws.iam.Role('DeployRole', {
        description: 'Kaitenmate production deploys (GitHub Actions, rfoel/kaitenmate, production environment)',
        maxSessionDuration: 3600,
        assumeRolePolicy: github.arn.apply((arn) =>
          JSON.stringify({
            Version: '2012-10-17',
            Statement: [
              {
                Effect: 'Allow',
                Principal: { Federated: arn },
                Action: 'sts:AssumeRoleWithWebIdentity',
                Condition: {
                  StringEquals: {
                    'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
                    // sujeito imutável do GitHub (dono e repositório com os ids numéricos); com
                    // environment, o sujeito leva o environment e não a branch
                    'token.actions.githubusercontent.com:sub': 'repo:rfoel@19496473/kaitenmate@1470697345:environment:production',
                  },
                },
              },
            ],
          }),
        ),
      });
      new aws.iam.RolePolicyAttachment('DeployAdmin', {
        role: deployRole.name,
        policyArn: 'arn:aws:iam::aws:policy/AdministratorAccess',
      });
    }

    return { site: site.url, socket: socket.url, api: api.url, deployRole: deployRole?.arn };
  },
});
