import { describe, expect, it } from 'vitest';
import { STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { NEON, spiral } from '../src/world/neon';

const { B, D } = NEON;
const { lower, upper, crest } = spiral;
const gas = { gas: true, brake: false, left: false, right: false, rear: false };

function at(m: number) {
  const s = new PacedSession('NEON');
  s.reset('practice', 2);
  s.distance = m;
  s.neon!.checkpoint = 'B';
  s.bike.place(s.course.startS + m, 0, 20);
  return s;
}

describe('Neon Hub spiral', () => {
  it('crosses in plan, gains height for a banked right and reverses camber into the downhill left', () => {
    const c = at(B).course, i = c.startS + lower, j = c.startS + upper;
    expect(Math.hypot(c.x[i] - c.x[j], c.z[i] - c.z[j])).toBeLessThan(.2);
    expect(c.tx[i] * c.tx[j] + c.tz[i] * c.tz[j]).toBeLessThan(.65);
    expect(c.y[j] - c.y[i]).toBeGreaterThan(14);
    const centre = c.startS + crest;
    expect(c.y[centre]).toBe(18);
    expect(c.y[c.startS + B]).toBe(0);
    expect(c.y[c.startS + D]).toBe(6);
    let sweep = 0;
    for (let k = i; k < j; k++) {
      sweep += c.k[k];
      if (k < centre) expect(c.y[k + 1]).toBeGreaterThan(c.y[k]);
    }
    expect(sweep * 180 / Math.PI).toBeGreaterThan(295);
    for (const m of [1756, D - 50]) {
      const k = c.startS + m;
      expect(Math.sign(c.k[k])).toBe(m < crest ? 1 : -1);
      expect((c.surface(k, 6) - c.surface(k, -6)) * Math.sign(c.k[k])).toBeLessThan(-1);
    }
  });

  it('selects the correct contact plane across both lanes, irrespective of visit order', () => {
    const s = at(lower), c = s.course;
    for (const m of [upper, lower, upper]) {
      for (const d of [-5.7, 0, 5.7]) {
        s.bike.place(c.startS + m, d);
        const { x, z, y } = s.bike;
        const deck = c.surface(c.startS + m, d);
        expect(s.terrain.height(x, z)).toBeCloseTo(deck, 2);
        expect(y - deck).toBeCloseTo(.62, 1);
        const n = { x: 0, y: 0, z: 0 };
        s.terrain.normal(x, z, n);
        expect(n.y).toBeGreaterThan(.98);
        expect(Math.sign(n.z)).toBe(m === lower ? 1 : -1);
      }
    }
  });

  it('can ride B to D on manual keys without a reset or a jump between decks', () => {
    const s = at(B), b = s.bike;
    s.assist = false;
    let left = false, right = false;
    for (let i = 0; i < 320 && s.distance < D && !s.fall.active; i++) {
      const p = s.course.pointAt(b.proj.s + 10, 0, { x: 0, z: 0 });
      const turn = Math.sin(b.yaw - Math.atan2(b.x - p.x, b.z - p.z));
      const speed = s.distance < lower - 5 || s.distance >= crest + 8 ? 21 : 16;
      const input = { ...gas, gas: b.speed < speed, brake: b.speed > speed + 1.2, left: turn < -.06, right: turn > .06 };
      left ||= input.left && s.distance > upper;
      right ||= input.right && s.distance > lower && s.distance < crest;
      const before = s.distance;
      for (let j = 0; j < .1 / STEP; j++) s.step(input);
      expect(s.distance - before).toBeGreaterThan(0);
      expect(s.distance - before).toBeLessThan(3);
    }
    expect([right, left]).toEqual([true, true]);
    expect(s.distance).toBeGreaterThanOrEqual(D);
    expect(s.fall.active).toBe(false);
    expect(s.recoveries).toBe(0);
  });

  it('restarts at B after the upper crossing and takes the lower lane on the next approach', () => {
    const s = at(upper);
    s.recover();
    expect(s.distance).toBe(B - 4);
    for (let i = 0; i < 35 / STEP && s.distance < D && !s.fall.active; i++) {
      s.step(gas);
      if (Math.abs(s.distance - lower) < 1) expect(s.bike.y).toBeLessThan(3);
      if (Math.abs(s.distance - upper) < 1) expect(s.bike.y).toBeGreaterThan(16);
    }
    expect(s.distance).toBeGreaterThanOrEqual(D);
    expect(s.recoveries).toBe(1);
    expect(s.neon!.checkpoint).toBe('B');
  });
});
