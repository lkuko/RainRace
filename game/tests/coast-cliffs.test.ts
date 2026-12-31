import * as T from 'three';
import { expect, it } from 'vitest';
import { getRoute } from '../src/data/routes';
import { addCoastCliffs, coastalRockMaterial } from '../src/render/coast-cliffs';
import { groundY } from '../src/render/ground';
import { SceneryGrid } from '../src/render/scenery-grid';
import { Course } from '../src/world/course';
import { roadClearance, vergeOffset } from '../src/world/fork';

it('anchors the headlands above the inland verge and leaves all lanes and rockfall chutes clear', () => {
  const c = new Course(getRoute('COAST').def);
  const scene = new T.Scene();
  addCoastCliffs(new SceneryGrid(scene), c, coastalRockMaterial());
  const p = { s: 0, d: 0, i: 0 }, visible = new Set<number>();
  let roadGap = Infinity, setback = Infinity, chuteGap = Infinity, triangles = 0;
  const materials = new Set<T.Material>();
  scene.traverse(mesh => {
    if (!(mesh instanceof T.Mesh)) return;
    const { position, color, uv } = mesh.geometry.attributes;
    expect(color.count).toBe(position.count);
    expect(uv.count).toBe(position.count);
    triangles += mesh.geometry.index.count / 3;
    materials.add(mesh.material);
    let foot = Infinity;
    for (let i = 0; i < position.count; i++) {
      const { s, d } = c.project(position.getX(i), position.getZ(i), -1, p);
      const m = s - c.startS, h = position.getY(i) - groundY(c, s, d);
      foot = Math.min(foot, h);
      if (h > 3) visible.add(Math.floor(m / 200));
      roadGap = Math.min(roadGap, -roadClearance(c.fork, s, d, c.hw));
      setback = Math.min(setback, d - vergeOffset(c.fork, s, 8.55));
      chuteGap = Math.min(chuteGap, Math.abs(m - 508), Math.abs(m - 890));
    }
    expect(foot).toBeLessThan(-1);
  });
  expect(visible.size).toBeGreaterThanOrEqual(9);
  expect(roadGap).toBeGreaterThan(3);
  expect(setback).toBeGreaterThan(1);
  expect(chuteGap).toBeGreaterThan(11);
  expect(materials.size).toBe(1);
  expect(triangles).toBeLessThan(30000);
});
