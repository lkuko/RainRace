import { afterAll, describe, expect, it } from 'vitest';
import { DataTexture, Raycaster, RedFormat, Scene, ShaderMaterial, Texture, Vector3 } from 'three';
import { CLASSIC_ROUTES, getRoute } from '../src/data/routes';
import { roadMesh } from '../src/render/ground';
import { markers } from '../src/render/signs';
import { Course } from '../src/world/course';
import { roadClearance } from '../src/world/fork';
import { cutMetres, QUARRY, quarryBuffer, quarryCut } from '../src/world/quarry-route';
import { poolsFor, roadWater, wetFraction } from '../src/world/wet';

// The CPU mesh and wetness texture need neither a canvas nor a WebGL context.
describe('quarry shortcut', () => {
  const main = new Course(getRoute('QUARRY').def), cut = quarryCut(main);

  it('places an arch on both approaches only when the finish is between the junctions', () => {
    const scene = new Scene(), setFinish = markers(scene, main, cut);
    const gate = scene.getObjectByName('Finish arch')!, trail = scene.getObjectByName('Shortcut finish arch')!;
    expect(trail.visible).toBe(false);
    for (const end of [400, 1050, 400, 1800]) {
      setFinish(end);
      expect(gate.visible).toBe(true);
      expect(trail.visible).toBe(end === 400);
      for (const [arch, c, m] of [[gate, main, end], [trail, cut, cutMetres(cut, end)]] as const) {
        if (!arch.visible) continue;
        const s = c.startS + m, p = new Vector3();
        c.pointAt(s, 0, p);
        p.y = c.surface(s, 0);
        expect(arch.position.distanceTo(p)).toBeLessThan(.001);
        expect(arch.rotation.y).toBeCloseTo(c.yawAt(s));
      }
    }
  });

  it('keeps both junctions flush with the tyres and samples puddles in local trail metres', () => {
    const tex = new Texture(), roads = [roadMesh(main, tex, tex), roadMesh(cut, tex, tex)];
    const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0), 0, 2);
    for (const [start, end] of [[QUARRY.split, cut.startS], [QUARRY.merge, cut.finishS]]) {
      const direction = start === QUARRY.split ? 1 : -1;
      for (const [c, join] of [[main, main.startS + start], [cut, end]] as const) {
        for (const delta of [0, 12, 22, 32, 46]) for (const d of [-2, 0, 2]) {
          const s = join + delta * direction;
          c.pointAt(s, d, ray.ray.origin);
          ray.ray.origin.y = c.surface(s, d) + 1;
          const hit = ray.intersectObjects(roads)[0];
          expect(Math.abs(hit.distance - 1), `${join} + ${delta} at ${d}`).toBeLessThan(.04);
        }
      }
    }
    const { wetMap, wetLength } = roads[1].material.uniforms;
    const { width, height, data } = (wetMap.value as DataTexture).image;
    if (!(data instanceof Uint8Array)) throw new Error('Expected an 8-bit wetness mask');
    const pools = roadWater(cut.def);
    const sample = (s: number, d: number) => {
      const x = Math.floor((d + 6) / 12 * width), y = Math.floor((s + 4) / wetLength.value * height);
      return data[y * width + x];
    };
    for (const p of pools) {
      expect(sample(p.s, p.d)).toBe(255);
      expect(sample(p.s, -p.d)).toBe(0);
    }
    // Project the actual trail back onto both aprons. No main-road pool
    // should spill across a line that the trail's tyre model calls dry.
    const point = { x: 0, z: 0 }, probe = { s: 0, i: 0, d: 0 };
    for (const m of [QUARRY.split, QUARRY.merge]) {
      for (let i = 0; i <= 32; i++) for (const d of [-2, 0, 2]) {
        cut.pointAt(m === QUARRY.split ? cut.startS + i : cut.finishS - i, d, point);
        const p = main.project(point.x, point.z, main.startS + m, probe);
        const s = p.s - main.startS;
        expect(wetFraction(s, p.d, s, p.d, roadWater(main.def))).toBe(0);
      }
    }
    for (const r of roads) {
      r.geometry.dispose();
      r.material.uniforms.wetMap.value.dispose();
      r.material.dispose();
    }
    tex.dispose();
  });
});

