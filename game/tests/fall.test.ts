import { describe, expect, it } from 'vitest';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { FALL_DURATION, MIN_FALL_DURATION, PROTECTION, RECOVERY_PENALTY, lossCause } from '../src/race/fall';
import { storedCount } from '../src/race/grid';
import { GhostRecorder, GhostTrack } from '../src/race/ghost';
import { scoreRun } from '../src/race/records';
import { Pack } from '../src/race/pack';
import { FORK_WIDTH, mainWidth, roadClearance, sideRoad } from '../src/world/fork';

const go = { gas: true, brake: false, rear: false, left: false, right: false };

it('accepts explicit solo and four-opponent choices without coercing invalid preferences to solo', () => {
  expect([0, 1, 2, 3, 4].map((n) => storedCount(String(n)))).toEqual([0, 1, 2, 3, 4]);
  for (const saved of [null, '', ' ', '01', '5', '-1', '1.5', 'NaN']) expect(storedCount(saved)).toBe(3);
});

describe.each(['COAST', 'PINE'] as const)('unassisted off-road riding on %s', (id) => {
  it('allows shoulder riding across timing gates and still detects a real crash', () => {
    const s = new Session(id);
    s.assist = false;
    const at = s.course.gates[0] + 0.2;
    s.bike.place(at, s.course.hw + 2, 10);
    s.bike.yaw = s.course.yawAt(at);
    expect(s.nearEdge).toBe(true);
    expect(lossCause(s.bike)).toBeNull();
    s.step(go);
    expect(s.fall.active).toBe(false);
    expect(s.recoveries).toBe(0);
    expect(s.distance).toBeGreaterThan(0);
    s.bike.crashed = 0.1;
    expect(lossCause(s.bike)).toBe('loss');
  });

  it('warns on both start shoulders and stops a sustained turn before leaving the terrain', () => {
    const s = new Session(id);
    s.assist = false;
    for (const side of [-1, 1]) {
      s.reset();
      let warned = false;
      while (!s.fall.active && s.time < 4) {
        warned ||= s.nearEdge;
        s.step({ ...go, left: side < 0, right: side > 0 });
      }
      expect(warned).toBe(true);
      expect(s.fall).toMatchObject({ active: true, cause: 'edge', side: -side });
      expect(s.bike.proj.d * side).toBeCloseTo(s.course.hw + 2.25);
    }
  });

  it('keeps riders and rivals out of the canal or creek and off the far side of the shortcut', () => {
    const s = new Session(id), c = s.course;
    s.assist = false;
    const cut = c.startS + (id === 'COAST' ? 1400 : 600);
    for (const [at, d] of [[c.startS + 520, -8], [cut, sideRoad(c.fork, cut) + FORK_WIDTH + .5]]) {
      s.reset('race');
      const pack = new Pack(s, 1), rival = pack.riders[0];
      s.bike.place(at, d, 12);
      rival.bike.place(at, d, 12);
      s.step(go);
      while (pack.elapsed < rival.setup.start) pack.step();
      for (const { bike: { proj }, fall } of [s, rival]) {
        expect(fall).toMatchObject({ active: true, cause: 'edge', side: -Math.sign(d) });
        const edge = at === cut ? sideRoad(c.fork, proj.s) + FORK_WIDTH : -c.hw - .55;
        expect(proj.d).toBeCloseTo(edge, 5);
      }
    }
  });

  it('preserves both usable lanes right through all splits and merges', () => {
    const { course: c } = new Session(id);
    let least = Infinity;
    for (let at = c.startS; at < c.finishS; at += .5) {
      const offset = sideRoad(c.fork, at), width = mainWidth(c.fork, at, c.hw);
      for (const side of [-1, 1]) {
        // The shoulder remains open until there is a real dividing island.
        const margin = side * offset <= width + FORK_WIDTH ? .45 : -.1;
        for (const d of [side * (width + margin), offset + side * (FORK_WIDTH - .1)]) {
          least = Math.min(least, roadClearance(c.fork, at, d, c.hw, true));
        }
      }
    }
    expect(least).toBeGreaterThan(.099);
  });
});

