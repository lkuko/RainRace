import * as T from 'three';
import { expect, it } from 'vitest';
import { getRoute } from '../src/data/routes';
import { climate } from '../src/race/climate';
import { shoreline } from '../src/render/coast-bank';
import { addSurf } from '../src/render/coast-surf';
import { groundY } from '../src/render/ground';
import { atmosphere } from '../src/render/weather';
import { COAST_PATH, coastOffset, coastWidth } from '../src/world/coast';
import { Course } from '../src/world/course';
import { roadClearance } from '../src/world/fork';

const c = new Course(getRoute('COAST').def);

it('preserves the riding surface across the main road, passing lane and tidal shortcut', () => {
  let error = 0;
  for (let s = c.startS; s <= c.finishS; s += 3) {
    const m = s - c.startS, offset = coastOffset(m);
    function check(centre: number, width: number) {
      for (let i = -8; i <= 8; i++) {
        const d = centre + width * i / 8;
        error = Math.max(error, Math.abs(groundY(c, s, d) - c.surface(s, d)));
      }
    }
    check(0, coastWidth(m));
    const shoulder = roadClearance(c.fork, s, 0, c.hw, true);
    if (m < 135) check(0, shoulder);
    if (offset) check(offset, COAST_PATH.width);
  }
  expect(error).toBeLessThan(1e-6);
});

it('keeps the irregular shoreline at sea level and the outer edge underwater through every bend', () => {
  const widths = [];
  for (let s = c.startS; s <= c.finishS; s += 3) {
    const m = s - c.startS, edge = shoreline(m);
    widths.push(edge - coastWidth(m));
    expect(groundY(c, s, -edge)).toBeCloseTo(0, 6);
    expect(groundY(c, s, -edge + 1)).toBeGreaterThan(0);
    expect(groundY(c, s, -edge - 1)).toBeLessThan(0);
    expect(groundY(c, s, -26)).toBeLessThan(0);
  }
  expect(Math.max(...widths) - Math.min(...widths)).toBeGreaterThan(6);
});

it('alternates exposed marsh with flooded channels below a varied inland ridge', () => {
  const heights = [];
  let wet = 0, dry = 0;
  for (let m = 1210; m <= 1580; m += 4) {
    const s = c.startS + m, offset = coastOffset(m);
    heights.push(groundY(c, s, offset + 30) - c.surface(s, 0));
    for (let d = 23; d < offset - 15; d += 2) {
      const y = groundY(c, s, d);
      if (y < -.15) wet++;
      if (y > .2) dry++;
    }
  }
  expect(wet).toBeGreaterThan(100);
  expect(dry).toBeGreaterThan(100);
  expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(8);
});

it('draws the surf just above the water and animates it with the sea without moving the mesh', () => {
  const weather = atmosphere(new T.Scene(), new T.Texture(), 'COAST');
  const { sea } = weather;
  addSurf(sea, c);
  sea.updateMatrixWorld(true);
  const surf = sea.getObjectByName('Shore break') as T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  const { index, attributes: { position } } = surf.geometry;
  const before = position.array.slice();
  const a = new T.Vector3(), b = new T.Vector3(), d = new T.Vector3();
  let minArea = Infinity, error = 0;
  for (let i = 0; i < index!.count; i += 3) {
    a.fromBufferAttribute(position, index!.getX(i)).applyMatrix4(surf.matrixWorld);
    b.fromBufferAttribute(position, index!.getX(i + 1)).applyMatrix4(surf.matrixWorld);
    d.fromBufferAttribute(position, index!.getX(i + 2)).applyMatrix4(surf.matrixWorld);
    error = Math.max(error, Math.abs(a.y - .038), Math.abs(b.y - .038), Math.abs(d.y - .038));
    minArea = Math.min(minArea, b.sub(a).cross(d.sub(a)).y);
  }
  expect(error).toBeLessThan(.001);
  expect(minArea).toBeGreaterThan(0);
  expect(surf.material.uniforms).toBe(sea.material.uniforms);
  weather.update(17, 1, 0, true, false, false, climate('storm', 0));
  expect(surf.material.uniforms.time.value).toBe(17);
  expect(surf.material.uniforms.storm.value).toBe(1);
  expect(position.array).toEqual(before);
});
