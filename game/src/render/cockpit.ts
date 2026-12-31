import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Motorcycle } from '../data/motorcycle';
import { PAINTS } from '../data/paint';
import { celLighting } from './cel';

interface Readings {
  speed: number;
  gear: number;
  rpm: number;
  steer: number;
  roll: number;
  brake: number;
  dive: number;
  drive: number;
  slide: number;
  contact: number;
  wet: boolean;
  calm: boolean;
  action: T.Vector3;
  time: number;
}

type P = [number, number, number];
const v = (p: P) => new T.Vector3(...p);
function mat(color: number, specular = 0x484e52, shininess = 34) {
  const paint = new T.MeshPhongMaterial({ color, specular, shininess });
  paint.onBeforeCompile = (shader) => {
    shader.fragmentShader = celLighting(shader.fragmentShader);
  };
  return paint;
}
const daytime = new T.Color(0xfff4d6);
const sunset = new T.Color(0xffac68);
const moonlight = new T.Color(0x95b6ef);
const white = new T.Color(0xffffff);

/** Fixed parts are batched by finish, including the bolts, knuckles, and hose clips. */
class Parts {
  private meshes = new Map<T.Material, T.BufferGeometry[]>();
  add(m: T.Material, geometry: T.BufferGeometry, p: P = [0, 0, 0], r: P = [0, 0, 0]) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    g.deleteAttribute('uv');
    g.rotateX(r[0])
      .rotateY(r[1])
      .rotateZ(r[2])
      .translate(...p);
    if (!this.meshes.has(m)) this.meshes.set(m, []);
    this.meshes.get(m)!.push(g);
  }
  box(m: T.Material, p: P, size: P, radius = 0.01, r?: P) {
    this.add(m, new RoundedBoxGeometry(...size, 1, radius), p, r);
  }
  capsule(m: T.Material, p: P, size: P, r?: P) {
    this.add(m, new T.SphereGeometry(1, 12, 9).scale(...size), p, r);
  }
  strut(m: T.Material, a: P, b: P, r0: number, r1 = r0, sides = 18) {
    const vec = v(b).sub(v(a));
    const g = new T.CylinderGeometry(r1, r0, vec.length(), sides);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), vec.normalize()));
    this.add(m, g, v(a).lerp(v(b), 0.5).toArray());
  }
  hose(m: T.Material, radius: number, points: P[]) {
    const path = new T.CatmullRomCurve3(points.map(v));
    this.add(m, new T.TubeGeometry(path, Math.max(7, points.length * 4), radius, 8));
  }
  plate(m: T.Material, points: [number, number][], z: number, depth: number, bevel = 0.003) {
    const shape = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
    this.add(
      m,
      new T.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: bevel > 0,
        bevelSegments: 2,
        bevelSize: bevel,
        bevelThickness: bevel,
      }),
      [0, 0, z],
    );
  }
  build() {
    const group = new T.Group();
    for (const [m, pieces] of this.meshes) {
      group.add(new T.Mesh(mergeGeometries(pieces), m));
      for (const p of pieces) p.dispose();
    }
    this.meshes.clear();
    return group;
  }
}

