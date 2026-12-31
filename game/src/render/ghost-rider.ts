import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WHEELBASE } from '../sim/bike';
import type { RiderKit } from './rider-v6';
import type { Motorcycle } from '../data/motorcycle';

type Point = [number, number, number];
const axle = WHEELBASE / 2;
const rubber = 0x072841,
  navy = 0x074675,
  blue = 0x0b84bc,
  teal = 0x19dbef,
  ice = 0xa5ffff;
const v = (p: Point) => new T.Vector3(...p);
const headlamp = 0xdaf3ff;
const finishChannels = new Map([
  [teal, 0],
  [ice, 1],
  [0xff486c, 2],
  [0xffc6d2, 2],
  [headlamp, 3],
]);
const teamPaint = new Map([
  [rubber, 0x13171c],
  [navy, 0x242932],
  [blue, 0x596571],
  [teal, 0xffd217],
  [ice, 0xf4f8fa],
  [0xff486c, 0xff190d],
  [0xffc6d2, 0xff3d18],
]);

/** The model faces -Z. All parts, even the rotating wheel assemblies, share one vertex buffer. */
class Model {
  private readonly parts: T.BufferGeometry[] = [];
  private pivot: Point = [0, 0, 0];
  indices = 0;

  constructor(private readonly palette?: Map<number, number>) {}

  // Positive hub.z is a wheel radius reciprocal. Negative values identify
  // the rider's joint groups so a fall can release the rider in one draw.
  // On a limb hub.x selects the next joint, from shoulder/hip outwards.
  part(name: 'frame' | 'body' | 'arms' | 'legs', joint = 0) {
    this.pivot = [joint, 0, { frame: 0, body: -1, arms: -2, legs: -3 }[name]];
  }

  private add(g: T.BufferGeometry, paint: number, p: Point, angle: Point = [0, 0, 0]) {
    g.rotateX(angle[0])
      .rotateY(angle[1])
      .rotateZ(angle[2])
      .translate(...p);
    const count = g.getAttribute('position').count,
      tint = new T.Color(this.palette?.get(paint) ?? paint);
    const color = new T.BufferAttribute(new Float32Array(count * 3), 3);
    const hub = new T.BufferAttribute(new Float32Array(count * 3), 3);
    for (let i = 0; i < count; i++) {
      color.setXYZ(i, tint.r, tint.g, tint.b);
      hub.setXYZ(i, ...this.pivot);
    }
    g.setAttribute('color', color);
    g.setAttribute('hub', hub);
    if (this.palette) {
      // Each solid part has one finish. The shader can recolour all the
      // panels at once without changing the number, tyres or lamp emission.
      const mask = new Uint8Array(count * 4);
      const channel = finishChannels.get(paint);
      if (channel !== undefined) for (let i = channel; i < mask.length; i += 4) mask[i] = 1;
      g.setAttribute('finishMask', new T.BufferAttribute(mask, 4));
    }
    g.deleteAttribute('uv');
    this.parts.push(g);
    this.indices += g.index!.count;
  }

  box(color: number, p: Point, size: Point, angle?: Point) {
    this.add(new T.BoxGeometry(...size), color, p, angle);
  }

  shell(color: number, p: Point, radii: Point, angle?: Point) {
    this.add(new T.SphereGeometry(1, 12, 8).scale(...radii), color, p, angle);
  }

