import { describe, expect, it } from 'vitest';
import { PrecisionRun } from '../src/race/neon-gates';
import { Session, STEP, type RiderInput } from '../src/race/session';
import { PacedSession } from './paced-session';
import { precisionGates } from '../src/world/neon';

const throttle = { gas: true, brake: false, rear: false, left: false, right: false };
const [homeLeft, homeRight, finalBrake] = precisionGates.slice(-3).map(g => g.m);
const line = (m: number): RiderInput => ({
  ...throttle,
  brake: (m >= 120 && m < 131) || (m >= finalBrake - 12 && m < finalBrake - 1),
  left: (m >= 635 && m < 669) || (m >= homeLeft - 38 && m < homeLeft + 1),
  right: (m >= 573 && m < 607) || (m >= 697 && m < 731) || (m >= homeRight - 38 && m < homeRight + 1),
});

function ride(s: Session, end = s.endM, input = line) {
  for (let tick = 0; tick < 150 / STEP && s.distance < end && !s.finished && !s.fall.active; tick++)
    s.step(input(s.distance));
  expect(s.fall.active).toBe(false);
  expect(s.distance).toBeGreaterThanOrEqual(end);
}

describe('Neon Hub precision gates', () => {
  it('rewards braking and steering on the same reference line without adding clock penalties', () => {
    const s = new PacedSession('NEON');
    const passes = s.neon!.precision.passes;
    ride(s, s.endM, () => throttle);
    expect([...passes.keys()]).toEqual([132, 606, 668, 730, 2522, 2614, 2730]);
    expect([...passes.values()].every(p => !p.clean)).toBe(true);
    expect(s.penalty).toBe(0);
    expect(s.recoveries).toBe(0);
    const slow = s.time;
    s.reset();
    expect(passes.size).toBe(0);
    ride(s);
    expect(passes.size).toBe(7);
    expect([...passes.values()].every(p => p.clean)).toBe(true);
    expect(s.penalty).toBe(0);
    expect(s.recoveries).toBe(0);
    expect(slow - s.time).toBeGreaterThan(3);
  });

  it('requires three consecutive clean gates and ends the free acceleration at 850 m', () => {
    const s = new PacedSession('NEON'), n = s.neon!;
    s.reset('practice', 1);
    ride(s, 606);
    expect(s.roadCue?.text).toBe('连过 1/3 · 下一门向左');
    ride(s, 668);
    expect(s.roadCue?.text).toBe('连过 2/3 · 下一门向右');
    expect(n.gateActive).toBe(false);
    ride(s, 730);
    expect(s.roadCue?.text).toBe('三连成功 · 加速 120 m');
    expect(n.gateLeft).toBeCloseTo(120, 0);
    ride(s, 790);
    expect(s.bike.drive).toBeGreaterThan(1);
    expect(s.bike.gripMod).toBeGreaterThan(1);
    ride(s, 850);
    expect(n.gateActive).toBe(false);
    expect([s.bike.drive, s.bike.gripMod, n.energy]).toEqual([1, 1, 0]);
    ride(s);
    expect([...n.precision.passes.keys()]).toEqual([606, 668, 730]);

    s.reset();
    ride(s, 740, m => ({ ...line(m), left: false }));
    expect([...n.precision.passes.values()].map(p => p.clean)).toEqual([true, false, true]);
    expect(n.gateActive).toBe(false);
  });

  it('clears the boost and current streak on recovery and replaces the prior result on a retry', () => {
    const s = new PacedSession('NEON'), n = s.neon!;
    s.reset('practice', 1);
    ride(s, 760);
    s.recover();
    expect(s.distance).toBe(400);
    expect(n.gateActive).toBe(false);
    expect(s.bike.drive).toBe(1);
    ride(s, 608, () => throttle);
    expect(s.roadCue?.text).toContain('触发减速');
    expect(n.precision.passes.get(606)?.clean).toBe(false);
    s.recover();
    expect(s.roadCue?.id).not.toBe('precision-result');
    ride(s, 740);
    expect(n.precision.passes.size).toBe(3);
    expect(n.gateActive).toBe(true);
  });

  it('judges the centre at the crossing, including both edges, and explains which way the rider missed', () => {
    const { bike } = new Session('NEON'), run = new PrecisionRun();
    const pass = (m: number, from: number, to: number) => {
      bike.proj.d = from;
      run.beforeStep(bike);
      bike.proj.d = to;
      run.cross(bike, m - .125, m + .125);
      return run.passes.get(m);
    };
    expect(pass(606, 1.75, 1.25)?.clean).toBe(true);
    expect(pass(606, 4.25, 4.75)?.clean).toBe(true);
    expect(pass(668, -1.75, -1.25)?.clean).toBe(true);
    expect(pass(668, -4.25, -4.75)?.clean).toBe(true);
    expect(pass(606, 1, 1.5)).toMatchObject({ clean: false, detail: '偏左 0.3 米' });
    expect(pass(668, -.75, -.75)).toMatchObject({ clean: false, detail: '偏右 0.8 米' });
    run.respawn();
    expect(run.cue(bike, 609)).toBeUndefined();
    expect(run.cue(bike, 610)?.text).toContain('向左');
    bike.proj.d = -5;
    expect(run.cue(bike, 640)?.text).toContain('向右');
  });

  it('rounds the speed at the timing line and ignores reverse travel, repeated samples and teleports', () => {
    const { bike } = new Session('NEON'), run = new PrecisionRun();
    bike.speed = 75.6 / 3.6;
    bike.vx = 75.3 / 3.6;
    run.beforeStep(bike);
    run.cross(bike, 132.1, 131.9);
    run.cross(bike, 132, 132.1);
    run.cross(bike, 131, 132);
    expect(run.passes.size).toBe(0);
    run.cross(bike, 131.875, 132.125);
    expect(run.passes.get(132)).toMatchObject({ clean: true, detail: '75 km/h' });
    run.cross(bike, 131.875, 132.375);
    expect(run.passes.get(132)).toMatchObject({ clean: false, detail: '超速 1 km/h' });
  });

  it('slows a missed line without changing heading, stalling the bike or carrying drag after recovery', () => {
    const { bike } = new Session('NEON'), run = new PrecisionRun();
    run.beforeStep(bike);
    run.cross(bike, 605.9, 606);
    bike.vx = 12;
    bike.vz = -16;
    run.beforeStep(bike);
    expect(bike.vx).toBeLessThan(12);
    expect(bike.vx / bike.vz).toBeCloseTo(-.75);
    for (let i = 1; i < 1 / STEP; i++) run.beforeStep(bike);
    expect(Math.hypot(bike.vx, bike.vz)).toBeCloseTo(10);
    expect(run.cue(bike, 607)).toBeUndefined();
    bike.vx = 5;
    bike.vz = 0;
    run.cross(bike, 667.8, 668);
    run.beforeStep(bike);
    expect(bike.vx).toBe(5);
    run.respawn();
    bike.vx = 20;
    run.beforeStep(bike);
    expect(bike.vx).toBe(20);
  });

  it('uses the same strip in manual riding and will not pay a streak from old results', () => {
    const s = new Session('NEON'), n = s.neon!;
    s.assist = false;
    const cross = (m: number, d: number) => {
      s.distance = m - .06;
      s.bike.place(s.course.startS + s.distance, d, 18);
      s.step(throttle);
      expect(n.precision.passes.get(m)?.clean).toBe(true);
    };
    cross(606, 3);
    cross(668, -3);
    s.recover();
    cross(730, 3);
    expect(n.precision.passes.size).toBe(3);
    expect(n.gateActive).toBe(false);
  });
});
