import * as T from 'three';
import { Noise2, rng, smooth, TAU, type Rng } from '../core/math';
import type { Course } from '../world/course';
import { groundY } from './ground';
import { cell, indexedGeometry, type SceneryGrid } from './scenery-grid';

type Rock = Course['rocks'][number];
const up = new T.Vector3(0, 1, 0);

// The bedding runs through the whole block. A single oblique projection
// keeps the mineral seams continuous where two broken faces meet.
function sandstone(seed: number) {
  const size = 384, data = new Uint8ClampedArray(size * size * 4);
  const noise = new Noise2(seed), grit = rng(seed + 1);
  const seams = [0.319, 0.397, 0.603, 0.621, 0.743];
  for (let j = 0; j < size; j++) {
    const y = j / size;
    for (let i = 0; i < size; i++) {
      const x = i / size;
      const grain = noise.at(83 * x, 96 * y);
      const vein = noise.fbm(5 * x, 3 * y, 3);
      const bed = y + 0.105 * vein + 0.014 * noise.at(21 * x, 14 * y) + 0.0025 * grain;
      let seam = 1;
      for (const layer of seams) seam = Math.min(seam, Math.abs(bed - layer));
      const ochre = smooth(0.006, 0.001, seam) * smooth(-0.24, 0.23, vein + 0.25 * grain);
      const split = x + 0.19 * y + 0.038 * noise.fbm(4 * x, 9 * y) + 0.003 * grain;
      const crack = Math.min(Math.abs(split - 0.53), Math.abs(split - 0.53 - 0.48 * (y - 0.58)) + Math.max(0, 0.58 - y));
      const shadow = smooth(0.011, 0.001, crack) * smooth(0.16, 0.51, y) * smooth(0.93, 0.7, y);
      const layers = noise.at(x * 2.2, bed * 19) * 0.33 + noise.at(x * 4, bed * 104) * 0.12;
      const value = 1 + layers + 0.15 * grain + grit.range(-0.13, 0.13) - 0.63 * shadow;
      const k = 4 * (j * size + i);
      data[k] = (177 + 72 * ochre) * value;
      data[k + 1] = (86 + 24 * vein + 92 * ochre) * value;
      data[k + 2] = (60 + 78 * ochre) * value;
      data[k + 3] = 255;
    }
  }
  const map = new T.DataTexture(new Uint8Array(data.buffer), size, size);
  map.colorSpace = T.SRGBColorSpace;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  return new T.MeshLambertMaterial({ vertexColors: true, flatShading: true, map });
}

function block(f: Rock, r: Rng, floor: (x: number, z: number) => number) {
  const geo = new T.IcosahedronGeometry(1, 6);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  const noise = new Noise2(r.int(1, 65535));
  // Intersect rays with tilted fracture planes, then weather the fractured
  // edges. The long, sloping cap is deliberately off centre.
  const planes = [
    new T.Vector3(r.sign() * 0.57, 1.1, r.range(-0.49, 0.39)),
    new T.Vector3(-0.73, 0.92, 0.87),
    new T.Vector3(0.55, 0.88, 1.08),
  ];
  for (let i = 0; i < 13; i++) {
    const a = i * 2.4 + r.range(-0.21, 0.21);
    const normal = new T.Vector3(Math.cos(a), i < 8 ? r.range(-0.2, 0.3) : r.range(0.6, 1.4), Math.sin(a));
    planes.push(normal.setLength(r.range(1.03, 1.31)));
  }
  const p = new T.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    let cut = 0.78 + 0.24 * Math.max(0, -p.y);
    for (const n of planes) cut = Math.max(cut, p.dot(n));
    const weather = noise.fbm(4 * p.x + p.y, 3 * p.z - 2 * p.y, 3);
    const fault = Math.abs(p.x - 0.31 * p.y + 0.3 * p.z + 0.18 * weather);
    const notch = smooth(0.15, 0.01, fault) * smooth(-0.5, 0.6, p.y + 0.41 * p.z);
    p.multiplyScalar((1 + 0.164 * weather - 0.3 * notch) / cut);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox!;
  const tilt = r.sign() * r.range(0.23, 0.49);
  const u = 0.5 + Math.sin(f.s) * 0.063;
  const colors: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    let x = (2 * pos.getX(i) - max.x - min.x) / (max.x - min.x);
    let z = (2 * pos.getZ(i) - max.z - min.z) / (max.z - min.z);
    const h = 1.84 * (pos.getY(i) - min.y) / (max.y - min.y) - 0.84;
    const extent = Math.max(1, Math.hypot(x, z));
    x /= extent;
    z /= extent;
    const dx = x * f.width, dz = z * f.len / 2;
    pos.setXYZ(i, dx, h * f.h, dz);
    const pits = noise.at(5 * x + h, 6 * z - 3 * h);
    uv.setXY(i, u + 0.39 * (x + 0.48 * Math.sign(f.tilt) * z), 0.25 + 0.52 * (h + tilt * x + 0.18 * z));
    const dry = h > 0.5 ? 1 : h < -0.3 ? 0 : smooth(0.02, 0.4, h * f.h - floor(dx, dz) + 0.17 * pits);
    const value = 0.14 + dry * (0.76 + 0.45 * h + 0.54 * pits);
    colors.push(value, value + 0.11 * (1 - dry), value + 0.05 * (1 - dry));
  }
  geo.computeVertexNormals();
  // Exposed facets bleach to a lighter rust than the sheltered faces.
  const normal = geo.attributes.normal;
  for (let i = 0; i < pos.count; i += 3) {
    const tint = 1 + 0.52 * normal.getY(i) - 0.29 * normal.getX(i) + r.range(-0.095, 0.095);
    for (let k = 3 * i; k < 3 * i + 9; k++) colors[k] *= tint;
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.computeBoundingBox();
  return geo;
}

