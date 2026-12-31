import { clamp, Noise2, rng, smooth } from '../core/math';
import type { TrackDef } from '../data/tracks';
import { roadWater } from './wet';

/** Main-road timing metres, except cutFall which is measured along the trail. */
export const QUARRY = {
  split: 105, merge: 800, cutHalfWidth: 2.8, fall: 465, cutFall: 155,
  brakes: [215, 1135], water: [910, 1080], dust: [1185, 1375],
} as const;

/** The two roads share a level dirt apron at each junction. Fade the
 * bank out before the wheel lines cross, including the outer berm. */
export function quarryJunction(def: TrackDef, s: number, finish: number) {
  const m = s - def.lead;
  if (def.quarryCut) return smooth(56, 34, Math.min(m, finish - s));
  return smooth(44, 26, Math.min(Math.abs(m - QUARRY.split - 19), Math.abs(m - QUARRY.merge + 17)));
}

/** Bake centimetre-scale wear on the road mesh's 1 m by 0.5 m grid.
 * The terrain tiles and visible road sample the same triangles. */
export function quarryRelief(def: TrackDef, relief: Float32Array) {
  const half = Math.ceil((def.hw + 2) * 2), stride = 2 * half + 1;
  const last = relief.length - 1;
  const heights = new Float32Array(stride * relief.length);
  const noise = new Noise2(def.seed);
  const random = rng(def.seed);

  // The slopes of each hollow run out gradually. Long, narrow impressions
  // drift sideways as a tyre changes line, then disappear into the gravel.
  function patch(s: number, d: number, rs: number, rd: number, h: number, drift = 0) {
    for (let i = Math.max(0, Math.ceil(s - rs)); i <= Math.min(last, s + rs); i++) {
      const u = (i - s) / rs;
      const centre = d + drift * u * (1 + 0.45 * u);
      for (let j = -half; j <= half; j++) {
        const v = (j * 0.5 - centre) / rd;
        const w = 1 - u * u - v * v;
        if (w > 0) heights[i * stride + half + j] += h * w * w;
      }
    }
  }

  for (const p of roadWater(def)) patch(p.s + def.lead, p.d, p.rs, p.rd, -0.045);
  for (let s = def.lead; s < last; s += random.range(8, 23)) {
    patch(s, random.range(-4, 4), random.range(4, 9), random.range(0.9, 2.4), random.sign() * random.range(0.02, 0.042));
  }
  for (let s = def.lead + 9; s < last; s += random.range(19, 57)) {
    patch(s, random.range(-3.4, 3.4), random.range(10, 25), random.range(0.6, 0.95), -0.032, random.range(-1.6, 1.6));
  }

  for (let i = 0; i <= last; i++) {
    // Blend out before each authored jump or washout, including its lip.
    let gap = 0;
    while (gap < 7 && !relief[i - gap] && !relief[i + gap]) gap++;
    const strength = smooth(2, 7, gap);
    for (let j = -half; j <= half; j++) {
      const d = j * 0.5, edge = Math.abs(d) - def.hw, index = i * stride + half + j;
      // Broad undulations under the wheels, with smaller, deeper cuts on the shoulder.
      const base = 0.031 * noise.at(i / 10.7, d / 3.2 + 0.5) + 0.012 * noise.at(i / 4.3, d / 1.6);
      const erosion = edge > -1 ? smooth(-1, 0.5, edge) *
        (0.15 * noise.at(i / 3.8, d / 1.3) + 0.06 * noise.at(i / 1.7, d / 0.9) - 0.036) : 0;
      heights[index] = strength * smooth(2, 1, edge) * (heights[index] + base + erosion);
    }
  }

  return (s: number, d: number) => {
    const col = half + d * 2;
    if (col <= 0 || col >= 2 * half) return 0;
    const row = clamp(s, 0, last);
    const i = Math.min(last - 1, Math.floor(row)), j = Math.floor(col);
    const u = row - i, v = col - j, k = i * stride + j;
    const a = heights[k], b = heights[k + 1], c = heights[k + stride], e = heights[k + stride + 1];
    return u < v ? a + v * (b - a) + u * (e - b) : a + u * (c - a) + v * (e - c);
  };
}
