import * as T from 'three';
import { NEON_BRIDGE } from '../world/neon-bridge';
import { addBascule } from './neon-bascule';
import type { Course } from '../world/course';
import { NEON, neonWidth, precisionGates, precisionLane, type NeonPath } from '../world/neon';
import { MAX_AI } from '../race/grid';
import { createHeadlamp } from './lighting';
import { headlightShader, roadUniforms } from './ground';

export type Roads = Record<NeonPath, Course>;

export function position(c: Course, m: number, d = 0, h = 0) {
  const s = c.startS + m;
  const p = new T.Vector3();
  c.pointAt(s, d, p);
  p.y = c.surface(s, d) + h;
  return p;
}

interface Row {
  path: NeonPath;
  p: T.Vector3;
  width: number;
}

// One spatial index for all decks. Clear the *inside* barriers wherever
// two branches fan out or rejoin, but keep them when decks cross overhead.
export class Decks {
  private grid = new Map<number, Row[]>();
  readonly paths: NeonPath[];
  readonly bounds = new T.Box3();

  constructor(readonly roads: Roads) {
    this.paths = Object.keys(roads) as NeonPath[];
    for (const path of this.paths) {
      const c = roads[path];
      for (let m = 0; m <= c.finishS - c.startS; m += 2) {
        if (inGap(c, m)) continue;
        const p = position(c, m);
        this.bounds.expandByPoint(p);
        const key = Math.floor(p.x / 32) * 1024 + Math.floor(p.z / 32);
        const list = this.grid.get(key) ?? [];
        list.push({ path, p, width: neonWidth(path, m) });
        this.grid.set(key, list);
      }
    }
  }

  clear(p: T.Vector3, margin: number, ignore?: NeonPath, lo = -Infinity, hi = Infinity) {
    const x = Math.floor(p.x / 32), z = Math.floor(p.z / 32);
    const radius = Math.ceil((margin + 12) / 32);
    for (let a = x - radius; a <= x + radius; a++) {
      for (let b = z - radius; b <= z + radius; b++) {
        const list = this.grid.get(a * 1024 + b);
        if (!list) continue;
        for (const r of list) {
          if (r.path === ignore || r.p.y < lo || r.p.y > hi) continue;
          if ((r.p.x - p.x) ** 2 + (r.p.z - p.z) ** 2 < (r.width + margin) ** 2) return false;
        }
      }
    }
    return true;
  }

  exposed(p: T.Vector3, path: NeonPath) {
    // The coarse margin also covers a few metres of *both* outer edges
    // near a split. Only hide a rail actually inside the adjoining lane.
    if (this.clear(p, .72, path, p.y - 2.9, p.y + 2.9)) return true;
    const proj = { s: 0, d: 0, i: 0 };
    for (const other of this.paths) {
      if (other === path) continue;
      const c = this.roads[other];
      c.project(p.x, p.z, -1, proj);
      const m = proj.s - c.startS;
      if (m < 0 || proj.s > c.finishS) continue;
      if (inGap(c, m)) continue;
      if (Math.abs(c.surface(proj.s, proj.d) - p.y) < 2.9 && Math.abs(proj.d) < neonWidth(other, m) - .03)
        return false;
    }
    return true;
  }
}

class Strip {
  private xyz: number[] = [];
  private uv: number[] = [];
  private data: number[] = [];
  private index: number[] = [];

  add(p: T.Vector3, d: number, m: number, width: number, zone: number, y: number, detail: number, stride = 0) {
    const i = this.xyz.length / 3;
    this.xyz.push(p.x, p.y, p.z);
    this.uv.push(d, m);
    this.data.push(width, zone, y, detail);
    if (stride) this.index.push(i - stride - 1, i - stride, i, i - stride - 1, i, i - 1);
  }

  build() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.xyz, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('deck', new T.Float32BufferAttribute(this.data, 4));
    g.setIndex(this.index);
    return g;
  }
}

const vertexShader = `
  attribute vec4 deck;
  #ifdef ROAD
    attribute vec3 marking;
    varying vec3 paint;
  #endif
  varying vec3 p;
  varying vec4 section;
  varying vec2 lane;
  void main(){
    #ifdef ROAD
      paint=marking;
    #endif
    p=position;
    lane=uv;
    section=deck;
    gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
  }`;

