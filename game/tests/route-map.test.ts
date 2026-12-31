import { afterEach, expect, it, vi } from 'vitest';
import { Pack } from '../src/race/pack';
import { yellowChoiceEnd } from '../src/race/neon-run';
import { Session } from '../src/race/session';
import { route, showBoost } from '../src/ui';
import { COAST_PATH, coastOffset } from '../src/world/coast';
import { FORK_OFFSET } from '../src/world/fork';
import { PINE, pineOffset } from '../src/world/pine';
import { NEON, neonBoards, spiral } from '../src/world/neon';
import { QUARRY, quarryCut, timingMetres } from '../src/world/quarry-route';

class SVGNode {
  attributes: Record<string, string> = {};
  children: SVGNode[] = [];
  style = { setProperty() {} };
  classList = { toggle() {} };
  constructor(readonly tag: string) {}
  setAttribute(key: string, value: string) { this.attributes[key] = value; }
  append(...nodes: SVGNode[]) { this.children.push(...nodes); }
  insertBefore(node: SVGNode, before: SVGNode) {
    this.children = this.children.filter(child => child !== node);
    this.children.splice(this.children.indexOf(before), 0, node);
  }
  replaceChildren(...nodes: SVGNode[]) { this.children = nodes; }
  get roads() { return this.children.find(n => n.attributes['clip-path'])!.children[0]; }
  get marks() { return this.roads.children.flatMap(n => n.tag === 'g' ? n.children : [n]); }
  get rider() {
    const [, x, z] = this.roads.attributes.transform.match(/translate\(([-.e\d]+) ([-.e\d]+)\)$/)!;
    return { cx: String(-Number(x)), cy: String(-Number(z)) };
  }
  get angle() { return Number(this.attributes.transform.match(/rotate\((.*?)\)/)![1]); }
}

function setup(progress = new SVGNode('div')) {
  const map = new SVGNode('svg');
  vi.stubGlobal('document', {
    createElement: (tag: string) => new SVGNode(tag),
    createElementNS: (_: string, tag: string) => new SVGNode(tag),
    getElementById: () => new SVGNode('div'),
    querySelector: (selector: string) => selector === '.route' ? progress : map,
    querySelectorAll: () => [],
  });
  return map;
}

afterEach(() => vi.unstubAllGlobals());

function branchOpacity(map: SVGNode, road: Session['course'], offset = 0) {
  // Arms that share a junction start at the same point.
  const i = road.startS + offset + 10;
  const sample = road.x[i].toFixed(2) + ',' + road.z[i].toFixed(2);
  return map.roads.children.find(n => n.children[0]?.attributes.points?.includes(sample))?.attributes.opacity;
}

it('fades only on the approaches to the L0 return boards despite fixed timing progress', () => {
  const progress = new SVGNode('div');
  setup(progress);
  const s = new Session('NEON');
  const update = route(s, null, new Map());
  s.distance = NEON.A;
  s.neon!.path = 'loop';
  for (const [m, opacity] of [[42, 1], [57, .5], [76, 0], [110, 1], [210, 1], [245, 0]]) {
    s.bike.proj.s = s.neon!.roads.loop.startS + m;
    update();
    expect(progress.style).toHaveProperty('opacity', String(opacity));
  }
  s.neon!.path = 'main';
  update();
  expect(progress.style).toHaveProperty('opacity', '1');
});

it('clears both Neon wave signs in practice and restores the turn warning after each one', () => {
  const progress = new SVGNode('div');
  setup(progress);
  const s = new Session('NEON');
  s.reset('practice', 1);
  const update = route(s, null, new Map());
  for (const board of [neonBoards.offCamber, neonBoards.crest]) {
    for (const [offset, opacity] of [[18, 1], [13.5, .5], [5, 0], [-9, 1]]) {
      s.distance = board - offset;
      s.bike.proj.s = s.course.startS + s.distance;
      update();
      expect(progress.style).toHaveProperty('opacity', String(opacity));
      if (!opacity) expect(s.roadCue).toBeNull();
      if (offset < 0) expect(s.roadCue?.kind).toBe('hazard');
    }
  }
});

