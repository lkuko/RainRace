import { lerp, Noise2, smooth } from '../core/math';
import { COAST_PATH, coastWidth } from '../world/coast';
import type { Course } from '../world/course';
import { startRunoff } from '../world/fork';

const rock = new Noise2(409);
const soil = new Noise2(723);
export const CANAL = { start: 446, end: 1018, inner: 6.44, outer: 10.4, water: .33 };

// The sea is at y = 0. Measure from the bank of the passing lane, so
// widening the road never flattens the cove or exposes the mesh edge.
export function shoreline(m: number) {
  const cove = 16.1 + 2.8 * Math.sin(m * .053) + 3.1 * rock.at(m / 17, 4.25) + 1.35 * rock.at(m / 4, 7);
  const canal = smooth(429, 445, m) * smooth(1034, 1019, m);
  return Math.max(12.6 + canal * 2, Math.min(21, cove)) + coastWidth(m) - 5;
}

// Fractured ledges above the water alternate with gently shelving beaches.
function foreshore(m: number, across: number, h: number, widening: number) {
  const edge = shoreline(m) - widening;
  const cut = smooth(433, 445, m) * smooth(1032, 1019, m);
  const start = lerp(6.2 + startRunoff(m), 9.6, cut);
  const u = (across - start) / (edge - start);
  if (u <= 0) return h;
  if (u >= 1) return -Math.min(2, (u - 1) * 5);
  const shelf = smooth(-.52, .56, rock.at(m / 40, .56));
  const slope = lerp(smooth(0, .78, u) * .81 + u * .19, smooth(.32, 1.09, u) * .86 + u * .14, shelf);
  const scree = soil.at(m / 6, across / 3) * 1.25 + rock.at(m / 2.5, across / 1.7) * .67;
  const bank = h * (1 - slope) + (scree - .2) * smooth(0, .27, u);
  return Math.max(.56 * (1 - u), bank * smooth(1, .83, u));
}

// Broad coastal ridges with gullies running down towards the road. A soft
// foot at the base preserves the foundations of the canal and gate signs.
function upland(m: number, x: number) {
  const ridge = smooth(-.62, .58, rock.at(m / 95, x / 61) + .23 * Math.sin(m * .074));
  const high = smooth(65, 210, m) * (.68 + .32 * smooth(700, 810, m));
  const cut = 11 + 3 * soil.at(m / 38, 1.3);
  const fold = rock.fbm(m / 18 + x * .043, x / 23, 3);
  const summit = 8.5 + (9 + 14 * high) * ridge + 5 * fold;
  const rubble = .44 * soil.at(m / 3.1, x / 2.2) + 1.35 * rock.at(m / 10, x / 5);
  return smooth(6, 11, x) * (1.05 + rubble * .62)
    + smooth(cut, 24, x) * (2 + 6 * ridge + 4.8 * fold + rubble)
    + smooth(18, 40, x) * summit;
}

function saltMarsh(m: number, d: number, span: number) {
  const bed = .48 + .9 * soil.fbm(m / 22, d / 17, 3) + .16 * rock.at(m / 6, d / 4);
  // Two winding tidal creeks braid together between the island meadows.
  const inlet = span * (.44 + .18 * Math.sin(m / 34)) + 4.2 * soil.at(m / 24, 3);
  const spur = span * (.57 + .19 * Math.sin(m / 23 + .4));
  const width = 11 + 5 * rock.at(m / 40, 1.3);
  return bed - 1.45 * smooth(width, 1, Math.abs(d - inlet)) - .87 * smooth(9, .5, Math.abs(d - spur));
}

/** Visual relief outside the road. h is the rideable surface, including
 * both branch profiles. Keep a full shoulder around each wheel corridor. */
export function coastBank(course: Course, s: number, d: number, h: number, offset: number) {
  const m = s - course.startS;
  const widening = coastWidth(m) - 5;
  if (Math.abs(d) <= 6 + widening) return h;
  if (d < 0) {
    const bank = foreshore(m, -d - widening, h, widening);
    // Cut the bed below the canal's water even on the outside of banked turns.
    const { start, end, inner, outer, water } = CANAL;
    if (m <= start - 2 || m >= end + 2 || d <= -12) return bank;
    const bed = smooth(start - 2, start, m) * smooth(end + 2, end, m)
      * smooth(6, inner - .09, -d) * smooth(12, outer + .1, -d);
    return bank + bed * Math.min(0, course.surface(s, 0) + water - .65 - bank);
  }
  if (d < offset) {
    if (m < COAST_PATH.entry) return h;
    const inlet = smooth(6 + widening, 23, d) * smooth(4.25, 15, offset - d) * smooth(15, 36, offset);
    return lerp(h, saltMarsh(m, d, offset), inlet);
  }
  // Use the outermost shoulder. Neither the bridge nor the causeway
  // should turn into a deep trench when the two routes run far apart.
  const x = d - Math.max(widening, offset + COAST_PATH.width - 5) - startRunoff(m);
  if (x <= 6) return h;
  // Runoff cuts across the long slope above the tide gate. Fade into
  // the existing ridge at the top and keep the gauge footings level.
  const cut = smooth(15, 34, offset) * smooth(6, 9, x) * smooth(16, 12, x);
  const gullies = cut * (1.6 * soil.at(m / 7 + x * .08, x / 5) + .6 * rock.at(m / 2.4, x / 2.5));
  return h + upland(m, x) + gullies;
}
