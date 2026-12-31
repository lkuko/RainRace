import type { TrackId } from '../data/tracks';
import { rng } from '../core/math';

/** Ellipses in road coordinates. s is measured from the timing line, +d is rider's right. */
export interface Pool {
  s: number;
  d: number;
  rs: number;
  rd: number;
}
export const WATER: Pool[] = [
  { s: 6, d: 2.7, rs: 2.7, rd: 1.04 },
  { s: 13, d: -2.4, rs: 4, rd: 1.25 },
  { s: 26, d: 1.7, rs: 4.5, rd: 0.9 },
  { s: 48, d: -3.2, rs: 7, rd: 1.3 },
  { s: 80, d: 3.1, rs: 6, rd: 1.3 },
  { s: 118, d: 1.75, rs: 18, rd: 2.45 },
  { s: 151, d: 2.3, rs: 14, rd: 2.2 },
  { s: 179, d: 1.9, rs: 10, rd: 1.55 },
  { s: 217, d: -3.25, rs: 6, rd: 1.1 },
  { s: 246, d: -1.8, rs: 17, rd: 2.4 },
  { s: 283, d: -2.45, rs: 15, rd: 1.9 },
  { s: 314, d: 2.1, rs: 5, rd: 1.05 },
  { s: 358, d: -2.2, rs: 7, rd: 1.55 },
  { s: 381, d: 3.2, rs: 4, rd: 1.1 },

  // Pools alternate between drainage grates at the bottom of the channel.
  { s: 425, d: 2.4, rs: 8, rd: 1.5 },
  { s: 457, d: -2.6, rs: 7, rd: 1.7 },
  { s: 485, d: -1.35, rs: 14, rd: 2.15 },
  { s: 516, d: -2.65, rs: 9, rd: 1.2 },
  { s: 546, d: 1.65, rs: 16, rd: 2.25 },
  { s: 580, d: 2.4, rs: 13, rd: 1.9 },
  { s: 617, d: -2.9, rs: 9, rd: 1.45 },
  { s: 642, d: -1.45, rs: 14, rd: 2.55 },
  { s: 677, d: -2.5, rs: 10, rd: 1.4 },
  { s: 700, d: 2.8, rs: 6, rd: 1.15 },
  { s: 731, d: 1.55, rs: 18, rd: 2.15 },
  { s: 768, d: 2.15, rs: 12, rd: 1.9 },
  { s: 808, d: -2.8, rs: 10, rd: 1.6 },
  { s: 841, d: -1.25, rs: 16, rd: 2.45 },
  { s: 872, d: -2.1, rs: 11, rd: 1.6 },
  { s: 906, d: 3.4, rs: 7, rd: 0.95 },
  { s: 941, d: 1.35, rs: 13, rd: 1.85 },
  { s: 970, d: 2.6, rs: 9, rd: 1.6 },
  { s: 997, d: -2.65, rs: 11, rd: 1.65 },
  { s: 1027, d: 2.4, rs: 7, rd: 1.5 },

  // Shorter puddles on the climb and larger pools at its two low points.
  { s: 1073, d: -3.15, rs: 8, rd: 1.35 },
  { s: 1105, d: 1.55, rs: 9, rd: 1.95 },
  { s: 1135, d: 2.85, rs: 5, rd: 1.5 },
  { s: 1163, d: -2.9, rs: 5, rd: 1.4 },
  { s: 1192, d: -1.45, rs: 7, rd: 1.85 },
  { s: 1221, d: -2.45, rs: 11, rd: 1.4 },
  { s: 1268, d: 1.75, rs: 12, rd: 2.35 },
  { s: 1301, d: 1.9, rs: 15, rd: 2.5 },
  { s: 1330, d: 3.2, rs: 8, rd: 1.2 },
  { s: 1366, d: -2.45, rs: 9, rd: 1.7 },
  { s: 1398, d: -1.5, rs: 8, rd: 2.15 },
  { s: 1424, d: -3.1, rs: 4, rd: 0.95 },
  { s: 1461, d: 2.8, rs: 8, rd: 1.45 },
  { s: 1505, d: 1.65, rs: 12, rd: 2.35 },
  { s: 1534, d: 1.5, rs: 13, rd: 2.2 },
  { s: 1566, d: -3.05, rs: 8, rd: 1.5 },
  { s: 1605, d: -1.45, rs: 8, rd: 2.05 },
  { s: 1637, d: -2.45, rs: 6, rd: 1.8 },
  { s: 1682, d: 2.25, rs: 8, rd: 1.65 },
  { s: 1715, d: 1.55, rs: 9, rd: 2.35 },
  { s: 1746, d: -2.65, rs: 6, rd: 1.6 },
  { s: 1773, d: 2.8, rs: 8, rd: 1.4 },
];

