import * as T from 'three';
import { expect, it } from 'vitest';
import { getRoute } from '../src/data/routes';
import { groundY } from '../src/render/ground';
import { addPineSigns } from '../src/render/pine-signs';
import { Course } from '../src/world/course';
import { PINE, pineOffset } from '../src/world/pine';

const course = new Course(getRoute('PINE').def);
const scene = new T.Scene();
addPineSigns(scene, course);
scene.updateMatrixWorld();

function at(m: number, d: number, height: number) {
  const s = m + course.startS, p = new T.Vector3();
  course.pointAt(s, d, p);
  p.y = groundY(course, s, d) + height;
  return p;
}

it('faces approaching riders with reflective warnings and leaves the main lane open', () => {
  for (const m of [PINE.brake, PINE.entry - 6, PINE.warning, 247, 608, PINE.blindStart + 24]) {
    const board = m < PINE.hairpin || m === PINE.entry - 6 || m === PINE.warning;
    const side = board ? 1 : -Math.sign(course.sample(course.k, course.startS + m));
    const target = at(m, side * (course.hw + (board ? 1.45 : .92)), board ? 2 : 1.38);
    const eye = at(m - 22, 0, 1.6);
    const ray = new T.Raycaster(eye, target.sub(eye).normalize(), 0, 30);
    const hit = ray.intersectObject(scene)[0]?.object as T.Mesh;
    expect(hit?.material).toBeInstanceOf(T.MeshBasicMaterial);
    expect((hit.material as T.MeshBasicMaterial).fog).toBe(true);
    for (const d of [-course.hw, 0, course.hw]) {
      const down = new T.Raycaster(at(m, d, 5), new T.Vector3(0, -1, 0), 0, 6);
      expect(down.intersectObject(scene)).toHaveLength(0);
    }
  }
});

it('sets each orange pole on the collision line and keeps the centre of the gate clear', () => {
  for (const m of PINE.gates) {
    const yaw = course.yawAt(course.startS + m);
    const axis = new T.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const strike = (offset: number) => {
      const p = at(m, pineOffset(m) + offset, 1);
      return new T.Raycaster(p.addScaledVector(axis, -.5), axis, 0, 1).intersectObject(scene)[0];
    };
    expect(strike(0)).toBeUndefined();
    for (const side of [-1, 1]) {
      expect(strike(side * PINE.gateHalf)?.object.name).toBe('Pine reflectors');
      expect(strike(side * (PINE.gateHalf - .14))).toBeUndefined();
      expect(strike(side * (PINE.gateHalf + .14))).toBeUndefined();
    }
  }
});

it('adds no forest markers on other courses', () => {
  const elsewhere = new T.Scene();
  for (const id of ['COAST', 'QUARRY']) addPineSigns(elsewhere, new Course(getRoute(id).def));
  expect(elsewhere.children).toHaveLength(0);
});
