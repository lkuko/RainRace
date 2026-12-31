import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Course } from '../world/course';
import { PINE, pineOffset } from '../world/pine';
import { paint } from './geometry';
import { groundY } from './ground';

const ink = 0x142122, wood = 0x644739, yellow = 0xffca24, ivory = 0xfff7db;
const red = 0xe93620, purple = 0x7242de, orange = 0xff6415;

/** Keep the reflective film legible in darkness, but still fade it into the forest fog. */
export function addPineSigns(scene: T.Scene, c: Course) {
  if (c.def.id !== 'PINE') return;
  const timber = new T.MeshLambertMaterial({ vertexColors: true });
  const film = new T.MeshBasicMaterial({ vertexColors: true });
  const solid: T.BufferGeometry[] = [], print: T.BufferGeometry[] = [];
  const base = new T.Vector3();
  let yaw = 0;
  function site(m: number, d: number, gate = false) {
    const s = c.startS + m;
    c.pointAt(s, d, base);
    base.y = gate ? c.surface(s, d) : groundY(c, s, d);
    // On a switchback the sign needs to face approaching traffic, not the tangent.
    const eye = c.pointAt(s - 22, gate ? pineOffset(m - 22) : 0, { x: 0, z: 0 });
    yaw = Math.atan2(eye.x - base.x, eye.z - base.z);
  }
  function part(g: T.BufferGeometry, color: number, reflective = false) {
    g.deleteAttribute('uv');
    g.rotateY(yaw).translate(base.x, base.y, base.z);
    (reflective ? print : solid).push(paint(g, color));
  }
  function box(w: number, h: number, depth: number, y: number, z: number, color: number, reflective = false) {
    part(new T.BoxGeometry(w, h, depth).translate(0, y, z), color, reflective);
  }
  function symbol(points: [number, number][], y: number, color: number, z = .222) {
    const shape = new T.Shape(points.map(([x, h]) => new T.Vector2(x, h)));
    part(new T.ShapeGeometry(shape).translate(0, y, z), color, true);
  }
  function board(m: number, color: number) {
    site(m, c.hw + 1.45);
    box(.21, 3.1, .18, 1.25, 0, wood);
    box(1.78, 1.78, .11, 2, .147, ink);
    symbol([[-.82, -.68], [-.68, -.82], [.68, -.82], [.82, -.68],
      [.82, .68], [.68, .82], [-.68, .82], [-.82, .68]], 2, color, .21);
    if (m !== PINE.brake) box(.225, .18, .19, .77, 0, color === purple ? purple : red, true);
  }

  // The two small arcs around the brake disk distinguish the braking point
  // from the ordinary black-on-yellow chevrons that follow.
  board(PINE.brake, yellow);
  symbol([[.48, -.54], [.48, .26], [.38, .48], [.16, .6], [-.18, .6], [-.4, .48],
    [-.5, .26], [-.5, -.11], [-.7, -.11], [-.37, -.57], [-.04, -.11], [-.24, -.11],
    [-.24, .2], [-.12, .32], [.1, .32], [.22, .2], [.22, -.54]], 2, ink);
  box(.95, .69, .106, .8, .152, red, true);
  part(new T.RingGeometry(.19, .235, 28).translate(0, .8, .22), ivory, true);
  for (const theta of [-.79, Math.PI - .79]) {
    part(new T.RingGeometry(.285, .334, 10, 1, theta, 1.58).translate(0, .8, .22), ivory, true);
  }
  box(.073, .17, .012, .855, .22, ivory, true);
  box(.073, .066, .012, .698, .22, ivory, true);

  // A narrow branch splits off to the rider's right, marked in the same
  // violet as the technical line on the map.
  board(PINE.entry - 6, purple);
  symbol([[-.42, -.64], [-.21, -.64], [-.21, -.31], [.27, .17], [.46, -.02],
    [.46, .5], [-.06, .5], [.12, .32], [-.21, -.01], [-.21, .29], [-.01, .29],
    [-.315, .68], [-.62, .29], [-.42, .29]], 2, ivory);
  // Short violet stakes pick out both ends of the trail in the dark.
  for (const m of [PINE.entry + 60, PINE.entry + 108, PINE.exit - 108, PINE.exit - 60]) {
    for (const side of [-1, 1]) {
      site(m, pineOffset(m) + side * (PINE.width + PINE.buffer + .35));
      box(.14, 1.52, .14, .4, 0, wood);
      box(.156, .35, .156, .96, 0, purple, true);
      box(.158, .07, .158, .74, 0, ivory, true);
    }
  }

  board(PINE.warning, yellow);
  // A winding arrow disappears over a ridge with an interrupted sight line.
  symbol([[-.72, -.48], [-.49, -.27], [-.24, -.17], [0, -.14], [.22, -.17],
    [.5, -.28], [.72, -.48], [.72, -.59], [-.72, -.59]], 2, ink);
  symbol([[-.29, -.11], [-.35, .03], [-.23, .22], [.15, .33], [.15, .45], [-.05, .45],
    [.25, .72], [.55, .45], [.35, .45], [.35, .24], [.21, .14], [-.13, .04], [-.07, -.11]], 2, ink);

  function chevron(m: number) {
    const k = c.sample(c.k, c.startS + m);
    if (Math.abs(k) < .004 || c.bars.some(b => Math.abs(b.s - c.startS - m) < 12)) return;
    const turn = Math.sign(k);
    site(m, -turn * (c.hw + .92));
    box(.145, 1.86, .15, .65, 0, wood);
    box(.91, 1.02, .077, 1.38, .12, ink);
    symbol([[-.32 * turn, -.44], [.04 * turn, -.44], [.34 * turn, 0],
      [.04 * turn, .44], [-.32 * turn, .44], [-.04 * turn, 0]], 1.38, yellow, .17);
    box(.147, .125, .153, .57, 0, ivory, true);
  }
  for (const m of [214, 247, 280, 310, 352, 540, 574, 608, 642, 676]) chevron(m);
  for (let m = PINE.blindStart + 24; m < PINE.blindEnd; m += 38) chevron(m);

  // Capped flexible poles. The first gate has one high reflective band, the
  // second has two. The visible posts share their centres with the hit test.
  PINE.gates.forEach((m, index) => {
    for (const side of [-1, 1]) {
      site(m, pineOffset(m) + side * PINE.gateHalf, true);
      function sleeve(bottom: number, height: number, radius: number, color: number, reflective = true) {
        part(new T.CylinderGeometry(radius, radius, height, 12).translate(0, bottom + height / 2, 0), color, reflective);
      }
      sleeve(-.3, .67, .12, ink, false);
      sleeve(.37, 1.72, .108, orange);
      sleeve(2.09, .06, .12, ink, false);
      sleeve(.42, .18, .116, purple);
      sleeve(.64, .074, .116, ivory);
      for (let i = 0; i <= index; i++) sleeve(1.77 - i * .32, .16, .116, ivory);
    }
  });
  // Two draws for the course, including the gate posts and all decals.
  for (const [pieces, material] of [[solid, timber], [print, film]] as const) {
    const mesh = new T.Mesh(mergeGeometries(pieces), material);
    mesh.name = material === film ? 'Pine reflectors' : 'Pine signposts';
    scene.add(mesh);
    for (const piece of pieces) piece.dispose();
  }
}
