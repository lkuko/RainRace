import * as T from 'three';
import { expect, it } from 'vitest';
import { ROUTES } from '../src/data/routes';
import { FALL_DURATION, RISE_TAPS, SLIDE_DURATION } from '../src/race/fall';
import { gridColors } from '../src/race/grid';
import { Pack } from '../src/race/pack';
import { Session, STEP } from '../src/race/session';
import { capture, POSE_N } from '../src/sim/pose';
import { Chase } from '../src/render/chase';
import { Competitors } from '../src/render/competitors';

function model(root: T.Object3D) {
  const mesh = root.children[0] as T.Mesh<T.BufferGeometry, T.MeshPhongMaterial>;
  const shader = { ...T.ShaderLib.phong, uniforms: {} } as Parameters<typeof mesh.material.onBeforeCompile>[0];
  mesh.material.onBeforeCompile(shader, {} as T.WebGLRenderer);
  return { mesh, uniforms: shader.uniforms };
}

it.each(ROUTES)('keeps the tumbling rider and frame in view on both edges of $def.name', ({ def }) => {
  const session = new Session(def.id);
  const { bike, course } = session;
  const scene = new T.Scene();
  const chase = new Chase(scene);
  const root = scene.getObjectByName('Chase rider')!;
  const { mesh, uniforms } = model(root);
  const pose = new Float32Array(POSE_N);
  const projected = { s: 0, d: 0, i: 0 };
  const body = new T.Matrix4();
  const helmet = new T.Vector3(),
    wheel = new T.Vector3();
  let minClearance = Infinity,
    cropped = 0;
  for (const aspect of [16 / 9, 390 / 844])
    for (const vault of [false, true])
      for (const side of [-1, 1]) {
        session.reset();
        bike.place(course.startS + 565, side * course.hw, 22);
        bike.roll = 0.35 * side;
        bike.yaw -= 0.4 * side;
        capture(bike, pose);
        session.knockDown('edge', -side);
        if (vault) for (let n = 0; n < RISE_TAPS; n++) session.fall.tapRise();
        const camera = new T.PerspectiveCamera(60, aspect, 0.12, 850);
        let travelled = 0,
          sawSlide = false;
        for (let i = 0; i <= Math.ceil(FALL_DURATION / STEP); i++) {
          const seated = session.fall.tick();
          if (i % 4 && !seated) continue;
          chase.follow(camera, pose, session, STEP * 4, side > 0);
          camera.updateMatrixWorld();
          mesh.updateMatrixWorld();
          body.multiplyMatrices(mesh.matrixWorld, uniforms.bodyPose.value);
          wheel.set(0, 0.342, 0.74).applyMatrix4(mesh.matrixWorld);
          helmet.set(0, 1.62, -0.172).applyMatrix4(body);
          const { s, d } = course.project(helmet.x, helmet.z, bike.proj.i, projected, 10);
          minClearance = Math.min(minClearance, helmet.y - course.surface(s, d));
          if (session.fall.elapsed > 0.54 && session.fall.elapsed <= SLIDE_DURATION) {
            sawSlide = true;
            expect(helmet.y - course.surface(s, d)).toBeLessThan(0.52);
            expect(uniforms.release.value).toBe(1);
            expect(mesh.up.clone().applyQuaternion(mesh.quaternion).y).toBeLessThan(0.52);
          }
          if (seated) expect(helmet.y - course.surface(s, d)).toBeGreaterThan(1.5);
          travelled = Math.max(travelled, Math.hypot(mesh.position.x - bike.x, mesh.position.z - bike.z));
          const boots = [-1, 1].map((sign) =>
            new T.Vector3(sign * 0.205, 0.44, 0.091)
              .applyMatrix4(uniforms.joints.value[sign > 0 ? 2 : 7])
              .applyMatrix4(mesh.matrixWorld),
          );
          for (const point of [wheel, helmet, ...boots]) {
            point.project(camera);
            cropped = Math.max(cropped, Math.abs(point.x), Math.abs(point.y));
          }
          if (seated) break;
        }
        expect(sawSlide).toBe(true);
        expect(session.fall.rise).toBeCloseTo(1);
        expect(travelled).toBeGreaterThan(2.5);
        expect(camera.rotation.z).toBe(0);
        expect(uniforms.release.value).toBe(0);
        expect(mesh.up.clone().applyQuaternion(mesh.quaternion).y).toBeGreaterThan(0.95);
        expect(root.visible).toBe(true);
      }
  expect(cropped).toBeLessThan(0.92);
  expect(minClearance).toBeGreaterThan(0.17);
  session.reset();
  chase.reset();
  capture(bike, pose);
  chase.follow(new T.PerspectiveCamera(), pose, session, 0, false);
  expect(uniforms.release.value).toBe(0);
  expect(mesh.rotation.z).toBeCloseTo(0);
});

