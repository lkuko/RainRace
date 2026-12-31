import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { lossCause } from '../src/race/fall';
import { GhostTrack } from '../src/race/ghost';
import { Session } from '../src/race/session';
import { COM_H } from '../src/sim/bike';
import type { Course, Proj } from '../src/world/course';
import { forkOffset, FORK_WIDTH, LANDING_HEIGHT, roadClearance } from '../src/world/fork';
import { buildTerrain } from '../src/world/terrain';
import { coverage, poolsFor, roadWater, WATER, wetFraction } from '../src/world/wet';

const options = { seed: 82037, numRuns: 128 };
const tracks = ['COAST', 'PINE', 'QUARRY'] as const;
const route = fc.constantFrom(...tracks);
const cm = (min: number, max: number) => fc.integer({ min: min * 100, max: max * 100 }).map(n => n / 100);
const rides = { COAST: new Session(), PINE: new Session('PINE'), QUARRY: new Session('QUARRY') };
const city = new Session('NEON');
const jump = city.neon!.roads.jump;
const jumpTerrain = buildTerrain(jump);
const jumpGap = jump.def.deckGap!;
const jumpMid = jump.startS + (jumpGap.lip + jumpGap.landing) / 2;

it('the signed boundary describes exactly the union of both roads, including the merge', () =>
  fc.assert(fc.property(route, cm(-5, 185), cm(-16, 16), (id, m, d) => {
    const { fork: f, hw } = rides[id].course, s = f.start + m;
    const main = Math.abs(d) <= hw, branch = Math.abs(d - forkOffset(f, s)) <= FORK_WIDTH;
    expect(roadClearance(f, s, d, hw) >= 0).toBe(main || branch);
  }), { ...options, numRuns: 1024 }));

it('a high crossing clears the missing span, a low one falls and replay validation rejects the divider', () =>
  fc.assert(fc.property(route, cm(.1, 6.9), cm(-2.9, 2.9), cm(.01, .7), (id, m, offset, delta) => {
    const { course: c, bike } = rides[id], f = c.fork, s = f.lip + m;
    const d = forkOffset(f, s) + offset;
    bike.place(s, d, 20);
    const limit = c.sample(c.y, bike.proj.s) + LANDING_HEIGHT - .22 + COM_H;
    bike.y = limit + delta;
    expect(lossCause(bike)).toBeNull();
    bike.y = limit - delta;
    expect(lossCause(bike)).toBe('bridge');
    const score = { total: 10, splits: [10] };
    function replay(at: number) {
      const track = new GhostTrack([[0, 0, 0, 0, 0],
        [5, Math.round((s - c.startS) * 100), Math.round(at * 100), 0, 0, 50, 10], [10, 180000, 0, 0, 0]]);
      return GhostTrack.decode(track.encode('branch', score), 'branch', score, 1800, id);
    }
    expect(replay(d)?.at(.05)?.lateral).toBeCloseTo(d, 6);
    expect(replay(f.side * 6)).toBeNull();
  }), options));

it('seeded forest and coastal rockfalls approach from the posted side, stay above ground and settle once', () =>
  fc.assert(fc.property(fc.constantFrom('COAST', 'PINE'), fc.integer(), fc.integer({ min: 1, max: 600 }), (id, seed, ticks) => {
    const { course: c, rockfalls } = rides[id];
    rockfalls.reset(seed);
    for (const { s, stones, side } of rockfalls.zones) {
      rockfalls.step(ticks / 120, s - 59);
      for (const rock of stones) if (rock.age >= 0) {
        expect(rock.d * side - rock.radius).toBeGreaterThanOrEqual(3.1 - 1e-10);
        expect(rock.y - rock.radius).toBeGreaterThanOrEqual(c.surface(rock.s, rock.d) - 1e-10);
      }
      rockfalls.step(6, s);
      for (const rock of stones) {
        expect(rock.d).toBe(rock.endD);
        expect(rock.s).toBe(rock.endS);
        expect(rock.y - rock.radius).toBeCloseTo(c.surface(rock.s, rock.d), 9);
      }
      const settled = JSON.stringify(stones);
      rockfalls.step(1, s - 59);
      expect(JSON.stringify(stones)).toBe(settled);
    }
  }), options));

