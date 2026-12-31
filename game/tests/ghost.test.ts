import { beforeAll, expect, it } from 'vitest';
import type { RunMode } from '../src/data/tracks';
import { GhostBook, GhostRecorder, GhostTrack } from '../src/race/ghost';
import { BestTimes, keyFor, scoreRun } from '../src/race/records';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { ridingPose } from '../src/sim/pose';
import { NEON, neonWidth } from '../src/world/neon';
import { QUARRY } from '../src/world/quarry-route';

const gas = { gas: true, left: false, right: false, rear: false, brake: false };

/** Exercise the same capture sequence as the game, including a discontinuous recovery clock. */
function ride(s: Session, mode: RunMode, recoverAt = -1) {
  s.reset(mode, mode === 'practice' ? 1 : 0);
  const recorder = new GhostRecorder();
  const pose = () => ({ distance: s.distance, lateral: s.bike.proj.d, yaw: s.bike.yaw, roll: s.bike.roll });
  recorder.capture(s);
  expect(recorder.finish()).toBeNull();
  let midpoint = pose(), before = pose(), after = pose();
  for (let tick = 1; !s.finished && tick <= 120 / STEP; tick++) {
    s.step(gas);
    recorder.capture(s);
    if (tick === 903) midpoint = pose(); // Halfway between the 7.50 and 7.55 s samples.
    if (tick === recoverAt) {
      before = pose();
      s.recover();
      recorder.capture(s);
      after = pose();
    }
  }
  expect(s.finished).toBe(true);
  const track = recorder.finish();
  if (mode === 'practice') expect(track).toBeNull();
  else expect(track).not.toBeNull();
  return { track: track!, score: scoreRun(s.results), end: s.endM, midpoint, before, after };
}

function storage() {
  const data = new Map<string, string>();
  const read = (key: string) => data.get(key) ?? null;
  const write = (key: string, raw: string) => {
    data.set(key, raw);
    return true;
  };
  return { data, read, write, times: new BestTimes(read, write), ghosts: new GhostBook(read, write) };
}

let full: ReturnType<typeof ride>, sprint: ReturnType<typeof ride>;
beforeAll(() => {
  const session = new PacedSession();
  full = ride(session, 'full');
  sprint = ride(session, 'sprint');
});

it.each(['full', 'sprint'] as const)('round-trips a real %s run including the grid, bend and finish', (mode) => {
  const { track, score, end, midpoint } = mode === 'full' ? full : sprint;
  const { data, times, ghosts, read, write } = storage();
  const { best, temporary } = times.submit(mode, true, score);
  expect(ghosts.save(mode, true, score, best, track, temporary)).toBe('saved');
  const replay = new GhostBook(read, write).load(mode, true, new BestTimes(read, write).get(mode, true))!;
  expect(replay.at(-0.01)).toBeNull();
  expect(replay.at(0)?.distance).toBe(0);
  expect(replay.timeAt(0)).toBe(0);
  const interpolated = replay.at(903 * STEP)!;
  expect(Math.abs(interpolated.distance - midpoint.distance)).toBeLessThan(0.03);
  expect(Math.abs(interpolated.lateral - midpoint.lateral)).toBeLessThan(0.02);
  expect(Math.abs(interpolated.yaw - midpoint.yaw)).toBeLessThan(0.01);
  expect(Math.abs(interpolated.roll - midpoint.roll)).toBeLessThan(0.01);
  expect(replay.timeAt(midpoint.distance)).toBeCloseTo(903 * STEP * 100, 0);
  expect(replay.at(score.total / 100)?.distance).toBeCloseTo(end, 4);
  expect(replay.timeAt(end)).toBe(score.total);
  expect(replay.at((score.total + 1) / 100)).toBeNull();
  const bytes = new TextEncoder().encode(data.get(keyFor(mode, true) + '-ghost-v1')).length;
  expect(bytes).toBeGreaterThan(0);
  expect(bytes).toBeLessThan(mode === 'full' ? 64 * 1024 : 16 * 1024);
});