it.each(['COAST', 'PINE', 'QUARRY', 'NEON'] as const)('allows a shallow brush on both edges of %s, then stops a deeper crossing', id => {
  const s = new Session(id), c = s.course, at = c.startS + 10;
  for (const assist of [false, true]) for (const side of [-1, 1]) {
    s.reset();
    s.assist = assist;
    const edge = roadClearance(c.fork, at, 0, c.hw, !assist);
    s.bike.place(at, side * (edge + .1), 12);
    s.step(go);
    expect(s.nearEdge).toBe(true);
    expect(s.fall.active).toBe(false);
    s.bike.place(at, side * (edge + .3), 12);
    s.step(go);
    expect(s.fall).toMatchObject({ active: true, cause: 'edge', side: -side });
    expect(s.bike.proj.d).toBeCloseTo(side * edge);
  }
});

it.each([
  ['COAST', true], ['QUARRY', true], ['QUARRY', false],
] as const)('checks the edge before the finish during contact protection on %s with assist=%s', (id, assist) => {
  const s = new Session(id);
  s.assist = assist;
  s.reset('sprint');
  s.recover();
  s.bike.place(s.course.startS + s.endM - 0.05, -s.course.hw - 0.3, 21);
  s.step(go);
  expect(s.fall).toMatchObject({ active: true, cause: 'edge' });
  expect(s.finished).toBe(false);
  expect(s.results).toHaveLength(0);
  expect(s.distance).toBeLessThan(s.endM);
});

it('allows an unassisted off-road finish and keeps practice recovery on the selected sector', () => {
  const s = new Session();
  s.assist = false;
  s.reset('practice', 2);
  s.bike.place(s.course.startS + s.endM - 0.05, s.course.hw + 0.04, 21);
  s.step(go);
  expect(s.finished).toBe(true);
  expect(s.fall.active).toBe(false);
  expect(s.results).toHaveLength(1);
  expect(s.distance).toBe(s.endM);
  expect(s.penalty).toBe(0);
  s.reset('practice', 2);
  s.bike.crashed = 0.1;
  s.step(go);
  expect(s.fall.cause).toBe('loss');
  while (s.fall.active) s.step(go);
  expect(s.distance).toBe(s.sectors[2].start);
  expect(s.penalty).toBe(RECOVERY_PENALTY);
});

it('rewards three early taps with a continuous vault, a reduced penalty and full protection', () => {
  const s = new Session();
  expect(s.fall.tapRise()).toBe(false);
  s.knockDown('loss', 1);
  expect(s.fall.penalty).toBe(3);
  for (let i = 1; i <= 3; ++i) {
    for (let j = 0; j < 20; j++) s.step(go);
    const { elapsed, remaining, rise } = s.fall;
    expect(s.fall.tapRise()).toBe(true);
    expect(s.fall.penalty).toBe(3 - 0.5 * i);
    expect(s.penalty).toBe(0);
    expect(s.fall.elapsed).toBe(elapsed);
    expect(s.fall.rise).toBe(rise);
    expect(s.fall.remaining).toBeLessThan(remaining);
    expect(s.fall.vault).toBe(i === 3);
    expect(s.fall.timeScale).toBe(1);
  }
  expect(s.fall.tapRise()).toBe(false);
  expect(s.fall.penalty).toBe(1.5);
  let wall = s.fall.elapsed,
    slowest = 1;
  while (s.fall.active) {
    slowest = Math.min(slowest, s.fall.timeScale);
    wall += STEP / s.fall.timeScale;
    s.step(go);
  }
  expect(slowest).toBeCloseTo(0.3);
  expect(wall).toBeCloseTo(1.98, 2);
  // Even including slow motion the fast remount saves real time.
  expect(wall).toBeGreaterThan(MIN_FALL_DURATION + 0.2);
  expect(wall).toBeLessThan(FALL_DURATION - 0.5);
  expect(s.penalty).toBe(1.5);
  expect(s.time).toBeCloseTo(MIN_FALL_DURATION + s.penalty);
  expect(s.recoveries).toBe(1);
  expect(s.fall.protection).toBe(PROTECTION);
  expect(s.fall.tapRise()).toBe(false);
  expect(s.fall.timeScale).toBe(1);
  expect(s.fall.vault).toBe(false);
  s.knockDown('edge', -1);
  expect(s.fall.taps).toBe(0);
  expect(s.fall.penalty).toBe(3);
  expect(s.fall.remaining).toBe(FALL_DURATION);
});

