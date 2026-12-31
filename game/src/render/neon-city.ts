import { NEON_BRIDGE } from '../world/neon-bridge';
import * as T from 'three';
import { rng } from '../core/math';
import { neonWidth, spiral } from '../world/neon';
import type { Arena } from './neon-arena';
import { type Decks, position } from './neon-road';

// One instanced draw per visibility group, above or beneath the deck.
export class Blocks {
  private pieces: { matrix: T.Matrix4; color: T.Color }[] = [];

  add(pos: T.Vector3, yaw: number, w: number, h: number, l: number, tint: number, tilt = 0) {
    const matrix = new T.Matrix4().makeRotationFromEuler(new T.Euler(0, yaw, tilt, 'YXZ'));
    matrix.scale(new T.Vector3(w, h, l)).setPosition(pos);
    this.pieces.push({ matrix, color: new T.Color(tint) });
  }

  attach(parent: T.Object3D, name: string) {
    const blocks = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), this.pieces.length);
    this.pieces.forEach(({ matrix, color }, i) => {
      blocks.setMatrixAt(i, matrix);
      blocks.setColorAt(i, color);
    });
    blocks.name = name;
    parent.add(blocks);
  }
}

// Soft additive flares sit at actual light sources and respect occlusion.
// This is a single depth-tested pass instead of a full-screen bloom chain.
export class Flares {
  private pos: number[] = [];
  private colors: number[] = [];
  private sizes: number[] = [];
  add(p: T.Vector3, tint: number, size: number) {
    this.pos.push(p.x, p.y, p.z);
    const c = new T.Color(tint).convertLinearToSRGB();
    this.colors.push(c.r, c.g, c.b);
    this.sizes.push(size);
  }

  attach(scene: T.Scene) {
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('tone', new T.Float32BufferAttribute(this.colors, 3));
    geo.setAttribute('size', new T.Float32BufferAttribute(this.sizes, 1));
    const lights = new T.Points(geo, new T.ShaderMaterial({
      depthWrite: false, transparent: true, blending: T.AdditiveBlending,
      uniforms: { resolution: { value: new T.Vector2() } },
      vertexShader: `
        attribute vec3 tone;
        attribute float size;
        uniform vec2 resolution;
        varying vec3 tint;
        void main(){
          vec4 q=viewMatrix*vec4(position,1.);
          tint=tone*(1.-smoothstep(58.,190.,-q.z))*smoothstep(.15,2.4,-q.z);
          gl_Position=projectionMatrix*q;
          gl_PointSize=clamp(size*resolution.y/max(1.,-q.z),1.,165.);
        }`,
      fragmentShader: `
        varying vec3 tint;
        void main(){
          vec2 p=gl_PointCoord*2.-1.;
          float r=length(p);
          float aura=.32*exp(-r*4.)+.77*exp(-r*15.);
          float line=.41*exp(-abs(p.y)*66.-abs(p.x)*3.1);
          gl_FragColor=vec4(tint,(aura+line)*(1.-smoothstep(.73,1.,r)));
        }`,
    }));
    lights.onBeforeRender = (renderer) => {
      renderer.getDrawingBufferSize(lights.material.uniforms.resolution.value);
    };
    lights.name = 'Stadium lights';
    scene.add(lights);
  }
}

