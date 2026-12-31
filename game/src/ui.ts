import { SECTORS, type RunMode } from './data/tracks';
import { damp, smooth, wrapPi } from './core/math';
import { MAX_AI } from './race/grid';
import { RISE_TAPS, SEAT_CONTACT } from './race/fall';
import { ROUTES } from './data/routes';
import { centiseconds, compareRun, type Score } from './race/records';
import { shareDeck } from './race/neon-junctions';
import { yellowChoiceEnd } from './race/neon-run';
import type { Pack } from './race/pack';
import type { OnlineStanding } from './net/protocol';
import type { Session } from './race/session';
import { COAST_PATH, coastOffset } from './world/coast';
import { forkOffset } from './world/fork';
import { PINE, pineOffset } from './world/pine';
import { NEON, neonBoards, returnHudOpacity, spiral, turnHudOpacity } from './world/neon';
import { QUARRY, cutMetres, quarryCut } from './world/quarry-route';

export const colors = ['#ffdf27', '#44e5d3', '#ff8450'];

export function el<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
export function text(id: string, label: string) {
  const node = el(id);
  if (node.textContent !== label) node.textContent = label;
}
export function clock(cs: number) {
  const two = (x: number) => String(x).padStart(2, '0');
  return two(Math.floor(cs / 6000)) + ':' + two(Math.floor(cs / 100) % 60) + '.' + two(cs % 100);
}
export function difference(delta: number) {
  return (delta < 0 ? '−' : delta > 0 ? '+' : '±') + (Math.abs(delta) / 100).toFixed(2) + ' s';
}

export function bindSelect(select: (mode: RunMode, index?: number) => void) {
  for (const node of document.querySelectorAll<HTMLButtonElement>('[data-run]')) {
    node.onclick = () => select(node.dataset.run as RunMode);
  }
  SECTORS.forEach(({ name }, i) => {
    const b = document.createElement('button');
    b.style.setProperty('--color', colors[i]);
    b.textContent = name;
    b.onclick = () => select('practice', i);
    el('sectors').append(b);
  });
}

export function bindCount(initial: number, onSelect: (count: number) => void) {
  const group = el('aiCount');
  const buttons = Array.from({ length: MAX_AI + 1 }, (_, count) => {
    const button = document.createElement('button');
    button.textContent = String(count);
    button.setAttribute('aria-label', count + ' 名 AI 车手');
    button.onclick = () => {
      if (button.getAttribute('aria-pressed') === 'true') return;
      update(count);
      onSelect(count);
    };
    group.append(button);
    return button;
  });
  function update(n: number) {
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(n === i)));
    text('fieldSize', n ? n + 1 + ' 人碰撞赛' : '单人骑行');
  }
  update(initial);
}

export function showCourse(s: Session, best: Score | null, count: number) {
  const practice = s.mode === 'practice';
  for (const node of document.querySelectorAll<HTMLButtonElement>('[data-run]')) {
    node.setAttribute('aria-pressed', String(node.dataset.run === s.mode));
  }
  el('sectors').hidden = !practice;
  el('raceInfo').hidden = s.mode !== 'race';
  Array.from(el('sectors').children).forEach((b, i) => {
    b.textContent = s.sectors[i].name;
    b.setAttribute('aria-pressed', String(i === s.sector));
  });
  const n = ROUTES.indexOf(s.route);
  text('courseName', s.route.def.name);
  text('routeNumber', String(n + 1).padStart(2, '0') + ' / ' + String(ROUTES.length).padStart(2, '0'));
  text('material', s.route.material);
  el('styleHint').hidden = !s.styleBoost.enabled;
  el('boostHint').hidden = el('boost').hidden = !s.neon && !s.styleBoost.enabled;
  el('boost').title = s.neon
    ? (s.styleBoost.enabled ? '漂移和风格分蓄能' : '漂移蓄能') + '，50 点可跃迁，满 100 点可冲刺'
    : '风格分蓄能，满 100 点可冲刺';
  el('neonInfo').hidden = !s.neon;
  el('hud').classList.toggle('neon', !!s.neon);
  el('prevRoute').title = '上一条 · ' + ROUTES[(n - 1 + ROUTES.length) % ROUTES.length].def.name;
  el('nextRoute').title = '下一条 · ' + ROUTES[(n + 1) % ROUTES.length].def.name;
  el('viewport').setAttribute('aria-label', s.route.def.name + '越野摩托骑行');
  document.title = 'RainRace · ' + s.route.def.name;
  const length = s.endM - s.startM;
  text('length', length >= 1000 ? Number((length / 1000).toFixed(2)) + ' km' : length + ' m');
  text('startText', practice ? '开始练习' : s.mode === 'race' && count ? '开始竞速' : '开始骑行');
  el('record').hidden = !best;
  if (best) el('record').querySelector('b')!.textContent = clock(best.total);
}