// The helmet view uses an independent lens. Fit the N6 screen and C6 mirror
// profiles to that lens, keeping the same hand and live instrument positions.
function sportCockpit(paint: T.Material, stripe: T.Material) {
  const kit = new Parts();
  const black = mat(0x111620, 0x484f57, 55), steel = mat(0x586572, 0x9fabb2, 46);
  const gold = mat(0xc08a48, 0xf4cc95), glass = mat(0x668495, 0xa8bbca, 64);
  const glint = mat(0xaac7d6);
  const smoked = new T.MeshPhongMaterial({
    color: 0x26323e, transparent: true, opacity: .28, specular: 0x849cab, shininess: 62, depthWrite: false,
  });
  const screen = new T.PlaneGeometry(2, 1, 24, 5);
  const point = (u: number, t: number): P => [
    u * (.60 - .068 * t), .04 + .53 * t + (.18 - .296 * t) * u * u, -.81 + .57 * t + (.16 - .05 * t) * u * u,
  ];
  const pos = screen.getAttribute('position');
  for (let i = 0; i < pos.count; i++) pos.setXYZ(i, ...point(pos.getX(i), pos.getY(i) + .5));
  screen.computeVertexNormals();
  kit.add(smoked, screen);
  kit.hose(steel, .006, Array.from({ length: 13 }, (_, i) => point(i / 6 - 1, 1)));
  kit.plate(black, [[-.48, .08], [-.29, .05], [0, -.01], [.29, .05], [.48, .08],
    [.43, -.13], [0, -.19], [-.43, -.13]], .045, .108, .008);
  kit.strut(steel, [0, -.065, .15], [0, -.065, .18], .065, .061, 6);
  kit.strut(black, [0, -.065, .18], [0, -.065, .19], .041);
  for (const side of [-1, 1]) {
    const panel = (m: T.Material, profile: [number, number][], z: number, depth = .01, bevel = .003) =>
      kit.plate(m, profile.map(([x, y]) => [x * side, y]), z, depth, bevel);
    // Painted blades on the inside of the fairing. The folded edge follows
    // the screen up to its two mounting points.
    kit.strut(black, point(side, 0), point(side, 1), .029, .017);
    panel(black, [[.21, -.3], [.22, .12], [.55, .45], [.71, .35], [.86, -.27]], -.27, .1, .012);
    panel(paint, [[.29, .13], [.549, .436], [.69, .35], [.595, .356], [.38, .13]], -.153);
    panel(stripe, [[.35, .20], [.55, .428], [.613, .388], [.55, .4]], -.14, .004, 0);
    panel(steel, [[.41, .122], [.583, .32], [.644, .316], [.51, .129]], -.15);
    // Swept mirror stalk and bevelled anti-glare lens.
    kit.strut(black, [.62 * side, .28, -.22], [.948 * side, .409, -.375], .041, .025);
    const lens: [number, number][] = [[.904, .407], [.98, .521], [1.04, .542], [1.27, .552],
      [1.308, .527], [1.191, .349], [1.016, .319], [.945, .334]];
    panel(black, lens, -.45, .074, .03);
    panel(steel, lens, -.349, .014, .009);
    panel(glass, lens, -.326, .008, .001);
    panel(glint, [[.977, .492], [1.014, .519], [1.24, .537], [1.07, .507]], -.316, .002, 0);
    // Short clip-ons clamped separately to the fork tops.
    const x = side * .397;
    kit.strut(steel, [x, .035, .088], [.734 * side, .148, .211], .052, .038);
    kit.strut(black, [x, .024, -.17], [x, .024, .175], .105);
    kit.strut(gold, [x, .024, .175], [x, .024, .19], .079, .074);
    kit.strut(steel, [x, .024, .19], [x, .024, .206], .046, .046, 6);
    kit.box(black, [x, .024, .207], [.057, .009, .005], .002, [0, 0, side * .38]);
  }
  return kit.build();
}

