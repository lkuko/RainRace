import * as T from 'three';
import { rng, TAU } from '../core/math';
import type { Course } from '../world/course';
import { cell, indexedGeometry, type SceneryGrid } from './scenery-grid';

// Distance along the main road, distance out to sea, half-length and height.
// Leave channels open through the wind farm and between opposing hairpins.
const shoals = [
  [94, 37, 8, 4], [191, 43, 7, 11], [92, 72, 12, 15], [410, 66, 11, 4],
  [436, 122, 16, 13], [469, 68, 14, 17], [483, 147, 31, 24],
  [568, 52, 12, 12], [664, 50, 11, 16], [749, 56, 10, 5], [640, 80, 8, 7],
  [1063, 144, 29, 21], [1093, 64, 12, 12], [1231, 59, 10, 6],
  [1345, 132, 21, 19], [1454, 45, 8, 5], [1480, 101, 22, 16],
  [1658, 122, 9, 9], [1713, 37, 8, 5], [1765, 64, 12, 14], [1828, 93, 23, 17],
];

export function addCoastReefs(grid: SceneryGrid, c: Course, material: T.MeshLambertMaterial) {
  if (c.def.id !== 'COAST') return;
  const r = rng(1659), centre = new T.Vector3(), tint = new T.Color();
  const tiles = new Map<number, { xyz: number[]; rgb: number[]; uv: number[]; indices: number[] }>();
  const wet = 0x354650, slate = 0x67757d, seam = 0x87918d, lichen = 0x88894b;

  function formation(m: number, offshore: number, angle: number) {
    c.pointAt(c.startS + m, -offshore, centre);
    const key = cell(centre);
    if (!tiles.has(key)) tiles.set(key, { xyz: [], rgb: [], uv: [], indices: [] });
    const { xyz, rgb, uv, indices } = tiles.get(key)!;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    function vertex(x: number, y: number, z: number, color: number, light = 1) {
      xyz.push(centre.x + x * cos - z * sin, y, centre.z + z * cos + x * sin);
      uv.push(.14 * x + .092 * z, .18 * y - .06 * z);
      tint.setHex(color).multiplyScalar(light * r.range(.76, 1.17));
      rgb.push(tint.r, tint.g, tint.b);
      return xyz.length / 3 - 1;
    }
    function join(a: number[], b: number[]) {
      for (let i = 0; i < a.length; i++) {
        const j = (i + 1) % a.length;
        indices.push(a[i], b[i], a[j], a[j], b[i], b[j]);
      }
    }
    function cap(section: number[]) {
      for (let i = 1; i < section.length - 1; i++) indices.push(section[0], section[i], section[i + 1]);
    }
    // Keep the same fractures through consecutive beds of rock. The lowest
    // shelf is undercut, with an irregular lip of foam where the water meets it.
    function stack(x: number, z: number, w: number, h: number) {
      const depth = r.range(.42, .88), lean = r.range(-.28, .28), tilt = r.range(-.22, .22);
      const n = r.int(7, 10), cap = r.range(.29, .71);
      const cracks = Array.from({ length: n }, (_, i) => {
        const angle = TAU * (i + r.range(-.28, .28)) / n, radius = r.range(.76, 1.08);
        return { u: Math.cos(angle) * radius, v: Math.sin(angle) * radius * depth, shade: r.range(.67, 1.17) };
      });
      const shelf = Math.min(h * .22, .68);
      function bed(y: number, width: number, color: number) {
        const t = Math.max(0, y / h);
        return cracks.map(({ u, v, shade }) => {
          const scale = width * r.range(.93, 1.08);
          return vertex(x + w * (u * scale + t * lean), y * (1 + tilt * u + r.range(-.08, .08)),
            z + w * v * scale, color, shade);
        });
      }
      let ring = bed(-1, 1.03, wet);
      const layers = [[shelf, .97, wet], [shelf * 1.32, .81, wet]];
      if (h > 3) layers.push([h * .48, .82, slate], [h * .53, .75, seam]);
      layers.push([h * .83, cap + .14, slate], [h * .94, cap, h > 5 ? lichen : seam]);
      for (const [y, width, color] of layers) {
        const next = bed(y, width, color);
        join(ring, next);
        ring = next;
      }
      const crest = vertex(x + w * lean, h, z, h > 5 ? lichen : slate);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        indices.push(ring[i], crest, ring[j]);
        if (r.next() < .34) continue;
        const foam = (k: number, radius: number) => vertex(
          x + radius * cracks[k].u, r.range(.04, .13), z + radius * cracks[k].v, 0xbae2dc);
        indices.push(foam(i, w * .87), foam(j, w + .48), foam(i, w + r.range(.15, 1.23)));
      }
    }
    return { stack, vertex, join, cap };
  }

  for (const [m, offshore, w, h] of shoals) {
    const { stack } = formation(m, offshore, r.range(-1.4, 1.4));
    stack(0, 0, w * .75, h);
    for (const side of [-1, 1]) {
      stack(side * w * .61, w * r.range(-.25, .25), w * r.range(.39, .6), h * r.range(.32, .86));
      stack(side * w * r.range(1, 1.48), w * r.range(-.47, .47), w * .29, h * r.range(.12, .35));
    }
    for (let i = 0; i < 4; i++)
      stack(w * r.range(-1, 1), w * r.range(.5, .92) * r.sign(), w * r.range(.08, .24), r.range(.4, 1.6));
  }

  // A wave-cut arch faces the approach to the long route. Sweep a closed
  // cross-section over the opening so the sky is visible through the rock.
  const { stack, join, vertex, cap } = formation(1376, 63, .91);
  let previous: number[] = [];
  for (const [x, base, top, depth] of [
    [-22, -2, 3, 3], [-17, -2, 15, 7], [-11, -2, 17, 8], [-8, -2, 19, 7],
    [-7, 6, 18, 6], [-4, 9, 17, 5], [1, 11, 19, 6], [6, 9, 16, 5],
    [9, 4, 15, 6], [11, -2, 14, 7], [16, -2, 12, 6], [21, -2, 6, 4],
  ]) {
    const rock = (t: number, z: number, color: number) =>
      vertex(x, base + (top - base) * t, z * depth * r.range(.86, 1.13), color);
    const section = [
      rock(0, -.58, wet), rock(.03, .68, wet), rock(.27, 1, slate), rock(.81, .86, seam),
      rock(.96, .64, lichen), rock(1, -.66, lichen), rock(.76, -.92, slate), rock(.19, -1, wet),
    ];
    if (previous.length) join(previous, section);
    else cap(section);
    previous = section;
  }
  cap(previous.reverse());
  stack(-21, 0, 7, 11);
  stack(20, 0, 8, 8);
  stack(-14, 6, 6, 4);
  stack(24, 8, 5, 2);

  for (const [id, { xyz, rgb, uv, indices }] of tiles) {
    const geometry = indexedGeometry(xyz, indices, { rgb, uv });
    geometry.computeVertexNormals();
    const mesh = new T.Mesh(geometry, material);
    mesh.name = 'Offshore reefs';
    grid.add(id, mesh);
  }
}
