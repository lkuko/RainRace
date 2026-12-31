import { Course } from './course';
import { smooth } from '../core/math';
import { roadClearance } from './fork';
import { QUARRY } from './quarry';

export { QUARRY };

const cuts = new WeakMap<Course, Course>();

/** The shortcut turns back past the start and cannot be expressed as a
 * lateral offset of the haul road. Match both tangents at the junctions. */
export function quarryCut(main: Course) {
  const cached = cuts.get(main);
  if (cached) return cached;
  const start = main.startS + QUARRY.split, end = main.startS + QUARRY.merge;
  const at = (i: number, along: number): [number, number, number] =>
    [main.x[i] + along * main.tx[i], main.y[i], main.z[i] + along * main.tz[i]];
  const cut = new Course({
    ...main.def, quarryCut: true, hw: QUARRY.cutHalfWidth, lead: 10, tail: 10, seed: 727,
    features: [], zones: [{ s: 0, len: 520, kind: 'LOOSE' }],
    points: [
      at(start, 0), at(start, 7), [122, 29, -2], [136, 29, -12],
      [141, 29, -29], [135, 29, -48], [108, 28, -73], [73, 26, -102],
      [53, 24, -140], [48, 23, -179], [60, 22, -220], [89, 20, -258],
      [128, 20, -283], [168, 21, -297], [201, 21, -301], [222, 21, -303],
      at(end, -8), at(end, 0),
    ],
  });
  cuts.set(main, cut);
  return cut;
}

export const cutMetres = (cut: Course, timing: number) =>
  (timing - QUARRY.split) * (cut.finishS - cut.startS) / (QUARRY.merge - QUARRY.split);
export const timingMetres = (cut: Course, local: number) =>
  QUARRY.split + local * (QUARRY.merge - QUARRY.split) / (cut.finishS - cut.startS);

/** The dirt apron widens into the first turn, then tapers to trail width.
 * Use the same boundary for the tyres, ridge, reflectors and replay checks. */
export function quarryBuffer(c: Course, s: number, d: number) {
  const m = s - c.startS;
  if (c.def.quarryCut) return 1.35 * smooth(5, 17, m) * smooth(56, 32, m);
  if (s >= c.fork.start) return 0;
  return 2 * smooth(0, 16, c.fork.start - s) * smooth(.003, .012, -Math.sign(d) * c.sample(c.k, s));
}

export function quarryClearance(c: Course, s: number, d: number) {
  return roadClearance(c.fork, s, d, c.hw) + quarryBuffer(c, s, d);
}
