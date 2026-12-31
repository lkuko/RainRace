import { describe, expect, it } from 'vitest';
import { getRoute } from '../src/data/routes';
import { Session } from '../src/race/session';
import { COAST_GRAVEL, onGravel } from '../src/world/gravel';
import { poolsFor } from '../src/world/wet';

describe('local seawall scree bands', () => {
  it('starts early, stays clear of puddles, and preserves rideable lines on both sides', () => {
    const route = getRoute('COAST');
    expect(COAST_GRAVEL[0].start).toBeLessThanOrEqual(150);
    expect(COAST_GRAVEL.every((band) => band.start < band.end && band.radius > 0)).toBe(true);
    for (const [index, band] of COAST_GRAVEL.entries()) {
      const label = 'scree band ' + index;
      expect(Math.abs(band.d) + band.radius, label).toBeLessThan(route.def.hw - 0.25);
      expect(onGravel((band.start + band.end) / 2, band.d), label).toBe(true);
      expect(onGravel((band.start + band.end) / 2, band.d - band.radius - 0.25), label).toBe(false);
      expect(onGravel((band.start + band.end) / 2, band.d + band.radius + 0.25), label).toBe(false);
      for (const pool of poolsFor('COAST')) {
        expect(
          band.end < pool.s - pool.rs || band.start > pool.s + pool.rs,
          label + ' overlaps a puddle at ' + pool.s + ' m',
        ).toBe(true);
      }
    }
    expect(COAST_GRAVEL.every((band, i) => i === 0 || band.start > COAST_GRAVEL[i - 1].end)).toBe(true);
  });

  it('changes the sampled tyre surface and produces a measurable speed penalty on the band', () => {
    const session = new Session('COAST');
    const { bike, course, terrain } = session;
    const band = COAST_GRAVEL[0];
    const mid = (band.start + band.end) / 2;
    const centre = course.pointAt(course.startS + mid, band.d, { x: 0, z: 0 });
    const outside = course.pointAt(course.startS + mid, band.d + band.radius + 0.4, { x: 0, z: 0 });
    const projectedCentre = { s: 0, d: 0, i: 0 };
    const projectedOutside = { s: 0, d: 0, i: 0 };
    course.project(centre.x, centre.z, -1, projectedCentre);
    course.project(outside.x, outside.z, -1, projectedOutside);
    expect(terrain.surfaceAt(projectedCentre, 0)).toBe('SCREE');
    expect(terrain.surfaceAt(projectedOutside, 0)).toBe('GRAVEL');

    function speedAfterCrossing(lateral: number) {
      bike.place(course.startS + band.start - 5, lateral, 22);
      bike.environmentTime = 0;
      const startSpeed = bike.speed;
      let screeTicks = 0;
      const control = {
        throttle: 1,
        brake: 0,
        steer: 0,
        lean: 0,
        preload: false,
        trick: null,
        flow: false,
        tech: false,
        kick: false,
        shift: 0,
      } as const;
      for (let tick = 0; tick < 240 && bike.proj.s - course.startS < band.end + 5; tick++) {
        bike.step(1 / 120, control);
        if (bike.surface === 'SCREE') screeTicks++;
      }
      return { speedLoss: startSpeed - bike.speed, screeTicks };
    }

    const onBand = speedAfterCrossing(band.d);
    const dryLine = speedAfterCrossing(band.d + band.radius + 0.4);
    expect(onBand.screeTicks).toBeGreaterThan(30);
    expect(dryLine.screeTicks).toBe(0);
    expect(onBand.speedLoss).toBeGreaterThan(dryLine.speedLoss + 0.8);
  });
});
