import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createRainRaceServer } from '../server/index.mjs';

type Message = Record<string, any>;
class Client {
  private inbox: Message[] = [];
  private waiters: { match: (message: Message) => boolean; resolve: (message: Message) => void }[] = [];
  constructor(readonly socket: WebSocket) {
    socket.on('message', data => {
      const message = JSON.parse(data.toString());
      const waiter = this.waiters.findIndex(w => w.match(message));
      if (waiter >= 0) this.waiters.splice(waiter, 1)[0].resolve(message);
      else this.inbox.push(message);
    });
  }
  send(message: object) {
    this.socket.send(JSON.stringify(message));
  }
  next(type: string, predicate: (message: Message) => boolean = () => true) {
    const match = (message: Message) => message.type === type && predicate(message);
    const found = this.inbox.findIndex(match);
    if (found >= 0) return Promise.resolve(this.inbox.splice(found, 1)[0]);
    return new Promise<Message>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${type}; inbox=${this.inbox.map(m => m.type).join(',')}`)), 2000);
      this.waiters.push({ match, resolve: message => {
        clearTimeout(timer);
        resolve(message);
      } });
    });
  }
  close() {
    this.socket.close();
  }
}

async function connect(url: string) {
  const socket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  return new Client(socket);
}

const servers: ReturnType<typeof createRainRaceServer>[] = [];
afterEach(async () => {
  while (servers.length) await servers.pop()!.close();
});

async function startServer() {
  const app = createRainRaceServer({ port: 0, host: '127.0.0.1', staticDir: null });
  servers.push(app);
  const address = await app.listen();
  return { app, url: `ws://127.0.0.1:${address.port}/ws` };
}

const pose = Array.from({ length: 31 }, () => 0);

describe('RainRace online rooms', () => {
  it('creates, joins, synchronizes the start, relays state and ranks finishes', async () => {
    const { app, url } = await startServer();
    const a = await connect(url), b = await connect(url);
    a.send({ type: 'create', name: '甲', trackId: 'NEON', code: 'a1B2' });
    const sessionA = await a.next('session');
    const roomA = await a.next('room');
    expect(roomA.room).toMatchObject({ code: 'a1B2', trackId: 'NEON', hostId: sessionA.playerId, phase: 'lobby' });

    b.send({ type: 'join', name: '乙', code: roomA.room.code });
    const sessionB = await b.next('session');
    const joinedA = await a.next('room', message => message.room.players.length === 2);
    expect(sessionB.room.players.map((p: Message) => p.name)).toEqual(['甲', '乙']);
    expect(joinedA.room.hostId).toBe(sessionA.playerId);

    b.send({ type: 'start' });
    expect((await b.next('error')).code).toBe('not-host');
    a.send({ type: 'start' });
    const racingA = await a.next('room', message => message.room.phase === 'race');
    const racingB = await b.next('room', message => message.room.phase === 'race');
    const startA = await a.next('start'), startB = await b.next('start');
    expect(racingA.room.startAt).toBe(racingB.room.startAt);
    expect(startA).toMatchObject({ trackId: 'NEON', startAt: racingA.room.startAt });
    expect(startB.startAt).toBe(startA.startAt);

    a.send({ type: 'state', state: { seq: 1, pose, motorcycle: 'v6', distance: 100.12345, time: 4, finished: false, finishTime: null, fall: false, path: 'main' } });
    const stateAtB = await b.next('state', message => message.id === sessionA.playerId);
    expect(stateAtB.state).toMatchObject({ seq: 1, motorcycle: 'v6', distance: 100.12345, time: 4, path: 'main' });
    expect(stateAtB.state.pose).toHaveLength(31);

    b.send({ type: 'state', state: { seq: 1, pose, distance: 1800, time: 80, finished: true, finishTime: 80, fall: false, path: 'main' } });
    const finishB = await a.next('state', message => message.id === sessionB.playerId);
    expect(finishB.state).toMatchObject({ finished: true, finishTime: 80, motorcycle: 'classic' });
    a.send({ type: 'state', state: { seq: 2, pose, distance: 1800, time: 90, finished: true, finishTime: 90, fall: false, path: 'main' } });
    await b.next('state', message => message.id === sessionA.playerId);
    const resultA = await a.next('room', message => message.room.phase === 'finished');
    const resultB = await b.next('room', message => message.room.phase === 'finished');
    expect(resultA.room.players.map((p: Message) => p.name)).toEqual(['乙', '甲']);
    expect(resultB.room.players[0]).toMatchObject({ name: '乙', finishTime: 80 });
    expect(app.rooms.size).toBe(1);
    a.close();
    b.close();
  });

  it('rejects malformed rooms and snapshots without breaking a live room', async () => {
    const { url } = await startServer();
    const a = await connect(url), b = await connect(url);
    a.send({ type: 'join', name: '甲', code: '????' });
    expect((await a.next('error')).code).toBe('bad-code');
    a.send({ type: 'join', name: '甲', code: '10az' });
    expect((await a.next('error')).code).toBe('room-not-found');
    a.send({ type: 'create', name: '甲', trackId: 'PINE', code: 'PiNe' });
    const session = await a.next('session');
    const room = await a.next('room');
    b.send({ type: 'join', name: '乙', code: room.room.code });
    await b.next('session');
    a.send({ type: 'start' });
    await a.next('room', message => message.room.phase === 'race');
    await b.next('room', message => message.room.phase === 'race');
    await a.next('start');
    await b.next('start');
    a.send({ type: 'state', state: { seq: 1, pose: [0], distance: NaN } });
    a.send({ type: 'state', state: { seq: 2, pose, motorcycle: 'unknown', distance: 42, time: 1, finished: false, finishTime: null, fall: false, path: 'cut' } });
    const state = await b.next('state', message => message.id === session.playerId);
    expect(state.state).toMatchObject({ distance: 42, path: 'cut', motorcycle: 'classic' });
    a.close();
    b.close();
  });

  it('lets one connection leave and immediately create another room', async () => {
    const { app, url } = await startServer();
    const a = await connect(url);
    a.send({ type: 'create', name: '甲', trackId: 'COAST', code: 'CoAs' });
    await a.next('session');
    const first = await a.next('room');
    expect(first.room.code).toBe('CoAs');
    a.send({ type: 'leave' });
    a.send({ type: 'create', name: '甲', trackId: 'PINE', code: 'CoAs' });
    const secondSession = await a.next('session');
    const second = await a.next('room', message => message.room.code === 'CoAs');
    expect(second.room).toMatchObject({ code: 'CoAs', trackId: 'PINE', hostId: secondSession.playerId, phase: 'lobby' });
    expect(app.rooms.has('CoAs')).toBe(true);
    a.close();
  });

  it('caps rooms at four riders and hands lobby host to a connected player', async () => {
    const { url } = await startServer();
    const clients = await Promise.all(Array.from({ length: 5 }, () => connect(url)));
    clients[0].send({ type: 'create', name: '车手一', trackId: 'COAST', code: 'FoUr' });
    const creator = await clients[0].next('session');
    const room = await clients[0].next('room');
    expect(room.room.hostId).toBe(creator.playerId);
    const sessions = [creator];
    for (let i = 1; i < 4; i++) {
      clients[i].send({ type: 'join', name: '车手' + (i + 1), code: room.room.code });
      sessions.push(await clients[i].next('session'));
      await clients[0].next('room', message => message.room.players.length === i + 1);
    }
    clients[4].send({ type: 'join', name: '第五人', code: room.room.code });
    expect((await clients[4].next('error')).code).toBe('room-full');
    clients[0].close();
    const handed = await clients[1].next('room', message =>
      message.room.players.length === 3 && message.room.hostId !== creator.playerId);
    expect(sessions.slice(1).map(session => session.playerId)).toContain(handed.room.hostId);
    for (const client of clients.slice(1)) client.close();
  });

  it('uses the requested custom room code and rejects an active duplicate', async () => {
    const { url } = await startServer();
    const a = await connect(url), b = await connect(url);
    a.send({ type: 'create', name: '甲', trackId: 'COAST', code: 'Z9y8' });
    await a.next('session');
    const room = await a.next('room');
    expect(room.room.code).toBe('Z9y8');
    b.send({ type: 'create', name: '乙', trackId: 'COAST', code: 'Z9y8' });
    expect((await b.next('error')).code).toBe('room-exists');
    b.send({ type: 'create', name: '乙', trackId: 'COAST', code: 'Z9y9' });
    const second = await b.next('session');
    expect(second.room.code).toBe('Z9y9');
    a.close();
    b.close();
  });
});
