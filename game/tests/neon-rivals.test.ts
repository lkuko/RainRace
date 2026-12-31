import { expect, it } from 'vitest';
import { resolveContact } from '../src/race/contact';
import { GhostBook, GhostRecorder, GhostTrack } from '../src/race/ghost';
import { Pack } from '../src/race/pack';
import { BestTimes, keyFor, scoreRun } from '../src/race/records';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { ridingPose } from '../src/sim/pose';
import { NEON, neonWidth, precisionGates, spiral } from '../src/world/neon';
import { NEON_BRIDGE } from '../src/world/neon-bridge';

const gas = { gas: true, left: false, right: false, brake: false, rear: false };

it('counts portals crossed by a gentle push between timing ticks', () => {
  const s = new Session('NEON');
  s.reset('race');
  const rival = new Pack(s, 1).riders[0].bike;
  s.sector = 2;
  for (const gate of [NEON.A, NEON.B, NEON.D, NEON.C]) {
    s.distance = gate - .04;
    const before = s.course.startS + s.distance;
    s.bike.place(before, 0, 20);
    rival.place(before - 2.03, 0, 20.6);
    expect(resolveContact(s.bike, rival)?.severe).toBe(false);
    expect(s.bike.proj.s - s.course.startS).toBeGreaterThan(gate);
    s.step(gas);
  }
  expect(s.neon!.checkpoint).toBe('C');
  s.bike.place(s.course.finishS - .05, 0, 20);
  s.step(gas);
  expect(s.finished).toBe(true);
});

it('races four physical lines through the interchange and scores a shared finish', () => {
  const s = new PacedSession('NEON');
  s.reset('race');
  const pack = new Pack(s, 4);
  const roads = pack.riders.map(() => new Set<string>());
  const crossingHeights: number[][] = pack.riders.map(() => []);
  const jumper = pack.riders[0];
  const launch = jumper.neon!;
  let widest = 0, approach = 0, takeoff = 0, air = 0, beforeLanding = 0, airborneEnergy = 0;
  let goldBoost = false;
  for (let tick = 0; tick < 200 / STEP && !s.finished; tick++) {
    s.step(gas, pack.leadS);
    pack.step();
    for (const [index, r] of pack.riders.entries()) {
      roads[index].add(r.neon!.path);
      widest = Math.max(widest, Math.abs(r.bike.proj.d));
      const heights = crossingHeights[index];
      const crossing = heights.length === 0 ? spiral.lower : spiral.upper;
      if (heights.length < 2 && r.distance >= crossing) {
        expect(r.distance - crossing).toBeLessThan(1);
        expect(r.bike.grounded).toBe(true);
        heights.push(r.bike.y);
      }
    }
    if (jumper.distance < NEON.A) approach = launch.energy;
    if (launch.path === 'yellow' && launch.gateActive) goldBoost = true;
    if (launch.path === 'jump') {
      if (!air) takeoff = Math.max(takeoff, launch.energy);
      if (!jumper.bike.grounded) {
        air += STEP;
        airborneEnergy = launch.energy;
        beforeLanding = jumper.style.score;
      }
    }
  }
  expect(s.finished).toBe(true);
  expect(s.recoveries).toBe(0);
  pack.settle();
  expect(roads.map(seen => [...seen])).toEqual([
    ['main', 'high', 'jump', 'yellow', 'catch'], ['main', 'outer'], ['main'], ['main', 'high'],
  ]);
  for (const [lower, upper] of crossingHeights) expect(upper - lower).toBeGreaterThan(12);
  expect(approach).toBeGreaterThanOrEqual(10);
  expect(takeoff).toBeCloseTo(approach + 40);
  expect(air).toBeGreaterThan(.5);
  expect(goldBoost).toBe(true);
  expect(airborneEnergy).toBeCloseTo(takeoff - 50);
  expect(jumper.style.score).toBeGreaterThan(beforeLanding);
  expect(launch.energy).toBeCloseTo(Math.min(100, airborneEnergy + (jumper.style.score - beforeLanding) * .4));
  expect(pack.riders.every(r => r.neon!.checkpoint === 'C')).toBe(true);
  expect(pack.riders.every(r => r.bike.course === s.course && r.recoveries === 0)).toBe(true);
  // Nobody is exempt from the strips. The pack brakes at both ends, but
  // traffic can still force a rider to miss a green lane.
  const reports = pack.riders.map(r => r.neon!.precision.passes);
  for (const report of reports) {
    expect([...report.keys()]).toEqual([...s.neon!.precision.passes.keys()]);
    expect(report.get(132)?.clean).toBe(true);
    expect(report.get(precisionGates.at(-1)!.m)?.clean).toBe(true);
  }
  expect(reports.some(report => [...report.values()].every(p => p.clean))).toBe(true);
  expect(reports.some(report => [...report.values()].some(p => !p.clean))).toBe(true);
  expect(widest).toBeLessThan(s.course.hw);
  expect(pack.standings().every(r => r.distance === s.endM && r.finishTime !== null)).toBe(true);
  expect(pack.standings()[pack.position - 1].number).toBe(1);
});

