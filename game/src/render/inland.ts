import * as T from 'three';
import { Noise2, rng, smooth, TAU, type Rng } from '../core/math';
import { addBoulders } from './boulders';
import type { Course } from '../world/course';
import { vergeOffset } from '../world/fork';
import { PINE, pineOffset } from '../world/pine';
import { quarryJunction } from '../world/quarry';
import { QUARRY, quarryBuffer, quarryCut } from '../world/quarry-route';
import type { Terrain } from '../world/terrain';
import { groundY } from './ground';
import { addPineSigns } from './pine-signs';
import { pine, foliage, undergrowth } from './vegetation';
import { batch, cell, indexedGeometry, SceneryGrid } from './scenery-grid';

const up = new T.Vector3(0, 1, 0);
const sides = [-1, 1];
const WHITE = 0xe9e8d4,
  COAL = 0x202629,
  RED = 0xba3824,
  IRON = 0x475256,
  STEEL = 0x9da4a3,
  YELLOW = 0xffb41a;
const BARK = 0x4c3727,
  TIMBER = 0x97673e,
  CUT = 0xe7b678;
type Point = [number, number, number];

export interface TrestlePost {
  metre: number;
  offset: number;
  /** Whether each of the two weathered rails reaches the next post. */
  rails: [boolean, boolean];
}

/** Sparse, irregular supports and missing rails read as weathered remnants.
 * All supports stay beyond the prepared riding surface. */
export function makeTrestleRunLayout(r: Rng, start: number, end: number, side: number, roadHalfWidth: number) {
  const posts: TrestlePost[] = [];
  let metre = start + r.range(0.6, 1.9);
  while (metre < end) {
    posts.push({
      metre,
      offset: side * (roadHalfWidth + r.range(1.2, 2.7)),
      rails: [false, false],
    });
    metre += r.range(4.2, 9.8);
  }
  for (let i = 0; i + 1 < posts.length; i++) {
    posts[i].rails = [r.next() > 0.3, r.next() > 0.46];
  }
  return posts;
}

/** Small props use one box and one cylinder draw per visible 100 m cell.
 * A local frame keeps buildings level even on a banked road. */
class District {
  readonly r: Rng;
  private readonly material = new T.MeshLambertMaterial();
  private readonly blocks = batch(new T.BoxGeometry(), this.material);
  private readonly pipes = batch(new T.CylinderGeometry(1, 1, 1, 10), this.material);
  private readonly axis = new T.Vector3();
  private readonly color = new T.Color();
  private readonly tmp = new T.Object3D();
  private readonly contacts = new Map<number, { positions: number[]; rgba: number[]; triangles: number[] }>();
  constructor(
    readonly grid: SceneryGrid,
    readonly course: Course,
  ) {
    this.r = rng(course.def.seed + 624);
  }
  at(m: number, d: number) {
    const s = m + this.course.startS;
    d = vergeOffset(this.course.fork, s, d);
    const p = new T.Vector3();
    this.course.pointAt(s, d, p);
    p.y = groundY(this.course, s, d);
    return p;
  }
  span(a: T.Vector3, b: T.Vector3, w: number, col: number, h?: number) {
    const obj = this.tmp;
    obj.position.lerpVectors(a, b, 0.5);
    const length = this.axis.subVectors(b, a).length();
    if (h === undefined) obj.quaternion.setFromUnitVectors(up, this.axis.normalize());
    else obj.lookAt(b);
    if (h === undefined) obj.scale.set(w, length, w);
    else obj.scale.set(w, h, length + 0.01);
    obj.updateMatrix();
    (h === undefined ? this.pipes : this.blocks).push(cell(obj.position), obj.matrix, this.color.setHex(col));
  }
  site(m: number, d: number, rotate = 0) {
    const yaw = this.course.yawAt(m + this.course.startS) + rotate;
    const origin = this.at(m, d);
    const point = (x: number, y: number, z = 0) => new T.Vector3(x, y, z).applyAxisAngle(up, yaw).add(origin);
    const box = (x: number, y: number, z: number, w: number, h: number, l: number, col: number) =>
      this.blocks.place(point(x, y, z), w, h, l, yaw, this.color.setHex(col));
    const bar = (a: Point, b: Point, w: number, col: number, h?: number) =>
      this.span(point(...a), point(...b), w, col, h);
    return { point, box, bar };
  }
  contact(m: number, d: number, radius: number, opacity: number) {
    const k = cell(this.at(m, d));
    let shade = this.contacts.get(k);
    if (!shade) {
      shade = { positions: [], rgba: [], triangles: [] };
      this.contacts.set(k, shade);
    }
    const { positions, rgba, triangles } = shade;
    const base = positions.length / 3;
    const vertex = (x: number, y: number, a: number) => {
      const p = this.at(m + x, d + y);
      positions.push(p.x, p.y + 0.045, p.z);
      rgba.push(0.008, 0.012, 0.014, a);
    };
    vertex(0, 0, opacity);
    for (let i = 0; i < 8; i++) {
      const t = (TAU * i) / 8;
      vertex(radius * Math.sin(t), radius * 0.86 * Math.cos(t), 0);
      triangles.push(base, base + 1 + i, base + 1 + ((i + 1) % 8));
    }
  }
  finish() {
    this.blocks.add(this.grid);
    this.pipes.add(this.grid);
    const mat = new T.MeshBasicMaterial({
      transparent: true,
      vertexColors: true,
      depthWrite: false,
      side: T.DoubleSide,
      forceSinglePass: true,
    });
    for (const [k, { positions, rgba, triangles }] of this.contacts) {
      this.grid.add(k, new T.Mesh(indexedGeometry(positions, triangles, { rgba }), mat));
    }
    this.contacts.clear();
  }
}

