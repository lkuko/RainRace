import { describe, expect, it } from 'vitest';
import { sampleRouteEffects } from '../src/race/route-effects';
import { poolsFor, WATER } from '../src/world/wet';

describe('route-specific environmental effects', () => {
  it('returns repeatable, bounded values for the same race position and time', () => {
    for (const id of ['COAST', 'PINE', 'QUARRY'] as const) {
      for (const distance of [0, 137, 818, 1492, 1800]) {
        for (const elapsed of [0, 8.25, 43.5]) {
          const first = sampleRouteEffects(id, distance, elapsed);
          const second = sampleRouteEffects(id, distance, elapsed);
          expect(second).toEqual(first);
          expect(first.headwind).toBeGreaterThanOrEqual(0);
          expect(first.headwind).toBeLessThanOrEqual(1);
          expect(first.crosswind).toBeGreaterThanOrEqual(-1);
          expect(first.crosswind).toBeLessThanOrEqual(1);
          expect(first.dust).toBeGreaterThanOrEqual(0);
          expect(first.dust).toBeLessThanOrEqual(1);
          expect(Object.values(first).every(Number.isFinite)).toBe(true);
        }
      }
    }
  });

  it('keeps the seawall wind and quarry dust exclusive to their routes', () => {
    const coast = sampleRouteEffects('COAST', 760, 18);
    const pine = sampleRouteEffects('PINE', 760, 18);
    const quarry = sampleRouteEffects('QUARRY', 760, 18);

    expect(coast.headwind).toBeGreaterThan(0);
    expect(coast.dust).toBe(0);
    expect(pine).toEqual({ headwind: 0, crosswind: 0, dust: 0 });
    expect(quarry.headwind).toBe(0);
  });

  it('varies quarry dust across the course while retaining clear stretches', () => {
    const samples = Array.from({ length: 181 }, (_, i) => sampleRouteEffects('QUARRY', i * 10, i * 0.37));
    const dust = samples.map((effect) => effect.dust);

    expect(Math.max(...dust)).toBeGreaterThan(0.45);
    expect(Math.min(...dust)).toBeLessThan(0.12);
    expect(new Set(dust.map((value) => value.toFixed(3))).size).toBeGreaterThan(12);
    expect(samples.some((effect) => effect.crosswind > 0)).toBe(true);
  });

  it('leaves the forest wetter while thinning pools on the seawall and in the quarry', () => {
    const footprint = (pools: typeof WATER) => pools.reduce((area, pool) => area + pool.rs * pool.rd, 0);
    const seawall = poolsFor('COAST');
    const forest = poolsFor('PINE');
    const quarry = poolsFor('QUARRY');

    expect(seawall.length).toBeLessThan(WATER.length * 0.7);
    expect(footprint(seawall)).toBeLessThan(footprint(WATER) * 0.75);
    expect(footprint(quarry)).toBeLessThan(footprint(forest) * 0.85);
  });
});
