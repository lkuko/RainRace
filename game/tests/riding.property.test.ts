import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { Session, STEP } from '../src/race/session';
import { G, idle, STOCK } from '../src/sim/bike';
import { featureLength } from '../src/world/course';

const runs = { seed: 82036, numRuns: 24 };
const tracks = ['COAST', 'PINE', 'QUARRY'] as const;
const rides = { COAST: new Session(), PINE: new Session('PINE'), QUARRY: new Session('QUARRY') };
const gas = { gas: true, brake: false, rear: false, left: false, right: false };
const slide = { ...gas, drift: true };
const range = (min: number, max: number) =>
  fc.integer({ min: Math.round(100 * min), max: Math.round(100 * max) }).map(n => n / 100);

function place(s: Session, at: number, d: number, speed: number, assist = false) {
  s.reset('full');
  s.rockfalls.reset(runs.seed);
  s.assist = assist;
  s.progressive = true;
  s.distance = at - s.course.startS;
  s.bike.place(at, d, speed);
}

it('warns before an outward turn crosses the edge and limits correction on release', () => {
  return fc.assert(fc.property(fc.constantFrom(...tracks), fc.boolean(), fc.boolean(), range(-1, 1), range(0, 20),
    (id, right, progressive, offset, speed) => {
      const s = rides[id], side = right ? 1 : -1;
      const turn = { ...gas, left: !right, right };
      place(s, s.course.startS, offset, speed, true);
      s.progressive = progressive;
      while (!s.nearEdge && !s.fall.active && s.time < 6) s.step(turn);
      expect(s.nearEdge && !s.fall.active).toBe(true);
      while (!s.fall.active && s.time < 8) s.step(turn);
      expect(s.fall).toMatchObject({ active: true, cause: 'edge' });
      expect(s.bike.proj.d).toBeCloseTo(side * s.course.hw, 6);
      // Isolate road assistance from any residual steering and yaw.
      place(s, s.course.startS, side * (s.course.hw - .5), speed, true);
      for (let t = 0; t < 24; t++) s.step(gas);
      expect(Math.abs(s.bike.steer)).toBeLessThanOrEqual(.14);
      expect(s.bike.proj.d * side).toBeGreaterThan(s.course.hw - 1);
      expect(s.fall.active).toBe(false);
      // The canyon walls stay solid when the steering aid is off.
      place(s, s.course.startS, side * (s.course.hw + 0.25 + Math.abs(offset)), speed);
      for (let t = 0; t < 24; t++) s.step(gas);
      if (id === 'QUARRY') {
        expect(s.fall).toMatchObject({ active: true, cause: 'edge', side: -side });
        expect(s.bike.proj.d * side).toBeCloseTo(s.course.hw, 6);
      } else {
        expect(s.fall.active).toBe(false);
        expect(s.bike.proj.d * side).toBeGreaterThan(s.course.hw);
      }
    }), runs);
});

it('a held drift expires, and an interruption cannot recharge it until release with grip', () => {
  return fc.assert(fc.property(range(12, 25), fc.boolean(), fc.integer({ min: 24, max: 96 }),
    fc.constantFrom('release', 'brake', 'rear', 'lift', 'slow'), (speed, assist, ticks, interruption) => {
      const s = rides.PINE, b = s.bike;
      for (const interrupt of [false, true]) {
        // Allow room for the manual slide to travel right before re-engaging.
        place(s, s.course.startS, assist ? 0 : -3, speed, assist);
        for (let t = 0; t < ticks; t++) s.step(slide);
        expect(b.drift).toBeGreaterThan(0);
        if (interrupt) {
          if (interruption === 'lift') b.y += 1;
          if (interruption === 'slow') { b.vx *= 0.25; b.vz *= 0.25; }
          s.step({ ...slide, drift: interruption !== 'release', brake: interruption === 'brake', rear: interruption === 'rear' });
          expect(b.driftRecovering).toBe(true);
        }
        // At most 2.1 s of momentum, then 1 / 3.6 s to roll upright.
        const deadline = (interrupt ? s.time : 2.1) + 1 / 3.6 + 2 * STEP;
        let renewed = false;
        while (s.time < 3.5 && !s.fall.active) {
          s.step(slide);
          if (s.time > deadline) renewed ||= b.drift !== 0 || !b.driftRecovering;
        }
        expect(s.fall.active || renewed).toBe(false);
        s.step(gas);
        for (let t = 0; t < 0.5 / STEP; t++) s.step(slide);
        expect(b.drift).toBe(1);
      }
    }), runs);
});