  tube(color: number, start: Point, end: Point, ra: number, rb = ra, sides = 8) {
    const axis = v(end).sub(v(start));
    const geo = new T.CylinderGeometry(rb, ra, axis.length(), sides);
    geo.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), axis.normalize()));
    this.add(geo, color, v(start).lerp(v(end), 0.5).toArray());
  }

  wheel(z: number, r: number, width: number) {
    this.pivot = [r, z, 1 / r];
    const ring = (color: number, x: number, radius: number, thickness: number) =>
      this.add(new T.TorusGeometry(radius, thickness, 8, 28), color, [x, r, z], [0, Math.PI / 2, 0]);
    ring(rubber, 0, r - width - 0.012, width);
    ring(blue, 0, r - 2 * width - 0.013, 0.015);
    for (const side of [-1, 1]) {
      ring(teal, side * width * 0.82, r - width * 1.48, 0.006);
      for (let i = 0; i < 12; i++) {
        const theta = (Math.PI / 6) * i + side * 0.11;
        const spoke = r - width * 2 - 0.014;
        this.tube(
          blue,
          [side * 0.055, r, z],
          [0, r + Math.cos(theta) * spoke, z + Math.sin(theta) * spoke],
          0.0035,
          0.0035,
          4,
        );
      }
    }
    // Three staggered rows of lugs give the rear tyre a readable off-road silhouette.
    for (let i = 0; i < 24; i++) {
      for (const side of [-1, 0, 1]) {
        const theta = (i * Math.PI) / 12 + Math.abs(side) * 0.13;
        const radius = r - (side ? 0.029 : 0.012);
        this.box(
          side ? navy : rubber,
          [side * width * 0.68, r + radius * Math.cos(theta), z + radius * Math.sin(theta)],
          [width * 0.7, 0.023, 0.045],
          [theta, 0, 0],
        );
      }
    }
    this.tube(navy, [-0.086, r, z], [0.086, r, z], 0.048);
    this.tube(blue, [-0.072, r, z], [-0.062, r, z], 0.109, 0.109, 16);
    this.pivot = [0, 0, 0];
  }

  build() {
    const geo = mergeGeometries(this.parts);
    for (const part of this.parts) part.dispose();
    geo.computeBoundingSphere();
    return geo;
  }
}

function motorbike(m: Model) {
  m.wheel(-axle, 0.352, 0.054);
  m.wheel(axle, 0.342, 0.071);

  // Bash plate, engine cases, fuel tank and the long rising saddle.
  m.box(rubber, [0, 0.345, -0.08], [0.25, 0.09, 0.41]);
  m.tube(navy, [-0.155, 0.473, -0.025], [0.155, 0.473, -0.025], 0.132, 0.132, 12);
  m.box(blue, [0, 0.61, -0.195], [0.195, 0.213, 0.194], [0.29, 0, 0]);
  m.shell(blue, [0, 0.768, -0.209], [0.165, 0.15, 0.27]);
  m.shell(rubber, [0, 0.84, 0.135], [0.13, 0.068, 0.43], [-0.096, 0, 0]);
  for (const side of [-1, 1]) {
    // Fork legs, swing arm, subframe, and radiator shrouds.
    const x = side * 0.103;
    m.tube(blue, [x, 0.323, -0.752], [x, 0.96, -0.413], 0.032);
    m.tube(ice, [x, 0.524, -0.645], [x, 0.74, -0.53], 0.034);
    m.tube(teal, [x, 0.38, -0.723], [x, 0.51, -0.655], 0.039);
    m.tube(navy, [x, 0.439, 0.104], [x, 0.342, axle], 0.055, 0.027);
    m.tube(teal, [x, 0.417, 0.103], [x, 0.341, axle], 0.018, 0.009);
    m.tube(blue, [x, 0.423, 0.11], [x, 0.817, 0.267], 0.031);
    m.tube(blue, [x, 0.581, 0.177], [x, 0.901, 0.57], 0.022);
    m.tube(teal, [x, 0.44, 0.11], [x, 0.86, -0.365], 0.027);
    m.shell(teal, [x, 0.734, -0.225], [0.062, 0.118, 0.24], [0.25, 0, 0]);
    m.shell(blue, [x, 0.796, 0.357], [0.051, 0.089, 0.238], [-0.35, 0, 0]);
    m.tube(navy, [x, 0.372, 0.085], [side * 0.264, 0.372, 0.085], 0.021);
    // Brake levers and wrap-around guards behind the grips.
    m.tube(navy, [0, 0.964, -0.42], [side * 0.34, 1.044, -0.334], 0.02);
    m.tube(rubber, [side * 0.292, 1.036, -0.34], [side * 0.454, 1.043, -0.322], 0.026);
    m.shell(teal, [side * 0.37, 1.053, -0.403], [0.131, 0.049, 0.055], [0, -side * 0.31, 0]);
  }
  m.box(navy, [0, 0.945, -0.567], [0.209, 0.274, 0.06], [-0.37, 0, 0]);
  m.shell(teal, [0, 0.81, -0.81], [0.101, 0.041, 0.322], [0.078, 0, 0]);
  m.shell(navy, [0, 0.864, 0.577], [0.124, 0.056, 0.33], [-0.22, 0, 0]);
  m.shell(teal, [0, 0.924, 0.625], [0.125, 0.034, 0.317], [-0.174, 0, 0]);
  // Rear LED and a raised right-side exhaust with a recessed outlet.
  m.box(rubber, [0, 0.888, 0.846], [0.169, 0.086, 0.082], [-0.25, 0, 0]);
  m.box(0xff486c, [0, 0.903, 0.897], [0.155, 0.044, 0.015], [-0.25, 0, 0]);
  m.box(0xffc6d2, [0, 0.91, 0.907], [0.123, 0.011, 0.008], [-0.25, 0, 0]);
  m.tube(navy, [0.12, 0.492, 0.057], [0.164, 0.737, 0.39], 0.027);
  m.tube(blue, [0.164, 0.737, 0.39], [0.164, 0.838, 0.761], 0.048, 0.057, 12);
  m.tube(ice, [0.164, 0.838, 0.761], [0.164, 0.846, 0.781], 0.058, 0.05, 12);
  m.tube(rubber, [0.164, 0.846, 0.781], [0.164, 0.847, 0.784], 0.039, 0.039, 12);
}

