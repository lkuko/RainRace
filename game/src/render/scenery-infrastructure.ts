import * as T from 'three';
import type { Course } from '../world/course';
import { rng } from '../core/math';
import { CANAL } from './coast-bank';
import { batch, cell, indexedGeometry, type SceneryGrid } from './scenery-grid';

// Course-relative metres, lateral offset, hub height, heading. Offshore turbines
// sit on their own piers. Each bladeset has room for its entire swept disc.
export const windFarm = [
  [62, -45, 30, -1.4], [89, 15, 21, -1.4], [165, -67, 38, -1.2],
  [365, -37, 30, -1.1], [433, -80, 39, 0.94], [517, -84, 36, 0.86],
  [615, -86, 36, -0.6], [710, -94, 33, -0.3], [869, -41, 31, -0.8],
  [1035, -58, 49, 0.12], [1105, 14, 28, -0.56], [1148, -53, 40, -1.3],
  [1218, -8.5, 33, -1.52], [1275, -94, 43, -0.92], [1324, -42, 45, -1.12],
  [1427, -65, 43, -1.25], [1509, -8.5, 28, -1.58], [1566, -121, 52, -1.27],
  [1639, -51, 51, -1.12], [1686, 19, 35, -1.28], [1728, -8.6, 29, -1.38],
  [1781, 16, 32, -1.2], [1819, -48, 54, -1.12],
] as const;

const TEAL = 0x197d88, AQUA = 0x4ab7bd, BODY = 0x456368, STEEL = 0x889699;
const NIGHT = 0x1c3037, STONE = 0x939e97, LIGHT = 0xdde7df, AMBER = 0xffb52c, RED = 0xd63322;
const up = new T.Vector3(0, 1, 0);
type Locate = (m: number, offset: number) => T.Vector3;

/** Vertices run along the waterway / fence by road distance, so the pattern
 * continues across curved sections. Both ribbons are clipped in small cells. */
function ribbon(
  grid: SceneryGrid, material: T.Material, outer: Locate, from: number, to: number,
  low: number, high: number, repeat: number,
) {
  for (let start = from; start < to; start += 80) {
    const stop = Math.min(to, start + 80);
    const positions: number[] = [], uv: number[] = [], triangles: number[] = [];
    for (let m = start; m <= stop; m++) {
      const a = outer(m, low), b = outer(m, high), n = positions.length / 3;
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
      uv.push((m - from) / repeat, 0, (m - from) / repeat, 1);
      if (m > start) triangles.push(n - 2, n - 1, n, n, n - 1, n + 1);
    }
    const geo = indexedGeometry(positions, triangles, { uv });
    grid.add(cell(outer((start + stop) / 2, low)), new T.Mesh(geo, material));
  }
}

