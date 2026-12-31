import { describe, expect, it } from 'vitest';
import { Session, STEP } from '../src/race/session';
import { COM_H, G, idle, type BikeEvent } from '../src/sim/bike';
import { featureLength } from '../src/world/course';

const gas = { gas: true, brake: false, rear: false, left: false, right: false };

describe('quarry crests', () => {
  it.each([0, 2])('launches at speed and lands cleanly from a standing start in sector %i', (sector) => {
    const session = new Session('QUARRY');
    session.reset('practice', sector);
    const { bike, terrain } = session;
    const events: BikeEvent[] = [];
    let clearance = 0;
    for (let tick = 0; tick < 10 / STEP && session.distance < session.startM + 95; tick++) {
      const wasFlying = !bike.grounded;
      const vy = bike.vy;
      session.step(gas);
      events.push(...bike.events);
      if (!bike.grounded) {
        if (wasFlying) expect(bike.vy).toBeCloseTo(vy - G * STEP, 6);
        clearance = Math.max(clearance, bike.y - COM_H - terrain.height(bike.x, bike.z));
      }
    }
    const launches = events.filter(e => e.type === 'takeoff');
    const landings = events.filter(e => e.type === 'land');
    expect(launches).toHaveLength(1);
    expect(launches[0].vy).toBeGreaterThan(0);
    expect(clearance).toBeGreaterThan(0.4);
    expect(landings).toHaveLength(1);
    expect(landings[0].air).toBeGreaterThan(0.4);
    expect(landings[0].dist).toBeGreaterThan(8);
    expect(landings[0].grade).not.toBe('rough');
    expect(bike.gF && bike.gR).toBe(true);
    expect(session.recoveries).toBe(0);
    expect(session.fall.active).toBe(false);
  });

  it('stays grounded on the same slopes at low speed and on the fast flat approach', () => {
    const { bike, course } = new Session('QUARRY');
    const ride = (start: number, end: number, speed: number, throttle: number) => {
      bike.place(start, 0, speed);
      const controls = { ...idle(), throttle };
      let air = 0;
      for (let tick = 0; tick < 6 / STEP && bike.proj.s < end; tick++) {
        bike.step(STEP, controls);
        air = Math.max(air, bike.air);
      }
      expect(bike.proj.s).toBeGreaterThanOrEqual(end);
      expect(air).toBe(0);
    };
    ride(course.startS, course.startS + 40, 23, 1);
    for (const f of course.def.features) {
      if (f.type === 'table') ride(f.s - 3, f.s + featureLength(f) + 2, 8, 0.22);
    }
  });
});