it('follows the Neon shortcut on its own metre scale and leaves the two signs clear', () => {
  const progress = new SVGNode('div'), map = setup(progress), s = new Session('NEON');
  s.reset('practice', 2);
  const update = route(s, null, new Map()), n = s.neon!;
  const cut = map.roads.children.find(n => n.children[1]?.attributes.stroke === '#ff793b')!;
  n.checkpoint = 'C';
  const length = n.roads.cut.finishS - n.roads.cut.startS;
  for (const [path, m, active, opacity] of [
    ['main', NEON.C + 2, true, 1], ['main', NEON.C + 4, true, .5], ['main', NEON.C + 8, true, 0],
    ['main', neonBoards.cut - 5, true, 0], ['main', NEON.cutStart - 5, true, 1],
    ['cut', neonBoards.cutRamp - 5, true, 0], ['cut', NEON.cutLip - 3, true, 1],
    ['main', NEON.cutEnd + 3, false, 1],
  ] as const) {
    n.path = path;
    s.distance = path === 'main' ? m : NEON.cutStart + m * (NEON.cutEnd - NEON.cutStart) / length;
    s.bike.course = n.roads[path];
    s.bike.proj.s = s.bike.course.startS + m;
    update();
    expect(cut.attributes.opacity).toBe(active ? '1' : '0.25');
    expect(progress.style).toHaveProperty('opacity', String(opacity));
    if (!opacity) expect(s.roadCue).toBeNull();
  }
});

it('clears each countdown board in the final sector and restores progress between boards', () => {
  const progress = new SVGNode('div');
  setup(progress);
  const s = new Session('NEON');
  s.reset('practice', 2);
  const update = route(s, null, new Map());
  for (const board of [500, 300, 100]) {
    for (const [offset, opacity] of [[35, 1], [26, .5], [11, 0], [-4, .5], [-15, 1]]) {
      s.distance = NEON.total - board - offset;
      update();
      expect(progress.style).toHaveProperty('opacity', String(opacity));
    }
  }
});

it('clears the finish clock on approach and restores the centre HUD on restart or route change', () => {
  const progress = new SVGNode('div');
  setup(progress);
  const s = new Session('NEON');
  const update = route(s, null, new Map());
  for (const [left, opacity] of [[45, 1], [34, .5], [20, 0]]) {
    s.distance = NEON.total - left;
    update();
    expect(progress.style).toHaveProperty('opacity', String(opacity));
  }
  s.reset('full');
  update();
  expect(progress.style).toHaveProperty('opacity', '1');
  for (const next of [new Session('NEON'), new Session('PINE')]) {
    s.distance = NEON.total - 5;
    update();
    next.reset('practice', 0);
    next.distance = next.endM - 5;
    route(next, null, new Map())();
    expect(progress.style).toHaveProperty('opacity', '');
  }
});

it.each(['COAST', 'NEON', 'PINE', 'QUARRY'] as const)('shows 128 m ahead of the rider on the circular %s map', id => {
  const map = setup(), s = new Session(id);
  const update = route(s, null, new Map());
  update();
  expect(map.attributes.viewBox).toBe('0 0 200 200');
  expect(map.children.find(n => n.attributes.r === '98')!.attributes['fill-opacity']).toBe('0.48');
  expect(map.attributes.opacity).toBeUndefined();
  expect(map.children.at(-1)!.attributes.opacity).toBeUndefined();
  const clip = map.children.find(n => n.tag === 'clipPath')!;
  expect(clip.children[0].attributes).toMatchObject({ cx: '100', cy: '100', r: '96' });
  expect(map.children.find(n => n.tag === 'g')!.attributes['clip-path']).toBe(`url(#${clip.attributes.id})`);
  expect(map.roads.attributes.transform).toMatch(/^translate\(100 132\)/);
  expect(map.rider).toEqual({ cx: String(s.bike.x), cy: String(s.bike.z) });
  const rad = map.roads.angle * Math.PI / 180;
  const ahead = s.course.pointAt(s.course.startS + 60, 0, { x: 0, z: 0 });
  const x = ahead.x - s.bike.x, z = ahead.z - s.bike.z;
  expect(Math.abs(x * Math.cos(rad) - z * Math.sin(rad))).toBeLessThan(5);
  expect(x * Math.sin(rad) + z * Math.cos(rad)).toBeLessThan(-55);
  const roads = map.roads;
  s.bike.place(s.course.startS + 110, 2);
  update();
  expect(map.roads).toBe(roads);
  expect(map.rider).toEqual({ cx: String(s.bike.x), cy: String(s.bike.z) });
  expect(map.marks.some(n => n.tag === 'path' && n.attributes.d.includes('M'))).toBe(true);
});