function atRaisedBridge(speed: number) {
  const s = new Session('NEON');
  s.reset('race');
  const pack = new Pack(s, 2), r = pack.riders[1], n = r.neon!;
  while (pack.elapsed < 105 && n.bridge.mode !== 'raising') pack.step();
  expect(n.bridge.mode).toBe('raising');
  // Give the street rider two different arrival speeds at the same angle.
  const approach = s.course.startS + NEON_BRIDGE.entry - 2;
  for (let i = 0; i < NEON_BRIDGE.rampUp / STEP; i++) {
    r.bike.place(approach, 0);
    pack.step();
  }
  expect(n.bridge.mode).toBe('closed');
  r.bike.place(approach, 0, speed);
  for (let i = 0; i < NEON_BRIDGE.hold / STEP && n.bridge.mode === 'closed'; i++) pack.step();
  expect(n.bridge.mode).toBe('secured');
  expect(n.bridge.angle).toBeCloseTo(NEON_BRIDGE.maxAngle);
  expect(r.fall.active).toBe(false);
  return { s, pack, r, n };
}

it('lets a slow street AI roll backwards before falling and retrying at A', () => {
  const { s, pack, r, n } = atRaisedBridge(6);
  const before = n.energy;
  for (let i = 0; i < 5 / STEP && !n.rollingBack && !r.fall.active; i++) pack.step();
  expect(n.rollingBack).toBe(true);
  expect(r.fall.active).toBe(false);
  const peak = r.distance;
  expect(peak).toBeGreaterThan(NEON_BRIDGE.entry);
  for (let i = 0; i < 5 / STEP && !r.fall.active; i++) pack.step();
  expect(r.distance).toBeLessThan(peak);
  expect(r.fall.active).toBe(true);
  expect(r.fall.cause).toBe('bridge');
  expect(n.bridgeFall).toBe('rollback');
  expect(n.energy).toBe(before);
  expect(s.neon!.bridge.mode).toBe('flat');
  expect(pack.riders[0].neon!.bridge.mode).toBe('flat');
  for (let i = 0; i < 5 / STEP && r.fall.active; i++) pack.step();
  expect(r.recoveries).toBe(1);
  expect(r.distance).toBe(NEON.A - 52);
  expect(n.bridge.mode).toBe('flat');
  expect(n.rollingBack).toBe(false);
  expect(n.bridgeFall).toBeUndefined();
});

it('lets a fast street AI launch from the fully raised leaf and land before B', () => {
  const { pack, r, n } = atRaisedBridge(26);
  const middle = NEON_BRIDGE.entry + NEON_BRIDGE.span;
  for (let i = 0; i < 5 / STEP && r.distance < middle && !r.fall.active; i++) pack.step();
  expect(r.distance).toBeGreaterThanOrEqual(middle);
  expect(r.bike.grounded).toBe(false);
  expect(r.bike.y).toBeGreaterThan(n.bridge.lift);
  for (let i = 0; i < 8 / STEP && n.checkpoint !== 'B' && !r.fall.active; i++) pack.step();
  expect(n.checkpoint).toBe('B');
  expect(r.bike.grounded).toBe(true);
  expect(n.bridgeFall).toBeUndefined();
  expect(r.recoveries).toBe(0);
});