const towers = `
  varying vec3 local;
  varying vec3 shape;
  varying float seed;
  varying float depth;
  varying vec3 facing;
  uniform vec3 fogColor;
  uniform float fogDensity, night, dusk;
  float hash(vec2 p){
    vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
  }
  void main(){
    float fade=exp(-pow(depth*fogDensity*.82,2.));
    float axis=abs(facing.x);
    float side=abs(facing.y);
    float width=mix(shape.x,shape.z,axis);
    float u=mix(local.x,local.z,axis);
    float v=local.y;
    float corner=width*.5-abs(u);
    vec3 lamp=seed<.39?vec3(.12,.80,1.):(seed<.73?vec3(1.,.17,.64):vec3(.55,.4,1.));
    vec3 rgb=mix(vec3(.047,.044,.120),vec3(.128,.134,.265),v/shape.y);
    rgb+=vec3(.048,.045,.115)*axis+vec3(.04,.028,.07)*(1.-night);
    vec2 grid=vec2(u/(1.10+seed*.76),v/(2.74+seed*.58));
    vec2 q=abs(fract(grid)-.5);
    float aa=clamp(fwidth(grid.x)+fwidth(grid.y),.01,.65);
    float pane=(1.-smoothstep(.294-aa*.45,.35+aa*.45,q.x))*(1.-smoothstep(.22-aa*.45,.27+aa*.45,q.y));
    float room=hash(floor(grid)+vec2(seed*376.,axis*128.));
    float level=hash(vec2(floor(grid.y),seed*15.));
    vec3 window=mix(lamp,vec3(.77,.82,1.),room);
    if(seed>.78) window=mix(vec3(1.,.65,.31),vec3(1.,.9,.76),room);
    float lit=smoothstep(.68,.92,room+level*.19);
    float slab=step(.45,fract(v*.080+seed));
    rgb+=window*pane*(.048+lit*(.35+.36*level))*(.62+.38*slab);
    rgb+=vec3(.12,.16,.27)*step(.97,fract(v*.33));
    float rim=abs(v-shape.y+1.35);
    float rib=seed>.61 ? abs(mod(u+1.7,6.)-3.) : abs(corner-.44);
    rgb+=lamp*(.38*exp(-rib*2.5)+.51*(1.-smoothstep(.024,.14+aa,rib)));
    rgb+=lamp*(.38*exp(-rim*.54)+.68*(1.-smoothstep(.08,.41+aa,rim)));
    float bands=abs(mod(v+seed*31.,24.)-12.);
    rgb+=lamp*(.22*exp(-bands)+.63*(1.-smoothstep(.09,.25+aa,bands)))*step(.34,seed);
    rgb=mix(rgb,vec3(.11,.105,.23),side);
    gl_FragColor=vec4(mix(fogColor,rgb,fade),1.);
  }`;