it('preserves the quarry jump and touchdown with the same wheel heights and pitch as the live bike', () => {
  const s = new PacedSession('QUARRY');
  s.reset('sprint');
  const recorder = new GhostRecorder();
  const { bike, course } = s;
  recorder.capture(s);
  let peak = { time: 0, lift: 0, pitch: 0 };
  for (let tick = 1; tick <= 40 / STEP && !s.finished; tick++) {
    s.step(gas);
    recorder.capture(s);
    if (bike.grounded || tick % 6) continue;
    const { lift, pitch } = ridingPose(course, bike.proj.s, bike.proj.d, bike.yaw, bike.y, bike.pitch, bike.gF, bike.gR);
    if (lift > peak.lift) peak = { time: s.time, lift, pitch };
  }
  expect(peak.lift).toBeGreaterThan(0.3);
  const score = scoreRun(s.results);
  const track = GhostTrack.decode(recorder.finish()!.encode('jump', score), 'jump', score, s.endM, 'QUARRY')!;
  const apex = track.at(peak.time)!;
  const { groundPitch } = ridingPose(course, course.startS + apex.distance, apex.lateral, apex.yaw);
  expect(apex.lift).toBeCloseTo(peak.lift, 2);
  expect(groundPitch + apex.pitchOffset).toBeCloseTo(peak.pitch, 2);
  expect(track.at(peak.time + 1.5)).toMatchObject({ lift: 0, pitchOffset: 0 });
});

it.each(['sprint', 'full'] as const)('replays a quarry %s across the trail junctions and timing gates', mode => {
  const s = new PacedSession('QUARRY'), recorder = new GhostRecorder();
  s.reset(mode);
  s.rockfalls.reset(27);
  recorder.capture(s);
  const samples = new Map<number, { x: number; y: number; z: number; pitch: number }>();
  for (let tick = 1; tick <= 120 / STEP && !s.finished; tick++) {
    s.step({ ...gas, left: s.distance > QUARRY.split - 43 && s.distance < QUARRY.split - 39 });
    recorder.capture(s);
    if (tick % 6 !== 3) continue;
    const b = s.bike;
    const { ground, lift, pitch } = ridingPose(b.course, b.proj.s, b.proj.d, b.yaw, b.y, b.pitch, b.gF, b.gR);
    samples.set(tick, { x: b.x, y: ground + lift, z: b.z, pitch });
  }
  expect(s.finished).toBe(true);
  expect(s.recoveries).toBe(0);
  const { data, read, write } = storage();
  const book = new GhostBook(read, write, 'QUARRY');
  const score = scoreRun(s.results);
  expect(book.save(mode, true, score, score, recorder.finish(), false)).toBe('saved');
  const replay = book.load(mode, true, score)!;
  const key = keyFor(mode, true, 'QUARRY') + '-ghost-v1';
  const saved = JSON.parse(data.get(key)!);
  const points: number[][] = saved.points;
  expect(new Set(points.map(p => p.length))).toEqual(new Set([5, 7, 9]));
  const first = points.findIndex(p => p.length === 9);
  const last = points.findIndex((p, i) => i > first && p.length !== 9);
  expect(first).toBeGreaterThan(0);
  expect(last === -1).toBe(mode === 'sprint');
  for (const i of [first, first + 100, ...(mode === 'full' ? [last] : [])]) {
    // Between samples at the split or merge, both endpoints need the same frame.
    const tick = Math.round((points[i][0] - 2.5) / 100 / STEP);
    const live = samples.get(tick)!;
    const world = replay.at(tick * STEP)!.world!;
    expect(Math.hypot(world.x - live.x, world.y - live.y, world.z - live.z)).toBeLessThan(.05);
    expect(Math.abs(world.pitch - live.pitch)).toBeLessThan(.02);
  }
  expect(replay.timeAt(s.endM)).toBe(score.total);
  expect(!!replay.at(score.total / 100)!.world).toBe(mode === 'sprint');
  points[first][5] += 1000;
  data.set(key, JSON.stringify(saved));
  expect(book.load(mode, true, score)).toBeNull();
});

it.each(['PINE', 'COAST'] as const)('accepts only legal manual shoulder samples on %s', id => {
  const { read, write } = storage();
  const book = new GhostBook(read, write, id), score = { total: 10, splits: [10] };
  function replay(assist: boolean, d: number) {
    const track = new GhostTrack([[0, 0, 0, 0, 0], [5, 10000, d * 100, 0, 0], [10, 40000, 0, 0, 0]]);
    book.save('sprint', assist, score, score, track, false);
    return book.load('sprint', assist, score);
  }
  expect(replay(false, 7)?.at(.05)?.lateral).toBe(7);
  expect(replay(true, 7)).toBeNull();
  expect(replay(false, 8)).toBeNull();
});

