import { expect, it } from 'vitest';
import { ROUTES } from '../src/data/routes';
import type { TrackId } from '../src/data/tracks';
import { Pack } from '../src/race/pack';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { DAZE_DURATION, FALL_DURATION, PROTECTION, SLIDE_DURATION } from '../src/race/fall';

const gas = { gas: true, brake: false, left: false, right: false, rear: false };
const idle = { ...gas, gas: false };
const left = { ...idle, left: true };
const right = { ...idle, right: true };

function grid(id: TrackId = 'PINE', count = 3, s = new Session(id)) {
  s.reset('race');
  const pack = new Pack(s, count);
  function ride(ticks = 1, input = gas) {
    for (let i = 0; i < ticks; i++) {
      s.step(input);
      pack.step();
    }
  }
  return { s, pack, c: pack.combat, ride };
}

it.each(ROUTES)('connects a three-tap side kick during an actual pass on $def.name', ({ def }) => {
  const { s, pack, c, ride } = grid(def.id);
  expect(c.tapKick()).toBe(false);
  for (let i = 0; i < 4 / STEP && !c.event; i++) {
    // Hold W and tap at 175 ms intervals when a rider comes alongside.
    if (i % 21 === 0 && c.kickTarget) expect(c.tapKick()).toBe(true);
    ride();
  }
  expect(c.event?.kind).toBe('kick');
  const target = pack.riders.find((r) => r.number === c.event!.number)!;
  expect(s.bike.kickLive).toBe(true);
  expect(target.fall.active).toBe(false);
  expect(c.tapKick()).toBe(false);
  ride(30);
  expect(c.event).toEqual({ kind: 'knockdown', number: target.number });
  expect(target.bike.flinch).toBe(s.bike.kickSide);
  expect(target.fall.active).toBe(true);
  expect(s.fall.active).toBe(false);
  ride(Math.ceil(FALL_DURATION / STEP));
  expect(target.recoveries).toBe(1);
});

it('expires a partial combo and rejects attacks during a fall, protection and a solo run', () => {
  const { s, c, ride } = grid('COAST');
  ride(165);
  expect(c.tapKick()).toBe(true);
  expect(c.kickProgress).toBeCloseTo(1 / 3);
  ride(75);
  expect(c.kickProgress).toBe(0);
  expect(c.tapLock()).toBe(true);
  s.knockDown('edge', 1);
  ride();
  expect(c.lockProgress).toBe(0);
  expect(c.tapLock()).toBe(false);
  expect(c.tapKick()).toBe(false);
  ride(Math.ceil(FALL_DURATION / STEP));
  expect(s.fall.protected).toBe(true);
  expect(c.tapLock()).toBe(false);
  const solo = new Pack(s, 0).combat;
  ride(Math.ceil(PROTECTION / STEP));
  expect(s.fall.protected).toBe(false);
  expect(solo.tapLock()).toBe(false);
  expect(solo.tapKick()).toBe(false);
});

it.each([true, false])('picks the adjacent helmet target and starts a new lock (assist = %s)', (assist) => {
  const { s, c, ride } = grid();
  s.assist = assist;
  // The grid from left to right is #12, #46, #27. The nearest is #27.
  expect(c.lockTarget).toBe(27);
  expect(c.canSwitchTarget).toBe(true);
  for (let i = 0; i < 4; i++) c.tapLock();
  ride(8, right);
  ride(3, idle);
  ride(8, left);
  expect(c.lockTarget).toBe(46);
  expect(c.lockProgress).toBe(0);
  expect(c.targetSelected).toBe(true);
  expect(c.event).toBeNull();
  ride(30, left);
  ride(8, idle);
  expect(c.lockTarget).toBe(46);
  for (let i = 0; i < 4; i++) c.tapLock();
  expect(c.projectiles).toHaveLength(0);
  c.tapLock();
  expect(c.event).toEqual({ kind: 'throw', number: 46 });
  expect(c.targetSelected).toBe(false);
  expect(c.canSwitchTarget).toBe(false);
});

