import type { TrackId } from '../data/tracks';
import type { OnlineRoom, OnlineState, OnlineStanding } from './protocol';

export interface OnlineHandlers {
  room?: (room: OnlineRoom, self: string) => void;
  start?: (trackId: TrackId, startAt: number) => void;
  state?: (id: string, state: OnlineState) => void;
  error?: (message: string) => void;
  close?: () => void;
}

export class OnlineClient {
  private socket: WebSocket | null = null;
  private connectPromise: Promise<void> | null = null;
  private offset = 0;
  private seq = 0;
  private readonly states = new Map<string, OnlineState>();
  room: OnlineRoom | null = null;
  self = '';
  connected = false;

  constructor(
    private readonly handlers: OnlineHandlers = {},
    private readonly endpoint = defaultEndpoint(),
  ) {}

  serverNow() {
    return Date.now() + this.offset;
  }

  async connect() {
    if (this.connected) return;
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(this.endpoint);
      this.socket = socket;
      let opened = false;
      socket.onopen = () => {
        opened = true;
        this.connected = true;
        socket.send(JSON.stringify({ type: 'ping', t: Date.now() }));
        resolve();
      };
      socket.onerror = () => {
        if (!opened) reject(new Error('无法连接联机服务器'));
      };
      socket.onclose = () => {
        const wasConnected = this.connected;
        this.connected = false;
        this.socket = null;
        this.connectPromise = null;
        this.room = null;
        this.states.clear();
        if (!opened) reject(new Error('无法连接联机服务器'));
        else if (wasConnected) this.handlers.close?.();
      };
      socket.onmessage = event => {
        let message;
        try {
          message = JSON.parse(String(event.data));
        } catch {
          return;
        }
        this.receive(message);
      };
    }).finally(() => {
      if (!this.connected) this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private receive(message: any) {
    if (message?.type === 'pong') {
      this.offset = (message.serverTime - (message.t + Date.now()) / 2) || 0;
    } else if (message?.type === 'session') {
      this.self = String(message.playerId ?? '');
      this.room = message.room;
      this.states.clear();
      this.handlers.room?.(this.room!, this.self);
    } else if (message?.type === 'room') {
      this.room = message.room;
      for (const id of this.states.keys()) {
        if (!this.room?.players.some(player => player.id === id)) this.states.delete(id);
      }
      this.handlers.room?.(this.room!, this.self);
    } else if (message?.type === 'start') {
      this.handlers.start?.(message.trackId, message.startAt);
    } else if (message?.type === 'state') {
      const state = message.state as OnlineState;
      if (typeof message.id !== 'string' || !state || !Array.isArray(state.pose) || state.pose.length !== 31) return;
      this.states.set(message.id, state);
      this.handlers.state?.(message.id, state);
    } else if (message?.type === 'error') {
      this.handlers.error?.(String(message.message ?? '联机服务出错'));
    }
  }

  private send(message: object) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  async create(name: string, trackId: TrackId, code: string) {
    await this.connect();
    this.send({ type: 'create', name, trackId, code });
  }

  async join(name: string, code: string) {
    await this.connect();
    this.send({ type: 'join', name, code });
  }

  start() {
    this.send({ type: 'start' });
  }

  sendState(state: Omit<OnlineState, 'seq'>) {
    this.send({ type: 'state', state: { ...state, seq: ++this.seq } });
  }

  leave() {
    if (this.connected) this.send({ type: 'leave' });
    this.room = null;
    this.self = '';
    this.states.clear();
  }

  reset() {
    this.seq = 0;
    this.states.clear();
  }

  remoteState(id: string) {
    return this.states.get(id) ?? null;
  }

  standings(localId: string, localDistance: number, localFinishTime: number | null): OnlineStanding[] {
    if (!this.room) return [];
    const players = this.room.players.map(({ id, name, number, distance, finishTime, connected }) => {
      if (id !== localId) {
        const state = this.states.get(id);
        return {
          id, name, number, connected,
          distance: state?.distance ?? distance,
          finishTime: state?.finishTime ?? finishTime,
        };
      }
      return { id, name, number, connected, distance: localDistance, finishTime: localFinishTime };
    });
    return players.sort((a, b) => {
      if (a.finishTime !== null && b.finishTime !== null) return a.finishTime - b.finishTime;
      if (a.finishTime !== null) return -1;
      if (b.finishTime !== null) return 1;
      return b.distance - a.distance;
    });
  }

  destroy() {
    this.leave();
    this.socket?.close();
    this.socket = null;
    this.connected = false;
    this.connectPromise = null;
  }
}

function defaultEndpoint() {
  if (typeof location === 'undefined') return 'ws://127.0.0.1:7411/ws';
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
}