describe.each(CLASSIC_ROUTES)('$def.name', ({ def, sectors }) => {
  const course = new Course(def);
  const pools = poolsFor(def.id);
  const placeholder = new Texture();
  const road = roadMesh(course, placeholder, placeholder);
  const uv = road.geometry.getAttribute('uv');
  const index = road.geometry.getIndex()!;
  const wetMap = road.material.uniforms.wetMap.value as DataTexture;
  const wetLength: number = road.material.uniforms.wetLength.value;
  const finish = course.finishS - course.startS;

  afterAll(() => {
    road.geometry.dispose();
    road.material.dispose();
    wetMap.dispose();
    placeholder.dispose();
  });

  it('limits mud relief and loose sediment to the canyon and follows the riding surface', () => {
    const erosion = road.geometry.getAttribute('erosion');
    if (def.id !== 'QUARRY') {
      expect(erosion).toBeUndefined();
      return;
    }
    const position = road.geometry.getAttribute('position');
    const sand = def.zones.filter(z => z.kind === 'SAND');
    const sampled = new Set<number>();
    let low = 0, high = 0;
    for (let i = 0; i < uv.count; i++) {
      const s = uv.getY(i) + course.startS;
      const d = uv.getX(i);
      if (d !== 0 && d !== -2 && d !== 2) continue;
      const delta = erosion.getX(i);
      low = Math.min(low, delta);
      high = Math.max(high, delta);
      if (Math.abs(delta - course.quarry!(s, d)) > 1e-6 ||
          Math.abs(position.getY(i) - course.surface(s, d)) > 1e-5) throw new Error('Surface mismatch at ' + s);
      if (erosion.getY(i) > .95) sampled.add(s);
    }
    expect(low).toBeLessThan(-.03);
    expect(high).toBeGreaterThan(.02);
    for (const zone of sand) expect(sampled.has(zone.s + Math.floor(zone.len / 2))).toBe(true);
    expect(sampled.size).toBeLessThan(sand.reduce((sum, z) => sum + z.len, 0));
  });

  it('uses route-specific broken surface wear without lane-like stripe repetition', () => {
    const material = road.material as ShaderMaterial;
    const expected = def.id === 'QUARRY' ? 'CANYON' : def.id === 'COAST' ? 'COAST_SURFACE' : 'PINE_SURFACE';
    expect(material.defines).toEqual({ [expected]: 1 });
    expect(material.fragmentShader).not.toContain('fract((uv.x');
    if (def.id === 'PINE') expect(material.fragmentShader).toContain('trackDistance');
    if (def.id === 'COAST') expect(material.fragmentShader).toContain('Wind and runoff');
  });

  it('moves a single finish arch between the sprint, each practice finish and the full race', () => {
    const scene = new Scene();
    const setFinish = markers(scene, course);
    const arch = scene.getObjectByName('Finish arch')!;
    const ray = new Raycaster();
    expect(arch.position.z).toBeCloseTo(course.z[course.finishS]);
    for (const end of [400, ...sectors.map(s => s.end), finish]) {
      setFinish(end);
      const s = course.startS + end;
      expect(scene.children).toHaveLength(1);
      expect(scene.children[0]).toBe(arch);
      expect(arch.position.x).toBeCloseTo(course.x[s]);
      expect(arch.position.y).toBeCloseTo(course.surface(s, 0));
      expect(arch.position.z).toBeCloseTo(course.z[s]);
      expect(arch.rotation.y).toBeCloseTo(course.yawAt(s));
      // Each leg reaches the actual shoulder, even on banked or eroded ground.
      scene.updateMatrixWorld();
      const facing = new Vector3(course.tx[s], 0, course.tz[s]).normalize();
      const width = course.quarry ? course.hw + Math.max(quarryBuffer(course, s, -1), quarryBuffer(course, s, 1))
        : roadClearance(course.fork, s, 0, course.hw, true);
      for (const side of [-1, 1]) {
        const from = new Vector3();
        const d = side * (width + 1);
        course.pointAt(s, d, from);
        from.y = course.surface(s, d);
        ray.set(from.addScaledVector(facing, -2), facing);
        expect(ray.intersectObject(arch).length).toBeGreaterThan(0);
        // A rider's bars can reach 45 cm past the last legal wheel line.
        course.pointAt(s, side * (width + .45), from);
        from.y = course.surface(s, side * width) + 1;
        ray.set(from.addScaledVector(facing, -2), facing);
        expect(ray.intersectObject(arch)).toHaveLength(0);
      }
    }
  });

  if (def.id === 'QUARRY') it('breaks up the banks of a bend pool independently on each side', () => {
    const p = pools.find(pool => pool.s === 155)!;
    const { width, height, data } = wetMap.image;
    if (!(data instanceof Uint8Array)) throw new Error('Expected an 8-bit wetness mask');
    const opacity = (row: number, d: number) => data[row * width + Math.floor((d + 6) * width / 12)];
    let differences = 0;
    for (let y = 0; y < height; y++) {
      const u = ((y + .5) / height * wetLength - 4 - p.s) / p.rs;
      if (Math.abs(u) >= .85) continue;
      const dx = Math.sqrt(1 - u * u) * p.rd;
      if (Math.abs(opacity(y, p.d - dx) - opacity(y, p.d + dx)) > 45) differences++;
    }
    expect(differences).toBeGreaterThan(5);
  });

  it('matches the tyre contacts at every pool centre and on the dry line beside it', () => {
    expect(finish).toBe(1800);
    expect(wetLength).toBe(finish + 8);
    expect(wetMap.format).toBe(RedFormat);
    expect(wetMap.flipY).toBe(false);
    const { width, height } = wetMap.image;
    const data = wetMap.image.data;
    if (!(data instanceof Uint8Array)) throw new Error('Expected an 8-bit wetness mask');
    // All four texels used by bilinear sampling should agree away from the edge.
    const check = (s: number, d: number, wet: 0 | 1) => {
      const x = Math.floor(((d + 6) / 12) * width - 0.5);
      const y = Math.floor(((s + 4) / wetLength) * height - 0.5);
      const label = 'road metre ' + s + ', offset ' + d;
      expect(wetFraction(s, d, s, d, pools), label).toBe(wet);
      for (const row of [y, y + 1]) {
        for (const col of [x, x + 1]) expect(data[row * width + col], label).toBe(wet * 255);
      }
    };
    for (const sector of sectors) {
      expect(pools.some((p) => p.s >= sector.start && p.s < sector.end)).toBe(true);
    }
    for (const p of pools) {
      check(p.s, p.d, 1);
      check(p.s, p.d - Math.sign(p.d) * 1.5 * p.rd, 0);
    }
  });

  it('keeps the road ahead visible at every metre and rewinds the draw window on recovery', () => {
    // showAt takes absolute course coordinates, but the shader UVs omit the lead-in.
    const rows = course.n - 1;
    const stride = index.count / rows;
    function check(metre: number) {
      road.showAt(course.startS + metre);
      const { start, count } = road.geometry.drawRange;
      const stop = Math.min(start + count, index.count);
      const near = uv.getY(index.getX(start));
      const far = uv.getY(index.getX(stop - 1));
      const label = 'road metre ' + metre;
      expect(start % stride, label).toBe(0);
      expect(stop % stride, label).toBe(0);
      expect(near, label).toBeLessThanOrEqual(metre);
      expect(far, label).toBeGreaterThanOrEqual(Math.min(metre + 320, rows - course.startS));
      expect(stop - start, label).toBeLessThan(index.count);
      return start;
    }
    const grid = check(0);
    let previous = grid;
    for (let m = 1; m <= finish; m++) {
      const start = check(m);
      expect(start).toBeGreaterThanOrEqual(previous);
      previous = start;
    }
    for (const m of [1790, 1050, 400, 0]) {
      const afterRecovery = check(m);
      expect(afterRecovery).toBeLessThan(previous);
      previous = afterRecovery;
    }
    expect(previous).toBe(grid);
  });
});