it('reuses the grid, keeps side contacts visible, and fades recovering riders back in', () => {
  const s = new Session();
  s.reset('race');
  const scene = new T.Scene();
  const actors = new Competitors(scene);
  const colors = gridColors('#ffd217');
  const draw = () => actors.draw(s, { night: 0, dusk: 0 }, STEP, 1, false, true);
  const pack = new Pack(s, 4);
  actors.setGrid(pack, colors);
  draw();
  const root = scene.getObjectByName('AI 88')!;
  const { mesh, uniforms } = model(root);
  expect(scene.children.filter((o) => o.visible)).toHaveLength(4);
  for (const n of [1, 0, 3]) {
    actors.setGrid(new Pack(s, n), colors);
    draw();
    expect(scene.children.filter((o) => o.visible)).toHaveLength(n);
    expect(root.visible).toBe(false);
  }
  actors.setGrid(pack, colors);
  expect(scene.children).toHaveLength(4);
  const ai = pack.riders.find((r) => r.number === 88)!;
  ai.bike.place(s.course.startS, 0.9, 20);
  ai.distance = 0;
  actors.tick();
  draw();
  expect(mesh.material.opacity).toBe(1);
  ai.fall.begin('contact', 1, 20);
  ai.fall.elapsed = 0.94;
  actors.tick();
  draw();
  expect(uniforms.release.value).toBe(1);
  ai.fall.elapsed = SLIDE_DURATION + 0.63 * (FALL_DURATION - SLIDE_DURATION);
  actors.tick();
  draw();
  const hip = new T.Vector3(0, 1.009, 0.107).applyMatrix4(uniforms.bodyPose.value);
  expect(hip.x).toBeGreaterThan(0.3);
  expect(hip.y).toBeLessThan(0.95);
  ai.fall.reset(true);
  actors.tick();
  draw();
  expect(uniforms.release.value).toBe(0);
  expect(mesh.material.opacity).toBeGreaterThan(0);
  expect(mesh.material.opacity).toBeLessThan(0.8);
  actors.setGrid(null, colors);
  expect(scene.children.filter((o) => o.visible)).toHaveLength(0);
});

