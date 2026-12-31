import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng, smooth } from '../core/math';
import type { Course } from '../world/course';
import { FORK_WIDTH, forkOffset } from '../world/fork';
import { QUARRY, quarryBuffer, quarryCut } from '../world/quarry-route';
import { paint } from './geometry';
import { groundY } from './ground';
import { indexedGeometry } from './scenery-grid';

const iron = 0x59443a, ink = 0x211e21, ivory = 0xfff5d6, red = 0xeb2821;
const purple = 0x604add, blue = 0x0094d8, orange = 0xff811b;

// The shared apron has no bank of its own. Start the two inner lips only
// beyond the last overlap, leaving the whole Y open for a late turn.
function splitBanks(scene: T.Scene, main: Course, cut: Course) {
  const pos: number[] = [], indices: number[] = [], rgb: number[] = [];
  const r = rng(792), p = new T.Vector3(), tint = new T.Color();
  function vertex(point: T.Vector3, color: number, stride: number, connect: boolean) {
    pos.push(point.x, point.y, point.z);
    tint.setHex(color).multiplyScalar(r.range(.72, 1.24));
    rgb.push(tint.r, tint.g, tint.b);
    if (connect) {
      const a = pos.length / 3 - 1, b = a - stride;
      indices.push(a - 1, b - 1, a, a, b - 1, b);
    }
  }
  function bank(c: Course, side: number, start: number, end: number) {
    const profile = [[.06, -.08, 0x552f25], [.24, .13, 0xffca80], [.55, .32, 0xea9653],
      [1.1, .43, 0xb95830], [1.8, .13, 0x923f28], [2.2, -.32, 0x622e21]];
    for (let m = start; m <= end; m += .5) {
      const s = c.startS + m, edge = c.hw + quarryBuffer(c, s, side);
      const taper = smooth(start, start + (c === cut ? 1 : 4), m) * smooth(end, end - (side < 0 && c === main ? 1 : 6), m);
      const height = taper * r.range(.82, 1.17);
      for (let i = 0; i < profile.length; i++) {
        const [offset, lift, color] = profile[i];
        const d = side * (edge + offset * r.range(.92, 1.08));
        c.pointAt(s, d, p);
        p.y = groundY(c, s, d) + lift * height - .25 * (1 - taper);
        vertex(p, color, profile.length, i > 0 && m > start);
      }
    }
  }
  bank(main, 1, QUARRY.split - 22, QUARRY.split + 57);
  bank(main, -1, QUARRY.split - 20, QUARRY.split + 12.5);
  bank(cut, -1, 14.5, 60);

  // Span the actual gap, starting where the two usable shoulders part.
  // A flat patch behind the nose would look like a third way through.
  const a = new T.Vector3(), b = new T.Vector3();
  const colors = [0x552f25, 0xffca80, 0xe88c4a, 0xb85a39, 0x923f28];
  for (let i = 0; i <= 66; i++) {
    const s = main.startS + QUARRY.split + 30 + i / 2, t = cut.startS + 29.5 + i / 2;
    const outer = -main.hw - quarryBuffer(main, s, -1) - .07, inner = cut.hw + quarryBuffer(cut, t, 1) + .07;
    main.pointAt(s, outer, a);
    cut.pointAt(t, inner, b);
    a.y = groundY(main, s, outer);
    b.y = groundY(cut, t, inner);
    const width = a.distanceTo(b), shoulder = Math.min(.12, .37 / width);
    const taper = smooth(0, 6, i) * smooth(66, 46, i);
    for (let j = 0; j < 9; j++) {
      const k = Math.min(j, 8 - j);
      const offset = k === 4 ? .5 : k * shoulder;
      p.lerpVectors(a, b, j > 4 ? 1 - offset : offset);
      p.y += (k * .23 * r.range(.8, 1.18) + (k === 4 ? .48 : 0)) * taper - .08 - .24 * (1 - taper);
      vertex(p, colors[k], 9, i > 0 && j > 0);
    }
  }
  const geo = indexedGeometry(pos, indices, { rgb });
  geo.computeVertexNormals();
  const banks = new T.Mesh(geo, new T.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: T.DoubleSide }));
  banks.name = 'Quarry split banks';
  scene.add(banks);
}

