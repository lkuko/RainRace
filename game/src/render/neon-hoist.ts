import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { chainPitch, chainRun, crownHeight } from '../world/neon-chain';
import { paint } from './geometry';

const dark = 0x1b2236, iron = 0x394962, alloy = 0x8194ae, chrome = 0xd5e9fa;
const ochre = 0xb75512, gold = 0xffb137, lamp = 0xfff0ac, ice = 0x66fcff;

// Bake the key light and the cool reflected light under the steel. Keep
// luminaires at full brightness in the night scene and in the road mirror.
function finish(g: T.BufferGeometry, color: number) {
  paint(g, color);
  const normal = g.getAttribute('normal'), tint = g.getAttribute('color');
  if (color !== lamp && color !== ice && color !== 0xff343e) {
    for (let i = 0; i < tint.count; i++) {
      const y = normal.getY(i), z = normal.getZ(i);
      const light = .56 + .39 * y + .23 * z;
      tint.setXYZ(i, tint.getX(i) * light, tint.getY(i) * light, tint.getZ(i) * light + .026 * (1 - y));
    }
  }
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  return g;
}

// Geometry is batched by moving part, not by material or fastener.
function steelwork() {
  const parts: T.BufferGeometry[] = [];
  function box(color: number, x: number, y: number, z: number, w: number, h: number, d: number, a = 0) {
    parts.push(finish(new T.BoxGeometry(w, h, d).rotateX(a).translate(x, y, z), color));
  }
  function strut(color: number, x: number, y: number, z: number, top: number, end: number, width: number, depth: number) {
    box(color, x, (y+top)/2, (z+end)/2, width, Math.hypot(top-y, end-z), depth, Math.atan2(end-z, top-y));
  }
  function shaft(color: number, x: number, y: number, z: number, radius: number, width: number, segments = 16) {
    const g = new T.CylinderGeometry(radius, radius, width, segments).rotateZ(Math.PI/2);
    parts.push(finish(g.translate(x, y, z), color));
  }
  function merge() {
    const g = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    return g;
  }
  return { box, strut, shaft, merge };
}

function towers(width: number, top: number) {
  const { box, strut, shaft, merge } = steelwork();
  for (const side of [-1, 1]) {
    const x = side * (width+1.97), face = x-side*.76;
    // Concrete pier, bolted pedestal and a ventilated gearbox. The chain
    // drops down the inboard side of the frame into the drive housing.
    box(iron, x, -11, 0, 2.35, 22, 5.6);
    box(dark, x, -.23, 0, 2.65, .8, 5.9);
    box(alloy, x, .13, 0, 2.56, .17, 5.74);
    for (const end of [-1, 1]) {
      box(dark, x+side*1.18, -11, end*2.28, .12, 21.84, .32);
      box(alloy, x+side*1.26, -1.15, end*2.28, .1, 1.04, .11);
    }
    box(dark, x, 1.95, .12, 1.93, 3.47, 4.66);
    box(iron, x, 2.13, .12, 2, 2.89, 4.73);
    box(ochre, x, 3.7, 0, 2.14, .28, 5.12);
    box(gold, x, 3.86, 0, 2.19, .08, 5.23);
    // Drum bearing cover and oil cooler on the outside of each gearbox.
    const casing = x+side*1.04;
    shaft(dark, casing, 2.08, .45, 1.12, .14, 24);
    shaft(alloy, casing+side*.08, 2.08, .45, .96, .10, 24);
    shaft(iron, casing+side*.14, 2.08, .45, .78, .08, 24);
    shaft(gold, casing+side*.21, 2.08, .45, .38, .16, 8);
    for (let i = 0; i < 8; ++i) {
      const a = i*Math.PI/4;
      shaft(dark, casing+side*.15, 2.08+.87*Math.cos(a), .45+.87*Math.sin(a), .073, .07, 6);
    }
    box(dark, casing, 2.08, -1.42, .14, 2.11, 1.01);
    for (let i = 0; i < 7; i++) box(alloy, casing+side*.09, 1.28+i*.26, -1.42, .13, .09, .86);
    box(lamp, casing, .68, .1, .16, .09, 4.18);
    for (const end of [-1, 1]) {
      const z = .12 + end * 2.39;
      box(dark, x, 2.1, z, 1.61, 2.5, .14);
      for (let i = 0; i < 7; i++) box(alloy, x, 1.18+i*.24, z+end*.08, 1.4, .095, .12, end*.33);
      box(lamp, x, 3.05, z+end*.08, 1.12, .13, .1);
    }
    // Twin tapered box columns with a triangulated web and steel collars.
    const spread = (i: number) => 2.18 - i*.265;
    const level = (i: number) => 3.9 + (top-3.9)*i/5;
    for (const end of [-1, 1]) {
      const a = spread(0)*end, b = spread(5)*end;
      strut(ochre, x, level(0), a, top, b, 1.43, .66);
      strut(gold, x, level(0), a+end*.32, top, b+end*.32, 1.56, .16);
      strut(gold, face, level(0), a, top, b, .13, .44);
      strut(ice, x, level(0), a+end*.41, top, b+end*.41, .115, .055);
    }
    for (let i = 0; i < 5; i++) {
      const y = level(i), z = spread(i);
      for (const side of [-1, 1]) {
        strut(alloy, x+side*.44, y, z*side, level(i+1), -spread(i+1)*side, .21, .23);
        box(iron, x, y+.16, z*side, 1.7, .32, .94);
      }
      box(iron, x, y+.16, 0, 1.28, .24, z*2);
    }
    box(dark, x, top, 0, 2, 1.6, 2.92);
    box(gold, x, top+.85, 0, 2.24, .24, 3.1);
    box(lamp, x, top+.62, 0, 1.39, .15, 3.01);
    box(dark, x, top+1.12, 0, .66, .37, .66);
    box(0xff343e, x, top+1.5, 0, .44, .41, .44);
    shaft(alloy, x-side*.97, top, 0, .36, 1.1);
    shaft(iron, x+side, top, 0, .67, .23);
    shaft(gold, x+side*1.13, top, 0, .49, .11);
    shaft(dark, x+side*1.21, top, 0, .27, .13, 8);
    for (const end of [-1, 1]) box(lamp, x+side*1.02, top, end*1.09, .07, .19, .55);
    shaft(iron, x-side*.97, 2.08, .45, .24, 1.1);
    box(dark, x-side*1.24, 1.15, .63, 1.06, 1.6, 1.76);
    box(ochre, x-side*1.24, 1.97, .63, 1.12, .18, 1.91);
  }
  return merge();
}

