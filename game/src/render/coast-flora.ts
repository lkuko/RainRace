import * as T from 'three';
import { rng, TAU, type Rng } from '../core/math';
import type { Course } from '../world/course';
import { vergeOffset } from '../world/fork';
import { batch, cell, type SceneryGrid } from './scenery-grid';
import { windFarm } from './scenery-infrastructure';
import { foliage, pine } from './vegetation';

function tuft(size: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d')!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return foliage(map, false);
}

// The salt pines carry wind-swept lower boughs as well as a broad crown.
function shorePine(r: Rng) {
  return tuft(512, c => {
    const greens = ['#152c2a', '#203c37', '#305243', '#496746', '#668054', '#92a36a'];
    for (let i = 0; i < 22; i++) {
      const f = 1 - i / 22, side = i % 2 ? 1 : -1;
      const y = 64 + f * 232 + 78 * f ** 3, reach = (12 + 172 * Math.sqrt(f)) * r.range(.52, 1);
      const lift = r.range(29, 68);
      c.strokeStyle = '#44392d';
      c.lineWidth = 3 + f * 7;
      c.beginPath();
      c.moveTo(256, y);
      c.quadraticCurveTo(256 + side * reach * .65, y + 9, 256 + side * reach, y - lift);
      c.stroke();
      for (let spray = 0; spray < 5; spray++) {
        const u = 1 - spray * .14;
        const x0 = 256 + side * reach * u;
        const y0 = y - lift * u * u;
        const shade = r.int(0, 1) + (side < 0 ? 1 : 0);
        for (let j = 0; j < 98; j++) {
          const x = r.range(-1, 1), a = j / 98;
          const px = x0 + x * 54;
          const py = y0 + 12 - a * (41 - 19 * x * x) + r.range(-7, 6);
          c.fillStyle = greens[shade + Math.floor(a * 3.1)];
          c.beginPath();
          c.ellipse(px, py, r.range(2, 8), r.range(3, 13), -side * r.range(.1, 1.5), 0, TAU);
          c.fill();
        }
      }
    }
  });
}

// Soft seed heads catch the light above the darker, salt-tolerant grass.
export function marram(r: Rng) {
  return tuft(256, c => {
    for (let i = 0; i < 117; i++) {
      const stalk = i % 7 === 0;
      const base = r.range(67, 169);
      const dx = (base - 100) * .76 + r.range(-27, 30);
      const height = r.range(.62, 1) * (stalk ? 221 : 164) - Math.abs(dx) * .5;
      const x = base + dx, y = 256 - height;
      c.strokeStyle = stalk ? '#bca96d' : r.pick(['#464b2c', '#666b3a', '#979459', '#a59b52']);
      c.lineWidth = stalk ? 2 : r.range(3, 6);
      c.beginPath();
      c.moveTo(base, 256);
      c.quadraticCurveTo(base - 10, y + 50, x, y);
      c.stroke();
      if (stalk) {
        for (let j = 0; j < 13; j++) {
          c.fillStyle = j < 5 ? '#cca76a' : r.pick(['#fff1cd', '#f6d996', '#e9c778']);
          c.beginPath();
          c.ellipse(x + j * dx * .035 + r.range(-3, 3), y - j * 2, 1.8, 5.2, dx * .02, 0, TAU);
          c.fill();
        }
      }
    }
  });
}

export function addShoreTrees(grid: SceneryGrid, c: Course, at: (m: number, d: number) => T.Vector3,
  shadow: (m: number, d: number, size: number, strength: number) => void) {
  const r = rng(208);
  const broad = shorePine(r), tall = foliage(pine(r, 740), true);
  const bark = batch(new T.CylinderGeometry(.004, .021, .94, 6, 1, true).translate(0, .47, 0),
    new T.MeshLambertMaterial({ color: 0x58483a }));
  const pose = new T.Matrix4(), size = new T.Vector3(), twist = new T.Matrix4();
  function tree(m: number, d: number, h: number, exposed: boolean) {
    if (m < -18 || m > 1830 || (m < 1150 && vergeOffset(c.fork, m + c.startS, d) > 41)) return;
    if (windFarm.some(([s, x]) => Math.hypot(s - m, x - d) < 6)) return;
    const p = at(m, d);
    if (p.y < .6) return;
    const crown = exposed || r.next() < .35 ? broad : tall;
    const lean = r.range(.05, exposed ? .42 : .21);
    // Turn the entire trunk and both foliage cards inland together.
    const yaw = c.yawAt(c.startS + m) + r.range(-.65, .65);
    pose.makeRotationY(yaw).multiply(twist.makeRotationZ(-lean)).multiply(twist.makeRotationY(r.next() * TAU));
    p.y -= .25 + h * .12;
    pose.setPosition(p);
    const tint = new T.Color(r.pick([0xd6f2ff, 0xffedcd, 0xe7ffc1, 0xb9dace, 0xfffbd4]));
    tint.multiplyScalar(r.range(.76, 1.49));
    const index = cell(p);
    bark.push(index, twist.copy(pose).scale(size.setScalar(h)), tint);
    const max = 2 * (Math.abs(d) - 6.3 - (d < 0 ? lean * h : 0));
    const w = Math.min(max, h * (crown === broad ? r.range(.92, 1.51) : r.range(.52, .82)));
    crown.push(index, pose.scale(size.set(w, h, w)), tint);
    if (d < 22) shadow(m, d, Math.min(2.3, h * .21), .71);
  }

  // Clumps grow in the lee of the ridge. Leave space around the canal,
  // the first turbine, and the exposed headland overlooking the causeway.
  for (let m = 0; m < 1830; m += r.range(18, 46)) {
    const canal = m > 400 && m < 1050, cape = m >= 1050;
    const d = cape ? r.range(17, 21) : r.range(canal ? 26 : 16, 33);
    const count = cape ? r.int(4, 11) : r.int(16, 37);
    const h = cape ? r.range(4, 7) : r.range(9, 17);
    for (let i = 0; i < count; i++) {
      const x = m + r.range(-22, 22), y = d + r.range(-1, 1) * (cape ? 4 : 11);
      if (y < (canal ? 19 : 10) || (x > 0 && x < 110 && y < 23)) continue;
      tree(x, y, h * r.range(.54, 1.23), cape || y < 13);
    }
  }
  for (const m of [48, 159, 257, 371, 1037, 1298, 1582, 1782]) {
    for (let i = 0; i < 3; i++) tree(m + r.range(-5, 5), -r.range(10.3, 12), r.range(3.7, 6.5), true);
  }
  for (const group of [broad, tall, bark]) group.add(grid);
}
