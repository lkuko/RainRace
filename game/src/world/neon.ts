import { clamp, smooth } from '../core/math';
import type { TrackDef } from '../data/tracks';
import { Course } from './course';
import { NEON_BRIDGE } from './neon-bridge';

export type NeonPath = 'main' | 'high' | 'loop' | 'jump' | 'yellow' | 'catch' | 'outer' | 'cut';

// Plan coordinates follow the design sheet, with north along -Z. Straight
// tangents on both sides of every junction let the wheels change decks
// without resetting the suspension, heading or velocity.
// Match the original plan length through the turn. Course.bake resamples
// the entire lap, so even a small length change would move the sprint grid.
const waveTurnX = 249.825432108;
const approach = [
  [215, 0],
  [315, 0, 315, -106, 215, -106],
  [155, -106, 140, -66, 79, -85],
  [22, -103, -4, -132, -65, -105],
  [-162, -62, -193, -184, -97, -197],
  // Three linked apexes, then a tightening left over the skyline.
  [-56, -202.5, -32, -217, 12, -194],
  [55, -171.5, 80, -187, 116, -208],
  [151, -228.5, 171, -213, 199, -222],
  [waveTurnX - 20, -233, waveTurnX, -248, waveTurnX, -273],
  [waveTurnX, -344, 145, -334, 59, -309],
  [-45, -279, -183, -275, -114, -364],
  [-49, -447, -220, -399, -220, -501],
  [-220, -549, -178, -565, -147, -565],
  [-65, -565],
];
const street = [[265, -565]];
// Two tangent approaches cross in plan. Between them the road sweeps
// clockwise through 300 degrees, gaining a full deck of clearance.
// The radius adds exactly 240 baked stations without shifting the old grid.
const radius = 56.665177912923, centreX = 450, centreZ = -665;
function spiralLink() {
  const x = centreX - radius * Math.sqrt(3) / 2, dz = radius / 2;
  const handle = 39 * Math.sqrt(3);
  const link = [[345, -565, x - 39, centreZ - dz + handle, x, centreZ - dz]];
  for (let i = 1; i <= 75; i++) {
    const a = (2 * i / 75 - 1) * Math.PI * 5 / 6;
    link.push([centreX + radius * Math.cos(a), centreZ + radius * Math.sin(a)]);
  }
  link.push([x - 39, centreZ + dz - handle, 345, -765, 265, -765]);
  return link;
}
const bypass = [
  [206, -765, 197, -664, 100, -664],
  [3, -664, -6, -765, -65, -765],
];
// Preserve the baked length through the reverse bends just as at waveTurnX.
const homeTurnX = -288.441972508;
const home = [
  [-120, -765],
  [-244, -765, -309, -699, -309, -600],
  [-309, -548, homeTurnX, -499, homeTurnX, -451],
  [homeTurnX, -411, -315, -385, -315, -348],
  [-315, -287, -308, -238, -308, -106],
  [-308, -29, -259, 0, -174, 0],
  [0, 0],
];
const high = [
  [9, -565, 13, -687, 100, -687],
  [187, -687, 191, -565, 265, -565],
];
const loop = [
  [-9, -565, 39, -451, -48, -451],
  [-116, -451, -170, -452, -188, -496],
  [-202, -532, -183, -565, -147, -565],
];
const jump = [
  [218, -765, 207, -809, 160, -809],
  [40, -809],
  [-7, -809, -18, -765, -65, -765],
];
// Keep the grid and finish separate in timing metres, coincident in world
// space. Convert the design sheet to world metres before resampling.
const scale = .61443;
function path(x: number, z: number, sections: number[][]) {
  const points: TrackDef['points'] = [[x * scale, 0, z * scale]];
  for (const section of sections) {
    const [a, b, c, d, e, f] = section;
    const curve = section.length === 6;
    const steps = Math.ceil((Math.hypot(a - x, b - z) +
      (curve ? Math.hypot(c - a, d - b) + Math.hypot(e - c, f - d) : 0)) * scale / 4);
    for (let j = 1; j <= steps; j++) {
      const t = j / steps, u = 1 - t;
      const axis = (p: number, q: number, r: number, s: number) => curve
        ? u ** 3 * p + 3 * u * t * (u * q + t * r) + t ** 3 * s
        : u * p + t * q;
      points.push([axis(x, a, c, e) * scale, 0, axis(z, b, d, f) * scale]);
    }
    x = curve ? e : a;
    z = curve ? f : b;
  }
  return points;
}