class Dash {
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private texture: T.CanvasTexture;
  readonly mesh: T.Mesh;
  private previous = '';
  constructor() {
    this.canvas.width = 512;
    this.canvas.height = 206;
    this.texture = new T.CanvasTexture(this.canvas);
    this.texture.colorSpace = T.SRGBColorSpace;
    this.texture.minFilter = T.LinearFilter;
    this.texture.generateMipmaps = false;
    const m = new T.MeshBasicMaterial({ map: this.texture, toneMapped: false });
    this.mesh = new T.Mesh(new T.PlaneGeometry(0.45, 0.181), m);
    this.mesh.position.set(0, 0.184, 0.058);
  }
  update(s: Readings, sport: boolean) {
    const speed = Math.round(Math.max(0, s.speed)),
      leds = Math.min(24, Math.round(s.rpm * 24));
    const state = s.slide > 0.38 ? 'SLIP' : s.brake > 0.1 ? 'BRK' : s.wet ? 'WET' : sport ? 'V6' : 'RR';
    const key = [speed, s.gear, leds, state].join('-');
    if (key === this.previous) return;
    this.previous = key;
    const c = this.ctx;
    const face = c.createLinearGradient(0, 0, 120, 206);
    face.addColorStop(0, '#2c414a');
    face.addColorStop(0.55, '#0b171f');
    face.addColorStop(1, '#040c13');
    c.fillStyle = face;
    c.fillRect(0, 0, 512, 206);
    c.save();
    c.transform(1, 0, -0.16, 1, 7, 0);
    for (let i = 0; i < 24; i++) {
      c.fillStyle = i < leds ? (i > 19 ? '#ff612a' : '#ffda1f') : i > 19 ? '#904335' : '#607077';
      c.fillRect(11 + i * 20.2, 17 - i * 0.36, 15, 14 + i * 0.36);
    }
    c.restore();
    c.fillStyle = '#ffdb26';
    c.fillRect(15, 48, 103, 139);
    c.fillStyle = '#17212a';
    c.textAlign = 'center';
    c.font = 'bold 23px Arial';
    c.fillText('GEAR', 66, 77);
    c.font = 'italic 900 109px Arial';
    c.fillText(String(s.gear || 'N'), 63, 173);
    c.fillStyle = '#f6ffff';
    c.font = 'italic 900 178px Arial';
    c.fillText(String(speed), 245, 177, 220);
    c.fillStyle = '#d8e7ec';
    c.font = 'bold 38px Arial';
    c.fillText('km/h', 438, 175);
    c.fillStyle = state === 'RR' || state === 'V6' ? '#61e1d4' : state === 'WET' ? '#65dbff' : '#ff7847';
    c.font = 'italic 900 38px Arial';
    c.fillText(state, 440, 93, 106);
    c.fillRect(389, 107, 102, 8);
    this.texture.needsUpdate = true;
  }
}

export class Cockpit {
  private readonly scene = new T.Scene();
  private readonly camera = new T.PerspectiveCamera((2 * Math.atan(1 / 3.5) * 180) / Math.PI, 1, 0.08, 9);
  private readonly bars = new T.Group();
  private readonly glove: T.Group;
  private readonly classic: T.Group;
  private sport?: T.Group;
  private readonly dial = new Dash();
  private readonly paint = mat(0xffd40d, 0x92998b, 65);
  private readonly stripe = mat(0xffed55);
  private readonly sun = new T.DirectionalLight(daytime, 1.85);
  private readonly fill = new T.DirectionalLight(0xd1e9ff, 1.1);
  private readonly sky = new T.HemisphereLight(0xd9edff, 0x59606a, 1.62);

  setMotorcycle(value: Motorcycle) {
    if (value === 'v6' && !this.sport) {
      this.sport = sportCockpit(this.paint, this.stripe);
      this.bars.add(this.sport);
    }
    this.classic.visible = value === 'classic';
    if (this.sport) this.sport.visible = value === 'v6';
  }

  setPaint(color: string) {
    if (color === PAINTS[0].color) {
      this.paint.color.setHex(0xffd40d);
      this.stripe.color.setHex(0xffed55);
    } else {
      this.paint.color.set(color);
      this.stripe.color.copy(this.paint.color).lerp(white, 0.29);
    }
  }

  // The bars render in their own scene. Dim the finishes at night, keeping
  // the self-lit dash, warning lights and RPM markings at full contrast.
  setLighting(dusk: number, night: number) {
    this.sun.color.copy(daytime).lerp(sunset, dusk).lerp(moonlight, night);
    this.sun.intensity = 1.85 * (1 - 0.23 * dusk) * (1 - 0.77 * night);
    this.fill.intensity = 1.1 * (1 - 0.55 * night);
    this.sky.intensity = 1.62 * (1 - 0.31 * dusk) * (1 - 0.72 * night);
  }

