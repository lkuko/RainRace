import * as T from 'three';
import { expect, it } from 'vitest';
import { CLASSIC_ROUTES } from '../src/data/routes';
import { addLowBars } from '../src/render/low-bars';
import { Course } from '../src/world/course';

it.each(CLASSIC_ROUTES)('matches the visible beam, clearance and bypass on $def.id', ({ def }) => {
  const course = new Course(def);
  const scene = new T.Scene();
  addLowBars(scene, course);
  scene.updateMatrixWorld();
  expect(course.bars.length).toBeGreaterThan(0);
  expect(scene.getObjectsByProperty('name', 'Low bar')).toHaveLength(course.bars.length);
  for (const { s, side, tip, clearance } of course.bars) {
    // Shoot through the real geometry along the road, including the reflective trim.
    const yaw = course.yawAt(s);
    const forward = new T.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    function blocked(d: number, height: number) {
      const origin = new T.Vector3();
      course.pointAt(s, d, origin);
      origin.y = course.surface(s, 0) + height;
      const ray = new T.Raycaster(origin.addScaledVector(forward, -1), forward, 0, 2);
      return ray.intersectObject(scene).length > 0;
    }
    expect(blocked(tip - side * 0.01, clearance + 0.1)).toBe(false);
    expect(blocked(tip + side * 0.01, clearance + 0.1)).toBe(true);
    const middle = (tip + side * course.hw) / 2;
    expect(blocked(middle, clearance + 0.01)).toBe(true);
    expect(blocked(middle, clearance - 0.01)).toBe(false);
    expect(blocked(side * course.hw, clearance - 0.01)).toBe(false);
  }
});