it('respawns a downed AI jumper upstream of B and takes blue without a second launch fee', () => {
  const s = new Session('NEON');
  s.reset('race');
  const pack = new Pack(s, 1);
  const r = pack.riders[0], run = r.neon!;
  while (pack.elapsed < 105 && !(run.path === 'jump' && !r.bike.grounded)) pack.step();
  expect(run.path).toBe('jump');
  expect(run.energy).toBeLessThan(50);
  const remaining = run.energy;
  r.knockDown('loss', 1);
  while (pack.elapsed < 110 && r.fall.active) pack.step();
  expect(r.bike.course).toBe(s.course);
  expect(r.distance).toBe(NEON.B - 4);
  expect(run.checkpoint).toBe('B');
  const retry = new Set<string>();
  while (pack.elapsed < 170 && !r.finishTime) {
    pack.step();
    retry.add(run.path);
  }
  expect([...retry]).toEqual(['main']);
  expect(run.energy).toBe(remaining);
  expect(run.checkpoint).toBe('C');
  expect(r.recoveries).toBe(1);
  expect(r.finishTime).not.toBeNull();
});

it.each(['outer', 'jump', 'yellow', 'cut'])('leaves room for boosted traffic on the %s line', (route) => {
  const s = new PacedSession('NEON');
  s.reset('race');
  const pack = new Pack(s, route === 'yellow' || route === 'cut' ? 4 : 3);
  let selected = false;
  for (let tick = 0; tick < 180 / STEP && !s.finished; tick++) {
    const m = s.distance;
    const high = route === 'yellow' && m >= NEON.A - 45 && m < NEON.A - 43;
    const jump = route !== 'outer' && m >= NEON.D - 45 && m < NEON.D - 42;
    const yellow = route === 'yellow' && s.neon!.path === 'jump' &&
      s.bike.proj.s - s.bike.course.startS >= NEON.landing + 6;
    const outer = route === 'outer' && m >= NEON.C - 55 && m < NEON.C - 51;
    const cut = route === 'cut' && m >= NEON.cutStart - 24 && m < NEON.cutStart - 22;
    s.step({ ...gas, left: high || cut, right: jump || yellow || outer,
      drift: route !== 'outer' && m < NEON.A - 70 && m % 105 < 39 }, pack.leadS);
    pack.step();
    selected ||= s.neon!.path === route;
  }
  pack.settle();
  expect(selected).toBe(true);
  expect(s.finished).toBe(true);
  expect(s.recoveries).toBe(0);
  expect(pack.riders.every(r => r.recoveries === 0 && r.finishTime !== null)).toBe(true);
});

it.each(['clear', 'occupied', 'slow'])('only commits to the shortcut with speed and a clear lane (%s)', scenario => {
  const s = new PacedSession('NEON');
  s.reset('race');
  const pack = new Pack(s, 4), r = pack.riders[3], n = r.neon!;
  while (pack.elapsed < .2) pack.step();
  r.distance = NEON.C + 8;
  n.checkpoint = 'C';
  r.bike.place(s.course.startS + r.distance, -1, scenario === 'slow' ? 9 : 22);
  if (scenario === 'occupied') {
    s.distance = r.distance + 7;
    s.neon!.checkpoint = 'C';
    s.bike.place(s.course.startS + s.distance, 0, 22);
  }
  let tookCut = false, flew = false;
  for (let i = 0; i < 20 / STEP && r.distance < NEON.cutEnd + 5; i++) {
    s.step(gas, pack.leadS);
    pack.step();
    if (n.path !== 'cut') continue;
    tookCut = true;
    const m = r.bike.proj.s - r.bike.course.startS;
    if (m > NEON.cutLip && m < NEON.cutLanding && r.bike.air > .3) flew = true;
  }
  expect(r.distance).toBeGreaterThan(NEON.cutEnd);
  expect(r.recoveries + s.recoveries).toBe(0);
  expect(n.path).toBe('main');
  expect(tookCut).toBe(scenario === 'clear');
  expect(flew).toBe(tookCut);
  expect(n.gateActive).toBe(tookCut);
});