// A separate envelope around every road keeps the tower footprints out of
// the racing line. The façade shader draws the window grids per building,
// so a skyline of hundreds of towers still occupies a single draw call.
type Landmarks = { spire?: T.Mesh; arena?: Arena; beacon?: T.Mesh; aurora?: T.Mesh };
export function addCity(scene: T.Scene, decks: Decks, blocks: Blocks, lights: Flares,
  road: T.Mesh<T.BufferGeometry, T.ShaderMaterial>, { spire, arena, beacon, aurora }: Landmarks) {
  const random = rng(7412), base = -22;
  const { min, max } = decks.bounds;
  // Protect the landmark itself. The blocks between the ramp and the C
  // return can interrupt the view of the spire as the rider moves past.
  const sites: T.Box3[] = [];
  if (spire) sites.push(new T.Box3().setFromObject(spire).expandByScalar(2));
  sites.push(new T.Box3().setFromCenterAndSize(new T.Vector3(spiral.x, 0, spiral.z),
    new T.Vector3(spiral.radius * 2, 65, spiral.radius * 2)));
  // Leave an open channel beside the drawbridge and its four lifting towers.
  const crossing = position(decks.roads.main, NEON_BRIDGE.entry + NEON_BRIDGE.span);
  sites.push(new T.Box3().setFromCenterAndSize(crossing.add(new T.Vector3(0, 0, 26)),
    new T.Vector3(NEON_BRIDGE.span * 4, 40, 68)));
  if (beacon) sites.push(new T.Box3().setFromObject(beacon).expandByScalar(2));
  if (aurora) {
    sites.push(new T.Box3().setFromObject(aurora).expandByScalar(2));
    // Follow the outer wall so buildings can still occupy the inside of the hairpin.
    for (let m = 140; m <= 248; m += 6) {
      const centre = position(decks.roads.main, m, neonWidth('main', m) + 4);
      sites.push(new T.Box3().setFromCenterAndSize(centre, new T.Vector3(10, 30, 10)));
    }
  }
  if (arena) {
    for (const mesh of [arena.stands, arena.towers]) sites.push(new T.Box3().setFromObject(mesh).expandByScalar(2));
  }
  const structures: T.Matrix4[] = [], styles: number[] = [];
  function tower(x: number, z: number, w: number, h: number, l: number, style: number) {
    structures.push(new T.Matrix4().makeScale(w, h, l).setPosition(x, base + h * .5, z));
    styles.push(w, h, l, style);
  }
  for (let x = min.x - 240; x < max.x + 240; x += 31) {
    for (let z = min.z - 240; z < max.z + 240; z += 31) {
      if (random.next() < .19) continue;
      const w = random.range(12, 25), l = random.range(12, 26);
      const p = new T.Vector3(x + random.range(-2, 2), 0, z + random.range(-2, 2));
      if (!decks.clear(p, Math.hypot(w, l) * .5 + 3)) continue;
      const h = random.range(39, 74) + random.next() ** 2 * 123;
      const style = random.next();
      // Consume the same seed sequence outside the model footprint.
      const stepped = random.next() < .57;
      const mast = stepped && h < 88 && random.next() < .63;
      if (sites.some(box => p.x+w/2 > box.min.x && p.x-w/2 < box.max.x &&
        p.z+l/2 > box.min.z && p.z-l/2 < box.max.z)) continue;
      tower(p.x, p.z, w, h, l, style);
      if (stepped) {
        tower(p.x, p.z, w*.72, h+8, l*.75, style);
        if (mast) {
          blocks.add(p.setY(base+h+13), 0, .25, 11, .25, 0x383b7e);
          lights.add(p.setY(base+h+18.6), 0xff2467, 3.3);
        }
      }
    }
  }
  const geo = new T.BoxGeometry();
  geo.setAttribute('style', new T.InstancedBufferAttribute(new Float32Array(styles), 4));
  const skyline = new T.InstancedMesh(geo, new T.ShaderMaterial({
    uniforms: road.material.uniforms,
    vertexShader: `
      attribute vec4 style;
      varying vec3 local;
      varying vec3 shape;
      varying float seed, depth;
      varying vec3 facing;
      void main(){
        vec4 world=instanceMatrix*vec4(position,1.);
        shape=style.xyz;
        seed=style.w;
        local=(position+vec3(0.,.5,0.))*shape;
        facing=normal;
        depth=length(cameraPosition-world.xyz);
        gl_Position=projectionMatrix*viewMatrix*world;
      }`,
    fragmentShader: towers,
  }), structures.length);
  structures.forEach((matrix, i) => skyline.setMatrixAt(i, matrix));
  skyline.name = 'Night skyline';
  scene.add(skyline);
  const floor = new T.Mesh(new T.PlaneGeometry(max.x-min.x+1300, max.z-min.z+1300), new T.MeshBasicMaterial({ color: 0x111332 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set((max.x + min.x) / 2, base, (max.z + min.z) / 2);
  scene.add(floor);

  // The mirror camera travels under the deck, straight through the piers.
  // Hide them with the tarmac during reflection, keeping streetlights visible.
  const supports = new Blocks();
  for (const path of decks.paths) {
    const c = decks.roads[path];
    for (let m = 13; m < c.finishS - c.startS; m += 30) {
      const gap = c.def.deckGap;
      if (gap && m > gap.lip && m < gap.landing) continue;
      // The upper span bridges the lower lane between two dedicated piers.
      if (path === 'main' && Math.abs(m - spiral.upper) < 27) continue;
      // These three piers have split steel replacements in L3 viaduct.
      if (spire && ((path === 'jump' && (m === 43 || m === 73)) || (path === 'high' && m === 133))) continue;
      if (path === 'main' && m >= NEON_BRIDGE.entry - 4 && m <= NEON_BRIDGE.end + 4) continue;
      if (beacon && path === 'main' && m >= 553 && m <= 763) continue;
      if (aurora && path === 'main' && ((m >= 2482 && m <= 2638) || (m >= 2734 && m <= 2838))) continue;
      const p = position(c, m), top = p.y;
      if (!decks.clear(p, 5, path, -Infinity, p.y + 1)) continue;
      const yaw = c.yawAt(c.startS + m);
      // Keep the shaft vertical and seat the cap against the tilted slab.
      const tilt = Math.atan(c.def.crossfall?.(m) ?? 0);
      supports.add(p.setY((base+top)/2-.55), yaw, 2.7, top-base-1.1, 2.8, 0x202346);
      supports.add(p.setY(top-1.38), yaw, 8.8, 1.23, 3, 0x32365c, tilt);
      supports.add(p.setY(top-2.14), yaw, 7.3, .13, 3.12, 0x58caff, tilt);
    }
  }
  supports.attach(road, 'Viaduct supports');
}
