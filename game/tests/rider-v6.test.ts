import { expect, it, vi } from 'vitest';
import * as T from 'three';
import { WHEELBASE } from '../src/sim/bike';
import { parseRider } from '../src/render/rider-v6';
import model from '../src/render/rider-v6.glb?url&inline';
import { Chase, solidRider } from '../src/render/chase';
import { GhostRider } from '../src/render/ghost-rider';
import { OnlineRacers } from '../src/render/online-racers';
import { V6_FRONT, V6_REAR } from '../src/render/rider-motion';
import { capture, POSE_N, POSE } from '../src/sim/pose';
import { Pack } from '../src/race/pack';
import { Session } from '../src/race/session';

const bytes = await (await fetch(model)).arrayBuffer();
const kit = await parseRider(bytes);

it('uses the compressed riding scene with two grounded wheel pivots, joint weights, paint and lamps', () => {
  expect(bytes.byteLength).toBeLessThan(1_500_000);
  const { mesh, motion } = solidRider(undefined, 1, kit, 'v6');
  const g = mesh.geometry, pos = g.getAttribute('tucked'), hub = g.getAttribute('hub');
  expect(motion.sport).toBe(true);
  expect(pos.count).toBe(g.getAttribute('position').count);
  expect(pos.count).toBe(g.getAttribute('tuckNormal').count);
  const floor = [Infinity, Infinity];
  const joints = new Set<string>(), channels = new Set<number>();
  const mask = g.getAttribute('finishMask');
  let blended = 0;
  for (let i = 0; i < pos.count; i++) {
    if (hub.getZ(i) > 0) {
      const wheel = Number(hub.getY(i) > 0);
      floor[wheel] = Math.min(floor[wheel], pos.getY(i));
      if (Math.abs(Math.abs(hub.getY(i)) - WHEELBASE / 2) > .0001) throw Error('Wrong axle centre');
    } else if (hub.getZ(i) < -1) {
      joints.add([Math.sign(pos.getX(i)), hub.getZ(i), hub.getX(i)].join('/'));
      if (hub.getY(i) > 0 && hub.getY(i) < 1) blended++;
    }
    for (let c = 0; c < 4; c++) if (mask.getComponent(i, c)) channels.add(c);
  }
  expect(joints.size).toBe(10);
  expect(blended).toBeGreaterThan(0);
  expect(channels).toEqual(new Set([0, 1, 2, 3]));
  for (const y of floor) expect(Math.abs(y)).toBeLessThan(.004);
});

it('keeps each trouser triangle on one leg or the pelvis in both riding poses', () => {
  const { geometry } = solidRider(undefined, 1, kit, 'v6').mesh;
  const { hub, position, tucked } = geometry.attributes;
  const indices = geometry.index!.array;
  let straddling = 0, wrongSide = 0;
  for (let i = 0; i < indices.length; i += 3) {
    let left = false, right = false;
    for (let j = i; j < i + 3; j++) {
      const v = indices[j];
      if (hub.getZ(v) !== -3) continue;
      const x = tucked.getX(v);
      // The shader selects the joint from the upright position even
      // when riding the V6 with the authored crouch.
      if (position.getX(v) * x <= 0) wrongSide++;
      if (x < 0) left = true;
      if (x > 0) right = true;
    }
    if (left && right) straddling++;
  }
  expect(wrongSide).toBe(0);
  expect(straddling).toBe(0);
});