  constructor() {
    this.camera.position.z = 3.5;
    this.sun.position.set(-3, 6, -2);
    this.fill.position.set(4, 3, 4);
    this.scene.add(this.sky, this.sun, this.fill, this.bars);

    const { paint, stripe } = this;
    const metal = mat(0x8e989d, 0xb3c9d4, 36),
      steel = mat(0x3b454f, 0x8d99a6, 45);
    const black = mat(0x111720, 0x2a323c),
      dark = mat(0x06090e, 0x13191f);
    const shell = mat(0x20262a, 0x6c7478, 56),
      wire = mat(0x080c11, 0x363f4a, 19);
    const cloth = mat(0x1e252c, 0x222931, 14),
      seam = mat(0x6d7779, 0x26272b, 24);
    const brass = mat(0xaa783f, 0xc8b493);
    const centre = new Parts(),
      side = new Parts();
    function bolt(g: Parts, x: number, y: number, z: number, r = 0.018) {
      g.strut(dark, [x, y, z], [x, y, z + 0.006], r * 1.25);
      g.strut(metal, [x, y, z + 0.005], [x, y, z + 0.016], r, r, 6);
      g.strut(black, [x, y, z + 0.016], [x, y, z + 0.017], r * 0.44, r * 0.44, 6);
    }
    // The transparent screen sits behind the instrument housing.
    const smoked = new T.MeshPhongMaterial({
      color: 0x304452,
      transparent: true,
      opacity: 0.24,
      specular: 0x97bdda,
      shininess: 65,
      depthWrite: false,
      side: T.FrontSide,
    });
    centre.plate(
      smoked,
      [
        [-0.32, 0.12],
        [-0.235, 0.36],
        [-0.153, 0.422],
        [0.153, 0.422],
        [0.235, 0.36],
        [0.32, 0.12],
      ],
      -0.48,
      0.008,
      0,
    );
    centre.hose(steel, 0.005, [
      [-0.316, 0.115, -0.466],
      [-0.235, 0.354, -0.466],
      [-0.147, 0.417, -0.466],
      [0.147, 0.417, -0.466],
      [0.235, 0.354, -0.466],
      [0.316, 0.115, -0.466],
    ]);
    // Instrument bezel with chamfered corners and rubber isolation pads.
    const bezel = new Parts();
    bezel.plate(
      dark,
      [
        [-0.325, 0.25],
        [-0.274, 0.317],
        [0.274, 0.317],
        [0.325, 0.25],
        [0.282, 0.063],
        [0.22, 0.035],
        [-0.22, 0.035],
        [-0.282, 0.063],
      ],
      -0.164,
      0.16,
      0.02,
    );
    bezel.plate(
      steel,
      [
        [-0.299, 0.26],
        [-0.268, 0.306],
        [0.268, 0.306],
        [0.299, 0.26],
        [0.259, 0.067],
        [-0.259, 0.067],
      ],
      0.013,
      0.014,
      0.009,
    );
    bezel.box(black, [0, 0.184, 0.036], [0.49, 0.22, 0.035], 0.018);
    bezel.box(shell, [0, 0.32, 0.014], [0.555, 0.026, 0.142], 0.011);
    centre.strut(steel, [-0.32, -0.035, 0.16], [0.32, -0.035, 0.16], 0.048);
    centre.box(black, [0, -0.158, 0.121], [0.78, 0.174, 0.208], 0.053);
    centre.box(shell, [0, -0.081, 0.195], [0.39, 0.075, 0.107], 0.025);
    centre.box(paint, [0, -0.058, 0.25], [0.18, 0.009, 0.009], 0.003);

    // Guards, braided cables, front fork, and cast aluminium handlebar.
    side.strut(brass, [0.368, -0.32, 0.061], [0.368, 0.021, 0.061], 0.085);
    side.strut(steel, [0.368, -0.044, 0.061], [0.368, 0.025, 0.061], 0.09);
    side.strut(metal, [0.368, 0.025, 0.061], [0.368, 0.038, 0.061], 0.062, 0.062, 6);
    side.hose(steel, 0.042, [
      [0.27, -0.035, 0.16],
      [0.39, -0.022, 0.16],
      [0.54, 0.077, 0.174],
      [0.649, 0.137, 0.199],
      [0.79, 0.147, 0.212],
      [1.285, 0.144, 0.253],
    ]);
    side.hose(metal, 0.006, [
      [0.27, 0.001, 0.182],
      [0.39, 0.014, 0.182],
      [0.54, 0.113, 0.196],
      [0.649, 0.173, 0.221],
      [0.79, 0.182, 0.234],
    ]);
    side.box(shell, [0.195, -0.027, 0.176], [0.12, 0.159, 0.122], 0.026);
    side.box(steel, [0.195, -0.025, 0.235], [0.097, 0.156, 0.042], 0.021);
    bolt(side, 0.195, 0.023, 0.255, 0.022);
    bolt(side, 0.195, -0.071, 0.255, 0.022);
    side.strut(steel, [0.654, 0.137, 0.175], [0.81, 0.233, -0.166], 0.027);
    side.strut(steel, [1.285, 0.142, 0.25], [1.394, 0.198, -0.103], 0.03);
    side.plate(
      black,
      [
        [0.606, 0.202],
        [0.739, 0.348],
        [1.277, 0.415],
        [1.437, 0.323],
        [1.405, 0.153],
        [1.259, 0.12],
        [0.775, 0.112],
      ],
      -0.188,
      0.048,
      0.016,
    );
    side.plate(
      paint,
      [
        [0.65, 0.223],
        [0.753, 0.337],
        [1.265, 0.4],
        [1.41, 0.316],
        [1.377, 0.228],
        [1.048, 0.268],
        [0.86, 0.196],
      ],
      -0.134,
      0.02,
      0.006,
    );
    side.plate(
      stripe,
      [
        [0.73, 0.299],
        [0.753, 0.337],
        [1.265, 0.4],
        [1.355, 0.344],
        [1.24, 0.372],
        [0.867, 0.309],
      ],
      -0.11,
      0.004,
      0,
    );
    side.plate(
      shell,
      [
        [0.925, 0.224],
        [1.12, 0.326],
        [1.374, 0.257],
        [1.36, 0.193],
        [1.076, 0.236],
      ],
      -0.102,
      0.013,
      0.003,
    );
    for (let i = 0; i < 3; i++) {
      const x = 0.792 + i * 0.047;
      side.plate(
        black,
        [
          [x, 0.231],
          [x + 0.056, 0.314],
          [x + 0.086, 0.317],
          [x + 0.03, 0.234],
        ],
        -0.095,
        0.003,
        0,
      );
    }
    bolt(side, 1.358, 0.203, -0.087, 0.015);
    const rightGuard = side.build();
    const leftGuard = rightGuard.clone();
    leftGuard.scale.x = -1;
    // Cables, controls and gloves stay aligned on either motorcycle.
    bolt(side, 0.264, 0.248, 0.036, 0.013);
    side.hose(wire, 0.011, [
      [0.835, 0.175, 0.125],
      [0.632, 0.282, 0.072],
      [0.463, 0.285, 0.092],
      [0.31, 0.138, 0.135],
      [0.267, -0.154, 0.138],
    ]);
    side.hose(wire, 0.009, [
      [0.77, 0.202, 0.197],
      [0.635, 0.235, 0.14],
      [0.487, 0.171, 0.171],
      [0.414, 0.118, 0.198],
      [0.368, -0.113, 0.135],
    ]);
    side.hose(black, 0.014, [
      [0.702, 0.158, 0.237],
      [0.585, 0.115, 0.235],
      [0.442, 0.036, 0.237],
      [0.343, -0.081, 0.221],
    ]);
    side.strut(metal, [0.671, 0.148, 0.201], [0.766, 0.148, 0.211], 0.065, 0.065, 12);
    side.box(black, [0.786, 0.153, 0.221], [0.105, 0.169, 0.153], 0.023);
    side.box(shell, [0.786, 0.163, 0.276], [0.104, 0.132, 0.049], 0.014);
    side.box(mat(0xcd3e24), [0.787, 0.19, 0.304], [0.061, 0.032, 0.018], 0.009);
    side.box(dark, [0.787, 0.13, 0.304], [0.061, 0.035, 0.017], 0.007);
    side.strut(wire, [0.84, 0.143, 0.217], [1.307, 0.143, 0.257], 0.06);
    for (const x of [0.852, 0.866, 1.213, 1.239, 1.265, 1.291])
      side.strut(
        black,
        [x, 0.143, 0.22 + (x - 0.84) * 0.09],
        [x + 0.014, 0.143, 0.221 + (x - 0.84) * 0.09],
        0.067,
      );
    side.strut(shell, [1.288, 0.143, 0.257], [1.332, 0.143, 0.26], 0.072, 0.059);
    side.hose(metal, 0.015, [
      [0.74, 0.2, 0.152],
      [0.836, 0.254, 0.102],
      [1.18, 0.235, 0.097],
      [1.277, 0.204, 0.113],
    ]);
    side.capsule(metal, [1.277, 0.204, 0.113], [0.025, 0.025, 0.025]);

    // Keep the throttle hand separate so it can leave the grip to throw.
    const right = side.build();
    side.strut(cloth, [1.443, -0.265, 0.779], [1.89, -1.06, 1.43], 0.222, 0.26);
    // Curved gloves over the grips, with four separately articulated finger shells.
    side.strut(cloth, [1.108, 0.041, 0.373], [1.443, -0.265, 0.779], 0.143, 0.222);
    side.strut(black, [1.102, 0.045, 0.368], [1.196, -0.041, 0.486], 0.152, 0.166);
    side.strut(paint, [1.18, -0.028, 0.468], [1.198, -0.044, 0.49], 0.168, 0.171);
    side.strut(shell, [1.203, -0.05, 0.497], [1.222, -0.067, 0.52], 0.173, 0.176);
    side.capsule(dark, [1.061, 0.159, 0.321], [0.193, 0.126, 0.128], [0.25, 0.4, -0.335]);
    side.capsule(cloth, [1.069, 0.164, 0.36], [0.185, 0.111, 0.083], [0.26, 0.33, -0.31]);
    side.capsule(black, [0.927, 0.104, 0.325], [0.11, 0.056, 0.058], [0.15, 0.2, 0.51]);
    for (let i = 0; i < 4; i++) {
      const x = 0.922 + i * 0.077,
        y = 0.238 - Math.max(0, i - 1) * 0.012;
      side.box(dark, [x, y - 0.026, 0.224], [0.08, 0.106, 0.177], 0.038, [0.19, 0, -0.09]);
      side.box(cloth, [x, y + 0.006, 0.202], [0.075, 0.064, 0.14], 0.031, [0.19, 0, -0.09]);
      side.box(shell, [x, y + 0.028, 0.198], [0.059, 0.04, 0.075], 0.016, [0.19, 0, -0.09]);
      side.capsule(shell, [x + 0.012, y + 0.001, 0.33], [0.047, 0.052, 0.064]);
      side.capsule(steel, [x + 0.012, y + 0.016, 0.355], [0.033, 0.027, 0.042]);
      side.box(seam, [x, y + 0.033, 0.254], [0.052, 0.005, 0.011], 0.002);
    }
    side.box(black, [1.089, 0.161, 0.433], [0.228, 0.088, 0.035], 0.015, [0.17, 0.23, -0.24]);
    for (let i = 0; i < 3; i++)
      side.box(
        paint,
        [1.042 + i * 0.044, 0.173 - i * 0.011, 0.459 - i * 0.01],
        [0.023, 0.058, 0.008],
        0.002,
        [0.17, 0.23, -0.63],
      );
    side.hose(seam, 0.003, [
      [0.96, 0.145, 0.417],
      [1.061, 0.104, 0.445],
      [1.159, 0.1, 0.416],
      [1.197, 0.136, 0.38],
    ]);

    const master = new Parts();
    master.box(black, [0.631, 0.247, 0.096], [0.211, 0.091, 0.151], 0.014);
    master.box(steel, [0.631, 0.293, 0.096], [0.222, 0.017, 0.158], 0.006);
    master.box(shell, [0.631, 0.307, 0.096], [0.216, 0.016, 0.154], 0.006);
    master.box(metal, [0.631, 0.266, 0.174], [0.109, 0.009, 0.003], 0.001);
    master.hose(black, 0.014, [
      [0.55, 0.249, 0.094],
      [0.446, 0.315, 0.08],
      [0.364, 0.32, 0.07],
      [0.257, 0.091, -0.105],
    ]);
    let seed = 224;
    const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
    const glint = new T.MeshBasicMaterial({
      color: 0xd4eaff,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const bead = new T.MeshBasicMaterial({
      color: 0x0c1924,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    for (let i = 0; i < 118; i++) {
      const guard = i % 2,
        x = guard ? (rand() > 0.5 ? 1 : -1) * (0.858 + rand() * 0.446) : (rand() - 0.5) * 0.37;
      const y = guard ? 0.267 + (Math.abs(x) - 0.86) * 0.13 + rand() * 0.067 : 0.338 + rand() * 0.053;
      const z = guard ? -0.073 : -0.449,
        r = 0.0016 + rand() ** 3 * 0.006;
      centre.add(bead, new T.CircleGeometry(r, 8).scale(1, 1.15, 1), [x, y, z]);
      centre.add(glint, new T.CircleGeometry(r, 6).scale(0.52, 0.38, 1), [
        x - r * 0.26,
        y + r * 0.43,
        z + 0.002,
      ]);
    }
    this.glove = side.build();
    right.add(this.glove);
    const left = right.clone();
    left.scale.x = -1;
    this.classic = centre.build();
    this.classic.add(rightGuard, leftGuard);
    this.bars.add(this.classic, bezel.build(), right, left, master.build(), this.dial.mesh);
  }

  draw(renderer: T.WebGLRenderer, aspect: number, s: Readings) {
    if (aspect !== this.camera.aspect) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    const z = Math.max(0.7, Math.min(1, aspect / 1.54));
    const vibration = s.calm
      ? 0
      : (0.0009 + s.rpm * 0.002 + s.slide * 0.004) * Math.sin(s.time * 74)
        + s.contact * .005 * Math.sin(s.time * 57)
        + s.drive * .0034 * Math.sin(s.time * 83 + .7);
    const dive = s.calm ? 0 : s.dive;
    this.bars.scale.set(Math.min(aspect / 1.25, z), z, z);
    this.bars.position.set(-s.steer * 0.024, -0.84 + vibration + dive * 0.018, dive * 0.045 + s.contact * 0.009 - s.drive * .03);
    this.bars.rotation.set(
      -dive * 0.055,
      -s.steer * 0.14,
      -s.roll * (s.calm ? 0.075 : 0.17) - s.steer * 0.017 + s.contact * 0.018 * Math.sin(s.time * 31),
    );
    const { x: kick, y: lift, z: reach } = s.action;
    this.glove.position.set(
      -0.18 * lift + 0.12 * reach,
      0.54 * lift - 0.18 * reach,
      0.25 * lift - 0.58 * reach,
    );
    this.glove.rotation.set(0.35 * lift, 0.23 * reach, 0.08 * lift);
    this.bars.rotation.z -= kick * 0.044;
    this.dial.update(s, !!this.sport?.visible);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
  }
}