// Cut timber and metal straps are visible from the oncoming rider's side.
function logs(s: District, m: number, side: number) {
  const { bar, box } = s.site(m, side * 9);
  box(0, -0.24, 0, 2.7, 0.92, 4.5, BARK);
  for (let row = 0; row < 4; row++)
    for (let j = 0; j < 5 - row; j++) {
      const x = (j - 2 + row * 0.5) * 0.53,
        y = 0.44 + row * 0.47,
        z = s.r.range(2.8, 3.12);
      bar([x, y, -3], [x, y, z], 0.26, s.r.pick([BARK, 0x674535, 0x473a2e]));
      bar([x, y, z], [x, y, z + 0.03], 0.224, s.r.pick([CUT, 0xcf9855, 0xe1b889]));
      bar([x, y, z + 0.03], [x, y, z + 0.04], 0.13, 0xbf874f);
    }
  for (const x of [-1.39, 1.39])
    for (const z of [-1.9, 1.9]) {
      box(x, 0.58, z, 0.13, 2, 0.18, IRON);
      box(x, 1.5, z, 0.14, 0.16, 0.19, YELLOW);
    }
  s.contact(m, side * 9, 3, 0.75);
}

function station(s: District, m: number, side: number, tall: boolean) {
  const d = side * (tall ? 16 : 13);
  const { box, bar } = s.site(m, d, -side * 0.36);
  const h = tall ? 14 : 1.4;
  if (tall) {
    for (const i of sides) {
      for (const j of sides) bar([i * 2.9, -3, j * 2.9], [i * 1.95, h, j * 1.95], 0.24, BARK);
      for (let y = 0; y < h; y += 3.5) {
        const a = (y / h) * 1.0,
          b = a + 0.25;
        for (const j of sides) {
          bar([i * (2.9 - a), y, j * (2.9 - a)], [-i * (2.9 - b), y + 3.5, j * (2.9 - b)], 0.15, TIMBER, 0.18);
          bar([i * (2.9 - a), y, j * (2.9 - a)], [i * (2.9 - b), y + 3.5, -j * (2.9 - b)], 0.15, TIMBER, 0.18);
        }
        box(i * (2.9 - a), y, 0, 0.28, 0.26, 5.8 - 2 * a, TIMBER);
        box(0, y, i * (2.9 - a), 5.8 - 2 * a, 0.26, 0.28, TIMBER);
      }
    }
    bar([-1, -0.5, 1.4], [-1, h, 1.4], 0.065, STEEL);
    bar([0, -0.5, 1.4], [0, h, 1.4], 0.065, STEEL);
    for (let i = 0; i < 36; i++) box(-0.5, i * 0.4, 1.4, 1, 0.07, 0.065, STEEL);
  } else {
    box(0, -1, 0, 5.12, 4.52, 5.18, 0x52544c);
    for (let i = 0; i < 5; i++) box(0, 1.16 - i * 0.24, 3.65 + 0.22 * i, 2, 0.27, 0.38, TIMBER);
  }
  box(0, h - 0.1, 0, 7, 0.35, 7, BARK);
  box(0, h + 1.45, 0, 4.8, 2.95, 4.8, 0x883b29);
  for (const i of sides) {
    for (let k = -2; k <= 2; k++) {
      const panes = tall || k !== 0;
      box(k * 1.22, h + 1.44, i * 2.44, 0.095, 2.9, 0.11, CUT);
      box(i * 2.44, h + 1.44, k * 1.22, 0.11, 2.9, 0.095, CUT);
      box(i * 3.42, h + 0.5, k * 1.68, 0.13, 1.12, 0.13, BARK);
      box(k * 1.68, h + 0.5, i * 3.42, 0.13, 1.12, 0.13, BARK);
      if (k === 2) continue;
      const x = (k + 0.5) * 1.22;
      box(i * 2.42, h + 1.87, x, 0.08, 1.33, 1.1, 0x213338);
      box(i * 2.47, h + 1.84, x, 0.05, 1.08, 0.91, 0x78a2a5);
      box(x, h + 1.87, i * 2.42, 1.11, 1.34, 0.08, 0x213338);
      box(x, h + 1.84, i * 2.47, 0.91, 1.08, 0.05, panes ? 0xf6b154 : 0x6f9ca1);
    }
    box(0, h + 1.1, i * 3.42, 6.96, 0.11, 0.15, WHITE);
    box(i * 3.42, h + 1.1, 0, 0.15, 0.11, 6.96, WHITE);
    box(0, h + 2.84, i * 2.51, 5.18, 0.16, 0.16, WHITE);
    box(i * 2.51, h + 2.84, 0, 0.16, 0.16, 5.18, WHITE);
    bar([0, h + 4.15, 0], [i * 3.5, h + 2.76, 0], 7, RED, 0.24);
    bar([0, h + 4.02, 3.48], [i * 3.51, h + 2.63, 3.48], 0.22, WHITE, 0.2);
  }
  for (let row = 0; row < 5; row++) box(0, h + 3.05 + row * 0.21, 0, 5.43 - row * 1.05, 0.24, 4.78, TIMBER);
  if (!tall) {
    box(0, h + 1.14, 2.62, 1.36, 2.31, 0.2, IRON);
    box(0, h + 1.14, 2.76, 1.07, 2.18, 0.11, 0x365c54);
    box(1.57, h + 4.12, -0.58, 0.56, 2.35, 0.69, IRON);
    box(1.57, h + 5.31, -0.58, 0.7, 0.21, 0.83, COAL);
  } else {
    bar([0, h + 4, 0], [0, h + 8.1, 0], 0.073, STEEL);
    box(0, h + 7.95, 0, 0.27, 0.37, 0.27, RED);
    for (let y = 0; y < 4; y++) box(0, h + 5.78 + y * 0.52, 0, 1.85 - y * 0.36, 0.073, 0.073, IRON);
  }
  s.contact(m, d, 5.6, 0.83);
}

