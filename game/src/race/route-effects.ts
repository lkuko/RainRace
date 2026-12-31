import type { TrackId } from '../data/tracks';
import { coastWind } from '../world/coast';
import { QUARRY } from '../world/quarry';
import { clamp, smooth } from '../core/math';

export interface RouteEffects {
  /** Additional aerodynamic drag factor. Zero means calm air. */
  headwind: number;
  /** Signed lateral gust strength in the range -1..1. */
  crosswind: number;
  /** Dust haze intensity in the range 0..1. */
  dust: number;
}

function hash(index: number, seed: number) {
  const value = Math.sin(index * 127.1 + seed * 311.7) * 43758.5453123;
  return value - Math.floor(value);
}

/** Smooth deterministic value noise, so route weather never flickers per frame. */
function noise(position: number, seed: number) {
  const cell = Math.floor(position);
  const t0 = position - cell;
  const t = t0 * t0 * (3 - 2 * t0);
  return hash(cell, seed) + (hash(cell + 1, seed) - hash(cell, seed)) * t;
}

/**
 * Repeatable local weather for a route. The samples are shared by the player,
 * AI and renderer, keeping gusts consistent while allowing each course to feel
 * distinct. Distance is metres from the start line.
 */
export function sampleRouteEffects(track: TrackId, distanceM: number, elapsedSec: number): RouteEffects {
  const s = Math.max(0, distanceM);
  const t = Math.max(0, elapsedSec);
  if (track === 'COAST') {
    const broadGust = noise(s / 126 + t * 0.075, 42);
    const shortGust = noise(s / 39 - t * 0.12, 314);
    return {
      headwind: clamp(0.22 + broadGust * 0.46 + shortGust * 0.28, 0.18, 1),
      crosswind: coastWind(t) * (.34 + .28 * smooth(760, 1100, s)),
      dust: 0,
    };
  }
  if (track === 'QUARRY') {
    const dustFront = noise(s / 145 + t * 0.046, 726);
    const dustBursts = noise(s / 36 - t * 0.105, 281);
    const [start, end] = QUARRY.dust;
    const bend = smooth(start - 24, start + 12, s) * smooth(end + 24, end - 12, s);
    const wash = smooth(QUARRY.water[0] - 30, QUARRY.water[0], s) * smooth(QUARRY.water[1] + 20, QUARRY.water[1], s);
    const drifting = dustFront * .83 + dustBursts * .17;
    return {
      headwind: 0,
      crosswind: (noise(s / 73 + t * 0.13, 412) - 0.5) * 0.96,
      dust: drifting * (1 - .82 * wash - .76 * bend) + .76 * bend,
    };
  }
  return { headwind: 0, crosswind: 0, dust: 0 };
}