it('smooths across the ±π wrap, preserves steering direction, then snaps on recovery', () => {
  const map = setup(), s = new Session('NEON');
  s.bike.yaw = Math.PI - .05;
  const update = route(s, null, new Map());
  const arrow = map.children.at(-1)!;
  s.bike.yaw = -Math.PI + .05;
  s.bike.environmentTime = .05;
  update();
  expect(map.roads.angle).toBeGreaterThan(177.15);
  expect(map.roads.angle).toBeLessThan(180);
  expect(arrow.angle).toBeCloseTo(map.roads.angle - (180 + .05 * 180 / Math.PI));
  s.recoveries++;
  s.bike.yaw = 0;
  update();
  expect(map.roads.angle).toBe(0);
  expect(arrow.angle).toBe(0);
});

it('includes the neon interchange only in runs that reach it and projects every deck to scale', () => {
  const map = setup(), s = new Session('NEON');
  for (const sector of [-1, 0, 1, 2]) {
    if (sector < 0) s.reset('full');
    else s.reset('practice', sector);
    route(s, null, new Map());
    const interchange = sector < 0 || sector === 2;
    for (const color of ['#ff505d', '#ff8b36', '#41f4ff', '#dc78ff', '#ff793b'])
      expect(map.marks.some(n => n.attributes.stroke === color)).toBe(interchange);
    const yellow = map.marks.filter(n => n.tag === 'polyline' && n.attributes.stroke === '#ffd158');
    expect(yellow).toHaveLength(interchange ? 4 : 0);
    if (interchange) {
      for (const road of Object.values(s.neon!.roads)) {
        const i = road.startS + (road === s.course ? s.startM : 0);
        const start = road.x[i].toFixed(2) + ',' + road.z[i].toFixed(2);
        expect(map.marks.some(n => n.attributes.points?.startsWith(start)), start).toBe(true);
      }
    }
  }
});

it('highlights the current level of the Neon spiral at the same map location', () => {
  const map = setup(), s = new Session('NEON');
  s.reset('practice', 2);
  const update = route(s, null, new Map());
  const layer = (color: string) => map.roads.children.find(n => n.children[1]?.attributes.stroke === color)!;
  const lower = layer('#45e6ff'), upper = layer('#ffc658');
  for (const m of [spiral.lower, spiral.upper, spiral.lower]) {
    s.distance = m;
    s.bike.place(s.course.startS + m, 0);
    update();
    expect(lower.attributes.opacity).toBe(m === spiral.lower ? '1' : '0.25');
    expect(upper.attributes.opacity).toBe(m === spiral.upper ? '1' : '0.25');
    const active = m === spiral.lower ? lower : upper, other = active === lower ? upper : lower;
    expect(+active.children[1].attributes['stroke-width']).toBeGreaterThan(+other.children[1].attributes['stroke-width']);
    expect(map.roads.children.indexOf(active)).toBeGreaterThan(map.roads.children.indexOf(other));
  }
});

it('dims Neon riders and replays on the other spiral deck and restores them on the same road', () => {
  const map = setup(), s = new Session('NEON');
  s.reset('race');
  const pack = new Pack(s, 1), opponent = pack.riders[0];
  const update = route(s, pack, new Map([[1, 'gold'], [opponent.number, 'red']]));
  const [ai, ghost] = map.roads.children.slice(-2);
  for (const [player, other, opacity] of [
    [spiral.lower, spiral.upper, '0.25'], [spiral.upper, spiral.lower, '0.25'], [spiral.upper, spiral.upper + 22, '1'],
  ] as const) {
    s.distance = player;
    s.bike.place(s.course.startS + player, 0);
    opponent.distance = other;
    opponent.bike.place(s.course.startS + other, 0);
    update(other, 0, opponent.bike);
    expect(ai.attributes.opacity).toBe(opacity);
    expect(ghost.attributes.opacity).toBe(opacity);
    expect(ai.attributes.cx).toBe(ghost.attributes.cx);
  }
  const high = s.neon!.roads.high;
  opponent.bike.course = high;
  opponent.neon!.path = 'high';
  for (const left of [64, 8]) {
    s.distance = NEON.B - left;
    s.bike.place(s.course.startS + s.distance, 0);
    opponent.distance = s.distance;
    opponent.bike.proj.s = high.finishS - left;
    high.pointAt(opponent.bike.proj.s, 0, opponent.bike);
    update();
    expect(ai.attributes.opacity).toBe(left === 64 ? '0.55' : '1');
  }
});