// Flowing water follows the same arc-length and elevation as the cut in groundY.
function creek(s: District) {
  const width = 256,
    height = 128;
  const rgba = new Uint8Array(width * height * 4);
  const r = rng(5503);
  const channels = Float32Array.from({ length: width * height }, () => r.next());
  const sample = (i: number, j: number) => channels[(j % height) * width + (i % width)];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const shore = Math.abs(y / height - 0.5) * 2;
      const i = 4 * (y * width + x),
        x0 = x + width + Math.round(Math.sin(y * 0.5) * 2);
      let brightness = 0;
      for (let k = 0; k < 7; k++) brightness += sample(x0 + k, y) / 7;
      const v = brightness * brightness * 150 - 38 + sample(x, y + 1) * 12;
      rgba[i] = Math.max(0, 59 + v - 26 * shore);
      rgba[i + 1] = 134 + v - 55 * shore;
      rgba[i + 2] = 143 + v - 65 * shore;
      rgba[i + 3] = 255;
    }
  const map = new T.DataTexture(rgba, width, height);
  map.wrapS = T.RepeatWrapping;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.colorSpace = T.SRGBColorSpace;
  map.needsUpdate = true;
  const water = new T.MeshBasicMaterial({ side: T.DoubleSide, map });
  for (let start = 402; start < 1048; start += 80) {
    const positions = [],
      uv = [],
      indices = [];
    for (let m = start; m <= Math.min(1048, start + 80); m++) {
      const n = positions.length / 3;
      for (const d of [-8.5, -17.5]) {
        const p = s.at(m, d);
        positions.push(p.x, s.course.surface(m + s.course.startS, 0) - 0.65, p.z);
        uv.push(m / 9, (d + 17.5) / 9);
      }
      if (n > 0) indices.push(n - 2, n - 1, n, n, n - 1, n + 1);
    }
    const geo = indexedGeometry(positions, indices, { uv });
    const creek = new T.Mesh(geo, water);
    creek.name = 'Forest creek';
    s.grid.add(cell(s.at(start + 30, -13)), creek);
  }

  for (const m of [446, 622, 798, 1028]) {
    const { bar, box } = s.site(m, 0);
    for (let j = 0; j <= 29; j++) box(-6.9 - j * 0.47, 0.29, 0, 0.452, 0.24, 3.7, j % 2 ? TIMBER : 0x855736);
    for (const i of sides) {
      const z = 1.7 * i;
      for (const x of [-7.1, -10.4, -13.7, -17, -20.3]) {
        box(x, 0.07, z, 0.28, 3.51, 0.29, BARK);
        box(x, 1.8, z, 0.3, 0.13, 0.31, CUT);
      }
      bar([-7.1, 1.56, z], [-20.3, 1.56, z], 0.19, TIMBER, 0.22);
      bar([-7.1, 0.89, z], [-20.3, 0.89, z], 0.12, BARK, 0.13);
    }
  }
  return (t: number) => {
    map.offset.x = t * 0.108;
  };
}

