import * as T from 'three';
import { describe, expect, it, vi } from 'vitest';
import { rng } from '../src/core/math';
import { getRoute } from '../src/data/routes';
import { addInland, makeTrestleRunLayout } from '../src/render/inland';
import { Course } from '../src/world/course';
import { forkOffset, FORK_WIDTH } from '../src/world/fork';
import { PINE, pineOffset } from '../src/world/pine';
import { Terrain } from '../src/world/terrain';

vi.mock(import('../src/render/vegetation'), async (original) => ({
  ...await original(), pine: () => new T.CanvasTexture(), undergrowth: () => new T.CanvasTexture(),
}));

describe('松岭林道木质坡岸布局', () => {
  it('is repeatable, irregular, and keeps every support outside the riding surface', () => {
    const halfWidth = getRoute('PINE').def.hw;
    const layout = () => makeTrestleRunLayout(rng(923 + 624), 409, 560, 1, halfWidth);
    const posts = layout();

    expect(layout()).toEqual(posts);
    expect(posts.length).toBeGreaterThan(14);
    expect(posts.every(({ offset }) => Math.abs(offset) > halfWidth)).toBe(true);
    expect(posts.every(({ offset }) => Math.abs(offset) < halfWidth + 2.71)).toBe(true);

    const gaps = posts.slice(1).map((post, i) => post.metre - posts[i].metre);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeGreaterThan(4);
    expect(posts.some(({ rails }) => !rails[0] || !rails[1])).toBe(true);
    expect(posts.some(({ rails }) => rails[0] && rails[1])).toBe(true);
  });
});

it('keeps foliage on the approaches to signs and leaves room for the shortcut and bridge', () => {
  const c = new Course(getRoute('PINE').def);
  const scene = new T.Scene();
  addInland(scene, c, new Terrain(c));
  // Both shoulders used to be stripped for 16 m ahead of a single board.
  const approaches = [-1, 1].map(side => c.pointAt(c.startS + PINE.brake - 10, side * 7.5, new T.Vector3()));
  const foliage = [0, 0];
  const trail: { x: number; z: number; s: number }[] = [];
  for (let m = PINE.entry; m <= PINE.exit; m++) {
    const s = c.startS + m;
    trail.push({ ...c.pointAt(s, pineOffset(m), { x: 0, z: 0 }), s });
  }
  for (let s = c.fork.start; s <= c.fork.end; s++)
    trail.push({ ...c.pointAt(s, forkOffset(c.fork, s), { x: 0, z: 0 }), s });
  const nearest = [Infinity, Infinity], banks = [0, 0], mat = new T.Matrix4();
  scene.traverse(mesh => {
    // The forest is batched into cells. Gate poles are intentional obstacles.
    if (!(mesh instanceof T.InstancedMesh)) return;
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, mat);
      const e = mat.elements;
      if (mesh.material instanceof T.MeshBasicMaterial && mesh.material.map) {
        for (const [side, p] of approaches.entries())
          if (Math.hypot(e[12] - p.x, e[14] - p.z) < 2.4) foliage[side]++;
      }
      let distance = 20 ** 2, at = -1, dx = 0, dz = 0;
      for (const q of trail) {
        const x = e[12] - q.x, z = e[14] - q.z, dd = x * x + z * z;
        if (dd < distance) { distance = dd; at = q.s; dx = x; dz = z; }
      }
      if (at < 0) continue;
      // Project the footprint toward the trail. A rail can be 8 m long
      // along the verge but project only a few centimetres across it.
      const length = Math.sqrt(distance);
      let reach = 0;
      for (let j = 0; j < pos.count; j++) {
        const x = pos.getX(j), y = pos.getY(j), z = pos.getZ(j);
        const vx = e[0] * x + e[4] * y + e[8] * z, vz = e[2] * x + e[6] * y + e[10] * z;
        reach = Math.max(reach, -(vx * dx + vz * dz) / length);
      }
      const bridge = Number(at >= c.fork.start);
      nearest[bridge] = Math.min(nearest[bridge], length - reach);
      if (!bridge && distance < 12 ** 2 && mesh.material instanceof T.MeshBasicMaterial && Math.abs(e[5]) > 7) {
        const d = -(e[12] - c.x[at]) * c.tz[at] + (e[14] - c.z[at]) * c.tx[at];
        banks[Number(d > pineOffset(at - c.startS))]++;
      }
    }
  });
  expect(nearest[0]).toBeGreaterThan(PINE.width + PINE.buffer);
  expect(nearest[1]).toBeGreaterThan(FORK_WIDTH);
  expect(Math.min(...foliage)).toBeGreaterThan(0);
  expect(Math.min(...banks)).toBeGreaterThan(20);
});

it('keeps the creek on the far bank, clear of bridge decks, pilings and rails', () => {
  const c = new Course(getRoute('PINE').def), scene = new T.Scene();
  addInland(scene, c, new Terrain(c));
  let clear = Infinity, rows = 0;
  const p = { s: 0, d: 0, i: 0 };
  scene.traverse(mesh => {
    if (!(mesh instanceof T.Mesh) || mesh.name !== 'Forest creek') return;
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      c.project(pos.getX(i), pos.getZ(i), -1, p);
      if (p.s < c.fork.start || p.s > c.fork.end) continue;
      clear = Math.min(clear, forkOffset(c.fork, p.s) - FORK_WIDTH - p.d);
      rows++;
    }
  });
  expect(rows).toBeGreaterThan(300);
  expect(clear).toBeGreaterThan(5);
});