// Top, upper right, lower right, bottom, lower left, upper left and middle.
const digits = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgcde', 'abc', 'abcdefg', 'abcdfg'];

function rider(m: Model, number = 1) {
  // Knees gripping the tank, forearms angled to meet the bars, toes on the pegs.
  m.part('body');
  m.shell(navy, [0, 1.004, 0.12], [0.186, 0.124, 0.142]);
  m.tube(navy, [0, 1.024, 0.113], [0, 1.365, -0.056], 0.132, 0.192, 12);
  m.tube(rubber, [0, 1.063, 0.094], [0, 1.129, 0.061], 0.166, 0.174, 12);
  m.tube(teal, [0, 1.089, 0.085], [0, 1.106, 0.075], 0.174, 0.176, 12);
  for (const side of [-1, 1]) {
    m.part('legs');
    const hip: Point = [side * 0.111, 1.009, 0.107];
    const knee: Point = [side * 0.193, 0.772, -0.181];
    const heel: Point = [side * 0.205, 0.44, 0.091];
    m.tube(navy, hip, knee, 0.11, 0.081, 10);
    m.shell(blue, knee, [0.088, 0.105, 0.096]);
    m.part('legs', 1);
    m.tube(rubber, knee, heel, 0.082, 0.056);
    m.tube(blue, [side * 0.197, 0.69, -0.11], heel, 0.09, 0.064);
    m.tube(teal, [side * 0.197, 0.664, -0.086], [side * 0.197, 0.63, -0.063], 0.093, 0.09);
    m.part('legs', 2);
    m.shell(navy, [side * 0.205, 0.437, 0.023], [0.066, 0.065, 0.146], [-0.09, 0, 0]);
    m.box(rubber, [side * 0.205, 0.39, 0.017], [0.108, 0.025, 0.247]);
    m.box(ice, [side * 0.205, 0.436, 0.157], [0.078, 0.036, 0.018]);
    m.part('arms');
    const shoulder: Point = [side * 0.184, 1.365, -0.062];
    const elbow: Point = [side * 0.339, 1.24, 0.032];
    const wrist: Point = [side * 0.369, 1.056, -0.327];
    m.tube(blue, shoulder, elbow, 0.089, 0.064);
    m.shell(teal, shoulder, [0.101, 0.083, 0.116]);
    m.shell(rubber, elbow, [0.074, 0.078, 0.075]);
    m.part('arms', 1);
    m.tube(navy, elbow, wrist, 0.068, 0.043);
    m.tube(blue, [side * 0.346, 1.207, -0.033], [side * 0.356, 1.129, -0.183], 0.07, 0.055);
    m.shell(rubber, wrist, [0.063, 0.055, 0.069]);
    m.tube(ice, [side * 0.364, 1.092, -0.261], [side * 0.364, 1.081, -0.281], 0.049);
  }
  backNumber(m, number);
  // The neck brace stays on the rider after releasing the helmet.
  m.tube(rubber, [0, 1.389, -0.078], [0, 1.54, -0.159], 0.09);
  m.shell(blue, [0, 1.439, -0.083], [0.188, 0.051, 0.171]);
  m.part('frame');
}