export const NEON = {
  A: 1339, B: 1542, D: 1970, C: 2217, total: 2960,
  railHeight: .99,
  jumpPaintBias: .024,
  loopExit: 1289, signal: 1413, charge: 132, lip: 98, landing: 118, split: 132, yellowMerge: 143,
  outerStart: 2197, outerGate: 32, outerEnd: 2387, yellowBoost: 42, outerBoost: 56,
  cutStart: 2256, cutEnd: 2425, cutLip: 64, cutLanding: 80, cutBoost: 119,
  cutGrade: .192, cutRampLength: 16, cutBoostEnd: 2560,
};

export const spiral = {
  lower: 1645, upper: 1867, crest: 1842,
  x: centreX * scale, z: centreZ * scale, radius: radius * scale,
} as const;

export const waveBends = { offCamber: 470, arch: 558, climb: 674, crest: 770, descentEnd: 888 } as const;
// Fork and loop use local road metres. Countdown panels show metres to finish.
export const neonBoards = {
  offCamber: waveBends.offCamber - 18, crest: waveBends.crest - 15,
  spiral: spiral.lower - 47, descent: spiral.upper + 17, jump: NEON.D - 52,
  cut: 2234, cutRamp: 40,
  fork: NEON.A - 57, loop: 83, countdown: [500, 300, 100],
} as const;

// The turn signs pass through the centre HUD just before the bike
// reaches them. Keep the third gate's result visible on the approach.
export function turnHudOpacity(m: number) {
  const nearest = m < NEON.A
    ? Math.min(Math.abs(neonBoards.offCamber - 5 - m), Math.abs(neonBoards.crest - 5 - m))
    : Math.min(Math.abs(neonBoards.spiral - 5 - m), Math.abs(neonBoards.descent - 5 - m), Math.abs(neonBoards.jump - 5 - m));
  return smooth(6, 11, nearest);
}

// The ramp has its own metre scale. Avoid hiding the selection prompt
// for the entire short stretch between C and the left turn.
export function returnHudOpacity(path: NeonPath, m: number) {
  if (path === 'cut') return smooth(6, 11, Math.abs(neonBoards.cutRamp - 5 - m));
  if (path !== 'main') return 1;
  if (m < cutStart) return smooth(6, 10, Math.abs(neonBoards.cut - 5 - m));
  const left = NEON.total - m;
  let opacity = smooth(28, 40, left);
  for (const board of neonBoards.countdown)
    opacity = Math.min(opacity, smooth(11, 19, Math.abs(left - board - 11)));
  return opacity;
}

// Marked induction strips on the main deck. Limits use the integer km/h
// shown on the dash. Lane boundaries refer to the centre of the bike.
export type PrecisionGate = { m: number } & ({ limit: number } | { side: -1 | 1 });
export const waveGates: readonly PrecisionGate[] = [
  { m: 606, side: 1 }, { m: 668, side: -1 }, { m: 730, side: 1 },
];
export const waveEnd = 850;
export const precisionGates: readonly PrecisionGate[] = [
  { m: 132, limit: 75 }, ...waveGates,
  { m: 2522, side: -1 }, { m: 2614, side: 1 },
  { m: 2730, limit: 80 },
];
export const precisionLane = { centre: 3, halfWidth: 1.5 };

// Bank into the spiral and reverse the slope for the downhill left.
// In the earlier wave sector the first hairpin falls away to the outside.
function crossfall(m: number) {
  if (m >= 2490) {
    return -.075 * smooth(2490, 2524, m) * smooth(2554, 2531, m)
      + .075 * smooth(2554, 2575, m) * smooth(2604, 2582, m);
  }
  if (m >= spiral.lower && m <= NEON.D) {
    return -.14 * smooth(spiral.lower, 1680, m) * smooth(spiral.upper, 1832, m)
      + .10 * smooth(spiral.upper, 1901, m) * smooth(1964, 1934, m);
  }
  if (m < waveBends.offCamber || m >= waveEnd) return 0;
  return .12 * smooth(waveBends.offCamber, 493, m) * smooth(546, 517, m)
    + .08 * smooth(750, 785, m) * smooth(waveEnd, 819, m);
}

