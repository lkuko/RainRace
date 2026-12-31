import { Scene } from 'three';
import { expect, it } from 'vitest';
import { CLASSIC_ROUTES, ROUTES } from '../src/data/routes';
import { STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { addRockfalls } from '../src/render/rockfall';
import { Bike, STOCK } from '../src/sim/bike';
import { Course } from '../src/world/course';
import { QUARRY, quarryCut } from '../src/world/quarry-route';
import { Rockfalls } from '../src/world/rockfall';
import { Terrain } from '../src/world/terrain';

it.each(CLASSIC_ROUTES.filter(r => r.def.id !== 'QUARRY'))('warns before each $def.id rockfall, leaves the middle open and blocks the shoulder', ({ def }) => {
  const course = new Course(def);
  const bike = new Bike(STOCK, course, new Terrain(course));
  const rocks = new Rockfalls(course);
  rocks.reset(86);
  expect(rocks.zones.length).toBeGreaterThan(0);
  for (const { s, side, stones } of rocks.zones) {
    expect(rocks.cue(s - 67)).toBeNull();
    expect(rocks.cue(s - 62)).toContain(side > 0 ? '右侧落石' : '左侧落石');
    rocks.step(5, s - 62);
    const first = stones[0];
    bike.place(first.endS, first.endD);
    expect(rocks.hits(bike)).toBe(false);
    rocks.step(5, s - 56);
    for (const f of stones) {
      expect(f.y).toBeCloseTo(course.surface(f.endS, f.endD) + f.radius);
      bike.place(f.s, side * 2.5);
      expect(rocks.hits(bike)).toBe(false);
      bike.place(f.s, f.d - side * (f.radius + .38));
      expect(rocks.hits(bike)).toBe(false);
      bike.place(f.s, f.d - side * (f.radius + .28));
      expect(rocks.hits(bike)).toBe(true);
      bike.place(f.s, f.d);
      expect(rocks.hits(bike)).toBe(true);
      bike.gF = bike.gR = false;
      bike.y = f.y + 2.5;
      expect(rocks.hits(bike)).toBe(false);
    }
    expect(rocks.cue(s + 12)).toBeNull();
  }
});

it('warns on the correct quarry road and runs a countdown independent of rider progress', () => {
  const main = new Course(ROUTES[2].def), cut = quarryCut(main);
  const rocks = new Rockfalls(main);
  const right = main.startS + QUARRY.fall, left = cut.startS + QUARRY.cutFall;
  const warning = () => rocks.cue(left - 60, cut);
  expect(rocks.cue(right - 89)).toBeNull();
  expect(rocks.cue(right - 80)).toContain('右侧落石');
  expect(rocks.cue(left - 60)).toBeNull();
  expect(rocks.cue(right - 60, cut)).toBeNull();
  expect(warning()).toMatch(/左侧落石.*5\.7 秒后落下/);
  rocks.step(4, -Infinity);
  expect(warning()).toContain('1.7 秒后落下');
  rocks.step(2, -Infinity);
  expect(warning()).toContain('等候 4.0 秒');
  for (const delta of [-10, 0, 10]) expect(rocks.cue(left + delta, cut)).toContain('尽快驶离');
  expect(rocks.cue(right - 60)).toContain('靠左');
  rocks.step(4, -Infinity);
  expect(warning()).toContain('5.7 秒后落下');
  expect(rocks.cue(left + 12, cut)).toBeNull();
});

it('sweeps the shortcut centre with a visible boulder, then clears it for the next opening', () => {
  const main = new Course(ROUTES[2].def), cut = quarryCut(main);
  const rocks = new Rockfalls(main), scene = new Scene();
  const update = addRockfalls(scene, main, rocks);
  const b = new Bike(STOCK, cut, new Terrain(cut));
  const mainBike = new Bike(STOCK, main, new Terrain(main));
  rocks.reset(41);
  const [outer, inner] = rocks.zones;
  const f = inner.stones[0], hit = f.delay + f.stopTime / 2;
  const step = (t: number) => {
    rocks.step(t, -Infinity);
    update();
  };
  step(hit);
  expect(f.d).toBeCloseTo(0);
  expect(scene.children.some(o => o.name === 'Falling rock' && o.visible &&
    o.position.x === f.x && o.position.y === f.y && o.position.z === f.z)).toBe(true);
  b.place(f.s, 0);
  expect(rocks.hits(b)).toBe(true);
  b.y += 4;
  b.gF = b.gR = false;
  expect(rocks.hits(b)).toBe(false);
  for (const rock of outer.stones) {
    mainBike.place(rock.s, 0);
    expect(rocks.hits(mainBike)).toBe(false);
  }
  b.place(f.s, 0);
  step(10 - hit);
  expect(rocks.hits(b)).toBe(false);
  expect(scene.children.every(o => !o.visible)).toBe(true);
  step(hit);
  expect(rocks.hits(b)).toBe(true);
});

it('lets a rider time the shortcut crossing and remount locally after a mistimed run', () => {
  const s = new PacedSession('QUARRY');
  for (const delay of [0, 1, 5]) {
    s.reset('sprint');
    s.rockfalls.reset(42);
    let warning = false, collision = false;
    for (let i = 0; i < 36 / STEP && !s.finished; i++) {
      if (s.quarry!.taking && s.roadCue?.id === 'rockfall') {
        warning ||= s.roadCue.text.includes('左侧落石');
      }
      s.step({ gas: s.time >= delay, left: s.distance >= 75 && s.distance < 77, right: false, brake: false, rear: false });
      if (s.fall.active) collision ||= s.fall.cause === 'rockfall';
    }
    expect(warning).toBe(true);
    expect(collision).toBe(delay === 1);
    expect(s.recoveries).toBe(Number(collision));
    expect(s.finished && s.quarry!.taking).toBe(true);
  }
});

it('reproduces a slide from a seed and changes the timing and landing point on another run', () => {
  const rocks = new Rockfalls(new Course(ROUTES[0].def));
  function slide(seed: number) {
    rocks.reset(seed);
    const zone = rocks.zones[0];
    rocks.step(1.4, zone.s - 54);
    return zone.stones[0];
  }
  const initial = slide(31);
  expect(slide(31)).toEqual(initial);
  const next = slide(32);
  expect(next.endS).not.toBe(initial.endS);
  expect(next.age).not.toBe(initial.age);
});

it('draws the same moving, bouncing stone that can knock the rider down and hides it on restart', () => {
  const c = new Course(ROUTES[2].def);
  const rocks = new Rockfalls(c);
  const bike = new Bike(STOCK, c, new Terrain(c));
  const scene = new Scene();
  const update = addRockfalls(scene, c, rocks);
  rocks.reset(93);
  const zone = rocks.zones[0], f = zone.stones[0];
  const mass = scene.getObjectByName('Falling rock')!;
  const step = (dt: number) => {
    rocks.step(dt, zone.s - 48);
    update();
    expect(mass.visible).toBe(true);
    expect(mass.position.toArray()).toEqual([f.x, f.y, f.z]);
  };
  step(-f.age + 0.25);
  bike.place(f.s, f.d);
  expect(rocks.hits(bike)).toBe(false);
  const start = Math.abs(f.d);
  step(f.dropTime - f.age);
  expect(Math.abs(f.d)).toBeLessThan(start);
  expect(f.y - f.radius).toBeCloseTo(c.surface(f.s, f.d));
  step(0.36);
  expect(f.y - f.radius).toBeGreaterThan(c.surface(f.s, f.d) + 0.4);
  expect(Math.abs(f.d)).toBeLessThan(c.hw);
  bike.place(f.s, f.d);
  expect(rocks.hits(bike)).toBe(true);
  rocks.reset(94);
  update();
  expect(mass.visible).toBe(false);
  expect(rocks.hits(bike)).toBe(false);
});
