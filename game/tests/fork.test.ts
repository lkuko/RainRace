import { describe, expect, it } from 'vitest';
import { CLASSIC_ROUTES } from '../src/data/routes';
import { FALL_DURATION, RECOVERY_PENALTY } from '../src/race/fall';
import { GhostRecorder, GhostTrack } from '../src/race/ghost';
import { Pack } from '../src/race/pack';
import { scoreRun } from '../src/race/records';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { forkOffset, FORK_WIDTH, roadClearance } from '../src/world/fork';

const gas = { gas: true, left: false, right: false, brake: false, rear: false };

function followFork(s: Session, brake = false) {
  const f = s.course.fork, m = s.bike.proj.s - f.start;
  const tap = m >= -22 && m < -18;
  // The creek straight and downhill quarry approach carry more speed.
  const brakeEnd = s.course.def.id === 'QUARRY' ? 76 : s.course.def.id === 'PINE' ? 73 : 71;
  s.step({ ...gas, left: tap && f.side < 0, right: tap && f.side > 0, brake: brake && m >= 62 && m < brakeEnd });
}

function remount(s: Session) {
  for (let i = 0; i < Math.round(FALL_DURATION / STEP); ++i) s.step(gas);
  expect(s.fall.active).toBe(false);
  expect(s.recoveries).toBe(1);
  expect(s.penalty).toBe(RECOVERY_PENALTY);
  expect(s.bike.proj.d).toBeCloseTo(0);
}

describe.each(CLASSIC_ROUTES)('fork on $def.id', ({ def }) => {
  it('takes a short steering tap, jumps the gap, rejoins, finishes and preserves the branch in the replay', () => {
    const s = new PacedSession(def.id), c = s.course, f = c.fork;
    const recorder = new GhostRecorder();
    recorder.capture(s);
    let warned = false, airborne = 0, awarded = false, merged = false;
    for (let i = 0; i < 110 / STEP && !s.finished && !s.fall.active; ++i) {
      const b = s.bike;
      if (b.proj.s >= f.start - 35 && b.proj.s < f.start - 24)
        warned ||= s.roadCue?.text.includes(f.side > 0 ? '右转' : '左转') ?? false;
      followFork(s);
      recorder.capture(s);
      if (b.proj.s > f.lip + 2 && b.proj.s < f.landing - 2) {
        expect(b.grounded).toBe(false);
        expect(s.nearEdge).toBe(false);
        expect(Math.abs(b.proj.d - forkOffset(f, b.proj.s))).toBeLessThan(1);
        airborne = s.time;
      }
      if (s.style.flash.includes('飞越断桥')) awarded = true;
      if (b.proj.s >= f.end && b.proj.s <= f.end + 1) merged ||= Math.abs(b.proj.d) < 1;
    }
    expect([warned, awarded, merged, s.finished]).toEqual([true, true, true, true]);
    expect(s.recoveries).toBe(0);
    expect(s.results).toHaveLength(3);
    const score = scoreRun(s.results);
    const replay = GhostTrack.decode(recorder.finish()!.encode('fork', score), 'fork', score, s.endM, def.id);
    const jump = replay!.at(airborne)!;
    expect(jump.lateral * f.side).toBeGreaterThan(c.hw);
    expect(jump.lift).toBeGreaterThan(.4);
  });

  it('falls short under braking and remounts on the safe road', () => {
    const s = new PacedSession(def.id), c = s.course, f = c.fork;
    s.reset('practice', s.sectors.findIndex(sec => sec.end > f.start - c.startS));
    for (let i = 0; i < 36 / STEP && !s.fall.active; ++i) followFork(s, true);
    expect(s.fall).toMatchObject({ active: true, cause: 'bridge' });
    expect(s.bike.proj.s).toBeGreaterThan(f.lip);
    expect(s.bike.proj.s).toBeLessThan(f.landing);
    expect(s.style.flash).not.toContain('飞越断桥');
    remount(s);
    for (let i = 0; i < 25 / STEP && s.bike.proj.s < f.end && !s.fall.active; ++i) s.step(gas);
    expect(s.bike.proj.s).toBeGreaterThanOrEqual(f.end);
    expect(s.fall.active).toBe(false);
  });

  it('has two distinct rideable corridors, a solid divider and a branch edge', () => {
    const s = new Session(def.id), c = s.course, f = c.fork;
    const at = f.lip - 15, d = forkOffset(f, at);
    expect(roadClearance(f, at, 0, c.hw)).toBe(c.hw);
    expect(roadClearance(f, at, d, c.hw)).toBe(FORK_WIDTH);
    expect(roadClearance(f, at, f.side * 6, c.hw)).toBeLessThan(0);
    for (const assist of [true, false]) {
      s.reset();
      s.assist = assist;
      for (const side of [-1, 1]) {
        s.bike.place(at, d + side * (FORK_WIDTH + .05), 12);
        s.step(gas);
        expect(s.fall.active).toBe(false);
      }
      s.bike.place(at, d + f.side * (FORK_WIDTH + .3), 12);
      s.step(gas);
      expect(s.fall).toMatchObject({ active: true, cause: 'edge' });
      expect(s.bike.proj.d).toBeCloseTo(d + f.side * FORK_WIDTH);
    }
    s.reset();
    s.assist = false;
    s.bike.place(at, f.side * 6, 12);
    s.step(gas);
    expect(s.fall).toMatchObject({ active: true, cause: 'rock' });
  });

  it('still falls short in the broken span when skimming the outer rail', () => {
    const s = new Session(def.id), f = s.course.fork;
    const at = (f.lip + f.landing) / 2;
    s.bike.place(at, forkOffset(f, at) + f.side * (FORK_WIDTH + .08), 8);
    s.bike.y = s.course.sample(s.course.y, at);
    s.step(gas);
    expect(s.fall).toMatchObject({ active: true, cause: 'bridge' });
  });
});

it('warns, knocks the rider down on the exposed line and keeps debris after remount', () => {
  const s = new PacedSession('COAST');
  s.reset('practice', 1);
  s.rockfalls.reset(27);
  let warned = false;
  for (let i = 0; i < 16 / STEP && !s.fall.active; ++i) {
    if (!s.rockfalls.zones[0].started) warned ||= s.roadCue?.text.includes('右侧落石') ?? false;
    s.step({ ...gas, right: s.distance >= 445 });
  }
  expect(warned).toBe(true);
  expect(s.fall).toMatchObject({ active: true, cause: 'rockfall' });
  remount(s);
  expect(s.rockfalls.zones[0].started).toBe(true);
  for (let i = 0; i < 40 / STEP && !s.finished; i++) s.step(gas);
  expect(s.finished).toBe(true);
  expect(s.recoveries).toBe(1);
  s.reset();
  expect(s.rockfalls.zones[0].started).toBe(false);
});

it('lets a leading rival trigger the same rockfall and collide with the settled stone', () => {
  const s = new Session('COAST');
  s.reset('race');
  const pack = new Pack(s, 1), rival = pack.riders[0];
  const zone = s.rockfalls.zones[0];
  rival.bike.place(zone.s - 53, 0);
  for (let i = 0; i < 3 / STEP; i++) s.step(gas, pack.leadS);
  expect(zone.started).toBe(true);
  expect(s.bike.proj.s).toBeLessThan(zone.s - 66);
  for (let i = 0; i < 20; ++i) pack.step();
  const stone = zone.stones[0];
  rival.bike.place(stone.s, stone.d, 12);
  pack.step();
  expect(rival.fall).toMatchObject({ active: true, cause: 'rockfall' });
});
