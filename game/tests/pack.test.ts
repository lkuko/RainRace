import { describe, expect, it } from 'vitest';
import { CLASSIC_ROUTES } from '../src/data/routes';
import { Pack } from '../src/race/pack';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';

const gas = { gas: true, brake: false, left: false, right: false, rear: false };

describe.each(CLASSIC_ROUTES)('head to head on $def.name', ({ def }) => {
  it.each([0, 1, 2, 4])('settles a clean race with %i AI riders', (count) => {
    const s = new PacedSession(def.id);
    s.reset('race');
    const pack = new Pack(s, count);
    expect(pack.riders.map((r) => r.number)).toEqual([12, 27, 46, 88].slice(0, count));
    expect(pack.position).toBe(count + 1);
    for (let tick = 0; tick < 100 / STEP && !s.finished; tick++) {
      s.step(gas, pack.leadS);
      pack.step();
    }
    pack.settle();
    const order = pack.standings();
    expect(order).toHaveLength(count + 1);
    expect(order[pack.position - 1].number).toBe(1);
    expect(order.every((r) => r.finishTime !== null && r.distance === 1800)).toBe(true);
    expect(s.recoveries).toBe(0);
    expect(pack.riders.every((r) => r.recoveries === 0)).toBe(true);
  });

  it('runs four independent bikes on one course and settles a close, clean race', () => {
    const s = new PacedSession(def.id);
    s.reset('race');
    const pack = new Pack(s);
    expect(pack.riders.map((r) => r.number)).toEqual([12, 27, 46]);
    expect(pack.position).toBe(4);
    expect(new Set([s.bike, ...pack.riders.map((r) => r.bike)]).size).toBe(4);
    for (const r of pack.riders) {
      expect(r.bike.course).toBe(s.course);
      expect(r.bike.terrain).toBe(s.terrain);
    }

    let clearance = Infinity,
      farSide = 0,
      crash = false;
    const field = [s, ...pack.riders];
    const places = new Set([pack.position]);
    const wet = new Set<number>();
    for (let tick = 0; tick < 100 / STEP && !s.finished; tick++) {
      s.step(gas);
      pack.step();
      places.add(pack.position);
      for (const [i, r] of pack.riders.entries()) {
        if (r.finishTime !== null) continue;
        const b = r.bike;
        if (b.crashed > 0) crash = true;
        if (b.wetRear || b.wetFront) wet.add(r.number);
        farSide = Math.max(farSide, Math.abs(b.proj.d));
        // Compare footprints in road coordinates. Bikes are roughly twice
        // as long as their handlebar span.
        for (let j = 0; j <= i; j++) {
          const other = field[j];
          const ds = r.distance - other.distance;
          if (Math.abs(ds) < 3) clearance = Math.min(clearance, Math.hypot(ds / 2, b.proj.d - other.bike.proj.d));
        }
      }
    }
    expect(places.size).toBeGreaterThanOrEqual(3);
    expect(wet.size).toBe(3);
    expect(crash).toBe(false);
    expect(farSide).toBeLessThan(s.course.hw - 0.25);
    expect(clearance).toBeGreaterThan(0.85);
    expect(s.recoveries).toBe(0);
    expect(pack.riders.every((r) => r.recoveries === 0)).toBe(true);
    expect(s.finished).toBe(true);
    expect(s.distance).toBe(1800);
    expect(s.results).toHaveLength(3);
    const before = pack.elapsed;
    const time = s.time;
    pack.settle();
    const table = pack.standings();
    expect(s.time).toBe(time);
    expect(pack.elapsed - before).toBeLessThan(15);
    expect(table[pack.position - 1].number).toBe(1);
    expect(table.every((a) => a.finishTime !== null && a.distance === s.endM)).toBe(true);
    expect(table.at(-1)!.finishTime! - table[0].finishTime!).toBeLessThan(6);
    for (let i = 1; i < table.length; i++) expect(table[i].finishTime!).toBeGreaterThan(table[i - 1].finishTime!);
    pack.settle();
    pack.step();
    expect(pack.standings()).toEqual(table);
  });
});

it('lets the reference rider choose a different forest line and finish the race', () => {
  const s = new PacedSession('PINE');
  s.reset('race');
  const pack = new Pack(s);
  let turnStart: number | null = null;
  const places = new Set<number>();
  for (let i = 0; i < 100 / STEP && !s.finished; i++) {
    if (turnStart === null && s.distance >= 130) turnStart = i;
    s.step({ ...gas, left: turnStart !== null && (i - turnStart) * STEP < 0.4 });
    pack.step();
    places.add(pack.position);
  }
  pack.settle();
  expect(s.recoveries).toBe(0);
  expect(s.finished).toBe(true);
  expect(places.size).toBeGreaterThanOrEqual(3);
  expect(pack.position).toBeGreaterThan(0);
  expect(pack.position).toBeLessThanOrEqual(pack.riders.length + 1);
  expect(pack.standings().map((rider) => rider.number)).toContain(1);
});

it('keeps the physical clock independent of penalties and ranks by the adjusted finish', () => {
  const s = new PacedSession();
  s.reset('race');
  const pack = new Pack(s);
  // A recovery before moving costs time but does not give the AI a
  // three-second leap or change the starting grid.
  const start = pack.standings();
  s.recover();
  expect(pack.standings()).toEqual(start);
  expect(pack.elapsed).toBe(0);
  expect(s.time).toBe(3);
  for (let i = 0; i < 100 / STEP && !s.finished; i++) {
    s.step(gas);
    pack.step();
  }
  expect(s.finished).toBe(true);
  expect(s.time - pack.elapsed).toBeCloseTo(3, 1);
  expect(pack.riders.some((r) => r.finishTime === null)).toBe(true);
  pack.settle();
  expect(pack.position).toBe(4);
  expect(pack.standings().at(-1)).toMatchObject({ number: 1, finishTime: s.time });
});

it('bounds results simulation and orders any unfinished riders by distance', () => {
  const s = new Session('PINE');
  s.reset('race');
  const pack = new Pack(s);
  pack.settle();
  expect(pack.elapsed).toBe(0);
  for (const r of pack.riders) r.bike.frozen = true;
  s.finished = true;
  s.distance = s.endM;
  s.time = 73.45;
  pack.settle();
  expect(pack.elapsed).toBe(15);
  expect(pack.standings().map((r) => r.number)).toEqual([1, 46, 12, 27]);
  expect(pack.riders.every((r) => r.finishTime === null)).toBe(true);
  pack.settle();
  expect(pack.elapsed).toBe(15);
});
