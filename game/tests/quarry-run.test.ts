import { expect, it } from 'vitest';
import { FALL_DURATION, RECOVERY_PENALTY } from '../src/race/fall';
import { Pack } from '../src/race/pack';
import { sampleRouteEffects } from '../src/race/route-effects';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { cutMetres, QUARRY, quarryBuffer } from '../src/world/quarry-route';

const go = { gas: true, left: false, right: false, rear: false, brake: false };
const { split, merge, brakes, dust, water } = QUARRY;

it('joins the shorter, narrower trail to both tangents of the haul road', () => {
  const { main, cut } = new Session('QUARRY').quarry!;
  expect(cut.hw).toBeLessThan(main.hw);
  expect(cut.finishS - cut.startS).toBeLessThan(merge - split);
  for (const [m, j] of [[split, cut.startS], [merge, cut.finishS]]) {
    const i = main.startS + m;
    expect(Math.hypot(main.x[i] - cut.x[j], main.z[i] - cut.z[j])).toBeLessThan(.1);
    expect(Math.abs(main.yawAt(i) - cut.yawAt(j))).toBeLessThan(.025);
    for (const d of [-2, 0, 2]) expect(main.surface(i, d)).toBeCloseTo(cut.surface(j, d), 2);
  }
});

it('keeps the four AI on the main road and rejoins before the wash and dust bend', () => {
  const s = new PacedSession('QUARRY');
  const ride = (shortcut: boolean) => {
    s.reset('race');
    s.rockfalls.reset(27);
    const pack = new Pack(s, 4), cues = new Set<string>();
    let entered = false, wet = false;
    for (let i = 0; i < 110 / STEP && !s.finished; i++) {
      const m = s.distance;
      s.step({ ...go, left: shortcut && m >= 62 && m < 64 }, pack.leadS);
      pack.step();
      entered ||= s.quarry!.taking;
      if (m >= water[0] && m <= water[1]) wet ||= s.wet;
      if (i % 12 === 0 && s.roadCue) cues.add(s.roadCue.id);
    }
    pack.settle();
    expect(entered).toBe(shortcut);
    expect(s.bike.course).toBe(s.course);
    expect(s.bike.terrain).toBe(s.terrain);
    expect(s.finished && wet).toBe(true);
    expect(s.recoveries).toBe(0);
    expect(s.results.map(r => r.index)).toEqual([0, 1, 2]);
    expect(cues.has('cut-merge')).toBe(shortcut);
    expect(cues.has('brake-' + brakes[0])).toBe(!shortcut);
    for (const id of ['cut-entry', 'rockfall', 'wash', 'brake-' + brakes[1], 'dust-bend'])
      expect(cues.has(id), id).toBe(true);
    expect(pack.riders).toHaveLength(4);
    for (const r of pack.riders) {
      expect(r.bike.course).toBe(s.course);
      expect(r.finishTime).not.toBeNull();
      expect(r.recoveries).toBe(0);
    }
    return s.time;
  };
  const main = ride(false);
  expect(ride(true)).toBeLessThan(main);
  for (const t of [0, 45, 90]) {
    expect(sampleRouteEffects('QUARRY', (water[0] + water[1]) / 2, t).dust).toBeLessThan(.2);
    expect(sampleRouteEffects('QUARRY', (dust[0] + dust[1]) / 2, t).dust).toBeGreaterThan(.7);
  }
});

it('finishes a sprint on the selected road without warning about hazards past its arch', () => {
  const s = new PacedSession('QUARRY'), { cut } = s.quarry!;
  for (const tap of [split - 60, split - 1, split + 1]) {
    s.reset('sprint');
    s.rockfalls.reset(27);
    let warned = false, arch = false;
    for (let i = 0; i < 30 / STEP && !s.finished; i++) {
      s.step({ ...go, left: s.distance >= tap && s.distance < tap + 1 });
      warned ||= s.roadCue?.id === 'rockfall';
      arch ||= s.roadCue?.id === 'cut-finish';
    }
    const taking = tap < split;
    expect([s.finished, s.distance, s.recoveries]).toEqual([true, 400, 0]);
    expect([s.quarry!.taking, warned, arch]).toEqual([taking, taking, taking]);
    const at = taking ? cut.startS + cutMetres(cut, 400) : s.course.startS + 400;
    expect(Math.abs(s.bike.proj.s - at)).toBeLessThan(.3);
  }
});