// At either merge a tree well clear of this cross-section can still lean
// across the next one. Measure room for its crown in the horizontal plane.
function forestClearance(c: Course) {
  const path: { x: number; z: number }[] = [];
  for (let m = PINE.entry; m <= PINE.exit; m++)
    path.push(c.pointAt(m + c.startS, pineOffset(m), { x: 0, z: 0 }));
  const signs = [PINE.brake, PINE.entry - 6, PINE.warning];
  return (m: number, d: number, p: T.Vector3) => {
    if (Math.abs(vergeOffset(c.fork, m + c.startS, d)) > PINE.bankLimit) return 0;
    let room = Math.abs(d) - c.hw - 1.05;
    // Reserve only the right-hand board and its post. Branches on the
    // approach and the opposite bank can still break up the sight line.
    if (d > 0 && signs.some(at => Math.abs(m - at) < 2.5)) room -= 1.8;
    if (d < 0 || m < PINE.entry - 12 || m > PINE.exit + 12) return room;
    let distance2 = Infinity;
    for (const q of path) distance2 = Math.min(distance2, (q.x - p.x) ** 2 + (q.z - p.z) ** 2);
    return Math.min(room, Math.sqrt(distance2) - PINE.width - PINE.buffer - .25);
  };
}

function forest(s: District, clearance: ReturnType<typeof forestClearance>) {
  const r = s.r;
  const cabins = [
    [31, 1],
    [569, 1],
    [1350, -1],
    [1713, 1],
  ];
  const lookouts = [
    [109, 1],
    [826, 1],
    [1523, -1],
  ];
  const clearings = [...cabins, ...lookouts];
  const woodpiles = [
    [72, 1],
    [193, -1],
    [301, 1],
    [387, 1],
    [648, 1],
    [851, 1],
    [1081, -1],
    [1197, 1],
    [1424, -1],
    [1736, -1],
  ];
  const trees = [625, 709, 850].map((base) => foliage(pine(r, base), true));
  const trunks = batch(
    new T.CylinderGeometry(0.004, 0.016, 1, 5, 1, true).translate(0, 0.5, 0),
    new T.MeshLambertMaterial({ color: BARK }),
  );
  for (const side of sides)
    for (let row = 0; row < (side > 0 ? 9 : 8); row++) {
      // An extra stand of pines frames the inner bank above the two gates.
      const inner = row === 8;
      for (let m = inner ? PINE.entry + 84 : -20; m < (inner ? PINE.exit - 84 : 1837); m += r.range(3.2, 6.8)) {
        const water = m > 392 && m < 1058 && side < 0;
        const d = side * (r.range(8.8, 11.8) + row * 4.6 + (water ? 12 : 0));
        if (row < 3 && clearings.some(([p, j]) => side === j && m > p - 37 && m < p + 10)) continue;
        if (row < 2 && woodpiles.some(([p, j]) => side === j && Math.abs(m - p) < 7)) continue;
        // Open glades at the water and the high ridge; retain the silhouetted crown line.
        if (m > 1050 && row < 6 && Math.sin(m * 0.016) * side < -0.52) continue;
        const h = r.range(9.5, 22) + row * 1.65 + 2 * Math.cos(m * 0.049);
        const p = s.at(m, d);
        const w = Math.min(h * r.range(0.29, 0.53), 2 * clearance(m, d, p));
        if (w < 2.7) continue;
        p.y -= Math.min(1.7, h * 0.082);
        const gold = r.next() < 0.072;
        const tint = new T.Color(gold ? 0xffbc58 : r.pick([0xe3eed5, 0xa8d2cf, 0xfcffbe, 0xd3f0ed]));
        tint.multiplyScalar(gold ? 2.3 : r.range(0.76, 1.54));
        const yaw = r.range(0, TAU);
        r.pick(trees).place(p, w, h, w, yaw, tint);
        const besideTrail = m > PINE.entry && m < PINE.exit && Math.abs(d - pineOffset(m)) < 11;
        if (row < 4 || besideTrail) trunks.place(p, h, h, h, yaw, tint);
        if (row < 2 || besideTrail) s.contact(m, d, Math.min(4, h * 0.22), 0.85);
      }
    }
  for (const group of [...trees, trunks]) group.add(s.grid);
  for (const [m, side] of cabins) station(s, m, side, false);
  for (const [m, side] of lookouts) station(s, m, side, true);
  for (const [m, side] of woodpiles) logs(s, m, side);

  // Weathered wooden supports and partial rails on exposed slopes. The gaps,
  // variable spacing and slight offsets follow the uneven bank instead of
  // forming a continuous, uniform boundary beside the rider.
  for (const [start, end, side] of [
    [512, 692, 1],
    [797, 864, 1],
    [930, 1030, 1],
    [1064, 1190, -1],
    [1300, 1430, 1],
    [1510, 1680, -1],
  ]) {
    const posts = makeTrestleRunLayout(r, start, end, side, s.course.hw);
    for (let i = 0; i < posts.length; i++) {
      const post = posts[i], { metre, offset } = post;
      const { box } = s.site(metre, offset, r.range(-0.07, 0.07));
      const height = r.range(1.45, 2.05);
      box(0, height * 0.43, 0, r.range(0.22, 0.31), height, r.range(0.21, 0.29), BARK);
      if (r.next() > 0.18) box(r.range(-0.035, 0.035), height * 0.89, 0, 0.24, 0.09, 0.26, CUT);
      const next = posts[i + 1];
      if (!next) continue;
      for (const [rail, y] of post.rails.map((present, rail) => [present, rail === 0 ? 0.58 : 1.04] as const)) {
        if (!rail) continue;
        const a = s.at(metre, offset), b = s.at(next.metre, next.offset);
        a.y += y;
        b.y += y;
        s.span(a, b, r.range(0.13, 0.18), r.next() > 0.82 ? BARK : TIMBER, r.range(0.14, 0.2));
      }
    }
  }
  return creek(s);
}

