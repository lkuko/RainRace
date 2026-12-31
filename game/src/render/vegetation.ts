import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TAU, type Rng } from '../core/math';
import { batch } from './scenery-grid';

// Vegetation is painted once at load time. Layered sprays give an irregular
// silhouette, even on the fine branches that are smaller than a pixel at speed.
function painted(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

export function pine(r: Rng, base: number) {
  return painted(512, 1024, (c) => {
    const stroke = (x: number, y: number, dx: number, dy: number, width: number, col: string) => {
      c.strokeStyle = col;
      c.lineWidth = width;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + dx, y + dy);
      c.stroke();
    };
    const colours = ['#132528', '#162c2c', '#203a31', '#294438', '#365540', '#465e41', '#627952'];
    // Each whorl has shaded drooping boughs and small upward-facing tips.
    for (let row = 0; row < 37; row++) {
      const f = 1 - row / 38;
      const y = f * base + r.range(0, 10);
      for (let arm = 0; arm < 5; arm++) {
        const side = (arm + row) % 2 ? 1 : -1;
        const length = (226 * Math.pow(f, 0.7) + 3) * r.range(0.44, 1) * (arm === 4 ? 0.32 : 1);
        const dy = (f * 0.48 + r.range(-0.25, 0.2)) * length;
        const light = r.int(0, 1) + (side < 0 ? 1 : 0);
        stroke(256, y, length * side, dy, f * 4 + 1, '#282a24');
        const count = 7 + Math.round(length / 5);
        for (let i = 0; i < count; i++) {
          const u = i / count,
            x0 = 256 + side * length * u,
            y0 = y + dy * u;
          const dx = side * (5 + length * r.range(0.06, 0.23)) * (1 - u * 0.45);
          const drop = (0.5 + f + r.range(-1.7, 0.7) - u * 1.15) * (7 + f * 35);
          stroke(x0, y0, dx, drop, 4 + f * 8, colours[light]);
          const shade = light + r.int(0, 1) + (drop < 0 ? 1 : 0);
          c.beginPath();
          for (let n = 0; n < 16; n++) {
            const p = r.next(),
              x = x0 + dx * p,
              y1 = y0 + drop * p;
            c.moveTo(x, y1);
            c.lineTo(x + r.range(-10, 13) * side, y1 + r.range(-9, 16));
          }
          c.strokeStyle = colours[shade];
          c.lineWidth = 2 + r.next() * 2;
          c.stroke();
          if (drop < 0 || r.next() < 0.3) {
            stroke(x0 + dx, y0 + drop, r.range(2, 12) * side, -r.range(2, 10), 2, colours[shade + 2]);
          }
        }
      }
    }
    for (let i = 0; i < 20; i++) {
      const a = r.sign() * r.range(11, 72),
        b = r.range(base + 30, 970);
      stroke(256, b, a, Math.abs(a) * 0.32, 2, '#292b27');
    }
    stroke(256, 6, 0, 1000, 4, '#242e29');
  });
}

export function undergrowth(r: Rng, bush: boolean) {
  return painted(256, 192, (c) => {
    const shades = bush
      ? ['#203828', '#293f2b', '#364f2d', '#415c36', '#5a7038', '#6a7c47', '#7f925e']
      : ['#333e20', '#4b5527', '#646a34', '#83854d', '#adb070', '#cdbe7d', '#cbab60'];
    for (let i = 0; i < (bush ? 75 : 155); i++) {
      const base = 122 + r.range(-75, 75);
      const side = (base - 122) * 0.55 + r.range(-25, 25);
      const len = r.range(45, 184) * (1 - Math.abs(side) / 160);
      const tip = base + side;
      const shade = r.int(1, 4);
      c.fillStyle = shades[shade];
      c.beginPath();
      c.moveTo(base, 192);
      c.quadraticCurveTo(base - side * 0.1, 192 - len * 0.8, tip, 192 - len);
      c.quadraticCurveTo(base - side * 0.1 + 5, 192 - len * 0.8, base + 6, 192);
      c.fill();
      if (bush) {
        for (let k = 0; k < 30; k++) {
          const a = r.range(0.08, 1);
          c.fillStyle = shades[r.int(0, 3) + Math.round(3 * a)];
          c.beginPath();
          c.ellipse(
            base + side * a * a + r.range(-16, 16),
            192 - a * len,
            r.range(3, 10),
            r.range(1, 4),
            r.range(-2, 2),
            0,
            TAU,
          );
          c.fill();
        }
      } else if (r.next() < 0.1) {
        c.fillStyle = shades[5];
        c.beginPath();
        c.ellipse(tip, 192 - len, 1.6, 7, side * 0.01, 0, TAU);
        c.fill();
      }
    }
    c.globalCompositeOperation = 'source-atop';
    const gradient = c.createLinearGradient(0, 0, 0, 192);
    gradient.addColorStop(0, '#151e1000');
    gradient.addColorStop(1, '#111f14d4');
    c.fillStyle = gradient;
    c.fillRect(0, 0, 256, 192);
  });
}

// Clip the empty corners of tree cards to limit overdraw in a dense wood.
export function foliage(map: T.Texture, tree: boolean) {
  // Keep thin needles and grass tips on oblique, mipmapped cards as they
  // sweep past the side of the camera. The opaque leaves still write depth.
  map.anisotropy = 4;
  const shape = new T.PlaneGeometry(1, 1, 1, tree ? 3 : 1).translate(0, 0.5, 0);
  const { position, uv } = shape.attributes;
  const colours = [];
  for (let i = 0; i < position.count; i++) {
    if (tree) {
      const width = [0.18, 0.68, 1, 1][i >> 1];
      position.setX(i, position.getX(i) * width);
      uv.setX(i, position.getX(i) + 0.5);
    }
    const shade = 0.42 + position.getY(i) * 0.76;
    colours.push(shade, shade, shade);
  }
  shape.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
  const cross = mergeGeometries([shape, shape.clone().rotateY(Math.PI / 2)]);
  return batch(cross, new T.MeshBasicMaterial({ map, side: T.DoubleSide, alphaTest: 0.25, vertexColors: true }));
}
