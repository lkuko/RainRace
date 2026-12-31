import { describe, expect, it } from 'vitest';
import { Session, STEP, type RiderInput } from '../src/race/session';
import { PacedSession } from './paced-session';
import { NEON, neonWidth, precisionGates } from '../src/world/neon';

const { C, cutStart, cutEnd, cutLip, cutLanding, cutBoost } = NEON;
const gas = { gas: true, brake: false, rear: false, left: false, right: false };
const tap = (m: number) => ({ ...gas, left: m >= C + 8 && m < C + 12 });

function approach() {
  const s = new PacedSession('NEON');
  s.reset('practice', 2);
  s.neon!.checkpoint = 'C';
  s.distance = C + 8;
  s.bike.place(s.course.startS + s.distance, 0, 24);
  return s;
}

function run(s: Session, end: number, controls: (m: number) => RiderInput = tap) {
  let smallest = Infinity, largest = 0, air = 0, cut = false;
  for (let i = 0; i < 40 / STEP && !s.fall.active && s.distance < end; i++) {
    const m = s.distance;
    s.step(controls(m));
    smallest = Math.min(smallest, s.distance - m);
    largest = Math.max(largest, s.distance - m);
    if (s.neon!.path === 'cut') {
      cut = true;
      air = Math.max(air, s.bike.air);
    }
  }
  expect(smallest).toBeGreaterThanOrEqual(0);
  expect(largest).toBeLessThan(.6);
  return { cut, air };
}

describe('Neon return viaduct', () => {
  it('narrows in three places, opens at every gate and banks into both downhill bends', () => {
    const c = approach().course;
    for (const m of [2460, 2560, 2660]) expect(neonWidth('main', m)).toBeCloseTo(4.2);
    for (const { m } of precisionGates.slice(-3)) {
      for (const offset of [-12, 0, 12]) expect(neonWidth('main', m + offset)).toBe(6);
    }
    expect([2425, 2510, 2535, 2583, 2626, 2678].map(m => c.surface(c.startS + m, 0)))
      .toEqual([0, 11, 11, 6, 6, 0]);
    for (const [m, side] of [[2525, 1], [2575, -1]]) {
      const i = c.startS + m;
      expect(c.k[i] * side).toBeGreaterThan(.015);
      expect(c.surface(i, side * 3)).toBeLessThan(c.surface(i, 0) - .2);
    }
  });

  it('offers a shorter line with a physical opening before all three home gates', () => {
    const s = approach(), { cut, main } = s.neon!.roads;
    const length = cut.finishS - cut.startS;
    expect(cutEnd - cutStart - length).toBe(16);
    expect(cutEnd).toBeLessThan(precisionGates[4].m);
    for (const [m, at] of [[0, cutStart], [length, cutEnd]]) {
      const k = cut.startS + m, j = main.startS + at;
      expect(Math.hypot(cut.x[k] - main.x[j], cut.y[k] - main.y[j], cut.z[k] - main.z[j])).toBeLessThan(.03);
    }
    expect(cutLanding - cutLip).toBe(16);
    run(s, cutStart + 10);
    expect(s.bike.course).toBe(cut);
    for (const m of [cutLip + .1, cutLanding - .1]) {
      const p = cut.pointAt(cut.startS + m, 0, { x: 0, z: 0 });
      expect(s.bike.terrain.height(p.x, p.z)).toBeLessThan(cut.surface(cut.startS + cutLanding, 0) - 1);
    }
  });

  it('clears the gap under throttle, awards the ring only after landing and rejoins without a timing jump', () => {
    const s = approach(), n = s.neon!;
    // Sample the flat landing before the descent to the ring.
    const { air } = run(s, cutStart + 100);
    expect(air).toBeGreaterThan(.7);
    expect(s.bike.grounded).toBe(true);
    expect(n.gateActive).toBe(false);
    expect(s.bike.proj.s - n.roads.cut.startS).toBeLessThan(cutBoost);
    run(s, cutEnd + 3);
    expect(n.path).toBe('main');
    expect(n.gateLeft + s.distance).toBeCloseTo(NEON.cutBoostEnd);
    expect(n.checkpoint).toBe('C');
    expect(n.precision.passes.size).toBe(0);
    run(s, 2740, m => ({ ...gas, left: m >= 2484 && m < 2523, right: m >= 2576 && m < 2615,
      brake: m >= 2718 && m < 2729 }));
    expect([...n.precision.passes.keys()]).toEqual([2522, 2614, 2730]);
    expect([...n.precision.passes.values()].every(pass => pass.clean)).toBe(true);
    expect(n.gateActive).toBe(false);
    expect(s.recoveries + s.penalty).toBe(0);
  });

  it.each([2306, 2314, 2318])('catches a short launch after braking at %i m and allows another choice from C', brakeAt => {
    const s = approach(), n = s.neon!;
    run(s, cutEnd, m => ({ ...tap(m), brake: m >= brakeAt }));
    expect(s.fall.cause).toBe('bridge');
    expect(n.bridgeFall).toBe('cut');
    expect(n.gateActive).toBe(false);
    for (let i = 0; i < 5 / STEP && s.fall.active; i++) s.step(gas);
    expect(s.distance).toBe(C - 4);
    expect([n.path, n.checkpoint, n.bridgeFall, s.penalty]).toEqual(['main', 'C', undefined, 3]);
    const retry = brakeAt === 2314;
    expect(run(s, cutEnd + 2, retry ? tap : () => gas).cut).toBe(retry);
    expect(s.distance).toBeGreaterThan(cutEnd);
    expect(s.fall.active).toBe(false);
    expect(n.gateActive).toBe(retry);
  });

  it.each(['cancel', 'held', 'skipped C'])('keeps the rider on the main deck after %s', scenario => {
    const s = approach(), n = s.neon!;
    if (scenario === 'skipped C') n.checkpoint = 'B';
    if (scenario === 'held') {
      s.distance = C - 7;
      s.bike.place(s.course.startS + s.distance, 0, 22);
    }
    const { cut } = run(s, cutEnd + 1, m => ({
      ...gas, left: scenario === 'held' || tap(m).left,
      right: scenario === 'cancel' && m > C + 20 && m < C + 24,
    }));
    expect(cut).toBe(false);
    expect(s.distance).toBeGreaterThan(cutEnd);
    expect(n.gateActive).toBe(false);
  });

  it('takes the inside shoulder and flies the diagonal with manual steering', () => {
    const s = approach(), n = s.neon!, b = s.bike, c = n.roads.cut;
    s.assist = false;
    let turn = 0, tick = 0;
    const result = run(s, cutEnd + 1, m => {
      // Sample steering at 20 Hz and use only ordinary left/right presses.
      const track = m < cutStart - 8 ? s.course : c;
      const at = n.path === 'cut' ? b.proj.s : track.startS + m - (track === c ? cutStart : 0);
      const aim = track.pointAt(at + 11, 0, { x: 0, z: 0 });
      const error = Math.sin(b.yaw - Math.atan2(b.x - aim.x, b.z - aim.z));
      if (tick++ % 6 === 0) turn = Math.abs(error) > .06 ? Math.sign(error) : 0;
      const speed = m < 2280 ? 19 : m > 2376 ? 15 : 24;
      return { ...gas, left: turn < 0, right: turn > 0, gas: b.speed < speed, brake: b.speed > speed + 1.2 };
    });
    expect(result.air).toBeGreaterThan(.6);
    expect(s.distance).toBeGreaterThan(cutEnd);
    expect(n.path).toBe('main');
    expect(s.fall.active).toBe(false);
  });
});
