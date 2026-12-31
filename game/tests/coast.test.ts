import { expect, it } from 'vitest';
import { GhostRecorder, GhostTrack } from '../src/race/ghost';
import { scoreRun } from '../src/race/records';
import { sampleRouteEffects } from '../src/race/route-effects';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { COAST_PATH, coastOffset, coastWater, coastWidth, coastWind, tideClosed, tideLevel } from '../src/world/coast';
import { roadClearance } from '../src/world/fork';

const go = { gas: true, left: false, right: false, brake: false, rear: false };
const { entry, exit, gate, width, mergeEnd } = COAST_PATH;

it('keeps both timing lines projectable through the bay and leaves a wide, clear run-out', () => {
  const s = new Session(), c = s.course;
  const at = (m: number) => c.pointAt(m + c.startS, coastOffset(m), { x: 0, z: 0 });
  let p = at(entry), metres = 0, error = 0, deviation = 0;
  for (let m = entry + .5; m <= exit; m += .5) {
    const q = at(m);
    const a = c.project(q.x, q.z, -1, { s: 0, d: 0, i: 0 });
    metres += Math.hypot(q.x - p.x, q.z - p.z);
    error = Math.max(error, Math.abs(a.s - c.startS - m), Math.abs(a.d - coastOffset(m)));
    deviation = Math.max(deviation, Math.abs(q.z - c.z[c.startS + entry]));
    expect(roadClearance(c.fork, m + c.startS, coastOffset(m), c.hw)).toBeGreaterThanOrEqual(width - .001);
    p = q;
  }
  expect(error).toBeLessThan(.04);
  expect(deviation).toBeLessThan(.35);
  expect(metres).toBeLessThan(exit - entry - 40);
  const centre = gate + c.startS;
  expect(c.surface(centre, coastOffset(gate))).toBeLessThan(c.surface(centre, 0) - 5);
  expect(roadClearance(c.fork, centre, coastOffset(gate) / 2, c.hw)).toBeLessThan(0);
  for (const side of [1, -1]) {
    expect(roadClearance(c.fork, exit + c.startS, 7 * side, c.hw)).toBeGreaterThan(1);
    expect(roadClearance(c.fork, mergeEnd + c.startS, 7 * side, c.hw)).toBeLessThan(0);
  }
  expect(coastWidth(exit)).toBeGreaterThan(8);
  expect(c.bars.every(b => b.s - c.startS < exit - 75)).toBe(true);
});

it('reverses the gusts with advance notice and limits the rising water to the shortcut', () => {
  const s = new Session();
  s.bike.speed = 20;
  for (let i = 0; i < 360; i++) {
    const t = i / 10;
    expect(tideLevel(t)).toBeCloseTo(tideLevel(t + 36));
    expect(coastWind(t + 7)).toBeCloseTo(-coastWind(t));
    expect(sampleRouteEffects('COAST', entry, t).crosswind).toBeCloseTo(.62 * coastWind(t));
    expect(coastWater(gate, 0, t)).toBe(0);
    expect(coastWater(gate, coastOffset(gate) + width + .5, t)).toBe(0);
  }
  for (const t of [6, 13, 20]) {
    s.bike.environmentTime = t;
    expect(s.coast!.status(s.bike)).toContain(coastWind(t + 1.5) > 0 ? '转向 →' : '转向 ←');
  }
  expect(coastWater(gate - 75, coastOffset(gate - 75), 65)).toBe(0);
  expect(coastWater(gate - 75, coastOffset(gate - 75), 83)).toBeGreaterThan(.9);
});

it.each([-1, 1])('pushes and yaws the bike with gust %i while leaving room for a correction', side => {
  const s = new Session('COAST'), b = s.bike;
  // Use the same straight after the merge. Centre each 1.5 s sample on
  // peak wind, then repeat half a wind cycle later for the opposite side.
  const windStart = side > 0 ? 2.75 : 9.75;
  function pass(speed: number, assist: boolean, correct = false) {
    s.reset('practice', 2);
    s.assist = assist;
    for (let i = 0; i < windStart / STEP; i++) s.step({ ...go, gas: false });
    s.distance = exit + 10;
    b.place(s.course.startS + s.distance, 0, speed);
    const startYaw = b.yaw;
    for (let i = 0; i < 1.5 / STEP; i++) {
      const tap = correct && i >= .5 / STEP && i < .7 / STEP;
      s.step({ ...go, gas: speed > 0, left: tap && side > 0, right: tap && side < 0 });
    }
    expect(s.fall.active || s.recoveries > 0).toBe(false);
    return { shift: b.proj.d * side, yaw: (startYaw - b.yaw) * side };
  }
  expect(pass(0, false).shift).toBeCloseTo(0, 3);
  const manual = pass(18, false);
  expect(manual.shift).toBeGreaterThan(.9);
  expect(manual.shift).toBeLessThan(1.3);
  expect(manual.yaw).toBeGreaterThan(.05);
  expect(pass(24, false).shift).toBeGreaterThan(manual.shift + .05);
  expect(Math.abs(pass(18, false, true).shift)).toBeLessThan(.4);
  const assisted = pass(18, true);
  expect(assisted.shift).toBeGreaterThan(.3);
  expect(assisted.shift).toBeLessThan(manual.shift);
  expect(assisted.yaw).toBeLessThan(manual.yaw);
});

