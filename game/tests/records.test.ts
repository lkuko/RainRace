import { describe, expect, it } from 'vitest';
import { BestTimes, compareRun, keyFor, scoreRun } from '../src/race/records';

function fixture() {
  const data = new Map<string, string>();
  const open = () =>
    new BestTimes(
      (k) => data.get(k) ?? null,
      (k, v) => {
        data.set(k, v);
        return true;
      },
    );
  return { data, open, table: open() };
}
const first = { total: 8100, splits: [2000, 2800, 3300] };

describe('local records', () => {
  it.each(['sprint', 'full', 'race'] as const)('preserves %s scores and ghosts from before the handling changes', mode => {
    const { data, table } = fixture();
    for (const id of ['COAST', 'PINE', 'QUARRY', 'NEON'] as const) for (const assist of [true, false]) {
      table.route = id;
      const key = keyFor(mode, assist, id);
      expect(key).toContain('-bike-v2-');
      const old = key.replace('-bike-v2', mode === 'sprint' ? '' : '-bike-v1');
      const score = mode === 'sprint' ? { total: 2080, splits: [2080] } : first;
      const prior = mode === 'sprint' ? '19.25' : JSON.stringify({ ...first, track: key.split('-bike-')[0],
        physics: 'bike-v1', assist, aiCount: mode === 'race' ? table.aiCount : undefined });
      data.set(old, prior);
      const replay = old + (id === 'NEON' ? '-ghost-v4' : '-ghost-v1');
      if (mode !== 'race') data.set(replay, 'old ride');
      expect(table.submit(mode, assist, score).prior).toBeNull();
      expect(table.get(mode, assist)).toEqual(score);
      expect(data.get(old)).toBe(prior);
      if (mode !== 'race') expect(data.get(replay)).toBe('old ride');
    }
  });
  it.each([
    ['sprint', 'neon-400-v2'],
    ['full', 'neon-2960-v11'], ['race', 'neon-2960-v11'],
    ['full', 'neon-2960-v10'], ['race', 'neon-2960-v10'],
    ['full', 'neon-2720-v9'], ['race', 'neon-2720-v9'],
    ['full', 'neon-2720-v8'], ['race', 'neon-2720-v8'],
    ['full', 'neon-2720-v7'], ['race', 'neon-2720-v7'],
    ['full', 'neon-2720-v6'], ['race', 'neon-2720-v6'],
    ['full', 'neon-2720-v4'], ['full', 'neon-2720-v5'],
    ['race', 'neon-2720-v4'], ['race', 'neon-2720-v5'],
  ] as const)('keeps NEON %s records separate from %s', (mode, priorTrack) => {
    const { data, table, open } = fixture();
    table.route = 'NEON';
    const sprint = mode === 'sprint';
    const track = sprint ? 'neon-400-v4' : 'neon-2960-v12';
    const score = sprint ? { total: 2080, splits: [2080] } : first;
    for (const assist of [true, false]) {
      const key = keyFor(mode, assist, 'NEON');
      expect(key).toContain(track + '-');
      const old = key.replace(track, priorTrack).replace('-bike-v2', sprint ? '' : '-bike-v1');
      const legacy = sprint ? '19.25' : JSON.stringify({ ...first, track: priorTrack,
        physics: 'bike-v1', assist, aiCount: mode === 'race' ? table.aiCount : undefined });
      data.set(old, legacy);
      if (!sprint) {
        // A copied record must still match the track embedded in the score.
        data.set(key, JSON.stringify({ ...JSON.parse(legacy), physics: 'bike-v2' }));
        expect(table.get(mode, assist)).toBeNull();
        data.delete(key);
      }
      expect(table.submit(mode, assist, score).prior).toBeNull();
      const reloaded = open();
      reloaded.route = 'NEON';
      expect(reloaded.get(mode, assist)).toEqual(score);
      expect(data.get(old)).toBe(legacy);
      if (!sprint) expect(JSON.parse(data.get(key)!).track).toBe(track);
    }
  });
  it.each(['sprint', 'full', 'race'] as const)('preserves v2 quarry %s results and ghosts after the reroute', mode => {
    const { data, table } = fixture();
    table.route = 'QUARRY';
    const key = keyFor(mode, true, 'QUARRY');
    expect(key).toContain(mode === 'sprint' ? 'quarry-400-v3-' : 'quarry-1800-v3-');
    const old = key.replace('-v3-', '-v2-').replace('-bike-v2', mode === 'sprint' ? '' : '-bike-v1');
    const legacy = mode === 'sprint' ? '19.25' : JSON.stringify({ ...first, track: 'quarry-1800-v2',
      physics: 'bike-v1', assist: true, aiCount: mode === 'race' ? table.aiCount : undefined });
    data.set(old, legacy);
    data.set(old + '-ghost-v1', 'old ride');
    expect(table.get(mode, true)).toBeNull();
    const score = mode === 'sprint' ? { total: 2080, splits: [2080] } : first;
    expect(table.submit(mode, true, score).prior).toBeNull();
    expect(table.get(mode, true)).toEqual(score);
    expect(data.get(old)).toBe(legacy);
    expect(data.get(old + '-ghost-v1')).toBe('old ride');
    if (mode !== 'sprint') expect(JSON.parse(data.get(key)!).track).toBe('quarry-1800-v3');
  });
  it('keeps pre-boost race records intact and separate even with an empty grid', () => {
    const { table, data } = fixture();
    for (const n of [0, 4]) {
      table.aiCount = n;
      const key = keyFor('race', true, 'COAST', n);
      expect(key).toContain('-race-v3-ai' + n);
      table.submit('race', true, first);
      const old = key.replace('-race-v3-', '-race-v2-');
      const saved = data.get(key)!;
      data.set(old, saved);
      data.delete(key);
      expect(table.get('race', true)).toBeNull();
      expect(table.submit('race', true, first).prior).toBeNull();
      expect(data.get(old)).toBe(saved);
    }
  });
  it('separates collision races by opponent count and preserves the old non-contact record', () => {
    const { table, open, data } = fixture();
    const legacyKey = 'coast-1800-v1-bike-v1-race-v1-assisted';
    const legacy = JSON.stringify({ ...first, track: 'coast-1800-v1', physics: 'bike-v1', assist: true });
    data.set(legacyKey, legacy);
    expect(table.aiCount).toBe(3);
    expect(table.get('race', true)).toBeNull();
    const scores = Array.from({ length: 5 }, (_, n) => ({ total: 8100 + n, splits: [2000 + n, 2800, 3300] }));
    for (const [n, score] of scores.entries()) {
      table.aiCount = n;
      expect(table.submit('race', true, score).prior).toBeNull();
    }
    expect(data.get(legacyKey)).toBe(legacy);
    expect(data.size).toBe(6);
    const saved = open();
    expect(saved.get('race', true)).toEqual(scores[3]);
    for (const [n, score] of scores.entries()) {
      saved.aiCount = n;
      expect(saved.get('race', true)).toEqual(score);
      expect(keyFor('full', true, 'COAST', n)).toBe('coast-1800-v2-bike-v2-assisted');
      expect(keyFor('sprint', false, 'COAST', n)).toBe('coast-400-v2-bike-v2-manual');
    }
  });
  it('rejects invalid counts, mismatched race data and missing splits', () => {
    const { table, data } = fixture();
    for (const n of [-1, 5, 0.5, NaN]) {
      table.aiCount = n;
      expect(table.submit('race', true, first).best).toBeNull();
      expect(table.get('race', true)).toBeNull();
    }
    table.aiCount = 3;
    const splits = [4000, 4100];
    splits.length = 3;
    expect(table.submit('race', true, { total: 8100, splits }).best).toBeNull();
    expect(data.size).toBe(0);
    table.submit('race', true, first);
    const key = keyFor('race', true);
    const saved = JSON.parse(data.get(key)!);
    for (const overrides of [{ aiCount: 4 }, { aiCount: undefined }, { splits: [8100] }]) {
      data.set(key, JSON.stringify({ ...saved, ...overrides }));
      expect(table.get('race', true)).toBeNull();
    }
  });
  it('also keeps temporary race records separate when storage is blocked', () => {
    const table = new BestTimes(
      () => null,
      () => false,
    );
    table.aiCount = 0;
    expect(table.submit('race', false, first).temporary).toBe(true);
    table.aiCount = 4;
    expect(table.get('race', false)).toBeNull();
    table.aiCount = 0;
    expect(table.submit('race', false, first)).toEqual({ prior: first, best: first, temporary: true });
  });
  it('keeps the grid separate from time trials, manual runs and other courses after reload', () => {
    const { table, open } = fixture();
    table.submit('full', true, first);
    const race = { total: 8003, splits: [2010, 2700, 3293] };
    expect(table.submit('race', true, race).prior).toBeNull();
    const saved = open();
    expect(saved.get('race', true)).toEqual(race);
    expect(saved.get('full', true)).toEqual(first);
    expect(saved.get('race', false)).toBeNull();
    saved.route = 'QUARRY';
    expect(saved.get('race', true)).toBeNull();
  });
  it('can pair a tied run with its own splits when the old best had no replay', () => {
    const { table, open } = fixture();
    table.submit('full', true, first);
    const tied = { total: first.total, splits: [2001, 2799, 3300] };
    expect(table.submit('full', true, tied).best).toEqual(first);
    expect(table.submit('full', true, tied, true).prior).toEqual(first);
    expect(open().get('full', true)).toEqual(tied);
    expect(table.submit('full', true, { total: 8200, splits: [2100, 2800, 3300] }, true).best).toEqual(tied);
  });
  it('rounds at the gates, with no discrepancy between total and splits', () => {
    const result = scoreRun(
      [19.3251, 28.2295, 33.0112].map((time, index) => ({ time, index, exitSpeed: 0, penalty: 0 })),
    );
    expect(result).toEqual({ total: 8057, splits: [1933, 2822, 3302] });
    expect(compareRun(first, null)).toEqual({ worst: -1, delta: null, deltas: [null, null, null] });
  });
  it('compares with the single previous winning lap even when the next one is faster', () => {
    const { table, open } = fixture();
    table.submit('full', true, first);
    const next = { total: 8070, splits: [2020, 2850, 3200] };
    const { prior, best } = open().submit('full', true, next);
    expect(prior).toEqual(first);
    expect(best).toEqual(next);
    expect(compareRun(next, prior)).toEqual({ worst: 1, delta: -30, deltas: [20, 50, -100] });
    expect(open().submit('full', true, first).best).toEqual(next);
    expect(open().get('full', false)).toBeNull();
    expect(open().get('sprint', true)).toBeNull();
  });
  it('preserves the old sprint score and never saves a practice run', () => {
    const { table, data } = fixture();
    data.set('coast-400-assisted', '19.2358');
    expect(table.get('sprint', true)).toBeNull();
    data.set(keyFor('sprint', true), '19.2358');
    expect(table.get('sprint', true)?.total).toBe(1924);
    const sector = { total: 1870, splits: [1870] };
    table.submit('practice', true, sector);
    expect(table.get('practice', true)).toBeNull();
    expect(data.size).toBe(2);
    expect(table.submit('sprint', true, sector).prior?.total).toBe(1924);
    expect(data.get(keyFor('sprint', true))).toBe('18.7');
    expect(data.get('coast-400-assisted')).toBe('19.2358');
  });
  it('discards corrupt data, mixed versions, invalid times and incomplete laps', () => {
    const { table, data } = fixture();
    table.submit('full', true, first);
    const [[k, v]] = data;
    for (const overrides of [
      { physics: 'old' },
      { track: 'old' },
      { assist: false },
      { total: 90 },
      { splits: [8100] },
      { splits: [0, 0, 8100] },
      { splits: [-1, 1, 8100] },
      { total: null },
    ]) {
      data.set(k, JSON.stringify({ ...JSON.parse(v), ...overrides }));
      expect(table.get('full', true)).toBeNull();
    }
    data.set(k, '{');
    expect(table.get('full', true)).toBeNull();
    expect(table.submit('full', true, { total: 1, splits: [1] }).best).toBeNull();
    expect(table.submit('full', true, first).best).toEqual(first);
  });
  it('survives disabled storage and retains session bests', () => {
    const fail = () => {
      throw new Error('disabled');
    };
    const table = new BestTimes(fail, fail);
    expect(table.submit('full', true, first).temporary).toBe(true);
    expect(table.get('full', true)).toEqual(first);
    expect(table.get('full', false)).toBeNull();
  });
});
