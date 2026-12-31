import * as T from 'three';
import { expect, it } from 'vitest';
import { gridColors } from '../src/race/grid';
import { Pack } from '../src/race/pack';
import { Session, STEP } from '../src/race/session';
import { Chase } from '../src/render/chase';
import { Competitors } from '../src/render/competitors';
import { RiderMotion, windBuffet } from '../src/render/rider-motion';
import { KICK } from '../src/sim/bike';

it.each([-1, 1])(
  'extends the boot on side %i during the hit window without pulling the joints apart',
  (side) => {
    const motion = new RiderMotion(1);
    const knee = new T.Vector3(side * 0.193, 0.772, -0.181);
    const ankle = new T.Vector3(side * 0.205, 0.44, 0.091);
    for (const t of [0.08, KICK.HIT, KICK.LATE, 0.36, KICK.TIME]) {
      motion.update(undefined, (side * t) / KICK.TIME, false);
      const [thigh, shin, boot] = motion.joints;
      const heel = ankle.clone().applyMatrix4(boot);
      expect(knee.clone().applyMatrix4(thigh).distanceTo(knee.clone().applyMatrix4(shin))).toBeCloseTo(0);
      expect(heel.distanceTo(ankle.clone().applyMatrix4(shin))).toBeCloseTo(0);
      if (t >= KICK.HIT && t <= KICK.LATE) {
        expect(heel.x * side).toBeGreaterThan(0.9);
        expect(heel.y).toBeGreaterThan(0.82);
      }
      if (t === KICK.TIME) expect(heel.distanceTo(ankle)).toBeCloseTo(0);
    }
    motion.update(undefined, 0.5, true);
    expect(motion.action.length()).toBe(0);
  },
);

const colors = gridColors('#ffd217');
const light = { dusk: 0, night: 0 };

it('raises the glove, swaps heads and interpolates a spinning helmet until impact or restart', () => {
  const s = new Session();
  s.reset('race');
  const pack = new Pack(s, 1);
  const scene = new T.Scene();
  const player = new Chase(scene);
  const mesh = scene.getObjectByName('Chase rider')!.children[0] as T.Mesh;
  const grid = new Competitors(scene);
  grid.setGrid(pack, colors);
  const draw = (alpha: number) => grid.draw(s, light, STEP, alpha, false, true);
  const geometry = mesh.geometry;
  const covered = { ...geometry.drawRange };
  const combat = pack.combat;
  for (let i = 0; i < 4; i++) combat.tapLock();
  expect(player.setCombat(combat, 0, false, STEP).action.y).toBeLessThan(0.5);
  expect(player.setCombat(combat, 0, false, 0.15).action.y).toBeGreaterThan(0.9);
  expect(geometry.drawRange).toEqual(covered);
  combat.tapLock();
  const motion = player.setCombat(combat, 0, false);
  expect(motion.helmet).toBe(false);
  expect(geometry.drawRange.start).toBe(0);
  expect(geometry.drawRange.count).toBeLessThan(geometry.index!.count);
  draw(1);
  const flying = scene.getObjectByName('Flying helmet 1')!;
  expect(flying.visible).toBe(true);
  const start = flying.position.clone();
  const rotation = flying.quaternion.clone();
  pack.step();
  grid.tick();
  draw(0.5);
  const { x, y, z } = combat.projectiles[0];
  expect(flying.position.distanceTo(start.lerp(new T.Vector3(x, y, z), 0.5))).toBeCloseTo(0, 6);
  expect(flying.quaternion.angleTo(rotation)).toBeGreaterThan(0);
  for (let i = 0; i < 120; i++) pack.step();
  draw(1);
  expect(flying.visible).toBe(false);
  expect(player.setCombat(combat, 0, false).helmet).toBe(false);
  player.reset();
  grid.setGrid(null, colors);
  expect(mesh.geometry).toBe(geometry);
  expect(geometry.drawRange).toEqual(covered);
  expect(flying.visible).toBe(false);
});

it('anchors a target above the rider in CSS pixels, dropping clipped, hidden and rear-facing targets', () => {
  const s = new Session();
  const pack = new Pack(s, 1);
  const scene = new T.Scene();
  const grid = new Competitors(scene);
  grid.setGrid(pack, colors);
  grid.draw(s, light, 0, 1, false, true);
  const number = pack.riders[0].number;
  const model = scene.getObjectByName('AI ' + number)!.children[0];
  const head = model.localToWorld(new T.Vector3(0, 1.8, -0.17));
  const size = new T.Vector2(1280, 720);
  const camera = new T.PerspectiveCamera(60, 16 / 9, 0.12, 850);
  camera.position.copy(head);
  camera.position.z += 4;
  camera.updateMatrixWorld();
  const project = () => grid.targetScreen(number, camera, size);
  expect(project()!.x).toBeCloseTo(640);
  expect(project()!.y).toBeCloseTo(360);
  camera.rotation.y = Math.PI;
  camera.updateMatrixWorld();
  expect(project()).toBeNull();
  camera.rotation.y = 1.3;
  camera.updateMatrixWorld();
  expect(project()).toBeNull();
  camera.rotation.y = 0;
  camera.updateMatrixWorld();
  grid.setGrid(null, colors);
  expect(project()).toBeNull();
});

it('keeps wind movement speed-dependent and bounded in both riding views', () => {
  const camera = new T.PerspectiveCamera();
  windBuffet(camera, 1, 0, false);
  expect(camera.quaternion.angleTo(new T.Quaternion())).toBe(0);
  for (const chase of [false, true]) {
    let peak = 0;
    for (let t = 0; t < 2; t += 1 / 60) {
      camera.rotation.set(0, 0, 0);
      windBuffet(camera, t, 26, chase);
      peak = Math.max(peak, camera.quaternion.angleTo(new T.Quaternion()));
    }
    expect(peak).toBeGreaterThan(0.023);
    expect(peak).toBeLessThan(0.033);
  }
});

it('adds extra wind shake to both views after throwing and attenuates it with the calm setting', () => {
  const session = new Session();
  session.reset('race');
  const { combat } = new Pack(session, 1);
  const player = new Chase(new T.Scene());
  const camera = new T.PerspectiveCamera();
  const neutral = new T.Quaternion();
  function peak(chase: boolean, speed: number, calm = false, gust = 0) {
    const rider = player.setCombat(combat, 0, false);
    let angle = 0;
    for (let tick = 0; tick < 120; tick++) {
      camera.quaternion.identity();
      rider.applyWind(camera, tick / 60, speed, chase, calm, gust);
      angle = Math.max(angle, camera.quaternion.angleTo(neutral));
    }
    return angle;
  }
  for (const chase of [false, true]) expect(peak(chase, 25)).toBe(0);
  for (let i = 0; i < 5; i++) combat.tapLock();
  for (const chase of [false, true]) {
    expect(peak(chase, 0)).toBe(0);
    const accelerating = peak(chase, 8);
    expect(accelerating).toBeGreaterThan(0.009);
    expect(peak(chase, 25)).toBeGreaterThan(accelerating);
    expect(peak(chase, 25, true)).toBeCloseTo(peak(chase, 25) * .2, 4);
    expect(peak(chase, 25, false, .62)).toBeGreaterThan(peak(chase, 25));
  }
  session.recover();
  player.reset();
  expect(peak(true, 25)).toBeGreaterThan(0.017);
});
