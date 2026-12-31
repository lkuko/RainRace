import { describe, expect, it } from 'vitest';
import { Session, STEP } from '../src/race/session';
import { NEON, waveBends, waveGates } from '../src/world/neon';

describe('Neon Hub wave bends', () => {
  const session = new Session('NEON');
  const c = session.course;
  const height = (m: number, d = 0) => c.surface(c.startS + m, d);

  it('preserves the sprint and interchange joins when resampling the lap', () => {
    expect(c.finishS - c.startS).toBe(NEON.total);
    for (const [m, x, z] of [[132, 131.999, -.0223], [400, -4.1514, -70.6904], [1020, -45.6518, -178.229]]) {
      expect(c.x[c.startS + m]).toBeCloseTo(x, 3);
      expect(c.z[c.startS + m]).toBeCloseTo(z, 3);
      expect([height(m, -6), height(m, 6)]).toEqual([0, 0]);
    }
    for (const road of Object.values(session.neon!.roads)) {
      if (road !== c) expect(road.def.crossfall).toBeUndefined();
    }
  });

  it('turns toward each green lane and climbs into a blind left after the third gate', () => {
    expect(waveGates.map(g => 'side' in g && g.side)).toEqual([1, -1, 1]);
    expect(waveGates.map(g => Math.sign(c.k[c.startS + g.m]))).toEqual([1, -1, 1]);
    for (const [m, direction] of [[610, 1], [659, -1], [714, 1], [770, -1]]) {
      expect(c.k[c.startS + m] * direction).toBeGreaterThan(.015);
    }
    expect(height(waveBends.climb)).toBe(0);
    expect(height(waveBends.crest)).toBe(12);
    expect(height(waveBends.descentEnd)).toBe(0);
    for (let m = waveBends.climb; m < waveBends.descentEnd; m++) {
      const rise = height(m + 1) - height(m);
      expect(m < waveBends.crest ? rise : -rise).toBeGreaterThan(0);
      expect(Math.abs(rise)).toBeLessThan(.2);
    }
  });

  it('slopes outward on the right hairpin and inward on the descending left', () => {
    for (const [m, turn, slope] of [[500, 1, .12], [800, -1, .08]]) {
      const i = c.startS + m;
      expect(Math.sign(c.k[i])).toBe(turn);
      expect(height(m, 6) - height(m, -6)).toBeCloseTo(12 * slope);
      const normal = { x: 0, y: 0, z: 0 };
      session.terrain.normal(c.x[i], c.z[i], normal);
      const lateral = -normal.x * c.tz[i] + normal.z * c.tx[i];
      expect(lateral / normal.y).toBeCloseTo(-slope, 2);
    }
  });

  it.each([false, true])('can ride the sector and link three gates with rider input, assist=%s', assist => {
    const s = new Session('NEON'), b = s.bike;
    s.reset('practice', 1);
    s.assist = assist;
    // Aim ten metres ahead and update the keys every tenth of a second.
    // The bike starts on the grid and must reach all three lanes on its own.
    for (let i = 0; i < 600 && !s.finished && !s.fall.active; i++) {
      const next = waveGates.find(g => s.distance >= g.m - 34 && s.distance < g.m - 2);
      const lane = next && 'side' in next ? next.side * 3 : 0;
      const aim = c.pointAt(b.proj.s + 10, lane, { x: 0, z: 0 });
      const turn = Math.sin(b.yaw - Math.atan2(b.x - aim.x, b.z - aim.z));
      const input = { left: turn < -.044, right: turn > .044, gas: b.speed < 16, brake: b.speed > 17.2, rear: false };
      for (let tick = 0; tick < .1 / STEP && !s.finished && !s.fall.active; tick++) s.step(input);
    }
    expect(s.finished).toBe(true);
    expect(s.penalty).toBe(0);
    expect([...s.neon!.precision.passes.values()].map(p => p.clean)).toEqual([true, true, true]);
  });

  it.each([[472, 1], [770, -1]])('rewards a slower manual entry at %i m without a gate penalty', (from, turn) => {
    function ride(speed: number) {
      const s = new Session('NEON');
      s.reset('practice', 1);
      s.assist = false;
      s.bike.place(s.course.startS + from, 0, speed);
      s.distance = from;
      const input = { gas: true, brake: false, rear: false, left: turn < 0, right: turn > 0 };
      for (let tick = 0; tick < 5 / STEP && s.distance < from + 55 && !s.fall.active; tick++) s.step(input);
      expect(s.neon!.precision.passes.size).toBe(0);
      return s;
    }
    const slow = ride(14), fast = ride(26);
    expect(slow.distance).toBeGreaterThanOrEqual(from + 55);
    expect(slow.fall.active).toBe(false);
    expect(fast.fall.active).toBe(true);
    expect(fast.fall.cause).toBe('edge');
    expect(Math.sign(fast.bike.proj.d)).toBe(-turn);
  });
});
