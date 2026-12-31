import { describe, expect, it } from 'vitest';
import { resolveContact } from '../src/race/contact';
import { GhostRecorder, GhostTrack } from '../src/race/ghost';
import { shareDeck } from '../src/race/neon-junctions';
import { Pack } from '../src/race/pack';
import { scoreRun } from '../src/race/records';
import { Session, STEP, type RiderInput } from '../src/race/session';
import { PacedSession } from './paced-session';
import { NEON, type NeonPath } from '../src/world/neon';
import { buildTerrain } from '../src/world/terrain';

const gas = { gas: true, brake: false, rear: false, left: false, right: false };
const { A, B, C, D, cutStart, cutEnd, outerEnd } = NEON;

function ride(s: Session, to: number, input: (m: number) => RiderInput = () => gas) {
  for (let t = 0; t < 180 / STEP && s.distance < to && !s.finished && !s.fall.active; t++)
    s.step(input(s.distance));
  expect(s.fall.active).toBe(false);
  expect(s.distance).toBeGreaterThanOrEqual(to);
}

describe('Neon shared junctions', () => {
  function pair(path: NeonPath, at: number, entering: boolean) {
    const s = new Session('NEON');
    s.reset('race');
    const pack = new Pack(s, 1), rival = pack.riders[0], road = s.neon!.roads[path];
    const a = s.bike, b = rival.bike;
    const anchor = entering ? road.startS : road.finishS;
    a.place(s.course.startS + at, 0, 18);
    rival.neon!.path = path;
    b.followCourse(road, buildTerrain(road), anchor);
    b.place(anchor, 0, 18);
    // Project the second bike beside the first on its own arm.
    const right = a.course.pointAt(a.proj.s, .72, { x: 0, z: 0 });
    const point = road.project(right.x, right.z, anchor, { s: 0, d: 0, i: 0 }, 4);
    b.place(point.s, point.d, 18);
    return { pack, rival, a, b };
  }

  it.each([
    ['high', A, true], ['loop', A, true], ['jump', D, true], ['cut', cutStart, true],
    ['high', B, false], ['outer', outerEnd, false], ['cut', cutEnd, false],
  ] as const)('warns and separates riders on the shared %s apron at %i', (path, at, entering) => {
    const { pack, rival, a, b } = pair(path, at, entering);
    expect(a.course).not.toBe(b.course);
    expect(shareDeck(a, b) && shareDeck(b, a)).toBe(true);
    expect(pack.alongside(1)).toBe(rival);
    expect(pack.combat.tapKick()).toBe(false);
    const gap = () => Math.hypot(a.x - b.x, a.z - b.z);
    expect(gap()).toBeLessThan(.85);
    resolveContact(a, b);
    expect(gap()).toBeGreaterThan(.89);
  });

  it('ignores bikes overhead and never pushes a starter across the finish seam', () => {
    const { pack, a, b } = pair('high', A, true);
    b.y += 3;
    const x = a.x, z = a.z;
    expect(pack.alongside(1)).toBeNull();
    expect(resolveContact(a, b)).toBeNull();
    expect([a.x, a.z]).toEqual([x, z]);
    a.place(a.course.startS, 0, 0);
    b.followCourse(a.course, buildTerrain(a.course), a.course.finishS);
    b.place(b.course.finishS, .6, 20);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(.9);
    expect(shareDeck(a, b)).toBe(false);
    expect(resolveContact(a, b)).toBeNull();
    expect(pack.alongside(1)).toBeNull();
  });

  it('only offers the side kick once a rider in the air comes within reach', () => {
    const s = new Session('NEON');
    s.reset('race');
    const pack = new Pack(s, 1), rival = pack.riders[0].bike;
    const at = s.course.startS + 1468;
    s.bike.place(at, 0, 20);
    rival.place(at, 1.5, 20);
    rival.y += 4;
    expect(pack.alongside(1)).toBeNull();
    expect(pack.combat.tapKick()).toBe(false);
    rival.y = s.bike.y;
    expect(pack.combat.tapKick()).toBe(true);
  });
});

