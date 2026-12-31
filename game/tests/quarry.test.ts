import { expect, it } from 'vitest';
import { getRoute } from '../src/data/routes';
import { Session } from '../src/race/session';
import { Course, featureLength } from '../src/world/course';
import { poolsFor } from '../src/world/wet';

it('puts most quarry pools in shallow depressions shared by the mesh and suspension', () => {
  const { course, terrain } = new Session('QUARRY');
  const pools = poolsFor('QUARRY');
  let hollows = 0;
  for (const pool of pools) {
    const s = course.startS + pool.s;
    const { x, z } = course.pointAt(s, pool.d, { x: 0, z: 0 });
    const road = course.surface(s, pool.d);
    const contact = terrain.height(x, z);
    // The wheel heightfield is resampled every half metre in world space.
    expect(Math.abs(contact - road)).toBeLessThan(0.02);
    if (Math.max(road, contact) < course.sample(course.y, s) - 0.02) hollows++;
  }
  expect(hollows).toBeGreaterThan(pools.length * 0.75);
});

it('varies the riding lines gently, with rougher shoulders and unchanged jump and washout profiles', () => {
  const course = new Course(getRoute('QUARRY').def);
  const wear = course.quarry!;
  let high = 0, low = 0, step = 0, laneVariation = 0, shoulderVariation = 0;
  for (let s = course.startS; s < course.finishS; s++) {
    laneVariation += Math.abs(wear(s, -2) - wear(s, 2));
    shoulderVariation += Math.abs(wear(s, -course.hw) - wear(s, course.hw));
    for (let d = -4; d <= 4; d += 0.5) {
      const h = wear(s, d);
      high = Math.max(high, h);
      low = Math.min(low, h);
      step = Math.max(step, Math.abs(h - wear(s + 1, d)));
    }
  }
  expect(high).toBeGreaterThan(0.03);
  expect(low).toBeLessThan(-0.03);
  expect(step).toBeLessThan(0.04);
  expect(laneVariation / (course.finishS - course.startS)).toBeGreaterThan(0.005);
  expect(shoulderVariation).toBeGreaterThan(1.5 * laneVariation);
  for (const feature of course.def.features) {
    if (feature.type === 'rock') continue;
    for (let s = feature.s; s <= feature.s + featureLength(feature); s++) {
      for (const d of [-3, 0, 3]) expect(Math.abs(wear(s, d))).toBe(0);
    }
  }
});
