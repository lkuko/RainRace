import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Course } from '../world/course';
import { paint } from './geometry';
import { groundY } from './ground';

const iron = 0x414c50, black = 0x1d2325, amber = 0xffc321, ivory = 0xfff6de;

// The arm is cantilevered from the shoulder so the end of the striped beam
// marks the exact edge of the bypass. Keep the warning tape readable at night.
export function addLowBars(scene: T.Scene, course: Course) {
  if (!course.bars.length) return;
  const steel = new T.MeshLambertMaterial({ vertexColors: true });
  const tape = new T.MeshBasicMaterial({ vertexColors: true });
  for (const { s, side, tip, post, clearance } of course.bars) {
    const frame: T.BufferGeometry[] = [], reflectors: T.BufferGeometry[] = [];
    const length = Math.abs(post - tip);
    const y = course.surface(s, 0) + clearance;
    const floor = groundY(course, s, post) - y;
    // Local x starts at the free end, y at the underside, z faces the rider.
    function box(color: number, x: number, h: number, z: number, w: number, height: number, depth: number, tilt = 0, skew = 0) {
      const geometry = new T.BoxGeometry(w, height, depth);
      geometry.deleteAttribute('uv');
      if (skew) geometry.applyMatrix4(new T.Matrix4().makeShear(0, 0, skew * side, 0, 0, 0));
      geometry.rotateZ(tilt * side).translate(side * x, h, z);
      (color === amber || color === ivory ? reflectors : frame).push(paint(geometry, color));
    }

    // Concrete footing, steel pivot and a capped amber beacon.
    box(0x777672, length, floor + 0.04, 0, 0.58, 0.62, 0.64);
    box(iron, length, (floor + 0.65) / 2, 0, 0.23, 0.65 - floor, 0.26);
    box(black, length, 0.14, 0, 0.39, 0.51, 0.44);
    box(0x94a1a2, length, 0.14, 0.23, 0.16, 0.16, 0.045, Math.PI / 4);
    box(amber, length, 0.55, 0, 0.26, 0.2, 0.28);
    box(black, length, 0.68, 0, 0.29, 0.06, 0.31);

    box(black, length / 2, 0.14, 0, length, 0.28, 0.17);
    box(iron, length / 2, 0.27, 0, length, 0.04, 0.19);
    const n = Math.max(1, Math.round((length - 0.5) / 0.49));
    const step = (length - 0.5) / n;
    for (let i = 0; i < n; i++) {
      box(amber, 0.25 + (i + 0.5) * step, 0.13, 0.091, step * 0.46, 0.23, 0.016, 0, 0.67);
    }
    box(0xb32d18, 0.1, 0.15, 0, 0.2, 0.3, 0.21);
    box(ivory, 0.1, 0.15, 0, 0.065, 0.295, 0.22);

    const arm = new T.Mesh(mergeGeometries(frame), steel);
    arm.name = 'Low bar';
    arm.add(new T.Mesh(mergeGeometries(reflectors), tape));
    for (const part of [...frame, ...reflectors]) part.dispose();
    course.pointAt(s, tip, arm.position);
    arm.position.y = y;
    arm.rotation.y = course.yawAt(s);
    scene.add(arm);
  }
}
