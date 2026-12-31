import { describe, expect, it } from 'vitest';
import { Session, STEP, type RiderInput } from '../src/race/session';
import { PacedSession } from './paced-session';
import { signalAt, StreetLimit } from '../src/race/neon-run';
import { FRONT_REACH } from '../src/sim/bike';
import { NEON, neonWidth } from '../src/world/neon';
import { NEON_BRIDGE } from '../src/world/neon-bridge';
import { buildTerrain } from '../src/world/terrain';

const { A, B, C, D, total, lip, landing, signal } = NEON;
const go = { gas: true, brake: false, rear: false, left: false, right: false };

function ride(s: Session, until: () => boolean, input: () => RiderInput = () => go) {
  for (let i = 0; i < 175 / STEP && !s.finished && !s.fall.active && !until(); i++) s.step(input());
  expect(s.fall.active, 'unexpected fall at ' + s.distance).toBe(false);
  expect(until()).toBe(true);
}

function practice() {
  const s = new PacedSession('NEON');
  s.reset('practice', 2);
  return s;
}

function lateApproach(brakeSeconds: number) {
  const s = practice(), n = s.neon!;
  ride(s, () => n.bridge.mode === 'raising');
  for (let i = 0; i < brakeSeconds / STEP; i++) s.step({ ...go, brake: true });
  ride(s, () => n.bridge.mode === 'secured');
  return s;
}

