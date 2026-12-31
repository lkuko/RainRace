import * as T from 'three';
import { smooth } from '../core/math';
import type { Session } from '../race/session';
import { NEON, neonBoards, neonWidth, precisionGates, precisionLane, spiral } from '../world/neon';
import { NEON_BRIDGE } from '../world/neon-bridge';
import { crownHeight } from '../world/neon-chain';
import { Decks, neonRoad, position } from './neon-road';
import { addCity, Blocks, Flares } from './neon-city';
import { addArena, type Arena } from './neon-arena';
import { addSpiral } from './neon-spiral';

const cyan = 0x35edff, pink = 0xff399b, purple = 0xc365ff, green = 0x32ffab, gold = 0xffd158;
const steel = 0x25264f, ink = 0x0b0e29;

// Each overhead direction has an arrow and a label in addition to its colour.
// These are generated once at course load and remain crisp in the road mirror.
function sign(labels: [string, number][], style: 'route' | 'poster' | 'distance' = 'route') {
  const poster = style === 'poster';
  const geometry = new T.PlaneGeometry(1, 1);
  const material = new T.MeshBasicMaterial({ color: ink });
  const mesh = new T.Mesh(geometry, material);
  mesh.name = labels.map(([s]) => s).join(' | ');
  if (typeof document === 'undefined') return mesh;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = poster ? 400 : 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0b0e29';
  ctx.fillRect(0, 0, 1024, canvas.height);
  const col = canvas.width / labels.length;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  labels.forEach(([s, tint], i) => {
    const color = '#' + new T.Color(tint).getHexString();
    const x = col*i, y = canvas.height;
    const blend = ctx.createLinearGradient(x, 0, x+col, y);
    blend.addColorStop(0, color + (poster ? 'ed' : '24'));
    blend.addColorStop(.56, '#191034');
    blend.addColorStop(1, poster ? '#6531bb' : color + '36');
    ctx.fillStyle = blend;
    ctx.fillRect(x+3, 4, col-6, y-8);
    ctx.fillStyle = color;
    ctx.fillRect(x+3, 4, col-6, 9);
    ctx.fillRect(x+3, y-10, col-6, 6);
    if (poster) {
      ctx.save();
      ctx.transform(1, 0, -.30, 1, 78, 0);
      for (let j = 0; j < 3; j++) ctx.fillRect(46 + j*66, 60, 47, 271);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'italic 900 203px Arial, sans-serif';
      ctx.fillText(s, 611, 175, 665);
      ctx.font = 'bold 53px Arial, sans-serif';
      ctx.fillStyle = color;
      ctx.fillText('R A I N R A C E   / /   0 4', 612, 302, 660);
      ctx.restore();
    } else if (style === 'distance') {
      for (const side of [-1, 1]) {
        for (let j = 0; j < 3; j++) ctx.fillRect(498 + side*(318 + 57*j), 41, 28, 78);
      }
      ctx.font = 'italic 900 124px Arial, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(s, 512, 88);
    } else {
      ctx.font = 'bold 82px "Microsoft YaHei", "Noto Sans SC", sans-serif';
      ctx.fillStyle = color;
      ctx.fillText(s, x+col/2, 83, col-44);
    }
  });
  material.color.setHex(0xffffff);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  material.map = map;
  return mesh;
}