it('ignores held turns and slide inputs and allows a right tap to cancel the shortcut', () => {
  const s = new PacedSession('QUARRY');
  for (const key of ['held', 'drift', 'rear', 'cancel']) {
    s.reset();
    for (let i = 0; i < 15 / STEP && s.distance < split + 30; i++) {
      const m = s.distance;
      const left = key === 'held' ? m >= 41 && m < 49 : m >= 62 && m < 64;
      s.step({ ...go, left, right: key === 'cancel' && m >= 76 && m < 78,
        drift: key === 'drift' && left, rear: key === 'rear' && left });
    }
    expect(s.distance).toBeGreaterThanOrEqual(split + 30);
    expect(s.quarry!.leaving, key).toBe(false);
  }
});

it('keeps a late reference turn inside the shared entrance from either side of the main road', () => {
  const s = new PacedSession('QUARRY');
  for (const m of [split - 10, split - 1]) for (const d of [-3, 3]) for (const speed of [14, 24]) {
    s.reset('sprint');
    s.distance = m;
    s.bike.place(s.course.startS + m, d, speed);
    for (let i = 0; i < 10 / STEP && s.distance < 200 && !s.fall.active; i++)
      s.step({ ...go, left: i < 9 });
    expect(s.distance).toBeGreaterThanOrEqual(200);
    expect(s.quarry!.taking).toBe(true);
    expect(s.fall.active).toBe(false);
  }
});

it.each([true, false])('uses the widened gravel entrance when the bike crosses the main edge, assist=%s', assist => {
  const s = new Session('QUARRY'), { main, cut } = s.quarry!;
  s.assist = assist;
  expect([5, 17, 24, 32, 56].map(m => quarryBuffer(cut, cut.startS + m, 1))).toEqual([0, 1.35, 1.35, 1.35, 0]);
  s.bike.place(main.startS + split + 21, -main.hw + .1, 13);
  expect(s.nearEdge).toBe(false);
  s.bike.place(main.startS + split + 34, -main.hw + .1, 13);
  expect(s.nearEdge).toBe(true);
  s.distance = split + 16;
  s.bike.place(main.startS + s.distance, -main.hw - .08, 13);
  s.step(go);
  expect(s.bike.course).toBe(cut);
  expect(Math.abs(s.bike.proj.d)).toBeGreaterThan(cut.hw);
  expect(s.quarry!.clearance).toBeGreaterThan(0);
  expect(s.fall.active).toBe(false);
});

it('lets manual riders ease off, follow the violet stakes and straighten out after the first bend', () => {
  const s = new Session('QUARRY');
  s.assist = false;
  for (const speed of [18, 24]) {
    s.reset('sprint');
    s.distance = 80;
    s.bike.place(s.course.startS + 80, 0, speed);
    for (let i = 0; i < 11 / STEP && s.distance < 200 && !s.fall.active; i++) {
      const m = s.distance;
      const brake = speed === 24 && m > split - 5 && m < split;
      const turning = !s.quarry!.taking || s.bike.proj.s - s.bike.course.startS < (speed === 24 ? 60 : 55);
      s.step({ ...go, gas: !brake && (m < split || m >= split + 30), brake, left: m >= split && turning });
    }
    expect(s.quarry!.taking).toBe(true);
    expect(s.distance).toBeGreaterThanOrEqual(200);
    expect(s.recoveries).toBe(0);
    expect(s.fall.active).toBe(false);
  }
});

it('lets manual riders stay on the left of the main road past the split', () => {
  const s = new Session('QUARRY');
  s.assist = false;
  for (const d of [-3, -4.5]) {
    s.reset();
    s.distance = split - 1;
    s.bike.place(s.course.startS + s.distance, d, 21);
    for (let i = 0; i < 4 / STEP && s.distance < split + 48 && !s.fall.active; i++) {
      s.step(go);
      expect(s.quarry!.taking).toBe(false);
    }
    expect(s.distance).toBeGreaterThanOrEqual(split + 48);
    expect(s.fall.active).toBe(false);
  }
});

