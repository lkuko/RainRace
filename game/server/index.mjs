import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

const TRACKS = new Set(['COAST', 'PINE', 'QUARRY', 'NEON']);
const PATHS = new Set(['main', 'cut', 'high', 'loop', 'jump', 'yellow', 'catch', 'outer']);
const NUMBERS = [12, 27, 46, 88];
const MAX_PLAYERS = 4;
const START_DELAY_MS = 2500;
const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

function cleanName(value) {
  const name = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16);
  return name || '车手';
}
function normalizeCode(value) {
  return String(value ?? '').normalize('NFKC').trim();
}

function send(ws, message) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

function finite(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function snapshot(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.pose) || value.pose.length !== 31) return null;
  const pose = value.pose.map(v => finite(v, -1e6, 1e6) ? Math.round(v * 1000) / 1000 : NaN);
  if (pose.some(Number.isNaN) || !finite(value.distance, 0, 1e6) || !finite(value.time, 0, 1e7)) return null;
  const finished = value.finished === true;
  if (finished && !finite(value.finishTime, 0, 1e7)) return null;
  return {
    seq: finite(value.seq, 0, Number.MAX_SAFE_INTEGER) ? Math.floor(value.seq) : 0,
    motorcycle: value.motorcycle === 'v6' ? 'v6' : 'classic',
    pose,
    distance: value.distance,
    time: value.time,
    finished,
    finishTime: finished ? value.finishTime : null,
    fall: value.fall === true,
    path: PATHS.has(value.path) ? value.path : 'main',
  };
}