describe('Neon progress through retries', () => {
  it('keeps both recoveries in a full replay without driving the ghost backwards', () => {
    const s = new PacedSession('NEON'), n = s.neon!, recorder = new GhostRecorder();
    s.reset('full');
    recorder.capture(s);
    const resets = [[950, 890, 'S'], [2650, 2428, 'C']] as const;
    const times: number[] = [];
    for (let i = 0; i < 220 / STEP && !s.finished; i++) {
      s.step(gas);
      recorder.capture(s);
      const next = resets[times.length];
      if (!next || s.distance < next[0]) continue;
      s.recover();
      times.push(Math.round(s.time * 100) / 100);
      recorder.capture(s);
      expect([s.distance, n.checkpoint, n.path]).toEqual([next[1], next[2], 'main']);
      expect(n.gateActive).toBe(false);
    }
    expect(s.finished).toBe(true);
    expect([s.recoveries, s.penalty, n.checkpoint]).toEqual([2, 6, 'C']);
    const score = scoreRun(s.results);
    const raw = recorder.finish()!.encode('neon', score);
    const ghost = GhostTrack.decode(raw, 'neon', score, NEON.total, 'NEON')!;
    for (const [i, time] of times.entries()) {
      expect(ghost.at(time - 1)).toBeNull();
      expect(ghost.at(time)?.distance).toBe(resets[i][1]);
      expect(ghost.timeAt(resets[i][1])).toBeLessThan(100 * (time - 3));
    }
    s.reset('full');
    expect([s.distance, n.safe, n.checkpoint]).toEqual([0, 0, 'S']);
  });

  it.each(['main', 'cut', 'outer'])('saves the return bridge after the %s line has rejoined', path => {
    const s = new PacedSession('NEON'), n = s.neon!;
    s.reset('practice', 2);
    const seen = new Set<string>();
    ride(s, 2435, m => {
      seen.add(n.path);
      return { ...gas, right: path === 'outer' && m >= C - 55 && m < C - 51,
        left: path === 'cut' && m >= C + 8 && m < C + 12 };
    });
    expect(seen.has(path)).toBe(true);
    expect(n.safe).toBe(C - 4);
    ride(s, 2450);
    s.knockDown('edge', 1);
    for (let t = 0; t < 4 / STEP && s.fall.active; t++) s.step(gas);
    expect([s.distance, n.checkpoint, n.selectedPath, s.penalty]).toEqual([2428, 'C', 'main', 3]);
    expect(n.gateActive).toBe(false);
    ride(s, NEON.total);
    expect(n.precision.passes.size).toBe(3);
  });

  it('does not infer a checkpoint or a safe return from a skipped junction', () => {
    const s = new Session('NEON'), n = s.neon!;
    s.reset('practice', 2);
    n.checkpoint = 'B';
    for (const m of [C, 2440, NEON.total]) {
      s.distance = m - .05;
      s.bike.place(s.course.startS + s.distance, 0, 15);
      s.step(gas);
    }
    expect([n.checkpoint, n.safe, s.finished, s.fall.active]).toEqual(['B', B - 4, false, true]);
  });

  it('only charges drift on new progress, including after multiple resets on the spiral', () => {
    const s = new PacedSession('NEON'), n = s.neon!;
    s.reset('practice', 2);
    ride(s, B + 1);
    const drift = (m: number) => ({ ...gas, drift: m % 105 < 39 });
    ride(s, 1770, drift);
    const earned = n.energy;
    expect(earned).toBeGreaterThan(15);
    for (let i = 0; i < 2; i++) {
      s.recover();
      ride(s, 1769, drift);
      expect(n.energy).toBe(earned);
    }
    ride(s, 1910, drift);
    expect(n.energy).toBeGreaterThan(earned);
    s.reset('practice', 2);
    ride(s, B + 1);
    ride(s, 1770, drift);
    expect(n.energy).toBe(earned);
  });
});
