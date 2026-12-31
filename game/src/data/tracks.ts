import { coastPoints } from '../world/coast';

export type TrackId = 'QUARRY' | 'PINE' | 'COAST' | 'NEON';
export type SurfaceKind = 'PACKED' | 'LOAM' | 'LOOSE' | 'GRAVEL' | 'MUD' | 'SAND' | 'GRASS' | 'ROCK' | 'WATER' | 'SCREE';

export type Feature =
  | { type: 'table'; s: number; h: number; up?: number; top: number; down?: number }
  | { type: 'double'; s: number; h: number; up?: number; gap: number; down?: number; bump?: number }
  | { type: 'whoops'; s: number; n: number; gap?: number; h?: number }
  | { type: 'rollers'; s: number; n: number; gap?: number; h?: number }
  | { type: 'stepup'; s: number; h: number; up?: number; run: number }
  | { type: 'drop'; s: number; h: number; run: number }
  | { type: 'dip'; s: number; h: number; len: number }
  /** Half-width in metres, tilt in radians about the vertical from the road heading. */
  | { type: 'rock'; s: number; d: number; h: number; len: number; width: number; tilt: number };

export interface TrackDef {
  id: TrackId;
  name: string;
  blurb: string;
  closed: boolean;
  /** Half the width of the prepared racing surface, metres. */
  hw: number;
  seed: number;
  points: [number, number, number][]; // x, y, z
  /** Lead-in before the start line / run-out past the finish (open courses). */
  lead: number;
  tail: number;
  features: Feature[];
  zones: { s: number; len: number; kind: SurfaceKind }[];
  gates: number;
  margin: number;
  /** Independent narrow trail, using its own distance along the canyon. */
  quarryCut?: boolean;
  /** Elevated road decks use an exact profile in local metres, including unsupported spans. */
  deck?: (m: number) => number;
  /** Height gain per metre to the right of the deck centreline. */
  crossfall?: (m: number) => number;
  /** Different stations on the same road crossing at different heights. */
  overpass?: { lower: number; upper: number };
  bascule?: boolean;
  /** Open interval in a straight deck, measured from its own start. */
  deckGap?: { lip: number; landing: number };
  /** Extra lateral wander so long legs keep the rider busy. */
  sway?: { amp: number; len: number };
}

export type RunMode = 'full' | 'race' | 'sprint' | 'practice';
export const SECTORS = [
  { name: '防波堤', start: 0, end: 400, bend: { start: 100, end: 220, name: '左回头弯' } },
  { name: '排水渠', start: 400, end: 1050, bend: { start: 820, end: 980, name: '末段连弯' } },
  { name: '潮位门', start: 1050, end: 1800, bend: { start: 1150, end: 1650, name: '潮汐分流' } },
];

export const COAST: TrackDef = {
  id: 'COAST', name: '风岬海堤', blurb: '连续弯 · 潮汐近路', closed: false,
  hw: 5, seed: 42, lead: 25, tail: 40, margin: 64, features: [], gates: 3,
  points: coastPoints,
  zones: [{ s: 0, len: 1866, kind: 'GRAVEL' }]
};
