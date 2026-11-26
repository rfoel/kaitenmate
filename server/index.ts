// Servidor online do Kaitenmate.
// - WebSocket em /ws: salas, contas e ranking (lógica em server/app.ts), servidor é a autoridade.
// - Agentes de IA em /mcp e /v1/... (server/agents.ts; em produção ficam em api.kaitenmate.com).
// - Em produção também serve o build do front (pasta dist/).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import { ClientMsg, WS_PATH } from '../src/net/protocol';
import type { Outgoing } from '../src/net/rooms';
import { createApp } from './app';
import { createAgents } from './agents';
import { MemoryStore } from './memory-store';
import { consoleMailer } from './email';
import type { PegadaFeedback } from './pegada';

const PORT = Number(process.env.PORT) || 8787;
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));

const sockets = new Map<string, WebSocket>();

async function deliver(out: Outgoing[]) {
  for (const { to, msg } of out) {
    const ws = sockets.get(to);
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }
}

// Tudo em memória (salas, contas, ranking): reiniciar o servidor apaga. Sem email: o código de
// login aparece no terminal (e, com DEV_LOGIN_CODES=1, também na tela, para testar rápido).
const backend = {
  store: new MemoryStore(),
  mailer: consoleMailer,
  deliver,
  devCodes: process.env.DEV_LOGIN_CODES === '1',
  // em produção o feedback vai para o Pegada; aqui só aparece no terminal
  feedback: async (_conn: string | null, f: PegadaFeedback) => {
    console.log(`[feedback ${f.kind}] ${f.context}${f.image ? ` · print ${Math.round(f.image.length / 1024)} KB` : ''}\n${f.message}`);
    return 'local';
  },
};
const app = createApp(backend);
const agents = createAgents(backend, app);

async function readBody(req: import('node:http').IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return chunks.length ? Buffer.concat(chunks).toString('utf8') : null;
}

// ---------- arquivos estáticos (produção) ----------

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json',
  '.jpg': 'image/jpeg',
};

const http = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const p = url.pathname;
  if (p === '/mcp' || p === '/v1' || p.startsWith('/v1/') || p.startsWith('/oauth/') || p.startsWith('/.well-known/oauth') || p === '/.well-known/openid-configuration') {
    try {
      const out = await agents.http({
        method: req.method ?? 'GET',
        path: url.pathname,
        headers: req.headers as Record<string, string | undefined>,
        query: Object.fromEntries(url.searchParams),
        body: await readBody(req),
      });
      res.writeHead(out.status, out.headers).end(out.body);
    } catch (e) {
      console.error(e);
      res.writeHead(500).end();
    }
    return;
  }
  let path = normalize(join(DIST, decodeURIComponent(url.pathname)));
  if (!path.startsWith(DIST)) {
    res.writeHead(403).end();
    return;
  }
  try {
    if ((await stat(path)).isDirectory()) path = join(path, 'index.html');
    const body = await readFile(path);
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] ?? 'application/octet-stream' }).end(body);
  } catch {
    try {
      // SPA: qualquer rota cai no index (ex.: links com ?sala=)
      res.writeHead(200, { 'Content-Type': MIME['.html'] }).end(await readFile(join(DIST, 'index.html')));
    } catch {
      res.writeHead(404).end('Rode "pnpm build" antes de "pnpm start", ou use "pnpm dev".');
    }
  }
});

// ---------- WebSocket ----------

const wss = new WebSocketServer({ server: http, path: WS_PATH });
const alive = new WeakMap<WebSocket, boolean>();

wss.on('connection', (ws) => {
  const conn = randomUUID();
  sockets.set(conn, ws);
  alive.set(ws, true);
  ws.on('pong', () => alive.set(ws, true));
  ws.on('message', (data) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    app.handle(conn, msg).catch((e) => console.error(e));
  });
  ws.on('close', () => {
    app.drop(conn).finally(() => sockets.delete(conn));
  });
});

// derruba conexões mortas
setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.get(ws)) {
      ws.terminate();
      continue;
    }
    alive.set(ws, false);
    ws.ping();
  }
}, 30_000);

http.listen(PORT, () => console.log(`servidor do Kaitenmate em http://localhost:${PORT} (ws em ${WS_PATH})`));