it('accepts a brush along the wide violet launch rails only at the actual apron', () => {
  const jump = new Session('NEON').neon!.roads.jump;
  const score = { total: 10, splits: [10] };
  function replay(local: number, lateral: number) {
    const s = jump.startS + local;
    const { x, z } = jump.pointAt(s, lateral, { x: 0, z: 0 });
    const at = NEON.D + (NEON.C - NEON.D) * local / (jump.finishS - jump.startS);
    const track = new GhostTrack([[0, 0, 0, 0, 0, 0, 0, 0, 0],
      [5, Math.round(at * 100), Math.round(lateral * 100), 0, 0, Math.round(x * 100),
        Math.round(jump.surface(s, lateral) * 100), Math.round(z * 100), 0],
      [10, NEON.total * 100, 0, 0, 0, 0, 0, 0, 0]]);
    return GhostTrack.decode(track.encode('apron', score), 'apron', score, NEON.total, 'NEON');
  }
  const width = neonWidth('jump', 25);
  for (const side of [-1, 1]) {
    expect(replay(25, side * (width + .1))).not.toBeNull();
    expect(replay(25, side * (width + .3))).toBeNull();
    expect(replay(NEON.lip, side * (width + .1))).toBeNull();
  }
});

it('admits gravel on the outside of quarry bends and rejects the inside and the bridge divider', () => {
  const score = { total: 10, splits: [10] };
  function decode(m: number, d: number) {
    const points = [[0, 0, 0, 0, 0], [5, m * 100, d * 100, 0, 0], [10, 180000, 0, 0, 0]];
    return GhostTrack.decode(JSON.stringify({ key: 'bend', score, points }), 'bend', score, 1800, 'QUARRY');
  }
  expect(decode(395, 6)?.at(.05)?.lateral).toBe(6);
  expect(decode(395, -6)).toBeNull();
  expect(decode(1587, 6)).toBeNull();
});

it('cuts from the quarry trail back to a main-road recovery without blending the two poses', () => {
  const s = new PacedSession('QUARRY'), recorder = new GhostRecorder();
  s.reset('sprint');
  s.rockfalls.reset(27);
  recorder.capture(s);
  let reset = 0;
  for (let tick = 1; !s.finished && tick <= 40 / STEP; tick++) {
    s.step({ ...gas, left: s.distance > QUARRY.split - 43 && s.distance < QUARRY.split - 39 });
    recorder.capture(s);
    if (!reset && s.quarry!.taking && s.distance > QUARRY.split + 2) {
      s.recover();
      recorder.capture(s);
      reset = Math.round(s.time * 100) / 100;
      expect(s.quarry!.taking).toBe(false);
    }
  }
  expect(reset).toBeGreaterThan(0);
  const score = scoreRun(s.results);
  const replay = GhostTrack.decode(recorder.finish()!.encode('reset', score), 'reset', score, s.endM, 'QUARRY')!;
  expect(replay.at(reset - .01)).toBeNull();
  expect(replay.at(reset)).toMatchObject({ lift: 0, pitchOffset: 0 });
  expect(replay.at(reset)?.world).toBeUndefined();
});

it('interpolates airborne samples into five-field ground poses and rejects invalid jump data', () => {
  const score = { total: 10, splits: [10] };
  const decode = (...extra: number[]) => {
    const points = [[0, 0, 0, 0, 0], [5, 100, 0, 0, 0, ...extra], [10, 200, 0, 0, 0]];
    return GhostTrack.decode(JSON.stringify({ key: 'legacy', score, points }), 'legacy', score, 2);
  };
  expect(decode()!.at(0.05)).toMatchObject({ lift: 0, pitchOffset: 0 });
  const jump = decode(80, -150)!;
  for (const t of [0.025, 0.075]) {
    expect(jump.at(t)?.lift).toBeCloseTo(0.4);
    expect(jump.at(t)?.pitchOffset).toBeCloseTo(-0.075);
  }
  expect(decode(80)).toBeNull();
  expect(decode(-1, 0)).toBeNull();
  expect(decode(99999, 0)).toBeNull();
  expect(decode(80, 3200)).toBeNull();
});