const lightNames = { green: '绿灯', yellow: '黄灯', red: '红灯' };
export function showBoost(s: Session) {
  const boost = el<HTMLButtonElement>('boost');
  boost.hidden = s.fall.active || (!s.neon && !s.styleBoost.enabled);
  if (boost.hidden) return;
  const { energy, boostLeft, canBoost } = s.neon ?? s.styleBoost;
  const gateLeft = s.neon?.gateLeft ?? 0;
  boost.disabled = !canBoost;
  const state = gateLeft > 0 || boostLeft > 0 ? 'active' : canBoost ? 'full' : s.neon && energy >= 50 ? 'charged' : 'low';
  if (boost.dataset.state !== state) boost.dataset.state = state;
  text('energy', String(Math.floor(energy)));
  text('boostState', gateLeft > 0 ? '加速 ' + Math.ceil(gateLeft) + 'm'
    : boostLeft > 0 ? '冲刺 ' + boostLeft.toFixed(1) + ' s' : s.neon || canBoost ? '冲刺' : '蓄能');
  el('energyFill').style.transform = 'scaleX(' + (!gateLeft && boostLeft > 0 ? boostLeft / 3 : energy / 100) + ')';
  if (!s.neon) return;
  const { signal, checkpoint } = s.neon;
  text('checkpoint', checkpoint);
  const lamp = el('streetLight');
  // Red-light drag is latched on entry. Later light changes cannot
  // release it and must not be mistaken for the drawbridge all-clear.
  lamp.hidden = s.endM < NEON.signal || s.distance >= NEON.signal || s.neon.path === 'high';
  if (!lamp.hidden) {
    if (lamp.dataset.light !== signal.color) lamp.dataset.light = signal.color;
    text('streetLight', lightNames[signal.color] + ' ' + Math.ceil(signal.left) + ' s');
  }
}

