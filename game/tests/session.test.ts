import { expect, it } from 'vitest';
import { Session } from '../src/race/session';
import { PacedSession } from './paced-session';
import { WATER, coverage } from '../src/world/wet';
import { idle } from '../src/sim/bike';
import { SECTORS } from '../src/data/tracks';

const go = { gas: true, brake: false, rear: false, left: false, right: false };

it('lets the dry outer line avoid water while keeping both lines raceable', () => {
  const run = new PacedSession();
  function ride(line: 'outer' | 'inner' | 'center') {
    run.reset('sprint');
    let wetSteps = 0;
    for (let i = 0; i < 120 * 40 && !run.finished; i++) {
      // Take opposite lines into the left hairpin and switch after its apex.
      const first = run.distance >= 70 && run.distance < 140;
      const last = run.distance >= 234 && run.distance < 282;
      const left = (line === 'outer' && first) || (line === 'inner' && last);
      const right = (line === 'inner' && first) || (line === 'outer' && last);
      run.step({ ...go, left, right });
      if (run.wet) wetSteps++;
    }
    expect(run.finished).toBe(true);
    expect(run.recoveries).toBe(0);
    return { time: run.time, wetSteps };
  }
  const outer = ride('outer'), inner = ride('inner');
  expect(outer.wetSteps).toBeLessThan(inner.wetSteps);
  expect(Math.abs(outer.time - inner.time)).toBeLessThan(0.2);
});

it('completes both turns with the reference driver, then restarts', () => {
  const run = new PacedSession();
  run.reset('sprint');
  expect(run.endM - run.startM).toBe(400);
  function sprint() {
    let maxOffset = 0, touchedFront = false, touchedRear = false;
    for (let i = 0; i < 120 * 50 && !run.finished; ++i) {
      run.step(go);
      touchedFront ||= run.bike.wetFront > 0;
      touchedRear ||= run.bike.wetRear > 0;
      maxOffset = Math.max(maxOffset, Math.abs(run.bike.proj.d));
    }
    expect(run.finished).toBe(true);
    expect(run.recoveries).toBe(0);
    expect(run.distance).toBe(400);
    expect(run.mode).toBe('sprint');
    expect(run.results).toHaveLength(1);
    expect(run.results[0].index).toBe(0);
    expect(run.results[0].time).toBe(run.time);
    expect(run.split).toBeGreaterThan(0);
    expect(run.exitSpeed).toBeGreaterThan(20);
    expect(maxOffset).toBeLessThan(run.course.hw);
    expect(touchedFront && touchedRear).toBe(true);
    return run.time;
  }
  const time = sprint();
  run.recover();
  run.step(go);
  expect(run.time).toBe(time);
  run.reset();
  expect(run.time).toBe(0);
  expect(run.split).toBeNull();
  expect(sprint()).toBeCloseTo(time, 7);
});

it('steers left on input and permits manual steering beyond the road', () => {
  const run = new Session();
  run.bike.place(run.course.startS, 0, 20);
  for (let i = 0; i < 96; i++) run.step({ ...go, left: true });
  expect(run.fall.active).toBe(false);
  expect(run.bike.proj.d).toBeLessThan(-1);
  expect(run.recoveries).toBe(0);
  run.assist = false;
  run.bike.place(run.course.startS + run.distance, -run.course.hw - 2, run.bike.speed);
  for (let i = 0; i < 120 * 1.5; i++) run.step(go);
  expect(run.recoveries).toBe(0);
  expect(run.bike.proj.d).toBeLessThan(-run.course.hw + 0.4);
  expect(run.penalty).toBe(0);
});

it('charges recovery once, preserves completed gates and freezes the split after exit', () => {
  const run = new PacedSession();
  run.reset('sprint');
  for (let i = 0; i < 120 * 15 && run.distance < 132; i++) run.step(go);
  const before = run.time;
  run.recover();
  expect(run.time).toBeCloseTo(before + 3);
  expect(run.distance).toBeGreaterThanOrEqual(100);
  expect(run.distance).toBeLessThan(132);
  for (let i = 0; i < 120 * 15 && run.distance < 240; i++) run.step(go);
  const split = run.split;
  expect(split).toBeGreaterThan(3);
  run.recover();
  expect(run.distance).toBeGreaterThanOrEqual(220);
  expect(run.split).toBe(split);
  expect(run.penalty).toBe(6);
});