// One continuous sandstone face per side. Bedding runs through the folds
// and broken ledges at the same elevation, even as the canyon widens.
function sandstone(r: Rng) {
  const n = 256, data = new Uint8ClampedArray(n * n * 4);
  const layers = Array.from({ length: n }, () => r.range(-0.08, 0.08));
  const cracks = [28, 44, 117, 172, 213];
  const seams = [3, 12, 27, 51, 57, 81, 119, 123, 134, 145, 189, 214, 238];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const a = TAU * x / n, b = TAU * y / n;
      const u = (n + y + Math.round(2.5 * Math.sin(a + 0.6 * Math.sin(b)) + 1.6 * Math.sin(a * 3 + b) +
        0.6 * Math.sin(a * 9 + Math.sin(3 * b)))) % n;
      const split = x + 3 * Math.cos(b + a * 3) + Math.cos(b * 9);
      let fissure = 2;
      for (const f of cracks) fissure = Math.min(fissure, Math.abs(split - f));
      const band = seams.includes(u) ? -0.31 : seams.includes(u - 1) ? 0.2 : 0;
      const stain = Math.sin(6 * a + b) + Math.sin(13 * a + Math.cos(b)) + Math.sin(4 * b);
      const tone = 0.93 + band + layers[u] + 0.05 * stain + r.range(-0.07, 0.07)
        - 0.32 * smooth(1.7, 0, fissure) * smooth(-1, 0.4, Math.cos(3 * b + a));
      const i = (x + y * n) * 4;
      data[i] = 249 * tone;
      data[i + 1] = 139 * tone + 13 * Math.sin(4 * b) + band * 72;
      data[i + 2] = 102 * tone + 9 * Math.cos(7 * b);
      data[i + 3] = 255;
    }
  }
  const map = new T.DataTexture(new Uint8Array(data.buffer), n, n);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.colorSpace = T.SRGBColorSpace;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.magFilter = T.LinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  return new T.MeshLambertMaterial({ map, vertexColors: true, flatShading: true });
}

// The outer wall follows the trail through both junctions. Its two ends
// overlap the main wall on the shared apron, behind the left shoulder.
function canyonOpening(c: Course, m: number, side: number) {
  const trail = c.def.quarryCut;
  if (!trail && side > 0) return 0;
  if (trail && side < 0) return .65 * smooth(24, -9, Math.min(m, c.finishS - c.startS - m));
  const junction = quarryJunction(c.def, m + c.startS, c.finishS);
  return trail ? junction : junction * smooth(-17, 18, Math.min(m - QUARRY.split, QUARRY.merge - m));
}

function canyonEdge(c: Course, m: number, side: number) {
  const s = m + c.startS;
  return c.hw + (c.def.quarryCut && side < 0 ? 4.2 * quarryJunction(c.def, s, c.finishS) : quarryBuffer(c, s, side));
}