it('late taps speed up a normal mount without switching limbs mid-stride', () => {
  const s = new Session();
  s.knockDown('loss', 1);
  while (s.fall.canVault) s.step(go);
  const phase = s.fall.rise;
  for (let i = 0; i < 3; i++) expect(s.fall.tapRise()).toBe(true);
  expect(s.fall.rise).toBe(phase);
  expect(s.fall.vault).toBe(false);
  while (s.fall.active) {
    expect(s.fall.timeScale).toBe(1);
    s.step(go);
  }
  expect(s.penalty).toBe(1.5);
  expect(s.time).toBeLessThan(FALL_DURATION + s.penalty);
  expect(s.time).toBeGreaterThan(MIN_FALL_DURATION + s.penalty);
});

it('charges a partial discount once and keeps the full manual penalty on the same run', () => {
  const s = new Session();
  s.knockDown('loss', 1);
  expect(s.fall.tapRise()).toBe(true);
  while (s.fall.canTap) s.step(go);
  expect(s.fall.tapRise()).toBe(false);
  expect(s.fall.penalty).toBe(2.5);
  while (s.fall.active) s.step(go);
  expect(s.penalty).toBe(2.5);
  const before = s.time;
  s.recover();
  expect(s.recoveries).toBe(2);
  expect(s.penalty).toBe(5.5);
  expect(s.time).toBeCloseTo(before + 3);
  s.reset();
  expect(s.penalty).toBe(0);
});

it('a restart during the vault resets the clock, charge and pose', () => {
  const s = new Session();
  s.knockDown('loss', 1);
  for (let i = 0; i < 3; i++) s.fall.tapRise();
  while (s.fall.rise < 0.6) s.step(go);
  expect(s.fall.timeScale).toBeLessThan(1);
  s.reset();
  expect(s.fall).toMatchObject({ timeScale: 1, rise: 0, taps: 0, active: false, vault: false });
  expect(s.recoveries).toBe(0);
  expect(s.time).toBe(0);
});

it.each([[0, 3], [0.075, 1.5], [0.34, 1.5], [0.9, 2], [1.51, 2.5]])(
  'keeps the replay valid through a fall with taps every %f seconds (0 for none)',
  (interval, penalty) => {
    const s = new PacedSession('PINE');
    s.reset('sprint');
    const recorder = new GhostRecorder();
    recorder.capture(s);
    s.assist = false;
    let impact = 0,
      reset = 0;
    for (let i = 0; i < 45 / STEP && !s.finished; i++) {
      if (!impact && s.distance >= 50) {
        s.knockDown('loss', 1);
        impact = s.time;
        s.assist = true;
      }
      s.step(go);
      recorder.capture(s);
      if (interval && s.fall.elapsed > 0 && Math.round(s.fall.elapsed / STEP) % Math.round(interval / STEP) === 0)
        s.fall.tapRise();
      if (s.recoveries && !reset) reset = s.time;
    }
    expect(s.finished).toBe(true);
    expect(s.recoveries).toBe(1);
    expect(s.penalty).toBe(penalty);
    expect(s.results[0].penalty).toBe(penalty);
    if (interval) expect(reset - impact).toBeLessThan(RECOVERY_PENALTY + FALL_DURATION);
    const replay = recorder.finish()!;
    const score = scoreRun(s.results);
    const decoded = GhostTrack.decode(replay.encode('fall', score), 'fall', score, 400)!;
    expect(decoded.at(impact + 0.2)).toBeNull();
    expect(decoded.at(reset - 0.05)).toBeNull();
    expect(decoded.at(reset + 0.05)).not.toBeNull();
    expect(decoded.timeAt(400)).toBe(score.total);
  },
);

it('throttles scrape cues independently of the collision response', () => {
  const s = new Session();
  s.bump(-1, 0.75);
  expect(s.impact).toBe(-0.75);
  s.step(go);
  s.bump(-1, 0.5);
  expect(s.impact).toBe(0);
  for (let i = 0; i < 60; i++) s.step(go);
  s.bump(1, 0.45);
  expect(s.impact).toBe(0.45);
  s.knockDown('contact', -1);
  expect(s.impact).toBe(0);
  expect(s.fall.cause).toBe('contact');
});
