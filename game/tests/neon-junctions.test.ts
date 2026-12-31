import { describe, expect, it } from 'vitest';
import { resolveContact } from '../src/race/contact';
import { Session, STEP, type RiderInput } from '../src/race/session';
import { PacedSession } from './paced-session';
import { Bike, COM_H, FRONT_REACH, SAG } from '../src/sim/bike';
import { ridingPose } from '../src/sim/pose';
import { NEON, neonWidth } from '../src/world/neon';
import { NEON_BRIDGE } from '../src/world/neon-bridge';
import { buildTerrain } from '../src/world/terrain';

const { A, B, C, D, lip, landing, split, yellowMerge, outerGate, outerEnd } = NEON;
const gas = { gas: true, brake: false, rear: false, left: false, right: false };

function approach(m: number, d: number, speed: number, assist: boolean) {
  const s = new PacedSession('NEON');
  s.reset('practice', 2);
  s.assist = assist;
  s.distance = m;
  s.bike.place(s.course.startS + m, d, speed);
  if (m > B) s.neon!.checkpoint = 'B';
  s.neon!.energy = 50;
  return s;
}

function ride(s: Session, done: () => boolean, input: () => RiderInput = () => gas) {
  for (let i = 0; i < 35 / STEP && !done() && !s.fall.active; i++) s.step(input());
  expect(s.fall.active, s.neon!.path + ' at ' + s.distance).toBe(false);
  expect(done()).toBe(true);
}

function onJump(m: number, d: number, speed: number) {
  const s = approach(D - .1, 0, 17, true);
  s.step({ ...gas, right: true });
  expect(s.neon!.path).toBe('jump');
  s.bike.place(s.bike.course.startS + m, d, speed);
  return s;
}

function onBlue(beforeC: number, d: number, speed: number) {
  const s = approach(D - .1, 0, 17, true);
  s.neon!.energy = 0;
  s.step(gas);
  s.distance = C - beforeC;
  s.bike.place(s.course.startS + s.distance, d, speed);
  return s;
}

function pushAcross(s: Session, gate: number, speed = 23) {
  const b = s.bike, c = b.course, rival = new Bike({ ...b.spec }, c, b.terrain);
  // End the previous tick 3 cm short of a branch gate. The collision
  // solver updates the projection between that tick and the next.
  b.place(c.startS + gate - .03 - speed * STEP, 0, speed);
  s.step(gas);
  expect(b.proj.s - c.startS).toBeLessThan(gate);
  rival.place(b.proj.s - 2.03, 0, speed + .6);
  expect(resolveContact(b, rival)?.severe).toBe(false);
  expect(b.proj.s - c.startS).toBeGreaterThan(gate);
  s.step(gas);
  expect(s.fall.active).toBe(false);
}

