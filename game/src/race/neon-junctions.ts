import type { Bike } from '../sim/bike';
import type { Course } from '../world/course';
import { NEON, type NeonPath, type neonRoads } from '../world/neon';

// Only adjacent arms of the same junction can share asphalt. A negative
// span runs upstream from a merge. The bounds exclude unrelated overpasses.
type Arm = [path: NeonPath, anchor: number, span: number];
type Roads = ReturnType<typeof neonRoads>;
const byCourse = new WeakMap<Course, { roads: Roads; joins: Arm[][] }>();

export function junctions(roads: Roads) {
  const cached = byCourse.get(roads.main);
  if (cached) return cached.joins;
  const { A, B, D, C, split, yellowMerge, outerEnd, loopExit, cutStart, cutEnd } = NEON;
  const end = (p: NeonPath) => roads[p].finishS - roads[p].startS;
  const joins: Arm[][] = [
    [['main', A, 36], ['high', 0, 35], ['loop', 0, 40]],
    [['main', D, 25], ['jump', 0, 27]],
    [['jump', split, 33], ['yellow', 0, 34]],
    [['catch', yellowMerge, -25], ['yellow', end('yellow'), -24]],
    [['main', loopExit, -50], ['loop', end('loop'), -40]],
    [['main', B, -36], ['high', end('high'), -35]],
    [['main', C, -25], ['jump', end('jump'), -25], ['catch', end('catch'), -48], ['outer', 0, 46]],
    [['main', outerEnd, -60], ['outer', end('outer'), -60]],
    [['main', cutStart, 35], ['cut', 0, 35]],
    [['main', cutEnd, -34], ['cut', end('cut'), -34]],
  ];
  const network = { roads, joins };
  for (const road of Object.values(roads)) byCourse.set(road, network);
  return joins;
}

// The through deck continues past the junction. A wheel on the outside
// of a curved merge can cross its gate before crossing the branch end.
export const onArm = (m: number, at: number, span: number, overlap = 0) =>
  span > 0 ? m >= at - overlap && m <= at + span : m >= at + span && m <= at + overlap;

// Called only for nearby bikes. Two timing paths can already share asphalt
// before their timing cursors transfer, or still share it just after a fork.
export function shareDeck(a: Bike, b: Bike) {
  const ca = a.course, cb = b.course;
  if (ca === cb) {
    // Both the stacked spiral and the lap seam overlap in plan.
    return !ca.def.overpass || Math.abs(a.proj.s - b.proj.s) <= 10;
  }
  const network = byCourse.get(ca);
  if (!network || network !== byCourse.get(cb)) return false;
  const ma = a.proj.s - ca.startS, mb = b.proj.s - cb.startS;
  for (const arms of network.joins) {
    let onA = false, onB = false;
    for (const [path, at, span] of arms) {
      const road = network.roads[path];
      if (road === ca) onA = onArm(ma, at, span, 3);
      if (road === cb) onB = onArm(mb, at, span, 3);
    }
    if (onA && onB) {
      return Math.abs(ca.surface(a.proj.s, a.proj.d) - cb.surface(b.proj.s, b.proj.d)) <= .05;
    }
  }
  return false;
}