it.each([[3, true], [3, false], [4, false]] as const)(
  'makes space for an overtake before the first narrow gate (%i rivals, shortcut %s)', (count, cut) => {
    const s = new PacedSession('NEON');
    s.reset('race');
    const pack = new Pack(s, count);
    let margin = Infinity;
    for (let tick = 0; tick < 165 / STEP && !s.finished; tick++) {
      const m = s.distance;
      const lane = precisionGates.find(g => 'side' in g && m >= g.m - (g.m < NEON.A ? 33 : 38) && m < g.m + 1);
      const side = lane && 'side' in lane ? lane.side : 0;
      s.step({ ...gas, drift: m < NEON.A - 70 && m % 105 < 39,
        brake: (m >= 120 && m < 131) || (m >= 2718 && m < 2729),
        left: side < 0 || (cut && m >= NEON.cutStart - 24 && m < NEON.cutStart - 22),
        right: side > 0 || (m >= NEON.D - 45 && m < NEON.D - 42) }, pack.leadS);
      pack.step();
      for (const r of pack.riders) if (r.distance >= NEON.cutEnd)
        margin = Math.min(margin, neonWidth('main', r.distance) - Math.abs(r.bike.proj.d));
    }
    pack.settle();
    expect(s.finished).toBe(true);
    expect(s.recoveries).toBe(0);
    expect(s.neon!.precision.passes.get(2522)?.clean).toBe(true);
    expect(margin).toBeGreaterThan(.5);
    expect(pack.riders.every(r => r.recoveries === 0 && r.finishTime !== null)).toBe(true);
  });

it('slows the AI gently on a red light and restores acceleration after the signal zone', () => {
  const s = new Session('NEON');
  s.reset('race');
  function speedAtSignal(seconds: number) {
    const pack = new Pack(s, 1);
    const r = pack.riders[0];
    while (pack.elapsed < seconds) pack.step();
    r.distance = NEON.signal - 1;
    r.bike.place(s.course.startS + r.distance, 0, 23);
    function speedAt(offset: number) {
      for (let i = 0; i < 5 / STEP && r.distance < NEON.signal + offset; i++) pack.step();
      return r.bike.speed * 3.6;
    }
    return { entry: speedAt(4), speed: speedAt(35), exit: speedAt(65) };
  }
  const green = speedAtSignal(1), yellow = speedAtSignal(6.5), red = speedAtSignal(8.5);
  expect(green.speed).toBeGreaterThan(80);
  expect(yellow.speed).toBeCloseTo(green.speed, 1);
  expect(red.entry).toBeGreaterThan(green.entry - 2);
  expect(red.speed).toBeGreaterThan(65);
  expect(red.speed).toBeLessThan(red.entry);
  expect(red.speed).toBeLessThan(green.speed - 5);
  expect(red.exit).toBeGreaterThan(red.speed + 5);
});

it('cannot lock, kick, push or warn about a rider on another deck with the same progress', () => {
  const s = new PacedSession('NEON');
  s.reset('race');
  for (let tick = 0; tick < 160 / STEP && s.distance < NEON.A + 80; tick++) {
    s.step({ ...gas, left: s.distance >= NEON.A - 45 && s.distance < NEON.A - 43 });
  }
  expect(s.neon!.path).toBe('high');
  const pack = new Pack(s, 1);
  const r = pack.riders[0];
  r.distance = s.distance + 6;
  r.bike.place(s.course.startS + r.distance, s.bike.proj.d + 1);
  expect(pack.combat.tapLock()).toBe(false);
  r.distance = s.distance;
  expect(pack.combat.tapKick()).toBe(false);
  // Even where the approaches are level, no separation impulse should
  // be applied until they physically merge onto the same road.
  r.bike.x = s.bike.x + Math.cos(s.bike.yaw) * .7;
  r.bike.z = s.bike.z - Math.sin(s.bike.yaw) * .7;
  r.bike.y = s.bike.y;
  const { x, z } = s.bike;
  expect(pack.alongside(1)).toBeNull();
  expect(resolveContact(s.bike, r.bike)).toBeNull();
  expect([s.bike.x, s.bike.z]).toEqual([x, z]);
});