// A sloping back protector with a luminous race number, visible from behind.
function backNumber(m: Model, number: number) {
  m.part('body');
  const back = (color: number, x: number, y: number, z: number, w: number, h: number, depth: number) =>
    m.box(color, [x, 1.282 + y, 0.199 - 0.435 * y + z], [w, h, depth], [-0.41, 0, 0]);
  back(blue, 0, 0, -0.054, 0.31, 0.302, 0.087);
  back(rubber, 0, 0, 0, 0.253, 0.228, 0.034);
  back(teal, 0, 0.112, 0, 0.268, 0.021, 0.035);
  const digit = (n: number, x: number) => {
    if (n === 1) {
      back(ice, x + 0.008, 0, 0.024, 0.029, 0.163, 0.008);
      back(ice, x - 0.011, 0.061, 0.024, 0.042, 0.025, 0.008);
      return;
    }
    const strokes = digits[n];
    const horizontal = (id: string, y: number) => {
      if (strokes.includes(id)) back(ice, x, y, 0.024, 0.098, 0.024, 0.008);
    };
    const vertical = (id: string, side: number, half: number) => {
      if (strokes.includes(id)) back(ice, x + side * 0.037, half * 0.034, 0.024, 0.024, 0.075, 0.008);
    };
    horizontal('a', 0.068);
    horizontal('g', 0);
    horizontal('d', -0.068);
    vertical('b', 1, 1);
    vertical('c', 1, -1);
    vertical('e', -1, -1);
    vertical('f', -1, 1);
  };
  const bib = Number.isInteger(number) && number >= 0 && number < 100 ? number : 1;
  digit(Math.floor(bib / 10), -0.056);
  digit(bib % 10, 0.056);
}

function helmet(m: Model, detailed = true) {
  m.part('body');
  m.shell(teal, [0, 1.622, -0.172], [0.152, 0.168, 0.183]);
  m.shell(navy, [0, 1.639, -0.17], [0.128, 0.156, 0.19]);
  m.shell(ice, [0, 1.639, -0.17], [0.044, 0.16, 0.194]);
  m.shell(rubber, [0, 1.618, -0.17], [0.156, 0.052, 0.207]);
  m.shell(blue, [0, 1.616, -0.287], [0.154, 0.063, 0.115]);
  m.shell(navy, [0, 1.521, -0.26], [0.137, 0.071, 0.159], [-0.115, 0, 0]);
  m.shell(teal, [0, 1.715, -0.307], [0.17, 0.022, 0.176], [0.12, 0, 0]);
  m.box(ice, [0, 1.621, 0.035], [0.118, 0.021, 0.009]);
  if (detailed)
    for (const side of [-1, 1]) {
      m.shell(teal, [side * 0.079, 1.733, -0.087], [0.021, 0.035, 0.121], [-0.38, 0, 0]);
      m.shell(rubber, [side * 0.087, 1.69, -0.034], [0.031, 0.013, 0.013], [-0.13, side * 0.55, 0]);
      m.box(ice, [side * 0.119, 1.62, -0.033], [0.042, 0.028, 0.014], [0, side * 0.78, 0]);
    }
}

export function helmetGeometry() {
  const m = new Model(teamPaint);
  helmet(m);
  return m.build().translate(0, -1.622, 0.2);
}

function bareHead(m: Model) {
  const skin = 0xe9a377,
    hair = 0x34242a;
  m.part('body');
  m.shell(skin, [0, 1.596, -0.176], [0.101, 0.131, 0.115]);
  m.shell(skin, [0, 1.549, -0.215], [0.081, 0.069, 0.077]);
  m.shell(hair, [0, 1.648, -0.156], [0.113, 0.104, 0.126], [0.23, 0, 0]);
  m.shell(hair, [0, 1.597, -0.111], [0.097, 0.083, 0.084]);
  // Swept locks break up the silhouette seen from behind the bike.
  for (let i = -2; i <= 2; i++) {
    const y = 1.728 - 0.013 * i * i;
    m.shell(i % 2 ? 0x513431 : 0x412b2b, [0.036 * i, y, -0.128], [0.039, 0.036, 0.114], [-0.21, 0.16, 0]);
  }
  for (const side of [-1, 1]) {
    m.shell(skin, [side * 0.099, 1.592, -0.166], [0.016, 0.03, 0.018]);
    m.box(hair, [side * 0.041, 1.604, -0.279], [0.031, 0.01, 0.009], [0, -side * 0.41, 0]);
  }
  m.part('frame');
}