it('keeps rider gear and paint on both bikes, replacing only the model and disposing the old buffers', () => {
  const rider = solidRider('#35edaa', 1, kit);
  const old = rider.mesh.geometry;
  const disposed = vi.fn();
  old.addEventListener('dispose', disposed);
  expect(old.name).toBe('Classic + V6 rider');
  const head = old.drawRange.start;
  rider.setMotorcycle('classic');
  expect(disposed).not.toHaveBeenCalled();
  rider.setMotorcycle('v6');
  expect(disposed).toHaveBeenCalledOnce();
  expect(rider.mesh.geometry.drawRange.start).toBe(head);
  expect(rider.mesh.geometry.name).toBe('V6 Sport');
  expect(rider.uniforms.paintColor.value.getHexString()).toBe('35edaa');
  const session = new Session();
  session.reset('race');
  const pack = new Pack(session, 1);
  for (let i = 0; i < 5; i++) pack.combat.tapLock();
  rider.motion.update(pack.combat, 0, false);
  rider.setHelmet(rider.motion.helmet);
  expect(rider.mesh.geometry.drawRange.start).toBe(0);
  const scene = new T.Scene();
  const ghost = new GhostRider(scene, rider.skin);
  const replay = scene.getObjectByName('Personal best rider')!.children[0] as T.Mesh;
  expect(replay.geometry.drawRange.start).toBe(head);
  expect(replay.geometry.getAttribute('position')).toBe(rider.mesh.geometry.getAttribute('tucked'));
  rider.setMotorcycle('classic');
  ghost.setSkin(rider.skin);
  expect(rider.motion.sport).toBe(false);
  expect(rider.mesh.geometry.drawRange.start).toBe(0);
  expect(replay.geometry.drawRange.start).toBe(head);
  expect(replay.geometry.getAttribute('position')).toBe(rider.mesh.geometry.getAttribute('position'));
  rider.setHelmet(true);
  expect(rider.mesh.geometry.index!.count - rider.mesh.geometry.drawRange.count).toBe(head);
});

it('keeps road wheel travel continuous when the ten-turn pose counters wrap', () => {
  const scene = new T.Scene(), session = new Session();
  const chase = new Chase(scene, 1, kit, 'v6');
  const mesh = scene.getObjectByName('Chase rider')!.children[0] as T.Mesh<T.BufferGeometry, T.MeshPhongMaterial>;
  const shader = { ...T.ShaderLib.phong, uniforms: {} } as Parameters<typeof mesh.material.onBeforeCompile>[0];
  mesh.material.onBeforeCompile(shader, {} as T.WebGLRenderer);
  const spin = shader.uniforms.wheels.value as T.Vector2;
  const pose = new Float32Array(POSE_N);
  capture(session.bike, pose);
  const render = (angle: number) => {
    pose[POSE.WF] = pose[POSE.WR] = angle;
    chase.animate(session.bike, pose, 1 / 60, false);
  };
  render(62.73185);
  const before = spin.clone();
  render(.1);
  expect((spin.x - before.x) * V6_FRONT).toBeCloseTo(.2 * .352, 4);
  expect((spin.y - before.y) * V6_REAR).toBeCloseTo(.2 * .342, 4);
});

it('selects the remote bike once per rider and falls back for an older peer reusing the grid slot', () => {
  const scene = new T.Scene(), session = new Session();
  const racers = new OnlineRacers(scene, kit);
  const join = (id: string) => racers.setRoster({
    code: 'TEST', trackId: 'COAST', mode: 'race', phase: 'race', hostId: id, startAt: 0,
    players: [{ id, name: 'Peer', number: 12, connected: true, distance: 0, finishTime: null }],
  }, 'self', session, new Map([[12, '#35edaa']]));
  const state = { seq: 1, pose: Array(POSE_N).fill(0), distance: 0, time: 0, finished: false,
    finishTime: null, fall: false, path: 'main' as const };
  join('first');
  racers.push('first', { ...state, motorcycle: 'v6' });
  const mesh = scene.getObjectByName('AI 12')!.children[0] as T.Mesh;
  const previous = mesh.geometry;
  expect(previous.name).toBe('V6 Sport');
  racers.push('first', { ...state, seq: 2, motorcycle: 'classic' });
  expect(mesh.geometry).toBe(previous);
  join('second');
  racers.push('second', state);
  expect(mesh.geometry.name).toBe('Classic + V6 rider');
});
