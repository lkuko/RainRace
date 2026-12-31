import * as T from 'three';
import { expect, it, vi } from 'vitest';
import { getRoute } from '../src/data/routes';
import { CANAL } from '../src/render/coast-bank';
import { roadMesh } from '../src/render/ground';
import { addScenery } from '../src/render/scenery';
import { cell, SceneryGrid } from '../src/render/scenery-grid';
import { windFarm } from '../src/render/scenery-infrastructure';
import { atmosphere } from '../src/render/weather';
import { coastOffset } from '../src/world/coast';
import { Course } from '../src/world/course';
import { roadClearance, vergeOffset } from '../src/world/fork';
import { Terrain } from '../src/world/terrain';

const c = new Course(getRoute('COAST').def);

it('keeps the tower bases off every road and spaces the swept discs apart', () => {
  const hubs: { p: T.Vector3; radius: number }[] = [];
  for (const [m, d, h] of windFarm) {
    const s = c.startS + m, p = new T.Vector3();
    c.pointAt(s, vergeOffset(c.fork, s, d), p);
    const near = c.project(p.x, p.z, -1, { s: 0, d: 0, i: 0 });
    expect(roadClearance(c.fork, near.s, near.d, c.hw)).toBeLessThan(-2);
    const radius = h * .59;
    for (const other of hubs) expect(p.distanceTo(other.p)).toBeGreaterThan(radius + other.radius);
    hubs.push({ p, radius });
  }
});

function coastalScene() {
  // Exercise the real geometry and vegetation layout, skipping only the canvas paint.
  const noop = () => {};
  const pen = { beginPath: noop, lineTo: noop, moveTo: noop, quadraticCurveTo: noop, stroke: noop,
    ellipse: noop, fill: noop, fillRect: noop, createLinearGradient: () => ({ addColorStop: noop }) };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => pen }) });
  const scene = new T.Scene();
  const road = roadMesh(c, new T.Texture(), new T.Texture());
  try {
    const { sea } = atmosphere(scene, new T.Texture(), c.def.id);
    const animate = addScenery(scene, c, new Terrain(c), road.geometry, sea);
    return { scene, road, animate };
  } finally {
    vi.unstubAllGlobals();
  }
}

const { scene, road, animate } = coastalScene();

it('raises the gauges with race time independently of the weather clock', () => {
  const gauge = scene.getObjectByName('Tide gauges')!;
  animate(15, 65);
  const low = gauge.position.y;
  animate(15, 83);
  expect(gauge.position.y).toBeGreaterThan(low);
});

it('plants both branches of the split on the rendered terrain, including the steep banks', () => {
  const matrix = new T.Matrix4(), point = new T.Vector3(), proj = { s: 0, d: 0, i: 0 };
  const ray = new T.Raycaster();
  ray.ray.direction.set(0, -1, 0);
  const stride = road.geometry.index!.count / (c.n - 1);
  const shoulder = new Set<number>(), causeway = new Set<number>();
  let sampled = 0, gap = -Infinity;
  scene.traverse(mesh => {
    if (!(mesh instanceof T.InstancedMesh) || !mesh.material.map) return;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      point.setFromMatrixPosition(matrix);
      const { s, d } = c.project(point.x, point.z, -1, proj);
      const m = s - c.startS;
      if (m > 1210 && m < 1580) {
        if (d > 6 && d < 9) shoulder.add(Math.floor(m / 40));
        if (Math.abs(d - coastOffset(m)) < 7.5) causeway.add(Math.floor(m / 40));
      }
      if (i % 7) continue;
      ray.ray.origin.set(point.x, 80, point.z);
      road.geometry.setDrawRange(Math.max(0, Math.floor(s) - 1) * stride, 3 * stride);
      const hit = ray.intersectObject(road)[0];
      gap = Math.max(gap, point.y - hit.point.y);
      sampled++;
    }
  });
  expect(shoulder.size).toBeGreaterThanOrEqual(8);
  expect(causeway.size).toBeGreaterThanOrEqual(8);
  expect(sampled).toBeGreaterThan(500);
  expect(gap).toBeLessThan(0);
});