it('skips protected riders, allows switching before charging and releases an invalid pick', () => {
  const { c, pack, ride } = grid();
  pack.riders[2].knockDown('loss', 1);
  ride(8, right);
  ride(8, left);
  expect(c.lockTarget).toBe(12);
  ride(4, idle);
  ride(8, left);
  ride(8, right);
  expect(c.lockTarget).toBe(27);
  c.tapLock();
  pack.riders[1].finishTime = 1;
  ride();
  expect(c.lockTarget).toBe(12);
  expect(c.lockProgress).toBe(0);
  expect(c.canSwitchTarget).toBe(false);
  expect(c.targetSelected).toBe(false);
  expect(c.event).toEqual({ kind: 'lost', number: 27 });
});

it('ignores steering noise, long turns and a gesture past the last available target', () => {
  const { c, ride } = grid();
  c.tapLock();
  ride(2, right);
  ride(8, left);
  expect(c.lockTarget).toBe(27);
  ride(8, right);
  expect(c.lockTarget).toBe(27);
  ride(3, idle);
  ride(60, right);
  ride(8, left);
  expect(c.lockTarget).toBe(27);
  expect(c.lockProgress).toBeGreaterThan(0);
});

it('makes a tracked rider weave, lose lock progress and break the lock out of range', () => {
  const { c, pack, ride } = grid('PINE', 1);
  const r = pack.riders[0];
  ride(60, idle);
  const initial = r.bike.proj.d;
  for (let i = 0; i < 4; i++) {
    expect(c.tapLock()).toBe(true);
    ride(50, idle);
  }
  const across = r.bike.proj.d;
  expect(across - initial).toBeGreaterThan(1.5);
  // Four spaced taps retain over half a lock despite the weave, but
  // still lose progress compared with the ~70% left by time decay alone.
  expect(c.lockProgress).toBeGreaterThan(0.54);
  expect(c.lockProgress).toBeLessThan(0.62);
  ride(90, idle);
  expect(r.bike.proj.d).toBeLessThan(across - 0.5);
  ride(60, idle);
  expect(c.event).toEqual({ kind: 'lost', number: r.number });
  expect(c.lockTarget).toBeNull();
  expect(c.lockProgress).toBe(0);
  expect(c.hasHelmet(1)).toBe(true);
});

it('leads a distant bike on a ballistic arc that cannot follow a last-second lane change', () => {
  const { s, c, pack, ride } = grid('PINE', 1);
  const r = pack.riders[0];
  r.distance = 20;
  r.bike.place(s.course.startS + r.distance, -2);
  for (let i = 0; i < 5; i++) expect(c.tapLock()).toBe(true);
  const h = c.projectiles[0];
  const start = h.y;
  ride(20);
  const middle = h.y;
  ride(20);
  expect(2 * middle - start - h.y).toBeGreaterThan(0.3);
  expect(h.age).toBeCloseTo(40 * STEP);
  r.bike.place(r.bike.proj.s, 2, r.bike.speed);
  ride(80);
  expect(c.event).toEqual({ kind: 'miss', number: r.number });
  expect(c.projectiles).toHaveLength(0);
  expect(c.hasHelmet(1)).toBe(false);
  expect(r.fall.active).toBe(false);
});