describe('Neon junction contact', () => {
  it('counts a push across the high charge gate and the return to B', () => {
    const s = approach(A - .1, 0, 17, true), n = s.neon!;
    s.step({ ...gas, left: true });
    expect(n.path).toBe('high');
    const before = n.energy;
    pushAcross(s, NEON.charge);
    expect(n.energy).toBeGreaterThan(before);
    pushAcross(s, s.bike.course.finishS - s.bike.course.startS);
    expect(n.path).toBe('main');
    expect(n.checkpoint).toBe('B');
  });

  it('counts a push through C on the outer lane and out of its merge', () => {
    const s = onBlue(58, 0, 21), n = s.neon!;
    s.step({ ...gas, right: true });
    ride(s, () => n.path === 'outer');
    pushAcross(s, outerGate, 14);
    expect(n.checkpoint).toBe('C');
    pushAcross(s, NEON.outerBoost, 19);
    expect(n.gateActive).toBe(true);
    pushAcross(s, s.bike.course.finishS - s.bike.course.startS, 20);
    expect(n.path).toBe('main');
    expect(s.distance).toBeCloseTo(outerEnd, 0);
  });

  it('counts a push through the yellow boost and both merges back to C', () => {
    const s = onJump(91, 0, 23), n = s.neon!, b = s.bike;
    ride(s, () => n.path === 'yellow', () => ({ ...gas, right: b.proj.s - b.course.startS > landing }));
    pushAcross(s, NEON.yellowBoost, 15);
    expect(n.gateActive).toBe(true);
    pushAcross(s, b.course.finishS - b.course.startS, 13);
    expect(n.path).toBe('catch');
    pushAcross(s, b.course.finishS - b.course.startS, 13);
    expect(n.path).toBe('main');
    expect(n.checkpoint).toBe('C');
  });

  it('keeps timing continuous at the outside edges of the two curved merges', () => {
    for (const fromHigh of [false, true]) {
      const s = fromHigh ? approach(A - .1, 0, 17, true) : onJump(90, 0, 12);
      const b = s.bike;
      if (fromHigh) s.step({ ...gas, left: true });
      else ride(s, () => s.neon!.path === 'catch');
      expect(s.neon!.path).toBe(fromHigh ? 'high' : 'catch');
      b.place(b.course.finishS - 1, fromHigh ? -5 : 5, 20);
      s.step(gas);
      let previous = s.distance, worst = 0;
      const merge = fromHigh ? B : C;
      ride(s, () => s.distance >= merge + 10, () => {
        worst = Math.max(worst, Math.abs(s.distance - previous));
        previous = s.distance;
        return gas;
      });
      expect(worst).toBeLessThan(.5);
      expect(s.distance).toBeCloseTo(b.proj.s - s.course.startS, 4);
    }
  });

  it.each([false, true])('lets the full street go straight through A with assist %s', assist => {
    for (const d of [-5, -2, 0, 2, 5]) {
      const s = approach(A - 3, d, 24, assist);
      ride(s, () => s.distance > B + 1);
      expect(s.bike.course).toBe(s.course);
      expect(s.neon!.checkpoint).toBe('B');
      expect(s.neon!.energy).toBe(50);
    }
  });

  it.each([[A, 'high'], [A, 'loop'], [D, 'jump']] as const)(
    'follows a manual turn begun after %i onto %s without clipping the shared shoulder', (at, path) => {
      const s = approach(at - 6, 0, 15, false);
      ride(s, () => s.neon!.path === path, () => ({
        ...gas, left: s.distance > at && path === 'high', right: s.distance > at && path !== 'high',
      }));
      expect(s.bike.course).toBe(s.neon!.roads[path]);
      expect(Math.abs(s.bike.proj.d)).toBeLessThan(3);
      expect(s.bike.terrain.course).toBe(s.bike.course);
    },
  );

  it('leaves the wider shared shoulder open through B and C, but keeps the outside rail solid', () => {
    for (const at of [A, D]) {
      const s = approach(at - .1, 0, 18, true);
      s.step({ ...gas, left: at === A, right: at === D });
      const b = s.bike;
      expect(b.course).not.toBe(s.course);
      b.place(b.course.finishS - 2, 7.5, 12);
      ride(s, () => b.course === s.course);
      expect(s.neon!.checkpoint).toBe(at === A ? 'B' : 'C');
    }
    const s = approach(A - 2, 9.1, 18, false);
    s.step(gas);
    expect(s.fall.active).toBe(false);
    s.bike.place(s.course.startS + A - 2, 9.3, 18);
    s.step(gas);
    expect(s.fall.active).toBe(true);
    expect(s.fall.cause).toBe('edge');
  });

  it('keeps every internal edge open along all connected junctions', () => {
    const s = approach(A - .1, 0, 16, false), b = s.bike, n = s.neon!;
    const roads = n.roads, conflicts = new Set<string>();
    // Probe just across each nominal edge. A second road actually under
    // the tyres is an independent reference for whether that edge is open.
    for (const [at, sign, paths] of [
      [A, 1, ['main', 'high', 'loop']], [NEON.loopExit, -1, ['main', 'loop']],
      [B, -1, ['main', 'high']], [D, 1, ['main', 'jump']], [C, -1, ['main', 'jump', 'catch', 'outer']],
      [outerEnd, -1, ['main', 'outer']],
      [NEON.cutStart, 1, ['main', 'cut']], [NEON.cutEnd, -1, ['main', 'cut']],
      [split, 1, ['jump', 'yellow']], [yellowMerge, -1, ['catch', 'yellow']],
    ] as const) {
      if (paths[0] !== 'main') n.energy = 0;
      else if (sign === 1) {
        if (at === D) n.checkpoint = 'B';
        if (at === NEON.cutStart) n.checkpoint = 'C';
        n.path = 'main';
        b.course = s.course;
        b.place(s.course.startS + at - .1, 0, 16);
        s.step(gas);
      }
      for (const p of paths) {
        n.path = p;
        const c = roads[p];
        b.course = c;
        const direction = at === C && p === 'outer' ? 1 : sign;
        const anchor = p === paths[0] ? at : direction === 1 ? 0 : c.finishS - c.startS;
        for (let i = 0; i <= 60; i += .5) for (const side of [-1, 1]) {
          const m = anchor + i * direction;
          c.pointAt(c.startS + m, side * (neonWidth(p, m) + .01), b);
          c.project(b.x, b.z, Math.round(c.startS + m), b.proj, 4);
          if (n.clearance > 0) continue;
          for (const other of paths) {
            if (p === other) continue;
            const r = roads[other], pr = r.project(b.x, b.z, -1, { s: 0, d: 0, i: 0 });
            if (pr.s < r.startS || pr.s > r.finishS) continue;
            if (Math.abs(r.surface(pr.s, pr.d) - c.surface(b.proj.s, b.proj.d)) > .04) continue;
            if (Math.abs(pr.d) < neonWidth(other, pr.s - r.startS) - .05)
              conflicts.add(p + ' at ' + m + ' over ' + other);
          }
        }
      }
    }
    expect([...conflicts]).toEqual([]);
  });

  it('guides a low-energy manual approach to the blue road before the ramps separate', () => {
    const s = approach(D - 35, 3, 24, false);
    s.neon!.energy = 49;
    ride(s, () => s.distance >= D + 25);
    expect(s.bike.course).toBe(s.course);
    expect(s.neon!.energy).toBe(49);
    expect(Math.abs(s.bike.proj.d)).toBeLessThan(2);
  });

  it('treats a sustained right selection as one command through the L3 reverse bends', () => {
    for (const [speed, d] of [[28, 0], [24, -4], [20, 4]]) {
      const s = approach(D - 48, d, speed, true);
      const paths = new Set<string>();
      ride(s, () => s.neon!.checkpoint === 'C', () => {
        paths.add(s.neon!.path);
        return { ...gas, right: s.distance >= D - 45 };
      });
      expect([...paths]).toEqual(['main', 'jump']);
      expect(s.neon!.energy).toBe(0);
      expect(s.recoveries).toBe(0);
    }
  });
});

