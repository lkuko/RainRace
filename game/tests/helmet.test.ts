import { expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { Driver } from '../src/sim/driver';
import { CameraRig } from '../src/render/camera';
import { capture, POSE_N, POSE as P } from '../src/sim/pose';
import { RideLoad } from '../src/render/rider-motion';

it('loads the camera on acceleration, not on a held throttle, airborne wheelspin or braking', () => {
  const load = new RideLoad(), a = new Float32Array(POSE_N), b = new Float32Array(POSE_N);
  a[P.GR] = b[P.GR] = b[P.GF] = b[P.THR] = 1;
  a[P.VT] = b[P.VT] = 12;
  const ride = () => { for (let i = 0; i < 60; i++) load.tick(a, b); };
  ride();
  expect(load.drive).toBe(0);
  b[P.VT] += STEP * 7;
  ride();
  expect(load.drive).toBeGreaterThan(.98);
  const camera = new PerspectiveCamera();
  for (const chase of [false, true]) {
    const angles = [];
    for (let i = 0; i < 60; i++) {
      camera.rotation.set(0, 0, 0);
      camera.position.set(0, 0, 0);
      load.apply(camera, i / 60, chase, .9);
      angles.push(camera.rotation.x);
      expect(camera.position.z).toBeLessThan(.056);
    }
    const swing = Math.max(...angles) - Math.min(...angles);
    expect(swing).toBeGreaterThan(.002);
    expect(swing).toBeLessThan(.0055);
  }
  b[P.GR] = 0;
  ride();
  expect(load.drive).toBeLessThan(.001);
  b[P.VT] = a[P.VT] - STEP * 9;
  b[P.GR] = b[P.BRK] = 1;
  ride();
  expect(load.drive).toBeLessThan(.001);
  expect(load.dive).toBeGreaterThan(.95);
  load.reset();
  expect(load.drive + load.dive).toBe(0);
});

it('eases the horizon into the lean and resets immediately at a camera cut', () => {
  const { course, terrain } = new Session('NEON');
  const camera = new PerspectiveCamera(), rig = new CameraRig(camera);
  const p = new Float32Array(POSE_N), head = new Vector3();
  rig.mode = 'HELMET';
  const draw = () => rig.follow(p, 1 / 60, terrain, course, head);
  draw();
  p[P.ROLL] = .92;
  draw();
  expect(camera.rotation.z).toBeGreaterThan(-.03);
  for (let i = 0; i < 60; i++) draw();
  expect(camera.rotation.z).toBeLessThan(-.12);
  expect(camera.rotation.z).toBeGreaterThan(-.135);
  p[P.ROLL] = 0;
  rig.reset();
  draw();
  expect(Math.abs(camera.rotation.z)).toBe(0);
});

it('keeps the helmet camera stable for the reference rider on the coastal course', () => {
  const { course, terrain, bike } = new Session();
  const rider = new Driver(bike, { pace: 0.88, corner: 0.9, jump: 0.9, consistency: 1, aggression: 0, start: 1 }, 3);
  const profile = course.speedProfile(0.88);
  const camera = new PerspectiveCamera();
  const rig = new CameraRig(camera);
  rig.mode = 'HELMET';
  rig.fovBase = 45;
  const head = new Vector3(),
    pose = new Float32Array(POSE_N);
  let minClearance = Infinity,
    maxPitch = 0;
  for (let tick = 0; tick < 120 * 120 && bike.proj.s < course.finishS; tick++) {
    bike.step(STEP, rider.update(STEP, profile));
    capture(bike, pose);
    rig.follow(pose, STEP, terrain, course, head.set(bike.x, bike.y + 0.91, bike.z));
    minClearance = Math.min(minClearance, camera.position.y - terrain.height(camera.position.x, camera.position.z));
    maxPitch = Math.max(maxPitch, Math.abs(camera.rotation.x));
  }
  expect(bike.proj.s).toBeGreaterThanOrEqual(course.finishS);
  expect(minClearance).toBeGreaterThan(0.65);
  expect(maxPitch).toBeLessThan(0.65);
  expect(bike.events.some((e) => e.type === 'crash')).toBe(false);
});

it('keeps time identical across 30, 60 and 120 Hz render schedules', () => {
  const race = new PacedSession();
  const observations = [30, 60, 120].map((hz) => {
    race.reset();
    for (let n = 0; n < 120 * hz && !race.finished; n++) {
      for (let k = 0; k < 120 / hz; k++) {
        const t = ((n * 120) / hz + k) * STEP;
        race.step({ gas: true, brake: false, rear: false, left: t >= 5 && t < 7, right: t >= 12 && t < 13 });
      }
    }
    expect(race.finished).toBe(true);
    return [race.time, race.results, race.recoveries];
  });
  expect(observations[0]).toEqual(observations[2]);
  expect(observations[1]).toEqual(observations[2]);
});
