// Servidor online do Xadrez Esteira.
// - WebSocket em /ws: salas com código, servidor é a autoridade (valida e aplica os lances).
// - Em produção também serve o build do front (pasta dist/).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  allMoves,
  Color,
  endOfTurnSteps,
  GameState,
  makeMove,
  Move,
  movesFrom,
  newGame,
  opponent,
} from '../src/engine/game';
import { ClientMsg, ServerMsg, WS_PATH } from '../src/net/protocol';

const PORT = Number(process.env.PORT) || 8787;
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));

interface Room {
  code: string;
  players: Partial<Record<Color, WebSocket>>;
  state: GameState | null;
  rematch: Set<Color>;
}

const rooms = new Map<string, Room>();
const socketRoom = new Map<WebSocket, Room>();

const send = (ws: WebSocket | undefined, msg: ServerMsg) => {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
};

function newCode(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code: string;
  do {
    code = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function colorOf(room: Room, ws: WebSocket): Color | null {
  if (room.players.w === ws) return 'w';
  if (room.players.b === ws) return 'b';
  return null;
}

function startGame(room: Room) {
  room.state = newGame();
  room.rematch.clear();
  for (const c of ['w', 'b'] as Color[]) {
    send(room.players[c], { t: 'start', code: room.code, color: c, state: room.state });
  }
}

function leave(ws: WebSocket) {
  const room = socketRoom.get(ws);
  if (!room) return;
  socketRoom.delete(ws);
  const c = colorOf(room, ws);
  if (c) {
    delete room.players[c];
    send(room.players[opponent(c)], { t: 'opponent-left' });
  }
  if (!room.players.w && !room.players.b) rooms.delete(room.code);
}

function isValidMove(s: GameState, color: Color, move: Move | null): boolean {
  if (s.winner || s.turn !== color) return false;
  if (move === null) return allMoves(s).length === 0;
  if (typeof move.from !== 'number' || typeof move.to !== 'number') return false;
  const p = s.board[move.from];
  if (!p || p.color !== color) return false;
  return movesFrom(s, move.from).some((m) => m.to === move.to);
}

function handle(ws: WebSocket, msg: ClientMsg) {
  switch (msg.t) {
    case 'create': {
      leave(ws);
      const room: Room = { code: newCode(), players: { w: ws }, state: null, rematch: new Set() };
      rooms.set(room.code, room);
      socketRoom.set(ws, room);
      send(ws, { t: 'created', code: room.code });
      break;
    }
    case 'join': {
      const room = rooms.get(String(msg.code).toUpperCase().trim());
      if (!room) return send(ws, { t: 'error', message: 'Sala não encontrada.' });
      if (socketRoom.get(ws) === room) return;
      const free = (['w', 'b'] as Color[]).find((c) => !room.players[c]);
      if (!free) return send(ws, { t: 'error', message: 'Essa sala já está cheia.' });
      leave(ws);
      room.players[free] = ws;
      socketRoom.set(ws, room);
      if (room.players.w && room.players.b) startGame(room);
      break;
    }
    case 'move': {
      const room = socketRoom.get(ws);
      const c = room && colorOf(room, ws);
      if (!room || !room.state || !c) return;
      if (!isValidMove(room.state, c, msg.move)) return send(ws, { t: 'error', message: 'Lance inválido.' });
      const after = makeMove(room.state, msg.move);
      const steps = endOfTurnSteps(after);
      room.state = steps.length ? steps[steps.length - 1].state : after;
      for (const p of ['w', 'b'] as Color[]) send(room.players[p], { t: 'turn', after, steps });
      break;
    }
    case 'rematch': {
      const room = socketRoom.get(ws);
      const c = room && colorOf(room, ws);
      if (!room || !c || !room.state?.winner) return;
      room.rematch.add(c);
      if (room.rematch.size < 2) {
        send(room.players[opponent(c)], { t: 'rematch-wait' });
        return;
      }
      // troca as cores na revanche
      room.players = { w: room.players.b, b: room.players.w };
      startGame(room);
      break;
    }
    case 'leave':
      leave(ws);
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
  alive.set(ws, true);
  ws.on('pong', () => alive.set(ws, true));
  ws.on('message', (data) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    handle(ws, msg);
  });
  ws.on('close', () => leave(ws));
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

http.listen(PORT, () => console.log(`servidor do Xadrez Esteira em http://localhost:${PORT} (ws em ${WS_PATH})`));