describe('C right exit', () => {
  it.each([[22, 0], [26, 3]])('rides manually from %i m before C, offset %i, through the former edge', (distance, d) => {
    const s = onBlue(distance, d, 10), b = s.bike, n = s.neon!;
    s.assist = false;
    for (let tick = 0; tick < 234; tick++) s.step({ ...gas, right: tick < 64 });
    expect(s.fall.active).toBe(false);
    expect(n.path).toBe('outer');
    expect(b.terrain.course).toBe(n.roads.outer);
    expect(b.z).toBeLessThan(-487);
    expect(n.checkpoint).toBe('B');
    expect(n.energy).toBe(0);
    s.assist = true;
    ride(s, () => n.checkpoint === 'C');
    expect(b.proj.s - b.course.startS).toBeCloseTo(outerGate, 0);
    expect(s.distance).toBeCloseTo(C, 0);
    ride(s, () => n.path === 'main');
    expect(s.distance).toBeCloseTo(outerEnd, 0);
    expect(b.terrain.course).toBe(s.course);
    expect(s.penalty).toBe(0);
  });

  it.each([[28, -4, 58], [21, 0, 24], [14, 4, 16]])('takes a fresh right tap at C at speed %i, offset %i, %i m out', (speed, d, tap) => {
    const s = onBlue(60, d, speed), n = s.neon!;
    ride(s, () => s.distance >= C - tap);
    expect(s.roadCue?.text).toContain('点按右走黄道');
    let previous = s.distance, step = 0, entered = false;
    ride(s, () => s.distance >= outerEnd + 1, () => {
      step = Math.max(step, Math.abs(s.distance - previous));
      previous = s.distance;
      entered ||= n.path === 'outer';
      return { ...gas, right: true };
    });
    expect(step).toBeLessThan(.5);
    expect(entered).toBe(true);
    expect(n.path).toBe('main');
    expect(n.checkpoint).toBe('C');
    expect(n.energy).toBe(0);
    expect(s.recoveries).toBe(0);
  });

  it('brakes on a wide purple approach and turns onto the outbound lane without a second charge', () => {
    const s = onJump(91, 0, 23), n = s.neon!, b = s.bike;
    ride(s, () => b.proj.s > b.course.startS + landing && b.grounded);
    b.place(b.course.finishS - 60, 4, 26);
    expect(s.roadCue?.text).toContain('出口 C');
    s.step({ ...gas, right: true });
    ride(s, () => n.path === 'outer');
    expect(n.checkpoint).toBe('B');
    expect(n.energy).toBe(0);
    ride(s, () => s.distance > outerEnd);
    expect(n.checkpoint).toBe('C');
    expect(n.path).toBe('main');
    expect(s.penalty).toBe(0);
  });

  it('keeps a late tap, a cancelled choice and a held key on blue', () => {
    for (const scenario of ['late', 'cancel', 'held']) {
      const s = onBlue(64, 0, 22), n = s.neon!;
      ride(s, () => n.checkpoint === 'C', () => ({
        ...gas, left: scenario === 'cancel' && s.distance > C - 35,
        right: scenario === 'held' || (scenario === 'late' ? s.distance > C - 12
          : s.distance > C - 49 && s.distance < C - 44),
      }));
      expect(n.path).toBe('main');
      expect(s.distance).toBeCloseTo(C, 0);
    }
  });

  it('keeps the outside rail solid and recovers at C after passing its yellow gate', () => {
    const s = onBlue(40, 0, 20), n = s.neon!, b = s.bike;
    s.step({ ...gas, right: true });
    ride(s, () => n.checkpoint === 'C');
    expect(n.path).toBe('outer');
    b.place(b.course.startS + 74, neonWidth('outer', 74) + .3, 14);
    s.step(gas);
    expect(s.fall.cause).toBe('edge');
    for (let i = 0; i < 10 / STEP && s.fall.active; i++) s.step(gas);
    expect(s.recoveries).toBe(1);
    expect(n.path).toBe('main');
    expect(n.checkpoint).toBe('C');
    expect(s.distance).toBeCloseTo(C - 4, 0);
  });
});

