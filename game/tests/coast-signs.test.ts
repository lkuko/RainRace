import * as T from 'three';
import { expect, it } from 'vitest';
import { getRoute } from '../src/data/routes';
import { addCoastSigns } from '../src/render/coast-signs';
import { COAST_PATH, coastOffset, coastWidth, coastWind, tideClosed, tideLevel } from '../src/world/coast';
import { Course } from '../src/world/course';

const c = new Course(getRoute('COAST').def), scene = new T.Scene();
const animate = addCoastSigns(scene, c);
const { gate, entry, width } = COAST_PATH;
scene.updateMatrixWorld();

function at(m: number, d: number, height: number) {
  const s = c.startS + m, p = new T.Vector3();
  c.pointAt(s, d, p);
  p.y = c.surface(s, d) + height;
  return p;
}

it('presents reflective bend and fork signs to approaching riders, outside the road', () => {
  for (const m of [222, 454, 802, 1034, entry - 14]) {
    const fork = m === entry - 14, turn = Math.sign(c.sample(c.k, c.startS + m));
    const d = fork ? coastWidth(m) + 2.3 : -turn * (coastWidth(m) + .85);
    const eye = at(m - 24, 0, 1.65);
    const direction = at(m, d, fork ? 2.67 : 1.65).sub(eye).normalize();
    const hit = new T.Raycaster(eye, direction, 0, 26).intersectObject(scene)[0]?.object as T.Mesh;
    expect(hit?.material).toBeInstanceOf(T.MeshBasicMaterial);
    for (const offset of [-coastWidth(m), 0, coastWidth(m)]) {
      const down = new T.Raycaster(at(m, offset, 5), new T.Vector3(0, -1, 0), 0, 5);
      expect(down.intersectObject(scene)).toHaveLength(0);
    }
  }
});

it('keeps the floodway open under the crossbar as the lights and gauges follow the tide', () => {
  const lights = scene.getObjectByName('Tide lights') as T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>;
  const gauges = scene.getObjectByName('Tide gauges')!;
  const base = at(gate, coastOffset(gate), 0);
  const yaw = c.yawAt(c.startS + gate);
  const forward = new T.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  const right = new T.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  function strike(d: number, y: number) {
    const origin = base.clone().addScaledVector(right, d).addScaledVector(forward, -1);
    origin.y += y;
    return new T.Raycaster(origin, forward, 0, 2).intersectObject(scene)[0]?.object;
  }
  for (const seconds of [60, 69, 78, 96]) {
    animate(seconds);
    scene.updateMatrixWorld();
    const { r, g } = lights.material.color;
    expect(r > g).toBe(tideClosed(seconds));
    expect(gauges.position.y).toBeCloseTo(2.8 * tideLevel(seconds));
    for (const side of [-1, 1]) {
      expect(strike(side * (width + .36), .76 + gauges.position.y)).toBe(gauges);
      expect(strike(side * 1.48, 4.15)).toBe(lights);
      for (const d of [0, side * width]) {
        expect(strike(d, 1.7)).toBeUndefined();
        expect(strike(d, 3)).toBeUndefined();
      }
    }
  }
});

it('points the windsocks downwind on either carriageway, and hangs them down in calm air', () => {
  const socks = scene.getObjectByName('Windsocks') as T.InstancedMesh;
  const matrix = new T.Matrix4();
  for (const t of [0, 3.5, 10.5]) {
    animate(t);
    [1091, 1301, 1511, 1770, gate, gate].forEach((m, index) => {
      socks.getMatrixAt(index, matrix);
      const tail = new T.Vector3(0, -1, 0).transformDirection(matrix);
      tail.applyAxisAngle(new T.Vector3(0, 1, 0), -c.yawAt(c.startS + m));
      expect(tail.y).toBeLessThan(0);
      expect(tail.x).toBeCloseTo(coastWind(t), 1);
    });
  }
});
