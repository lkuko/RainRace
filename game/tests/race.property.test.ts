import * as fc from 'fast-check';
import { PerspectiveCamera } from 'three';
import { beforeAll, expect, it, vi } from 'vitest';
import { GhostRecorder, GhostTrack } from '../src/race/ghost';
import { Pack } from '../src/race/pack';
import { BestTimes, centiseconds, scoreRun } from '../src/race/records';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { DAZE_DURATION, FALL_DURATION, PROTECTION } from '../src/race/fall';
import { RiderMotion } from '../src/render/rider-motion';
import { showFall } from '../src/ui';

const gas = { gas: true, brake: false, rear: false, left: false, right: false };
const options = { seed: 81927, numRuns: 64 };
const int = (min: number, max: number) => fc.integer({ min, max });
let s: Session;
beforeAll(() => { s = new Session(); });

it('charges exactly the displayed Q discount and shields only contact for 180 ticks', async () => {
  const label = { textContent: '' };
  const node = { hidden: true, style: {}, classList: { toggle() {} }, setAttribute() {} };
  vi.stubGlobal('document', { getElementById: (id: string) => id === 'fallPenalty' ? label : node });
  try {
    await fc.assert(fc.property(fc.array(int(0, 306), { maxLength: 10 }), int(0, 181), (keys, wait) => {
      s.reset('sprint');
      s.knockDown('edge', 1);
      s.recover();
      // Count mount progress in 1/50ths of a tick to avoid rounding the 34% and 80% cutoffs.
      const full = 234 * 50;
      let tick = 0, taps = 0, progress = 0, vault = false;
      showFall(s);
      while (progress < full) {
        for (const key of keys) if (tick === key) {
          const accept = taps < 3 && progress * 100 < 80 * full;
          if (accept && ++taps === 3) vault = progress * 100 < 34 * full;
          expect(s.fall.tapRise()).toBe(accept);
          expect(s.fall.vault).toBe(vault);
          showFall(s);
          expect(label.textContent).toBe('+' + (3 - taps / 2) + ' 秒');
        }
        if (tick++ >= 72) progress += vault ? 130 : 50 + 11 * taps;
        s.step(gas);
      }
      expect(s.recoveries).toBe(1);
      expect(s.time).toBeCloseTo(tick * STEP + 3 - taps / 2, 9);
      expect(label.textContent).toBe('+' + s.penalty + ' 秒');
      for (let i = 0; i < wait; i++) s.step(gas);
      s.knockDown('contact', 1);
      expect(s.fall.active).toBe(wait >= 180);
      s.knockDown('rock', 1);
      expect(s.fall.cause).toBe(wait >= 180 ? 'contact' : 'rock');
      expect(s.fall.penalty).toBe(3);
    }), { ...options, examples: [[[], 180], [[72, 90, 130], 179], [[72, 144, 213], 0]] });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('charges for travel across the road in either direction, independent of heading', () => {
  return fc.assert(fc.property(int(0, 300), int(-120, 120), int(1, 120), fc.boolean(), (m, speed, ticks, incoming) => {
    s.reset('race');
    const pack = new Pack(s, 1), c = pack.combat, r = pack.riders[0];
    for (let i = 0; i < 4; i++) expect(c.tapLock()).toBe(true);
    if (incoming) for (let i = 0; i < 480; i++) pack.step();
    s.distance = m + 10;
    r.distance = s.distance + (incoming ? -8 : 8);
    s.bike.place(s.course.startS + s.distance, 0, 15);
    r.bike.place(s.course.startS + r.distance, 0, 15);
    const b = incoming ? s.bike : r.bike, i = b.proj.i;
    const x = s.course.tx[i], z = s.course.tz[i], side = speed / 10;
    b.vx = 15 * x - side * z;
    b.vz = 15 * z + side * x;
    for (let t = 0; t < ticks; t++) c.step();
    const dt = ticks * STEP, travel = Math.max(0, Math.abs(speed) - 6) * ticks / 1200;
    if (incoming) {
      expect(c.threat).toBe(travel >= 2.2 ? null : r.number);
      expect(c.danger).toBeCloseTo(travel >= 2.2 ? 0 : Math.max(0, dt / 2.8 - travel * 0.165), 5);
    } else {
      expect(c.lockProgress).toBeCloseTo(Math.max(0, 0.92 - dt * 0.13 - travel * 0.09), 5);
      r.distance = s.distance + 31;
      c.step();
      expect(c.lockProgress).toBe(0);
    }
  }), { ...options, examples: [[0, 50, 60, true], [0, -50, 59, true], [0, 6, 120, false]] });
});

it('spends a helmet only once and keeps wind shake after recovery in either view', () => {
  const rider = new RiderMotion(1), camera = new PerspectiveCamera();
  return fc.assert(fc.property(int(0, 6000), int(1, 35), fc.boolean(), int(0, 3), (frame, speed, chase, taps) => {
    s.reset('race');
    const pack = new Pack(s, 1);
    const { combat } = pack;
    function shake(calm = false) {
      camera.rotation.set(0, 0, 0);
      rider.update(combat, 0, false);
      rider.applyWind(camera, frame / 60, speed, chase, calm);
      const { x, y, z } = camera.rotation;
      return Math.hypot(x, y, z);
    }
    expect(shake()).toBe(0);
    for (let i = 0; i < 5; i++) combat.tapLock();
    expect(combat.projectiles).toHaveLength(1);
    const wind = shake();
    expect(wind).toBeGreaterThan(0);
    expect(wind).toBeLessThan(0.034);
    expect(shake(true)).toBeCloseTo(wind * .2, 8);
    s.knockDown('edge', -1);
    for (let i = 0; i < taps; i++) expect(s.fall.tapRise()).toBe(false);
    for (let i = 0; i < Math.round((FALL_DURATION + DAZE_DURATION + PROTECTION) / STEP); i++) {
      s.step(gas);
      pack.step();
    }
    expect(s.fall.protected).toBe(false);
    expect(combat.hasHelmet(1)).toBe(false);
    expect(combat.tapLock()).toBe(false);
    expect(shake()).toBe(wind);
  }), options);
});

it('keeps displayed splits additive and the fastest score isolated by steering mode', () => {
  const runs = fc.array(fc.tuple(int(1000, 20000), int(1000, 20000), int(1000, 20000)), { minLength: 1, maxLength: 8 });
  return fc.assert(fc.property(runs, fc.boolean(), fc.boolean(), (times, assist, writable) => {
    const storage = new Map<string, string>();
    const book = new BestTimes(k => storage.get(k) ?? null, (k, v) => {
      if (writable) storage.set(k, v);
      return writable;
    });
    let best = Infinity;
    for (const ticks of times) {
      const score = scoreRun(ticks.map((n, index) => ({ index, time: n * STEP, penalty: 0, exitSpeed: 80 })));
      const total = Math.round(ticks.reduce((a, b) => a + b) * 5 / 6);
      expect(score.total).toBe(total);
      expect(score.splits.reduce((a, b) => a + b)).toBe(total);
      best = Math.min(best, total);
      expect(book.submit('full', assist, score).best?.total).toBe(best);
      expect(book.get('full', !assist)).toBeNull();
    }
  }), { ...options, examples: [[[[12080, 8172, 10501]], false, false]] });
});

it('preserves the finish clock and cuts the ghost across each manual or automatic recovery', () => {
  const s = new PacedSession();
  const plans = fc.array(fc.tuple(int(0, 210), int(-1, 3)), { minLength: 1, maxLength: 3 });
  // A reset at tick 147 is exactly 4.225 s. Its ghost must reappear at 4.23 s.
  const examples: [Array<[number, number]>][] = [[[[147, -1], [0, 3], [1, 0]]]];
  return fc.assert(fc.property(plans, resets => {
    s.reset('sprint');
    s.rockfalls.reset(options.seed);
    const recorder = new GhostRecorder(), gaps = [];
    const ride = () => { s.step(gas); recorder.capture(s); };
    recorder.capture(s);
    for (const [wait, taps] of resets) {
      for (let i = 0; i < wait; i++) ride();
      const start = s.time;
      if (taps < 0) s.recover();
      else {
        s.knockDown('rock', -1);
        for (let i = 0; i < taps; i++) s.fall.tapRise();
        for (let i = 0; s.fall.active && i < 306; i++) ride();
      }
      recorder.capture(s);
      // Reference clock uses integer ticks, independent of the HUD/recorder conversion.
      const ticks = Math.round(s.time / STEP);
      gaps.push({ start, end: Math.round(ticks * 5 / 6) / 100, distance: s.distance });
    }
    for (let i = 0; i < 6000 && !s.finished; i++) ride();
    const score = scoreRun(s.results), key = 'regression';
    expect(score.total).toBe(centiseconds(s.time));
    const raw = recorder.finish()!.encode(key, score);
    const track = GhostTrack.decode(raw, key, score, s.endM)!;
    for (const { start, end, distance } of gaps) {
      expect(track.at((start + end) / 2)).toBeNull();
      expect(track.at(end)?.distance).toBeCloseTo(distance, 2);
    }
    expect(track.at(score.total / 100)?.distance).toBe(s.endM);
    expect(GhostTrack.decode(raw, key, { ...score, total: score.total + 1 }, s.endM)).toBeNull();
  }), { ...options, numRuns: 10, examples });
});