function sheave(radius: number) {
  const { box, shaft, merge } = steelwork();
  // A recessed chain bed between raised flanges, hub and six spokes.
  shaft(iron, 0, 0, 0, .38*radius, .68);
  shaft(chrome, 0, 0, 0, .23*radius, .77, 8);
  for (const x of [-.26, 0, .26]) {
    const outer = radius - (x ? -.04 : .19);
    const inner = outer - .13;
    const depth = x ? .08 : .45;
    for (let i = 0; i < 24; i++) {
      const a = i*Math.PI/12, y = Math.cos(a), z = Math.sin(a);
      const r = (inner+outer)/2;
      box(!x ? dark : i%4 === 0 ? lamp : gold, x, y*r, z*r, depth, outer-inner, outer*.268, a);
      if (x && i%4 === 0) box(ochre, x, y*r/2, z*r/2, .1, r, .15, a);
    }
  }
  return merge();
}

/** Closed, elongated welded links. Extend the two straight runs of the
 * torus instead of scaling it, so the wire keeps its circular section. */
function chainLink() {
  const g = new T.TorusGeometry(.15, .05, 5, 10).rotateZ(Math.PI/10);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    p.setY(i, y + (y > 0 ? .1 : -.1));
  }
  return finish(g, chrome);
}

/** One hoist on each verge of a single leaf. Parent is the fixed trunnion
 * frame. Both tips rise by rotating their own local -Z axis towards +Y. */
export function addHoist(parent: T.Group, length: number, halfWidth: number) {
  const top = crownHeight(length), x = halfWidth + .62, driveRadius = .7;
  const rest = chainRun(length, 0);
  const material = new T.MeshBasicMaterial({ vertexColors: true });
  const frame = new T.Mesh(towers(halfWidth, top), material);
  frame.name = 'Hoist towers';
  const anchor = new T.Group();
  anchor.name = 'Leaf shackles';
  const { box, shaft, merge } = steelwork();
  for (const side of [-1, 1]) {
    const pin = side*x, z = .95-length;
    box(iron, pin-side*.12, .01, z, .91, .83, 1.14);
    for (const offset of [-.26, .26]) {
      box(gold, pin+offset, .61, z, .135, .91, .44);
      shaft(gold, pin+offset, 1, z, .22, .14);
    }
    shaft(alloy, pin, 1, z, .108, .83);
  }
  anchor.add(new T.Mesh(merge(), material));
  const wheel = new T.InstancedMesh(sheave(rest.radius), material, 2);
  const drum = new T.InstancedMesh(sheave(driveRadius), material, 2);
  const links = new T.InstancedMesh(chainLink(), material, 2*Math.ceil((rest.travel+top-2)/chainPitch));
  wheel.name = 'Crown sheaves';
  drum.name = 'Windlasses';
  links.name = 'Hauling chains';
  links.instanceMatrix.setUsage(T.DynamicDrawUsage);
  parent.add(frame, anchor, wheel, drum, links);
  const matrix = new T.Matrix4(), twist = new T.Matrix4().makeRotationY(Math.PI/2);
  let previous = NaN;
  function lift(angle: number) {
    if (angle === previous) return;
    previous = angle;
    const run = chainRun(length, angle);
    const pulled = rest.travel - run.travel;
    anchor.rotation.x = angle;
    function pair(mesh: T.InstancedMesh, i: number, a: number, y: number, z: number, turn = false) {
      matrix.makeRotationX(a);
      if (turn) matrix.multiply(twist);
      mesh.setMatrixAt(i, matrix.setPosition(-x, y, z));
      mesh.setMatrixAt(i+1, matrix.setPosition(x, y, z));
    }
    pair(wheel, 0, pulled/run.radius, top, 0);
    pair(drum, 0, pulled/driveRadius, 2.08, run.radius-driveRadius);
    // Keep the link pitch fixed all the way around the sheave. Only the
    // number of links visible above the winding drum changes.
    let i = 0;
    for (; i*chainPitch < run.travel+top-2.08; i++) {
      const d = i*chainPitch, turn = i%2 === 0;
      if (d < run.straight) {
        pair(links, i*2, run.tangent, top+run.y+d*Math.cos(run.tangent), run.z+d*Math.sin(run.tangent), turn);
      } else if (d < run.travel) {
        const a = run.tangent + (d-run.straight)/run.radius;
        pair(links, i*2, a, top+run.radius*Math.sin(a), -run.radius*Math.cos(a), turn);
      } else pair(links, i*2, Math.PI, top+run.travel-d, run.radius, turn);
    }
    links.count = i*2;
    for (const mesh of [links, wheel, drum]) mesh.instanceMatrix.needsUpdate = true;
  }
  lift(0);
  return lift;
}