it('both quarry ramps launch a fast bike under gravity but keep slow approaches grounded', () => {
  const { bike: b, course } = rides.QUARRY;
  const ramps = course.def.features.filter(f => f.type === 'table');
  expect(ramps).toHaveLength(2);
  return fc.assert(fc.property(range(-0.5, 0.5), range(7, 8), range(19, 24), (offset, slow, fast) => {
    b.spec.assist = STOCK.assist;
    for (const f of ramps) for (const speed of [slow, fast]) {
      b.place(f.s - 3, offset, speed);
      const control = { ...idle(), throttle: speed === fast ? 1 : 0.22 };
      const end = f.s + featureLength(f) + 12;
      let peakAir = 0, error = 0;
      for (let t = 0; t < 8 / STEP && b.proj.s < end; t++) {
        const flying = !b.grounded, vy = b.vy;
        b.step(STEP, control);
        if (flying && !b.grounded) error = Math.max(error, Math.abs(b.vy - (vy - G * STEP)));
        peakAir = Math.max(peakAir, b.air);
      }
      expect(b.proj.s).toBeGreaterThanOrEqual(end);
      expect(error).toBeLessThan(1e-6);
      expect(b.grounded).toBe(true);
      if (speed === fast) expect(peakAir).toBeGreaterThan(0.4);
      else expect(peakAir).toBe(0);
    }
  }), runs);
});

it('every bar distinguishes an early slide and a bypass from a late or upright entry', () => {
  for (const s of Object.values(rides)) expect(s.course.bars).toHaveLength(3);
  return fc.assert(fc.property(range(19, 23.5), range(3.2, 3.45), range(10.5, 11.5), range(1.5, 3),
    (speed, offset, early, late) => {
      for (const s of Object.values(rides)) for (const bar of s.course.bars) {
        const cross = (gap: number, d: number, drift: boolean) => {
          place(s, bar.s - gap, d, speed);
          const input = drift ? slide : gas;
          while (s.time < 2 && s.bike.proj.s < bar.s + 1 && !s.fall.active) s.step(input);
          if (!s.fall.active) expect(s.bike.proj.s).toBeGreaterThanOrEqual(bar.s + 1);
          return s.fall.active ? s.fall.cause : s.style.flash;
        };
        const lane = bar.side * offset;
        expect(cross(early, lane, true)).toContain('侧滑过杆');
        expect(cross(late, lane, true)).toBe('bar');
        expect(cross(late, lane, false)).toBe('bar');
        // A bypass may still earn an unrelated bonus (e.g. a clean water crossing).
        expect(cross(early, 0, false)).not.toContain('侧滑过杆');
        expect(s.fall.active).toBe(false);
      }
    }), { ...runs, numRuns: 8 });
});

it('solid quarry boulders knock riders down on impact across approach speeds', () => {
  const s = rides.QUARRY;
  expect(s.course.rocks.length).toBeGreaterThan(0);
  return fc.assert(fc.property(range(8, 27.5), range(-0.25, 0.25), range(4, 6), (speed, offset, gap) => {
    for (const rock of s.course.rocks) {
      place(s, rock.s - gap, rock.d + offset, speed);
      while (s.time < 1 && s.bike.proj.s < rock.s + 1 && !s.fall.active) s.step(gas);
      expect(s.fall).toMatchObject({ active: true, cause: 'rock' });
    }
  }), runs);
});
