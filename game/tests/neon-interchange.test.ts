import { afterAll, describe, expect, it, vi } from 'vitest';
import { Box3, InstancedMesh, Matrix4, Mesh, type Object3D, Raycaster, Texture, Triangle, Vector3 } from 'three';
import { Session } from '../src/race/session';
import { climate } from '../src/race/climate';
import { addNeon, neonBuilder } from '../src/render/neon';
import { homeTime } from '../src/render/neon-arena';
import { loadNeon, parseArena, parseHome, parseInterchange, parseWaves } from '../src/render/neon-interchange';
import model from '../src/render/interchange.glb?url&inline';
import stadium from '../src/render/arena.glb?url&inline';
import waves from '../src/render/waves.glb?url&inline';
import home from '../src/render/home.glb?url&inline';
import { position, type Roads } from '../src/render/neon-road';
import { RaceWorld } from '../src/render/race-world';
import { NEON, neonBoards, neonWidth, spiral, type NeonPath } from '../src/world/neon';
import { NEON_BRIDGE } from '../src/world/neon-bridge';
import { triggerBridge } from './neon-bridge-fixture';

// Follow the grade of each metre of deck. Testing only model vertices misses
// long beams whose ends are both outside the road but span the racing line.
function clearances(roads: Roads) {
  const spans = [];
  for (const path of Object.keys(roads) as NeonPath[]) {
    const c = roads[path];
    for (let m = 0; m < c.finishS - c.startS; m++) {
      const a = position(c, m), b = position(c, m + 1);
      const opening = path === 'main' && m >= NEON_BRIDGE.entry && m < NEON_BRIDGE.end;
      const openingAt = c.def.deckGap;
      const gap = openingAt && m >= openingAt.lip && m < openingAt.landing;
      if (gap) a.y = b.y = path === 'cut' ? position(c, openingAt.landing).y : position(roads.catch, 0).y;
      const along = b.sub(a);
      const side = new Vector3(-along.z, 0, along.x).normalize();
      // The clearance box follows both the grade and the tilt across the road.
      side.y = c.surface(c.startS + m, 1) - c.surface(c.startS + m, 0);
      const frame = new Matrix4().makeBasis(side, new Vector3(0, 1, 0), along).setPosition(a);
      const w = Math.max(neonWidth(path, m), neonWidth(path, m + 1)) - .06;
      // Keep the complete flight path clear down to the catch lane, excluding
      // the vertical faces of the two slabs exactly at the gap boundaries.
      const height = opening ? NEON_BRIDGE.span * Math.sin(NEON_BRIDGE.maxAngle) + 4 : gap ? 17.5 - a.y : 3.4;
      const box = new Box3(new Vector3(-w, .08, gap && m === openingAt.lip ? .001 : 0),
        new Vector3(w, height, gap && m + 1 === openingAt.landing ? .999 : 1));
      const bounds = box.clone().applyMatrix4(frame);
      spans.push({ path, m, box, bounds, inverse: frame.invert() });
    }
  }
  return spans;
}

const asset = await (await fetch(model)).arrayBuffer();
const stands = await (await fetch(stadium)).arrayBuffer();
const bends = await (await fetch(waves)).arrayBuffer();
const homeBytes = await (await fetch(home)).arrayBuffer();
const build = neonBuilder(
  await parseInterchange(asset), await parseArena(stands), await parseWaves(bends), await parseHome(homeBytes),
);
const districts = [
  { bytes: asset, names: ['L3 portals', 'L3 viaduct', 'L3 hydraulics', 'Nexus spire'] },
  { bytes: stands, names: ['Grid arena', 'Sprint towers', 'Apex stations'] },
  { bytes: bends, names: ['Wave viaduct', 'Wave canopy', 'Tidal beacon', 'Loop gallery'] },
  { bytes: homeBytes, names: ['Hairpin terrace', 'Return frames', 'Aurora tower', 'Home viaduct'] },
];
const countdown = [500, 300, 100];