it('previews Neon choices and moves the next checkpoint diamond onto the selected C road', () => {
  const map = setup(), s = new Session('NEON');
  s.reset('practice', 2);
  const n = s.neon!, update = route(s, null, new Map());
  const next = map.roads.children.find(n => n.tag === 'path' && n.attributes.fill === '#fff')!;
  const mark = (m: number, road = s.course) => {
    const { x, z } = road.pointAt(road.startS + m, 0, { x: 0, z: 0 });
    return `translate(${x} ${z})`;
  };
  const width = (color: string) => +map.marks.find(n => n.tag === 'polyline' && n.attributes.stroke === color)!.attributes['stroke-width'];
  function place(m: number) {
    s.distance = m;
    s.bike.place(s.course.startS + m, 0, 22);
  }
  function steer(dir: number) {
    s.step({ gas: true, brake: false, rear: false, left: dir < 0, right: dir > 0 });
    update();
  }
  place(NEON.A - 35);
  steer(-1);
  expect(next.attributes.transform).toBe(mark(NEON.A));
  expect(width('#41f4ff')).toBeGreaterThan(width('#ff505d'));
  steer(1);
  expect(width('#41f4ff')).toBeLessThan(width('#ff505d'));
  s.reset('practice', 2);
  n.checkpoint = 'B';
  place(NEON.D - .1);
  steer(0);
  expect(next.attributes.transform).toBe(mark(NEON.C));
  place(NEON.C - 52);
  steer(1);
  expect(next.attributes.transform).toBe(mark(NEON.outerGate, n.roads.outer));
  steer(-1);
  expect(next.attributes.transform).toBe(mark(NEON.C));
  place(NEON.C - .1);
  steer(0);
  expect(next.style).toHaveProperty('display', 'none');
  place(NEON.C + 10);
  steer(-1);
  const chosen = width('#ff793b');
  steer(1);
  expect(width('#ff793b')).toBeLessThan(chosen);
  s.recover();
  update();
  expect(branchOpacity(map, n.roads.outer)).toBe('0.25');
  expect(next.style).toHaveProperty('display', 'none');
  s.reset('practice', 2);
  update();
  expect(next.style).toHaveProperty('display', '');
  expect(next.attributes.transform).toBe(mark(NEON.A));
});

it('separates world-space ghost and rider on the lower loop, even at equal timing progress', () => {
  const map = setup(), s = new Session('NEON');
  const update = route(s, null, new Map());
  const ghost = map.roads.children.at(-1)!.attributes;
  const loop = s.neon!.roads.loop;
  s.distance = NEON.A;
  loop.pointAt(loop.startS + 105, 0, s.bike);
  update(s.distance, 0);
  const rider = map.rider;
  expect(Math.hypot(+rider.cx - +ghost.cx, +rider.cy - +ghost.cy)).toBeGreaterThan(12);
  update(s.distance, 0, s.bike);
  expect([ghost.cx, ghost.cy]).toEqual([rider.cx, rider.cy]);
});

it('distinguishes the available yellow exits from crossing decks near L3 and C', () => {
  const map = setup(), s = new Session('NEON');
  const update = route(s, null, new Map());
  const { roads } = s.neon!;
  const brightness = (road: typeof s.course, offset = 0) => branchOpacity(map, road, offset);
  s.distance = NEON.D - 40;
  s.neon!.energy = 49;
  update();
  expect(brightness(roads.jump)).toBe('0.25');
  expect(brightness(roads.yellow)).toBe('0.25');
  s.neon!.energy = 50;
  update();
  expect(brightness(roads.jump)).toBe('1');
  expect(brightness(roads.loop)).toBe('0.25');
  s.neon!.path = 'jump';
  s.neon!.energy = 0;
  s.bike.course = roads.jump;
  s.bike.proj.s = roads.jump.startS + yellowChoiceEnd - 1;
  update();
  expect(brightness(roads.yellow)).toBe('1');
  expect(brightness(roads.outer)).toBe('1');
  s.bike.proj.s = roads.jump.startS + yellowChoiceEnd;
  update();
  expect(brightness(roads.yellow)).toBe('0.25');
  expect(brightness(roads.outer)).toBe('1');
  s.neon!.path = 'yellow';
  update();
  expect(brightness(roads.catch)).toBe('0.25');
  expect(brightness(roads.catch, NEON.yellowMerge)).toBe('1');
  expect(brightness(roads.outer)).toBe('0.25');
  s.neon!.path = 'main';
  s.distance = NEON.C - 60;
  update();
  expect(brightness(roads.high)).toBe('0.25');
  expect(brightness(roads.jump)).toBe('0.25');
  expect(brightness(roads.yellow)).toBe('0.25');
  expect(brightness(roads.outer)).toBe('1');
});