function svg<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}
export function route(s: Session, pack: Pack | null, liveries: Map<number, string>) {
  const radar = document.querySelector<SVGSVGElement>('#map')!;
  // One SVG unit per metre on both axes. Move the roads as a single layer
  // under a fixed dial, leaving twice as much room ahead as behind.
  const map = svg('g', { class: 'roads' });
  const clip = svg('clipPath', { id: 'mapWindow' });
  clip.append(svg('circle', { cx: 100, cy: 100, r: 96 }));
  const clipped = svg('g', { 'clip-path': 'url(#mapWindow)' });
  clipped.append(map);
  const arrow = svg('path', {
    d: 'M0 -13 L9 9 L0 5 L-9 9 Z', fill: '#ffdf27', stroke: '#06121f', 'stroke-width': 3,
  });
  radar.setAttribute('viewBox', '0 0 200 200');
  radar.replaceChildren(
    clip,
    svg('circle', { cx: 100, cy: 100, r: 98, fill: '#081626', 'fill-opacity': .48, stroke: '#d9faff80', 'stroke-width': 1.5 }),
    svg('circle', { cx: 100, cy: 100, r: 90, stroke: '#d9faff65', 'stroke-width': 4, 'stroke-dasharray': '1 10.78' }),
    svg('circle', { cx: 100, cy: 132, r: 50, stroke: '#c3edff30', 'stroke-width': 1 }),
    clipped,
    svg('path', { d: 'M87 5 A96 96 0 0 1 113 5', stroke: '#ffdf27', 'stroke-width': 3 }),
    arrow,
  );
  const { startM, endM, course } = s;
  const length = endM - startM;
  const progress = document.querySelector<HTMLElement>('.route')!;
  progress.style.opacity = '';
  const pine = course.def.id === 'PINE';
  const coast = course.def.id === 'COAST', quarry = course.def.id === 'QUARRY';
  const roads = s.neon && startM <= NEON.A && endM >= NEON.C ? s.neon.roads : null;
  // A sprint ends on either arm. Practice starting beyond the split
  // spawns on the main road, so the shortcut is no longer reachable.
  const cut = quarry && startM <= QUARRY.split && endM > QUARRY.split ? quarryCut(course) : null;
  const cutEnd = cut ? cutMetres(cut, Math.min(QUARRY.merge, endM)) : 0;
  const fork = course.fork;
  const hasFork = !s.neon && fork.start >= course.startS + startM && fork.end <= course.startS + endM;
  const point = { x: 0, z: 0 };
  function plot(m: number, d = 0, road = course) {
    road.pointAt(road.startS + m, d, point);
    return { cx: point.x, cy: point.z };
  }
  const bridge = (m: number) => forkOffset(fork, m + course.startS);
  function move(node: SVGCircleElement, m: number, d: number, world?: { x: number; z: number }, otherRoad = false) {
    const pos = world ?? course.pointAt(course.startS + m, d, point);
    node.setAttribute('cx', String(pos.x));
    node.setAttribute('cy', String(pos.z));
    if (roads) {
      // Both passes round the tower share one course. Timing metres can
      // distinguish them even for a replay, which stores no path ID.
      const opposite = (Math.abs(m - spiral.lower) < 40 && Math.abs(s.distance - spiral.upper) < 40)
        || (Math.abs(m - spiral.upper) < 40 && Math.abs(s.distance - spiral.lower) < 40);
      node.setAttribute('opacity', opposite ? '0.25' : otherRoad ? '0.55' : '1');
    }
  }
  function line(start: number, end: number, stroke: string, width: number, offset?: (m: number) => number, road = course) {
    const coords = [];
    const chevrons = [];
    let previous = plot(start, offset?.(start), road), spacing = 12;
    for (let m = start; ; m = Math.min(end, m + (offset ? 2 : 5))) {
      const p = plot(m, offset?.(m), road), { cx, cy } = p;
      coords.push(cx.toFixed(2) + ',' + cy.toFixed(2));
      // Space arrows by physical distance even on compressed shortcuts.
      const dx = cx - previous.cx, dy = cy - previous.cy;
      const segment = Math.hypot(dx, dy);
      spacing += segment;
      if (spacing >= 40 && segment > 0 && end - m > 8) {
        const x = dx / segment, y = dy / segment;
        const vertex = (along: number, across: number) =>
          (cx + along * x - across * y).toFixed(2) + ',' + (cy + along * y + across * x).toFixed(2);
        chevrons.push(`M${vertex(-2, -2.5)} L${vertex(1, 0)} L${vertex(-2, 2.5)}`);
        spacing -= 40;
      }
      previous = p;
      if (m >= end) break;
    }
    const points = coords.join(' ');
    const path = svg('g', {});
    path.append(svg('polyline', { points, stroke: '#061220', 'stroke-width': width + 6 }),
      svg('polyline', { points, stroke, 'stroke-width': width + 2 }),
      svg('path', { d: chevrons.join(' '), stroke: '#07192ebf', 'stroke-width': 1.8 }));
    map.append(path);
    return path;
  }
  function marker(m: number, offset?: (m: number) => number) {
    const p = plot(m, offset?.(m)), ahead = plot(m + 1, offset?.(m + 1));
    const angle = Math.atan2(ahead.cy - p.cy, ahead.cx - p.cx);
    const dx = 8 * Math.sin(angle), dy = 8 * Math.cos(angle);
    const tick = { x1: p.cx - dx, y1: p.cy + dy, x2: p.cx + dx, y2: p.cy - dy };
    map.append(svg('line', { ...tick, stroke: '#09171a', 'stroke-width': 7 }),
      svg('line', { ...tick, stroke: '#ff4749', 'stroke-width': 4 }));
  }
  const dot = (m: number, r: number, fill: string, road = course) =>
    svg('circle', { ...plot(m, 0, road), r, fill, stroke: '#0e191e', 'stroke-width': 2.5 });
  if (hasFork) line(fork.start - course.startS, fork.end - course.startS, '#b5dcd3', 3, bridge);
  const lines = s.sectors.map(({ start, end }) => {
    if (start < startM || end > endM) return null;
    // Draw the remaining main road arm by arm, so a dimmed alternative
    // doesn't reveal an equally bright blue trace directly underneath.
    if (roads && end === NEON.total) return line(start, NEON.A, '#25bfff', 4);
    return line(start, end, pine ? '#45df7c' : quarry ? '#e4a27b' : '#25bfff', 4);
  });
  if (quarry) {
    // Place the triangles on the bank the stones come from.
    const warning = (road: typeof course, m: number, side: number) => {
      const p = plot(m, 0, road), bank = plot(m, side, road);
      const angle = Math.atan2(bank.cy - p.cy, bank.cx - p.cx);
      const x = p.cx + Math.cos(angle) * 15;
      const y = p.cy + Math.sin(angle) * 15;
      map.append(svg('polygon', { points: `${x},${y - 6} ${x - 6},${y + 5} ${x + 6},${y + 5}`,
        stroke: '#ff4749', 'stroke-width': 3, fill: '#09171ade' }));
    };
    if (cut) {
      line(0, cutEnd, '#a58aff', 3, undefined, cut);
      if (QUARRY.cutFall <= cutEnd) warning(cut, QUARRY.cutFall, -1);
      for (const { end } of s.sectors)
        if (end > QUARRY.split && end < QUARRY.merge && end <= endM)
          map.append(dot(cutMetres(cut, end), 5, 'white', cut));
    }
    if (QUARRY.fall >= startM && QUARRY.fall <= endM) warning(course, QUARRY.fall, 1);
    for (const [band, color] of [[QUARRY.water, '#25bfff'], [QUARRY.dust, '#ff8b36']] as const) {
      const start = Math.max(startM, band[0]), end = Math.min(endM, band[1]);
      if (start < end) line(start, end, color, 5);
    }
    for (const m of QUARRY.brakes) if (m >= startM && m <= endM) marker(m);
  }
  let updateInterchange: (() => void) | undefined;
  if (roads && s.neon) {
    const neon = s.neon;
    const next = svg('path', { d: 'M0 -8 L7 0 L0 8 L-7 0 Z', stroke: '#081626', 'stroke-width': 3, fill: '#fff' });
    // Width distinguishes the chosen deck from other available roads,
    // even when both are yellow or the map is reduced on a phone.
    function branch(c: typeof course, color: string, gate?: SVGCircleElement, from = 0, to = c.finishS - c.startS) {
      const layer = line(from, to, color, 4, undefined, c);
      const [edge, road] = layer.children;
      if (gate) layer.append(gate);
      let previous = -1;
      return (available: boolean, chosen = false) => {
        const state = chosen ? 2 : available ? 1 : 0;
        if (previous === state) return;
        // The chosen route must cover intersecting decks, but stay
        // underneath the next checkpoint, other riders and the ghost.
        if (chosen || previous === 2) map.insertBefore(layer, chosen ? next : map.children[0]);
        previous = state;
        layer.setAttribute('opacity', state ? '1' : '0.25');
        edge.setAttribute('stroke-width', chosen ? '14' : '10');
        road.setAttribute('stroke-width', chosen ? '10' : '6');
      };
    }
    const { A, B, C, D, cutStart, cutEnd } = NEON;
    const lamp = dot(NEON.signal, 4.5, '#87ffad');
    const street = branch(course, '#ff8b36', lamp, A, B);
    const blue = branch(course, '#25bfff', undefined, D, C);
    const home = branch(course, '#25bfff', undefined, C, cutStart);
    const bend = branch(course, '#25bfff', undefined, cutStart, cutEnd);
    line(cutEnd, NEON.total, '#25bfff', 4);
    line(B, spiral.lower - 40, '#25bfff', 4);
    line(spiral.lower + 35, spiral.upper - 35, '#25bfff', 4);
    line(spiral.upper + 40, D, '#25bfff', 4);
    const upper = branch(course, '#ffc658', undefined, spiral.upper - 35, spiral.upper + 40);
    const lower = branch(course, '#45e6ff', undefined, spiral.lower - 40, spiral.lower + 35);
    const loop = branch(roads.loop, '#ff505d');
    const high = branch(roads.high, '#41f4ff', dot(NEON.charge, 5, '#77ff73', roads.high));
    // Only the second half of the lower road is shared with the gold ramp.
    const recovery = branch(roads.catch, '#ffd158', undefined, 0, NEON.yellowMerge);
    const shared = branch(roads.catch, '#ffd158', undefined, NEON.yellowMerge);
    const yellow = branch(roads.yellow, '#ffd158', dot(NEON.yellowBoost, 4, '#fff05b', roads.yellow));
    const outer = branch(roads.outer, '#ffd158', dot(NEON.outerBoost, 4, '#fff05b', roads.outer));
    const cut = branch(roads.cut, '#ff793b', dot(NEON.cutLip, 4, '#ff994e', roads.cut));
    const jump = branch(roads.jump, '#dc78ff', dot(NEON.lip, 4, '#fff05b', roads.jump), 0, NEON.split);
    const purple = branch(roads.jump, '#dc78ff', undefined, NEON.split);
    map.append(next);
    let mark = -1;
    updateInterchange = () => {
      const { path, signal, selectedPath, checkpoint } = neon;
      const m = s.distance, local = s.bike.proj.s - s.bike.course.startS;
      const main = path === 'main', target = selectedPath === 'main' ? path : selectedPath;
      const climbing = m < (spiral.lower + spiral.upper) / 2;
      upper(false, !climbing);
      lower(false, climbing);
      const atA = main && m <= A;
      loop(atA, target === 'loop');
      high(atA, target === 'high');
      street(atA, main && m > A && m < B);
      const ready = main && m >= B && m <= D && neon.energy >= 50;
      blue(main && m >= B && m <= D, main && m > D && m < C);
      jump(ready, path === 'jump' || target === 'jump');
      purple(ready, target === 'jump' || (path === 'jump' && target === 'outer'));
      yellow(ready || (path === 'jump' && local < yellowChoiceEnd), target === 'yellow');
      recovery(false, path === 'catch' && local < NEON.yellowMerge);
      shared(false, target === 'yellow' || path === 'catch');
      outer((main && m >= D && m < C && checkpoint !== 'C') || (path === 'jump' && target !== 'yellow'), target === 'outer');
      home(target !== 'outer');
      bend(target !== 'cut' && target !== 'outer', main && m >= cutStart && m < cutEnd);
      cut(target !== 'outer' && m >= C - 60 && m < cutStart && (m < C || checkpoint === 'C'), target === 'cut');
      // The outer road has its own C gate. Follow the accepted turn,
      // and remove the marker once the checkpoint has been credited.
      const at = checkpoint === 'S' ? A : checkpoint === 'A' ? B : checkpoint === 'C' ? 0
        : target === 'outer' ? NEON.outerGate : C;
      if (mark !== at) {
        mark = at;
        next.style.display = mark ? '' : 'none';
        const { cx, cy } = plot(mark, 0, mark === NEON.outerGate ? roads.outer : course);
        next.setAttribute('transform', 'translate(' + cx + ' ' + cy + ')');
      }
      lamp.setAttribute('fill', signal.color === 'red' ? '#ff505d' : signal.color === 'yellow' ? '#fff05b' : '#87ffad');
    };
  }
  if (coast && startM <= COAST_PATH.entry && endM >= COAST_PATH.exit) {
    line(COAST_PATH.entry, COAST_PATH.exit, '#ff8b36', 4, coastOffset);
    marker(COAST_PATH.gate, coastOffset);
  }
  if (pine) {
    if (startM <= PINE.blindStart && endM >= PINE.blindEnd) line(PINE.blindStart, PINE.blindEnd, '#ff8b36', 4);
    if (startM <= PINE.entry && endM >= PINE.exit) {
      line(PINE.entry, PINE.exit, '#a58aff', 3.5, pineOffset);
      for (const m of PINE.gates)
        map.append(svg('circle', { ...plot(m, pineOffset(m)), r: 3.6, fill: '#ff972b', stroke: '#09171a', 'stroke-width': 1.6 }));
    }
    for (const m of [PINE.brake, PINE.warning]) if (m >= startM && m <= endM) marker(m);
  }
  for (const { end } of s.sectors) if (end > startM && end <= endM) map.append(dot(end, 5, 'white'));
  const ghost = dot(startM, 6, '#44e5d3');
  const dots = pack?.riders.map(({ number }) => dot(startM, 5, liveries.get(number)!)) ?? [];
  map.append(...dots, ghost);
  const standings = livePositions(pack, liveries);
  text('goal', ' / ' + length + ' m');
  const { bend } = s.sectors[s.sector];
  const gates = s.fullCourse ? s.sectors.slice(0, -1).map((sec) => sec.end) : [bend.start, bend.end];
  document.querySelectorAll<HTMLElement>('.route i').forEach((b, i) => {
    b.hidden = i >= gates.length;
    if (!b.hidden) b.style.left = ((gates[i] - startM) / length) * 100 + '%';
  });
  let sector = -1;
  let heading = s.bike.yaw, lastTime = s.bike.environmentTime, recoveries = s.recoveries;
  return (ghostM?: number, ghostD = 0, ghostWorld?: { x: number; z: number }) => {
    updateInterchange?.();
    if (sector !== s.sector) {
      sector = s.sector;
      lines.forEach((line, i) => line?.setAttribute('opacity', i < sector ? '0.4' : '1'));
      el('hud').style.setProperty('--sector', colors[sector]);
      text(
        'sectorLabel',
        (s.mode === 'practice' ? '练习' : s.mode === 'sprint' ? '冲刺' : '0' + (sector + 1)) +
          '  ' +
          s.sectors[sector].name,
      );
    }
    if (pack) {
      standings?.();
      pack.riders.forEach(({ distance, bike }, i) => {
        // Restore full contrast on shared asphalt before the timing merge.
        const separate = roads && bike.course !== s.bike.course
          && (Math.abs(distance - s.distance) > 40 || !shareDeck(s.bike, bike));
        move(dots[i], distance, bike.proj.d, bike, !!separate);
      });
    }
    const { yaw, environmentTime, x, z } = s.bike;
    // The map turns gently under steering corrections. The arrow always
    // gives the actual heading, including across the ±π boundary.
    const dt = environmentTime - lastTime;
    if (s.recoveries !== recoveries || dt < 0) heading = yaw;
    else heading += damp(0, wrapPi(yaw - heading), 8, dt);
    lastTime = environmentTime;
    recoveries = s.recoveries;
    const degrees = 180 / Math.PI;
    map.setAttribute('transform', `translate(100 132) rotate(${heading * degrees}) translate(${-x} ${-z})`);
    arrow.setAttribute('transform', `translate(100 132) rotate(${wrapPi(heading - yaw) * degrees})`);
    ghost.style.display = ghostM === undefined ? 'none' : '';
    if (ghostM !== undefined) move(ghost, ghostM, ghostD, ghostWorld);
    text('metres', String(Math.floor(s.distance - startM)));
    el('bar').style.width = ((s.distance - startM) / length) * 100 + '%';
    // Leave the overhead boards clear on approach. The corner timer and
    // odometer stay visible throughout.
    if (s.neon?.path === 'loop') {
      const loop = s.neon.roads.loop;
      const m = s.bike.proj.s - loop.startS;
      const fork = loop.finishS - loop.startS - (NEON.loopExit - neonBoards.fork);
      const nearest = Math.min(Math.abs(neonBoards.loop - 11 - m), Math.abs(fork - 11 - m));
      progress.style.opacity = String(smooth(11, 19, nearest));
    } else if (s.neon && endM >= neonBoards.offCamber && s.distance < NEON.D) {
      progress.style.opacity = String(turnHudOpacity(s.distance));
    } else if (s.neon && endM === NEON.total) {
      const m = s.neon.path === 'cut' ? s.bike.proj.s - s.neon.roads.cut.startS : s.distance;
      progress.style.opacity = String(returnHudOpacity(s.neon.path, m));
    }
  };
}