function waveHeight(m: number) {
  if (m < waveBends.offCamber || m >= waveBends.descentEnd) return 0;
  return 2.5 * smooth(waveBends.offCamber, 510, m) * smooth(waveBends.arch, 510, m)
    + 12 * smooth(waveBends.climb, waveBends.crest, m) * smooth(waveBends.descentEnd, waveBends.crest, m);
}

// A six-metre lift with eased ends. Keep the full width of every junction
// level until the two shoulders have separated, including at the merges.
function rise(m: number, length = 90, ease = length === 90 ? 10 : 14) {
  const t = clamp(m, 0, length);
  const grade = 6 / (length - ease);
  if (t < ease) return grade * t ** 2 / (2 * ease);
  if (t > length - ease) return 6 - grade * (length - t) ** 2 / (2 * ease);
  return grade * (t - ease / 2);
}
const { A, B, D, C, total, lip, landing, split, cutStart, cutEnd, cutLip, cutLanding } = NEON;
const main: TrackDef = {
  id: 'NEON', name: '霓虹枢纽', blurb: '双叶吊桥 · 螺旋爬坡 · 蓄能跃迁',
  closed: false, hw: 6, seed: 370, lead: 24, tail: 24, margin: 24, gates: 3,
  points: path(0, 0, [...approach, ...street, ...spiralLink(), ...bypass, ...home]),
  // Descend from the spiral to D. The safe road dips under L2, then rises
  // again to meet the two possible landings before the descent home.
  bascule: true,
  overpass: spiral,
  deck: m => waveHeight(m) + 18 * smooth(B + 58, spiral.crest, m) - 12 * smooth(spiral.crest, D - 6, m)
    - rise(m - D - 25, 65) + rise(m - C + 90, 65) - rise(m - 2284, 48, 12)
    + 11 * smooth(2428, 2508, m) - 5 * smooth(2535, 2583, m) - 6 * smooth(2626, 2678, m),
  crossfall,
  features: [], zones: [],
};

export const neonRoute = {
  def: main, material: main.blurb,
  sectors: [
    { start: 0, end: 400, name: '光轨直道', bend: { start: 113, end: 253, name: '重刹回头弯' } },
    { start: 400, end: 1020, name: '波浪连弯', bend: { start: waveBends.arch, end: waveEnd, name: '连环 S 弯与坡顶盲弯' } },
    { start: 1020, end: total, name: '盘龙立交', bend: { start: A, end: C, name: '螺旋爬坡与立体分流' } },
  ],
};