it.each([-1, 1])('plants a hand and mounts from side %i without separating the joints', (side) => {
  const session = new Session();
  const scene = new T.Scene();
  const chase = new Chase(scene);
  const root = scene.getObjectByName('Chase rider')!;
  const { mesh, uniforms } = model(root);
  const body: T.Matrix4 = uniforms.bodyPose.value;
  const joints: T.Matrix4[] = uniforms.joints.value;
  const { bike, fall } = session;
  const pose = new Float32Array(POSE_N);
  const dressed = { ...mesh.geometry.drawRange };
  session.reset('race');
  const { combat } = new Pack(session, 1);
  if (side < 0) for (let tap = 0; tap < 5; tap++) combat.tapLock();
  chase.setCombat(combat, 0, true);
  bike.place(session.course.startS, 0, 22);
  capture(bike, pose);
  session.knockDown('loss', side);
  const mountDuration = FALL_DURATION - SLIDE_DURATION;
  const mountStart = fall.duration - mountDuration;
  const frame = (progress: number, vault: boolean) => {
    fall.elapsed = mountStart + progress * mountDuration;
    fall.vault = vault;
    chase.animate(bike, pose, STEP, false, 1, fall);
  };
  const near = side > 0 ? 0 : 5,
    far = 5 - near;
  const boot = (sign: number, i: number) => new T.Vector3(0.205 * sign, 0.44, 0.091).applyMatrix4(joints[i + 2]);
  const pelvis = () => new T.Vector3(0, 1.009, 0.107).applyMatrix4(body);

  if (side < 0) {
    expect(mountStart).toBeGreaterThan(SLIDE_DURATION);
    // Let the final impact bounce settle before checking the held pose.
    fall.elapsed = (SLIDE_DURATION + mountStart) / 2;
    chase.animate(bike, pose, STEP, false, 1, fall);
    const grounded = [body, ...joints].map(m => m.clone());
    fall.elapsed = mountStart - STEP;
    chase.animate(bike, pose, STEP, false, 1, fall);
    expect([body, ...joints]).toEqual(grounded);
  }

  // A final tap at the end of the shared pickup cannot pop either arm.
  // Use the last playable tick before the 34% cutoff. Reconstructing
  // that boundary after a daze can round just past the common keyframe.
  const lastTap = Math.floor(0.34 * mountDuration / STEP) * STEP / mountDuration;
  for (const p of [0, 0.12, 0.25, lastTap]) {
    frame(p, false);
    const slow = [body, ...joints].map((m) => m.clone());
    frame(p, true);
    expect([body, ...joints]).toEqual(slow);
  }
  const wrist = new T.Vector3(0.369 * side, 1.056, -0.327);
  const glove = () => wrist.clone().applyMatrix4(joints[near + 4]);
  frame(0.12, false);
  const palm = glove().applyMatrix4(mesh.matrix);
  const { s, d } = bike.course.project(palm.x, palm.z, bike.proj.i, { s: 0, d: 0, i: 0 });
  const palmHeight = palm.y - bike.course.surface(s, d);
  expect(palmHeight).toBeGreaterThan(0.06);
  expect(palmHeight).toBeLessThan(0.1);
  frame(0.65, false);
  expect(pelvis().x * side).toBeGreaterThan(0.35);
  expect(boot(-side, far).y).toBeLessThan(0.24);
  frame(0.76, false);
  expect(boot(side, near).y).toBeCloseTo(0.44);
  expect(boot(-side, far).y).toBeGreaterThan(1.2);
  frame(0.65, true);
  expect(pelvis().y).toBeGreaterThan(1.65);
  expect(new T.Vector3(0, 1.62, -0.172).applyMatrix4(body).y).toBeLessThan(pelvis().y);
  expect(boot(-side, far).y).toBeGreaterThan(2);
  expect(boot(side, near).z).toBeGreaterThan(0.55);
  expect(boot(side, near).distanceTo(boot(-side, far))).toBeGreaterThan(1.15);
  expect(mesh.geometry.drawRange.start).toBe(side < 0 ? 0 : dressed.start);
  const top = new T.Vector3();
  expect(chase.headTop(top)).toBe(true);
  const skull = new T.Vector3(0, side < 0 ? 1.766 : 1.8, -0.17).applyMatrix4(body);
  expect(top.distanceTo(skull.applyMatrix4(mesh.matrix))).toBeLessThan(1e-6);

  const bones = [body, ...joints];
  const orientation = new T.Quaternion();
  const previous = bones.map(() => new T.Quaternion());
  // Check every boot vertex. The tips of the soles are the parts most
  // likely to clip the road or rear fender.
  const position = mesh.geometry.getAttribute('position'),
    hub = mesh.geometry.getAttribute('hub');
  const soles: { point: T.Vector3; bone: T.Matrix4 }[] = [];
  for (let i = 0; i < hub.count; i++) {
    if (hub.getZ(i) === -3 && hub.getX(i) === 2) {
      const point = new T.Vector3().fromBufferAttribute(position, i);
      soles.push({ point, bone: joints[point.x > 0 ? 2 : 7] });
    }
  }
  expect(soles.length).toBeGreaterThan(0);
  const sole = new T.Vector3(),
    projected = { s: 0, d: 0, i: 0 };
  for (const vault of [false, true]) {
    let gap = 0,
      spin = 0,
      slip = 0,
      clearance = Infinity,
      overTail = Infinity;
    const check = (pivot: T.Vector3, a: T.Matrix4, b: T.Matrix4) => {
      gap = Math.max(gap, pivot.clone().applyMatrix4(a).distanceTo(pivot.applyMatrix4(b)));
    };
    for (let i = 0; i <= 100; i++) {
      frame(i / 100, vault);
      for (const sign of [-1, 1]) {
        const k = sign > 0 ? 0 : 5;
        check(new T.Vector3(0.111 * sign, 1.009, 0.107), body, joints[k]);
        check(new T.Vector3(0.193 * sign, 0.772, -0.181), joints[k], joints[k + 1]);
        check(new T.Vector3(0.205 * sign, 0.44, 0.091), joints[k + 1], joints[k + 2]);
        check(new T.Vector3(0.184 * sign, 1.365, -0.062), body, joints[k + 3]);
        check(new T.Vector3(0.339 * sign, 1.24, 0.032), joints[k + 3], joints[k + 4]);
      }
      bones.forEach((m, j) => {
        orientation.setFromRotationMatrix(m);
        if (i > 0) spin = Math.max(spin, orientation.angleTo(previous[j]));
        previous[j].copy(orientation);
      });
      if (i >= 34 && i <= 82) slip = Math.max(slip, glove().distanceTo(wrist));
      for (const { point, bone } of soles) {
        sole.copy(point).applyMatrix4(bone);
        if (Math.abs(sole.x) < 0.13 && sole.z > 0.23 && sole.z < 0.93) overTail = Math.min(overTail, sole.y);
        sole.applyMatrix4(mesh.matrix);
        const { s, d } = bike.course.project(sole.x, sole.z, bike.proj.i, projected, 10);
        clearance = Math.min(clearance, sole.y - bike.course.surface(s, d));
      }
      const shock: T.Vector2 = uniforms.compression.value;
      if (i === 88) {
        expect(shock.y).toBeGreaterThan(shock.x);
        expect(shock.y).toBeCloseTo(vault ? 0.06 : 0.032);
        expect(pelvis().y).toBeLessThan(1);
      }
      if (i === 96) expect(shock.y).toBeLessThan(0);
    }
    expect(gap).toBeLessThan(1e-6);
    expect(slip).toBeLessThan(1e-6);
    expect(spin).toBeLessThan(0.7);
    expect(clearance).toBeGreaterThan(0);
    expect(overTail).toBeGreaterThan(1);
    expect(overTail).toBeLessThan(2.4);
    expect(uniforms.compression.value.length()).toBeCloseTo(0, 8);
    for (const bone of bones) bone.elements.forEach((v, i) => expect(v).toBeCloseTo(i % 5 ? 0 : 1, 6));
  }
  chase.reset();
  expect(mesh.geometry.drawRange).toEqual(dressed);
});