describe('Neon jump contact', () => {
  it('starts and secures the drawbridge when nudged over each line between ticks', () => {
    const s = approach(A - .1, 0, 23, true), n = s.neon!;
    s.step(gas);
    expect(n.checkpoint).toBe('A');
    pushAcross(s, NEON_BRIDGE.trigger - FRONT_REACH);
    expect(n.bridge.mode).toBe('raising');
    expect(n.bridge.left).toBeCloseTo(NEON_BRIDGE.rampUp, 1);
    ride(s, () => s.distance >= NEON_BRIDGE.entry - 4);
    pushAcross(s, NEON_BRIDGE.entry - FRONT_REACH);
    expect(n.bridge.mode).toBe('secured');
    expect(n.bridge.lift).toBeGreaterThan(0);
    expect(n.energy).toBe(50);
    ride(s, () => n.checkpoint === 'B');
    expect(n.energy).toBe(50);
  });

  it('applies the launch impulse and cost even when nudged across the lip', () => {
    const s = onJump(90, 0, 23), n = s.neon!;
    pushAcross(s, lip);
    expect(n.energy).toBe(0);
    expect(s.bike.vy).toBeGreaterThan(7);
    ride(s, () => s.bike.proj.s > s.bike.course.startS + landing && s.bike.grounded);
    expect(n.path).toBe('jump');
  });

  it('keeps fast, wide reference entries on the ramp through both reverse bends', () => {
    for (const [at, d] of [[-45, 5], [-40, 2], [-40, 4], [-1, -5], [10, -4], [50, 2], [50, 4], [60, 5]]) {
      const s = at < 0 ? approach(D + at, d, 32, true) : onJump(at, d, 32);
      if (at < 0) s.step({ ...gas, right: true });
      ride(s, () => s.neon!.checkpoint === 'C');
      expect(s.neon!.bridge.mode).toBe('flat');
      expect(s.neon!.energy).toBe(0);
      expect(s.recoveries).toBe(0);
    }
  });

  it('keeps solid rails outside the widened ramp and tapers to the original lip', () => {
    for (const m of [33, 65, 92]) {
      const s = onJump(m, neonWidth('jump', m) + .3, 16);
      s.step(gas);
      expect(s.fall.cause).toBe('edge');
    }
    expect(neonWidth('jump', lip)).toBe(6);
  });

  it('aligns the yellow ramp with the landing and the lower return at both ends', () => {
    const { jump, yellow, catch: recovery } = new Session('NEON').neon!.roads;
    for (const [i, road, j] of [
      [yellow.startS, jump, jump.startS + split],
      [yellow.finishS, recovery, recovery.startS + yellowMerge],
    ] as const) {
      expect(Math.hypot(yellow.x[i] - road.x[j], yellow.z[i] - road.z[j])).toBeLessThan(1);
      expect(yellow.surface(i, 0)).toBeCloseTo(road.surface(j, 0), 3);
      expect(yellow.tx[i] * road.tx[j] + yellow.tz[i] * road.tz[j]).toBeGreaterThan(.98);
    }
  });

  it.each([
    [21, 0, lip + 5], [23, 0, landing + 6], [28, -4, split], [32, 4, split + 7],
  ])('rides the yellow exit at %i m/s from offset %i with a new tap at %i m', (speed, d, tap) => {
    const s = onJump(91, d, speed), n = s.neon!, b = s.bike;
    const local = () => b.proj.s - b.course.startS;
    ride(s, () => local() >= tap);
    expect(s.roadCue?.text).toContain('黄道');
    expect(n.energy).toBe(0);
    s.step({ ...gas, right: true });
    ride(s, () => n.path === 'yellow');
    expect(b.grounded).toBe(true);
    expect(b.terrain.course).toBe(n.roads.yellow);
    expect(b.course.surface(b.proj.s, b.proj.d)).toBe(12);
    expect(s.roadCue?.text).toContain('黄色通道');
    let previous = s.distance, biggestStep = 0, previousY = b.y, verticalStep = 0;
    ride(s, () => n.path === 'catch', () => {
      biggestStep = Math.max(biggestStep, Math.abs(s.distance - previous));
      verticalStep = Math.max(verticalStep, Math.abs(b.y - previousY));
      previous = s.distance;
      previousY = b.y;
      return gas;
    });
    expect(biggestStep).toBeLessThan(.5);
    expect(verticalStep).toBeLessThan(.1);
    expect(Math.abs(s.distance - previous)).toBeLessThan(.5);
    expect(Math.abs(local() - yellowMerge)).toBeLessThan(2);
    expect(b.course.surface(b.proj.s, b.proj.d)).toBe(6);
    expect(n.checkpoint).toBe('B');
    expect(s.roadCue?.text).toContain('黄色通道');
    ride(s, () => n.checkpoint === 'C');
    expect(s.distance).toBeGreaterThanOrEqual(NEON.C);
    expect(b.course).toBe(s.course);
    expect(n.energy).toBe(0);
    expect(s.recoveries).toBe(0);
    expect(s.penalty).toBe(0);
  });

  it('turns manually onto the upper yellow deck after paying the last 50 energy', () => {
    const s = onJump(91, 0, 22), b = s.bike, n = s.neon!;
    const local = () => b.proj.s - b.course.startS;
    ride(s, () => local() >= landing + 3 && b.grounded);
    s.assist = false;
    expect(s.roadCue?.text).toContain('右转');
    const before = s.distance;
    ride(s, () => n.path === 'yellow', () => ({ ...gas, brake: local() < split - 6, right: local() >= split }));
    expect(s.distance).toBeGreaterThan(before);
    expect(n.energy).toBe(0);
    expect(b.terrain.course).toBe(n.roads.yellow);
    expect(Math.abs(b.proj.d)).toBeLessThan(3);
    s.assist = true;
    ride(s, () => n.checkpoint === 'C');
  });

  it('keeps a solid outer edge and resets to B after going wide on yellow', () => {
    const s = onJump(91, 0, 23), b = s.bike, n = s.neon!;
    ride(s, () => n.path === 'yellow', () => ({ ...gas, right: b.proj.s - b.course.startS >= landing }));
    b.place(b.course.startS + 54, neonWidth('yellow', 54) + .3, 14);
    s.step(gas);
    expect(s.fall.active).toBe(true);
    expect(s.fall.cause).toBe('edge');
    for (let i = 0; i < 10 / STEP && s.fall.active; i++) s.step(gas);
    expect(s.recoveries).toBe(1);
    expect(n.path).toBe('main');
    expect(n.checkpoint).toBe('B');
    expect(s.distance).toBeLessThan(B);
    expect(b.terrain.course).toBe(s.course);
  });

  it('has a sharp open lip at either end with no ramps or vertical tyre normals in the void', () => {
    const c = new Session('NEON').neon!.roads.jump, t = buildTerrain(c);
    for (const d of [-5, 0, 5]) {
      for (const m of [lip - .1, lip + .1, lip + 1, landing - 1, landing - .1, landing + .1]) {
        const { x, z } = c.pointAt(c.startS + m, d, { x: 0, z: 0 });
        if (m > lip && m < landing) expect(t.height(x, z)).toBeCloseTo(6);
        else expect(t.height(x, z)).toBeGreaterThan(11.9);
        expect(t.normal(x, z, { x: 0, y: 0, z: 0 }).y).toBeGreaterThan(.98);
      }
    }
  });

  it('clears the narrow launch rails in the air and lands on the wider pad', () => {
    const s = onJump(71, 5, 23), b = s.bike;
    s.assist = false;
    let outside = false;
    ride(s, () => b.proj.s - b.course.startS > landing && b.grounded, () => {
      outside ||= !b.grounded && b.proj.d > neonWidth('jump', lip);
      return gas;
    });
    expect(outside).toBe(true);
    expect(s.neon!.path).toBe('jump');
    expect(b.proj.d).toBeLessThan(neonWidth('jump', landing));
  });

  it.each([
    ['jump', 80, 0, 22, -1], ['catch', 86, -3, 14, 1],
  ] as const)('stops a low airborne tyre at the %s rail before ground contact', (path, m, d, v, dir) => {
    const s = onJump(m, d, v), b = s.bike;
    s.assist = false;
    for (let tick = 0; tick < 4 / STEP && !s.fall.active; tick++)
      s.step({ ...gas, left: dir < 0, right: dir > 0 });
    expect(s.neon!.path).toBe(path);
    expect(s.fall.cause).toBe('edge');
    expect(b.grounded).toBe(false);
    const at = b.proj.s - b.course.startS;
    expect(at).toBeGreaterThan(path === 'jump' ? landing : 0);
    expect(b.proj.d).toBeCloseTo(dir * neonWidth(path, at));
  });

  it('recovers after opposing steering corrections on the ramp and through the landing turn', () => {
    const s = approach(B + 5, 0, 20, true);
    ride(s, () => s.neon!.checkpoint === 'C', () => {
      const m = s.bike.proj.s - s.bike.course.startS;
      return s.neon!.path === 'jump'
        ? { ...gas, left: m >= 35 && m < 69, right: m >= 69 && m < 99 }
        : { ...gas, right: s.distance > D - 45 && s.distance < D - 42 };
    });
    expect(s.neon!.energy).toBe(0);
  });

  it('keeps the entire bike above or below the far lip across the launch speed threshold', () => {
    const paths = new Set<string>();
    for (const v of [4, 12, 16, 17, 18, 19, 20, 20.25, 20.5, 20.75, 21, 22, 24, 28, 32]) {
      const s = onJump(91, 0, v), b = s.bike, n = s.neon!;
      let clearance = Infinity;
      ride(s, () => n.checkpoint === 'C', () => {
        if (n.path === 'main') return gas;
        const m = b.proj.s - b.course.startS + (n.path === 'catch' ? lip : 0);
        if (Math.abs(m - landing) <= 1.1) {
          const pose = ridingPose(b.course, b.proj.s, b.proj.d, b.yaw, b.y, b.pitch, b.gF, b.gR);
          const base = pose.ground + pose.lift;
          // Allow for the hanging beam, helmet and pitched wheelbase.
          clearance = Math.min(clearance, n.path === 'catch'
            ? 12 - .81 - (base + 1.9)
            : b.y - COM_H - SAG - Math.abs(Math.sin(b.pitch)) * .74 - 12);
          paths.add(n.path);
        }
        return gas;
      });
      expect(Number.isFinite(clearance)).toBe(true);
      expect(clearance, 'approach speed ' + v).toBeGreaterThan(0);
      expect(n.energy).toBe(0);
    }
    expect([...paths]).toEqual(['catch', 'jump']);
  });
});