function ride(wait: number, cut: boolean) {
  const s = new PacedSession('COAST'), recorder = new GhostRecorder();
  s.rockfalls.reset(42);
  recorder.capture(s);
  let forecast = '', gateTime = 0, gateSpeed = 0, merge = false, branchTime = 0;
  for (let i = 0; !s.finished && i < 120 / STEP; i++) {
    const m = s.distance;
    s.step({ ...go, gas: i >= wait / STEP, right: cut && m >= entry - 26 && m < entry - 22 });
    recorder.capture(s);
    if (m >= entry - 45 && !forecast) forecast = s.roadCue?.text ?? '';
    if (m < gate && s.distance >= gate) {
      gateTime = s.time;
      gateSpeed = s.bike.speed;
      expect(s.onCauseway).toBe(cut);
      expect(tideClosed(s.time)).toBe(wait > 0);
      if (cut) {
        expect(s.wet).toBe(true);
        expect(s.roadCue?.text).toContain('潮位门');
        expect(s.nearEdge).toBe(false);
      }
    }
    if (m >= entry && m < exit) branchTime += STEP;
    if (m >= exit && m < exit + 5) merge ||= s.roadCue?.id === 'coast-merge';
  }
  expect(forecast).toContain(wait > 0 ? '涨潮' : '低潮');
  expect(s.finished && merge).toBe(true);
  expect(s.recoveries).toBe(0);
  const score = scoreRun(s.results);
  const ghost = GhostTrack.decode(recorder.finish()!.encode('bay', score), 'bay', score, s.endM);
  expect(ghost!.at(gateTime)!.lateral).toBeCloseTo(cut ? coastOffset(gate) : 0, -1);
  return { branchTime, gateSpeed };
}

it('gives the causeway a real time advantage at low tide and makes the stable route faster at high tide', () => {
  const dry = ride(0, true), high = ride(18, true);
  const main = ride(0, false), mainHigh = ride(18, false);
  expect(dry.branchTime).toBeLessThan(main.branchTime - 2);
  expect(high.branchTime).toBeGreaterThan(mainHigh.branchTime + 1);
  expect(high.gateSpeed).toBeLessThan(dry.gateSpeed / 2);
  expect(Math.abs(mainHigh.branchTime - main.branchTime)).toBeLessThan(.5);
});

it('requires a fresh input, lets riders change their mind and returns a recovered rider to the main road', () => {
  const s = new PacedSession();
  s.reset('practice', 2);
  while (s.distance < entry - 59 && s.time < 10) s.step(go);
  for (let i = 0; i < 60; i++) s.step({ ...go, right: true });
  expect(s.coast!.taking).toBe(false);
  s.step(go);
  s.step({ ...go, right: true });
  expect(s.coast!.taking).toBe(true);
  s.step({ ...go, left: true });
  expect(s.coast!.taking).toBe(false);
  s.step({ ...go, right: true });
  while (s.distance < gate && s.time < 40) s.step(go);
  expect(s.onCauseway).toBe(true);
  s.recover();
  expect(s.coast!.taking || s.onCauseway).toBe(false);
  expect(s.bike.proj.d).toBeCloseTo(0);
});

it('banks linked drifts on bends, releases once on exit and cancels on brakes and reset', () => {
  const s = new PacedSession();
  let first = 0, combined = 0, release = 0, warned = false;
  for (let i = 0; i < 25 / STEP && s.distance < 385; i++) {
    const m = s.distance;
    warned ||= s.roadCue?.text.includes('连续弯') ?? false;
    const drift = m >= 188 && m < 211 || m >= 268 && m < 301;
    s.step({ ...go, drift });
    if (m < 260) first = Math.max(first, s.coast!.charge);
    combined = Math.max(combined, s.coast!.charge);
    if (s.bike.boost && !release) release = m;
  }
  expect(warned).toBe(true);
  expect(first).toBeGreaterThan(.25);
  expect(combined).toBeGreaterThan(first + .25);
  expect(release).toBeGreaterThan(305);
  expect(release).toBeLessThan(325);
  expect(s.bike.speed).toBeGreaterThan(24);
  expect(s.bike.boost).toBe(0);
  s.reset();
  while (s.distance < 220 && s.time < 14) s.step({ ...go, drift: s.distance >= 196 });
  expect(s.coast!.charge).toBeGreaterThan(.2);
  s.step({ ...go, rear: true });
  expect(s.coast!.charge).toBe(0);
  s.recover();
  expect(s.bike.boost).toBe(0);
  s.reset();
  while (s.distance < 90 && s.time < 9) s.step({ ...go, drift: s.distance > 45 });
  expect(s.coast!.charge).toBe(0);
  expect(s.bike.boost).toBe(0);
});