function repeatMap(w: number, h: number, draw: (pen: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = T.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

export function addInfrastructure(grid: SceneryGrid, course: Course, at: Locate) {
  const material = new T.MeshLambertMaterial();
  const boxes = batch(new T.BoxGeometry(), material);
  const tubes = batch(new T.CylinderGeometry(1, 1, 1, 12), material);
  const dummy = new T.Object3D(), color = new T.Color(), axis = new T.Vector3();

  function box(pos: T.Vector3, width: number, height: number, depth: number, yaw: number, shade: number) {
    boxes.place(pos, width, height, depth, yaw, color.setHex(shade));
  }
  function link(a: T.Vector3, b: T.Vector3, width: number, shade: number, height?: number) {
    dummy.position.lerpVectors(a, b, 0.5);
    const len = axis.subVectors(b, a).length();
    if (height === undefined) {
      dummy.quaternion.setFromUnitVectors(up, axis.normalize());
      dummy.scale.set(width, len + 0.015, width);
    } else {
      dummy.lookAt(b);
      dummy.scale.set(width, height, len + 0.035);
    }
    dummy.updateMatrix();
    (height === undefined ? tubes : boxes).push(cell(dummy.position), dummy.matrix, color.setHex(shade));
  }
  function atHeight(m: number, d: number, height: number) {
    const p = at(m, d);
    p.y = at(m, 0).y + height;
    return p;
  }
  // Individual facilities have level foundations on uneven terrain.
  function foundation(m: number, d: number) {
    const yaw = course.yawAt(course.startS + m);
    const centre = at(m, d);
    function p(x: number, y: number, z = 0) {
      return new T.Vector3(x, y, z).applyAxisAngle(up, yaw).add(centre);
    }
    function block(x: number, y: number, z: number, w: number, h: number, l: number, shade: number) {
      box(p(x, y, z), w, h, l, yaw, shade);
    }
    return { p, block, yaw };
  }

  const water = repeatMap(512, 256, c => {
    const random = rng(173), depth = c.createLinearGradient(0, 0, 0, 256);
    depth.addColorStop(0, '#315058');
    depth.addColorStop(0.25, '#397079');
    depth.addColorStop(0.72, '#548d91');
    depth.addColorStop(1, '#345e66');
    c.fillStyle = depth;
    c.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 2000; i++) {
      const x = random.range(0, 512), y = random.range(0, 256);
      const edge = Math.abs(y - 128) / 128;
      const w = random.range(1, 20), h = random.range(0.6, 2.6);
      c.fillStyle = random.pick(['#ecfdfd', '#d6e7e9', '#12282d']);
      c.globalAlpha = Math.min(1, random.range(0.03, 0.3) * (0.5 + edge ** 4 * 4));
      for (const offset of [0, x > 256 ? -512 : 512]) {
        c.beginPath();
        c.ellipse(x + offset, y, w, h, 0.025 * Math.sin(y * 0.25), 0, 2 * Math.PI);
        c.fill();
      }
    }
  });
  const canal = new T.MeshBasicMaterial({ map: water, side: T.DoubleSide });
  const flowPoint = (m: number, d: number) => atHeight(m, d, CANAL.water);
  ribbon(grid, canal, flowPoint, CANAL.start, CANAL.end, -CANAL.inner, -CANAL.outer, 7);
  for (const m of [CANAL.start, CANAL.end]) {
    const { block } = foundation(m, 0);
    block(-8.45, -1.72, 0, 4.4, 4.55, 0.33, STONE);
    block(-8.45, -0.22, 0, 3.5, 1.51, 0.38, NIGHT);
    for (let i = 0; i < 13; i++) block(-10.07 + i * 0.27, -0.22, 0, 0.068, 1.51, 0.42, STEEL);
    for (const x of [-6.62, -10.29]) block(x, 0.87, 0, 0.35, 3.42, 0.35, TEAL);
    block(-8.45, 2.38, 0, 4.28, 0.26, 0.45, AQUA);
    block(-8.45, 2.1, 0, 0.64, 0.36, 0.54, NIGHT);
    block(-8.45, 1.38, 0, 0.105, 1.29, 0.105, STEEL);
    block(-8.45, 0.87, 0, 3.7, 0.6, 0.22, BODY);
    block(-8.45, 0.9, 0, 3.7, 0.18, 0.29, AMBER);
  }
  // The blue-green conduit follows the right bank, with a concrete race on the
  // sea side. The pipe sleeves hide small bends between the straight sections.
  // Bury the conduit before the bridge split and bring it back after the join.
  const pipeJoint = (s: number) => CANAL.start + 4 * Math.round((s - course.startS - CANAL.start) / 4);
  const pipeIn = pipeJoint(course.fork.start - 12), pipeOut = pipeJoint(course.fork.end + 12);
  for (let m = CANAL.start; m < CANAL.end; m += 4) {
    const span = (d: number, h: number, w: number, shade: number, height?: number) =>
      link(atHeight(m, d, h), atHeight(m + 4, d, h), w, shade, height);
    span(-6.46, -0.14, 0.32, STONE, 1.24);
    span(-6.46, 0.49, 0.35, LIGHT, 0.08);
    span(-10.47, -2.15, 0.52, BODY, 5.7);
    span(-10.47, 0.74, 0.6, STONE, 0.12);
    span(-10.47, 1.7, 0.08, TEAL, 0.085);
    span(-10.47, 1.31, 0.046, STEEL, 0.038);
    const yaw = course.yawAt(course.startS + m);
    box(atHeight(m, -10.47, 1.26), 0.09, 1.02, 0.09, yaw, TEAL);
    if (m % 8 === 6) box(atHeight(m, -6.46, 0.6), 0.12, 0.18, 0.12, yaw, AQUA);
    if (m === pipeIn || m === pipeOut) {
      link(atHeight(m, 7.42, -1.5), atHeight(m, 7.42, 1.5), 0.58, TEAL);
      link(atHeight(m, 7.42, 1.12), atHeight(m, 7.42, 1.7), 0.66, AQUA);
    }
    if (m >= pipeIn && m < pipeOut) continue;
    span(7.42, 1.5, 0.58, TEAL);
    span(6.63, 1.02, 0.11, STEEL);
    link(atHeight(m - 0.11, 7.42, 1.5), atHeight(m + 0.11, 7.42, 1.5), 0.64, m % 16 === 14 ? AQUA : BODY);
    if (m % 8 === 6) {
      box(atHeight(m, 7.42, 0.14), 1.9, 1.86, 0.49, yaw, STONE);
      box(atHeight(m, 7.42, 1), 1.95, 0.15, 0.53, yaw, NIGHT);
    }
  }

  // A few high pipe galleries cross the canal road above rider clearance.
  // A few old pipe bridges remain as landmarks. Wider gaps give the canal
  // room to read as part of the coast instead of a repeated race obstacle.
  for (const m of [462, 832]) {
    const { p, block } = foundation(m, 0);
    for (const side of [-1, 1]) {
      const x = side * 7.42;
      block(x, 0.23, 0, 1.68, 2, 2.1, STONE);
      block(x, 1.08, 0, 1.74, 0.26, 2.19, NIGHT);
      for (const z of [-0.79, 0.79]) {
        block(x, 3.93, z, 0.36, 5.9, 0.39, TEAL);
        for (let i = 0; i < 3; i++) block(x, 1.62 + 0.49 * i, z, 0.38, 0.2, 0.41, LIGHT);
      }
      link(p(x, 0.8), p(x, 7.55), 0.51, TEAL);
      for (let i = 0; i < 4; i++) link(p(x, 2.5 + i * 1.5), p(x, 2.67 + i * 1.5), 0.58, STEEL);
      link(p(x, 7.04), p(x, 7.94), 0.59, AQUA);
      block(x, 7.88, 0, 0.24, 0.4, 0.24, AMBER);
    }
    block(0, 6.28, 0, 16.34, 0.33, 2.08, BODY);
    block(0, 6.52, 0, 16.36, 0.16, 2.14, AQUA);
    link(p(-7.44, 7.23), p(7.44, 7.23), 0.56, TEAL);
    for (let j = -3; j <= 3; j++) link(p(2 * j - 0.09, 7.23), p(2 * j + 0.09, 7.23), 0.63, STEEL);
    for (const z of [-0.9, 0.9]) {
      block(0, 7.91, z, 16.2, 0.09, 0.12, AMBER);
      for (let j = 0; j < 12; j++) {
        const x = (j - 6) * 1.32;
        link(p(x, j % 2 ? 7.85 : 6.59, z), p(x + 1.32, j % 2 ? 6.59 : 7.85, z), 0.125, BODY, 0.13);
      }
    }
    for (const x of [-5.8, -3, 0, 3, 5.8]) {
      block(x, 6.09, 0.6, 0.62, 0.15, 0.42, NIGHT);
      block(x, 6.04, 0.73, 0.51, 0.1, 0.27, 0xffefd2);
    }
  }

  for (const m of [481, 807]) {
    const { p, block } = foundation(m, 12.9);
    block(0, -1.66, 0, 8.05, 4.5, 12.72, BODY);
    block(0, 2.7, 0, 8, 4.4, 12.6, STONE);
    block(0, 1.3, 0, 8.06, 0.41, 12.74, AQUA);
    block(0, 4.15, 0, 8.08, 1.5, 12.68, TEAL);
    block(0, 5, 0, 8.44, 0.33, 13, NIGHT);
    block(0, 5.17, 0, 8.46, 0.13, 13.04, LIGHT);
    for (let i = -3; i <= 3; i++) {
      block(-4.073, 4, i * 1.71, 0.1, 1.04, 1.54, NIGHT);
      block(-4.083, 4.12, i * 1.71, 0.11, 0.67, 1.45, 0x6d999d);
    }
    for (let i = -3; i <= 3; i++) {
      block(i * 1.05, 3.85, 6.37, 0.89, 0.75, 0.11, NIGHT);
      block(i * 1.05, 4.1, 6.41, 0.85, 0.2, 0.1, 0x5b9ba4);
    }
    block(-0.6, 1.62, 6.39, 3.6, 3.5, 0.13, NIGHT);
    for (let i = 0; i < 13; i++) block(-0.6, 0.47 + i * 0.22, 6.46, 3.36, 0.18, 0.11, BODY);
    for (const x of [-2.45, 1.24]) block(x, 1.84, 6.49, 0.124, 3, 0.13, AMBER);
    for (const z of [-3.4, -0.4]) {
      block(0, 5.63, z, 2.9, 1.14, 2, STEEL);
      for (let i = 0; i < 4; i++) block(-1.48, 5.4 + i * 0.17, z, 0.1, 0.07, 1.8, NIGHT);
    }
    link(p(-3, 5.2, 4.5), p(-3, 10.15, 4.5), 0.06, STEEL);
    for (let j = 0; j < 3; j++) block(-3, 10 - j * 0.35, 4.5, 1.1 + j * 0.52, 0.063, 0.06, NIGHT);
    for (const x of [-0.97, 3.23]) {
      link(p(x, -3, -10), p(x, 6.6, -10), 1.87, LIGHT);
      for (const y of [2.2, 4.5, 6.4]) link(p(x, y, -10), p(x, y + 0.34, -10), 1.9, TEAL);
      link(p(x, 6.67, -10), p(x, 6.85, -10), 1.53, STEEL);
    }
  }

  const wire = repeatMap(256, 256, c => {
    c.lineWidth = 2.2;
    c.strokeStyle = '#65777a';
    c.beginPath();
    for (let i = -256; i <= 512; i += 32) {
      c.moveTo(i, 0);
      c.lineTo(i - 256, 256);
      c.moveTo(i, 0);
      c.lineTo(i + 256, 256);
    }
    c.stroke();
  });
  const mesh = new T.MeshBasicMaterial({ map: wire, alphaTest: 0.39, side: T.DoubleSide });
  function fencePoint(m: number, h: number) {
    const p = at(m, 8.55);
    p.y += h;
    return p;
  }
  for (const [from, to] of [[1078, 1117], [1242, 1281], [1456, 1492], [1680, 1716], [1750, 1792]]) {
    ribbon(grid, mesh, fencePoint, from, to, 0.03, 1.9, 1.85);
    for (let m = from; m <= to; m += 3) {
      const p = at(m, 8.55);
      const yaw = course.yawAt(course.startS + m);
      const red = (m - from) % 9 === 0;
      box(p.setY(p.y + 0.89), 0.1, 2.3, 0.1, yaw, red ? RED : BODY);
      if (red) {
        box(at(m, 8.55).addScaledVector(up, 1.59), 0.115, 0.32, 0.12, yaw, LIGHT);
        box(at(m, 8.55).addScaledVector(up, 2.07), 0.18, 0.17, 0.17, yaw, RED);
      }
      if (m < to) link(fencePoint(m, 1.91), fencePoint(m + 3, 1.91), 0.062, STEEL, 0.075);
    }
  }
  for (const [m, d] of windFarm) {
    if (d < 0 && d > -16) {
      const { p } = foundation(m, d);
      link(p(0, -6), p(0, 0.51), 1.47, BODY);
      link(p(0, 0.31), p(0, 0.51), 1.5, STONE);
    }
    if (d > 0 && m > 1050) {
      const { block } = foundation(m, 10.7);
      block(0, -1.05, 3.35, 2.85, 5.57, 3.94, STEEL);
      block(0, 1.72, 3.35, 3, 0.13, 4.15, LIGHT);
      block(0, 1.32, 3.35, 2.89, 0.24, 4, RED);
      for (let i = 0; i < 7; i++) block(-1.45, 0.36 + i * 0.106, 3.35, 0.055, 0.065, 3.36, NIGHT);
    }
  }
  boxes.add(grid);
  tubes.add(grid);
  return (t: number) => { water.offset.x = t * 0.18; };
}
