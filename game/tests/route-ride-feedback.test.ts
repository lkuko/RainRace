import { describe, expect, it } from 'vitest';
import { getRoute } from '../src/data/routes';
import { Course } from '../src/world/course';
import { buildTerrain } from '../src/world/terrain';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { hitsRock } from '../src/race/contact';
import { Pack } from '../src/race/pack';
import { sampleRouteEffects } from '../src/race/route-effects';
import { Bike, idle, STOCK } from '../src/sim/bike';
import { LineJudge, RideStyle, roadSections } from '../src/race/ride-feedback';

describe('route features reach the riding surface and bike physics', () => {
  it('keeps the quarry washouts in the road and the solid rocks above it', () => {
    const course = new Course(getRoute('QUARRY').def);
    const dips = course.def.features.filter((feature) => feature.type === 'dip');
    const rocks = course.def.features.filter((feature) => feature.type === 'rock');

    expect(dips).toHaveLength(3);
    expect(rocks).toHaveLength(5);
    for (const pit of dips) {
      if (pit.type !== 'dip') continue;
      const middle = pit.s + pit.len / 2;
      const baseline = course.sample(course.y, middle);
      expect(baseline - course.surface(middle, 0)).toBeGreaterThan(0.29);
      expect(course.kind[Math.round(middle)]).toBe('SAND');
    }
    for (const rock of rocks) {
      if (rock.type !== 'rock') continue;
      const baseline = course.sample(course.y, rock.s);
      expect(rock.h).toBeGreaterThan(1.3);
      expect(course.surface(rock.s, rock.d) - baseline).toBeLessThan(0.25);
    }
  });

  it('compresses both springs and costs exit speed through each sandy washout at full throttle', () => {
    const { course, bike } = new Session('QUARRY');
    const { def } = course;
    // Keep the same grade, turns and weather on the approach and exit.
    const level = new Course({
      ...def,
      features: def.features.filter((f) => f.type !== 'dip'),
      zones: def.zones.filter((zone) => zone.kind !== 'SAND'),
    });
    const baseline = new Bike({ ...STOCK }, level, buildTerrain(level));
    const control = { ...idle(), throttle: 1 };
    const cross = (rider: Bike, start: number, exit: number) => {
      rider.place(start, 0, 18);
      rider.environmentTime = 0;
      let front = 0, rear = 0;
      for (let i = 0; i < 3 / STEP && rider.proj.s < exit; i++) {
        rider.step(STEP, control);
        front = Math.max(front, rider.cF);
        rear = Math.max(rear, rider.cR);
      }
      expect(rider.proj.s).toBeGreaterThanOrEqual(exit);
      return { front, rear, speed: rider.speed };
    };

    for (const pit of def.features) {
      if (pit.type !== 'dip') continue;
      const start = pit.s - 4, exit = pit.s + pit.len + 4;
      const rough = cross(bike, start, exit);
      const smooth = cross(baseline, start, exit);
      expect(rough.front).toBeGreaterThan(smooth.front + 0.035);
      expect(rough.rear).toBeGreaterThan(smooth.rear + 0.03);
      expect(rough.speed).toBeLessThan(smooth.speed - 0.6);
    }
  });

  it('loses more speed coasting through a dust front on the same quarry straight', () => {
    const { bike, course } = new Session('QUARRY');
    const control = idle();
    const coast = (time: number) => {
      bike.place(course.startS, 0, 18);
      bike.environmentTime = time;
      let dust = 0;
      const ticks = Math.round(1.5 / STEP);
      for (let i = 0; i < ticks; i++) {
        bike.step(STEP, control);
        dust += sampleRouteEffects('QUARRY', bike.proj.s - course.startS, bike.environmentTime).dust;
      }
      return { dust: dust / ticks, speed: bike.speed };
    };
    const dusty = coast(0);
    const clear = coast(40);
    expect(dusty.dust).toBeGreaterThan(clear.dust + 0.35);
    expect(dusty.speed).toBeLessThan(clear.speed - 0.45);
  });

  it('makes opposite seawall gusts produce opposite lateral bike drift', () => {
    const session = new Session('COAST');
    const bike = session.bike;
    const distance = 40;
    const times = Array.from({ length: 241 }, (_, i) => i * 0.25);
    const strongest = times.reduce((best, time) =>
      sampleRouteEffects('COAST', distance, time).crosswind > sampleRouteEffects('COAST', distance, best).crosswind ? time : best,
    );
    const weakest = times.reduce((best, time) =>
      sampleRouteEffects('COAST', distance, time).crosswind < sampleRouteEffects('COAST', distance, best).crosswind ? time : best,
    );
    const control = { ...idle(), throttle: 1 };
    const drift = (time: number) => {
      bike.place(session.course.startS + distance, 0, 18);
      bike.environmentTime = time;
      for (let i = 0; i < 180; i++) bike.step(1 / 120, control);
      return bike.proj.d;
    };

    const withRightGust = drift(strongest);
    const withLeftGust = drift(weakest);
    expect(withRightGust).toBeGreaterThan(withLeftGust + 0.12);
  });

  it('makes stronger seawall headwinds reduce speed under the same throttle', () => {
    const session = new Session('COAST');
    const bike = session.bike;
    const distance = 40;
    const times = Array.from({ length: 241 }, (_, i) => i * 0.25);
    const strongest = times.reduce((best, time) =>
      sampleRouteEffects('COAST', distance, time).headwind > sampleRouteEffects('COAST', distance, best).headwind ? time : best,
    );
    const weakest = times.reduce((best, time) =>
      sampleRouteEffects('COAST', distance, time).headwind < sampleRouteEffects('COAST', distance, best).headwind ? time : best,
    );
    const control = { ...idle(), throttle: 1 };
    const speed = (time: number) => {
      bike.place(session.course.startS + distance, 0, 18);
      bike.environmentTime = time;
      for (let i = 0; i < 240; i++) bike.step(1 / 120, control);
      return bike.speed;
    };

    expect(speed(strongest)).toBeLessThan(speed(weakest) - 0.35);
  });

  it('matches the tilted rock at the bend to its warning and physical clearance', () => {
    const { course, bike } = new Session('QUARRY');
    const rock = course.rocks[0];
    const marker = roadSections(course.def, course.startS).find(f => f.type === 'rock')!;
    expect(marker.radius).toBeGreaterThan(rock.width);
    expect(marker.end - marker.start).toBeLessThan(rock.len);
    expect((marker.start + marker.end) / 2).toBeCloseTo(rock.s - course.startS);
    // Face the same way as the block and skim its flank. A fixed ball or an
    // unrotated road-space box gives the wrong answer beside the cut face.
    bike.place(rock.s, rock.d, 8);
    bike.yaw = rock.yaw;
    for (const side of [-1, 1]) {
      for (const gap of [.28, .38, .52]) {
        const dx = side * (rock.width + gap);
        bike.x = rock.x + Math.cos(rock.yaw) * dx;
        bike.z = rock.z - Math.sin(rock.yaw) * dx;
        expect(hitsRock(bike)).toBe(gap < .33);
      }
    }
  });

  it('knocks a rider down at the face of each quarry rock, including at low speed', () => {
    const session = new Session('QUARRY');
    const { bike, course } = session;
    session.assist = false;
    const gas = { gas: true, brake: false, rear: false, left: false, right: false };
    for (const rock of course.rocks) {
      for (const speed of [4, 25]) {
        session.reset();
        bike.place(rock.s - 5, rock.d, speed);
        for (let i = 0; i < 1 / STEP && !session.fall.active; i++) session.step(gas);
        expect(session.fall).toMatchObject({ active: true, cause: 'rock' });
        expect(bike.proj.s).toBeLessThan(rock.s - rock.len / 2);
        expect(session.style.currentCombo(session.time)).toBe(0);
      }
      bike.place(rock.s, 0, 18);
      expect(hitsRock(bike)).toBe(false);
      bike.place(rock.s, rock.d, 18);
      bike.y += rock.h + 0.5;
      expect(hitsRock(bike)).toBe(false);
    }
  });

  it('lets the reference rider hit the first rock and recover on a clear line', () => {
    const s = new PacedSession('QUARRY');
    s.reset('sprint');
    const go = { gas: true, brake: false, left: false, right: false, rear: false };
    for (let i = 0; i < 12 / STEP && !s.fall.active; i++) s.step({ ...go, right: s.distance >= 130 });
    expect(s.fall).toMatchObject({ active: true, cause: 'rock' });
    expect(s.distance).toBeGreaterThan(160);
    expect(s.distance).toBeLessThan(164);
    for (let i = 0; i < 15 / STEP && s.distance < 190; i++) s.step(go);
    expect(s.distance).toBeGreaterThanOrEqual(190);
    expect(s.recoveries).toBe(1);
    expect(s.penalty).toBe(3);
  });

  it('applies the same solid obstacle to AI and leaves a safe line after recovery', () => {
    const s = new Session('QUARRY');
    s.reset('race');
    const pack = new Pack(s, 2);
    const rider = pack.riders[1];
    const rock = s.course.rocks[0];
    rider.bike.place(rock.s - 3, rock.d, 22);
    for (let i = 0; i < 1 / STEP && !rider.fall.active; i++) pack.step();
    expect(rider.fall).toMatchObject({ active: true, cause: 'rock' });
    for (let i = 0; i < 8 / STEP && rider.distance < 180; i++) pack.step();
    expect(rider.recoveries).toBe(1);
    expect(rider.distance).toBeGreaterThanOrEqual(180);
  });

  it('scores a sustained bypass but never gives the rock-line pass to a rider who struck it', () => {
    const session = new Session('QUARRY');
    const rock = session.course.def.features.find((feature) => feature.type === 'rock');
    expect(rock?.type).toBe('rock');
    if (rock?.type !== 'rock') return;
    const ride = (lateral: number) => {
      const bike = new Bike({ ...STOCK }, session.course, session.terrain);
      bike.place(rock.s - 7, lateral, 15);
      const style = new RideStyle();
      const lines = new LineJudge(roadSections(session.route.def, session.course.startS));
      const control = { ...idle(), throttle: 1 };
      let prior = rock.s - session.course.startS - 7;
      let passedCleanly = false;
      for (let tick = 0; tick < 160; tick++) {
        bike.events.length = 0;
        bike.environmentTime = tick * STEP;
        bike.step(STEP, control);
        session.course.project(bike.x, bike.z, bike.proj.i, bike.proj, 3);
        const next = bike.proj.s - session.course.startS;
        style.update(bike.events, tick * STEP);
        if (bike.events.some((event) => event.type === 'bump' || (event.type === 'land' && event.grade === 'rough')))
          lines.interrupt();
        else lines.step(bike, prior, next, 0, tick * STEP, style);
        if (style.flash.startsWith('绕过巨岩')) passedCleanly = true;
        prior = next;
        if (next > rock.s - session.course.startS + rock.len / 2 + 2) break;
      }
      return { score: style.score, passedCleanly };
    };

    expect(ride(0).passedCleanly).toBe(true);
    expect(ride(rock.d).passedCleanly).toBe(false);
  });
});