function dirtBikeDetails(m: Model, includeGear: boolean) {
  // Inset lens facing the road, just ahead of the front number board.
  m.box(rubber, [0, 0.977, -0.594], [0.188, 0.105, 0.039], [-0.37, 0, 0]);
  m.box(headlamp, [0, 0.97, -0.615], [0.151, 0.068, 0.012], [-0.37, 0, 0]);
  const steel = 0xb0b9c0;
  for (const side of [-1, 1]) {
    if (includeGear) {
      m.part('arms');
      m.tube(teal, [side * 0.207, 1.356, -0.048], [side * 0.259, 1.313, -0.019], 0.092, 0.083);
      m.tube(ice, [side * 0.271, 1.297, -0.011], [side * 0.29, 1.281, 0.002], 0.077, 0.078);
      m.part('arms', 1);
      m.tube(ice, [side * 0.34, 1.209, -0.035], [side * 0.35, 1.143, -0.164], 0.071, 0.064);
      m.tube(teal, [side * 0.364, 1.09, -0.256], [side * 0.367, 1.073, -0.29], 0.054, 0.05);
      m.part('body');
      m.shell(rubber, [side * 0.142, 1.269, 0.119], [0.045, 0.139, 0.073], [-0.418, 0, 0]);
      m.box(teal, [side * 0.14, 1.293, 0.187], [0.021, 0.226, 0.016], [-0.41, 0, 0]);
      m.part('legs', 1);
      m.tube(ice, [side * 0.199, 0.574, -0.018], [side * 0.204, 0.479, 0.066], 0.082, 0.067);
      m.box(teal, [side * 0.204, 0.504, 0.124], [0.104, 0.024, 0.026], [0.64, 0, 0]);
    }
    m.part('frame');
    m.box(steel, [side * 0.204, 0.373, 0.091], [0.131, 0.016, 0.072]);
    m.box(rubber, [side * 0.073, 0.968, 0.711], [0.021, 0.008, 0.164], [-0.175, side * 0.16, 0]);
    m.box(ice, [side * 0.081, 0.978, 0.757], [0.012, 0.006, 0.067], [-0.175, side * 0.16, 0]);
    m.tube(steel, [side * 0.086, 0.342, axle], [side * 0.126, 0.342, axle], 0.023, 0.023, 6);
  }
  m.tube(rubber, [0.164, 0.795, 0.568], [0.164, 0.803, 0.599], 0.056, 0.056, 12);
  m.tube(steel, [0.164, 0.811, 0.66], [0.164, 0.814, 0.671], 0.056, 0.056, 12);
  for (const dy of [-0.07, 0.07]) {
    m.tube(steel, [-0.099, 0.342 + dy, axle], [-0.103, 0.439 + dy, 0.11], 0.008);
  }
  m.box(rubber, [0, 0.82, 0.851], [0.121, 0.066, 0.014], [0.17, 0, 0]);
  m.box(ice, [0, 0.82, 0.86], [0.113, 0.055, 0.01], [0.17, 0, 0]);
}

// Place the two heads at opposite ends of one index buffer so throwing
// the helmet changes only the draw range.
function assemble(number: number, kit?: RiderKit, motorcycle?: Motorcycle) {
  const m = new Model(teamPaint);
  if (kit) {
    const badge = new Model(teamPaint);
    backNumber(badge, number);
    const bib = badge.build().translate(0, -1.282, -.199).scale(.87, .86, .86).translate(0, 1.26, .165);
    if (motorcycle === 'v6') return kit.assemble(bib);
    motorbike(m);
    dirtBikeDetails(m, false);
    return kit.assemble(bib, m.build());
  }
  bareHead(m);
  const headCount = m.indices;
  motorbike(m);
  rider(m, number);
  dirtBikeDetails(m, true);
  const bareEnd = m.indices;
  helmet(m);
  return { geometry: m.build(), headCount, helmetCount: m.indices - bareEnd };
}

export function playerGeometry(number = 1, kit?: RiderKit, motorcycle?: Motorcycle) {
  const { geometry, headCount, helmetCount } = assemble(number, kit, motorcycle);
  const count = geometry.index!.count;
  function setHelmet(on: boolean) {
    geometry.setDrawRange(on ? headCount : 0, count - (on ? headCount : helmetCount));
  }
  setHelmet(true);
  return { geometry, setHelmet, headCount };
}

