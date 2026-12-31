import * as T from 'three';
import { clamp, Noise2, rng, TAU } from '../core/math';
import type { Course } from '../world/course';
import { vergeOffset } from '../world/fork';
import { groundY } from './ground';
import { cell, indexedGeometry, type SceneryGrid } from './scenery-grid';

// Start, end, setback of the exposed face, peak height and bed inclination.
// Gaps frame the pipe works, rockfall chutes, turbine bases and split signs.
const outcrops = [
  [2, 53, 10, 7, -.18], [132, 176, 12, 11, .19], [256, 319, 10, 8, -.13],
  [377, 438, 14, 13, .22], [534, 569, 10, 9, -.14], [617, 687, 13, 13, .08],
  [729, 780, 11, 9, .13], [844, 861, 11, 8, -.2], [918, 990, 10, 16, -.24],
  [1008, 1064, 12, 10, .14], [1169, 1233, 13, 10, -.1], [1263, 1351, 10, 15, .2],
  [1458, 1534, 10, 14, -.16], [1557, 1615, 12, 9, -.09], [1640, 1660, 15, 7, .22],
  [1710, 1753, 11, 12, .15], [1808, 1823, 12, 7, -.15],
] as const;

// Fine mineral speckle and longer rain streaks share one small repeating map.
export function coastalRockMaterial() {
  const n = 128, r = rng(412), field = new Noise2(72), data = new Uint8Array(n * n * 4);
  for (let x = 0; x < n; x++) {
    const streak = r.range(173, 217);
    for (let y = 0; y < n; y++) {
      const i = (y * n + x) * 4;
      const vein = field.at(x / 9, y / 4);
      const weathering = field.fbm(x / 11 + .27 * vein, y / 38, 3);
      const value = clamp(streak + r.range(-76, 40) + vein * 54 + weathering * 136, 26, 255);
      data.fill(value, i, i + 3);
      data[i + 3] = 255;
    }
  }
  const tex = new T.DataTexture(data, n, n);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.anisotropy = 2;
  tex.needsUpdate = true;
  return new T.MeshLambertMaterial({ map: tex, vertexColors: true, flatShading: true });
}

/** Overlapping jointed blocks. Erosion recesses softer beds, with a dark
 * underside and a sunlit bevel on the next ledge. Each block has its own
 * fracture pattern but neighbours share bedding and a mineral palette. */
export function addCoastCliffs(grid: SceneryGrid, c: Course, material: T.MeshLambertMaterial) {
  if (c.def.id !== 'COAST') return;
  const r = rng(62871);
  const tiles = new Map<number, { xyz: number[]; rgb: number[]; uv: number[]; indices: number[] }>();
  const p = new T.Vector3();

  for (const [from, to, face, peak, dip] of outcrops) {
    const stone = new T.Color(r.pick([0x929497, 0x797f84, 0x918e83, 0x969384, 0x7c878b]));
    for (let m = from; m < to;) {
      const span = r.range(3.4, 8.1), depth = r.range(3, 5.7);
      const s = c.startS + m, d = face + depth + r.range(-.25, 2.8);
      const centre = vergeOffset(c.fork, s, d);
      c.pointAt(s, centre, p);
      const tile = cell(p);
      const data = tiles.get(tile) ?? { xyz: [], rgb: [], uv: [], indices: [] };
      tiles.set(tile, data);
      const { xyz, rgb, uv, indices } = data;
      const base = groundY(c, s, centre - depth * .73);
      const height = peak * (.42 + .58 * Math.sin(Math.PI * (m - from) / (to - from))) * r.range(.58, 1.16);
      const beds = r.next() < .2 ? 1 : Math.max(2, Math.round(height / r.range(1.9, 4.2)));
      const lean = r.range(-.37, .37), retreat = r.range(.04, .36);
      const tint = stone.clone().lerp(new T.Color(0x596870), r.range(.08, .48)).multiplyScalar(r.range(.79, 1.24));
      const moss = new T.Color(r.pick([0x7d8352, 0x636f4c, 0x858256]));
      const count = r.int(8, 12);
      const rim = Array.from({ length: count }, (_, i) => {
        const a = (i + r.range(-.23, .23)) * TAU / count;
        const split = r.next() < .22;
        return { x: Math.cos(a) * span * r.range(.74, 1.26), z: Math.sin(a) * depth * (split ? .57 : r.range(.78, 1)),
          fracture: r.range(-.24, .16), light: split ? .43 : r.range(.72, 1.22), seam: 0, erosion: 0 };
      });
      function ring(t: number, radius: number, light: number, cap = false) {
        const start = xyz.length / 3;
        for (const point of rim) {
          const k = (1 - .26 * t) * (1 + (radius - 1) * point.erosion) * r.range(.87, 1.08);
          const u = point.x * k + height * lean * t;
          const v = point.z * k + height * retreat * t;
          const at = s + u, side = vergeOffset(c.fork, at, d + v);
          c.pointAt(at, side, p);
          const y = base + ((t + point.seam) * (1 + point.fracture)) * height + dip * u + .16 * v;
          const elevation = t ? y : Math.min(y - 2.4, groundY(c, at, side) - 1.5);
          xyz.push(p.x, elevation, p.z);
          const shade = (radius < .96 && !cap ? light + .54 * (1 - point.erosion) : light) * point.light;
          const color = r.next() < (cap ? .84 : .08) ? moss : tint;
          rgb.push(color.r * shade, color.g * shade, color.b * shade);
          uv.push((at + .55 * side) * .26, (elevation + .42 * v) * .27);
        }
        for (let i = 0; i < count; i++) {
          const a = start + i, b = start + (i + 1) % count;
          if (t) indices.push(a - count, a, b - count, a, b, b - count);
          if (cap && i > 0 && i < count - 1) indices.push(start, b, a);
        }
      }
      ring(0, 1, .23);
      for (let layer = 1; layer < beds; layer++) {
        const t = (layer + r.range(-.18, .18)) / beds;
        for (const point of rim) {
          point.seam = r.range(-.16, .16) / beds;
          point.erosion = r.range(.03, 1.15);
        }
        ring(t - .09 / beds, 1, r.range(.82, 1.28));
        ring(t, .83, .31);
        ring(t + .06 / beds, 1.03, r.range(.67, 1.08));
      }
      for (const point of rim) point.seam = 0;
      ring(.89, .97, 1.08);
      ring(1, .81, .92, true);
      m += span * r.range(.8, 1.58);
    }
  }
  for (const [id, { xyz, indices, rgb, uv }] of tiles) {
    const geometry = indexedGeometry(xyz, indices, { rgb, uv });
    geometry.computeVertexNormals();
    const mesh = new T.Mesh(geometry, material);
    mesh.name = 'Coastal strata';
    grid.add(id, mesh);
  }
}