// Copy the road's exact triangles under the stone. Depth bias keeps the
// contact shadow attached even in a rut or on a banked corner.
function imprint(c: Course, f: Rock, origin: T.Vector3, yaw: number) {
  const pos = [], rgba = [], triangles = [];
  const p = new T.Vector3();
  const radius = Math.ceil(1.8 * Math.max(f.width, f.len / 2));
  const left = Math.max(-6, Math.floor(f.d - radius)), right = Math.min(6, Math.ceil(f.d + radius));
  const stride = 1 + 2 * (right - left);
  for (let s = Math.floor(f.s) - radius; s <= Math.ceil(f.s) + radius; s++) {
    for (let d = left; d <= right; d += 0.5) {
      c.pointAt(s, d, p);
      p.y = groundY(c, s, d);
      const j = pos.length / 3;
      pos.push(p.x, p.y, p.z);
      p.sub(origin).applyAxisAngle(up, -yaw);
      const distance = Math.hypot(p.x / f.width, p.z / (f.len / 2));
      rgba.push(0.022, 0.009, 0.006, 0.88 * smooth(1.65, 0.63, distance) * smooth(6, 5.5, Math.abs(d)));
      if (j >= stride && d > left) triangles.push(j - stride - 1, j - stride, j, j - stride - 1, j, j - 1);
    }
  }
  return indexedGeometry(pos, triangles, { rgba });
}

export function addBoulders(grid: SceneryGrid, c: Course) {
  if (!c.rocks.length) return;
  const stone = sandstone(c.def.seed + 392);
  const shade = new T.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });
  const chip = new T.IcosahedronGeometry(1, 0);
  const clay = new T.MeshLambertMaterial({ flatShading: true });
  for (const f of c.rocks) {
    const r = rng(c.def.seed + Math.round(139 * f.s));
    const { yaw } = f;
    const origin = new T.Vector3(f.x, groundY(c, f.s, f.d), f.z);
    const p = new T.Vector3(), proj = { s: 0, d: 0, i: 0 };
    const floor = (x: number, z: number) => {
      p.set(x, 0, z).applyAxisAngle(up, yaw).add(origin);
      c.project(p.x, p.z, Math.round(f.s), proj, 5);
      return groundY(c, proj.s, proj.d) - origin.y;
    };
    const mass = new T.Mesh(block(f, r, floor), stone);
    mass.name = 'Quarry boulder';
    mass.position.copy(origin);
    mass.rotation.y = yaw;
    // Clumped clay at the embedded edge, with shale flakes scattered
    // mostly to one side where the block gouged the ground.
    const debris = new T.InstancedMesh(chip, clay, 30);
    const clod = new T.Object3D(), tint = new T.Color();
    const scar = r.range(0.35, 2.8);
    for (let i = 0; i < debris.count; i++) {
      const mud = i < 17;
      const angle = i < 10 ? r.range(0, TAU) : scar + r.range(-0.87, 0.87);
      const spread = mud ? r.range(0.84, 1.07) : r.range(1, 1.58);
      const x = f.width * spread * Math.cos(angle), z = f.len / 2 * spread * Math.sin(angle);
      const w = mud ? r.range(0.11, 0.26) : r.range(0.04, 0.16);
      clod.position.set(x, floor(x, z), z);
      clod.rotation.set(r.range(-0.3, 0.3), -angle + r.range(-0.45, 0.45), r.range(-0.42, 0.42));
      clod.scale.set(w, w * r.range(0.23, 0.62), w * r.range(0.73, 1.52));
      clod.updateMatrix();
      debris.setMatrixAt(i, clod.matrix);
      tint.setHex(mud ? 0x633e2d : r.pick([0x883d2c, 0xcd7247, 0x9a5031]));
      debris.setColorAt(i, tint.multiplyScalar(r.range(0.65, 1.24)));
    }
    mass.add(debris);
    grid.add(cell(origin), mass);
    grid.add(cell(origin), new T.Mesh(imprint(c, f, origin, yaw), shade));
  }
}