it('covers a 25 cm pool even between frames and never counts the dry edge', () => {
  const p = { s: 5, d: 2, rs: 0.125, rd: 1 };
  for (let phase = 0; phase < 50; phase++) {
    let wet = 0;
    for (let s = 4 + phase / 100; s < 6; s += 0.5) {
      wet += coverage(p, s, 2, s + 0.5, 2) * 0.5;
      expect(coverage(p, s, 3.01, s + 0.5, 3.01)).toBe(0);
    }
    expect(wet).toBeCloseTo(0.25, 6);
  }
  WATER.forEach((pool, i) => {
    if (i > 0) expect(pool.s - pool.rs).toBeGreaterThan(WATER[i - 1].s + WATER[i - 1].rs);
  });
});

it('stops on gravel and water without going into reverse', () => {
  const run = new Session();
  function braking(d: number) {
    const bike = run.bike;
    bike.place(run.course.startS + 108, d, 60 / 3.6);
    const x = bike.x, z = bike.z;
    const input = { ...idle(), brake: 1 };
    for (let i = 0; i < 120 * 5; i++) bike.step(1 / 120, input);
    expect(bike.speed).toBeLessThan(0.1);
    return Math.hypot(bike.x - x, bike.z - z);
  }
  const dry = braking(-1.75), wet = braking(1.75);
  expect(wet / dry).toBeGreaterThan(1.2);
  expect(wet / dry).toBeLessThan(1.4);
});

it('rear brake initiates slip then lets the tyre recover', () => {
  const run = new Session('PINE');
  run.bike.place(run.course.startS + 20, 0, 16);
  for (let i = 0; i < 30; i++) run.step({ ...go, rear: true, right: true });
  expect(run.bike.slide).toBeGreaterThan(0.8);
  expect(run.bike.speed).toBeLessThan(16);
  for (let i = 0; i < 84; i++) run.step({ ...go, gas: false });
  expect(run.fall.active).toBe(false);
  expect(run.bike.slide).toBeLessThan(0.1);
});

it('keeps stopped riders on the starting grid until given throttle', () => {
  const run = new Session();
  for (let i = 0; i < 120 * 10; i++) run.step({ ...go, gas: false });
  expect(run.distance).toBeLessThan(0.02);
  expect(run.bike.speed).toBeLessThan(0.02);
  expect(run.recoveries).toBe(0);
});

it('detects each wheel entering and leaving the same pool separately', () => {
  const run = new Session();
  const { bike } = run;
  bike.place(run.course.startS + 2, WATER[0].d, 12);
  let frontOnly = false, rearOnly = false;
  for (let i = 0; i < 120; i++) {
    bike.step(1 / 120, idle());
    frontOnly ||= !!bike.wetFront && !bike.wetRear;
    rearOnly ||= !bike.wetFront && !!bike.wetRear;
  }
  expect(frontOnly && rearOnly).toBe(true);
  expect(run.wet).toBe(false);
});

it('stays on the continuous 1800 m course from the breakwater to the tidal flats', () => {
  const run = new PacedSession();
  expect(run.mode).toBe('full');
  expect(run.course.finishS - run.course.startS).toBe(1800);
  expect(run.startM).toBe(0);
  expect(run.endM).toBe(1800);
  const maxCurvature = Math.max(...run.course.k.map(Math.abs));
  expect(maxCurvature).toBeLessThan(0.03);
  expect(run.course.y[run.course.finishS]).toBeCloseTo(8);
  expect(run.course.y[run.course.finishS]).toBeGreaterThan(run.course.y[run.course.startS]);
  const wet = new Set<number>();
  let offset = 0;
  for (let i = 0; i < 120 * 120 && !run.finished; ++i) {
    run.step(go);
    if (run.wet) wet.add(run.sector);
    offset = Math.max(Math.abs(run.bike.proj.d), offset);
  }
  expect(run.finished).toBe(true);
  expect(run.distance).toBe(1800);
  expect(run.sector).toBe(2);
  expect(run.results.map(r => r.index)).toEqual([0, 1, 2]);
  expect(run.results.every(r => r.time > 0 && r.exitSpeed > 0 && !r.penalty)).toBe(true);
  expect(run.results.reduce((s, r) => s + r.time, 0)).toBe(run.time);
  expect(run.recoveries).toBe(0);
  expect(offset).toBeLessThan(run.course.hw);
  expect([...wet]).toEqual([0, 1, 2]);
  run.reset();
  expect(run.mode).toBe('full');
  expect(run.results).toEqual([]);
  expect(run.distance).toBe(0);
  expect(run.sector).toBe(0);
});

