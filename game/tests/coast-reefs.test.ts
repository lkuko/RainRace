import * as T from 'three';
import { expect, it } from 'vitest';
import { getRoute } from '../src/data/routes';
import { shoreline } from '../src/render/coast-bank';
import { coastalRockMaterial } from '../src/render/coast-cliffs';
import { addCoastReefs } from '../src/render/coast-reefs';
import { SceneryGrid } from '../src/render/scenery-grid';
import { windFarm } from '../src/render/scenery-infrastructure';
import { Course } from '../src/world/course';
import { vergeOffset } from '../src/world/fork';

const c = new Course(getRoute('COAST').def);
const sea = new T.Scene();
addCoastReefs(new SceneryGrid(sea), c, coastalRockMaterial());

it('keeps the tiled reefs offshore and clear of turbine piers and swept blades', () => {
  const towers = windFarm.filter(([, d]) => d < -16).map(([m, d, h, yaw]) => {
    const s = c.startS + m, base = new T.Vector3();
    c.pointAt(s, vergeOffset(c.fork, s, d), base);
    const r = h * .034;
    const hub = new T.Vector3(2.2 * r * Math.sin(yaw), h - .45, 2.2 * r * Math.cos(yaw)).add(base);
    return { base, hub, foot: r * 1.14, blade: h * .59 };
  });
  let waterGap = Infinity, turbineGap = Infinity, triangles = 0;
  const point = new T.Vector3(), proj = { s: 0, d: 0, i: 0 };
  const materials = new Set<T.Material>();
  for (const tile of sea.children) {
    expect(tile.children).toHaveLength(1);
    const mesh = tile.children[0] as T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>;
    const { position, color, uv } = mesh.geometry.attributes;
    expect(color.count).toBe(position.count);
    expect(uv.count).toBe(position.count);
    triangles += mesh.geometry.index!.count / 3;
    materials.add(mesh.material);
    let foot = Infinity, peak = -Infinity;
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i);
      const { s, d } = c.project(point.x, point.z, -1, proj);
      waterGap = Math.min(waterGap, -d - shoreline(s - c.startS));
      foot = Math.min(foot, point.y);
      peak = Math.max(peak, point.y);
      for (const t of towers) {
        turbineGap = Math.min(turbineGap, Math.hypot(point.x - t.base.x, point.z - t.base.z) - t.foot,
          point.distanceTo(t.hub) - t.blade);
      }
    }
    expect(foot).toBeLessThan(0);
    expect(peak).toBeGreaterThan(1);
  }
  expect(waterGap).toBeGreaterThan(2);
  expect(turbineGap).toBeGreaterThan(4);
  expect(materials.size).toBe(1);
  expect(triangles).toBeLessThan(25000);
});

it('closes the exposed rock faces with a consistent winding, including both arch ends', () => {
  for (const tile of sea.children) {
    const { index, attributes: { position } } = (tile.children[0] as T.Mesh).geometry;
    const edges = new Set<number>();
    for (let i = 0; i < index!.count; i++) {
      const a = index!.getX(i), b = index!.getX(i % 3 === 2 ? i - 2 : i + 1);
      // The open bases and the scattered foam triangles are at the waterline.
      if (Math.max(position.getY(a), position.getY(b)) < .15) continue;
      if (!edges.delete(b * position.count + a)) edges.add(a * position.count + b);
    }
    expect(edges.size).toBe(0);
  }
});

it('frames open water under the arch from the long route and renders both roof faces', () => {
  const eye = new T.Vector3(), opening = new T.Vector3();
  const s = c.startS + 1300;
  c.pointAt(s, 0, eye);
  eye.y = c.surface(s, 0) + 2;
  c.pointAt(c.startS + 1376, -63, opening);
  opening.y = 5;
  const ray = new T.Raycaster(eye, opening.clone().sub(eye).normalize(), 0, eye.distanceTo(opening) + 12);
  expect(ray.intersectObject(sea)).toHaveLength(0);
  ray.set(opening, new T.Vector3(0, 1, 0));
  const underside = ray.intersectObject(sea)[0].point.y;
  ray.set(opening.clone().setY(30), new T.Vector3(0, -1, 0));
  expect(ray.intersectObject(sea)[0].point.y).toBeGreaterThan(underside + 2);
});