it('frames both riders and their bikes in a side impact and a rear impact', () => {
  const session = new Session('PINE');
  const scene = new T.Scene();
  const chase = new Chase(scene);
  const actors = new Competitors(scene);
  const colors = gridColors('#ffd217');
  const pose = new Float32Array(POSE_N);
  const point = new T.Vector3();
  const body = new T.Matrix4();
  for (const [ahead, lateral] of [
    [0, 0.9],
    [-2.2, 0],
    [2.2, 0],
  ]) {
    session.reset('race');
    const pack = new Pack(session, 1);
    const ai = pack.riders[0];
    ai.distance = 150 + ahead;
    session.distance = 150;
    session.bike.place(session.course.startS + 150, 0, 22);
    ai.bike.place(session.course.startS + ai.distance, lateral, 16);
    session.knockDown('contact', -1);
    ai.fall.begin('contact', 1, 16);
    actors.setGrid(pack, colors);
    capture(session.bike, pose);
    const models = ['Chase rider', 'AI ' + ai.number].map((name) => model(scene.getObjectByName(name)!));
    for (const aspect of [9 / 16, 16 / 9]) {
      const camera = new T.PerspectiveCamera(60, aspect, 0.12, 850);
      let cropped = 0;
      for (let i = 0; i < FALL_DURATION / STEP; i += 8) {
        session.fall.elapsed = ai.fall.elapsed = i * STEP;
        const paired = actors.draw(session, { night: 0, dusk: 0 }, STEP, 1, false, true);
        if (!paired) throw Error('No paired fall');
        chase.follow(camera, pose, session, 8 * STEP, false, paired);
        camera.updateMatrixWorld();
        for (const { mesh, uniforms } of models) {
          mesh.updateMatrixWorld();
          body.multiplyMatrices(mesh.matrixWorld, uniforms.bodyPose.value);
          point.set(0, 1.62, -0.172).applyMatrix4(body).project(camera);
          cropped = Math.max(cropped, Math.abs(point.x), Math.abs(point.y));
          for (const z of [-0.74, 0.74]) {
            point.set(0, 0.34, z).applyMatrix4(mesh.matrixWorld).project(camera);
            cropped = Math.max(cropped, Math.abs(point.x), Math.abs(point.y));
          }
        }
      }
      expect(cropped).toBeLessThan(0.94);
    }
  }
});
