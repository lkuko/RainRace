import { describe, it, expect } from 'vitest';
import { PacedSession } from './paced-session';
import { CLASSIC_ROUTES, ROUTES } from '../src/data/routes';
import { poolsFor } from '../src/world/wet';
import { GhostBook, GhostRecorder } from '../src/race/ghost';
import { BestTimes, scoreRun } from '../src/race/records';

const go = { gas: true, brake: false, left: false, right: false, rear: false };
describe.each(CLASSIC_ROUTES)('$def.name', ({ def, sectors }) => {
  it('can finish with full throttle, without ever resetting', () => {
    const s = new PacedSession(def.id);
    const recorder = new GhostRecorder();
    recorder.capture(s);
    let max = 0;
    const wet = new Set<number>();
    for (let i = 0; i < 120 * 130 && !s.finished; i++) {
      s.step(go);
      recorder.capture(s);
      if (s.wet) wet.add(s.sector);
      max = Math.max(max, Math.abs(s.bike.proj.d));
    }
    expect(s.endM).toBe(1800);
    expect(s.finished).toBe(true);
    expect(s.results.map((r) => r.index)).toEqual([0, 1, 2]);
    expect(scoreRun(s.results).total).toBe(Math.round(100 * s.time));
    expect(s.recoveries).toBe(0);
    const storage = new Map<string, string>();
    const read = (k: string) => storage.get(k) ?? null;
    const write = (k: string, v: string) => {
      storage.set(k, v);
      return true;
    };
    const bests = new BestTimes(read, write, def.id);
    const book = new GhostBook(read, write, def.id);
    const score = scoreRun(s.results);
    bests.submit('full', true, score);
    expect(book.save('full', true, score, score, recorder.finish(), false)).toBe('saved');
    for (const r of ROUTES) {
      bests.route = book.route = r.def.id;
      const same = r.def.id === def.id;
      expect(bests.get('full', true)).toEqual(same ? score : null);
      expect(!!book.load('full', true, score)).toBe(same);
    }
    expect(max).toBeLessThan(s.course.hw - 0.25);
    expect(wet.size).toBe(3);
    for (const [i, sec] of sectors.entries()) {
      s.reset('practice', i);
      expect(s.startM).toBe(sec.start);
      for (let j = 0; j < 120 * 60 && !s.finished; j++) s.step(go);
      expect(s.finished).toBe(true);
      expect(s.distance).toBe(sec.end);
      expect(s.split).toBeGreaterThan(0);
      expect(s.recoveries).toBe(0);
    }
    s.reset('sprint');
    for (let j = 0; j < 120 * 35 && !s.finished; j++) s.step(go);
    expect(s.time).toBeGreaterThan(10);
    expect(s.distance).toBe(400);
    expect(s.recoveries).toBe(0);
  });
  it('has ordered pools inside its own road', () => {
    let last = 0;
    for (const p of poolsFor(def.id)) {
      expect(p.s).toBeGreaterThan(last);
      last = p.s;
      expect(Math.abs(p.d) + p.rd).toBeLessThan(6);
    }
  });
});
