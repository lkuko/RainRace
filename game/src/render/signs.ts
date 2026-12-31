import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Course } from '../world/course';
import { roadClearance } from '../world/fork';
import { cutMetres, QUARRY, quarryBuffer } from '../world/quarry-route';
import { paint } from './geometry';
import { groundY } from './ground';

type Outline = [number, number][];
const ink = 0x161b23, orange = 0xff6018, gold = 0xffd519, paper = 0xfffae6;

// Slanted block lettering stays sharp in both the main view and the wet-road
// reflection without waiting for a font or allocating a canvas per course.
const lettering: Record<string, Outline> = {
  F: [[0, 0], [0, 1], [.78, 1], [.78, .77], [.28, .77], [.28, .59], [.69, .59], [.69, .36], [.28, .36], [.28, 0]],
  I: [[0, 0], [0, 1], [.28, 1], [.28, 0]],
  N: [[0, 0], [0, 1], [.27, 1], [.58, .47], [.58, 1], [.84, 1], [.84, 0], [.57, 0], [.26, .53], [.26, 0]],
  S: [[0, .14], [0, .31], [.28, .31], [.28, .22], [.54, .22], [.54, .37], [.13, .46], [0, .59],
    [0, .86], [.14, 1], [.68, 1], [.82, .86], [.82, .71], [.54, .71], [.54, .78], [.28, .78], [.28, .64],
    [.69, .55], [.82, .42], [.82, .14], [.68, 0], [.14, 0]],
  H: [[0, 0], [0, 1], [.28, 1], [.28, .63], [.56, .63], [.56, 1], [.84, 1], [.84, 0], [.56, 0], [.56, .39], [.28, .39], [.28, 0]],
};

function arch(hw: number) {
  const body: T.BufferGeometry[] = [], print: T.BufferGeometry[] = [];
  function part(geometry: T.BufferGeometry, color: number, solid: boolean) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    g.deleteAttribute('uv');
    (solid ? body : print).push(paint(g, color));
  }
  function panel(points: Outline, paint: number, z: number, side = 1) {
    const shape = new T.Shape(points.map(([x, y]) => new T.Vector2(side * x, y)));
    part(new T.ShapeGeometry(shape).translate(0, 0, z), paint, false);
  }
  // Single bevelled shell. Its buried legs straddle both shoulders, even
  // when the road crown and the dirt at each foot are at different heights.
  const outer = hw + .96, inner = hw + .18;
  const half: Outline = [[hw - .48, 5.9], [outer, 4.46], [outer, -.52], [inner, -.52], [inner, 3.51], [hw - .85, 4.54]];
  const shell = new T.Shape([
    ...half.map(([x, y]) => new T.Vector2(x, y)),
    ...[...half].reverse().map(([x, y]) => new T.Vector2(-x, y)),
  ]);
  part(new T.ExtrudeGeometry(shell, { depth: .72, bevelSize: .08, bevelThickness: .08, bevelSegments: 2 })
    .translate(0, 0, -.36), ink, true);
  for (const side of [-1, 1]) {
    const mid = hw + .57;
    part(new T.BoxGeometry(.96, 1.14, 1.05).translate(side * mid, .06, 0), 0x343741, true);
    part(new T.BoxGeometry(.98, .11, 1.07).translate(side * mid, .49, 0), orange, true);
    part(new T.BoxGeometry(.98, .11, 1.07).translate(side * mid, .66, 0), gold, true);
    // Reflective shoulder wraps and inward-facing chevrons remain readable at night.
    panel([[inner, .83], [outer, .83], [outer, 4.46], [hw - .48, 5.9], [hw - .48, 4.97], [inner, 4.31]], gold, .45, side);
    panel([[inner, .83], [outer, .83], [outer, 1.74], [inner, 1.16]], orange, .46, side);
    for (const y of [2.15, 2.99, 3.83]) {
      panel([[inner, y], [outer, y + .36], [outer, y + .15], [inner + .34, y],
        [outer, y - .15], [outer, y - .36]], ink, .47, side);
    }
    for (let row = 0; row < 4; row++) {
      for (let col = row % 2; col < 7; col += 2) {
        const x = hw - .57 - .25 * col, y = 4.72 + .25 * row;
        panel([[x, y], [x - .25, y], [x - .25, y + .25], [x, y + .25]], paper, .45, side);
      }
    }
  }
  panel([[-hw + .48, 5.9], [hw - .48, 5.9], [hw - .48, 5.81], [-hw + .48, 5.81]], gold, .45);
  let start = -2.24;
  for (const letter of 'FINISH') {
    const glyph = lettering[letter];
    const points: Outline = glyph.map(([x, y]) => [start + x + .18 * y, 4.76 + y]);
    panel(points.map(([x, y]) => [x - .045, y - .08]), orange, .45);
    panel(points, paper, .46);
    start += Math.max(...glyph.map(([x]) => x)) + .1;
  }
  const gate = new T.Group();
  gate.name = 'Finish arch';
  gate.add(new T.Mesh(mergeGeometries(body), new T.MeshLambertMaterial({ vertexColors: true })));
  gate.add(new T.Mesh(mergeGeometries(print), new T.MeshBasicMaterial({ vertexColors: true })));
  for (const piece of [...body, ...print]) piece.dispose();
  return gate;
}

/** A finish inside the split needs one arch on each possible approach. */
export function markers(scene: T.Scene, course: Course, cut?: Course): (endM: number) => void {
  const gate = arch(course.hw);
  scene.add(gate);
  const second = cut && arch(course.hw);
  if (second && cut) {
    second.name = 'Shortcut finish arch';
    scene.add(second);
  }
  function place(g: T.Group, c: Course, s: number) {
    // Keep both footings beyond the handlebars, even at a practice finish
    // on a widened shoulder (notably the first quarry split time at 400 m).
    const shoulder = c.quarry ? c.hw + Math.max(quarryBuffer(c, s, -1), quarryBuffer(c, s, 1))
      : roadClearance(c.fork, s, 0, c.hw, true);
    g.scale.x = (shoulder + .4) / course.hw;
    c.pointAt(s, 0, g.position);
    g.position.y = groundY(c, s, 0);
    g.rotation.y = c.yawAt(s);
  }
  function setFinish(endM: number) {
    place(gate, course, course.startS + endM);
    if (second && cut) {
      second.visible = endM > QUARRY.split && endM < QUARRY.merge;
      if (second.visible) place(second, cut, cut.startS + cutMetres(cut, endM));
    }
  }
  setFinish(course.finishS - course.startS);
  return setFinish;
}