describe('Neon Hub', () => {
  it('closes the lap and keeps both crossing decks independent at the same world position', () => {
    const s = practice();
    const { main, high, loop, jump } = s.neon!.roads;
    const a = main.startS, b = main.finishS;
    expect(b - a).toBe(total);
    expect(Math.hypot(main.x[a] - main.x[b], main.z[a] - main.z[b])).toBeLessThan(.01);
    expect(Math.min(...loop.y)).toBe(-6);
    expect(Math.max(...high.y)).toBe(6);
    expect(jump.surface(jump.startS + landing, 0)).toBe(12);
    expect(landing - lip).toBe(20);
    expect(neonWidth('jump', landing)).toBe(9);
    const upper = buildTerrain(high);
    for (const m of [103, 161]) {
      const { x, z } = high.pointAt(high.startS + m, 0, { x: 0, z: 0 });
      const below = main.project(x, z, -1, { s: 0, d: 0, i: 0 });
      expect(Math.abs(below.d)).toBeLessThan(4);
      expect(upper.height(x, z) - s.terrain.height(x, z)).toBeGreaterThan(5.8);
    }
  });

  it.each([
    [false, 'blue'], [true, 'blue'], [false, 'purple'], [true, 'purple'], [false, 'yellow'], [true, 'yellow'],
    [false, 'blue-outer'], [true, 'blue-outer'], [false, 'purple-outer'], [true, 'purple-outer'],
  ] as const)('finishes from empty with elevated road %s and the %s exit', (high, exit) => {
    const s = new PacedSession('NEON'), n = s.neon!;
    const jump = !exit.startsWith('blue'), yellow = exit === 'yellow', outer = exit.endsWith('outer');
    const paths = new Set<string>(), gates = new Set<string>();
    let flying = false;
    ride(s, () => s.finished, () => {
      const m = s.distance;
      paths.add(n.path);
      gates.add(n.checkpoint);
      flying ||= n.path === 'jump' && !s.bike.grounded && s.bike.y > 14;
      return {
        ...go,
        left: high && m >= A - 40 && m < A - 36,
        right: (jump && m >= D - 40 && m < D - 36)
          || (outer && m >= C - 55 && m < C - 51)
          || (yellow && n.path === 'jump' && s.bike.proj.s - s.bike.course.startS >= landing + 6),
        drift: jump && m < A - 70 && m % 105 < 39,
      };
    });
    expect(paths.has('high')).toBe(high);
    expect(paths.has('jump')).toBe(jump);
    expect(flying).toBe(jump);
    expect(paths.has('yellow')).toBe(yellow);
    expect(paths.has('catch')).toBe(yellow);
    expect(paths.has('outer')).toBe(outer);
    expect(n.bridge.mode).toBe(high ? 'flat' : 'secured');
    expect([...gates]).toEqual(['S', 'A', 'B', 'C']);
    expect(s.results.map(r => r.index)).toEqual([0, 1, 2]);
    expect(s.distance).toBe(total);
    expect(s.recoveries).toBe(0);
    expect(n.energy).toBe(jump ? 50 : high ? 40 : 0);
    s.reset();
    expect(n.energy).toBe(0);
    expect(n.checkpoint).toBe('S');
  });

  it.each([false, true])('warns before the hairpin and on the correct side of the C merge (outer %s)', outer => {
    const s = new PacedSession('NEON');
    ride(s, () => s.distance >= 100);
    expect(s.roadCue).toMatchObject({ kind: 'hazard', text: '左回头弯 32 m · 减至 75 km/h' });
    ride(s, () => s.distance >= C + 88, () => ({ ...go, right: outer && s.distance >= C - 55 && s.distance < C - 51 }));
    expect(s.neon!.path).toBe(outer ? 'outer' : 'main');
    expect(s.roadCue?.kind).toBe('hazard');
    expect(s.roadCue?.text).toContain(outer ? '左侧主路' : '右侧黄道');
    ride(s, () => s.distance >= NEON.outerEnd + 5);
    expect(s.neon!.path).toBe('main');
    expect(s.roadCue).toBeNull();
  });

  it('returns to the approach after a wrong turn without pausing or paying out the green gate twice', () => {
    const s = practice(), n = s.neon!;
    const turn = () => s.distance > A - 42 && s.distance < A - 38;
    ride(s, () => n.path === 'loop', () => ({ ...go, right: turn() }));
    const entered = s.time;
    expect(s.roadCue?.text).toContain('计时继续');
    for (const [m, warning] of [[72, false], [124, false], [182, true], [245, false]] as const) {
      ride(s, () => s.bike.proj.s >= n.roads.loop.startS + m);
      expect(s.roadCue?.text).toBe(warning ? '前方汇入主路 · 留意来车' : undefined);
    }
    ride(s, () => n.path === 'main');
    expect(s.roadCue?.text).toContain('直行街道');
    expect(s.time - entered).toBeGreaterThan(10);
    expect(s.distance).toBeCloseTo(NEON.loopExit, 0);
    expect(n.checkpoint).toBe('A');
    expect(s.results).toEqual([]);
    const high = () => ({ ...go, left: turn() });
    ride(s, () => n.energy === 40, high);
    expect(n.path).toBe('high');
    expect(n.gateActive).toBe(true);
    s.recover();
    expect(n.gateActive).toBe(false);
    expect(s.bike.course).toBe(s.course);
    expect(s.distance).toBeLessThan(A);
    ride(s, () => n.path === 'high', high);
    ride(s, () => n.checkpoint === 'B');
    expect(n.energy).toBe(40);
    expect(n.gateActive).toBe(false);
    ride(s, () => s.finished);
    expect(s.recoveries).toBe(1);
  });

  it.each([[0, 'red'], [3, 'green'], [9, 'yellow']] as const)('crosses the lifting street after a %i s delay and a %s signal', (delay, light) => {
    const s = practice(), n = s.neon!, b = s.bike;
    for (let tick = 0; tick < delay / STEP; tick++) s.step({ ...go, gas: false });
    ride(s, () => s.distance >= signal);
    expect(n.signal.color).toBe(light);
    const approach = b.speed * 3.6;
    ride(s, () => s.distance >= signal + 36);
    if (light === 'red') {
      expect(b.speed * 3.6).toBeGreaterThan(75);
      expect(b.speed * 3.6).toBeLessThan(approach - 5);
      expect(s.roadCue?.text).toMatch(/红灯缓减速 · 吊桥上升 \d+\.\d s/);
    } else expect(b.speed * 3.6).toBeGreaterThan(90);
    ride(s, () => n.bridge.mode === 'secured');
    const locked = n.bridge;
    expect(n.path).toBe('main');
    expect(n.energy).toBe(0);
    ride(s, () => s.distance >= NEON_BRIDGE.entry + NEON_BRIDGE.span);
    expect(b.y).toBeGreaterThan(locked.lift);
    let air = 0, peak = 0;
    ride(s, () => n.checkpoint === 'B', () => {
      if (!b.grounded) air += STEP;
      peak = Math.max(peak, b.y);
      return go;
    });
    expect(air).toBeGreaterThan(.3);
    expect(peak).toBeGreaterThan(locked.lift+1);
    expect(b.grounded).toBe(true);
    expect(n.bridge).toEqual(locked);
    expect(s.recoveries).toBe(0);
  });

  it.each([1, 2.5, 4])('flies off the rising, fully raised or lowering leaf after braking for %f s', delay => {
    const s = lateApproach(delay), n = s.neon!, b = s.bike;
    const locked = n.bridge;
    expect(locked.angle).toBeGreaterThan(Math.PI / 4);
    if (delay === 2.5) expect(locked.angle).toBe(NEON_BRIDGE.maxAngle);
    else expect(locked.angle).toBeLessThan(NEON_BRIDGE.maxAngle);
    expect(b.speed).toBeGreaterThan(20);
    let peak = 0, flight = 0;
    const rideOn = () => {
      peak = Math.max(peak, b.y);
      flight = Math.max(flight, b.air);
      return go;
    };
    ride(s, () => s.distance >= NEON_BRIDGE.entry + NEON_BRIDGE.span, rideOn);
    expect(b.grounded).toBe(false);
    expect(b.y).toBeGreaterThan(locked.lift);
    ride(s, () => n.checkpoint === 'B', rideOn);
    expect(peak).toBeGreaterThan(locked.lift + 5);
    expect(flight).toBeGreaterThan(2);
    if (delay === 2.5) {
      expect(peak).toBeGreaterThan(21);
      expect(flight).toBeGreaterThan(2.5);
    }
    expect(b.grounded).toBe(true);
    expect(n.bridge).toEqual(locked);
    expect(s.recoveries).toBe(0);
  });

  it.each([2, 4, 6])('rolls back if the rider brakes %i m up a steep leaf and loses launch speed', at => {
    const s = lateApproach(2.5), n = s.neon!;
    ride(s, () => s.distance >= NEON_BRIDGE.entry + at);
    ride(s, () => n.rollingBack, () => ({ ...go, brake: true }));
    const high = s.distance;
    for (let i = 0; i < 5 / STEP && !s.fall.active; i++) s.step(go);
    expect(s.distance).toBeLessThan(high - 2);
    expect(s.fall.cause).toBe('bridge');
    expect(n.bridgeFall).toBe('rollback');
  });

  it.each([77, 78])('checks the displayed full-lift target at %i km/h of forward speed', kmh => {
    const s = practice(), n = s.neon!;
    ride(s, () => n.bridge.mode === 'raising');
    ride(s, () => n.bridge.mode === 'closed', () => ({ ...go, brake: true }));
    expect(s.roadCue?.text).toContain('78 km/h');
    s.bike.place(s.course.startS + NEON_BRIDGE.entry - FRONT_REACH - .07, 0, kmh / 3.6);
    ride(s, () => n.bridge.mode === 'secured');
    expect(n.bridge.angle).toBe(NEON_BRIDGE.maxAngle);
    if (kmh === 77) {
      ride(s, () => n.rollingBack);
      expect(s.bike.grounded).toBe(true);
    } else {
      ride(s, () => s.distance >= NEON_BRIDGE.entry + NEON_BRIDGE.span);
      expect(s.bike.grounded).toBe(false);
      ride(s, () => n.checkpoint === 'B');
      expect(s.bike.grounded).toBe(true);
    }
  });

  it('climbs, loses speed and rolls down the fully raised leaf before falling and retrying upstream of A', () => {
    const s = practice(), n = s.neon!, b = s.bike;
    const local = () => b.proj.s - b.course.startS;
    n.energy = 50;
    ride(s, () => n.checkpoint === 'A');
    expect(n.bridge.mode).toBe('flat');
    ride(s, () => n.bridge.mode === 'raising');
    expect(local() + FRONT_REACH).toBeGreaterThanOrEqual(NEON_BRIDGE.trigger);
    expect(n.bridge.left).toBeCloseTo(NEON_BRIDGE.rampUp, 1);
    expect(s.roadCue?.text).toContain('上升');
    const start = s.time;
    ride(s, () => n.bridge.mode === 'closed', () => ({ ...go, brake: local() >= 1430 && s.time - start < 6 }));
    expect(local()).toBeLessThan(NEON_BRIDGE.entry);
    expect(n.bridgeFall).toBeUndefined();
    expect(s.roadCue?.text).toContain('78 km/h');
    ride(s, () => n.bridge.mode === 'secured');
    expect(b.speed * 3.6).toBeLessThan(50);
    ride(s, () => n.rollingBack);
    expect(s.roadCue?.text).toContain('回滑');
    expect(Math.abs(b.vT)).toBeLessThan(.2);
    expect(local()).toBeGreaterThan(NEON_BRIDGE.entry + 3);
    const peak = b.y;
    for (let i = 0; i < .6 / STEP; i++) {
      const previous = local();
      s.step(go);
      expect(local()).toBeLessThan(previous);
      expect(b.vT).toBeLessThan(0);
      expect(b.grounded).toBe(true);
      expect(s.fall.active).toBe(false);
    }
    expect(b.y).toBeLessThan(peak - 1);
    for (let i = 0; i < 3 / STEP && !s.fall.active; i++) s.step(go);
    expect(s.fall.active).toBe(true);
    expect(s.fall.cause).toBe('bridge');
    expect(n.bridgeFall).toBe('rollback');
    expect(n.path).toBe('main');
    expect(local() + FRONT_REACH).toBeLessThanOrEqual(NEON_BRIDGE.entry);
    expect(local() + FRONT_REACH).toBeGreaterThan(NEON_BRIDGE.entry - .2);
    expect(n.bridge.angle).toBeCloseTo(NEON_BRIDGE.maxAngle);
    expect(n.energy).toBe(50);

    for (let i = 0; i < 5 / STEP && s.fall.active; i++) s.step(go);
    expect(s.recoveries).toBe(1);
    expect(n.checkpoint).toBe('A');
    expect(s.distance).toBe(A - 52);
    expect(n.bridgeFall).toBeUndefined();
    expect(n.rollingBack).toBe(false);
    expect(n.bridge.mode).toBe('flat');
    ride(s, () => n.bridge.mode === 'raising');
    const started = b.environmentTime;
    ride(s, () => n.bridge.mode === 'secured');
    expect(b.environmentTime - started).toBeLessThan(NEON_BRIDGE.rampUp);
    expect(local() + FRONT_REACH).toBeGreaterThanOrEqual(NEON_BRIDGE.entry);
    expect(n.energy).toBe(50);
    ride(s, () => local() >= NEON_BRIDGE.entry + NEON_BRIDGE.span && !b.grounded);
    expect(n.path).toBe('main');
    expect(b.grounded).toBe(false);
    ride(s, () => n.checkpoint === 'B');
    expect(n.energy).toBe(50);
    expect(s.recoveries).toBe(1);
  });

  it('allows a full stop before the hinge, then a level crossing to B with no penalty or charge', () => {
    const s = practice(), n = s.neon!, b = s.bike;
    const { entry, hold, rampDown } = NEON_BRIDGE;
    const brake = () => ({ ...go, gas: false, brake: true });
    ride(s, () => s.distance >= entry - 30);
    ride(s, () => n.bridge.mode === 'closed', brake);
    const stopped = s.distance, start = s.time;
    expect(stopped + FRONT_REACH).toBeLessThan(entry);
    expect(b.speed).toBeCloseTo(0);
    expect(s.roadCue?.text).toBe('桥面已升满 · 78 km/h 冲坡或等 8.0 s');
    ride(s, () => n.bridge.mode === 'lowering', brake);
    expect(s.roadCue?.text).toBe('吊桥下降 · 冲坡或等 6.5 s');
    ride(s, () => n.bridge.mode === 'reopened', brake);
    expect(s.time - start).toBeCloseTo(hold + rampDown);
    expect(s.distance).toBeCloseTo(stopped);
    expect(s.roadCue?.text).toContain('可以通行');
    expect(b.terrain.bridgeLift).toBe(0);
    ride(s, () => s.distance > entry + 1);
    for (let i = 0; i < 3 / STEP; i++) s.step(brake());
    expect(s.distance).toBeLessThan(entry + NEON_BRIDGE.span);
    expect(b.speed).toBeCloseTo(0);
    let airborne = false;
    ride(s, () => n.checkpoint === 'B', () => {
      airborne ||= !b.grounded;
      return go;
    });
    expect(airborne).toBe(false);
    expect(n.bridge.mode).toBe('reopened');
    expect(n.bridgeFall).toBeUndefined();
    expect([n.energy, s.recoveries, s.penalty]).toEqual([0, 0, 0]);
  });

  it('locks a descending leaf and rolls back if there is too little run-up', () => {
    const s = practice(), n = s.neon!;
    ride(s, () => s.distance >= NEON_BRIDGE.entry - 30);
    ride(s, () => n.bridge.mode === 'lowering', () => ({ ...go, brake: true }));
    ride(s, () => n.bridge.mode === 'secured');
    const locked = n.bridge;
    expect(locked.angle).toBeLessThan(NEON_BRIDGE.maxAngle);
    ride(s, () => n.rollingBack);
    for (let i = 0; i < 5 / STEP && !s.fall.active; i++) s.step(go);
    expect(n.bridge).toEqual(locked);
    expect(s.fall.cause).toBe('bridge');
    expect(n.bridgeFall).toBe('rollback');
  });

  it.each([49, 50])('checks %i energy at D, spends only at takeoff and catches a short jump', energy => {
    const s = practice(), n = s.neon!;
    n.energy = energy;
    ride(s, () => s.distance > D + 3,
      () => ({ ...go, right: s.distance > D - 40 && s.distance < D - 36 }));
    expect(n.energy).toBe(energy);
    expect(n.path).toBe(energy === 49 ? 'main' : 'jump');
    if (energy === 50) {
      const local = () => s.bike.proj.s - s.bike.course.startS;
      ride(s, () => n.path === 'catch', () => ({ ...go, brake: local() > 78 && local() < 89 }));
      expect(n.energy).toBe(0);
      expect(n.checkpoint).toBe('B');
      expect(s.bike.course).toBe(n.roads.catch);
      expect(s.roadCue?.text).toContain('缓冲道');
    }
    ride(s, () => s.finished);
    expect(n.checkpoint).toBe('C');
    expect(s.penalty).toBe(0);
  });

  it('lets a rider brake through the lit gate and keeps the battery for a later boost', () => {
    const s = practice(), n = s.neon!, b = s.bike;
    n.energy = 100;
    ride(s, () => n.gateActive, () => ({ ...go, left: s.distance >= A - 45 && s.distance < A - 42 }));
    expect(n.canBoost).toBe(false);
    const remaining = n.gateLeft;
    for (let i = 0; i < 1 / STEP; i++) s.step({ ...go, boost: true });
    expect(b.drive).toBeCloseTo(1.9);
    expect(b.gripMod).toBeCloseTo(1.8);
    expect(n.boostLeft).toBe(0);
    expect(n.energy).toBe(100);
    expect(n.gateLeft).toBeLessThan(remaining);
    const speed = b.speed;
    for (let i = 0; i < .5 / STEP; i++) s.step({ ...go, brake: true });
    expect(b.speed).toBeLessThan(speed - 3);
    ride(s, () => !n.gateActive);
    expect(s.distance).toBeLessThan(D);
    expect([b.drive, b.gripMod]).toEqual([1, 1]);
    expect(n.canBoost).toBe(true);
  });

  it('never awards the L3 acceleration pad to a rider passing underneath it', () => {
    const s = practice(), n = s.neon!;
    n.energy = 50;
    ride(s, () => n.path === 'jump', () => ({ ...go, right: s.distance > D - 40 }));
    s.bike.place(s.bike.course.startS + lip - 1, 0, 11);
    ride(s, () => n.path === 'catch');
    let boosted = false;
    ride(s, () => s.finished, () => {
      boosted ||= n.gateActive;
      return go;
    });
    expect(boosted).toBe(false);
    expect(n.energy).toBe(0);
    expect(s.recoveries).toBe(0);
  });

  it('distinguishes 99 from 100 and spends a full charge for three seconds', () => {
    const s = new Session('NEON'), n = s.neon!;
    n.energy = 99;
    s.step({ ...go, boost: true });
    expect(n.energy).toBe(99);
    expect(s.bike.drive).toBe(1);
    n.energy = 100;
    s.step({ ...go, boost: true });
    expect(n.energy).toBe(0);
    expect(n.boostLeft).toBe(3);
    expect(s.bike.drive).toBe(1.4);
    for (let i = 0; i < 3 / STEP; i++) s.step(go);
    expect(n.boostLeft).toBe(0);
    expect(s.bike.drive).toBe(1);
  });

  it('eases red-light drag in and out, with no intervention below 65 km/h', () => {
    const b = practice().bike;
    const drag = (speed: number, metres: number) => {
      const zone = new StreetLimit();
      b.speed = b.vx = speed;
      b.vz = 0;
      zone.step(b, signal + metres, 9, STEP);
      return (speed - b.vx) / STEP;
    };
    expect(drag(17, 20)).toBe(0);
    for (const speed of [22, 32]) {
      expect(drag(speed, 0)).toBe(0);
      expect(drag(speed, 4)).toBeCloseTo(2);
      expect(drag(speed, 20)).toBeCloseTo(4);
      expect(drag(speed, 36)).toBeCloseTo(2);
      expect(drag(speed, 40)).toBe(0);
    }
  });

  it('uses the entry colour, including a late red while boosting, and releases drag after 40 m', () => {
    expect([0, 5.99, 6, 7.99, 8, 11.99, 12].map(t => signalAt(t).color))
      .toEqual(['green', 'green', 'yellow', 'yellow', 'red', 'red', 'green']);
    for (const [delay, red] of [[7.9, false], [11.9, true]] as const) {
      const s = practice();
      for (let i = 0; i < delay / STEP; i++) s.step({ ...go, gas: false });
      s.bike.place(s.course.startS + signal - 1, 0, 30);
      s.neon!.energy = 100;
      s.step({ ...go, boost: true });
      ride(s, () => s.distance >= signal + 35);
      if (red) {
        expect(s.bike.speed * 3.6).toBeGreaterThan(85);
        expect(s.roadCue?.text).toContain('解除');
      } else expect(s.bike.speed * 3.6).toBeGreaterThan(90);
      ride(s, () => s.distance >= signal + 64);
      expect(s.bike.speed * 3.6).toBeGreaterThan(90);
    }
  });

  it('will not credit skipped checkpoints, including C approached from the finish side', () => {
    const s = practice();
    for (const m of [B, D, C]) {
      s.bike.place(s.course.startS + m - .1, 0, 15);
      s.step(go);
      expect(s.neon!.checkpoint).toBe('S');
    }
    s.bike.place(s.course.startS + total - .1, 0, 15);
    s.step(go);
    expect(s.finished).toBe(false);
    expect(s.fall.active).toBe(true);
    expect(s.results).toHaveLength(0);
  });
});