function showGateReport(s: Session) {
  const report = el('gateReport'), toggle = el('gateToggle'), list = el('gateList'), strip = el('gateStrip');
  const passes = s.neon?.precision.passes;
  report.hidden = !passes?.size;
  toggle.setAttribute('aria-expanded', 'false');
  list.hidden = true;
  list.replaceChildren();
  strip.replaceChildren();
  if (!passes?.size) return;
  // The previous review can leave either scroll pane at the bottom. Both
  // stay hidden until the caller switches from riding to the finish screen.
  const dialog = el('dialog'), stats = el('stats');
  queueMicrotask(() => { dialog.scrollTop = stats.scrollTop = 0; });
  let count = 0;
  for (const { gate, clean, detail } of passes.values()) {
    if (clean) count++;
    const mark = document.createElement('i'), row = document.createElement('li');
    const distance = document.createElement('span'), target = document.createElement('span'), result = document.createElement('b');
    mark.className = row.className = clean ? 'clean' : 'miss';
    distance.textContent = gate.m - s.startM + ' m';
    target.textContent = 'limit' in gate ? '≤ ' + gate.limit + ' km/h' : gate.side < 0 ? '← 左侧绿区' : '右侧绿区 →';
    result.textContent = clean ? ('limit' in gate ? '通过 · ' + detail : '通过') : detail;
    row.append(distance, target, result);
    list.append(row);
    strip.append(mark);
  }
  text('gateCount', count + '/' + passes.size);
  toggle.onclick = () => {
    list.hidden = !list.hidden;
    toggle.setAttribute('aria-expanded', String(!list.hidden));
  };
}

