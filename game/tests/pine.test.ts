import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { GhostRecorder, GhostTrack } from '../src/race/ghost';
import { Pack } from '../src/race/pack';
import { keyFor, scoreRun } from '../src/race/records';
import { Session } from '../src/race/session';
import { PacedSession } from './paced-session';
import { roadClearance } from '../src/world/fork';
import { PINE, pineOffset } from '../src/world/pine';

const go = { gas: true, left: false, right: false, rear: false, brake: false };

it('reverses heading twice and hides the exit of the blind bend from the climb', () => {
  const s = new Session('PINE'), c = s.course;
  const at = (m: number) => m + c.startS;
  expect(c.tx[at(100)]).toBeGreaterThan(.99);
  expect(c.tx[at(400)]).toBeLessThan(-.99);
  expect(c.tx[at(810)]).toBeGreaterThan(.99);
  expect(c.k[at(280)]).toBeLessThan(-.015);
  expect(c.k[at(610)]).toBeGreaterThan(.013);
  expect(c.k[at(1380)]).toBeGreaterThan(0);
  expect(c.k[at(1490)]).toBeLessThan(0);
  const eye = c.y[at(PINE.crest - 45)] + 1.7;
  const sightLine = (eye + c.y[at(PINE.crest + 45)]) / 2;
  expect(c.y[at(PINE.crest)]).toBeGreaterThan(sightLine + 1);
  s.distance = PINE.brake;
  expect(s.roadCue?.text).toContain('刹车');
  s.distance = PINE.warning;
  expect(s.roadCue?.text).toContain('坡顶盲弯');
  expect(PINE.brake).toBeLessThan(PINE.hairpin);
  expect(PINE.warning).toBeLessThan(PINE.blindStart);
});

it('cuts inside the return bend, carries both gate bonuses through the merge and saves the route in a ghost', () => {
  const s = new PacedSession('PINE'), recorder = new GhostRecorder();
  let gateTime = 0, cue = false, merged = false;
  const combos = [];
  recorder.capture(s);
  for (let i = 0; i < 12000 && !s.finished; i++) {
    const m = s.distance;
    if (m >= 400 && m < 407) cue ||= s.roadCue?.id === 'forest';
    s.step({ ...go, right: m >= 407 && m < 411 });
    recorder.capture(s);
    for (const gate of PINE.gates) if (m < gate && s.distance >= gate) {
      expect(s.style.flash).toContain('保速穿门');
      expect(s.bike.speed).toBeGreaterThan(PINE.gateSpeed);
      expect(s.nearEdge).toBe(false);
      gateTime = s.time;
      combos.push(s.style.combo);
    }
    if (m < PINE.exit && s.distance >= PINE.exit) merged = Math.abs(s.bike.proj.d) < 1;
  }
  expect([cue, merged, s.finished, s.recoveries]).toEqual([true, true, true, 0]);
  expect(combos).toEqual([1, 2]);
  const score = scoreRun(s.results), key = keyFor('full', true, 'PINE');
  const replay = GhostTrack.decode(recorder.finish()!.encode(key, score), key, score, 1800, 'PINE');
  expect(replay?.at(gateTime)?.lateral).toBeCloseTo(pineOffset(PINE.gates[1]), 0);
  expect(key).not.toBe('pine-1800-v1-bike-v1-assisted');
  expect(keyFor('sprint', false, 'PINE')).not.toBe('pine-400-manual');
});

it('allows a buffered edge on the shortcut and prevents targeting through the forest', () => {
  const s = new Session('PINE'), c = s.course;
  s.reset('race');
  const pack = new Pack(s, 1), r = pack.riders[0];
  const m = 610, at = c.startS + m, d = pineOffset(m);
  expect(roadClearance(c.fork, at, d + PINE.width, c.hw)).toBeCloseTo(PINE.buffer);
  expect(roadClearance(c.fork, at, d / 2, c.hw)).toBeLessThan(0);
  s.distance = m;
  s.bike.place(at, d, 18);
  r.distance = m + 8;
  r.bike.place(at + 8, 0, 18);
  expect(pack.combat.tapLock()).toBe(false);
  s.bike.place(at, d + PINE.width + PINE.buffer + .1, 18);
  s.step(go);
  expect(s.fall.active).toBe(false);
  s.bike.place(at, d + PINE.width + PINE.buffer + .35, 18);
  s.step(go);
  expect(s.fall).toMatchObject({ active: true, cause: 'edge' });
});

it('checks both posts on each gate, slows impacts and never awards the same crossing twice', () => {
  const s = new Session('PINE'), c = s.course;
  s.assist = false;
  return fc.assert(fc.property(fc.constantFrom(...PINE.gates), fc.constantFrom(-1, 1),
    fc.integer({ min: 15, max: 24 }), (gate, side, speed) => {
      function cross(offset: number, v: number) {
        s.distance = gate - .6;
        s.bike.place(c.startS + s.distance, pineOffset(s.distance) + offset, v);
        for (let t = 0; t < 20 && s.distance < gate; t++) s.step(go);
        expect(s.distance).toBeGreaterThanOrEqual(gate);
        expect(s.fall.active).toBe(false);
      }
      s.reset('practice', 1);
      cross(0, speed);
      expect(s.style.score).toBe(150);
      cross(0, speed);
      expect(s.style.score).toBe(150);
      cross(side * PINE.gateHalf, speed);
      expect(s.bike.speed).toBeLessThan(speed * .6);
      expect(s.style.combo).toBe(0);
      expect(s.roadCue?.text).toContain('失速');
      s.reset('practice', 1);
      cross(0, 9);
      expect(s.style.score).toBe(0);
      s.reset('practice', 1);
      cross(side * 2.6, speed);
      expect(s.style.score).toBe(0);
      expect(s.bike.speed).toBeGreaterThan(speed * .9);
    }), { seed: 9245, numRuns: 28 });
});
