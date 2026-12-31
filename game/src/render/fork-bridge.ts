import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, rng } from '../core/math';
import type { Course } from '../world/course';
import { forkOffset, FORK_WIDTH } from '../world/fork';
import { paint } from './geometry';
import { groundY } from './ground';

const black = 0x1a2023, amber = 0xffb51c, timber = 0x584237;

/** Build the two broken spans, the divider and the approach sign in two batches. */
export function addForkBridge(scene: T.Scene, c: Course): void {
  const f = c.fork, r = rng(c.def.seed + 594);
  const structure: T.BufferGeometry[] = [], tape: T.BufferGeometry[] = [];
  function add(part: T.BufferGeometry, color: number, reflective = false) {
    const geo = part.index ? part.toNonIndexed() : part;
    geo.deleteAttribute('uv');
    geo.computeVertexNormals();
    (reflective ? tape : structure).push(paint(geo, color));
  }

  // The main arrow runs straight through. Mirror the diverging arrow with the spur.
  const signS = f.start - 4, signD = f.side * (c.hw + 0.65);
  const base = new T.Vector3();
  c.pointAt(signS, signD, base);
  base.y = groundY(c, signS, signD);
  function sign(part: T.BufferGeometry, color: number, reflective = false) {
    add(part.rotateY(c.yawAt(signS)).translate(base.x, base.y, base.z), color, reflective);
  }
  sign(new T.BoxGeometry(0.13, 2.65, 0.13).translate(0, 1, 0), 0x596060);
  for (const [size, z, color] of [[1.56, 0.1, black], [1.42, 0.16, amber]]) {
    sign(new T.BoxGeometry(size, size, 0.07).rotateZ(Math.PI / 4).translate(0, 2.12, z), color, true);
  }
  const arrow = [[-.22, -.57], [-.06, -.57], [-.06, -.45], [.37, -.02], [.48, -.13], [.48, .2], [.15, .2],
    [.26, .09], [-.06, -.23], [-.06, .24], [.09, .24], [-.14, .56], [-.37, .24], [-.22, .24]];
  const shape = new T.Shape(arrow.map(([x, y]) => new T.Vector2(f.side * x, y)));
  sign(new T.ShapeGeometry(shape).translate(0, 2.12, 0.2), black, true);

  // Keep the rocks embedded in the widening island, clear of both usable edges.
  const stone = c.def.id === 'QUARRY' ? [0x8c4230, 0xa85d40, 0x743b2c] : [0x5a5548, 0x504b43, 0x736e5f];
  for (let group = f.start; group < f.end; group += r.range(2.2, 5.8)) {
    const count = r.int(5, 13);
    for (let i = 0; i < count; i++) {
      const s = group + r.range(-2.6, 2.6);
      const margin = Math.min(Math.abs(forkOffset(f, s - 1.6)), Math.abs(forkOffset(f, s + 1.6))) - FORK_WIDTH - c.hw - .2;
      if (margin < .42) continue;
      const width = margin * (i < 2 ? r.range(.24, .47) : r.range(.03, .18));
      const d = f.side * (c.hw + .1 + r.range(width, margin - width));
      const p = c.pointAt(s, d, { x: 0, z: 0 });
      const rock = new T.IcosahedronGeometry(1, 0).rotateY(r.range(-3, 3)).rotateZ(r.range(-.4, .4));
      rock.scale(width, width * r.range(.45, 1.7), Math.min(1.5, width * r.range(.7, 2.2)));
      rock.rotateY(c.yawAt(s));
      add(rock.translate(p.x, groundY(c, s, d) + .025, p.z), r.pick(stone));
    }
  }

  // Project every plank corner separately. This follows the bend and the
  // launch slope even on the outside of the turn, where each plank is longer.
  for (const edge of [f.lip, f.landing]) {
    const dir = edge === f.lip ? -1 : 1;
    function beam(u: number, x: number, y: number, w: number, h: number, length: number, color: number, skew = 0) {
      const part = new T.BoxGeometry(w, h, length, Math.ceil(w / 1.5), 1, Math.ceil(length / 1.5));
      const a = part.attributes.position, p = new T.Vector3();
      for (let i = 0; i < a.count; i++) {
        const t = u - dir * a.getZ(i), s = edge + dir * t;
        const d = forkOffset(f, s) + x + a.getX(i) + skew * a.getZ(i);
        c.pointAt(s, d, p);
        // Splintered joists hang from the end of the span, not the ravine floor.
        const support = edge + dir * clamp(t, 0, 12);
        const floor = c.surface(support, forkOffset(f, support));
        a.setXYZ(i, p.x, floor + y + a.getY(i) + Math.min(t, 0) * 0.42, p.z);
      }
      add(part, color, color === amber);
    }
    for (let i = 0; i < 30; i++) {
      const u = 0.2 + i * 0.4;
      beam(u, 0, -0.065, 2 * FORK_WIDTH + r.range(0, 0.13), 0.18, 0.389, r.pick([0x89664c, 0x765743, 0x967259, 0x876850]));
      // Scars in the grain and iron fasteners at the ends.
      beam(u + r.range(-0.14, 0.14), r.range(-1.7, 1.7), 0.026, r.range(0.3, 2.7), 0.002, r.range(0.01, 0.03), timber);
      for (const side of [-1, 1]) beam(u, side * (FORK_WIDTH - 0.34), 0.026, 0.055, 0.012, 0.055, black);
    }
    beam(0.6, 0, 0.029, 2 * FORK_WIDTH, 0.005, 0.42, black);
    for (let x = -2.95; x < 3; x += 0.59) beam(0.6, x, 0.033, 0.29, 0.005, 0.4, amber, 0.65);
    for (const x of [-2.85, -1.1, 1.1, 2.85]) {
      beam(6, x, -0.35, 0.32, 0.41, 12, timber);
      const broken = r.range(0.21, 0.97);
      beam(-broken / 2, x, -0.36, 0.23, 0.19, broken, 0x98633f, r.range(-0.3, 0.3));
    }
    for (const u of [1.4, 7.8]) {
      beam(u, 0, -0.64, 6.4, 0.32, 0.42, timber);
      for (const side of [-1, 1]) beam(u, side * 2.7, -3.2, 0.48, 5.1, 0.48, 0x45332d);
    }
    for (const side of [-1, 1]) {
      const d = side * (FORK_WIDTH + 0.09);
      for (let i = 0; i < 5; i++) {
        const u = 0.38 + 2.82 * i;
        beam(u, d, 0.23, 0.2, 1.68, 0.23, timber);
        beam(u, d, 0.88, 0.21, 0.18, 0.24, amber);
        if (i !== 4 && i !== (side === dir ? 0 : 1)) beam(u + 1.41, d, 0.66, 0.12, 0.19, 2.84, 0x7d5d45);
      }
    }
  }
  const bridge = new T.Mesh(mergeGeometries(structure), new T.MeshLambertMaterial({ vertexColors: true }));
  bridge.name = 'Fork bridge';
  bridge.add(new T.Mesh(mergeGeometries(tape), new T.MeshBasicMaterial({ vertexColors: true })));
  scene.add(bridge);
  for (const part of [...structure, ...tape]) part.dispose();
}