export function showResults(
  s: Session,
  run: Score,
  prior: Score | null,
  best: Score | null,
  temporary: boolean,
  train: (index: number) => void,
  soloRace = false,
) {
  el('dialog').classList.toggle('raceFinish', s.mode === 'race');
  showGateReport(s);
  const full = s.mode === 'full' || soloRace,
    practice = s.mode === 'practice';
  const { delta, deltas, worst } = compareRun(run, prior);
  text('total', clock(run.total));
  text(
    'badge',
    practice
      ? '练习不计纪录'
      : delta === null
        ? '首次完赛'
        : delta === 0
          ? '追平纪录'
          : (delta < 0 ? '新纪录  ' : '') + difference(delta),
  );
  el('temporary').hidden = !temporary;
  el('breakdown').hidden = !full;
  el('ranking').hidden = s.mode !== 'race' || soloRace;
  el('rows').replaceChildren();
  if (full)
    s.results.forEach(({ index, penalty }, i) => {
      const row = el<HTMLTableSectionElement>('rows').insertRow();
      const name = row.insertCell();
      name.style.color = colors[index];
      name.textContent = s.sectors[index].name;
      row.insertCell().textContent = penalty ? '+' + penalty + ' s' : '—';
      row.insertCell().textContent = clock(run.splits[i]);
      const d = deltas[i];
      const diff = row.insertCell();
      diff.textContent = d === null ? '—' : difference(d);
      if (d) diff.style.color = colors[d > 0 ? 2 : 1];
    });
  el('bend').hidden = s.fullCourse || s.split === null;
  text('bendTitle', s.sectors[s.sector].bend.name + '用时');
  text('split', s.split === null ? '—' : (centiseconds(s.split) / 100).toFixed(2) + ' 秒');
  el('speed').hidden = s.fullCourse;
  text('speedLabel', s.exitSpeed === null ? '冲线速度' : '出弯速度');
  text('exit', Math.round(s.exitSpeed ?? s.results[0].exitSpeed) + ' km/h');
  text('extra', s.recoveries + ' 次  ·  +' + s.penalty + ' 秒');
  text('rideScore', String(s.style.score));
  text('rideCombo', '×' + s.style.bestCombo);
  el('personal').hidden = !best;
  if (best) text('pb', clock(best.total));
  const shortcut = el('train');
  shortcut.hidden = !full || worst < 0;
  if (!shortcut.hidden) {
    shortcut.textContent = '练习' + s.sectors[worst].name;
    shortcut.onclick = () => train(worst);
  }
}

