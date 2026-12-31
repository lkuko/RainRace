import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Course } from '../world/course';
import { COAST_PATH, coastOffset, coastWidth, coastWind, tideClosed, tideLevel } from '../world/coast';
import { paint } from './geometry';

const ink = 0x122332, steel = 0x63757b, white = 0xfff8e0, red = 0xf03624;
const blue = 0x087cca, orange = 0xff791c, yellow = 0xffda24;

export function addCoastSigns(scene: T.Scene, c: Course): (elapsed: number) => void {
  if (c.def.id !== 'COAST') return () => {};
  const { entry, exit, gate, width } = COAST_PATH;
  const solid: T.BufferGeometry[] = [], film: T.BufferGeometry[] = [];
  const lamps: T.BufferGeometry[] = [], gauges: T.BufferGeometry[] = [];
  const base = new T.Vector3();
  let yaw = 0;
  function site(m: number, d: number, faceRider = false) {
    const s = c.startS + m;
    c.pointAt(s, d, base);
    base.y = c.surface(s, d);
    yaw = c.yawAt(s);
    if (faceRider) {
      const eye = c.pointAt(s - 24, 0, { x: 0, z: 0 });
      yaw = Math.atan2(eye.x - base.x, eye.z - base.z);
    }
  }
  function put(g: T.BufferGeometry, color: number, parts = film) {
    g.deleteAttribute('uv');
    g.rotateY(yaw).translate(base.x, base.y, base.z);
    parts.push(paint(g, color));
  }
  function block(x: number, y: number, z: number, w: number, h: number, depth: number, color: number, parts = film) {
    put(new T.BoxGeometry(w, h, depth).translate(x, y, z), color, parts);
  }
  function decal(points: [number, number][], color: number, z: number) {
    const shape = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
    put(new T.ShapeGeometry(shape).translate(0, 0, z), color);
  }
  function waves(x: number, y: number, z: number, color: number) {
    for (const dy of [0, .17]) {
      const strip: [number, number][] = [];
      for (let i = -6; i <= 6; i++) strip.push([x + i * .105, y + dy + .06 * Math.sin(i * Math.PI / 3)]);
      const underside = strip.map(([a, b]): [number, number] => [a, b - .079]);
      decal([...strip, ...underside.reverse()], color, z);
    }
  }

  // Aim each chevron back along the approach so it reads around the outside
  // of the bend, even where the rider is looking across the inside apex.
  for (let m = 164; m < entry - 32; m += 29) {
    const s = c.startS + m, k = c.sample(c.k, s);
    if (Math.abs(k) < .005 || c.bars.some(bar => Math.abs(bar.s - s) < 12)) continue;
    const dir = Math.sign(k);
    site(m, -dir * (coastWidth(m) + .85), true);
    block(0, .63, 0, .13, 2.12, .14, steel, solid);
    block(0, .67, 0, .14, .16, .15, white);
    block(0, 1.65, .13, 1.04, 1.16, .1, ink);
    decal([[-.38 * dir, 1.16], [.02 * dir, 1.16], [.41 * dir, 1.65],
      [.02 * dir, 2.14], [-.38 * dir, 2.14], [0, 1.65]], yellow, .19);
  }

  // From the saddle the long line bends left. The floodway runs straight on.
  site(entry - 14, coastWidth(entry - 14) + 2.3, true);
  for (const side of [-1, 1]) {
    block(1.33 * side, 1.37, 0, .14, 3.54, .16, steel, solid);
    block(1.33 * side, 1, 0, .16, .22, .18, side < 0 ? blue : orange);
  }
  block(0, 2.67, .14, 4.26, 2.48, .14, ink);
  block(-1.03, 2.67, .22, 2, 2.3, .04, blue);
  block(1.03, 2.67, .22, 2, 2.3, .04, orange);
  decal([[-.46, 1.81], [-.46, 2.46], [-.54, 2.73], [-1.06, 3.23], [-.81, 3.48],
    [-1.67, 3.48], [-1.67, 2.62], [-1.38, 2.91], [-.95, 2.51], [-.88, 2.36], [-.88, 1.81]], white, .25);
  decal([[.81, 2.2], [1.25, 2.2], [1.25, 2.97], [1.67, 2.97],
    [1.03, 3.63], [.39, 2.97], [.81, 2.97]], ink, .25);
  waves(1.03, 1.8, .25, ink);
  for (let m = entry + 18; m < exit; m += 36) {
    for (const side of [-1, 1]) {
      const d = side < 0 ? -coastWidth(m) - .65 : Math.max(coastWidth(m), coastOffset(m) + width) + .65;
      site(m, d);
      block(0, .35, 0, .145, 1.58, .145, steel, solid);
      block(0, .91, 0, .158, .38, .158, side < 0 ? blue : orange);
      block(0, 1.13, 0, .16, .066, .16, white);
    }
  }

  // The tide gate is a gauge. Its crossbar stays above the floodway at all tides.
  site(gate, coastOffset(gate));
  const gateYaw = yaw;
  block(0, 4.15, 0, width * 2 + 1.8, .78, .52, red);
  block(0, 4.15, .28, 4.28, .93, .12, ink);
  waves(0, 4.09, .35, white);
  for (const side of [-1, 1]) {
    const x = side * (width + .36);
    block(x, 1.83, 0, .53, 4.42, .52, white);
    block(x, .08, 0, .67, 1.03, .89, steel, solid);
    for (let i = 0; i < 6; i++) {
      block(x, .74 + i * .54, 0, .55, .27, .54, red);
      block(x - side * .14, 1.01 + i * .54, .27, .21, .055, .04, ink);
    }
    block(x, .76, .32, .7, .21, .08, ink, gauges);
    block(x, .76, .37, .66, .11, .04, yellow, gauges);
    for (let i = 0; i < 3; i++) {
      put(new T.PlaneGeometry(.25, .73).rotateZ(.39 * side).translate(side * (2.52 + i * .57), 4.15, .27), white);
    }
    put(new T.CircleGeometry(.32, 16).translate(side * 1.48, 4.15, .35), white, lamps);
  }

  const poles: { position: T.Vector3; yaw: number }[] = [];
  function mast(m: number, shortcut: boolean) {
    site(m, shortcut ? coastOffset(m) + width + .95 : -coastWidth(m) - 1.4);
    block(0, .13, 0, .56, 1.6, .56, steel, solid);
    for (let i = 0; i < 8; i++) {
      put(new T.CylinderGeometry(.076, .076, .57, 8).translate(0, 1.18 + i * .57, 0), i % 2 ? red : white);
    }
    poles.push({ position: base.clone().setY(base.y + 5.38), yaw: shortcut ? gateYaw : yaw });
  }
  for (const m of [1091, 1301, 1511, 1770]) mast(m, false);
  for (const m of [1310, 1515]) mast(m, true);

  function merged(parts: T.BufferGeometry[]) {
    const geometry = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    return geometry;
  }
  const reflective = new T.MeshBasicMaterial({ vertexColors: true });
  const signal = new T.MeshBasicMaterial();
  const sliders = new T.Mesh(merged(gauges), reflective);
  const lights = new T.Mesh(merged(lamps), signal);
  lights.name = 'Tide lights';
  sliders.name = 'Tide gauges';
  scene.add(new T.Mesh(merged(solid), new T.MeshLambertMaterial({ vertexColors: true })),
    new T.Mesh(merged(film), reflective), lights, sliders);

  const strips: T.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    strips.push(paint(new T.CylinderGeometry(.43 - .042 * i, .43 - .042 * (i + 1), .43, 10, 1, true)
      .translate(0, -(.5 + i) * .43, 0), i % 2 ? white : 0xff4e14));
  }
  const socks = new T.InstancedMesh(merged(strips), new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }), poles.length);
  socks.name = 'Windsocks';
  scene.add(socks);
  const pivot = new T.Object3D();
  function animate(elapsed: number) {
    const wind = coastWind(elapsed);
    signal.color.setHex(tideClosed(elapsed) ? 0xff2717 : 0x22ff93);
    sliders.position.y = 2.8 * tideLevel(elapsed);
    for (let i = 0; i < poles.length; i++) {
      pivot.position.copy(poles[i].position);
      pivot.rotation.set(.08 * Math.sin(elapsed * 6 + i), poles[i].yaw, Math.atan(4.5 * wind), 'YXZ');
      pivot.updateMatrix();
      socks.setMatrixAt(i, pivot.matrix);
    }
    socks.instanceMatrix.needsUpdate = true;
  }
  animate(0);
  return animate;
}