export function createRainRaceServer(options = {}) {
  const port = options.port ?? 7411;
  const host = options.host ?? '0.0.0.0';
  const staticDir = options.staticDir === null ? null
    : resolve(options.staticDir ?? fileURLToPath(new URL('../dist', import.meta.url)));
  const rooms = new Map();
  const clients = new Map();

  const standings = room => [...room.players.values()].sort((a, b) => {
    if (a.finishTime !== null && b.finishTime !== null) return a.finishTime - b.finishTime;
    if (a.finishTime !== null) return -1;
    if (b.finishTime !== null) return 1;
    return b.distance - a.distance;
  });
  const view = room => ({
    code: room.code,
    trackId: room.trackId,
    mode: 'race',
    phase: room.phase,
    hostId: room.hostId,
    startAt: room.startAt,
    players: standings(room).map(({ id, name, number, connected, distance, finishTime }) => ({
      id, name, number, connected, distance, finishTime,
    })),
  });
  const broadcast = (room, message, except) => {
    for (const player of room.players.values()) if (player.ws !== except) send(player.ws, message);
  };
  const fail = (ws, code, message) => send(ws, { type: 'error', code, message });
  const leave = ws => {
    const context = clients.get(ws);
    if (!context) return;
    clients.delete(ws);
    const room = rooms.get(context.code);
    if (!room) return;
    const player = room.players.get(context.id);
    if (!player) return;
    if (room.phase === 'lobby') room.players.delete(player.id);
    else {
      player.connected = false;
      player.ws = null;
    }
    if (!room.players.size) {
      rooms.delete(room.code);
      return;
    }
    if (room.hostId === player.id) room.hostId = room.players.values().next().value.id;
    if ([...room.players.values()].every(p => !p.connected)) {
      rooms.delete(room.code);
      return;
    }
    broadcast(room, { type: 'room', room: view(room) });
  };
  const joinRoom = (ws, code, name) => {
    const room = rooms.get(code);
    if (!room) return fail(ws, 'room-not-found', '没有找到这个房间');
    if (room.phase !== 'lobby') return fail(ws, 'already-started', '比赛已经开始');
    if (room.players.size >= MAX_PLAYERS) return fail(ws, 'room-full', '房间已满');
    const used = new Set([...room.players.values()].map(p => p.number));
    const number = NUMBERS.find(n => !used.has(n));
    const id = randomUUID();
    const player = { id, name: cleanName(name), number, connected: true, ws, distance: 0, finishTime: null, seq: -1 };
    room.players.set(id, player);
    clients.set(ws, { code: room.code, id });
    send(ws, { type: 'session', playerId: id, room: view(room) });
    broadcast(room, { type: 'room', room: view(room) }, ws);
  };
  const message = (ws, data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
      if (!msg || typeof msg.type !== 'string') throw Error('message');
    } catch {
      return fail(ws, 'bad-json', '消息格式错误');
    }
    if (msg.type === 'ping') {
      send(ws, { type: 'pong', t: finite(msg.t, 0, 1e15) ? msg.t : 0, serverTime: Date.now() });
      return;
    }
    if (msg.type === 'create') {
      if (clients.has(ws)) return fail(ws, 'already-joined', '已经在房间中');
      const code = normalizeCode(msg.code);
      if (!/^[A-Za-z0-9]{4}$/.test(code)) return fail(ws, 'bad-code', '请输入 4 位字母或数字房间码');
      if (rooms.has(code)) return fail(ws, 'room-exists', '这个房间码已被使用');
      const trackId = TRACKS.has(msg.trackId) ? msg.trackId : 'COAST';
      const room = { code, trackId, phase: 'lobby', hostId: null, startAt: null, players: new Map() };
      rooms.set(code, room);
      joinRoom(ws, code, msg.name);
      room.hostId = [...room.players.keys()][0];
      broadcast(room, { type: 'room', room: view(room) });
      return;
    }
    if (msg.type === 'join') {
      if (clients.has(ws)) return fail(ws, 'already-joined', '已经在房间中');
      const code = normalizeCode(msg.code);
      if (!/^[A-Za-z0-9]{4}$/.test(code)) return fail(ws, 'bad-code', '请输入 4 位字母或数字房间码');
      return joinRoom(ws, code, msg.name);
    }
    const context = clients.get(ws), room = rooms.get(context?.code), player = room?.players.get(context?.id);
    if (!context || !room || !player) return fail(ws, 'not-joined', '请先创建或加入房间');
    if (msg.type === 'start') {
      if (room.hostId !== player.id) return fail(ws, 'not-host', '只有房主可以开始比赛');
      if (room.phase !== 'lobby') return fail(ws, 'already-started', '比赛已经开始');
      room.phase = 'race';
      room.startAt = Date.now() + START_DELAY_MS;
      broadcast(room, { type: 'room', room: view(room) });
      broadcast(room, { type: 'start', trackId: room.trackId, startAt: room.startAt });
      return;
    }
    if (msg.type === 'state') {
      if (room.phase !== 'race') return;
      const state = snapshot(msg.state);
      if (!state || state.seq < player.seq) return;
      player.seq = state.seq;
      player.distance = state.distance;
      if (state.finished && player.finishTime === null) player.finishTime = state.finishTime;
      broadcast(room, { type: 'state', id: player.id, state }, ws);
      if (state.finished && [...room.players.values()].every(p => !p.connected || p.finishTime !== null)) {
        room.phase = 'finished';
        broadcast(room, { type: 'room', room: view(room) });
      }
      return;
    }
    if (msg.type === 'leave') return leave(ws);
    fail(ws, 'unknown-message', '未知消息');
  };

  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  wss.on('connection', ws => {
    ws.on('message', data => message(ws, data));
    ws.on('close', () => leave(ws));
    ws.on('error', () => leave(ws));
  });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, rooms: rooms.size, players: clients.size }));
      return;
    }
    if (!staticDir || !['GET', 'HEAD'].includes(req.method ?? '')) {
      res.writeHead(404).end();
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const file = resolve(staticDir, pathname === '/' ? 'index.html' : pathname.slice(1));
    if ((file !== staticDir && !file.startsWith(staticDir + sep)) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    const type = MIME[extname(file)] ?? 'application/octet-stream';
    const hashed = pathname.startsWith('/assets/');
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': statSync(file).size,
      'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') return socket.destroy();
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });

  return {
    server,
    rooms,
    async listen() {
      await new Promise((resolveListen, reject) => {
        server.once('error', reject);
        server.listen(port, host, resolveListen);
      });
      return server.address();
    },
    async close() {
      for (const client of wss.clients) client.terminate();
      await new Promise(resolveClose => server.close(resolveClose));
      await new Promise(resolveClose => wss.close(resolveClose));
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = createRainRaceServer({
    port: Number(process.env.PORT ?? process.env.RAINRACE_PORT ?? 7411),
    host: process.env.HOST ?? '0.0.0.0',
    staticDir: process.env.RAINRACE_STATIC === '0' ? null : process.env.RAINRACE_STATIC,
  });
  const address = await app.listen();
  console.log(`RainRace server listening on http://${address.address}:${address.port}`);
  const stop = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