function branchName(rider: Session | Pack['riders'][number]) {
  const path = rider.neon?.path;
  if (!path) return '';
  if (path === 'main') {
    if (rider.distance >= NEON.A && rider.distance < NEON.B) return '街道';
    if (rider.distance >= NEON.D && rider.distance < NEON.C) return '蓝线';
    return '';
  }
  return { high: '高架', loop: '回环', jump: '跃迁', outer: '外环', yellow: '黄道', catch: '汇入', cut: '飞越近道' }[path];
}

function livePositions(pack: Pack | null, liveries: Map<number, string>) {
  const left = el('onLeft'),
    right = el('onRight');
  left.hidden = right.hidden = true;
  function warn(node: HTMLElement, rider: ReturnType<Pack['alongside']>) {
    if (!rider) {
      if (!node.hidden) node.hidden = true;
      return;
    }
    const label = String(rider.number);
    const color = liveries.get(rider.number)!;
    if (node.dataset.number !== label || node.style.getPropertyValue('--livery') !== color) {
      node.dataset.number = label;
      node.querySelector('b')!.textContent = label;
      node.style.setProperty('--livery', color);
    }
    if (node.hidden) node.hidden = false;
  }
  el('raceHud').hidden = !pack?.riders.length;
  const order = el('order');
  order.replaceChildren();
  if (!pack?.riders.length) return;
  text('fieldTotal', '/ ' + (pack.riders.length + 1));
  const rows = pack.standings().map((r) => {
    const item = document.createElement('li');
    const plate = document.createElement('b'),
      label = document.createElement('span'),
      suffix = document.createElement('small');
    item.classList.toggle('mine', r.number === 1);
    plate.textContent = String(r.number).padStart(2, '0');
    plate.style.backgroundColor = liveries.get(r.number)!;
    label.textContent = r.name;
    item.append(plate, label, suffix);
    order.append(item);
    const rider = r.number === 1 ? pack.session : pack.riders.find(other => other.number === r.number)!;
    return { item, label, suffix, rider, number: r.number };
  });
  let last = -1;
  return () => {
    warn(left, pack.alongside(-1));
    warn(right, pack.alongside(1));
    if (pack.elapsed - last < 0.08 && !pack.session.finished) return;
    last = pack.elapsed;
    text('place', String(pack.position));
    pack.standings().forEach(({ number, name, distance, finishTime }, index) => {
      const { item, label, suffix, rider } = rows.find((r) => r.number === number)!;
      item.style.order = String(index);
      const m = Math.round(distance - pack.session.distance);
      const { fall } = rider;
      const path = branchName(rider);
      const title = path ? name + ' · ' + path : name;
      if (label.textContent !== title) label.textContent = title;
      suffix.textContent = fall.active
        ? '倒地'
        : fall.protection > 0
          ? '保护中'
          : number === 1
            ? ''
            : finishTime !== null
              ? '完赛'
              : m === 0
                ? shareDeck(rider.bike, pack.session.bike) ? '并排' : '同进度'
                : (m > 0 ? '前 ' : '后 ') + Math.abs(m) + ' m';
    });
  };
}