// Project two concentric light tubes into an arc strip. The narrow falloff
// around each tube gives it a halo at night without a bloom render target.
function arch(tint: number) {
  const geo = new T.RingGeometry(.72, 1.18, 58, 1, -.15, Math.PI+.3);
  const material = new T.ShaderMaterial({
    uniforms: { color: { value: new T.Color(tint).convertLinearToSRGB() } },
    transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true,
    blending: T.AdditiveBlending,
    vertexShader: `
      varying vec2 q;
      varying float fade;
      void main(){
        q=position.xy;
        vec4 p=modelViewMatrix*vec4(position,1.);
        fade=1.-smoothstep(74.,187.,-p.z);
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader: `
      varying vec2 q;
      varying float fade;
      uniform vec3 color;
      void main(){
        float r=length(q);
        float a=atan(q.y,q.x);
        float groove=step(.21,fract(a*4.75+.13));
        float inner=abs(r-.887), outer=abs(r-1.);
        float stripe=min(outer,inner+.1*(1.-groove));
        float core=1.-smoothstep(.006,.016+fwidth(r),stripe);
        float glow=exp(-stripe*20.);
        gl_FragColor=vec4(color*(.43*glow+.57*core)+vec3(.44)*core,fade);
      }`,
  });
  return new T.Mesh(geo, material);
}

export type Interchange = {
  spire: T.Mesh; portals: T.Mesh; viaduct: T.Mesh; hydraulics: T.Mesh;
};
export type Waves = { canopy: T.Mesh; viaduct: T.Mesh; beacon: T.Mesh; gallery: T.Mesh };
export type Home = { terrace: T.Mesh; frames: T.Mesh; tower: T.Mesh; viaduct: T.Mesh };
type Districts = { detail?: Interchange; arena?: Arena; waves?: Waves; home?: Home };

function build({ detail, arena, waves, home }: Districts, scene: T.Scene,
  session: Session, noise: T.Texture, mirror: T.Texture) {
  const state = session.neon!;
  const { main, high, jump, yellow, loop, outer, cut, catch: recovery } = state.roads;
  const decks = new Decks(state.roads);
  const road = neonRoad(scene, decks, noise, mirror);
  const { uniforms } = road.material;
  const blocks = new Blocks(), flares = new Flares();
  for (const m of [NEON_BRIDGE.entry, NEON_BRIDGE.end]) {
    for (const side of [-1, 1]) {
      const beacon = position(main, m, side * (NEON_BRIDGE.halfWidth + 1.97), crownHeight(NEON_BRIDGE.span) + 1.5);
      flares.add(beacon, 0xff343e, 4.8);
    }
  }
  if (detail) {
    scene.add(detail.portals, detail.spire, detail.hydraulics);
    // The mirror camera is below the deck and can pass through a pier.
    road.add(detail.viaduct);
    // Light the tips of the launch and landing fins in the existing flare pass.
    for (const [m, height] of [[89, 4.24], [92, 3.4], [95, 2.56], [97, 2], [120, 2.72], [124, 3.4], [128, 4.08]]) {
      for (const side of [-1, 1]) {
        const d = side * (neonWidth('jump', m) + 1.75);
        flares.add(position(jump, m, d, height).add(new T.Vector3(.6, 0, 0)),
          m < NEON.lip ? pink : cyan, 3.9);
      }
    }
  }
  if (waves) {
    scene.add(waves.canopy, waves.beacon, waves.gallery);
    road.add(waves.viaduct);
    for (const side of [-1, 1]) {
      for (const start of [558, 654]) {
        for (let m = start+6; m < start+96; m += 12)
          flares.add(position(main, m, side*6.45, 1.76), side < 0 ? cyan : pink, 3.6);
      }
      for (let m = 94; m <= 166; m += 8) {
        flares.add(position(loop, m, side*6.1, 3.76), 0xff335b, 3.5);
      }
    }
  }
  function rainExposure() {
    if (state.path === 'main') {
      const m = session.bike.proj.s - main.startS;
      return 1 - .84 * smooth(10, 5, Math.abs(m - spiral.lower));
    }
    if (!waves || state.path !== 'loop') return 1;
    // Timing progress stays at A throughout L0. Follow its own 94–170 m roof.
    const m = session.bike.proj.s - loop.startS;
    return 1 - .92 * smooth(90, 101, m) * smooth(174, 163, m);
  }
  if (home) {
    scene.add(home.terrace, home.frames, home.tower);
    road.add(home.viaduct);
    for (let m = 140; m <= 248; m += 9) {
      flares.add(position(main, m, neonWidth('main', m) - 2.74, 9.31), 0xff932f, 4);
    }
    for (let m = 2500; m < 2638; m += 24) flares.add(position(main, m, 0, 11.6), cyan, 4);
    flares.add(new T.Vector3(-189.4, 23.1, 5.45), 0x66ffde, 14);
    const colours = [cyan, 0x72ffe1, gold];
    for (const [index, left] of neonBoards.countdown.entries()) {
      const tint = colours[index];
      const m = NEON.total - left;
      const board = sign([[left + ' m', tint]], 'distance');
      board.position.copy(position(main, m, 0, 6.1));
      board.rotation.y = main.yawAt(main.startS + m);
      board.scale.set(10.5, 1.82, 1);
      scene.add(board);
      for (const side of [-1, 1]) flares.add(position(main, m, side*5.6, 7.42), tint, 4);
    }
  }
  const display = arena && addArena(scene, arena, flares, session);
  addSpiral(scene, main, road, blocks, flares);
  addCity(scene, decks, blocks, flares, road, {
    spire: detail?.spire, arena, beacon: waves?.beacon, aurora: home?.tower,
  });
  const { D, C, charge, lip, signal } = NEON;

  function gate(c: typeof main, m: number, tint: number, r: number, bank = 0) {
    const p = position(c, m, 0, 1.35), yaw = c.yawAt(c.startS + m);
    const ring = arch(tint);
    ring.scale.set(r, r*.87, r);
    ring.position.copy(p);
    ring.rotation.set(bank, yaw, 0, 'YXZ');
    scene.add(ring);
    for (const side of [-1, 1]) {
      blocks.add(position(c, m, side*r, .48), yaw, .94, 1.63, 1.45, steel);
      blocks.add(position(c, m, side*r, 1.25), yaw, .99, .15, 1.52, tint);
      flares.add(position(c, m, side*r, 1.59), tint, 4.1);
    }
  }
  if (!arena) {
    gate(main, 23, cyan, 8.1, -.22);
    gate(main, 43, pink, 9.7, .21);
  }
  gate(main, 68, purple, 10.5, .11);
  for (const m of [356, 614, 883, 1081, C+83, NEON.total-83]) {
    if (waves && (m === 614 || m === 883)) continue;
    if (home && (m === C+83 || m === NEON.total-83)) continue;
    gate(main, m, m%2 ? cyan : purple, neonWidth('main', m)+2);
  }
  gate(high, charge, green, 7.9);
  gate(jump, lip-15, purple, neonWidth('jump', lip-15)+2);
  gate(jump, NEON.split+42, purple, 7.9);
  gate(yellow, NEON.yellowBoost, gold, 7.9);
  gate(outer, NEON.outerBoost, gold, 7.9);
  const orange = 0xff782d;
  gate(cut, NEON.cutBoost, orange, neonWidth('cut', NEON.cutBoost) + 2.2);
  for (const m of [NEON.cutLip, NEON.cutLanding]) {
    const w = neonWidth('cut', m), yaw = cut.yawAt(cut.startS + m);
    if (!home) {
      blocks.add(position(cut, m, 0, -.44), yaw, 2*w, .83, .22, steel);
      blocks.add(position(cut, m, 0, -.17), yaw, 2*w, .13, .26, orange);
    }
    for (const side of [-1, 1]) {
      if (!home) flares.add(position(cut, m, side*w, 1.08), orange, 3.6);
      else for (let k = 0; k < 4; k++) {
        const at = m + (m === NEON.cutLip ? -1 : 1) * (1 + 4*k);
        flares.add(position(cut, at - .35, side*(w + .68), 3.81 - .58*k), orange, 3.3);
      }
    }
  }
  // A recessed safety net catches a short jump, below both end beams.
  const mid = (NEON.cutLip + NEON.cutLanding) / 2, width = neonWidth('cut', mid);
  const span = NEON.cutLanding - NEON.cutLip, heading = cut.yawAt(cut.startS + mid);
  for (let i = -8; i <= 8; i++)
    blocks.add(position(cut, mid, width*i/8, -.04), heading, .065, .08, span, Math.abs(i) === 8 ? orange : steel);
  for (let i = .25; i < span; i += .5)
    blocks.add(position(cut, NEON.cutLip + i, 0, -.05), heading, width*2, .08, .065, 0x4c5266);
  if (!waves) gate(loop, 126, 0xff2845, 8.2);

  // The crossbar stays above the rider and chase lens. A bright pair of
  // downward chevrons spans the exact width of the green strip below.
  for (const check of precisionGates) {
    const m = check.m, w = neonWidth('main', m), yaw = main.yawAt(main.startS + m);
    const braking = 'limit' in check;
    const amber = 0xffa12f, red = 0xff345c;
    const bar = (d: number, h: number, width: number, height: number, color: number, tilt = 0, depth = .22) =>
      blocks.add(position(main, m, d, h), yaw, width, height, depth, color, tilt);
    bar(0, 6.32, 2*w + 1.75, .48, steel, 0, .76);
    for (const side of [-1, 1]) {
      const tint = braking ? amber : check.side === side ? green : red;
      const d = (w + .59)*side;
      bar(d, 3.17, .55, 6.5, ink, 0, .74);
      bar(d - side*.32, 3.38, .13, 5.84, tint);
      for (const h of [1.31, 1.63, 1.95]) bar(d, h, .58, .11, tint, 0, .79);
      bar((w - .18)*side, 5.59, .27, 1.99, steel, -side*.79);
      bar((w - .18)*side, 5.59, .10, 1.99, tint, -side*.79, .33);
      bar(w*.5*side, 6.62, w, .13, tint);
      flares.add(position(main, m, d, 6.57), tint, 3.5);
    }
    if (braking) {
      const panel = sign([[check.limit + ' km/h', amber]], 'distance');
      panel.position.copy(position(main, m, 0, 5.25));
      panel.scale.set(9.6, 1.62, 1);
      panel.rotation.y = yaw;
      scene.add(panel);
    } else {
      const centre = check.side * precisionLane.centre;
      bar(centre, 5.33, precisionLane.halfWidth*2, 1.53, 0x063936, 0, .24);
      for (const d of [-centre, 0]) {
        bar(d, 5.4, 2.25, 1.41, 0x231631, 0, .18);
        bar(d, 4.70, 2.25, .07, red);
      }
      for (const s of [-1, 1]) {
        bar(centre + s*precisionLane.halfWidth, 5.24, .15, 1.71, green, 0, .32);
        for (const y of [5.00, 5.56]) bar(centre + s*.51, y, 1.22, .24, green, s*.45, .32);
        for (const d of [-centre, 0]) bar(d, 5.44, .21, 1.61, red, s*.79);
      }
    }
  }

  function gantry(c: typeof main, m: number, labels: [string, number][], width: number) {
    const panel = sign(labels);
    const yaw = c.yawAt(c.startS + m);
    panel.scale.set(width, width/6.4, 1);
    panel.position.copy(position(c, m, 0, 4.35+width/12.8));
    panel.rotation.y = yaw;
    scene.add(panel);
    for (const side of [-1, 1]) {
      const d = side*(width*.5+.23), color = labels[side<0 ? 0 : labels.length-1][1];
      blocks.add(position(c,m,d,2.86), yaw, .61, 6.4, .72, steel);
      blocks.add(position(c,m,d,3.15), yaw, .23, 5.7, .78, color);
      flares.add(position(c,m,d,6.28), color, 4);
    }
    return panel;
  }

  gantry(main, neonBoards.offCamber, [['右弯外倾   ↗', gold]], 13.2);
  gantry(main, neonBoards.crest, [['↖   坡顶左弯', gold]], 13.2);
  gantry(main, neonBoards.spiral, [['盘龙立交   ↗   螺旋上坡', cyan]], 15);
  gantry(main, neonBoards.descent, [['↖   下坡左弯', gold]], 13.2);
  gantry(main, neonBoards.fork, [['↖ 高架 +40', green], ['↑ 街道', 0xffaa56], ['↗ 回环', 0xff5472]], 17.5);
  gantry(main, neonBoards.jump, [['↑ 蓝线绕行', cyan], ['↗ 跃迁 −50', 0xeb94ff]], 18);
  gantry(main, NEON.outerStart-27, [['↑ 主路 C', cyan], ['↗ 黄道加速', gold]], 18.8);
  gantry(main, neonBoards.cut, [['↖ 飞越近道', orange], ['↑ 回程主路', cyan]], 19.2);
  gantry(cut, neonBoards.cutRamp, [['↑   断口 16 m', orange]], 10.6);
  gantry(high, charge-24, [['L2    加速    +40', green]], 13.2);
  gantry(loop, neonBoards.loop, [['L0    回环    ↩ A', 0xff5979]], 13.2);
  gantry(recovery, 84, [['缓冲道    ↑ C', gold]], 13.2);
  // The two yellow lanes face each other at C. Mark the inbound road
  // from both sides, with the supports beyond the shared shoulder.
  const inbound = gantry(recovery, recovery.finishS - recovery.startS - 54, [['↑ 汇合 C', gold]], 13.2);
  const reverse = sign([['↖ 左行    对向来车', 0xff5979]]);
  reverse.scale.copy(inbound.scale);
  reverse.rotation.y = inbound.rotation.y + Math.PI;
  reverse.position.copy(inbound.position);
  reverse.translateZ(.08);
  scene.add(reverse);
  gantry(jump, lip-39, [['L3    加速起跳', 0xf697ff]], 2*neonWidth('jump', lip-39)+1.2);
  gantry(jump, NEON.split, [['↑ 紫线', 0xeb94ff], ['↗ 黄道加速', gold]], 19);
  gantry(main, signal, [['L1    红灯缓减速', 0xffaf4c]], 13.2);

  const light = new T.MeshBasicMaterial();
  for (const d of [-4.2, 0, 4.2]) {
    const yaw = main.yawAt(main.startS + signal);
    const bulb = new T.Mesh(new T.SphereGeometry(.48, 16, 10), light);
    bulb.position.copy(position(main, signal, d, 3.75));
    blocks.add(position(main, signal+.32, d, 3.91), yaw, 1.56, 1.56, .48, ink);
    scene.add(bulb);
  }
  const finish = sign([['▦   FINISH   ▦', 0xfff6dc]]);
  scene.add(finish);
  function setFinish(m: number) {
    const w = neonWidth('main', m)*2 + .4;
    finish.scale.set(w, w/6.4, 1);
    finish.position.copy(position(main, m, 0, 5.82));
    finish.rotation.y = main.yawAt(main.startS + m);
    uniforms.goal.value = m;
  }
  setFinish(session.endM);

  // A cluster of illuminated marquees frames the starting straight. Reuse
  // their textures throughout the stadium rather than a canvas per sign.
  const art = [sign([['NEXUS', pink]], 'poster'), sign([['APEX', cyan]], 'poster'), sign([['FLUX', 0x9980ff]], 'poster')];
  // Keep roadside furniture out of the terrace, converging lanes and finish gantries.
  const homeRoad = (m: number) => (m >= 90 && m <= 330) || (m >= 2250 && m <= 2400)
    || (m >= 2440 && m <= 2670) || (m >= 2730 && m <= 2870);
  for (let i = arena ? 2 : 0; i < 28; i++) {
    const m = i === 0 ? 31 : i === 1 ? 50 : i*97 + (i*97 > NEON.B ? 240 : 0);
    if (m > NEON.B && m < D) continue;
    if (Math.abs(m - NEON_BRIDGE.entry) < 45) continue;
    if (waves && m >= 465 && m <= 974) continue;
    if (home && homeRoad(m)) continue;
    if (precisionGates.some(g => Math.abs(g.m - m) < 25)) continue;
    const side = i%2 ? -1 : 1;
    const d = side*(neonWidth('main',m)+8.7);
    const p = position(main,m,d,5.8);
    if (!decks.clear(p,6,'main')) continue;
    const panel = art[i%art.length].clone();
    panel.scale.set(15,5.86,1);
    panel.position.copy(p);
    panel.rotation.y = main.yawAt(main.startS+m)-side*1.02;
    scene.add(panel);
    blocks.add(position(main,m,d,.38),panel.rotation.y,.92,5.06,.92,steel);
  }

  for (const path of decks.paths) {
    const c = decks.roads[path];
    for (let m = 8; m < c.finishS-c.startS; m += 29) {
      if (arena && path === 'main' && (m <= 90 || m >= NEON.total - 73)) continue;
      if (waves && ((path === 'main' && m >= 465 && m <= 974) || (path === 'loop' && m >= 40 && m <= 210))) continue;
      if (home && ((path === 'main' && homeRoad(m)) || (path === 'outer' && m >= 105))) continue;
      if (path === 'main' && m > NEON_BRIDGE.entry - 8 && m < NEON_BRIDGE.end + 8) continue;
      if (path === 'main' && m > spiral.lower - 54 && m < D - 36) continue;
      if (path === 'main' && precisionGates.some(g => Math.abs(g.m - m) < 9)) continue;
      if (path === 'cut' || (path === 'jump' && m >= lip && m <= NEON.landing)) continue;
      const yaw = c.yawAt(c.startS+m), w = neonWidth(path,m);
      for (const side of [-1, 1]) {
        const d = side*(w+1.24), p = position(c,m,d);
        if (!decks.clear(p,2,path)) continue;
        const tint = side < 0 ? cyan : pink;
        blocks.add(position(c,m,d,2.93), yaw, .26, 6.46, .38, steel);
        blocks.add(position(c,m,d-side*.145,3.3), yaw, .043, 5.4, .12, tint);
        blocks.add(position(c,m,d-side*1.01,6.3),yaw,2.6,.29,.56,steel,-.18*side);
        blocks.add(position(c,m,d-side*1.17,6.15),yaw,1.82,.082,.49,0xe9faff,-.18*side);
        flares.add(position(c,m,d-side*1.77,6.16),tint,5);
      }
    }
  }
  blocks.attach(scene, 'Interchange structures');
  flares.attach(scene);

  function update(_time: number) {
    display?.();
    road.setBridge(state.bridge);
    const phase = state.signal.color;
    light.color.setHex(phase === 'green' ? green : phase === 'yellow' ? 0xffd236 : 0xff1940);
    uniforms.signalColor.value.set(phase === 'red' ? 1 : phase === 'yellow' ? 1 : .12,
      phase === 'red' ? .05 : phase === 'yellow' ? .80 : 1, phase === 'green' ? .60 : .13);
  }
  return { road, setFinish, update, rainExposure };
}

export const neonBuilder = (detail?: Interchange, arena?: Arena, waves?: Waves, home?: Home) =>
  Object.assign(build.bind(null, { detail, arena, waves, home }), { neon: true });
export const addNeon = neonBuilder();
