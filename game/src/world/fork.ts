import { smooth } from '../core/math';
import type { TrackId } from '../data/tracks';
import { coastOffset, coastWidth } from './coast';
import { pineOffset } from './pine';

// Both ribbons use the same timing coordinate. Offsets are measured from
// the original centre so that gates and replays work on either route.
export const FORK_WIDTH = 3.25; // half width
export const FORK_OFFSET = 11;
export const BRIDGE_FLOOR = -3.2;
export const LANDING_HEIGHT = .95;
export interface Fork {
  pineStart?: number;
  coastStart?: number;
  start: number;
  end: number;
  side: number;
  lip: number;
  landing: number;
}

const sites: Record<TrackId, [number, number]> = {
  // The city uses independent road decks instead of a lateral bridge fork.
  NEON: [Infinity, 1],
  COAST: [580, 1], PINE: [835, -1], QUARRY: [1500, 1],
};

export function makeFork(id: TrackId, startS: number): Fork {
  const [metres, side] = sites[id], start = metres + startS;
  return { start, side, end: start + 178, lip: start + 85, landing: start + 92,
    pineStart: id === 'PINE' ? startS : undefined, coastStart: id === 'COAST' ? startS : undefined };
}

export function forkOffset(f: Fork, s: number) {
  return f.side * FORK_OFFSET * smooth(0, 64, Math.min(s - f.start, f.end - s));
}

// The two diversions never overlap. The forest path's firm shoulder
// brings its usable half-width to the same 3.25 m as the bridge.
export function sideRoad(f: Fork, s: number) {
  if (f.coastStart !== undefined && s > f.end) return coastOffset(s - f.coastStart);
  return f.pineStart !== undefined && s < f.start ? pineOffset(s - f.pineStart) : forkOffset(f, s);
}

export function mainWidth(f: Fork, s: number, hw: number) {
  return f.coastStart === undefined ? hw : coastWidth(s - f.coastStart);
}

// The wider launch area tapers before the first bend and its signs.
export const startRunoff = (m: number) => 1.7 * smooth(135, 108, m);

// Move the existing bank with its trees, boulders and contact shadows.
export function vergeOffset(f: Fork, s: number, d: number) {
  const start = f.coastStart ?? f.pineStart;
  if (start !== undefined && s < start + 135) {
    const x = Math.abs(d);
    return d + Math.sign(d) * startRunoff(s - start) * smooth(4, 6, x) * smooth(14, 9, x);
  }
  if (f.coastStart !== undefined && s > f.end) {
    const m = s - f.coastStart;
    return d + (Math.sign(d) * (coastWidth(m) - 5) + (d > 0 ? coastOffset(m) : 0)) * smooth(3.8, 5.2, Math.abs(d));
  }
  return d + forkOffset(f, s) * smooth(3.8, 5.2, d * f.side);
}

// Height relative to the underlying grade. The missing span falls away
// beneath both wheels. A clean flight clears the raised landing deck.
export function bridgeProfile(f: Fork, s: number) {
  if (s <= f.lip) return 1.28 * Math.max(0, 1 + (s - f.lip) / 10) ** 1.65;
  if (s >= f.landing) return LANDING_HEIGHT * Math.max(0, 1 - (s - f.landing) / 12) ** 1.5;
  return BRIDGE_FLOOR + (1.28 - BRIDGE_FLOOR) * smooth(1.55, 0, s - f.lip)
    + (LANDING_HEIGHT - BRIDGE_FLOOR) * smooth(1.55, 0, f.landing - s);
}

// Manual riders and rivals can run onto loose ground on the forest and
// coast roads. Keep the shoulder open until the spur covers it; never
// expand the shortcut or let that shoulder extend into the divider.
export function roadClearance(f: Fork, s: number, d: number, hw: number, runoff = false) {
  hw = mainWidth(f, s, hw);
  const offset = sideRoad(f, s);
  const start = f.coastStart ?? f.pineStart;
  if (runoff && start !== undefined && Math.sign(d) * offset <= hw + FORK_WIDTH)
    hw += .55 + startRunoff(s - start);
  if (!offset) return hw - Math.abs(d);
  const shift = Math.abs(offset), x = d * Math.sign(offset);
  if (shift <= hw + FORK_WIDTH) return Math.min(hw + x, Math.max(hw, shift + FORK_WIDTH) - x);
  return Math.max(hw - Math.abs(d), FORK_WIDTH - Math.abs(x - shift));
}

export function roadCentre(f: Fork, s: number, d: number, hw: number) {
  hw = mainWidth(f, s, hw);
  const shift = sideRoad(f, s);
  const divider = (hw + Math.abs(shift) - FORK_WIDTH) / 2;
  return Math.sign(shift) * d > Math.max(hw, divider) ? shift : 0;
}