const shared = `
  varying vec3 p;
  varying vec4 section;
  varying vec2 lane;
  uniform float fogDensity, t;
  uniform vec3 fogColor;
  // L0 escape, L1 street, L2 charging deck, L3 launch, yellow roads, bypass.
  vec3 stripe(float zone){
    if(zone<.5) return vec3(1.,.12,.26);
    if(zone<1.5) return vec3(1.,.46,.085);
    if(zone<2.5) return vec3(.10,.99,.68);
    if(zone<3.5) return vec3(.87,.21,1.);
    if(zone<4.5) return vec3(1.,.78,.17);
    if(zone<5.5) return vec3(.12,.61,1.);
    if(zone>6.5) return vec3(1.,.28,.052);
    return mix(vec3(.06,.84,1.),vec3(1.,.13,.68),smoothstep(-.8,.8,lane.x));
  }
  vec3 fogged(vec3 rgb){
    float depth=length(cameraPosition-p)*fogDensity;
    return mix(fogColor,rgb,exp(-depth*depth));
  }
  float ink(float edge,float size){
    float aa=min(.45,fwidth(edge))+.008;
    return 1.-smoothstep(size-aa,size+aa,abs(edge));
  }`;

const roadFragment = shared + `
  varying vec3 paint;
  uniform sampler2D noiseTex, mirrorMap;
  uniform vec2 screen;
  uniform float rainAmount, useMirror, night, dusk, lampStrength;
  uniform vec3 lampPosition, lampAxis, signalColor;
  uniform int rivalCount;
  uniform vec3 rivalOrigins[${MAX_AI}], rivalAxes[${MAX_AI}];
  uniform float goal, lightGate, chargeGate, lip, landing, outerGate, yellowBoost, outerBoost;
  ${headlightShader}
  void main(){
    float d=lane.x, m=lane.y, zone=section.y;
    float edge=section.x-abs(d), dist=length(p-cameraPosition), exposed=section.w;
    vec3 neon=stripe(zone);
    if(!gl_FrontFacing){
      // Looking up through a crossing reveals the underside of the upper
      // deck. Keep this side unreflective, with recessed ribs and edge lamps.
      float brace=ink(mod(m,3.)-1.5,.12);
      vec3 steel=vec3(.078,.076,.16)+vec3(.052,.045,.085)*brace;
      gl_FragColor=vec4(fogged(steel+neon*(.22*exp(-edge)+.76*ink(edge-.55,.12))),1.);
      return;
    }
    vec4 n=texture2D(noiseTex,p.xz*.055);
    vec4 fine=texture2D(noiseTex,p.xz*.31);
    vec3 rgb=vec3(.073,.077,.157)+vec3(.071,.067,.098)*(n.x+.46*fine.y-.48);
    float wet=.31+.46*rainAmount+.19*n.z;
    float oil=smoothstep(.14,.8,n.x+fine.z*.14);
    // Tyres clear water along each lane. Use the filtered noise channels
    // for shallow pools so the gravel grain never drives a specular edge.
    float film=rainAmount*(1.-smoothstep(12.,46.,dist));
    float across=abs(d+.55*(n.r-.5));
    float swept=1.-smoothstep(.08,.92,min(across,abs(across-.67*section.x)));
    float pool=film*smoothstep(.54,.70,.50*n.r+.38*n.a+.12*fine.r-.12*swept);
    float gloss=.27*pool-.16*film*swept;
    rgb*=1.-.18*pool;
    // A stretched reflection and roughness varying across the tarmac leave
    // lane paint readable without a second draw on low performance settings.
    vec2 uv=gl_FragCoord.xy/screen;
    vec3 refl=mix(vec3(.14,.12,.32),neon,.15+.16*sin(m*.21));
    if(useMirror>.5) {
      // Smooth, world-anchored ripples. Raw gravel noise makes a single
      // bright sign break up into sparkling pixels as the bike moves.
      vec2 ripple=(n.rb-.5)*vec2(.006,.026)+(fine.ab-.5)*vec2(.004,.010);
      vec2 q=vec2(uv.x,1.-uv.y)+ripple*(1.1-.65*oil);
      vec2 blur=vec2(.002,.008)*(1.-gloss);
      refl=texture2D(mirrorMap,q).rgb*.40;
      refl+=.30*(texture2D(mirrorMap,q+blur).rgb+texture2D(mirrorMap,q-blur).rgb);
    }
    float grazing=1.-clamp(abs(p.y-cameraPosition.y)/max(dist,.01),0.,1.);
    rgb+=refl*(.16+.44*wet)*(.38+.70*grazing)*(.52+.6*oil+gloss);
    rgb+=exposed*neon*exp(-.56*edge)*(.28+.22*n.y);
    rgb+=exposed*neon*.089*exp(-abs(edge-1.8))*(.65+.35*sin(m*.65));
    float seam=ink(mod(m,9.)-4.5,.027)*.35+ink(abs(d)-3.6,.021)*.22;
    rgb*=1.-seam;
    float lamps=lampStrength*headlight(p-lampPosition,lampAxis);
    for(int i=0;i<${MAX_AI};i++) {
      if(i>=rivalCount) break;
      lamps=max(lamps,.64*headlight(p-rivalOrigins[i],rivalAxes[i]));
    }
    rgb+=vec3(.12,.15,.19)*lamps*(.66+.34*night+.25*fine.y+.18*pool);
    float laneDash=ink(abs(d)-section.x*.34,.076)*ink(mod(m,9.)-4.5,1.56);
    float sideLine=ink(edge-.63,.075);
    float curb=ink(edge-.24,.19)*step(.48,fract((m+d*.67)*.34));
    rgb=mix(rgb,vec3(.78,.86,1.),.74*max(exposed*sideLine,laneDash));
    rgb+=exposed*neon*(.42*curb+.70*ink(edge-.89,.048));
    if(zone<4.5) {
      float chevron=ink(mod(m+abs(d)*.53,16.)-8.,.19);
      rgb+=.50*neon*chevron*ink(d,1.42);
    }
    if(section.z>.5){
      float gate=abs(m-outerGate);
      rgb+=neon*(.64*ink(gate,.24)+.31*exp(-gate));
    }
    if(abs(zone-1.)<.5){
      float delta=m-lightGate;
      rgb+=signalColor*(.66*ink(delta,.30)+.36*exp(-.14*abs(delta)));
      if(delta>1. && delta<40.) rgb+=signalColor*.50*ink(edge-1.3,.28)*ink(mod(m,3.)-1.5,.74);
    }
    // Striped acceleration pads belong to the upper yellow ramp and
    // outbound road only. Keep the lower catch lane unmarked.
    if(abs(zone-2.)<.5 || abs(section.z)>.5){
      float delta=m-(section.z<-.5 ? yellowBoost : section.z>.5 ? outerBoost : chargeGate);
      rgb+=neon*(.28*exp(-.12*abs(delta))+.72*ink(delta,.30));
      float pad=ink(delta,7.);
      rgb+=neon*.65*ink(mod(delta+abs(d)*.55,2.65)-1.325,.41)*pad*ink(d,3.7);
      rgb+=vec3(.86,.92,1.)*.78*pad*ink(abs(d)-4.12,.085);
    }
    if(abs(zone-3.)<.5){
      float amber=max(ink(m-lip+.6,.47),ink(m-landing-.6,.47));
      rgb=mix(rgb,vec3(1.,.85,.17),amber);
      if(m<lip) rgb+=neon*.70*ink(mod(m+abs(d)*.45,3.)-1.5,.39)*ink(m-lip,17.)*ink(d,4.);
    }
    if(zone>6.5){
      float lipDelta=m-${NEON.cutLip}.0, bank=m-${NEON.cutLanding}.0;
      float edgeBand=max(ink(lipDelta+.7,.63),ink(bank-.7,.63));
      float hazard=step(.50,fract((m+d*.84)*.85));
      rgb=mix(rgb,mix(vec3(.13,.08,.12),vec3(1.,.78,.21),hazard),edgeBand);
      float arrow=ink(mod(m+abs(d)*.65,3.6)-1.8,.34)*ink(d,1.8);
      float pad=ink(m-${NEON.cutBoost}.0,6.);
      rgb+=neon*(.76*arrow*max(ink(lipDelta+12.,9.),pad)+.62*ink(edge-1.14,.09)*pad);
    }
    // Apply markings in deck coordinates so the line, the wet reflection
    // and the physics crossing follow exactly the same bends and slopes.
    if(paint.z>.01){
      float x=paint.x, side=paint.y;
      float mask=paint.z*ink(d,section.x-.66);
      float line=ink(x,.22);
      if(abs(side)<.5){
        float ribs=ink(mod(x+abs(d)*.38,3.2)-1.6,.35)*ink(x-7.,6.);
        float bars=ink(edge-1.43,.64)*ink(mod(x,2.)-1.,.46);
        rgb=mix(rgb,vec3(1.,.48,.045),mask*(.68*ribs+.2*bars));
        rgb=mix(rgb,vec3(1.,.91,.52),mask*max(line,.7*ink(x-.65,.09)));
      }else{
        float u=d-side*${precisionLane.centre.toFixed(2)};
        float halfLane=${precisionLane.halfWidth.toFixed(2)};
        float safe=ink(u,halfLane);
        vec3 mint=vec3(.10,1.,.63);
        float hatch=ink(mod(x+.68*d*side,1.75)-.875,.33);
        float crosswalk=ink(x-1.8,2.85);
        float border=ink(abs(u)-halfLane,.095);
        float arrows=ink(mod(x-abs(u)*1.15,4.8)-2.4,.37)*ink(u,1.10)*ink(x-7.6,6.8);
        rgb=mix(rgb,vec3(1.,.10,.24),mask*(1.-safe)*crosswalk*(.22+.60*hatch));
        rgb=mix(rgb,mint,mask*max(border,safe*(.22+.51*arrows)));
        rgb=mix(rgb,vec3(.86,1.,.93),mask*max(line,.90*arrows));
      }
    }
    if(zone>4.5||abs(zone-1.)<.5){
      float u=m-goal+1.55;
      if(abs(u)<1.4) {
        float tile=mod(floor((u+1.4)/.7)+floor(d/.7),2.);
        rgb=mix(rgb,vec3(.035,.04,.10)+vec3(.90,.94,.90)*tile,.93);
      }
    }
    gl_FragColor=vec4(fogged(rgb),1.);
  }`;