describe('Neon Hub Blender interchange', () => {
  const session = new Session('NEON');
  const texture = new Texture();
  const world = new RaceWorld(session, texture, texture, build);
  const { scene, road } = world;
  scene.updateMatrixWorld();
  afterAll(() => {
    world.dispose();
    texture.dispose();
  });

  const models = [...districts.flatMap(d => d.names), 'Spiral stays', 'Spiral flyover'];
  const names = [...models, 'Spectators', 'Circuit LED', 'Race display', 'Home clock', ...countdown.map(m => m + ' m')];

  // Exercise every combination, including the fully procedural fallback.
  const combinations = Array.from({ length: 2 ** districts.length }, (_, mask) => ({
    available: districts.map((_, bit) => Boolean(mask & (1 << bit))),
  }));
  it.each(combinations)('retains the available districts $available', async ({ available }) => {
    const request = vi.spyOn(globalThis, 'fetch');
    for (const [i, { bytes }] of districts.entries()) {
      request.mockResolvedValueOnce(available[i] ? new Response(bytes) : new Response(null, { status: 404 }));
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const builder = await loadNeon();
      expect(builder === addNeon).toBe(!available.some(Boolean));
      const partial = new RaceWorld(session, texture, texture, builder);
      try {
        for (const [i, district] of districts.entries()) {
          for (const name of district.names) expect(!!partial.scene.getObjectByName(name), name).toBe(available[i]);
        }
        for (const left of countdown) expect(!!partial.scene.getObjectByName(left + ' m')).toBe(available[3]);
        expect(partial.scene.getObjectByName('L0    回环    ↩ A')).toBeDefined();
        expect(partial.scene.getObjectByName('↑ 主路 C | ↗ 黄道加速')).toBeDefined();
        expect(partial.scene.getObjectByName('Neon decks')).toBeDefined();
        expect(warn).toHaveBeenCalledTimes(available.filter(v => !v).length);
      } finally {
        partial.dispose();
      }
    } finally {
      request.mockRestore();
      warn.mockRestore();
    }
  });

  it('shelters the lower crossing while leaving the upper carriageway in the rain', () => {
    const rain = (m: number) => {
      session.bike.proj.s = session.course.startS + m;
      world.weather.update(3, .8, 0, true, false, false, climate('storm', 0));
      return world.weather.rain.material.uniforms.density.value;
    };
    try {
      const outside = rain(spiral.upper);
      expect(outside).toBeGreaterThan(0);
      expect(rain(spiral.lower)).toBeCloseTo(outside * .16);
      expect(rain(spiral.lower + 15)).toBe(outside);
    } finally {
      session.reset();
    }
  });

  it.each([false, true])('shelters only the covered part of L0 (gallery loaded %s)', async loaded => {
    const s = new Session('NEON');
    const city = new RaceWorld(s, texture, texture, loaded ? neonBuilder(undefined, undefined, await parseWaves(bends)) : addNeon);
    try {
      const n = s.neon!;
      const sample = (m: number) => {
        s.bike.proj.s = n.roads.loop.startS + m;
        city.weather.update(3, .8, 0, true, false, false, climate('storm', 0));
        return city.weather.rain.material.uniforms.density.value;
      };
      const outside = sample(130);
      n.path = 'loop';
      s.distance = NEON.A;
      expect(sample(83)).toBe(outside);
      expect(sample(130)).toBeCloseTo(outside * (loaded ? .08 : 1));
      if (loaded) {
        for (const m of [95, 169]) {
          expect(sample(m)).toBeGreaterThan(sample(130));
          expect(sample(m)).toBeLessThan(outside);
        }
      }
      expect(sample(186)).toBe(outside);
      s.reset();
      expect(sample(130)).toBe(outside);
    } finally {
      city.dispose();
    }
  });

  it('uses the total time only on the home approach, including the last practice sector', () => {
    const ride = new Session('NEON');
    for (const mode of ['full', 'race', 'practice'] as const) {
      ride.reset(mode, 2);
      expect(homeTime(ride)).toBeUndefined();
      ride.distance = NEON.total - 50;
      ride.time = 125.374;
      expect(homeTime(ride)).toBe('02:05.3');
      ride.finished = true;
      expect(homeTime(ride)).toBe('02:05.37');
      ride.reset('practice', 0);
      ride.distance = ride.endM - 1;
      expect(homeTime(ride)).toBeUndefined();
    }
  });

  it('keeps buildings beside the jump while protecting the actual landmark footprints', () => {
    const city = scene.getObjectByName('Night skyline') as InstancedMesh;
    const occupied = ['Nexus spire', 'Grid arena', 'Sprint towers', 'Tidal beacon', 'Aurora tower']
      .map(name => new Box3().setFromObject(scene.getObjectByName(name)!));
    const corridor = occupied[0].clone().expandByScalar(2);
    corridor.min.x = corridor.max.x;
    corridor.max.x = position(session.neon!.roads.jump, NEON.lip - 15).x;
    let neighbours = 0;
    const matrix = new Matrix4();
    const block = new Box3();
    for (let i = 0; i < city.count; i++) {
      city.getMatrixAt(i, matrix);
      block.min.setScalar(-.5);
      block.max.setScalar(.5);
      block.applyMatrix4(matrix);
      if (occupied.some(site => site.intersectsBox(block))) throw Error('Overlapping tower ' + i);
      if (corridor.intersectsBox(block)) neighbours++;
    }
    expect(neighbours).toBeGreaterThan(0);
  });

  const blockers = models.map(name => scene.getObjectByName(name)!);
  const { main, high, loop, catch: recovery } = session.neon!.roads;
  const finish = scene.children.find(o => o.name.includes('FINISH'))!;
  const fork = scene.getObjectByName('↖ 高架 +40 | ↑ 街道 | ↗ 回环')!;
  function checkBoard(board: Object3D, c: Roads['main'], m: number, distance = 21) {
    for (const h of [1.55, 3.2]) {
      const eye = position(c, m - distance, 0, h);
      for (const offset of [-.38, 0, .38]) {
        const direction = board.localToWorld(new Vector3(offset, 0, 0)).sub(eye);
        const far = direction.length() - .01;
        const ray = new Raycaster(eye, direction.normalize(), 0, far);
        const hits = ray.intersectObjects(blockers).map(hit => hit.object.name);
        expect(hits, `${board.name} from ${m - distance} m, height ${h}, offset ${offset}`).toEqual([]);
      }
    }
  }

  it('leaves the live route boards, finish sign and timer visible on approach', () => {
    checkBoard(finish, main, NEON.total);
    checkBoard(scene.getObjectByName('Home clock')!, main, NEON.total);
    checkBoard(scene.getObjectByName('Race display')!, main, 34);
    checkBoard(scene.getObjectByName('右弯外倾   ↗')!, main, neonBoards.offCamber);
    checkBoard(scene.getObjectByName('↖   坡顶左弯')!, main, neonBoards.crest);
    checkBoard(scene.getObjectByName('盘龙立交   ↗   螺旋上坡')!, main, neonBoards.spiral);
    checkBoard(scene.getObjectByName('↖   下坡左弯')!, main, neonBoards.descent);
    checkBoard(scene.getObjectByName('↑ 蓝线绕行 | ↗ 跃迁 −50')!, main, neonBoards.jump);
    checkBoard(fork, main, neonBoards.fork);
    checkBoard(scene.getObjectByName('L1    红灯缓减速')!, main, NEON.signal);
    checkBoard(scene.getObjectByName('L2    加速    +40')!, high, NEON.charge - 24);
  });

  it('keeps the return sign and the three-way A board visible from inside L0', () => {
    checkBoard(scene.getObjectByName('L0    回环    ↩ A')!, loop, neonBoards.loop);
    // The A board spans both incoming decks seven metres before they meet.
    const beforeMerge = NEON.loopExit - neonBoards.fork;
    checkBoard(fork, loop, loop.finishS - loop.startS - beforeMerge);
  });

  it('keeps both rows of braking boards in view past the grandstands', () => {
    for (const m of [102, 112, 122]) {
      for (const side of [-1, 1]) {
        const target = position(main, m, side * (neonWidth('main', m) + 2.26), 3.36);
        for (const h of [1.55, 3.2]) {
          const eye = position(main, m - 21, 0, h);
          const direction = target.clone().sub(eye).normalize();
          const [hit] = new Raycaster(eye, direction).intersectObjects(blockers);
          expect(hit?.object.name, 'braking board at ' + m).toBe('Hairpin terrace');
          expect(hit.point.distanceTo(target)).toBeLessThan(.5);
        }
      }
    }
  });

  it('keeps the C fork and merge signs clear on the main and recovery lanes', () => {
    checkBoard(scene.getObjectByName('↑ 主路 C | ↗ 黄道加速')!, main, NEON.outerStart - 27);
    checkBoard(scene.getObjectByName('↑ 汇合 C')!, recovery, recovery.finishS - recovery.startS - 54);
    checkBoard(scene.getObjectByName('↖ 飞越近道 | ↑ 回程主路')!, main, neonBoards.cut);
    checkBoard(scene.getObjectByName('↑   断口 16 m')!, session.neon!.roads.cut, neonBoards.cutRamp);
  });

  it('keeps the distance boards and the long view of the finish clear', () => {
    for (const left of countdown) {
      const board = scene.getObjectByName(left + ' m')!;
      const m = NEON.total - left;
      const centre = position(main, m);
      const actual = board.getWorldPosition(new Vector3());
      expect(Math.hypot(centre.x - actual.x, centre.z - actual.z), board.name).toBeLessThan(1);
      checkBoard(board, main, m);
    }
    checkBoard(finish, main, NEON.total, 90);
    checkBoard(scene.getObjectByName('Home clock')!, main, NEON.total, 90);
  });

  it.each([0, 1])('leaves the practice finish visible at the end of sector %i', sector => {
    const end = session.sectors[sector].end;
    world.setFinish(end);
    try {
      checkBoard(finish, main, end);
    } finally {
      world.setFinish(session.endM);
      finish.updateMatrixWorld();
    }
  });

  it('hides only the bridge undersides in the road reflection', () => {
    const visible = new Set<string>();
    scene.traverseVisible(o => visible.add(o.name));
    for (const name of names) expect(visible.has(name), name).toBe(true);
    road.visible = false;
    try {
      visible.clear();
      scene.traverseVisible(o => visible.add(o.name));
      const undersides = ['L3 viaduct', 'Wave viaduct', 'Home viaduct', 'Spiral flyover'];
      for (const name of names) expect(visible.has(name), name).toBe(!undersides.includes(name));
    } finally {
      road.visible = true;
    }
  });

  function checkMesh(mesh: Mesh, spans: ReturnType<typeof clearances>) {
    const name = mesh.name;
    expect(mesh).toBeInstanceOf(Mesh);
    const bounds = new Box3().setFromObject(mesh);
    const nearby = spans.filter(span => bounds.intersectsBox(span.bounds));
    const xyz = mesh.geometry.getAttribute('position'), index = mesh.geometry.index;
    const count = index?.count ?? xyz.count;
    expect(count).toBeGreaterThan(0);
    const face = new Triangle(), local = new Triangle(), faceBounds = new Box3();
    const points = [face.a, face.b, face.c];
    const vertex = (i: number) => index?.getX(i) ?? i;
    for (let i = 0; i < count; i += 3) {
      for (const [j, p] of points.entries()) mesh.getVertexPosition(vertex(i + j), p).applyMatrix4(mesh.matrixWorld);
      faceBounds.setFromPoints(points);
      for (const { path, m, bounds, box, inverse } of nearby) {
        if (!bounds.intersectsBox(faceBounds)) continue;
        local.copy(face);
        local.a.applyMatrix4(inverse);
        local.b.applyMatrix4(inverse);
        local.c.applyMatrix4(inverse);
        if (box.intersectsTriangle(local)) throw Error(`${name} triangle ${i / 3} crosses ${path} at ${m} m`);
      }
    }
  }
  const spans = clearances(session.neon!.roads);
  it.each(names)('keeps %s out of all lanes and the jump gap', name => {
    checkMesh(scene.getObjectByName(name) as Mesh, spans);
  });

  it('keeps the L3 jump static and both lifting assemblies out of the high road', () => {
    const start = triggerBridge(session);
    const high = spans.filter(span => span.path === 'high');
    try {
      for (const elapsed of [0, NEON_BRIDGE.rampUp / 2, NEON_BRIDGE.rampUp]) {
        session.bike.environmentTime = start + elapsed;
        world.scenery(0);
        scene.updateMatrixWorld();
        for (const name of ['L3 portals', 'L3 viaduct', 'L3 hydraulics']) {
          const mesh = scene.getObjectByName(name) as Mesh;
          expect(mesh.morphTargetInfluences?.some(weight => weight !== 0)).not.toBe(true);
        }
        for (const side of ['west', 'east']) {
          const base = scene.getObjectByName('Bascule ' + side + ' bearing')!;
          checkMesh(base.getObjectByName('Hoist towers') as Mesh, spans);
          const body = base.getObjectByName('Bascule ' + side)!;
          for (const mesh of body.children) checkMesh(mesh as Mesh, high);
        }
      }
    } finally {
      session.reset();
      world.scenery(0);
    }
  });
});