// Progress follows the physics clock and freezes exactly when paused.
export function showFall(s: Session) {
  const { fall } = s;
  const card = el('fallCard');
  if (card.hidden === fall.active) card.hidden = !fall.active;
  const edge = el('edgeWarning');
  const warn = s.nearEdge && !fall.active;
  if (edge.hidden === warn) edge.hidden = !warn;
  if (!edge.hidden) edge.classList.toggle('right', s.lateral > 0);
  if (!fall.active) return;
  text('fallPenalty', '+' + fall.penalty + ' 秒');
  text(
    'fallReason',
    fall.helmetOwner !== null
      ? '#' + fall.helmetOwner + ' 投盔命中'
      : s.neon?.bridgeFall === 'rollback' ? '冲坡速度不足 · 回滑摔倒'
      : s.neon?.bridgeFall === 'short' ? '飞跃距离不足 · 撞上对岸'
      : s.neon?.bridgeFall === 'cut' ? '近道速度不足 · 未过断口'
      : fall.cause === 'bridge' ? '未越过断桥'
      : fall.cause === 'rockfall' ? '撞上落石'
      : fall.cause === 'contact'
        ? '碰撞倒地'
        : fall.cause === 'edge'
          ? '冲出赛道'
          : fall.cause === 'rock'
            ? '撞上巨岩'
            : fall.cause === 'bar'
              ? '撞上限高杆'
              : '失控倒地',
  );
  const { rise, vault, canTap } = fall;
  const landed = rise >= SEAT_CONTACT;
  const dizzy = fall.dazeLeft > 1e-8;
  card.classList.toggle('dazed', dizzy);
  card.classList.toggle('vault', vault);
  card.classList.toggle('landed', landed);
  card.setAttribute('aria-disabled', String(!canTap));
  text('riseTitle', dizzy ? '眩晕中' : landed ? '落座！' : vault ? (rise < 0.34 ? '蓄力！' : '翻身！') : rise > 0.6 ? '上车' : rise > 0.12 ? '扶车' : '起身！');
  text('fallTime', Math.max(0.1, Math.ceil(10 * fall.remaining - 1e-8) / 10).toFixed(1));
  el('fallBar').style.transform = 'scaleX(' + (1 - fall.remaining / fall.duration) + ')';
  el('riseCue').hidden = !canTap;
  el('riseAction').hidden = canTap;
  if (canTap) {
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches;
    text('risePrompt', coarse ? '连按此处' : '狂按');
    text('riseMove', fall.canVault ? '翻身跨坐' : '加快上车');
    text('riseHits', fall.taps + '/' + RISE_TAPS);
  } else if (fall.dazed && !landed) {
    text('riseAction', dizzy ? '失盔 · 无法快速起身' : '失盔 · 自动上车');
  } else {
    text(
      'riseAction',
      landed
        ? '准备给油'
        : vault
          ? rise >= 0.39
            ? '慢动作 ×' + fall.timeScale.toFixed(1)
            : '三连击 · 翻身跨坐'
          : '跨上座垫',
    );
  }
}