const barrierFragment = shared + `
  void main(){
    float h=section.z, m=lane.y;
    vec3 rgb=mix(vec3(.038,.045,.105),vec3(.13,.14,.25),clamp(h+.31,0.,1.));
    vec3 neon=stripe(section.y);
    rgb*=1.-.53*ink(mod(m,3.)-1.5,.035);
    float rail=abs(h-.86);
    rgb+=neon*(.23*exp(-7.*abs(h-.13))+.39*exp(-5.*rail));
    rgb+=neon*(.67*ink(h-.13,.043)+.8*ink(rail,.063));
    rgb+=vec3(.53,.64,.74)*ink(rail,.025);
    if(h>.25 && h<.74){
      float turn=step(.006,-section.w*sign(lane.x));
      float chevron=ink(mod(m+abs(h-.49)*1.4,1.35)-.66,.19);
      rgb+=turn*vec3(.99,.76,.25)*chevron;
      rgb+=(1.-turn)*neon*.49*ink(h-.57,.047)*step(.73,fract(m/7.));
    }
    if(h<0.) rgb+=neon*(.67*ink(h+.43,.058)+.23*exp(-6.*abs(h+.43)));
    gl_FragColor=vec4(fogged(rgb),1.);
  }`;

const zones: Record<NeonPath, number> = { main: 6, high: 2, loop: 0, jump: 3, yellow: 4, catch: 4, outer: 4, cut: 7 };
const zoneAt = (path: NeonPath, m: number) => path === 'main' && m >= NEON.A && m < NEON.B ? 1
  : path === 'main' && m >= NEON.D && m < NEON.C ? 5 : zones[path];