function canyon(s: District, material: T.Material) {
  const c = s.course, r = s.r;
  const relief = new Noise2(c.def.seed + 113);
  const start = -c.startS, end = c.n - 1 - c.startS;
  for (const side of sides) {
    function section(m: number) {
      const open = canyonOpening(c, m, side);
      if (open > .58) return [];
      const junction = c.def.quarryCut ? Math.min(m, c.finishS - c.startS - m)
        : side < 0 ? Math.min(Math.abs(m - QUARRY.split), Math.abs(m - QUARRY.merge)) : Infinity;
      const rise = smooth(.58, 0, open) * (.32 + .68 * smooth(48, 94, junction));
      const sample = (scale: number, seed: number) => relief.at(m / scale, seed + 1.7 * side);
      // The high bank changes sides. Tributary cuts break through to the
      // blue-red foothills and a second, more distant ridge behind them.
      const bank = side * relief.fbm(m / 125, 21.5, 3);
      const wall = smooth(-0.48, 0.52, bank + 0.65 * sample(51, 11) + 0.32 * sample(19, 15));
      const gully = smooth(0.28, 0.65, sample(14, 37));
      const fan = smooth(-0.35, 0.58, sample(18, 9));
      const edge = canyonEdge(c, m, side);
      const toe = edge + 2.3 + 3.6 * (1 - wall) + 2.1 * (1 + sample(14, 3)) - 1.6 * fan;
      const face = toe + 2.5 + fan * 3 + 5 * gully + 4 * (1 - wall);
      const height = Math.max(1.6, (4 + 23 * wall + 3 * sample(11, 1) + 1.6 * sample(4, 26)) * (1 - gully * 0.62));
      const ledge = 0.45 + 0.17 * sample(29, 7);
      const shelf = 0.5 + 3.8 * smooth(-0.5, 0.5, sample(19, 31));
      const base = s.at(m, side * toe);
      const foot = Math.abs(vergeOffset(c.fork, m + c.startS, side * toe));
      // Compress the distant ridges into the available bank. A straight
      // world-space extension crosses the next leg of a tight hairpin.
      const room = Math.max(2, (c.def.quarryCut ? 18 : 27) - foot);
      const rock = new T.Color(r.pick([0xffdec6, 0xffc8a4, 0xf9cabb, 0xfcdcbb]));
      const row: { p: T.Vector3; tint: T.Color; u: number; v: number }[] = [];
      const point = (d: number, y: number, light: number, color = rock) => {
        const p = new T.Vector3();
        const lateral = foot + room * (d - toe) / (room + d - toe);
        c.pointAt(m + c.startS, side * lateral, p);
        p.y = base.y - 2.5 + (y + 2.5) * rise;
        const u = (m + 0.58 * d) / 18;
        const v = p.y / 9 + 0.36 * sample(95, 19) + 0.045 * sample(12, 17);
        row.push({ p, tint: color.clone().multiplyScalar(light), u, v });
      };
      const talus = Math.min(height * 0.29, 0.9 + fan * 2.6);
      const rake = 1.3 + 3.6 * (1 - wall) + sample(11, 13);
      point(toe, -2.5, 0.45);
      point(toe + (face - toe) * 0.43, talus * 0.37, 0.98);
      point(face, talus, 0.54);
      point(face + rake * 0.28 + sample(5, 22), height * ledge, 0.85);
      point(face + rake * 0.26 - 0.35, height * (ledge + 0.045), 1.25);
      point(face + rake * 0.28 + shelf, height * (ledge + 0.09), 0.72);
      point(face + rake + shelf + sample(6, 4), height * 0.8, 0.93);
      point(face + rake + shelf + 0.5, height * 0.87, 1.24);
      point(face + rake + shelf + 2.8 + sample(9, 23), height, 1.35);
      point(37 + 2 * sample(12, 16), 2, 0.65);
      point(47 + 4 * sample(33, 12), 14 + 9 * sample(39, 26) + 3 * sample(7, 6), 0.92, new T.Color(0xffdfeb));
      point(55, 8, 0.64);
      point(68 + 4 * sample(49, 27), 20 + 10 * sample(48, 2) + 4 * sample(13, 8), 1.12, new T.Color(0xfad7ff));
      point(79, -3, 0.74);
      return row;
    }
    let m = start, last = section(m);
    while (m < end) {
      const limit = Math.min(end, m + 84);
      const positions = [], colors = [], uv = [], indices = [];
      const index = cell(s.at(m, side * c.hw));
      let connected = false;
      for (;;) {
        const offset = positions.length / 3;
        for (const { p, tint, u, v } of last) {
          positions.push(p.x, p.y, p.z);
          colors.push(tint.r, tint.g, tint.b);
          uv.push(u, v);
        }
        if (connected) {
          for (let i = 1; i < last.length; i++) {
            const b = offset + i, a = b - last.length;
            if (side > 0) indices.push(a - 1, a, b, a - 1, b, b - 1);
            else indices.push(a - 1, b, a, a - 1, b - 1, b);
          }
        }
        connected = last.length > 0;
        if (m >= limit) break;
        m = Math.min(end, m + r.range(1.3, 3.8));
        last = section(m);
      }
      if (!indices.length) continue;
      const geo = indexedGeometry(positions, indices, { rgb: colors, uv });
      geo.computeVertexNormals();
      const mesh = new T.Mesh(geo, material);
      mesh.name = 'Sandstone canyon';
      s.grid.add(index, mesh);
    }
  }
}

