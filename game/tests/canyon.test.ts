import * as T from 'three';
import { expect, it, vi } from 'vitest';
import { getRoute } from '../src/data/routes';
import { addInland } from '../src/render/inland';
import { markers } from '../src/render/signs';
import { Course } from '../src/world/course';
import { roadClearance } from '../src/world/fork';
import { quarryBuffer, quarryCut } from '../src/world/quarry-route';
import { Terrain } from '../src/world/terrain';

// Only the painted foliage textures need a browser canvas.
vi.mock(import('../src/render/vegetation'), async (original) => ({
  ...await original(), undergrowth: () => new T.CanvasTexture(),
}));

it('keeps the canyon approach and riding surface clear beneath the finish arch', () => {
  const scene = new T.Scene();
  const course = new Course(getRoute('QUARRY').def);
  const setFinish = markers(scene, course);
  const ray = new T.Raycaster();
  for (const end of [400, 1050, 1800]) {
    setFinish(end);
    scene.updateMatrixWorld();
    const s = course.startS + end;
    const facing = new T.Vector3(course.tx[s], 0, course.tz[s]).normalize();
    const from = new T.Vector3();
    for (let d = -course.hw; d <= course.hw; d += 0.5) {
      course.pointAt(s, d, from);
      from.y = course.surface(s, d) + 1.8;
      ray.set(from.addScaledVector(facing, -10), facing);
      expect(ray.intersectObject(scene)).toHaveLength(0);
    }
    course.pointAt(s, 0, from);
    from.y = course.surface(s, 0) + 5;
    ray.set(from.addScaledVector(facing, -10), facing);
    expect(ray.intersectObject(scene)[0].distance).toBeCloseTo(10, 0);
  }
});

it('keeps walls, scree and plants clear of both roads, their junctions and the outside of bends', () => {
  const course = new Course(getRoute('QUARRY').def);
  const scene = new T.Scene();
  addInland(scene, course, new Terrain(course));
  const p = new T.Vector3(), transform = new T.Matrix4();
  const projection = { s: 0, d: 0, i: 0 };
  const roads = [course, quarryCut(course)].map(c => ({ c, walls: [Infinity, Infinity], stone: Infinity, plant: Infinity }));
  function gap(c: Course, hint = -1) {
    const { s, d } = c.project(p.x, p.z, hint, projection, 8);
    // A point beyond the short trail's ends can lie on its tangent, well
    // outside the actual wheel path. Measure only the connected road.
    if (s === 0 || s === c.length) return Infinity;
    return -roadClearance(c.fork, s, d, c.hw) - quarryBuffer(c, s, d);
  }
  scene.traverse((mesh) => {
    if (!(mesh instanceof T.Mesh)) return;
    expect(mesh.geometry).not.toBeInstanceOf(T.BoxGeometry);
    expect(mesh.geometry).not.toBeInstanceOf(T.CylinderGeometry);
    const positions = mesh.geometry.getAttribute('position');
    if (mesh.name === 'Sandstone canyon') {
      for (let i = 0; i < positions.count; i++) {
        p.fromBufferAttribute(positions, i);
        for (const { c, walls } of roads) {
          const distance = gap(c), side = projection.d > 0 ? 1 : 0;
          walls[side] = Math.min(walls[side], distance);
        }
      }
    }
    // Fragments belonging to collidable rocks are part of the obstacle.
    if (!(mesh instanceof T.InstancedMesh) || mesh.parent?.name === 'Quarry boulder') return;
    const kind = mesh.geometry instanceof T.IcosahedronGeometry ? 'stone' : 'plant';
    const sphere = mesh.geometry.boundingSphere!;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, transform);
      for (const road of roads) {
        p.copy(sphere.center).applyMatrix4(transform);
        if (gap(road.c) > 2 + sphere.radius * transform.getMaxScaleOnAxis()) continue;
        const hint = projection.i;
        for (let j = 0; j < positions.count; j++) {
          p.fromBufferAttribute(positions, j).applyMatrix4(transform);
          road[kind] = Math.min(road[kind], gap(road.c, hint));
        }
      }
    }
  });
  for (const { c, walls, stone, plant } of roads) {
    for (const distance of [...walls, stone, plant]) {
      expect(distance, c.def.quarryCut ? 'trail' : 'main').toBeGreaterThan(0);
      expect(distance).toBeLessThan(6);
    }
  }
});