function boostHud() {
  const nodes = new Map();
  vi.stubGlobal('document', { getElementById(id: string) {
    if (!nodes.has(id)) nodes.set(id, { dataset: {}, style: {} });
    return nodes.get(id);
  } });
  return nodes;
}

it.each(['COAST', 'PINE', 'QUARRY'] as const)('shows a style gauge only in %s races and hides it on falls', id => {
  const nodes = boostHud(), s = new Session(id);
  s.reset('race');
  s.style.award('line', '平稳涉水', 125, 0);
  s.styleBoost.collect(s.style, 1);
  showBoost(s);
  expect(nodes.get('boost').hidden).toBe(false);
  expect(nodes.get('boost').disabled).toBe(true);
  expect(nodes.get('boostState').textContent).toBe('蓄能');
  expect(nodes.get('energyFill').style.transform).toBe('scaleX(0.5)');
  expect(nodes.has('streetLight')).toBe(false);
  s.style.award('line', '平稳涉水', 125, 6);
  s.styleBoost.collect(s.style, 2);
  showBoost(s);
  expect(nodes.get('boost').disabled).toBe(false);
  expect(nodes.get('energy').textContent).toBe('100');
  s.step({ gas: true, brake: false, rear: false, left: false, right: false, boost: true });
  showBoost(s);
  expect(nodes.get('boost').disabled).toBe(true);
  expect(nodes.get('boostState').textContent).toBe('冲刺 3.0 s');
  expect(nodes.get('energyFill').style.transform).toBe('scaleX(1)');
  s.knockDown('edge', -1);
  showBoost(s);
  expect(nodes.get('boost').hidden).toBe(true);
  for (const mode of ['full', 'practice', 'sprint'] as const) {
    s.reset(mode);
    showBoost(s);
    expect(nodes.get('boost').hidden).toBe(true);
  }
});

it('hides the neon street countdown after the signal, including the wait at the bridge and the D jump', () => {
  const nodes = boostHud(), s = new Session('NEON');
  s.distance = NEON.signal - .1;
  showBoost(s);
  expect(nodes.get('streetLight').hidden).toBe(false);
  for (const m of [NEON.signal, NEON.signal + 34, NEON.D - 45]) {
    s.distance = m;
    showBoost(s);
    expect(nodes.get('streetLight').hidden).toBe(true);
  }
  expect(s.neon!.bridge.mode).toBe('flat');
});

it('keeps the neon boost button and traffic clock synchronized with the race', () => {
  const nodes = boostHud();
  const s = new Session('NEON');
  const n = s.neon!;
  s.bike.environmentTime = 6.4;
  n.energy = 50;
  n.checkpoint = 'A';
  showBoost(s);
  expect(nodes.get('boost').disabled).toBe(true);
  expect(nodes.get('energyFill').style.transform).toBe('scaleX(0.5)');
  expect(nodes.get('checkpoint').textContent).toBe('A');
  expect(nodes.get('streetLight').textContent).toBe('黄灯 2 s');
  s.bike.environmentTime = 9;
  n.energy = 100;
  showBoost(s);
  expect(nodes.get('streetLight').textContent).toBe('红灯 3 s');
  expect(nodes.get('boost').disabled).toBe(false);
  n.path = 'jump';
  showBoost(s);
  expect(nodes.get('boost').disabled).toBe(true);
  s.reset('practice', 2);
  n.energy = 60;
  const go = { gas: true, brake: false, rear: false, left: false, right: false };
  s.distance = NEON.A - .1;
  s.bike.place(s.course.startS + s.distance, 0, 18);
  s.step({ ...go, left: true });
  expect(n.path).toBe('high');
  s.bike.place(s.bike.course.startS + NEON.charge - .1, 0, 18);
  s.step(go);
  showBoost(s);
  expect(n.gateLeft).toBeGreaterThan(0);
  expect(nodes.get('boostState').textContent).toBe(`加速 ${Math.ceil(n.gateLeft)}m`);
  expect(nodes.get('energyFill').style.transform).toBe('scaleX(1)');
  expect(nodes.get('boost').disabled).toBe(true);
  s.reset('sprint');
  showBoost(s);
  expect(nodes.get('streetLight').hidden).toBe(true);
  expect(nodes.get('boostState').textContent).toBe('冲刺');
});

