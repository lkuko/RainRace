import * as T from 'three';
import { expect, it } from 'vitest';
import { smooth } from '../src/core/math';
import { remount } from '../src/render/remount';
import { SwingTrail } from '../src/render/swing-trail';

it.each([-1, 1])('traces the raised boot on side %i, even when rendering skips to the apex', (side) => {
  const scene = new T.Scene();
  const trail = new SwingTrail(scene);
  const arc = scene.children[0] as T.Mesh<T.PlaneGeometry, T.ShaderMaterial>;
  const bike = new T.Mesh();
  const joints = Array.from({ length: 10 }, () => new T.Matrix4());
  const skid = -side * 0.74;
  const frame = (phase: number, draw: boolean) => {
    const tilt = side * 1.235 * smooth(0.56, 0.34, phase);
    bike.position.set(14, 2, 120);
    bike.rotation.set(0.06, -1.13, 0.045, 'YXZ');
    bike.rotateY(skid * smooth(0.87, 0.35, phase));
    bike.rotateZ(-tilt);
    bike.updateMatrix();
    remount(new T.Matrix4(), joints, new T.Vector2(), phase, true, 1, side, tilt, 0);
    if (draw) {
      trail.draw(bike, joints, side, phase, skid, tilt);
      arc.updateMatrix();
    }
    return new T.Vector3(-side * 0.205, 0.44, 0.091).applyMatrix4(joints[side > 0 ? 7 : 2]).applyMatrix4(bike.matrix);
  };

  expect(arc.visible).toBe(false);
  expect(arc.material.depthTest).toBe(true);
  expect(arc.material.depthWrite).toBe(false);
  frame(0.32, true);
  expect(arc.visible).toBe(false);
  const boot = frame(0.66, true);
  expect(arc.visible).toBe(true);
  expect(arc.material.uniforms.strength.value).toBeCloseTo(1);
  const pos = arc.geometry.attributes.position;
  const last = pos.count / 2 - 1;
  const point = (i: number) => new T.Vector3().fromBufferAttribute(pos, i).applyMatrix4(arc.matrix);
  expect(point(last).distanceTo(boot)).toBeLessThan(1e-5);
  for (let i = 0; i < last; i++) {
    const earlier = frame(0.66 - 0.187 * (1 - i / last), false);
    expect(point(i).distanceTo(earlier)).toBeLessThan(0.003);
  }
  const firstFrame = pos.array.slice();
  trail.reset();
  expect(arc.visible).toBe(false);
  for (let i = 40; i <= 66; i++) frame(i / 100, true);
  expect(pos.array).toEqual(firstFrame);
  frame(0.86, true);
  expect(arc.visible).toBe(false);
});
