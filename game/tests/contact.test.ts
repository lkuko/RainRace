import { expect, it } from 'vitest';
import { resolveContact } from '../src/race/contact';
import { FALL_DURATION, PROTECTION, RECOVERY_PENALTY, STEP } from '../src/race/fall';
import { Pack } from '../src/race/pack';
import { Session } from '../src/race/session';
import { PacedSession } from './paced-session';
import { Bike, idle, STOCK } from '../src/sim/bike';
import { Colliders } from '../src/world/colliders';

const gas = { gas: true, brake: false, left: false, right: false, rear: false };

it('lets handlebars skim solid scenery but still crashes on a direct impact', () => {
  const { course, terrain } = new Session(), walls = new Colliders();
  const bike = new Bike({ ...STOCK }, course, terrain, walls);
  const at = course.startS + 20, controls = idle();
  bike.place(at, 2, 20);
  bike.frozen = true;
  for (let i = 0; i < 150; i++) bike.step(STEP, controls);
  bike.frozen = false;
  expect(bike.safe).toBe(false);
  const flank = course.pointAt(at + .6, 3.36, { x: 0, z: 0 });
  const face = course.pointAt(at + 2.6, 2, { x: 0, z: 0 });
  walls.add(flank.x, flank.z, 1, 4, false);
  walls.add(face.x, face.z, 1, 4, false);
  for (let i = 0; i < 6; i++) bike.step(STEP, controls);
  expect(bike.events.some(event => event.type === 'bump')).toBe(false);
  expect(bike.crashed).toBe(0);
  for (let i = 0; i < 6 && !bike.crashed; i++) bike.step(STEP, controls);
  expect(bike.crashed).toBeGreaterThan(0);
});

it('separates side-by-side riders, transfers momentum on a tap and lets a higher bike clear the other', () => {
  const s = new Session();
  const a = s.bike,
    b = new Pack(s, 1).riders[0].bike;
  const at = s.course.startS;
  a.place(at, 0, 18);
  b.place(at, 0.86, 18);
  const rx = Math.cos(a.yaw),
    rz = -Math.sin(a.yaw);
  a.vx += 1.5 * rx;
  a.vz += 1.5 * rz;
  const before = a.speed;
  expect(resolveContact(a, b)).toMatchObject({ side: -1, severe: false });
  expect(b.proj.d - a.proj.d).toBeGreaterThanOrEqual(0.9);
  expect(b.vL).toBeGreaterThan(a.vL);
  expect(a.speed).toBeLessThan(before);
  expect(resolveContact(a, b)).toBeNull();
  b.place(at, 0.5, 18);
  b.y += 2;
  expect(resolveContact(a, b)).toBeNull();
});

it('knocks down both AI riders after a rear-end impact but never a third bike through a fallen rider', () => {
  const s = new Session('PINE');
  s.reset('race');
  const pack = new Pack(s);
  const [a, b, c] = pack.riders;
  a.bike.place(s.course.startS + 10, 0, 23);
  b.bike.place(s.course.startS + 12.1, 0, 14);
  pack.step();
  expect(a.fall.active && b.fall.active).toBe(true);
  expect(a.fall.cause).toBe('contact');
  expect(a.fall.side).toBe(-b.fall.side);
  c.bike.place(s.course.startS + 8, 0, 25);
  pack.step();
  expect(c.fall.active).toBe(false);
  expect(s.fall.active).toBe(false);
});

it.each(['COAST', 'PINE', 'QUARRY'] as const)('applies the local shoulder rule and recovers opponents on %s', (id) => {
  const s = new Session(id);
  s.reset('race');
  const pack = new Pack(s, 1);
  const r = pack.riders[0];
  r.bike.place(s.course.startS + 10, s.course.hw + 0.1, 10);
  while (pack.elapsed < r.setup.start) pack.step();
  expect(r.fall.active).toBe(false);
  r.bike.place(s.course.startS + 10, s.course.hw + .3, 10);
  pack.step();
  if (id === 'QUARRY') {
    expect(r.fall).toMatchObject({ active: true, cause: 'edge', side: -1 });
    expect(r.bike.proj.d).toBeCloseTo(s.course.hw);
  } else {
    expect(r.fall.active).toBe(false);
    r.knockDown('loss', 1);
    expect(r.fall).toMatchObject({ active: true, cause: 'loss' });
  }
  for (let i = 0; i < Math.round(FALL_DURATION / STEP); i++) pack.step();
  expect(r.fall).toMatchObject({ active: false, protection: PROTECTION });
  expect(r.penalty).toBe(RECOVERY_PENALTY);
  expect(Math.abs(r.bike.proj.d)).toBeLessThan(s.course.hw - 1);
  s.bike.place(r.bike.proj.s - 2.1, r.bike.proj.d, 23);
  pack.step();
  expect(s.fall.active || r.fall.active).toBe(false);
});

it.each([0.35, 1])('distinguishes a brush from a hard cut at 45 m with a %f s steering input', (duration) => {
  const s = new PacedSession('PINE');
  s.reset('race');
  const pack = new Pack(s);
  const opponent = pack.riders[1];
  let steering = 0,
    bumped = false,
    hits = 0;
  let finishClock = 0;
  for (let tick = 0; tick < 100 / STEP && (!s.finished || !opponent.finishTime); tick++) {
    if (s.distance >= 45) steering += STEP;
    s.step({ ...gas, right: steering > 0 && steering <= duration });
    pack.step();
    if (s.impact) bumped = true;
    if (s.fall.active && s.fall.elapsed === 0) {
      hits++;
      expect(s.fall.cause).toBe('contact');
      expect(opponent.fall.active).toBe(true);
      expect(opponent.fall.side).toBe(-s.fall.side);
    }
    if (opponent.finishTime !== null && !finishClock) finishClock = pack.elapsed;
  }
  pack.settle();
  const falls = duration === 1 ? 1 : 0;
  expect(bumped).toBe(!falls);
  expect(hits).toBe(falls);
  expect(s.recoveries).toBe(falls);
  expect(opponent.recoveries).toBe(falls);
  expect(s.finished).toBe(true);
  expect(finishClock).toBeGreaterThan(0);
  expect(Math.abs(opponent.finishTime! - finishClock - falls * RECOVERY_PENALTY)).toBeLessThan(STEP);
  expect(pack.standings().every((r) => r.finishTime !== null)).toBe(true);
});

it('warns about the closest rider on each side, ignoring fallen and protected riders', () => {
  const s = new Session();
  s.reset('race');
  const pack = new Pack(s, 4);
  const [left, right, front, far] = pack.riders;
  const at = s.course.startS;
  left.bike.place(at, -1.4);
  far.bike.place(at - 1, -2.5);
  right.bike.place(at + 0.4, 1.2);
  front.bike.place(at + 5, 0.8);
  expect(pack.alongside(-1)?.number).toBe(12);
  expect(pack.alongside(1)?.number).toBe(27);
  left.knockDown('contact', 1);
  right.fall.reset(true);
  expect(pack.alongside(-1)?.number).toBe(88);
  expect(pack.alongside(1)).toBeNull();
  s.recover();
  expect(pack.alongside(-1)).toBeNull();
});
