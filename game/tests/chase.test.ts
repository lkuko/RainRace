import * as T from 'three';
import { it, expect } from 'vitest';
import { ROUTES } from '../src/data/routes';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { COM_H, SAG } from '../src/sim/bike';
import { capture, POSE_N } from '../src/sim/pose';
import { COAST_PATH } from '../src/world/coast';
import { NEON } from '../src/world/neon';
import { NEON_BRIDGE } from '../src/world/neon-bridge';
import { Chase } from '../src/render/chase';

const go = { gas: true, brake: false, left: false, right: false, rear: false };

it.each([false, true])('frames the quarry jump, shadow and fading takeoff spray (calm = %s)', (calm) => {
  const session = new PacedSession('QUARRY');
  const { bike, course } = session;
  const scene = new T.Scene(), chase = new Chase(scene);
  const camera = new T.PerspectiveCamera(60, 16 / 9, 0.12, 850);
  const pose = new Float32Array(POSE_N);
  const [rider, shadow, drops] = scene.getObjectByName('Chase rider')!.children;
  const tyre = new T.Vector3();
  let takeoff: T.Vector3 | undefined;
  let peakLift = 0, peakCameraRise = 0, previousY = 0, landed = false;
  for (let i = 0; i < 12 / STEP && session.distance < 85; i++) {
    session.step(go);
    // Keep a wet rear tyre through takeoff to check that spray stays behind.
    if (session.distance > 52 && !takeoff) bike.wetRear = 1;
    capture(bike, pose);
    chase.follow(camera, pose, session, STEP, calm);
    camera.updateMatrixWorld();
    rider.updateMatrixWorld();
    tyre.set(0, 0, 0.74).applyMatrix4(rider.matrixWorld).project(camera);
    expect(tyre.y).toBeGreaterThan(-0.96);
    if (i) expect(Math.abs(camera.position.y - previousY)).toBeLessThan(0.08);
    previousY = camera.position.y;
    const roadY = course.surface(bike.proj.s, bike.proj.d);
    if (!bike.grounded) {
      if (!takeoff) {
        expect(drops.visible).toBe(true);
        takeoff = drops.position.clone();
      }
      expect(drops.position.distanceTo(takeoff)).toBeLessThan(0.001);
      if (bike.air > 0.4) expect(drops.visible).toBe(false);
      expect(shadow.position.y).toBeCloseTo(roadY, 3);
      expect(rider.rotation.x).toBeCloseTo(bike.pitch, 4);
      if (rider.position.y - roadY > 0.4) {
        const base = bike.y - (COM_H + SAG) * Math.cos(bike.pitch);
        expect(rider.position.y).toBeCloseTo(base + 0.006, 3);
      }
      peakLift = Math.max(peakLift, rider.position.y - roadY);
      peakCameraRise = Math.max(peakCameraRise, camera.position.y - roadY);
    } else if (takeoff && bike.gF && bike.gR) {
      landed = true;
      expect(rider.position.y).toBeCloseTo(roadY, 1);
    }
  }
  expect(peakLift).toBeGreaterThan(0.7);
  expect(peakCameraRise).toBeGreaterThan(3.8);
  expect(landed).toBe(true);
});

it.each(ROUTES.map(({ def }) => def.id))('keeps the bike visible and camera in the clear on %s', (id) => {
  const scene = new T.Scene(),
    chase = new Chase(scene),
    session = new PacedSession(id);
  const camera = new T.PerspectiveCamera(60, 16 / 9, 0.12, 850);
  const pose = new Float32Array(POSE_N);
  const root = scene.getObjectByName('Chase rider')!;
  const rider = root.children[0];
  const head = new T.Vector3(),
    tyre = new T.Vector3(),
    projection = { s: 0, d: 0, i: 0 };
  let minHeight = Infinity,
    maxHeight = 0,
    maxOffset = 0,
    highest = -Infinity,
    lowest = Infinity,
    maxX = 0;
  let spray = false;
  const budget = id === 'NEON' ? 195 : 125;
  for (let i = 0; i < budget / STEP && !session.finished; i++) {
    session.step(go);
    if (i % 8) continue;
    capture(session.bike, pose);
    chase.follow(camera, pose, session, 8 * STEP, false);
    camera.updateMatrixWorld();
    rider.updateMatrixWorld();
    head.set(0, 1.79, -0.17).applyMatrix4(rider.matrixWorld).project(camera);
    tyre.set(0, 0, 0.74).applyMatrix4(rider.matrixWorld).project(camera);
    highest = Math.max(highest, head.y);
    lowest = Math.min(lowest, tyre.y);
    maxX = Math.max(maxX, Math.abs(head.x), Math.abs(tyre.x));
    const { x, y, z } = camera.position;
    const { s, d } = session.course.project(x, z, session.bike.proj.i, projection, 12);
    const gap = y - session.course.surface(s, d, session.bike.terrain.bridgeLift);
    maxOffset = Math.max(maxOffset, Math.abs(d));
    minHeight = Math.min(minHeight, gap);
    // A launch can carry the rider more than ten metres above the canal.
    // Always check real deck clearance, but measure framing against the
    // higher of the moving deck and the bike during the bridge crossing.
    const bridge = id === 'NEON' && session.distance >= NEON_BRIDGE.entry && session.distance < NEON.B;
    maxHeight = Math.max(maxHeight, bridge ? Math.min(gap, y - rider.position.y) : gap);
    if (root.children.some((item) => item instanceof T.Points && item.visible)) spray = true;
  }
  expect(session.finished).toBe(true);
  expect(highest).toBeLessThan(0.16);
  expect(lowest).toBeGreaterThan(-0.94);
  expect(maxX).toBeLessThan(0.48);
  expect(maxOffset).toBeLessThan(session.course.hw);
  expect(minHeight).toBeGreaterThan(1.45);
  expect(maxHeight).toBeLessThan(4.2);
  // The elevated asphalt has no loose gravel or standing pools.
  expect(spray).toBe(id !== 'NEON');
});

