import { type Mesh, PerspectiveCamera, Scene } from 'three';
import { expect, it } from 'vitest';
import { GhostRecorder } from '../src/race/ghost';
import { Session, STEP } from '../src/race/session';
import { Chase } from '../src/render/chase';
import { OnlineRacers } from '../src/render/online-racers';
import { WHEELBASE } from '../src/sim/bike';
import { capture, POSE_N } from '../src/sim/pose';
import { NEON_BRIDGE, bridgeHeight } from '../src/world/neon-bridge';
import { secureBridge, triggerBridge } from './neon-bridge-fixture';

const { entry, end } = NEON_BRIDGE;
function onBridge(m: number) {
  const session = new Session('NEON'), { bike } = session;
  secureBridge(session, triggerBridge(session), 5.5);
  const locked = session.neon!.bridge.lift;
  expect(locked).toBeGreaterThan(0);
  expect(locked).toBeLessThan(NEON_BRIDGE.span);
  bike.environmentTime += 7;
  expect(bike.terrain.bridgeLift).toBe(locked);
  expect(session.neon!.bridge.mode).toBe('secured');
  bike.place(bike.course.startS + m, 0, 18);
  session.distance = session.neon!.advance(m - .1);
  return session;
}

it('isolates approach triggers, future samples and resets even on shared geometry', () => {
  const a = new Session('NEON'), b = new Session('NEON');
  expect(a.bike.course).toBe(b.bike.course);
  expect(a.bike.terrain).not.toBe(b.bike.terrain);
  const { course, terrain } = a.bike;
  const { x, z } = course.pointAt(course.startS + end - 2, 0, { x: 0, z: 0 });
  const flat = terrain.height(x, z);
  triggerBridge(a);
  const current = terrain.height(x, z);
  const high = terrain.height(x, z, NEON_BRIDGE.rampUp);
  expect(high).toBeGreaterThan(current);
  expect(terrain.height(x, z)).toBe(current);
  expect(a.neon!.bridge.mode).toBe('raising');
  a.bike.environmentTime += NEON_BRIDGE.rampUp;
  b.bike.environmentTime = a.bike.environmentTime;
  expect(a.neon!.bridge.mode).toBe('closed');
  expect(b.neon!.bridge.mode).toBe('flat');
  expect(terrain.height(x, z)).toBeCloseTo(high);
  expect(b.bike.terrain.height(x, z)).toBeCloseTo(flat);
  expect(b.bike.terrain.height(x, z, NEON_BRIDGE.rampUp)).toBeCloseTo(flat);
  a.recover();
  expect(a.neon!.path).toBe('main');
  expect(a.neon!.bridge.mode).toBe('flat');
  expect(terrain.height(x, z)).toBeCloseTo(flat);
  expect(a.neon!.bridge.lift).toBe(0);
});

it.each([entry + 6, end - 6])('matches both tyres, shadow and ghost to the secured deck at %i m', m => {
  const session = onBridge(m), { bike } = session;
  const scene = new Scene(), chase = new Chase(scene), camera = new PerspectiveCamera();
  const pose = new Float32Array(POSE_N);
  const [rider, shadow] = scene.getObjectByName('Chase rider')!.children;
  const height = (offset: number) => {
    const { x, z } = bike.course.pointAt(bike.proj.s + offset, 0, { x: 0, z: 0 });
    return bike.terrain.height(x, z);
  };
  const front = height(WHEELBASE / 2), rear = height(-WHEELBASE / 2);
  const ground = (front + rear) / 2, pitch = Math.atan2(front - rear, WHEELBASE);
  expect(height(0) - bike.course.surface(bike.proj.s, 0)).toBeCloseTo(bridgeHeight(m, session.neon!.bridge.lift), 3);
  capture(bike, pose);
  chase.follow(camera, pose, session, STEP, false);
  expect(rider.position.y).toBeCloseTo(ground + .006, 3);
  expect(rider.rotation.x).toBeCloseTo(pitch, 3);
  expect(shadow.visible).toBe(true);
  expect(shadow.position.y).toBeCloseTo(height(0), 3);
  const patch = (shadow as Mesh).geometry.getAttribute('position');
  for (let i = 0; i < patch.count; i++) {
    const offset = shadow.position.y + patch.getY(i) - height(-patch.getZ(i));
    expect(offset).toBeGreaterThan(0);
    expect(offset).toBeLessThan(.05);
  }
  expect(camera.position.y).toBeGreaterThan(bike.terrain.height(camera.position.x, camera.position.z) + 1);

  // A penalty shifts the replay timestamp without moving the bridge.
  session.time = bike.environmentTime + 3;
  session.finished = true;
  const recorder = new GhostRecorder();
  recorder.capture(session);
  const recordedAt = Math.round(session.time * 100) / 100;
  session.reset();
  expect(session.neon!.bridge.lift).toBe(0);
  const frame = recorder.finish()!.at(recordedAt)!.world!;
  expect(Math.abs(frame.y - ground)).toBeLessThan(.0051);
  expect(Math.abs(frame.pitch - pitch)).toBeLessThan(.00051);
});

it('uses the visible local deck without letting a remote rider trigger the bridge before the sensor', () => {
  const remote = onBridge(entry + 6), viewer = new Session('NEON');
  viewer.distance = entry - 25;
  viewer.bike.place(viewer.course.startS + viewer.distance, 0);
  const scene = new Scene(), racers = new OnlineRacers(scene);
  racers.setRoster({
    code: 'TEST', trackId: 'NEON', mode: 'race', phase: 'race', hostId: 'peer', startAt: 0,
    players: [{ id: 'peer', name: 'Peer', number: 2, connected: true, distance: remote.distance, finishTime: null }],
  }, 'viewer', viewer, new Map([[2, '#ffffff']]));
  const pose = new Float32Array(POSE_N);
  capture(remote.bike, pose);
  racers.push('peer', { seq: 1, pose: [...pose], distance: remote.distance, time: remote.time, finished: false,
    finishTime: null, fall: false, path: 'main' }, 1);
  const model = scene.getObjectByName('AI 2')!;
  const draw = (t: number) => {
    viewer.bike.environmentTime = t;
    racers.draw(viewer, { dusk: 0, night: 1 }, STEP, false, true, 1);
    expect(model.visible).toBe(true);
    return model.children[0].position.y;
  };
  const flat = draw(0);
  expect(draw(remote.bike.environmentTime)).toBeCloseTo(flat, 3);
  expect(draw(remote.bike.environmentTime + NEON_BRIDGE.rampUp)).toBeCloseTo(flat, 3);
  expect(viewer.neon!.bridge.mode).toBe('flat');
  expect(viewer.neon!.bridge.lift).toBe(0);
  expect(remote.neon!.bridge.lift).toBeGreaterThan(0);
  const local = new Session('NEON');
  secureBridge(local, triggerBridge(local), 5.5);
  racers.draw(local, { dusk: 0, night: 1 }, STEP, false, true, 1);
  expect(model.visible).toBe(true);
  expect(model.children[0].position.y - flat).toBeCloseTo(bridgeHeight(entry + 6, local.neon!.bridge.lift), 3);
});