const vertexShader = `
  invariant gl_Position;
  attribute vec3 hub;
  uniform float travel;
  varying vec3 tint, facing, eye;
  varying float height;
  void main() {
    vec3 p = position, n = normal;
    if (hub.z > 0.) {
      float a = -travel * hub.z;
      mat2 spin = mat2(cos(a),sin(a),-sin(a),cos(a));
      p.yz = hub.xy + spin * (p.yz - hub.xy);
      n.yz = spin * n.yz;
    }
    height = p.y;
    tint = color;
    facing = normalMatrix * n;
    vec4 mv = modelViewMatrix * vec4(p,1.);
    eye = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

const fragmentShader = `
  uniform float visibility;
  varying vec3 tint, facing, eye;
  varying float height;
  void main() {
    vec3 n = normalize(facing);
    float rim = pow(1. - clamp(dot(n,normalize(eye)),0.,1.),2.);
    float light = .7 + .4 * dot(n,normalize(vec3(-.35,.8,.25)));
    float luminous = max(tint.g,tint.r);
    vec3 lit = tint * mix(light,1.2,luminous);
    vec3 col = mix(lit,vec3(.18,1.,1.),rim * .86);
    float lines = height * 38.;
    float pulse = sin(lines * 6.283185) * (1. - smoothstep(.12,.48,fwidth(lines)));
    float alpha = min(.87,.52 + .31*luminous + .25*rim + .051*pulse);
    gl_FragColor = vec4(col,visibility * alpha);
    #include <colorspace_fragment>
  }`;

export class GhostRider {
  private readonly root = new T.Group();
  private readonly uniforms = { travel: { value: 0 }, visibility: { value: 0 } };
  private readonly depth: T.Mesh;
  private readonly surface: T.Mesh;

  constructor(scene: T.Scene, skin?: ReturnType<typeof playerGeometry>) {
    // Keep just the nearest surface of the ghost. The road has already been drawn,
    // so overlapping translucent wheels, limbs and armour never turn opaque.
    const paint = new T.ShaderMaterial({
      vertexShader,
      fragmentShader,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      depthFunc: T.EqualDepth,
      uniforms: this.uniforms,
    });
    const mask = new T.ShaderMaterial({
      vertexShader,
      fragmentShader: 'void main() { gl_FragColor=vec4(0.); }',
      vertexColors: true,
      transparent: true,
      depthWrite: true,
      colorWrite: false,
      uniforms: this.uniforms,
    });
    this.depth = new T.Mesh(new T.BufferGeometry(), mask);
    this.surface = new T.Mesh(this.depth.geometry, paint);
    if (skin) this.setSkin(skin);
    else {
      const model = new Model();
      motorbike(model);
      rider(model);
      helmet(model, false);
      this.depth.geometry = this.surface.geometry = model.build();
    }
    this.depth.renderOrder = 10;
    this.surface.renderOrder = 11;
    this.root.name = 'Personal best rider';
    this.root.add(this.depth, this.surface);
    this.root.visible = false;
    scene.add(this.root);
  }

  // Share the player's static buffers but keep an independent, helmet-on
  // draw range. A local throw must never change the personal-best replay.
  setSkin({ geometry, headCount }: ReturnType<typeof playerGeometry>) {
    const g = new T.BufferGeometry().setIndex(geometry.index);
    g.setAttribute('position', geometry.getAttribute('tucked') ?? geometry.getAttribute('position'));
    g.setAttribute('normal', geometry.getAttribute('tuckNormal') ?? geometry.getAttribute('normal'));
    g.setAttribute('hub', geometry.getAttribute('hub'));
    const mask = geometry.getAttribute('finishMask'), tint = geometry.getAttribute('color').clone();
    for (let i = 0; i < tint.count; i++) {
      const value = Math.min(1, .15 + tint.getY(i) + .75 * mask.getX(i));
      tint.setXYZ(i, .08 * value, .84 * value, Math.min(1, .09 + value));
    }
    g.setAttribute('color', tint);
    g.setDrawRange(headCount, geometry.index!.count - headCount);
    this.depth.geometry.dispose();
    this.depth.geometry = this.surface.geometry = g;
  }

  show(x: number, y: number, z: number, yaw: number, roll: number, pitch: number, opacity: number) {
    if (!(opacity > 0)) return this.hide();
    const p = this.root.position;
    if (this.root.visible) {
      const step = Math.hypot(x - p.x, y - p.y, z - p.z);
      if (step < 5) this.uniforms.travel.value += step;
    }
    this.uniforms.visibility.value = Math.min(1, opacity);
    p.set(x, y, z);
    this.root.rotation.set(pitch, yaw, -roll, 'YXZ');
    this.root.visible = true;
  }

  hide() {
    this.root.visible = false;
  }
}