it('quarry rockfalls repeat on both roads without obstructing the main line or the safe window', () =>
  fc.assert(fc.property(fc.integer(), fc.integer({ min: 1, max: 1199 }), (seed, ticks) => {
    const { rockfalls } = rides.QUARRY;
    rockfalls.reset(seed);
    rockfalls.step(ticks / 120, -Infinity);
    for (const { course, stones, side } of rockfalls.zones) {
      for (const f of stones) {
        expect(Math.sign(f.endD + f.travel)).toBe(side);
        if (ticks < 5.7 * 120) expect(f.age).toBeLessThan(0);
        if (f.age < 0) continue;
        if (!course.def.quarryCut) expect(f.d * side - f.radius).toBeGreaterThanOrEqual(2.35 - 1e-10);
        expect(f.y - f.radius).toBeGreaterThanOrEqual(course.surface(f.s, f.d) - 1e-10);
      }
    }
    const ages = rockfalls.zones.flatMap(z => z.stones.map(f => f.age));
    rockfalls.step(10, 0);
    rockfalls.zones.flatMap(z => z.stones).forEach((f, i) => expect(f.age).toBeCloseTo(ages[i], 9));
  }), options));

it('the puddle index agrees with summing all intersections in either direction', () => {
  const fields = [WATER, ...tracks.map(poolsFor), roadWater(rides.QUARRY.quarry!.cut.def)];
  for (const pools of fields) for (const [i, p] of pools.entries()) {
    expect(p.rs > 0 && p.rd > 0).toBe(true);
    if (i) expect(pools[i - 1].s + pools[i - 1].rs).toBeLessThan(p.s - p.rs);
  }
  const m = cm(0, 1800), d = cm(-5, 5);
  return fc.assert(fc.property(fc.constantFrom(...fields), m, d, m, d, (pools, a, b, x, y) => {
    const sum = pools.reduce((total, p) => total + coverage(p, a, b, x, y), 0);
    expect(wetFraction(a, b, x, y, pools)).toBeCloseTo(sum, 8);
    expect(wetFraction(x, y, a, b, pools)).toBeCloseTo(sum, 8);
  }), options);
});

it('even sub-micrometre wheel travel across the shoreline is only partly wet', () =>
  fc.assert(fc.property(fc.integer({ min: 1, max: 40 }), n => {
    const p = { s: 0, d: 0, rs: 1, rd: 1 }, e = n * 1e-8;
    for (const dx of [e, -e]) expect(coverage(p, 1 - dx, 0, 1 + dx, 0)).toBeCloseTo(.5, 6);
  }), { ...options, examples: [[1]] }));

it('sessions share only static course data and sample identical terrain in reverse order', () =>
  fc.assert(fc.property(route, fc.array(fc.tuple(cm(0, 1800), cm(-75, 75)), { minLength: 4, maxLength: 20 }),
    (id, points) => {
      const first = rides[id], second = new Session(id), c = first.course;
      expect(first.course).toBe(second.course);
      for (const key of ['bike', 'terrain', 'rockfalls', 'style', 'results', 'fall'] as const)
        expect(first[key]).not.toBe(second[key]);
      const heights = points.map(([s, d]) => c.pointAt(c.startS + s, d, { x: 0, z: 0 }))
        .map(({ x, z }) => ({ x, z, h: first.terrain.height(x, z) }));
      for (const { x, z, h } of heights.reverse()) {
        expect(Number.isFinite(h)).toBe(true);
        expect(second.terrain.height(x, z)).toBe(h);
        const n = first.terrain.normal(x, z, { x: 0, y: 0, z: 0 });
        expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1, 12);
      }
    }), { ...options, numRuns: 32 }));

