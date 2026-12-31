import { afterAll, describe, expect, it } from 'vitest';
import { Box3, Color, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Ray, Raycaster, Scene, Texture, Vector3 } from 'three';
import { Session, STEP } from '../src/race/session';
import { PacedSession } from './paced-session';
import { gridColors } from '../src/race/grid';
import { Pack } from '../src/race/pack';
import { Competitors } from '../src/render/competitors';
import { capture, POSE_N } from '../src/sim/pose';
import { NEON, neonWidth, precisionGates, precisionLane, spiral, type NeonPath } from '../src/world/neon';
import { NEON_BRIDGE } from '../src/world/neon-bridge';
import { addNeon } from '../src/render/neon';
import { position } from '../src/render/neon-road';
import { RaceWorld } from '../src/render/race-world';
import { secureBridge, triggerBridge } from './neon-bridge-fixture';

describe('Neon Hub elevated scene', () => {
  const session = new Session('NEON');
  const roads = session.neon!.roads;
  const texture = new Texture();
  const world = new RaceWorld(session, texture, texture, addNeon);
  const { scene, road } = world;
  scene.updateMatrixWorld();
  afterAll(() => {
    world.dispose();
    texture.dispose();
  });

  function hits(path: NeonPath, metre: number, d = 0) {
    const p = position(roads[path], metre, d);
    const ray = new Raycaster(p.setY(40), new Vector3(0,-1,0));
    return ray.intersectObject(road).map(h => h.point.y);
  }

  it('builds a lightweight city instead of an inland heightfield', () => {
    expect(scene).toBeInstanceOf(Scene);
    expect(scene.getObjectByName('Night skyline')).toBeDefined();
    expect(scene.getObjectByName('Falling rock')).toBeUndefined();
    expect(road.geometry.getAttribute('position').count).toBeLessThan(25000);
    for (const path of Object.keys(roads) as NeonPath[]) {
      const c = roads[path];
      const m = path === 'main' ? NEON.signal : path === 'jump' ? NEON.lip-6 : 83;
      const y = c.surface(c.startS+m, 0);
      expect(hits(path, m, 1.4).some(h => Math.abs(h-y)<.05), path).toBe(true);
    }
  });

  it('keeps both sides of the banked asphalt on the tyre surface', () => {
    for (const m of [500, 675, 737, 770, 804]) {
      for (const d of [-4.8, 4.8]) {
        const p = position(roads.main, m, d);
        const ground = session.terrain.height(p.x, p.z);
        expect(Math.abs(ground - p.y)).toBeLessThan(.04);
        expect(Math.abs(hits('main', m, d)[0] - ground)).toBeLessThan(.04);
      }
    }
  });

  it.each([1.55, 2.9])('hides then reveals the downhill left over the crest at %s m eye height', h => {
    const rayToExit = (m: number) => {
      const eye = position(roads.main, m, 0, h);
      const direction = position(roads.main, 790, 0, .1).sub(eye);
      const far = direction.length() - .02;
      return new Raycaster(eye, direction.normalize(), 0, far).intersectObject(road, false)[0];
    };
    const obstruction = rayToExit(740);
    expect(obstruction.uv!.y).toBeGreaterThan(740);
    expect(obstruction.uv!.y).toBeLessThan(770);
    expect(rayToExit(765)).toBeUndefined();
  });

  it('draws nearby riders on other decks even when they trail in timing metres', () => {
    const s = new Session('NEON');
    s.reset('race');
    const pack = new Pack(s, 1), rival = pack.riders[0];
    s.sector = 2;
    s.distance = NEON.A - .1;
    s.bike.place(s.course.startS + s.distance, 0, 18);
    s.step({ gas: true, left: true, right: false, brake: false, rear: false });
    expect(s.neon!.path).toBe('high');
    const grid = new Scene(), actors = new Competitors(grid);
    actors.setGrid(pack, gridColors('#ffd217'));
    // On this switchback 200 timing metres behind is only 97 m away in space.
    for (const [behind, visible] of [[10, true], [200, true], [500, false]] as const) {
      rival.distance = NEON.A - behind;
      rival.bike.place(s.course.startS + rival.distance, 0, 18);
      actors.tick(true);
      actors.draw(s, { night: 1, dusk: 0 }, STEP, 1, false, true);
      expect(grid.getObjectByName('AI 12')!.visible).toBe(visible);
    }
  });

  it('keeps the jump gap open and the lower catch lane intact', () => {
    const deck = hits('jump', NEON.lip - 2, .2);
    const gap = hits('jump', (NEON.lip + NEON.landing) / 2, .2);
    const landing = hits('jump', NEON.landing + 2, .2);
    expect(deck[0]).toBeGreaterThan(12);
    expect(gap[0]).toBeCloseTo(6, 1);
    expect(landing[0]).toBeCloseTo(12, 1);
  });

  it('rotates two rigid road spans about the banks and exposes the actual void between their tips', () => {
    const { entry, end, rampUp, hold, rampDown, span, halfWidth, maxAngle } = NEON_BRIDGE;
    const leaves = ['Bascule west', 'Bascule east'].map(name => scene.getObjectByName(name)!);
    const start = triggerBridge(session);
    const update = () => {
      world.scenery(0);
      scene.updateMatrixWorld();
    };
    const centre = (entry + end) / 2;
    const l3 = () => [NEON.lip - 2, NEON.landing + 2].map(m => hits('jump', m)[0]);
    const original = l3();
    const check = (angle: number) => {
      const reach = Math.cos(angle) * span, lift = Math.sin(angle) * span;
      const tips = leaves.map((leaf, i) => {
        const hinge = position(roads.main, i ? end : entry);
        const tip = leaf.localToWorld(new Vector3(0, 0, -span));
        expect(leaf.getWorldPosition(new Vector3()).distanceTo(hinge)).toBeCloseTo(0, 5);
        expect(tip.distanceTo(hinge)).toBeCloseTo(span, 5);
        expect(tip.y).toBeCloseTo(hinge.y + lift, 5);
        const surface = scene.getObjectByName(leaf.name + ' pavement')!;
        expect(surface.localToWorld(new Vector3(0, 0, -span)).distanceTo(tip)).toBeCloseTo(0, 5);
        const at = (fraction: number) => i ? end - fraction * reach : entry + fraction * reach;
        for (const d of [0, halfWidth - .1, .1 - halfWidth]) {
          for (const f of [.05, .5, .95]) {
            const samples = hits('main', at(f), d).filter(y => y > -.01);
            expect(samples[0]).toBeCloseTo(f * lift, 3);
            if (angle) expect(samples.some(y => Math.abs(y) < .001)).toBe(false);
          }
          // There must be no original road bridging the gap.
          if (angle) expect(hits('main', centre, d).filter(y => y > -.01)).toEqual([]);
        }
        return tip;
      });
      expect(tips[0].distanceTo(tips[1])).toBeCloseTo(2 * (span - reach), 3);
      if (!angle) expect(hits('main', centre - .01)[0]).toBeCloseTo(0, 4);
      const origin = position(roads.main, centre, 0, .5);
      for (const side of [-1, 1]) {
        const dir = position(roads.main, centre, side, .5).sub(origin).normalize();
        const ray = new Raycaster(origin, dir, 0, halfWidth + .2);
        expect(ray.intersectObject(scene.getObjectByName('Neon parapets')!)).toEqual([]);
      }
      expect(l3()).toEqual(original);
    };
    try {
      const descent = rampUp + hold;
      for (const elapsed of [0, rampUp / 2, rampUp, descent + rampDown / 2, descent + rampDown]) {
        session.bike.environmentTime = start + elapsed;
        update();
        const { angle } = session.neon!.bridge;
        if (elapsed === 0) expect(angle).toBe(0);
        if (elapsed === rampUp / 2) {
          expect(angle).toBeGreaterThan(0);
          expect(angle).toBeLessThan(maxAngle);
        }
        if (elapsed === rampUp) expect(angle).toBeCloseTo(maxAngle);
        if (elapsed >= rampUp) {
          const blocked = elapsed < descent + rampDown;
          expect(angle > 0).toBe(blocked);
          for (const leaf of leaves) {
            const lights = (leaf.children[1] as Mesh).material as MeshBasicMaterial;
            expect(lights.color.r > lights.color.g).toBe(blocked);
            expect(leaf.parent!.getObjectByName('Leaf shackles')!.rotation.x).toBeCloseTo(angle);
          }
        }
        check(angle);
      }
    } finally {
      session.reset();
      update();
    }
    check(0);
  });

  it('locks the road, integrated rail lights and chain anchors at the exact arrival angle', () => {
    const start = triggerBridge(session);
    try {
      secureBridge(session, start, NEON_BRIDGE.rampUp * .61);
      const { angle } = session.neon!.bridge;
      session.bike.environmentTime += NEON_BRIDGE.rampUp;
      world.scenery(0);
      scene.updateMatrixWorld();
      for (const side of ['west', 'east']) {
        const name = 'Bascule ' + side;
        const body = scene.getObjectByName(name)!;
        const anchor = body.parent!.getObjectByName('Leaf shackles')!;
        const pavement = scene.getObjectByName(name + ' pavement')! as Mesh;
        expect(body.rotation.x).toBeCloseTo(angle);
        expect(anchor.rotation.x).toBeCloseTo(angle);
        expect(pavement.rotation.x).toBeCloseTo(angle);
        const lights = (body.children[1] as Mesh).material as MeshBasicMaterial;
        expect(lights.color.g).toBeGreaterThan(lights.color.r);
      }
    } finally {
      session.reset();
      world.scenery(0);
      scene.updateMatrixWorld();
    }
  });

  it('marks the right exit and keeps it connected above the separate recovery lane', () => {
    const sign = scene.getObjectByName('↑ 紫线 | ↗ 黄道加速')!;
    expect(sign.position.y - sign.scale.y / 2).toBeGreaterThan(16);
    const entry = hits('yellow', 2, .2);
    expect(entry[0]).toBeCloseTo(12, 1);
    expect(entry.at(-1)).toBeCloseTo(6, 1);
    const ramp = roads.yellow;
    for (const m of [12, 33, 52, 73, ramp.finishS - ramp.startS - 1]) {
      const origin = position(ramp, m, .3).setY(40);
      const ray = new Raycaster(origin, new Vector3(0,-1,0));
      const hit = ray.intersectObject(road)[0];
      expect(hit.point.y).toBeCloseTo(ramp.surface(ramp.startS + m, .3), 1);
      expect(road.geometry.getAttribute('deck').getY(hit.face!.a)).toBe(4);
    }
  });

  it('leaves a real opening between the orange launch and landing decks', () => {
    const cut = roads.cut;
    for (const m of [NEON.cutLip - 1, NEON.cutLanding + 1, NEON.cutBoost]) {
      const origin = position(cut, m, .2).setY(40);
      const [hit] = new Raycaster(origin, new Vector3(0, -1, 0)).intersectObject(road);
      expect(hit.point.y).toBeCloseTo(cut.surface(cut.startS + m, .2), 1);
      expect(road.geometry.getAttribute('deck').getY(hit.face!.a)).toBe(7);
    }
    for (let m = NEON.cutLip + 1; m < NEON.cutLanding; m++) {
      for (const d of [-3, 0, 3]) expect(hits('cut', m, d)).toEqual([]);
    }
  });

  it('shows both C directions and paints the outbound yellow deck through its timing line', () => {
    for (const [name, deck] of [['↑ 主路 C | ↗ 黄道加速', roads.main], ['↑ 汇合 C', roads.catch],
      ['↖ 左行    对向来车', roads.catch]] as const) {
      const sign = scene.getObjectByName(name)!;
      const pr = deck.project(sign.position.x, sign.position.z, -1, { s: 0, d: 0, i: 0 });
      expect(sign.position.y - sign.scale.y / 2 - deck.surface(pr.s, pr.d)).toBeGreaterThan(4);
    }
    const c = roads.outer;
    expect(road.material.uniforms.outerGate.value).toBe(NEON.outerGate);
    for (const m of [3, 15, 25, NEON.outerGate, 46, 120, 208, 244]) {
      const origin = position(c, m, .2).setY(40);
      const hit = new Raycaster(origin, new Vector3(0, -1, 0)).intersectObject(road)[0];
      expect(Math.abs(hit.point.y - c.surface(c.startS + m, .2))).toBeLessThan(.05);
      expect(road.geometry.getAttribute('deck').getY(hit.face!.a)).toBe(4);
      expect(road.geometry.getAttribute('deck').getZ(hit.face!.a)).toBe(1);
    }
  });

  it('aligns the two acceleration pads with their gates and leaves the recovery deck unmarked', () => {
    for (const [path, at, pad] of [['yellow', NEON.yellowBoost, -1], ['outer', NEON.outerBoost, 1],
      ['catch', 78, 0]] as const) {
      const p = position(roads[path], at, .4);
      const ray = new Raycaster(p.clone().add(new Vector3(0, 1, 0)), new Vector3(0, -1, 0));
      const hit = ray.intersectObject(road)[0];
      expect(road.geometry.getAttribute('deck').getZ(hit.face!.a)).toBe(pad);
      if (pad) expect(road.material.uniforms[path + 'Boost'].value).toBe(at);
    }
  });

  it('paints seven timing lines across the main deck without copying them to other decks at the same local metre', () => {
    const xyz = road.geometry.getAttribute('position'), uv = road.geometry.getAttribute('uv');
    const paint = road.geometry.getAttribute('marking');
    expect(paint.count).toBe(xyz.count);
    const lines = new Map<number, Set<number>>();
    for (let i = 0; i < paint.count; i++) {
      if (!paint.getZ(i)) continue;
      const m = uv.getY(i), d = uv.getX(i), at = m + paint.getX(i);
      // The high charge pad and the yellow split also use local metre 132.
      const p = new Vector3().fromBufferAttribute(xyz, i);
      expect(p.distanceTo(position(roads.main, m, d)), `mark at ${m} m`).toBeLessThan(.001);
      const gate = precisionGates.find(g => g.m === at);
      expect(gate, `mark at ${m} m points to ${at} m`).toBeDefined();
      expect(paint.getY(i)).toBe('side' in gate! ? gate.side : 0);
      if (m !== at) continue;
      if (!lines.has(m)) lines.set(m, new Set());
      lines.get(m)!.add(Math.sign(d));
    }
    expect([...lines.keys()]).toEqual([132, 606, 668, 730, 2522, 2614, 2730]);
    for (const span of lines.values()) expect(span).toEqual(new Set([-1, 0, 1]));
  });

  it('shows the speed limits, green lane edges and red crosses even without the Blender districts', () => {
    const frames = scene.getObjectByName('Interchange structures') as InstancedMesh;
    const { main } = roads;
    for (const gate of precisionGates) {
      const { m } = gate, yaw = main.yawAt(main.startS + m);
      if ('limit' in gate) {
        const sign = scene.getObjectByName(gate.limit + ' km/h')!;
        const centre = position(main, m);
        expect(sign.position.x).toBeCloseTo(centre.x);
        expect(sign.position.z).toBeCloseTo(centre.z);
        expect(sign.position.y - sign.scale.y / 2 - centre.y).toBeGreaterThan(4);
        expect(sign.rotation.y).toBeCloseTo(yaw);
        continue;
      }
      const forward = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
      function light(d: number) {
        const origin = position(main, m, d, 5.4).addScaledVector(forward, -1);
        const hit = new Raycaster(origin, forward, 0, 2).intersectObject(frames)[0];
        expect(hit?.instanceId, `gate at ${m} m, offset ${d} m`).toBeDefined();
        const tint = new Color();
        frames.getColorAt(hit.instanceId!, tint);
        return tint;
      }
      const centre = gate.side * precisionLane.centre;
      for (const d of [centre - precisionLane.halfWidth, centre + precisionLane.halfWidth]) {
        const color = light(d);
        expect(color.g - color.r).toBeGreaterThan(.5);
      }
      for (const d of [0, -centre]) {
        const color = light(d);
        expect(color.r - color.g).toBeGreaterThan(.5);
      }
    }
  });

  it('keeps intersecting decks and their beams clear of riders and the chase camera', () => {
    const parapets = scene.getObjectByName('Neon parapets') as Mesh;
    const conflicts = new Set<string>();
    const proj = { s: 0, d: 0, i: 0 };
    // Sample the actual renderer vertices, including the inside and outside
    // shoulders. A centreline-only check misses beams across the other lanes.
    for (const mesh of [road, parapets]) {
      const xyz = mesh.geometry.getAttribute('position');
      for (const path of Object.keys(roads) as NeonPath[]) {
        const c = roads[path];
        for (let i = 0; i < xyz.count; i++) {
          c.project(xyz.getX(i), xyz.getZ(i), -1, proj);
          const m = proj.s - c.startS;
          if (m < 0 || proj.s > c.finishS || Math.abs(proj.d) > neonWidth(path, m) - .06) continue;
          const gap = c.def.deckGap;
          if (gap && m > gap.lip && m < gap.landing) continue;
          const h = xyz.getY(i) - c.surface(proj.s, proj.d);
          // Coplanar join surfaces use a small depth bias to avoid flicker.
          if (h > .05 && h < 3.4) conflicts.add(`${mesh.name} over ${path} at ${Math.round(m)}`);
        }
      }
    }
    expect([...conflicts]).toEqual([]);
  });

  it('retains visible outer barriers on both approaches and through each split', () => {
    const parapets = scene.getObjectByName('Neon parapets')!;
    for (const [path, m, side] of [
      ['main', NEON.A - 2, -1], ['main', NEON.A - 2, 1], ['high', 5, -1], ['loop', 4, 1],
      ['main', NEON.D - 2, -1], ['main', NEON.D - 2, 1], ['main', NEON.D + 2, -1], ['jump', 2, 1],
      ['jump', NEON.split - 2, -1], ['jump', NEON.split - 2, 1], ['jump', NEON.split + 7, -1],
      ['yellow', 7, 1], ['yellow', 47, -1], ['yellow', 47, 1],
      ['outer', 48, -1], ['outer', 48, 1], ['outer', 120, -1], ['outer', 120, 1],
      ['cut', 52, -1], ['cut', 52, 1], ['cut', 92, -1], ['cut', 92, 1],
      ['main', 2464, -1], ['main', 2564, 1], ['main', 2664, -1],
    ] as const) {
      const c = roads[path], from = position(c, m, 0, .5);
      const dir = position(c, m, side, .5).sub(from).normalize();
      const ray = new Raycaster(from, dir, 0, 12);
      const hit = ray.intersectObject(parapets)[0];
      expect(hit?.distance, `${path} at ${m} side ${side}`).toBeCloseTo(neonWidth(path, m), 1);
    }
  });

  it('ends the rail inside the last metre of each junction without blocking the shared lane', () => {
    const parapets = scene.getObjectByName('Neon parapets')!;
    // The road mesh is sampled once per metre. Check between vertices on
    // the solid side, then one metre into the opening along the same edge.
    for (const [path, m, side, into] of [
      ['main', 1245.375, 1, 1], ['main', 1372.875, -1, -1], ['main', 1509.125, -1, 1],
      ['jump', 23.875, -1, -1], ['jump', 164.625, 1, -1], ['yellow', 90.125, 1, 1],
      ['catch', 242.125, -1, 1], ['outer', 189.625, -1, 1],
    ] as const) {
      const c = roads[path];
      function rail(at: number) {
        const d = side * neonWidth(path, at);
        const from = position(c, at, d - side * .25, .5);
        const dir = position(c, at, d, .5).sub(from).normalize();
        return new Raycaster(from, dir, 0, .5).intersectObject(parapets)[0]?.distance;
      }
      expect(rail(m), `${path} at ${m}`).toBeCloseTo(.25, 1);
      expect(rail(m + into), `${path} at ${m + into}`).toBeUndefined();
    }
  });

  it('keeps the underside of the viaduct out of the reflected street view', () => {
    const supports = scene.getObjectByName('Viaduct supports') as InstancedMesh;
    expect(supports.count).toBeGreaterThan(0);
    const visible = new Set<string>();
    road.visible = false;
    try {
      scene.traverseVisible(object => visible.add(object.name));
    } finally {
      road.visible = true;
    }
    expect(visible.has(supports.name)).toBe(false);
    expect(visible.has('Interchange structures')).toBe(true);
    expect(visible.has('Night skyline')).toBe(true);
  });

  it('keeps bridge piers and sign supports off every rideable deck', () => {
    const box = new Box3(new Vector3(-.5,-.5,-.5), new Vector3(.5,.5,.5));
    const pieces = ['Interchange structures', 'Viaduct supports'].flatMap(name => {
      const blocks = scene.getObjectByName(name) as InstancedMesh;
      return Array.from({ length: blocks.count }, (_, i) => {
        const matrix = new Matrix4();
        blocks.getMatrixAt(i, matrix);
        matrix.premultiply(blocks.matrixWorld);
        return { bounds: box.clone().applyMatrix4(matrix), inverse: matrix.invert(), i: `${name} ${i}` };
      });
    });
    const conflicts = new Set<string>();
    const ray = new Ray(), point = new Vector3();
    for (const path of Object.keys(roads) as NeonPath[]) {
      const c = roads[path];
      for (let m = 0; m <= c.finishS-c.startS; m += .5) {
        const w = neonWidth(path,m)-.06;
        const a = position(c,m,-w), b = position(c,m,w);
        let height = 3;
        const gap = c.def.deckGap;
        if (gap && m > gap.lip && m < gap.landing) {
          // Reserve the full envelope from the recovery lane to the apex.
          a.y = b.y = path === 'cut' ? c.surface(c.startS + gap.landing, 0) : 6;
          height = 17.5 - a.y;
        }
        const span = new Box3().setFromPoints([a,b]);
        span.min.y += .08;
        span.max.y += height;
        for (const { bounds, inverse, i } of pieces) {
          if (!bounds.intersectsBox(span)) continue;
          // Maintain the same clearance at both edges of a banked deck.
          for (const h of [.08, (.08+height)/2, height]) {
            ray.origin.copy(a).setY(a.y+h).applyMatrix4(inverse);
            ray.direction.copy(b).setY(b.y+h).applyMatrix4(inverse).sub(ray.origin);
            const distance = ray.direction.length();
            ray.direction.normalize();
            if (ray.intersectBox(box,point) && point.distanceTo(ray.origin)<distance)
              conflicts.add(path + ' / ' + i + ' / ' + Math.floor(m));
          }
        }
      }
    }
    expect([...conflicts]).toEqual([]);
  });

  it('lights the signal by simulation time and moves the finish between modes', () => {
    const { signalColor, goal } = road.material.uniforms;
    for (const [time, channel] of [[0, 1], [6, 0], [8, 0], [12, 1]]) {
      session.bike.environmentTime = time;
      world.scenery(0);
      expect(signalColor.value.getComponent(channel)).toBe(1);
      if (time === 6) expect(signalColor.value.y).toBeGreaterThan(.7);
      if (time === 8) expect(signalColor.value.y).toBeLessThan(.1);
    }
    const banner = scene.children.find(o => o instanceof Mesh && o.name.includes('FINISH'))!;
    for (const gate of session.sectors) {
      world.setFinish(gate.end);
      expect(goal.value).toBe(gate.end);
      expect(banner.position.x).toBeCloseTo(position(roads.main, gate.end).x);
    }
  });

  it.each([[0, 0], [3, 0], [0, 2.5]])('frames the whole bridge flight after waiting %i s and braking %f s', (delay, brake) => {
    const ride = new PacedSession('NEON'), b = ride.bike, c = ride.course;
    const camera = new PerspectiveCamera(60, 16 / 9, .12, 850);
    const pose = new Float32Array(POSE_N);
    const { entry, end } = NEON_BRIDGE;
    const rider = scene.getObjectByName('Chase rider')!.children[0], point = new Vector3();
    let samples = 0, steepest = 0, clearance = Infinity, held = 0, afterHinge = 0;
    let top = -Infinity, bottom = Infinity;
    ride.reset('practice', 2);
    world.chase.reset();
    for (let tick = 0; tick < 45 / STEP && ride.distance < NEON.B && !ride.fall.active; tick++) {
      const braking = ride.neon!.bridge.mode === 'raising' && held++ < brake / STEP;
      ride.step({ gas: tick * STEP >= delay, brake: braking, rear: false, left: false, right: false });
      if (ride.distance < entry - 20 || tick % 2) continue;
      capture(b, pose);
      world.chase.follow(camera, pose, ride, STEP * 2, false);
      camera.updateMatrixWorld();
      rider.updateMatrixWorld();
      top = Math.max(top, point.set(0, 1.79, -.17).applyMatrix4(rider.matrixWorld).project(camera).y);
      bottom = Math.min(bottom, point.set(0, 0, .74).applyMatrix4(rider.matrixWorld).project(camera).y);
      if (!b.grounded && ride.distance > end + 8) afterHinge++;
      const { x, y, z } = camera.position;
      const pr = c.project(x, z, b.proj.i, { s: 0, d: 0, i: 0 }, 12);
      const surface = c.surface(pr.s, pr.d, b.terrain.bridgeLift);
      clearance = Math.min(clearance, y - surface);
      steepest = Math.max(steepest, Math.abs(camera.rotation.x + .13));
      if (surface < 0) {
        // Do not drop the camera into the hole between the moving tips.
        expect(y).toBeGreaterThan(ride.neon!.bridge.lift);
        samples++;
      }
    }
    expect(ride.neon!.bridge.mode).toBe('secured');
    expect(ride.distance).toBeGreaterThanOrEqual(NEON.B);
    expect(b.grounded).toBe(true);
    // The fully raised leaf gives a higher but shorter arc.
    if (brake) expect(ride.neon!.bridge.angle).toBe(NEON_BRIDGE.maxAngle);
    else expect(afterHinge).toBeGreaterThan(0);
    expect(top).toBeLessThan(.16);
    expect(bottom).toBeGreaterThan(-.94);
    expect(samples).toBeGreaterThan(0);
    expect(clearance).toBeGreaterThan(1);
    expect(steepest).toBeLessThan(.25);
  });

  it('renders both decks and follows the rider through the spiral without snapping to the other level', () => {
    const heights = hits('main', spiral.lower);
    for (const m of [spiral.lower, spiral.upper]) {
      const y = position(roads.main, m, 0).y;
      expect(heights.some(h => Math.abs(h - y) < .05)).toBe(true);
    }
    const ride = new PacedSession('NEON'), b = ride.bike, c = ride.course;
    const camera = new PerspectiveCamera(60, 16 / 9, .12, 850);
    const pose = new Float32Array(POSE_N);
    ride.reset('practice', 2);
    ride.distance = NEON.B;
    ride.neon!.checkpoint = 'B';
    b.place(c.startS + NEON.B, 0, 20);
    world.chase.reset();
    let min = Infinity, max = -Infinity, delta = 0, downhill = 0;
    for (let tick = 0; tick < 30 / STEP && ride.distance < NEON.D && !ride.fall.active; tick++) {
      ride.step({ gas: true, brake: false, rear: false, left: false, right: false });
      if (tick % 2) continue;
      capture(b, pose);
      const before = camera.position.y;
      world.chase.follow(camera, pose, ride, STEP * 2, false);
      const { x, y, z } = camera.position;
      const pr = c.project(x, z, b.proj.i, { s: 0, d: 0, i: 0 }, 12);
      const clearance = y - c.surface(pr.s, pr.d);
      min = Math.min(min, clearance);
      max = Math.max(max, clearance);
      if (tick) delta = Math.max(delta, Math.abs(y - before));
      if (ride.distance > spiral.upper) downhill = Math.max(downhill, b.speed * 3.6);
    }
    expect(ride.distance).toBeGreaterThanOrEqual(NEON.D);
    expect(downhill).toBeGreaterThan(90);
    expect(min).toBeGreaterThan(1);
    expect(max).toBeLessThan(5);
    expect(delta).toBeLessThan(.2);
  });

  it('keeps the chase lens pointed towards the landing over the six-metre drop', () => {
    const ride = new PacedSession('NEON'), state = ride.neon!;
    ride.reset('practice', 2);
    state.energy = 100;
    const camera = new PerspectiveCamera(60, 16 / 9, .12, 850);
    const pose = new Float32Array(POSE_N);
    let airborne = 0, steepest = 0;
    for (let i = 0; i < 90/STEP && ride.distance < NEON.C; i++) {
      const right = ride.distance > NEON.D-36 && ride.distance < NEON.D-33;
      ride.step({ gas: true, brake: false, rear: false, left: false, right });
      if (i%4 || state.path !== 'jump') continue;
      capture(ride.bike, pose);
      world.chase.follow(camera, pose, ride, STEP*4, false);
      if (!ride.bike.grounded) {
        airborne++;
        steepest = Math.max(steepest, Math.abs(camera.rotation.x+.13));
      }
    }
    expect(airborne).toBeGreaterThan(8);
    expect(steepest).toBeLessThan(.13);
    expect(state.checkpoint).toBe('C');
  });

  it('tracks the orange landing instead of tipping the lens towards the net', () => {
    const s = new PacedSession('NEON'), b = s.bike, n = s.neon!;
    s.reset('practice', 2);
    n.checkpoint = 'C';
    s.distance = NEON.C + 8;
    b.place(s.course.startS + s.distance, 0, 24);
    world.chase.reset();
    const camera = new PerspectiveCamera(60, 16 / 9, .12, 850);
    const pose = new Float32Array(POSE_N);
    let angle = 0, frames = 0;
    for (let i = 0; i < 12 / STEP && !s.fall.active && s.distance < NEON.cutEnd; i++) {
      s.step({ gas: true, brake: false, rear: false, left: s.distance < NEON.C + 12, right: false });
      if (i % 4) continue;
      capture(b, pose);
      world.chase.follow(camera, pose, s, 4 * STEP, false);
      if (n.path !== 'cut') continue;
      const m = b.proj.s - b.course.startS;
      if (m < NEON.cutLip - 2 || m > NEON.cutLanding + 4) continue;
      angle = Math.max(angle, Math.abs(camera.rotation.x + .13));
      frames++;
    }
    expect(frames).toBeGreaterThan(20);
    expect(angle).toBeLessThan(.13);
    expect(s.fall.active).toBe(false);
  });

  it('keeps the trailing lens above the launch slab and below the landing after a short jump', () => {
    for (const speed of [0, 8, 19]) {
      const ride = new PacedSession('NEON'), state = ride.neon!, b = ride.bike;
      const gas = { gas: true, brake: false, rear: false, left: false, right: false };
      ride.reset('practice', 2);
      state.checkpoint = 'B';
      state.energy = 50;
      ride.distance = NEON.D - .1;
      b.place(ride.course.startS + ride.distance, 0, 17);
      ride.step({ ...gas, right: true });
      expect(state.path).toBe('jump');
      const c = state.roads.jump;
      b.place(c.startS + NEON.lip - 1.1, 0, speed);
      const camera = new PerspectiveCamera(60, 16 / 9, .12, 850);
      const pose = new Float32Array(POSE_N);
      world.chase.reset();
      let above = Infinity, below = Infinity;
      for (let tick = 0; tick < 5 / STEP && !ride.fall.active; tick++) {
        ride.step(gas);
        capture(b, pose);
        world.chase.follow(camera, pose, ride, STEP, false);
        if (state.path !== 'catch') continue;
        const { x, y, z } = camera.position;
        const pr = c.project(x, z, c.startS + NEON.landing, { s: 0, d: 0, i: 0 }, 40);
        const m = pr.s - c.startS;
        if (m <= NEON.lip) above = Math.min(above, y - c.surface(pr.s, pr.d));
        if (m >= NEON.landing) {
          below = c.surface(pr.s, pr.d) - y;
          break;
        }
      }
      expect(Number.isFinite(above + below)).toBe(true);
      expect(above).toBeGreaterThan(.5);
      expect(below).toBeGreaterThan(1);
    }
  });
});
