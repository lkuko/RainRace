import * as T from 'three';
import { expect, it } from 'vitest';
import { getRoute } from '../src/data/routes';
import { addBoulders } from '../src/render/boulders';
import { RaceWorld } from '../src/render/race-world';
import { SceneryGrid } from '../src/render/scenery-grid';
import { Course } from '../src/world/course';

it('plants one tilted block inside each quarry collision volume and releases their shared resources', () => {
  const c = new Course(getRoute('QUARRY').def);
  const scene = new T.Scene();
  addBoulders(new SceneryGrid(scene), c);
  const blocks = scene.getObjectsByProperty('name', 'Quarry boulder') as T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>[];
  expect(blocks.length).toBeGreaterThan(0);
  expect(blocks).toHaveLength(c.rocks.length);
  const map = blocks[0].material.map!;
  expect(map).toBeInstanceOf(T.DataTexture);
  let mapsDisposed = 0, rocksDisposed = 0, fragmentsDisposed = 0;
  map.addEventListener('dispose', () => mapsDisposed++);
  for (const f of c.rocks) {
    const p = c.pointAt(f.s, f.d, { x: 0, z: 0 });
    const block = blocks.find(b => Math.hypot(b.position.x - p.x, b.position.z - p.z) < 0.001)!;
    expect(block.rotation.y).toBeCloseTo(c.yawAt(f.s) + f.tilt);
    expect(block.position.y).toBeCloseTo(c.surface(f.s, f.d));
    expect(block.material.map).toBe(map);
    const { min, max } = block.geometry.boundingBox!;
    expect(min.y).toBeLessThan(-f.h * 0.5);
    expect(max.y).toBeCloseTo(f.h);
    const vertices = block.geometry.getAttribute('position');
    const exposed = new T.Box3();
    const v = new T.Vector3();
    let radius = 0;
    for (let i = 0; i < vertices.count; i++) {
      v.fromBufferAttribute(vertices, i);
      if (v.y < 0) continue;
      radius = Math.max(radius, Math.hypot(v.x / f.width, v.z / (f.len / 2)));
      exposed.expandByPoint(v);
    }
    expect(radius).toBeLessThanOrEqual(1.001);
    expect(exposed.max.x - exposed.min.x).toBeGreaterThan(1.7 * f.width);
    expect(exposed.max.z - exposed.min.z).toBeGreaterThan(0.85 * f.len);
    block.geometry.addEventListener('dispose', () => rocksDisposed++);
    const debris = block.children.find(o => o instanceof T.InstancedMesh)!;
    debris.addEventListener('dispose', () => fragmentsDisposed++);
  }
  // Exercise the real course-change disposal path without creating a WebGL renderer.
  RaceWorld.prototype.dispose.call({ scene });
  expect(mapsDisposed).toBe(1);
  expect(rocksDisposed).toBe(c.rocks.length);
  expect(fragmentsDisposed).toBe(c.rocks.length);
});