it('plots the pine hairpin in plan view and separates the ghost and rider across the shortcut', () => {
  const map = setup(), s = new Session('PINE');
  s.reset('race');
  const pack = new Pack(s, 1);
  const update = route(s, pack, new Map([[1, 'gold'], [12, 'red']]));
  const ghost = map.roads.children.at(-1)!.attributes;
  const x = (m: number) => {
    s.distance = m;
    s.course.pointAt(s.course.startS + m, 0, s.bike);
    update();
    return Number(map.rider.cx);
  };
  expect(x(PINE.hairpin)).toBeGreaterThan(x(0));
  expect(x(PINE.entry)).toBeGreaterThan(x(PINE.entry + 40));
  s.distance = PINE.gates[0];
  s.course.pointAt(s.course.startS + s.distance, pineOffset(s.distance), s.bike);
  pack.riders[0].distance = s.distance;
  s.course.pointAt(s.course.startS + s.distance, 0, pack.riders[0].bike);
  update(s.distance, 0);
  const rival = map.roads.children.at(-2)!.attributes, rider = map.rider;
  expect([rival.cx, rival.cy]).toEqual([ghost.cx, ghost.cy]);
  expect(Math.hypot(+rider.cx - +ghost.cx, +rider.cy - +ghost.cy)).toBeGreaterThan(5);
  update(s.distance, pineOffset(s.distance));
  expect([ghost.cx, ghost.cy]).toEqual([rider.cx, rider.cy]);
  expect(map.marks.filter(n => n.attributes.stroke === '#ff4749')).toHaveLength(2);
});

it('shows only the active forest landmarks and clears them when changing tracks', () => {
  const map = setup(), s = new Session('PINE');
  for (let sector = 0; sector < 3; sector++) {
    s.reset('practice', sector);
    route(s, null, new Map());
    const has = (stroke: string) => map.marks.some(n => n.attributes.stroke === stroke);
    expect(has('#ff4749')).toBe(sector !== 1);
    expect(has('#a58aff')).toBe(sector === 1);
    expect(has('#ff8b36')).toBe(sector === 2);
  }
  route(new Session('QUARRY'), null, new Map());
  expect(map.children.filter(n => n.tag === 'clipPath')).toHaveLength(1);
  expect(map.marks.some(n => n.attributes.fill === '#ff972b')).toBe(false);
});