it('hides the rider through a recovery penalty and keeps the earliest passage on a repeated stretch', () => {
  const { track, before, after, score, end } = ride(new PacedSession(), 'sprint', 864);
  const replay = GhostTrack.decode(track.encode('recovery', score), 'recovery', score, end)!;
  expect(before.distance).toBeGreaterThan(after.distance);
  expect(replay.at(7.2)?.distance).toBeCloseTo(before.distance, 2);
  for (const t of [7.21, 8.7, 10.19]) expect(replay.at(t)).toBeNull();
  expect(replay.at(10.2)?.distance).toBeCloseTo(after.distance, 2);
  expect(replay.timeAt((before.distance + after.distance) / 2)).toBeLessThan(720);
  expect(replay.timeAt(before.distance + 1)).toBeGreaterThan(1020);
  expect(replay.timeAt(end)).toBe(score.total);
});

it('never records or saves practice runs, even if handed a matching replay', () => {
  const practice = ride(new PacedSession(), 'practice');
  const { data, times, ghosts } = storage();
  expect(practice.track).toBeNull();
  expect(times.submit('practice', true, practice.score).best).toBeNull();
  expect(ghosts.save('practice', true, full.score, full.score, full.track, false)).toBeNull();
  expect(ghosts.load('practice', true, full.score)).toBeNull();
  expect(data.size).toBe(0);
});

it('keeps old sprint scores without a replay and separates mode, assist, version and split data', () => {
  const { data, times, ghosts } = storage();
  data.set(keyFor('sprint', true), '19.2358');
  const old = times.get('sprint', true);
  expect(old?.total).toBe(1924);
  expect(ghosts.load('sprint', true, old)).toBeNull();
  const { track, score } = full;
  ghosts.save('full', true, score, score, track, false);
  expect(ghosts.load('full', false, score)).toBeNull();
  expect(ghosts.load('sprint', true, score)).toBeNull();
  expect(ghosts.load('full', true, null)).toBeNull();
  const different = { total: score.total, splits: [...score.splits] };
  different.splits[0]++;
  different.splits[1]--;
  expect(ghosts.load('full', true, different)).toBeNull();
  expect(ghosts.save('full', true, different, score, track, false)).toBeNull();
  const key = keyFor('full', true) + '-ghost-v1';
  data.set(key, track.encode(key.replace('-v1', '-old'), score));
  expect(ghosts.load('full', true, score)).toBeNull();
});

it('rejects damaged, incomplete, out-of-range and oversized replays while retaining the best time', () => {
  const { data, times, ghosts } = storage();
  const { track, score } = sprint;
  const key = keyFor('sprint', true) + '-ghost-v1';
  times.submit('sprint', true, score);
  const raw = track.encode(key, score);
  function edit(sample: number, field: number, value: number) {
    const saved = JSON.parse(raw);
    saved.points.at(sample)[field] = value;
    return JSON.stringify(saved);
  }
  for (const broken of [
    '{', 'x'.repeat(600001), '{}', edit(0, 0, 1), edit(1, 0, 0), edit(1, 2, 600),
    edit(2, 3, 3200), edit(3, 4, 1.5), edit(-1, 1, 39999), edit(-1, 0, score.total + 1),
  ]) {
    data.set(key, broken);
    expect(ghosts.load('sprint', true, score)).toBeNull();
    expect(times.get('sprint', true)).toEqual(score);
  }
});

it('retains an in-memory ghost when storage is blocked or only the replay exceeds quota', () => {
  const { score, track } = full;
  const fail = () => { throw new Error('Storage unavailable'); };
  for (const blocked of [true, false]) {
    const { times, read } = storage();
    const table = blocked ? new BestTimes(fail, fail) : times;
    const ghosts = new GhostBook(blocked ? fail : read, fail);
    const { best, temporary } = table.submit('full', true, score);
    expect(temporary).toBe(blocked);
    expect(ghosts.save('full', true, score, best, track, temporary)).toBe('temporary');
    expect(ghosts.load('full', true, table.get('full', true))?.timeAt(1800)).toBe(score.total);
    expect(ghosts.load('full', false, best)).toBeNull();
    expect(new GhostBook(read, fail).load('full', true, best)).toBeNull();
  }
});
