import { expect, it } from 'vitest';
import { Pack } from '../src/race/pack';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';

const go = { gas: true, brake: false, rear: false, left: false, right: false };

it.each(['full', 'sprint', 'practice'] as const)('keeps style cosmetic in %s', mode => {
  for (const id of ['PINE', 'NEON'] as const) {
    const s = new Session(id);
    s.reset(mode);
    s.style.award('landing', '完美落地', 260, 0);
    for (let i = 0; i < 180; i++) s.step({ ...go, boost: true });
    expect(s.style.score).toBe(260);
    expect(s.styleBoost.enabled).toBe(false);
    expect(s.styleBoost.energy).toBe(0);
    expect(s.bike.drive).toBe(1);
  }
});

it('banks only confirmed points once, keeps the score, and clears the reserve on a new run', () => {
  const s = new Session('PINE');
  s.reset('race');
  const gauge = s.styleBoost;
  expect(gauge.enabled).toBe(true);
  while (s.distance < 15) s.step(go);
  s.style.award('line', '平稳涉水', 50, s.time);
  s.bump(-1, .5);
  s.step(go);
  expect(gauge.energy).toBe(0);
  s.style.award('line', '平稳涉水', 50, s.time);
  s.bump(1, .5); // The first camera bump is still cooling down.
  s.step(go);
  expect(gauge.energy).toBe(0);
  while (s.distance < 19) s.step(go);
  s.style.award('line', '平稳涉水', 50, s.time);
  s.step(go);
  expect(gauge.energy).toBe(20);
  s.recover();
  expect(s.distance).toBeLessThan(19);
  s.style.award('landing', '完美落地', 260, s.time);
  s.step(go);
  expect(gauge.energy).toBe(20);
  while (s.distance < 22) s.step(go);
  expect(gauge.energy).toBe(20);
  s.style.award('landing', '完美落地', 260, s.time);
  const score = s.style.score;
  s.step(go);
  expect(gauge.energy).toBe(100);
  s.step({ ...go, boost: true });
  expect(s.style.score).toBe(score);
  expect(gauge.energy).toBe(0);
  expect(gauge.boostLeft).toBe(3);
  s.knockDown('loss', 1);
  expect(gauge.boostLeft).toBe(0);
  expect(s.bike.drive).toBe(1);
  s.reset('race');
  expect(gauge.energy).toBe(0);
  expect(s.style.score).toBe(0);
});

it('respects throttle, brakes, coastal drive and the three-second window', () => {
  const s = new Session('COAST');
  s.reset('race');
  const gauge = s.styleBoost;
  while (s.distance < 30) s.step(go);
  s.style.award('landing', '完美落地', 260, s.time);
  s.bike.boost = STEP * 2;
  s.step({ ...go, boost: true });
  expect(gauge.boostLeft).toBe(0);
  expect(gauge.energy).toBe(100);
  s.step(go);
  const speed = () => Math.hypot(s.bike.vx, s.bike.vz);
  const start = speed();
  s.step({ ...go, gas: false, boost: true });
  expect(speed()).toBeLessThan(start);
  expect(gauge.boostLeft).toBe(3);
  const before = speed();
  s.step({ ...go, brake: true });
  expect(speed()).toBeLessThan(before);
  expect(s.bike.brake).toBe(1);
  s.step(go);
  expect(s.bike.drive).toBeGreaterThan(1);
  s.style.award('landing', '完美落地', 260, s.time);
  for (let i = 2; i < 3 / STEP; i++) s.step(go);
  expect(gauge.boostLeft).toBe(0);
  expect(s.bike.drive).toBe(1);
  expect(gauge.canBoost).toBe(true);
  s.reset('full');
  expect(gauge.energy).toBe(0);
  expect(gauge.enabled).toBe(false);
});

it.each(['COAST', 'PINE', 'QUARRY'] as const)('rewards earned style for both sides of a %s race', id => {
  const s = new PacedSession(id);
  s.reset('race');
  s.rockfalls.reset(42);
  const pack = new Pack(s, 4);
  const used = new Set<number>();
  while (!s.finished && s.time < 120) {
    s.step({ ...go, boost: s.styleBoost.canBoost }, pack.leadS);
    pack.step();
    if (s.styleBoost.boostLeft > 0) used.add(1);
    for (const r of pack.riders) if (r.styleBoost.boostLeft > 0) used.add(r.number);
  }
  pack.settle();
  expect(s.finished).toBe(true);
  expect(s.recoveries).toBe(0);
  expect(used.has(1)).toBe(true);
  expect(used.size).toBeGreaterThan(1);
  for (const r of pack.riders) {
    expect(r.recoveries).toBe(0);
    expect(r.finishTime).not.toBeNull();
    if (used.has(r.number)) expect(r.style.score).toBeGreaterThanOrEqual(250);
  }
});

it('converts combo points exactly on the NEON battery, including a fractional charge', () => {
  const s = new Session('NEON');
  s.reset('race');
  s.style.award('slide', '稳定滑行', 55, 1);
  s.styleBoost.collect(s.style, 15);
  s.style.award('slide', '稳定滑行', 55, 3);
  s.styleBoost.collect(s.style, 40);
  expect(s.style.score).toBe(121);
  expect(s.neon!.energy).toBe(48.4);
  expect(s.styleBoost.canBoost).toBe(false);
});

it('shares a single NEON battery and reserves charged AI power until the return', () => {
  const s = new PacedSession('NEON');
  s.reset('race');
  const pack = new Pack(s, 1);
  const r = pack.riders[0], n = r.neon!;
  while (s.distance < 12) {
    s.step(go, pack.leadS);
    pack.step();
  }
  s.style.award('line', '平稳涉水', 125, s.time);
  r.style.award('line', '平稳涉水', 125, pack.elapsed);
  s.step(go, pack.leadS);
  pack.step();
  expect(s.neon!.energy).toBe(50);
  expect(s.styleBoost.energy).toBe(50);
  expect(n.energy).toBe(50);
  // Sufficient early charge must not change the planned jump or be spent on approach.
  n.energy = 100;
  let jumped = false, spent = false, tookGold = false;
  while (!r.finishTime && pack.elapsed < 160) {
    s.step(go, pack.leadS);
    pack.step();
    if (n.path === 'jump') jumped = true;
    if (n.path === 'yellow') tookGold = true;
    if (n.boostLeft) {
      expect(n.checkpoint).toBe('C');
      spent = true;
    }
  }
  expect(jumped).toBe(true);
  expect(tookGold).toBe(false);
  expect(spent).toBe(true);
  expect(n.boostLeft).toBe(0);
  expect(r.bike.drive).toBe(1);
  expect(r.recoveries).toBe(0);
});