it('practises only the selected sector and reuses the same terrain and bike on retry', () => {
  const run = new PacedSession();
  const { course, terrain, bike } = run;
  for (const [i, sector] of SECTORS.entries()) {
    run.reset('practice', i);
    expect(run.mode).toBe('practice');
    expect(run.startM).toBe(sector.start);
    expect(run.endM).toBe(sector.end);
    for (let tick = 0; tick < 120 * 50 && !run.finished; ++tick) run.step(go);
    expect(run.finished).toBe(true);
    expect(run.distance).toBe(sector.end);
    expect(run.split).toBeGreaterThan(0);
    expect(run.exitSpeed).toBeGreaterThan(0);
    expect(run.split).toBeLessThan(run.time);
    expect(run.sector).toBe(i);
    expect(run.recoveries).toBe(0);
    expect(run.results).toHaveLength(1);
    expect(run.results[0]).toMatchObject({ index: i, time: run.time, penalty: 0 });
    run.reset();
    expect(run.mode).toBe('practice');
    expect(run.distance).toBe(sector.start);
    expect(run.exitSpeed).toBeNull();
    expect(run.split).toBeNull();
    expect(run.sector).toBe(i);
    expect(run.time).toBe(0);
    expect(run.results).toEqual([]);
    expect(run.course).toBe(course);
    expect(run.terrain).toBe(terrain);
    expect(run.bike).toBe(bike);
  }
});

it('assigns each penalty to the current sector only, including immediately after a gate', () => {
  const run = new PacedSession();
  for (let tick = 0; tick < 120 * 100 && run.sector === 0; ++tick) run.step(go);
  const first = { ...run.results[0] };
  run.recover();
  expect(run.sector).toBe(1);
  expect(run.distance).toBe(400);
  expect(run.results).toEqual([first]);
  for (let tick = 0; tick < 120 * 100 && run.sector === 1; ++tick) run.step(go);
  run.recover();
  expect(run.sector).toBe(2);
  expect(run.distance).toBe(1050);
  for (let tick = 0; tick < 120 * 100 && !run.finished; ++tick) run.step(go);
  expect(run.results.map(r => r.penalty)).toEqual([0, 3, 3]);
  expect(run.penalty).toBe(6);
  expect(run.results.reduce((s, r) => s + r.time, 0)).toBe(run.time);
  expect(run.results[0]).toEqual(first);
});

it('clears previous results when switching modes and keeps practice recovery after the start gate', () => {
  const run = new PacedSession();
  run.reset('sprint');
  for (let tick = 0; tick < 120 * 40 && !run.finished; ++tick) run.step(go);
  const prior = run.results;
  expect(prior).toHaveLength(1);
  run.reset('practice', 2);
  expect(run.results).toEqual([]);
  expect(run.split).toBeNull();
  expect(run.exitSpeed).toBeNull();
  run.recover();
  expect(run.distance).toBe(1050);
  expect(run.penalty).toBe(3);
  for (let tick = 0; tick < 120 * 50 && !run.finished; ++tick) run.step(go);
  expect(run.results[0]).toMatchObject({ index: 2, penalty: 3, time: run.time });
  expect(prior).toHaveLength(1);
  expect(prior[0].penalty).toBe(0);
  run.reset('full');
  expect(run.distance).toBe(0);
  expect(run.penalty).toBe(0);
  expect(run.finished).toBe(false);
});