// Long blades curve out from a shaded crown. Turn the rosettes independently
// so that a clump has a broken silhouette from both riding views.
function yucca(r: Rng) {
  const positions = [], colors = [], indices = [];
  for (let i = 0; i < 24; i++) {
    const a = i * 2.4, x = Math.cos(a), z = Math.sin(a);
    const spread = (1 - i / 30) * r.range(0.68, 1);
    const h = (0.21 + i / 28) * r.range(0.8, 1.15);
    const k = positions.length / 3;
    const dx = x * spread * 0.45, dz = z * spread * 0.45;
    positions.push(0, 0, 0, dx + z * 0.09, 0.55 * h, dz - x * 0.09,
      dx - z * 0.09, 0.55 * h, dz + x * 0.09, x * spread, h, z * spread);
    colors.push(0.09, 0.14, 0.09, 0.61, 0.72, 0.44, 0.35, 0.58, 0.32, 1, 0.95, 0.61);
    indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  }
  const geo = indexedGeometry(positions, indices, { rgb: colors });
  geo.computeVertexNormals();
  return batch(geo, new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }));
}

function canyonVerge(
  s: District, rock: ReturnType<typeof batch>, grass: ReturnType<typeof batch>, shrub: ReturnType<typeof batch>,
) {
  // Texture detail changes should not move a boulder or a cluster of plants.
  const r = rng(s.course.def.seed + 792), rosette = yucca(r);
  const stone = new T.Object3D(), tint = new T.Color();
  const palette = [0xb54a2e, 0xd5623c, 0xff985a, 0xe0865d, 0x9c4436, 0xf4ae75];
  const c = s.course, start = 7 - c.startS, end = c.length - c.startS - 5;
  for (const side of sides) {
    // Fans of scree spill out from the wall. The largest pieces sit at
    // their source, with occasional chips scattered down to the gravel.
    for (let m = start; m < end; m += r.range(3.2, 18)) {
      const extent = r.range(2.6, 10), depth = r.range(4, 11);
      const size = r.range(0.55, 2.8), count = r.int(12, 38);
      const base = r.pick(palette);
      for (let i = 0; i < count; i++) {
        const u = r.next();
        const at = m + r.range(-extent, extent) * (1 - u * 0.65);
        if (canyonOpening(c, at, side) > .58) continue;
        const edge = canyonEdge(c, at, side) + .3;
        const d = side * (edge + .1 + u * depth);
        const radius = Math.min((Math.abs(d) - edge) * .56, 0.065 + size * u * Math.pow(r.next(), 2));
        const height = radius * r.range(0.36, 1.34);
        stone.position.copy(s.at(at, d));
        stone.position.y -= height * 0.17;
        stone.scale.set(radius, height, radius * r.range(0.55, 1.1));
        stone.rotation.set(r.range(-0.4, 0.4), r.range(0, TAU), r.range(-0.4, 0.4), 'YXZ');
        stone.updateMatrix();
        tint.setHex(r.next() < 0.48 ? base : r.pick(palette)).multiplyScalar(r.range(0.65, 1.52));
        rock.push(cell(stone.position), stone.matrix, tint);
        if (radius > 0.36) s.contact(at, d, radius * 1.38, 0.76);
      }
    }
    for (let m = start; m < end; m += r.range(8, 36)) {
      const centre = c.hw + r.range(1.1, 5.8), count = r.int(5, 21), span = r.range(1, 5.6);
      const dry = r.next() < 0.52;
      for (let i = 0; i < count; i++) {
        const at = m + r.range(-span, span), d = side * (centre + r.range(-1.75, 1.75));
        if (canyonOpening(c, at, side) > .58) continue;
        const edge = canyonEdge(c, at, side) + .3;
        const radius = Math.min(Math.abs(d) - edge, r.range(0.21, 1.15));
        if (radius < 0.19) continue;
        const p = s.at(at, d);
        p.y -= radius * 0.15;
        if (!dry && r.next() < 0.48) {
          tint.setHex(r.pick([0xafd391, 0x8abba8, 0xebdc8d])).multiplyScalar(r.range(0.9, 1.5));
          rosette.place(p, radius, radius * r.range(0.86, 1.64), radius, r.range(0, TAU), tint);
          s.contact(at, d, radius, 0.62);
        } else {
          const bush = !dry && r.next() < 0.42;
          tint.setHex(bush ? 0xe4e09c : 0xffcc86).multiplyScalar(r.range(1, 2.1));
          (bush ? shrub : grass).place(p, 2 * radius, radius * r.range(0.66, 1.53), 2 * radius, r.range(0, TAU), tint);
        }
      }
    }
  }
  rosette.add(s.grid);
}

