import type { TrackId } from '../data/tracks';
import type { Motorcycle } from '../data/motorcycle';

export type OnlinePath = 'main' | 'cut' | 'high' | 'loop' | 'jump' | 'yellow' | 'catch' | 'outer';
export type OnlinePhase = 'lobby' | 'race' | 'finished';

export interface OnlinePlayer {
  id: string;
  name: string;
  number: number;
  connected: boolean;
  distance: number;
  finishTime: number | null;
}

export interface OnlineRoom {
  code: string;
  trackId: TrackId;
  mode: 'race';
  phase: OnlinePhase;
  hostId: string;
  startAt: number | null;
  players: OnlinePlayer[];
}

export interface OnlineState {
  seq: number;
  motorcycle?: Motorcycle;
  pose: number[];
  distance: number;
  time: number;
  finished: boolean;
  finishTime: number | null;
  fall: boolean;
  path: OnlinePath;
}

export interface OnlineStanding {
  id: string;
  name: string;
  number: number;
  distance: number;
  finishTime: number | null;
  connected: boolean;
}
