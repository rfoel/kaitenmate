// Servidor online do Kaitenmate.
// - WebSocket em /ws: salas com código, servidor é a autoridade (valida e aplica os lances).
// - Em produção também serve o build do front (pasta dist/).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import { ClientMsg, ServerMsg, WS_PATH } from '../src/net/protocol';
import { VERSION } from '../src/version';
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

const PORT = Number(process.env.PORT) || 8787;
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));

// estado em memória: salas e "conexão → sala" (na AWS isso fica no DynamoDB)
const rooms = new Map<string, Room>();
const connRoom = new Map<string, string>();
const sockets = new Map<string, WebSocket>();

function deliver(out: Outgoing[]) {
  for (const { to, msg } of out) {
    const ws = sockets.get(to);
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }
}

function commit(code: string, res: Result) {
  if (res.room) rooms.set(code, res.room);
  else rooms.delete(code);
  deliver(res.out);
}

/** Sair de verdade (libera o lugar) ou só cair (lugar continua reservado para voltar). */
function leave(conn: string, how: 'leave' | 'drop' = 'leave') {
  const code = connRoom.get(conn);
  if (!code) return;
  connRoom.delete(conn);
  const room = rooms.get(code);
  if (room) commit(code, how === 'leave' ? leaveRoom(room, conn) : disconnect(room, conn));
}

function handle(conn: string, msg: ClientMsg) {
  const send = (m: ServerMsg) => deliver([{ to: conn, msg: m }]);
  // navegador com versão antiga: pede para recarregar antes de entrar/criar sala
  if ((msg.t === 'create' || msg.t === 'join') && msg.v !== VERSION) return send({ t: 'outdated', version: VERSION });
  switch (msg.t) {
    case 'create': {
      leave(conn);
      let code: string;
      do code = randomCode();
      while (rooms.has(code));
      connRoom.set(conn, code);
      commit(code, createRoom(code, conn, randomUUID()));
      break;
    }
    case 'join': {
      const code = normalizeCode(msg.code);
      const room = rooms.get(code);
      if (!room) return send({ t: 'error', message: 'Sala não encontrada.' });
      if (connRoom.get(conn) !== code) leave(conn);
      const res = joinRoom(rooms.get(code) ?? room, conn, msg.token, randomUUID());
      if (res.room && Object.values(res.room.players).includes(conn)) connRoom.set(conn, code);
      commit(code, res);
      break;
    }
    case 'move':
    case 'rematch': {
      const code = connRoom.get(conn);
      const room = code ? rooms.get(code) : undefined;
      if (!code || !room) return;
      commit(code, msg.t === 'move' ? playMove(room, conn, msg.move) : requestRematch(room, conn));
      break;
    }
    case 'leave':
      leave(conn);
      break;
    case 'ping':
      break;
  }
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
      res.writeHead(404).end('Rode "npm run build" antes de "npm start", ou use "npm run dev".');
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
    handle(conn, msg);
  });
  ws.on('close', () => {
    leave(conn, 'drop');
    sockets.delete(conn);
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