// Inland puddles collect on alternating lines. Large wet belts sit at
// corner exits, with dry gravel available on the opposite side.
function pools(seed: number, bends: [number, number][], density = 1) {
  const random = rng(seed);
  const size = Math.sqrt(density);
  const result: Pool[] = bends.map(([s, d]) => ({ s, d, rs: random.range(10, 16) * size, rd: random.range(2.1, 2.75) * size }));
  for (let s = 8; s < 1790; s += Math.round(random.range(19, 34) / density)) {
    const rs = random.range(2.9, 8.6) * size;
    if (result.some((p) => Math.abs(p.s - s) < p.rs + rs + 3)) continue;
    result.push({ s, d: (random.next() < 0.5 ? -1 : 1) * random.range(1.3, 3.65), rs, rd: random.range(0.8, 1.8) * size });
  }
  return result.sort((a, b) => a.s - b.s);
}
const forest = pools(88, [
  [103, -1.6],
  [178, 1.95],
  [304, -1.45],
  [465, 1.5],
  [533, -1.55],
  [638, 1.75],
  [780, 1.5],
  [866, -1.65],
  [975, 1.45],
  [1100, -1.65],
  [1210, 1.45],
  [1400, -1.4],
  [1550, 1.8],
  [1636, -1.6],
  [1715, 1.55],
]);
const canyon = pools(53, [
  [83, 2.1],
  [155, -1.8],
  [261, -1.75],
  [373, 1.65],
  [673, 1.78],
  [944, 1.7],
  [1136, 1.78],
  [1466, 1.42],
  [1626, -1.5],
  [1740, 1.85],
], 0.62).filter(p => p.s < 900 || p.s > 1090);
// Keep puddles on the right of the two shared aprons. A left-side pool
// there would appear under a trail rider whose tyres sample the other road.
for (const p of canyon) if (p.s === 124 || p.s === 785) p.d = Math.abs(p.d);
// Runoff from the two banks leaves alternating dry lines across the wash.
canyon.push(
  { s: 923, d: -1.65, rs: 12, rd: 2.45 },
  { s: 952, d: 1.8, rs: 14, rd: 2.6 },
  { s: 985, d: -1.3, rs: 16, rd: 2.55 },
  { s: 1017, d: 1.9, rs: 13, rd: 2.4 },
  { s: 1044, d: -.95, rs: 11, rd: 2.3 },
  { s: 1069, d: 1.5, rs: 10, rd: 2.1 },
);
canyon.sort((a, b) => a.s - b.s);
const trail: Pool[] = [
  { s: 79, d: 1.1, rs: 5, rd: .9 },
  { s: 204, d: -.9, rs: 7, rd: 1.1 },
  { s: 308, d: 1.3, rs: 10, rd: 1.3 },
  { s: 382, d: -1.1, rs: 6, rd: 1.05 },
];
// Wind has dried the seawall shoulder. Thin the old field while preserving
// enough wet lines for the route to keep its slick-rock character.
const seawall = WATER.filter((_, i) => i % 3 !== 1);
const roadPools: Record<TrackId, Pool[]> = { NEON: [], COAST: seawall, PINE: forest, QUARRY: canyon };
export const poolsFor = (id: TrackId) => roadPools[id];
export const roadWater = (def: {id: TrackId; quarryCut?: boolean}) => def.quarryCut ? trail : poolsFor(def.id);

// Exact fraction of one wheel's step spent inside a pool. Handles a stopped wheel
// as well as a fast crossing whose start and end are both on dry gravel.
export function coverage(p: Pool, s0: number, d0: number, s1: number, d1: number) {
  const x = (s0 - p.s) / p.rs,
    y = (d0 - p.d) / p.rd;
  const dx = (s1 - s0) / p.rs,
    dy = (d1 - d0) / p.rd;
  const a = dx * dx + dy * dy,
    b = x * dx + y * dy,
    c = x * x + y * y - 1;
  // A tiny nonzero segment can still straddle the waterline.
  if (a === 0) return c < 0 ? 1 : 0;
  const delta = b * b - a * c;
  if (delta <= 0) return 0;
  const root = Math.sqrt(delta);
  return Math.max(0, Math.min(1, (-b + root) / a) - Math.max(0, (-b - root) / a));
}

export function wetFraction(s0: number, d0: number, s1: number, d1: number, pools: Pool[] = WATER) {
  const start = Math.min(s0, s1), end = Math.max(s0, s1);
  // The road's intervals are sorted and disjoint. Skip every pool
  // that ends before this wheel step, even when travelling backwards.
  let lo = 0, hi = pools.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1, p = pools[mid];
    if (p.s + p.rs < start) lo = mid + 1;
    else hi = mid;
  }
  let wet = 0;
  for (; lo < pools.length; lo++) {
    const p = pools[lo];
    if (end < p.s - p.rs) break;
    wet += coverage(p, s0, d0, s1, d1);
  }
  return Math.min(wet, 1);
}
