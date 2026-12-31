import * as T from 'three';
import { expect, it } from 'vitest';
import { getRoute } from '../src/data/routes';
import { groundY } from '../src/render/ground';
import { addQuarrySigns } from '../src/render/quarry-signs';
import { Course } from '../src/world/course';
import { roadClearance } from '../src/world/fork';
import { QUARRY, quarryBuffer, quarryClearance, quarryCut } from '../src/world/quarry-route';

const main = new Course(getRoute('QUARRY').def), cut = quarryCut(main);
const scene = new T.Scene();
addQuarrySigns(scene, main);
scene.updateMatrixWorld();

function at(c: Course, m: number, d: number, height: number) {
  const s = c.startS + m, p = new T.Vector3();
  c.pointAt(s, d, p);
  p.y = groundY(c, s, d) + height;
  return p;
}

it('lays the two reflective brake stripes flush across the eroded road', () => {
  expect(QUARRY.brakes).toHaveLength(2);
  for (const m of QUARRY.brakes) {
    for (const d of [-4.5, -2.5, 0, 2.5, 4.5]) {
      const ray = new T.Raycaster(at(main, m, d, 1), new T.Vector3(0, -1, 0), 0, 1);
      const hit = ray.intersectObject(scene)[0];
      expect(hit?.object.name).toBe('Quarry reflectors');
      expect(hit.distance).toBeCloseTo(.982, 2);
      const colors = (hit.object as T.Mesh).geometry.attributes.color;
      expect(new T.Color().fromBufferAttribute(colors, hit.face!.a).getHex()).toBe(0xeb2821);
      for (const delta of [-1, 1]) {
        ray.ray.origin.copy(at(main, m + delta, d, 1));
        expect(ray.intersectObject(scene)).toHaveLength(0);
      }
    }
  }
});

it('shows the split, both rockfall sources, water and dust guidance to approaching riders at night', () => {
  function sight(c: Course, m: number, side: number, height: number) {
    const eye = at(c, m - 22, 0, 1.65);
    for (let edge = .5; edge < 4; edge += .2) {
      const target = at(c, m, side * (c.hw + edge), height);
      const ray = new T.Raycaster(eye, target.sub(eye).normalize(), 0, 28);
      const hit = ray.intersectObject(scene)[0]?.object as T.Mesh;
      if (hit?.material instanceof T.MeshBasicMaterial && hit.material.fog) return true;
    }
    return false;
  }
  expect(sight(main, QUARRY.split - 22, -1, 2.17)).toBe(true);
  expect(sight(main, QUARRY.fall - 56, 1, 2.04)).toBe(true);
  expect(sight(cut, QUARRY.cutFall - 56, -1, 2.04)).toBe(true);
  expect(sight(main, QUARRY.water[0] - 28, 1, 1.96)).toBe(true);
  for (const delta of [10, 73, 157]) expect(sight(main, QUARRY.dust[0] + delta, 1, 1.65)).toBe(true);
});

it('keeps the raised gravel banks outside both riding surfaces including the tapered entry', () => {
  const banks = scene.getObjectByName('Quarry split banks') as T.Mesh;
  const { attributes: { position }, index } = banks.geometry;
  const p = new T.Vector3(), q = new T.Vector3(), projection = { s: 0, i: 0, d: 0 };
  for (const c of [main, cut]) {
    let nearest = -Infinity, where = 0;
    function check(point: T.Vector3) {
      const { s, d } = c.project(point.x, point.z, -1, projection);
      if (s < c.startS || s > c.finishS) return;
      const clearance = quarryClearance(c, s, d);
      if (clearance > nearest) { nearest = clearance; where = s - c.startS; }
    }
    for (let i = 0; i < position.count; i++) check(p.fromBufferAttribute(position, i));
    for (let i = 0; i < index!.count; i += 3) {
      p.set(0, 0, 0);
      for (let k = 0; k < 3; k++) p.add(q.fromBufferAttribute(position, index!.getX(i + k)));
      check(p.divideScalar(3));
    }
    expect(nearest, `bank at ${where} m`).toBeLessThan(-.03);
  }
});

it('keeps the signposts off both routes and their junctions', () => {
  const posts = scene.getObjectByName('Quarry signposts') as T.Mesh;
  const vertices = posts.geometry.attributes.position, p = new T.Vector3();
  const projection = { s: 0, i: 0, d: 0 };
  for (const c of [main, cut]) {
    let nearest = -Infinity;
    for (let i = 0; i < vertices.count; i++) {
      p.fromBufferAttribute(vertices, i);
      const { s, d } = c.project(p.x, p.z, -1, projection);
      if (s < c.startS || s > c.finishS) continue;
      nearest = Math.max(nearest, roadClearance(c.fork, s, d, c.hw) + quarryBuffer(c, s, d));
    }
    expect(nearest).toBeLessThan(-.25);
  }
  const elsewhere = new T.Scene();
  for (const c of [cut, new Course(getRoute('PINE').def)]) addQuarrySigns(elsewhere, c);
  expect(elsewhere.children).toHaveLength(0);
});