function inGap(c: Course, m: number) {
  const gap = c.def.deckGap;
  return gap && m > gap.lip && m < gap.landing;
}

function openSpan(c: Course, m: number) {
  return inGap(c, m) || (c.def.bascule && m > NEON_BRIDGE.entry && m < NEON_BRIDGE.end);
}

function parapet(walls: Strip, decks: Decks, path: NeonPath, side: number) {
  const c = decks.roads[path], end = c.finishS - c.startS;
  const exposed = new Uint8Array(end + 1);
  function column(p: T.Vector3, m: number, raised: boolean, connect: boolean) {
    const width = neonWidth(path, m), turn = c.sample(c.k, c.startS + m);
    const h = raised ? NEON.railHeight : -.06;
    for (const y of [-.81, h]) {
      walls.add(p.clone().addScaledVector(T.Object3D.DEFAULT_UP, y), side * width, m, width,
        zoneAt(path, m), y, turn, y === h && connect ? 2 : 0);
    }
  }
  let previous: T.Vector3 | undefined;
  for (let m = 0; m <= end; m++) {
    if (openSpan(c, m)) {
      previous = undefined;
      continue;
    }
    const p = position(c, m, side * neonWidth(path, m));
    const raised = decks.exposed(p, path);
    exposed[m] = +raised;
    if (previous && exposed[m - 1] !== exposed[m]) {
      // Clip the last metre at the actual junction. Skipping this whole
      // segment leaves an opening where the physical edge is still solid.
      const seam = new T.Vector3();
      let lo = 0, hi = 1;
      for (let pass = 0; pass < 8; pass++) {
        const t = (lo + hi) / 2;
        if (decks.exposed(seam.lerpVectors(previous, p, t), path) === raised) hi = t;
        else lo = t;
      }
      const t = raised ? hi : lo;
      seam.lerpVectors(previous, p, t);
      column(seam, m - 1 + t, !raised, true);
      column(seam, m - 1 + t, raised, false);
    }
    column(p, m, raised, !!previous);
    previous = p;
  }
  return exposed;
}