function verges(s: District, clearance?: ReturnType<typeof forestClearance>, trail?: District) {
  const r = s.r;
  const grass = foliage(undergrowth(r, false), false);
  const shrub = foliage(undergrowth(r, true), false);
  const geo = new T.IcosahedronGeometry(1, 0);
  const points = geo.attributes.position;
  const shades = [];
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i),
      y = points.getY(i),
      z = points.getZ(i);
    const f = 1 + 0.16 * Math.sin(x * 2 + y * 5 - z * 3);
    points.setXYZ(i, x * f, y * f, z * f);
    const k = (y + 0.95) * 0.46 + 0.25;
    shades.push(k, k, k);
  }
  geo.computeVertexNormals();
  geo.setAttribute('color', new T.Float32BufferAttribute(shades, 3));
  const rock = batch(geo, new T.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  const palette = [0x6b785e, 0x69706b, 0x4b595c, 0x798170];
  const tone = new T.Color();
  if (!clearance) {
    canyonVerge(s, rock, grass, shrub);
    if (trail) canyonVerge(trail, rock, grass, shrub);
  } else for (const side of sides) {
    for (let m = -20; m < 1835; m += r.range(0.32, 0.68)) {
      const near = r.next() < 0.68;
      const shore = m > 399 && m < 1050 && side < 0;
      const d = side * (near ? r.range(6.42, 8.1) : r.range(8.8, shore ? 18 : 14));
      const p = s.at(m, d);
      const w = Math.min(near ? r.range(0.06, 0.57) : r.range(0.51, 2.4), clearance(m, d, p) * 0.76);
      if (w <= 0) continue;
      p.y -= w * 0.18;
      tone.setHex(r.pick(palette)).multiplyScalar(r.range(0.6, 1.5));
      rock.place(p, w, w * r.range(0.54, 1.15), w * r.range(0.76, 1.06), r.range(0, TAU), tone);
      if (w > 0.45) s.contact(m, d, w * 1.6, 0.8);
    }
    const plant = (m: number, d: number, bush: boolean, autumn: boolean) => {
      const p = s.at(m, d);
      const w = Math.min(r.range(0.46, bush ? 2.6 : 1.25), 2 * clearance(m, d, p));
      if (w < .12) return;
      p.y -= 0.15 * w;
      tone.setHex(autumn ? 0xf4af66 : r.pick([0xcae1ce, 0xfdf8ac, 0xc8edac])).multiplyScalar(r.range(0.66, 1.6));
      (bush ? shrub : grass).place(p, w, w * r.range(0.4, 0.89), w, r.range(0, TAU), tone);
    };
    for (let m = -20; m < 1837; m += 0.22 * r.range(0.5, 1.5)) {
      const bush = r.next() < 0.23;
      const d = side * (6.2 + Math.pow(r.next(), 1.7) * (bush ? 5.9 : 3.4));
      if (d < -8.85 && m > 400 && m < 1050) continue;
      plant(m, d, bush, false);
    }
    // Follow the full fork. The local clearance keeps the bracken off
    // both riding surfaces as the two shoulders converge.
    for (let m = PINE.entry; m < PINE.exit; m += r.range(.17, .66)) {
      const d = pineOffset(m) + side * (PINE.width + r.range(1.3, 4.8));
      if (d < s.course.hw + 1.4) continue;
      plant(m, d, r.next() < .26, Math.sin(m * .22) + r.next() > 1.25);
    }
  }
  for (const group of [grass, shrub, rock]) group.add(s.grid);
}

export function addInland(scene: T.Scene, course: Course, _terrain: Terrain): (time: number) => void {
  const s = new District(new SceneryGrid(scene), course);
  if (course.def.id === 'PINE') {
    const clearance = forestClearance(course);
    const animate = forest(s, clearance);
    addPineSigns(scene, course);
    verges(s, clearance);
    s.finish();
    return animate;
  }
  const trail = new District(s.grid, quarryCut(course));
  const material = sandstone(s.r);
  canyon(s, material);
  canyon(trail, material);
  addBoulders(s.grid, course);
  verges(s, undefined, trail);
  trail.finish();
  s.finish();
  return () => {};
}