it('a jump deck owns only its physical corridor and leaves distant terrain untouched', () => {
  fc.assert(fc.property(cm(-30, 30), (lateral) => {
    const p = jump.pointAt(jumpMid, lateral, { x: 0, z: 0 });
    expect(jumpTerrain.height(p.x, p.z)).toBe(jump.surface(jumpMid, lateral));
  }), { ...options, numRuns: 256 });
  return fc.assert(fc.property(fc.constantFrom(-1, 1), fc.integer({ min: 160, max: 5000 }), (side, distance) => {
    const p = jump.pointAt(jumpMid, side * distance, { x: 0, z: 0 });
    expect(jumpTerrain.height(p.x, p.z)).toBe(jumpTerrain.land(p.x, p.z));
  }), { ...options, numRuns: 256 });
});

it('open-course sampling and hinted projection match their general definitions exactly', () => {
  const index = (c: Course, i: number) => c.closed
    ? ((i % c.n) + c.n) % c.n
    : Math.min(c.n - 1, Math.max(0, i));
  const sample = (c: Course, a: Float32Array, s: number) => {
    const x = c.closed ? ((s % c.length) + c.length) % c.length : Math.min(c.length, Math.max(0, s));
    const i = Math.floor(x), t = x - i;
    return a[index(c, i)] * (1 - t) + a[index(c, i + 1)] * t;
  };
  const project = (c: Course, x: number, z: number, hint: number, window: number): Proj => {
    let best = -1, bd = Infinity;
    if (hint < 0) {
      for (let i = 0; i < c.n; i++) {
        const dx = x - c.x[i], dz = z - c.z[i], q = dx * dx + dz * dz;
        if (q < bd) { bd = q; best = i; }
      }
    } else {
      const start = hint - window, end = hint + window;
      const last = c.closed ? end : index(c, end);
      for (let k = c.closed ? start : index(c, start); k <= last; k++) {
        const i = c.closed ? index(c, k) : k, dx = x - c.x[i], dz = z - c.z[i], q = dx * dx + dz * dz;
        if (q < bd) { bd = q; best = i; }
      }
    }
    const dx = x - c.x[best], dz = z - c.z[best], along = dx * c.tx[best] + dz * c.tz[best];
    const d = -dx * c.tz[best] + dz * c.tx[best];
    const scale = c.def.id !== 'QUARRY' && d > 5 ? Math.max(.3, 1 - c.k[best] * d) : 1;
    return { i: best, d, s: c.closed ? ((best + along / scale) % c.length + c.length) % c.length : Math.min(c.length, Math.max(0, best + along / scale)) };
  };
  for (const c of [...Object.values(rides).map(r => r.course), city.course]) {
    const values = new Float32Array(c.n).fill(1);
    values[0] = NaN;
    values[1] = Infinity;
    values[c.n - 2] = -Infinity;
    for (const s of [-10, 0, c.length, c.length + 10]) expect(c.sample(values, s)).toBe(sample(c, values, s));
  }
  return fc.assert(fc.property(
    fc.constantFrom(...tracks, 'NEON' as const),
    fc.integer({ min: -10000, max: 100000 }).map(n => n / 100),
    cm(-80, 80),
    fc.integer({ min: -80, max: 80 }),
    fc.boolean(),
    fc.integer({ min: 1, max: 60 }),
    (id, station, lateral, delta, full, window) => {
      const c = id === 'NEON' ? city.course : rides[id].course, p = c.pointAt(station, lateral, { x: 0, z: 0 });
      for (const values of [c.y, c.tx, c.tz, c.k]) expect(c.sample(values, station)).toBe(sample(c, values, station));
      const hint = full ? -1 : index(c, Math.round(c.wrap(station)) + delta), out = { s: 0, d: 0, i: 0 };
      expect(c.project(p.x, p.z, hint, out, window)).toEqual(project(c, p.x, p.z, hint, window));
    },
  ), { ...options, numRuns: 256 });
});