export function neonRoad(scene: T.Scene, decks: Decks, noise: T.Texture, mirror: T.Texture) {
  const deck = new Strip(), walls = new Strip();
  const markings: number[] = [];
  for (const path of decks.paths) {
    const c = decks.roads[path];
    const left = parapet(walls, decks, path, -1), right = parapet(walls, decks, path, 1);
    const end = c.finishS - c.startS;
    let previous = false;
    for (let m = 0; m <= end; m++) {
      if (openSpan(c, m)) {
        previous = false;
        continue;
      }
      const width = neonWidth(path, m), zone = zoneAt(path, m);
      const gate = path === 'main' && precisionGates.find(g => m >= g.m - 19 && m <= g.m + 3);
      // Keep the yellow decks distinct where they share asphalt.
      const bias = path === 'main' ? 0 : c.def.deckGap ? NEON.jumpPaintBias
        : path === 'outer' ? .042 : path === 'yellow' ? .036 : .006 * (1 + zones[path]);
      // Keep the painted curb and light spill aligned with the barrier.
      for (let i = -2; i <= 2; i++) {
        const d = i * width * .5;
        const exposed = i === 0 || (i < 0 ? left : right)[m];
        const pad = path === 'outer' ? 1 : path === 'yellow' ? -1 : 0;
        if (gate) markings.push(gate.m - m, 'side' in gate ? gate.side : 0, +(m > gate.m - 19 && m < gate.m + 3));
        else markings.push(0, 0, 0);
        deck.add(position(c, m, d, bias), d, m, width, zone, pad, +exposed, previous && i > -2 ? 5 : 0);
      }
      previous = true;
    }
  }
  const lamp = createHeadlamp();
  const uniforms = {
    ...roadUniforms(noise, mirror, lamp),
    signalColor: { value: new T.Vector3() }, lightGate: { value: NEON.signal }, chargeGate: { value: NEON.charge },
    lip: { value: NEON.lip }, landing: { value: NEON.landing }, goal: { value: NEON.total }, outerGate: { value: NEON.outerGate },
    yellowBoost: { value: NEON.yellowBoost }, outerBoost: { value: NEON.outerBoost },
  };
  const asphalt = deck.build();
  asphalt.setAttribute('marking', new T.Float32BufferAttribute(markings, 3));
  const road = new T.Mesh(asphalt, new T.ShaderMaterial({
    defines: { ROAD: 1 }, uniforms, vertexShader, fragmentShader: roadFragment, side: T.DoubleSide,
  }));
  road.name = 'Neon decks';
  const rail = new T.Mesh(walls.build(), new T.ShaderMaterial({
    uniforms, vertexShader, fragmentShader: barrierFragment, side: T.DoubleSide,
  }));
  rail.name = 'Neon parapets';
  scene.add(road, rail);
  const setBridge = addBascule(scene, decks.roads.main, road);
  // All layers must remain visible on approach, including the return road.
  return Object.assign(road, { lamp, setBridge, showAt(_s: number) {} });
}