export function showRanking(pack: Pack, liveries: Map<number, string>) {
  const standings = pack.standings();
  const leader = centiseconds(standings[0].finishTime!);
  const body = el<HTMLTableSectionElement>('finishOrder');
  body.replaceChildren();
  standings.forEach(({ name, number, distance, finishTime }, i) => {
    const row = body.insertRow();
    row.classList.toggle('mine', number === 1);
    row.insertCell().textContent = String(i + 1).padStart(2, '0');
    const driver = row.insertCell();
    const plate = document.createElement('b');
    plate.style.backgroundColor = liveries.get(number)!;
    plate.textContent = String(number).padStart(2, '0');
    driver.append(plate, name);
    if (finishTime === null) {
      row.insertCell().textContent = '剩 ' + Math.ceil(pack.session.endM - distance) + ' m';
      row.insertCell().textContent = '—';
    } else {
      const cs = centiseconds(finishTime);
      row.insertCell().textContent = clock(cs);
      row.insertCell().textContent = i === 0 ? '—' : difference(cs - leader);
    }
  });
}

function onlineNumber(player: OnlineStanding, self: string) {
  return player.id === self ? 1 : player.number;
}

export function showOnlineLive(
  session: Session,
  standings: OnlineStanding[],
  self: string,
  liveries: Map<number, string>,
) {
  el('raceHud').hidden = !standings.length;
  const order = el('order');
  order.replaceChildren();
  if (!standings.length) return;
  const mine = standings.findIndex(player => player.id === self);
  text('place', String(mine + 1));
  text('fieldTotal', '/ ' + standings.length);
  for (const [index, player] of standings.entries()) {
    const item = document.createElement('li'), plate = document.createElement('b');
    const number = onlineNumber(player, self), label = document.createElement('span'), suffix = document.createElement('small');
    item.classList.toggle('mine', player.id === self);
    item.style.order = String(index);
    plate.textContent = String(number).padStart(2, '0');
    plate.style.backgroundColor = liveries.get(number)!;
    label.textContent = player.name;
    const gap = Math.round(player.distance - session.distance);
    suffix.textContent = player.finishTime !== null ? '完赛'
      : player.id === self ? ''
      : gap === 0 ? '并排' : (gap > 0 ? '前 ' : '后 ') + Math.abs(gap) + ' m';
    item.append(plate, label, suffix);
    order.append(item);
  }
}

export function showOnlineRanking(
  session: Session,
  standings: OnlineStanding[],
  self: string,
  liveries: Map<number, string>,
) {
  el('ranking').hidden = false;
  const body = el<HTMLTableSectionElement>('finishOrder');
  body.replaceChildren();
  const leader = standings.find(player => player.finishTime !== null)?.finishTime ?? null;
  for (const [index, player] of standings.entries()) {
    const row = body.insertRow();
    row.classList.toggle('mine', player.id === self);
    row.insertCell().textContent = String(index + 1).padStart(2, '0');
    const number = onlineNumber(player, self), driver = row.insertCell(), plate = document.createElement('b');
    plate.style.backgroundColor = liveries.get(number)!;
    plate.textContent = String(number).padStart(2, '0');
    driver.append(plate, player.name);
    if (player.finishTime === null) {
      row.insertCell().textContent = '剩 ' + Math.max(0, Math.ceil(session.endM - player.distance)) + ' m';
      row.insertCell().textContent = '—';
    } else {
      const cs = centiseconds(player.finishTime);
      row.insertCell().textContent = clock(cs);
      row.insertCell().textContent = leader === null ? '—' : difference(cs - centiseconds(leader));
    }
  }
}
