import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Course } from '../world/course';
import { neonWidth, spiral } from '../world/neon';
import { paint } from './geometry';
import type { Blocks, Flares } from './neon-city';
import { position } from './neon-road';

// One stay tower in the centre of the turn. The two chords at the neck
// carry the flyover across the approach without a pier in the lower lane.
export function addSpiral(scene: T.Scene, c: Course, road: T.Mesh, blocks: Blocks, flares: Flares) {
  const { x, z, upper } = spiral;
  const steel = 0x34385f, dark = 0x161b39, silver = 0x859acc;
  const cyan = 0x40f4ff, amber = 0xffb539, coral = 0xff4a81;
  const tower: T.BufferGeometry[] = [], girders: T.BufferGeometry[] = [];
  const centre = (y: number) => new T.Vector3(x, y, z);
  const radial = (a: number, r: number, h: number) =>
    new T.Vector3(x + r * Math.cos(a), h, z + r * Math.sin(a));
  function strut(a: T.Vector3, b: T.Vector3, radius: number, tint: number) {
    const delta = b.clone().sub(a);
    const g = new T.CylinderGeometry(radius, radius, delta.length(), 8);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(T.Object3D.DEFAULT_UP, delta.normalize()));
    const mid = a.clone().lerp(b, .5);
    tower.push(paint(g.translate(mid.x, mid.y, mid.z), tint));
  }
  function collar(h: number, r: number, top: number, height: number, tint: number) {
    const g = new T.CylinderGeometry(top, r, height, 24).translate(x, h, z);
    tower.push(paint(g, tint));
  }
  collar(10, 5.3, 2.1, 64, dark);
  collar(-18, 11, 8, 8, steel);
  collar(-13.8, 8, 8, .4, cyan);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    strut(radial(a, 5.8, -21), radial(a, 2.5, 41), .38, steel);
    strut(radial(a, 6.15, -21), radial(a, 2.84, 41), .08, i % 2 ? cyan : coral);
  }
  // A pair of helical light bands follows the direction of the climb.
  for (const phase of [0, Math.PI]) {
    const points = Array.from({ length: 65 }, (_, i) =>
      radial(phase + i * Math.PI / 16, 8.8 - i * .05, i * .64 - 4));
    for (let i = 0; i < points.length; i += 4) {
      const p = points[i];
      strut(centre(p.y), p, .12, silver);
    }
    const band = new T.CatmullRomCurve3(points);
    tower.push(paint(new T.TubeGeometry(band, 128, .31, 6), phase ? coral : cyan));
  }
  collar(39, 3.2, 6, 5, steel);
  collar(41.4, 6.2, 6.2, .4, cyan);
  collar(43, 6, 5.2, 3, dark);
  collar(44.6, 5.3, 5.3, .33, coral);
  collar(45.8, 5, 1.2, 2.3, steel);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    strut(radial(a, 5.05, 44.76), radial(a, 1.2, 47), .075, silver);
  }
  collar(47.15, 1.45, 1.45, .36, cyan);
  strut(centre(46), centre(56), .25, silver);
  flares.add(centre(56), coral, 7);

  // Stays fan out in pairs to the inner crash beam, clear of the rider.
  for (let m = 1668; m <= 1844; m += 11) {
    const foot = position(c, m, 6.55, 1.22);
    const a = Math.atan2(foot.z - z, foot.x - x);
    for (const side of [-1, 1]) {
      const pin = position(c, m + side * 1.45, 6.55, 1.22);
      strut(radial(a, 5.6, 42), pin, .105, silver);
      const base = position(c, m + side * 1.45, 6.55, -.6);
      strut(base, pin, .24, steel);
      strut(position(c, m + side * 1.45, 5.75, -.5), base, .28, steel);
    }
    strut(position(c, m - 1.7, 6.55, 1.2), position(c, m + 1.7, 6.55, 1.2), .12, cyan);
    flares.add(foot, cyan, 2.8);
  }
  // Recessed luminous chevrons are on the outside of each bend.
  for (const turn of [1, -1]) {
    const start = turn > 0 ? 1666 : 1898, end = turn > 0 ? 1840 : 1939;
    for (let m = start; m <= end; m += 12) {
      const yaw = c.yawAt(c.startS + m) + turn * .62;
      const edge = -turn * neonWidth('main', m);
      const p = position(c, m, edge - turn * 2.3, 2.17);
      const tint = turn > 0 ? cyan : amber;
      blocks.add(p, yaw, 3.55, 1.84, .18, dark);
      const base = p.clone().setY(p.y - 2.62);
      strut(base, p.clone().setY(p.y - .85), .17, steel);
      strut(position(c, m, edge, -.45), base, .21, steel);
      for (const side of [-1, 1]) {
        for (const h of [-1, 1]) {
          const arrow = new T.Vector3(side * .7, h * .32, .12).applyAxisAngle(T.Object3D.DEFAULT_UP, yaw);
          blocks.add(arrow.add(p), yaw, 1.12, .26, .07, tint, -turn * h * .69);
        }
      }
    }
  }

  for (const side of [-1, 1]) {
    const m = upper + side * 21, yaw = c.yawAt(c.startS + m);
    const p = position(c, m), height = p.y + 20;
    girders.push(paint(new T.CylinderGeometry(1.35, 1.9, height, 12)
      .translate(p.x, height * .5 - 22, p.z), steel));
    girders.push(paint(new T.BoxGeometry(10.4, 1.32, 2.4).rotateY(yaw)
      .translate(p.x, p.y - 2.08, p.z), steel));
    const curve = (offset: number, h: number) => new T.CatmullRomCurve3(
      Array.from({ length: 25 }, (_, i) => position(c, upper - 24 + 2 * i, side * offset, h)));
    girders.push(paint(new T.TubeGeometry(curve(4, -1.02), 36, .74, 8), steel));
    girders.push(paint(new T.TubeGeometry(curve(4, -1.76), 36, .077, 6), amber));
  }
  function attach(parent: T.Object3D, parts: T.BufferGeometry[], name: string) {
    const mesh = new T.Mesh(mergeGeometries(parts), new T.MeshBasicMaterial({ vertexColors: true }));
    mesh.name = name;
    parent.add(mesh);
    for (const part of parts) part.dispose();
  }
  attach(scene, tower, 'Spiral stays');
  attach(road, girders, 'Spiral flyover');
}