const cache = new WeakMap<Course, Record<NeonPath, Course>>();
export function neonRoads(base: Course) {
  const known = cache.get(base);
  if (known) return known;
  function road(points: TrackDef['points'], deck: (m: number) => number, deckGap?: TrackDef['deckGap']) {
    return new Course({ ...main, bascule: false, overpass: undefined, crossfall: undefined, points, deck, deckGap, lead: 8, tail: 8 });
  }
  const violet = road(path(265, -765, jump), m => {
    if (m > lip && m < landing) return 6;
    // The last shared shoulder ends at 164 m. Ease the descent between
    // there and the first contact with the return lanes at 194 m.
    if (m >= landing) return 6 + rise(194 - m, 30, 12);
    return 6 + rise(m - 27, 63) + .85 * smooth(lip - 7, lip + 2, m);
  }, { lip, landing });
  const start = violet.pointAt(violet.startS + lip, 0, { x: 0, z: 0 });
  const fork = violet.pointAt(violet.startS + split, 0, { x: 0, z: 0 });
  // The inner ramp leaves the landing at 12 m. Keep the recovery lane
  // underneath at 6 m, turning out earlier to clear the ramp's descent.
  const merge = [-36, -924];
  // The blue approach faces the mouth of the incoming yellow road. Give
  // that turn its own outbound lane and bring it back on the home bend.
  const out = base.startS + NEON.outerStart, back = base.startS + NEON.outerEnd;
  const outer = road(path(base.x[out] / scale, base.z[out] / scale, [
    [-55, -770, -46, -838, -125, -838],
    [-228, -838, -275, -725, base.x[back] / scale, base.z[back] / scale],
  ]), m => 6 - rise(m - 54, 100));
  // Tangent transitions at both ends of a straight diagonal flight line.
  // Keep the shared shoulders level, including the last part of the runout.
  const from = base.startS + cutStart, to = base.startS + cutEnd;
  const cut = road(path(base.x[from] / scale, base.z[from] / scale, [
    [-151, -764, -163, -746, -178, -732],
    [-272, -732 + 94 * 14 / 15],
    [-287, -732 + 109 * 14 / 15, -309, -621, base.x[to] / scale, base.z[to] / scale],
  ]), m => {
    if (m > cutLip && m < cutLanding) return 3; // Catch net below the gap.
    if (m >= cutLanding) return 5 * smooth(119, 94, m);
    const ramp = Math.max(0, m - cutLip + NEON.cutRampLength);
    return 6 + NEON.cutGrade * ramp ** 2 / (2 * NEON.cutRampLength);
  }, { lip: cutLip, landing: cutLanding });
  const roads = {
    main: base,
    high: road(path(-65, -565, high), m => rise(Math.min(m, 264 - m) - 35, 65)),
    loop: road(path(-65, -565, loop), m => -rise(Math.min(m, 265 - m) - 40)),
    jump: violet,
    yellow: road(path(fork.x / scale, fork.z / scale, [
      [18, -809, -6, -823, -6, -866], [-6, -884],
      [-6, -905, -18, -924, ...merge],
    ]), m => 12 - rise(m - 34, 50)),
    catch: road(path(start.x / scale, start.z / scale, [
      [79, -809], [60, -809, 48, -823, 48, -843], [48, -874],
      [48, -902, 26, -924, -2, -924], merge,
      [-101, -924, -44, -835, -44, -794], [-44, -776, -47, -765, -65, -765],
    ]), () => 6),
    outer, cut,
  };
  cache.set(base, roads);
  return roads;
}

/** Usable half-width, shared by the physical edge and the visible deck. */
export function neonWidth(path: NeonPath, m: number) {
  if (path === 'main') {
    if (m >= 2425) {
      const narrow = Math.max(smooth(2425, 2455, m) * smooth(2510, 2486, m),
        smooth(2534, 2554, m) * smooth(2602, 2582, m), smooth(2626, 2646, m) * smooth(2706, 2682, m));
      return 6 - 1.8 * narrow;
    }
    const throat = Math.min(Math.abs(m - A), Math.abs(m - B), Math.abs(m - D), Math.abs(m - C));
    const runoff = smooth(105, 142, m) * smooth(255, 216, m);
    const width = 6 + 3 * Math.max(smooth(80, 16, throat), runoff);
    const outside = Math.max(NEON_BRIDGE.entry - m, m - NEON_BRIDGE.end);
    return width + (NEON_BRIDGE.halfWidth - width) * smooth(15, 4, outside);
  }
  if (path === 'catch') return 6 + 3 * smooth(75, 30, m);
  if (path === 'yellow') return 6 + 3 * smooth(49, 15, m);
  if (path === 'outer') return 6 + 3 * smooth(52, 22, m);
  if (path === 'cut') return 3.4 + 5 * smooth(39, 0, m) + 2.6 * smooth(104, 135, m);
  // Both bends of the launch ramp need runoff. Taper on the straight
  // after the second bend, leaving the lip and the landing unchanged.
  if (path === 'jump' && m <= lip) {
    const runoff = smooth(12, 23, m) * (1 + smooth(42, 30, m));
    return 6 + (3 + runoff) * smooth(lip, 80, m);
  }
  // Keep a metre of runoff in the downhill reverse bend approaching C.
  if (path === 'jump') return 6 + 3 * smooth(165, split + 5, m)
    + smooth(164, 173, m) * smooth(194, 182, m);
  // The full approach width is still driveable when committing to a ramp.
  return 6 + 3 * smooth(40, 2, m);
}