it.each([false, true])('keeps the rear tyre in frame below the high seawall (calm = %s)', (calm) => {
  const s = new PacedSession('COAST'), scene = new T.Scene(), chase = new Chase(scene);
  const camera = new T.PerspectiveCamera(60, 16 / 9, .12, 850);
  const pose = new Float32Array(POSE_N), tyre = new T.Vector3();
  const rider = scene.getObjectByName('Chase rider')!.children[0];
  const { entry, exit } = COAST_PATH;
  s.reset('practice', 2);
  let lowest = Infinity, flooded = false;
  for (let i = 0; i < 50 / STEP && s.distance < exit; i++) {
    s.step({ ...go, right: s.distance >= entry - 25 && s.distance < entry - 22 });
    if (i % 6) continue;
    capture(s.bike, pose);
    chase.follow(camera, pose, s, 6 * STEP, calm);
    camera.updateMatrixWorld();
    rider.updateMatrixWorld();
    tyre.set(0, 0, .74).applyMatrix4(rider.matrixWorld).project(camera);
    lowest = Math.min(tyre.y, lowest);
    flooded ||= s.onCauseway && s.wet;
  }
  expect(flooded).toBe(true);
  expect(s.distance).toBeGreaterThanOrEqual(exit);
  expect(lowest).toBeGreaterThan(-.94);
});

it.each([-1, 1])('tempers steering lean and camera bank without changing the physics pose (side %i)', side => {
  const scene = new T.Scene(), chase = new Chase(scene), camera = new T.PerspectiveCamera();
  const session = new Session('COAST'), { bike } = session;
  const rider = scene.getObjectByName('Chase rider')!.children[0];
  const pose = new Float32Array(POSE_N);
  bike.roll = side * .9;
  capture(bike, pose);
  const original = pose.slice();
  chase.follow(camera, pose, session, STEP, false);
  expect(-side * rider.rotation.z).toBeGreaterThan(.5);
  expect(-side * rider.rotation.z).toBeLessThan(.7);
  expect(-side * camera.rotation.z).toBeGreaterThan(0);
  expect(-side * camera.rotation.z).toBeLessThan(.045);
  expect(pose).toEqual(original);
  expect(bike.roll).toBe(side * .9);

  // A drift still drops the rider close to the road.
  bike.drift = 1;
  bike.roll = side * 1.1;
  capture(bike, pose);
  chase.follow(camera, pose, session, STEP, false);
  expect(rider.rotation.z).toBeCloseTo(-bike.roll, 5);
});

it('keeps the full clearance pose on the blocked side of a low beam', () => {
  const scene = new T.Scene(), chase = new Chase(scene), camera = new T.PerspectiveCamera();
  const session = new Session('COAST'), { bike } = session;
  const rider = scene.getObjectByName('Chase rider')!.children[0];
  const pose = new Float32Array(POSE_N);
  const bar = bike.course.bars[0];
  bike.place(bar.s, (bar.tip + bar.post) / 2, 18);
  bike.roll = .96;
  capture(bike, pose);
  chase.follow(camera, pose, session, STEP, true);
  expect(rider.rotation.z).toBeCloseTo(-bike.roll, 5);
  expect(camera.rotation.z).toBe(0);
});

it('hides on demand, snaps to a new start after resetting, and disables roll and dynamic lens in calm mode', () => {
  const scene = new T.Scene(),
    chase = new Chase(scene),
    session = new PacedSession(),
    pose = new Float32Array(POSE_N);
  const camera = new T.PerspectiveCamera();
  const root = scene.getObjectByName('Chase rider')!;
  expect(root.visible).toBe(false);
  for (let i = 0; i < 8 * 120; i++) session.step(go);
  capture(session.bike, pose);
  chase.follow(camera, pose, session, 1 / 60, false);
  expect(root.visible).toBe(true);
  chase.hide();
  expect(root.visible).toBe(false);
  session.reset('practice', 2);
  chase.reset();
  capture(session.bike, pose);
  chase.follow(camera, pose, session, 0, true);
  expect(Math.hypot(camera.position.x - session.bike.x, camera.position.z - session.bike.z)).toBeCloseTo(5.25, 3);
  expect(camera.fov).toBe(61);
  expect(camera.rotation.z).toBe(0);
  expect(root.visible).toBe(true);
  for (let i = 0; i < 5; i++) {
    session.step(go);
    capture(session.bike, pose);
    chase.follow(camera, pose, session, STEP, true);
  }
  expect(camera.fov).toBe(61);
  expect(camera.rotation.z).toBe(0);
});