it('keeps a late high-speed tap on the haul road instead of aiming into the divider', () => {
  const s = new PacedSession('QUARRY');
  s.distance = split - 1;
  s.bike.place(s.course.startS + s.distance, 3, 28);
  expect(s.roadCue?.text).toContain('白桩');
  for (let i = 0; i < 6 / STEP && s.distance < 190 && !s.fall.active; i++) s.step({ ...go, left: i < 9 });
  expect(s.distance).toBeGreaterThanOrEqual(190);
  expect(s.bike.course).toBe(s.course);
  expect(s.fall.active).toBe(false);
  expect(s.quarry!.clearance).toBeGreaterThan(0);
});

it('keeps the shared apron open and clamps to its outer edges at both trail junctions', () => {
  const s = new Session('QUARRY'), { main, cut } = s.quarry!;
  for (const at of [cut.startS + 5, cut.finishS - 5]) for (const side of [-1, 1]) {
    s.reset();
    s.quarry!.select(split - 1, true, -1, false);
    s.bike.place(main.startS + split, 0, 15);
    s.quarry!.advance(true);
    s.bike.place(at, side * (cut.hw + 1), 12);
    s.step(go);
    expect(s.fall.active).toBe(false);
    s.bike.place(at, side * (main.hw + .35), 12);
    s.step(go);
    expect(s.fall).toMatchObject({ active: true, cause: 'edge', side: -side });
    expect(s.quarry!.clearance).toBeCloseTo(0, 5);
  }
});

it('uses actual steering to enter manually, restores the trail locally and resets practice to the main road', () => {
  const s = new Session('QUARRY'), { cut } = s.quarry!;
  s.assist = false;
  s.distance = split - 16;
  s.bike.place(s.course.startS + s.distance, 0, 13);
  for (let i = 0; i < 4 / STEP && !s.quarry!.taking; i++) s.step({ ...go, left: s.distance >= split });
  expect(s.bike.course).toBe(cut);
  expect(Math.abs(s.bike.proj.d)).toBeLessThan(cut.hw);
  s.recover();
  expect(s.bike.course).toBe(cut);
  expect(s.bike.proj.s).toBeCloseTo(cut.startS + cutMetres(cut, s.distance), 1);
  s.reset('practice', 1);
  expect(s.distance).toBe(400);
  expect(s.bike.course).toBe(s.course);
  expect(s.bike.terrain).toBe(s.terrain);
});

it('stops manual steering at either trail edge and remounts on the same trail', () => {
  const s = new Session('QUARRY'), { cut } = s.quarry!;
  s.assist = false;
  for (const [speed, side] of [[6, -1], [8, 1], [13, 1], [17, 1], [22, 1]]) {
    s.reset();
    s.distance = split - 16;
    s.bike.place(s.course.startS + s.distance, 0, speed);
    for (let i = 0; i < 8 / STEP && !s.fall.active; i++) s.step({ ...go, left: s.distance >= split });
    expect(s.bike.course).toBe(cut);
    expect(s.fall).toMatchObject({ active: true, cause: 'edge', side: -side });
    expect(s.bike.proj.d).toBeCloseTo(side * (cut.hw + quarryBuffer(cut, s.bike.proj.s, side)), 6);
    expect(s.quarry!.clearance).toBeCloseTo(0, 6);
    for (let i = 0; i < Math.round(FALL_DURATION / STEP); i++) s.step(go);
    expect([s.fall.active, s.recoveries, s.penalty]).toEqual([false, 1, RECOVERY_PENALTY]);
    expect(s.bike.course).toBe(cut);
    expect(Math.abs(s.bike.proj.d)).toBeLessThan(.01);
  }
});

it.each([false, true])('allows gravel runoff only outside each bend and stops at its far edge with assist=%s', assist => {
  const s = new Session('QUARRY'), c = s.course;
  s.assist = assist;
  for (const [m, outer] of [[420, 1], [710, -1]]) {
    const run = (d: number) => {
      s.reset();
      s.distance = m;
      s.bike.place(c.startS + m, d, 14);
      s.step(go);
    };
    run(outer * (c.hw + .6));
    expect(s.fall.active).toBe(false);
    run(-outer * (c.hw + .6));
    expect(s.fall).toMatchObject({ active: true, cause: 'edge' });
    expect(s.bike.proj.d).toBeCloseTo(-outer * c.hw);
    run(outer * (c.hw + 2.3));
    expect(s.fall).toMatchObject({ active: true, cause: 'edge' });
    expect(s.bike.proj.d).toBeCloseTo(outer * (c.hw + 2));
  }
});
