import * as T from 'three';
import { expect, it } from 'vitest';
import { CLASSIC_ROUTES } from '../src/data/routes';
import { addForkBridge } from '../src/render/fork-bridge';
import { Course } from '../src/world/course';
import { forkOffset, FORK_WIDTH } from '../src/world/fork';

it.each(CLASSIC_ROUTES)('matches the jump profile and leaves both the hole and main route open on $def.id', ({ def }) => {
  const c = new Course(def), f = c.fork;
  const scene = new T.Scene();
  addForkBridge(scene, c);
  scene.updateMatrixWorld();
  function top(s: number, d: number) {
    const origin = new T.Vector3();
    c.pointAt(s, d, origin);
    origin.y = c.surface(s, 0) + 10;
    const ray = new T.Raycaster(origin, new T.Vector3(0, -1, 0));
    return ray.intersectObject(scene)[0]?.point.y;
  }
  for (const lateral of [0, FORK_WIDTH - 0.25, 0.25 - FORK_WIDTH]) {
    for (const s of [f.lip - 9.8, f.lip - 0.18, f.landing + 0.18, f.landing + 8.6]) {
      const d = forkOffset(f, s) + lateral;
      expect(Math.abs(top(s, d) - c.surface(s, d) - 0.025)).toBeLessThan(0.025);
    }
    const middle = (f.lip + f.landing) / 2;
    expect(top(middle, forkOffset(f, middle) + lateral)).toBeUndefined();
  }
  for (let s = f.start; s <= f.end; s += 4) expect(top(s, f.side * (c.hw - 0.01))).toBeUndefined();
  const post = f.side * (c.hw + 0.65);
  expect(top(f.start - 4, post)).toBeGreaterThan(c.surface(f.start - 4, post) + 1.9);
});