it('keeps two riders on the same course independent at the spiral overpass', () => {
  const s = new Session('NEON');
  s.reset('race');
  const pack = new Pack(s, 1), r = pack.riders[0];
  const c = s.course, b = s.bike;
  s.distance = spiral.lower;
  b.place(c.startS + s.distance, 0, 18);
  // Place the upper rider over the right handlebar of the lower rider.
  // Their plan views overlap, but both have their own supporting deck.
  const right = c.pointAt(b.proj.s, .8, { x: 0, z: 0 });
  const p = c.project(right.x, right.z, Math.round(c.startS + spiral.upper), { s: 0, d: 0, i: 0 }, 10);
  r.bike.place(p.s, p.d, 18);
  r.distance = p.s - c.startS;
  expect(Math.hypot(r.bike.x - b.x, r.bike.z - b.z)).toBeLessThan(1);
  expect(r.bike.y - b.y).toBeGreaterThan(12);
  const { x, z } = b;
  expect(resolveContact(b, r.bike)).toBeNull();
  expect([b.x, b.z]).toEqual([x, z]);
  expect(pack.alongside(1)).toBeNull();
  expect(pack.combat.tapKick()).toBe(false);
  expect(pack.combat.tapLock()).toBe(false);
  r.distance = s.distance;
  r.bike.place(b.proj.s, .8, 18);
  expect(pack.alongside(1)).toBe(r);
  expect(pack.combat.tapKick()).toBe(true);
  resolveContact(b, r.bike);
  expect(Math.hypot(b.x - x, b.z - z)).toBeGreaterThan(.04);
});

it('allows a lock on an AI high-road rider only from the same deck and within physical range', () => {
  const s = new PacedSession('NEON');
  s.reset('race');
  const pack = new Pack(s, 1);
  const r = pack.riders[0];
  while (pack.elapsed < 90 && r.distance < NEON.A + 70) pack.step();
  expect(r.neon!.path).toBe('high');
  s.distance = r.distance - 6;
  s.bike.place(s.course.startS + s.distance, 0, 18);
  expect(pack.combat.tapLock()).toBe(false);
  s.reset('race');
  while (s.time < 90 && s.distance < NEON.A + 20) {
    s.step({ ...gas, left: s.distance >= NEON.A - 45 && s.distance < NEON.A - 43 });
  }
  expect(s.bike.course).toBe(r.bike.course);
  // On the long high road a 31 m separation maps to less than 30 race metres.
  const deck = r.bike.course;
  s.bike.place(r.bike.proj.s - 31, 0, 18);
  s.distance = s.neon!.advance(s.bike.proj.s - deck.startS);
  expect(r.distance - s.distance).toBeLessThan(30);
  expect(pack.combat.tapLock()).toBe(false);
  s.bike.place(r.bike.proj.s - 6, 0, 18);
  s.distance = s.neon!.advance(s.bike.proj.s - deck.startS);
  expect(pack.combat.tapLock()).toBe(true);
});