/** All permanent signs share two draws. Reflective film stays readable in the
 * headlight beam and still fades into the dust at the far end of a bend. */
export function addQuarrySigns(scene: T.Scene, main: Course) {
  if (main.def.id !== 'QUARRY' || main.def.quarryCut) return;
  const cut = quarryCut(main);
  splitBanks(scene, main, cut);
  const { split, merge, brakes, water, dust, fall, cutFall } = QUARRY;
  const metal: T.BufferGeometry[] = [], film: T.BufferGeometry[] = [];
  const base = new T.Vector3();
  let yaw = 0;
  function site(c: Course, m: number, side: number, clearance: number) {
    const s = c.startS + m, branch = forkOffset(c.fork, s) * side;
    const buffer = quarryBuffer(c, s, side);
    const width = branch > 0 ? Math.max(c.hw + buffer, branch + FORK_WIDTH) : c.hw + buffer;
    const d = side * (width + clearance);
    c.pointAt(s, d, base);
    base.y = groundY(c, s, d);
    const eye = c.pointAt(s - 22, 0, { x: 0, z: 0 });
    yaw = Math.atan2(eye.x - base.x, eye.z - base.z);
  }
  function part(g: T.BufferGeometry, color: number, pieces = film) {
    g.deleteAttribute('uv');
    g.rotateY(yaw).translate(base.x, base.y, base.z);
    pieces.push(paint(g, color));
  }
  function plate(w: number, h: number, y: number, z: number, color: number) {
    part(new T.BoxGeometry(w, h, .08).translate(0, y, z), color);
  }
  function symbol(points: [number, number][], y: number, color: number, z = .2, side = 1) {
    const shape = new T.Shape(points.map(([x, h]) => new T.Vector2(x * side, h)));
    part(new T.ShapeGeometry(shape).translate(0, y, z), color);
  }
  function post(top: number, color: number) {
    part(new T.BoxGeometry(.15, top + .48, .15).translate(0, top / 2 - .24, 0), iron, metal);
    part(new T.BoxGeometry(.17, .32, .17).translate(0, .89, 0), color);
    part(new T.BoxGeometry(.175, .085, .175).translate(0, .64, 0), ivory);
  }

  // A narrower violet arrow identifies the short left branch before the split.
  site(main, split - 22, -1, 1.71);
  post(2.72, purple);
  plate(2.96, 1.94, 2.17, .12, ink);
  part(new T.PlaneGeometry(1.37, 1.79).translate(-.72, 2.17, .17), purple);
  symbol([[-.3, -.68], [-.3, -.12], [-.86, .44], [-.62, .68], [-1.24, .68],
    [-1.24, .06], [-1.04, .26], [-.58, -.2], [-.58, -.68]], 2.17, ivory);
  symbol([[.5, -.68], [.94, -.68], [.94, .12], [1.27, .12], [.72, .73],
    [.17, .12], [.5, .12]], 2.17, ivory);

  // Mirror both the location and the falling-rock pictogram with the source.
  function warning(c: Course, m: number, side: number) {
    site(c, m - 56, side, 1.43);
    post(2.34, red);
    symbol([[-1.19, -.78], [1.19, -.78], [0, 1.3]], 2.04, red, .1);
    symbol([[-.92, -.61], [.92, -.61], [0, 1]], 2.04, ivory, .12);
    symbol([[.15, .57], [.15, .17], [.35, -.08], [.32, -.52], [.78, -.52]], 2.04, ink, .14, side);
    for (const [x, y, r] of [[-.04, .24, .108], [-.17, -.08, .14], [-.43, -.39, .17]])
      part(new T.CircleGeometry(r, 5).translate(x * side, 2.04 + y, .15), ink);
  }
  warning(main, fall, 1);
  warning(cut, cutFall, -1);

  // Follow the same half-metre lateral samples as the eroded road. Paint
  // only the braking points, leaving the rest of the mud free of lane lines.
  for (const m of brakes) {
    const band = new T.PlaneGeometry(main.hw * 2, .94, main.hw * 4, 2);
    const p = band.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const d = p.getX(i), s = main.startS + m + p.getY(i);
      main.pointAt(s, d, base);
      p.setXYZ(i, base.x, groundY(main, s, d) + .018, base.z);
    }
    film.push(paint(band.deleteAttribute('uv'), red));
    for (const side of [-1, 1]) {
      site(main, m, side, .64);
      post(1.19, red);
    }
  }

  site(main, water[0] - 28, 1, 1.25);
  post(2.34, blue);
  plate(1.8, 1.36, 1.96, .12, blue);
  for (const y of [1.78, 2.12]) {
    const wave: [number, number][] = [];
    for (let i = -8; i <= 8; i++) wave.push([i * .09, .083 * Math.sin(i * Math.PI / 4)]);
    const lower = wave.map(([x, h]): [number, number] => [x, h - .114]);
    symbol([...wave, ...lower.reverse()], y, ivory);
  }
  for (let m = water[0]; m <= water[1]; m += 34) {
    for (const side of [-1, 1]) { site(main, m, side, .52); post(1.19, blue); }
  }
  // Match the sign above: pale reflectors continue straight, violet curves
  // left. The striped nose sits entirely on the island between the wheel paths.
  for (const m of [0, 12, 24, 36, 48]) {
    site(main, split + m, 1, .52);
    post(1.19, ivory);
    if (m >= 36) { site(main, split + m, -1, .52); post(1.19, ivory); }
  }
  site(main, split + 32, -1, 1.15);
  post(1.64, orange);
  plate(.84, 1.28, 1.11, .12, ink);
  for (const y of [.84, 1.33])
    symbol([[-.39, -.29], [0, .02], [.39, -.29], [.39, 0], [0, .31], [-.39, 0]], y, orange);
  for (const m of [17, 24, 31, 39, 49, 60]) {
    site(cut, m, -1, .55);
    post(1.19, purple);
    if (m >= 39) { site(cut, m, 1, .55); post(1.19, purple); }
  }
  for (let m = 76; m < cut.finishS - cut.startS - 42; m += 34) {
    if (Math.abs(m - cutFall + 56) < 10) continue;
    for (const side of [-1, 1]) { site(cut, m, side, .55); post(1.19, purple); }
  }

  // More frequent orange chevrons through the dust. The outer bank shifts
  // with the bridge fork so a post never occupies the diverging wheel line.
  function chevron(m: number, color: number) {
    const s = main.startS + m, k = main.sample(main.k, s);
    if (Math.abs(k) < .003 || main.bars.some(b => Math.abs(b.s - s) < 11)) return;
    const turn = Math.sign(k);
    site(main, m, -turn, .86);
    post(1.79, color);
    plate(1.06, 1.1, 1.65, .12, ink);
    symbol([[-.4, -.46], [.03, -.46], [.42, 0], [.03, .46], [-.4, .46], [-.03, 0]], 1.65, color, .2, turn);
  }
  for (let m = brakes[0] + 49; m < merge - 68; m += 38) {
    if (Math.abs(m - fall + 56) > 15) chevron(m, ivory);
  }
  for (let m = dust[0] + 10; m < dust[1]; m += 21) chevron(m, orange);
  for (let m = dust[1] + 12; m < dust[1] + 130; m += 33) chevron(m, ivory);

  for (const pieces of [metal, film]) {
    const material = pieces === film ? new T.MeshBasicMaterial({ vertexColors: true })
      : new T.MeshLambertMaterial({ vertexColors: true });
    const mesh = new T.Mesh(mergeGeometries(pieces), material);
    mesh.name = pieces === film ? 'Quarry reflectors' : 'Quarry signposts';
    scene.add(mesh);
    for (const g of pieces) g.dispose();
  }
}