it('clips both quarry routes and their hazard markers to the reachable part of each run', () => {
  const map = setup(), s = new Session('QUARRY');
  const cut = quarryCut(s.course);
  for (const mode of ['full', 'sprint', 0, 1, 2] as const) {
    if (typeof mode === 'number') s.reset('practice', mode);
    else s.reset(mode);
    const sector = s.fullCourse ? -1 : s.sector;
    route(s, null, new Map());
    const paths = map.marks.filter(n => n.tag === 'polyline');
    const byColor = (stroke: string) => paths.find(n => n.attributes.stroke === stroke);
    const branch = byColor('#a58aff');
    expect(!!branch).toBe(sector <= 0);
    expect(!!byColor('#25bfff')).toBe(sector !== 0);
    expect(!!byColor('#ff8b36')).toBe(sector === -1 || sector === 2);
    const brakes = map.marks.filter(n => n.tag === 'line' && n.attributes.stroke === '#ff4749');
    expect(brakes).toHaveLength(sector < 0 ? 2 : sector === 1 ? 0 : 1);
    const cutTiming = timingMetres(cut, QUARRY.cutFall);
    const falls = map.marks.filter(n => n.tag === 'polygon');
    expect(falls).toHaveLength(Number(QUARRY.fall >= s.startM && QUARRY.fall <= s.endM)
      + Number(!!branch && cutTiming <= s.endM));
    for (const n of [...paths, ...falls]) {
      const xy = n.attributes.points.split(' ').map(p => p.split(',').map(Number));
      expect(xy.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
    }
    if (branch && sector === 0) {
      const gates = map.marks.filter(n => n.attributes.r === '5' && n.attributes.fill === 'white');
      const [x, y] = branch.attributes.points.split(' ').at(-1)!.split(',').map(Number);
      expect(gates).toHaveLength(2);
      expect(gates.some(n => Math.hypot(+n.attributes.cx - x, +n.attributes.cy - y) < .01)).toBe(true);
    }
  }
});

it('separates the quarry rider from main-road rivals and plots the falling-rock triangles on the source banks', () => {
  const map = setup(), s = new Session('QUARRY');
  s.reset('race');
  const pack = new Pack(s, 1), cut = quarryCut(s.course);
  const update = route(s, pack, new Map([[1, 'gold']]));
  const ghost = map.roads.children.at(-1)!.attributes;
  const rival = map.roads.children.at(-2)!.attributes;
  s.distance = pack.riders[0].distance = QUARRY.fall;
  s.course.pointAt(s.course.startS + QUARRY.fall, 0, pack.riders[0].bike);
  cut.pointAt(cut.startS + QUARRY.cutFall, 0, s.bike);
  update(s.distance, 0);
  const rider = map.rider;
  expect([rival.cx, rival.cy]).toEqual([ghost.cx, ghost.cy]);
  expect(+rider.cx).toBeLessThan(+rival.cx - 20);
  update(s.distance, 0, s.bike);
  expect([ghost.cx, ghost.cy]).toEqual([rider.cx, rider.cy]);
  const warnings = map.marks.filter(n => n.tag === 'polygon').map(n => parseFloat(n.attributes.points));
  expect(Math.min(...warnings)).toBeLessThan(+rider.cx);
  expect(Math.max(...warnings)).toBeGreaterThan(+rival.cx);
});

it('projects the coast detour above the shortcut and marks the tide gate across the shortcut', () => {
  const map = setup(), s = new Session('COAST');
  s.reset('race');
  const pack = new Pack(s, 1);
  const update = route(s, pack, new Map([[1, 'gold'], [12, 'red']]));
  const gate = map.marks.find(n => n.attributes.stroke === '#ff4749')!.attributes;
  const ghost = map.roads.children.at(-1)!.attributes;
  const rival = map.roads.children.at(-2)!.attributes;
  s.distance = pack.riders[0].distance = COAST_PATH.gate;
  s.course.pointAt(s.course.startS + s.distance, coastOffset(s.distance), s.bike);
  s.course.pointAt(s.course.startS + s.distance, 0, pack.riders[0].bike);
  update(s.distance, 0);
  const rider = map.rider;
  expect([rival.cx, rival.cy]).toEqual([ghost.cx, ghost.cy]);
  expect(+rider.cy - +rival.cy).toBeGreaterThan(16);
  expect(+rider.cx).toBeCloseTo((+gate.x1 + +gate.x2) / 2);
  expect(+rider.cy).toBeCloseTo((+gate.y1 + +gate.y2) / 2);
  expect(Math.abs(+gate.x1 - +gate.x2)).toBeLessThan(1);
  update(s.distance, coastOffset(s.distance));
  expect([ghost.cx, ghost.cy]).toEqual([rider.cx, rider.cy]);

  const fork = s.course.fork;
  s.distance = fork.lip - s.course.startS;
  s.course.pointAt(fork.lip, fork.side * FORK_OFFSET, s.bike);
  update(s.distance, 0);
  expect(Math.hypot(+map.rider.cx - +ghost.cx, +map.rider.cy - +ghost.cy)).toBeCloseTo(FORK_OFFSET);
});

it('keeps the coastal routes to scale and limits the tide gate to the last sector', () => {
  const map = setup(), s = new Session('COAST');
  for (const sector of [-1, 0, 1, 2]) {
    if (sector >= 0) s.reset('practice', sector);
    else s.reset('full');
    route(s, null, new Map());
    const has = (stroke: string) => map.marks.some(n => n.attributes.stroke === stroke);
    expect(has('#25bfff')).toBe(true);
    expect(has('#ff8b36')).toBe(sector === -1 || sector === 2);
    expect(has('#ff4749')).toBe(sector === -1 || sector === 2);
    expect(has('#b5dcd3')).toBe(sector === -1 || sector === 1);
    for (const { attributes: { points } } of map.marks.filter(n => n.tag === 'polyline')) {
      const coords = points.split(' ').map(p => p.split(',').map(Number));
      expect(coords.every(([x, y], i) => !i || Math.hypot(x - coords[i-1][0], y - coords[i-1][1]) < 5.1)).toBe(true);
    }
  }
});