it.each([true, false])('warns before returning fire and rewards a steering dodge (steer = %s)', (steer) => {
  const { s, c, pack, ride } = grid('PINE', 3, new PacedSession('PINE'));
  for (let i = 0; i < 5; i++) {
    if (i) ride(21);
    expect(c.tapLock()).toBe(true);
  }
  expect(c.event).toEqual({ kind: 'throw', number: 27 });
  expect(c.projectiles[0].owner).toBe(1);
  expect(c.hasHelmet(1)).toBe(false);
  expect(c.tapLock()).toBe(false);
  ride(60);
  expect(c.event).toEqual({ kind: 'hit', number: 27 });
  expect(pack.riders[1].fall.active).toBe(true);
  const hit = c.event;
  for (let i = 0; i < 6 / STEP && !c.threat; i++) ride();
  expect(c.threat).toBe(12);
  expect(c.event).toBe(hit);
  ride(66);
  expect(c.danger).toBeGreaterThan(0);
  ride(62, { ...gas, right: steer });
  if (steer) {
    // A partial lane change should soften the warning, not wipe it out.
    // Follow through on the same turn to fully shake the attacker.
    ride(68);
    expect(c.threat).toBe(12);
    // Compare with uninterrupted charging on the new straight approach.
    const uninterrupted = (66 + 62 + 68) * STEP / 2.8;
    expect(uninterrupted - c.danger).toBeGreaterThan(.16);
    expect(uninterrupted - c.danger).toBeLessThan(.22);
    ride(202);
    expect(c.event).toEqual({ kind: 'evade', number: 12 });
    expect(c.hasHelmet(12)).toBe(true);
    expect(s.recoveries).toBe(0);
  } else {
    ride(168);
    expect(c.danger).toBeGreaterThan(0.8);
    for (let i = 0; i < 90 && c.threat; i++) ride();
    expect(c.event).toEqual({ kind: 'incoming', number: 12 });
    expect(c.projectiles[0].owner).toBe(12);
    expect(c.hasHelmet(12)).toBe(false);
    ride(90);
    expect(c.event).toEqual({ kind: 'struck', number: 12 });
    expect(s.fall.active).toBe(true);
    expect(s.fall.helmetOwner).toBe(12);
    expect(s.fall.dazed).toBe(true);
    expect(s.fall.tapRise()).toBe(false);
    const rival = pack.riders.find(r => r.number === 12)!;
    rival.knockDown('loss', 1);
    expect(rival.fall.remaining).toBeCloseTo(FALL_DURATION + DAZE_DURATION);
    ride(Math.ceil(s.fall.remaining / STEP));
    expect(s.recoveries).toBe(1);
    expect(s.fall.helmetOwner).toBeNull();
  }
  expect(c.threat).toBeNull();
  expect(c.danger).toBe(0);
  expect(c.hasHelmet(1)).toBe(false);
  s.reset('race');
  const fresh = new Pack(s).combat;
  expect(fresh.hasHelmet(1)).toBe(true);
  expect(fresh.hasHelmet(12)).toBe(true);
  expect(fresh.event).toBeNull();
});

it('holds a bare rider on the ground, blocks Q and recovery, and restores protection only next race', () => {
  const { s, c, ride } = grid('PINE', 1);
  for (let i = 0; i < 5; i++) c.tapLock();
  s.recover();
  expect(c.hasHelmet(1)).toBe(false);
  s.knockDown('edge', -1);
  const start = s.time;
  expect(s.fall.duration).toBeCloseTo(3.75);
  for (let tick = 0; tick < 450; tick++) {
    expect(s.fall.active).toBe(true);
    expect(s.fall.canVault || s.fall.tapRise()).toBe(false);
    expect(s.fall.remaining).toBeCloseTo(3.75 - tick * STEP, 8);
    expect(s.fall.timeScale).toBe(1);
    if (tick * STEP < SLIDE_DURATION + DAZE_DURATION) expect(s.fall.rise).toBe(0);
    s.recover();
    expect(s.recoveries).toBe(1);
    ride();
  }
  expect(s.fall.active || s.fall.dazed).toBe(false);
  expect(s.time - start).toBeCloseTo(6.75);
  expect(s.recoveries).toBe(2);
  s.knockDown('loss', 1);
  expect(s.fall.dazed).toBe(true);
  s.reset('race');
  s.knockDown('loss', 1);
  expect(s.fall.remaining).toBe(FALL_DURATION);
  expect(s.fall.tapRise()).toBe(true);
});