it.each([['full', 'yellow'], ['full', 'outer'], ['full', 'cut'], ['sprint', 'main']] as const)(
  'round-trips a NEON %s personal best with world-space ghost poses (%s)', (mode, route) => {
  const s = new PacedSession('NEON');
  s.reset(mode);
  const recorder = new GhostRecorder();
  const samples = new Map<string, { time: number; distance: number; x: number; y: number; z: number }>();
  recorder.capture(s);
  let looped = false;
  for (let tick = 1; tick <= 220 / STEP && !s.finished; tick++) {
    const select = s.distance >= NEON.A - 45 && s.distance < NEON.A - 43;
    const launch = s.distance >= NEON.D - 45 && s.distance < NEON.D - 42;
    const exit = s.neon!.path === 'jump' && (route === 'outer' ? s.distance >= NEON.C - 54
      : s.bike.proj.s - s.bike.course.startS >= NEON.landing + 6);
    if (route === 'cut') s.step({ ...gas, left: s.distance >= NEON.cutStart - 24 && s.distance < NEON.cutStart - 22 });
    else s.step({ ...gas, right: (!looped && select) || launch || exit, left: looped && select,
      drift: mode === 'full' && s.distance < NEON.A - 70 && s.distance % 105 < 39 });
    recorder.capture(s);
    const path = s.neon!.path;
    if (path === 'loop') looped = true;
    if (tick % 6 !== 3) continue; // halfway between captures
    const b = s.bike;
    if (path === 'cut') {
      // Sample in free flight. The gap's surface is far below the live rider.
      const local = b.proj.s - b.course.startS;
      if (samples.has(path) || local < (NEON.cutLip + NEON.cutLanding) / 2) continue;
      expect(local).toBeLessThan(NEON.cutLanding);
      expect(b.grounded).toBe(false);
    }
    const { ground, lift } = ridingPose(b.course, b.proj.s, b.proj.d, b.yaw, b.y, b.pitch, b.gF, b.gR, b.terrain.bridgeLift);
    if (!samples.has(path) || Math.abs(ground) > Math.abs(samples.get(path)!.y))
      samples.set(path, { time: s.time, distance: s.distance, x: b.x, y: ground + lift, z: b.z });
  }
  expect(s.finished).toBe(true);
  expect(s.recoveries).toBe(0);
  if (route === 'cut') expect([...samples.keys()]).toEqual(['main', 'cut']);
  else if (mode === 'full') expect([...samples.keys()]).toEqual(['main', 'loop', 'high', 'jump',
    ...(route === 'outer' ? ['outer'] : ['yellow', 'catch'])]);
  const data = new Map<string, string>();
  const read = (key: string) => data.get(key) ?? null;
  const write = (key: string, raw: string) => !!data.set(key, raw);
  const book = new GhostBook(read, write, 'NEON');
  const score = scoreRun(s.results);
  const { best, temporary } = new BestTimes(read, write, 'NEON').submit(mode, true, score);
  const key = keyFor(mode, true, 'NEON') + '-ghost-v4';
  expect(key).toBe(mode === 'sprint' ? 'neon-400-v4-bike-v2-assisted-ghost-v4' : 'neon-2960-v12-bike-v2-assisted-ghost-v4');
  const track = recorder.finish()!;
  const priorKeys = mode === 'sprint' ? ['neon-400-v2-assisted-ghost-v1', 'neon-400-v4-assisted-ghost-v4']
    : [
      ...[4, 5, 6, 7, 8, 9].map(version => `neon-2720-v${version}-bike-v1-assisted-ghost-v4`),
      'neon-2960-v10-bike-v1-assisted-ghost-v4',
      'neon-2960-v11-bike-v1-assisted-ghost-v4',
      'neon-2960-v12-bike-v1-assisted-ghost-v4',
    ];
  const oldReplays = priorKeys.map(prior => [prior, track.encode(prior, score)] as const);
  for (const [prior, raw] of oldReplays) {
    data.set(prior, raw);
    expect(GhostTrack.decode(raw, key, score, s.endM, 'NEON')).toBeNull();
  }
  expect(book.load(mode, true, best)).toBeNull();
  expect(book.save(mode, true, score, best, track, temporary)).toBe('saved');
  for (const [prior, raw] of oldReplays) expect(data.get(prior)).toBe(raw);
  expect(data.has(key)).toBe(true);
  const replay = new GhostBook(read, write, 'NEON').load(mode, true, best)!;
  for (const { time, x, y, z } of samples.values()) {
    const world = replay.at(time)!.world!;
    expect(Math.hypot(world.x - x, world.y - y, world.z - z)).toBeLessThan(.05);
  }
  if (mode === 'full') {
    const [lower, upper] = [spiral.lower, spiral.upper].map(m => {
      const pose = replay.at(replay.timeAt(m) / 100)!;
      expect(pose.distance).toBeCloseTo(m, 3);
      const deck = s.course.surface(s.course.startS + pose.distance, pose.lateral);
      expect(Math.abs(pose.world!.y - deck)).toBeLessThan(.05);
      return pose.world!.y;
    });
    expect(upper - lower).toBeGreaterThan(12);
  }
  if (route === 'cut') {
    const { distance, time } = samples.get('cut')!;
    const crossing = replay.timeAt(distance) / 100;
    expect(crossing).toBeCloseTo(time, 3);
    const pose = replay.at(crossing)!;
    const main = s.course.pointAt(s.course.startS + distance, pose.lateral, { x: 0, z: 0 });
    expect(Math.hypot(pose.world!.x - main.x, pose.world!.z - main.z)).toBeGreaterThan(s.course.hw);
  }
  expect(replay.timeAt(s.endM)).toBe(score.total);
  const broken = JSON.parse(replay.encode(key, score));
  broken.points[1][5] = 1e8;
  expect(GhostTrack.decode(JSON.stringify(broken), key, score, s.endM, 'NEON')).toBeNull();
});