it('leaves both forks and the wide passing lane free of low scenery', () => {
  const matrix = new T.Matrix4(), pt = new T.Vector3(), proj = { s: 0, d: 0, i: 0 };
  let closest = Infinity;
  scene.traverse(mesh => {
    if (!(mesh instanceof T.InstancedMesh)) return;
    const vertices = mesh.geometry.attributes.position;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      if (matrix.getMaxScaleOnAxis() < .25) continue; // Intentional loose gravel.
      pt.setFromMatrixPosition(matrix);
      const hint = c.project(pt.x, pt.z, -1, proj).i;
      for (let j = 0; j < vertices.count; j++) {
        pt.fromBufferAttribute(vertices, j).applyMatrix4(matrix);
        const { s, d } = c.project(pt.x, pt.z, hint, proj, 15);
        if (pt.y < c.surface(s, d) + 3) closest = Math.min(closest, -roadClearance(c.fork, s, d, c.hw));
      }
    }
  });
  expect(closest).toBeGreaterThan(.3);
  expect(Number.isFinite(closest)).toBe(true);
});

it('keeps the open drainage channel clear of banks, loose stones and plants', () => {
  const matrix = new T.Matrix4(), pt = new T.Vector3(), proj = { s: 0, d: 0, i: 0 };
  const { start, end, inner, outer, water } = CANAL;
  const { position, uv } = road.geometry.attributes;
  let bank = -Infinity, closest = Infinity;
  // Include the mesh columns bracketing the edges of the water.
  for (let i = 0; i < uv.count; i++) {
    const m = uv.getY(i), x = -uv.getX(i);
    if (m < start || m > end || x < inner - .1 || x > outer + .6) continue;
    bank = Math.max(bank, position.getY(i) - c.surface(c.startS + m, 0));
  }
  scene.traverse(mesh => {
    if (!(mesh instanceof T.InstancedMesh)) return;
    if (!mesh.material.map && !(mesh.geometry instanceof T.IcosahedronGeometry)) return;
    const { position } = mesh.geometry.attributes;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      pt.setFromMatrixPosition(matrix);
      const { s, d } = c.project(pt.x, pt.z, -1, proj);
      if (s - c.startS < start - 4 || s - c.startS > end + 4 || d < -16 || d > -5) continue;
      const hint = proj.i;
      for (let j = 0; j < position.count; j++) {
        pt.fromBufferAttribute(position, j).applyMatrix4(matrix);
        const { s, d } = c.project(pt.x, pt.z, hint, proj, 10);
        if (s - c.startS > start && s - c.startS < end) closest = Math.min(closest, Math.abs(d + (outer + inner) / 2));
      }
    }
  });
  expect(Number.isFinite(bank)).toBe(true);
  expect(bank).toBeLessThan(water);
  expect(closest).toBeGreaterThan((outer - inner) / 2);
  expect(Number.isFinite(closest)).toBe(true);
});

it('culls distant tiles along either world axis and rechecks the reflected camera', () => {
  const scene = new T.Scene(), grid = new SceneryGrid(scene);
  const sites = [new T.Vector3(-51, 0, -55), new T.Vector3(601, 0, -55), new T.Vector3(-51, 0, -655)];
  const tiles = sites.map(p => {
    const mesh = new T.Mesh();
    grid.add(cell(p), mesh);
    return mesh.parent!;
  });
  for (const [i, p] of sites.entries()) {
    const eye = new T.Camera();
    eye.matrixWorld.makeTranslation(p);
    scene.onBeforeRender({} as T.WebGLRenderer, scene, eye, new T.BufferGeometry(), new T.Material(), tiles[i] as T.Group);
    expect(tiles.map(tile => tile.visible)).toEqual(tiles.map((_, j) => i === j));
  }
});
