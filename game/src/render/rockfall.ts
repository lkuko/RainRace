import * as T from 'three';
import { Noise2, rng, TAU } from '../core/math';
import type { Course } from '../world/course';
import { rockTravel, type Rockfalls } from '../world/rockfall';
import { groundY } from './ground';

// Fracture the silhouette and tint the exposed mineral bands in stone space
// so the veins roll with the boulder rather than swimming across the surface.
function fracturedStone(seed: number) {
  const geo = new T.IcosahedronGeometry(1, 2);
  const pos = geo.attributes.position, colors = [];
  const n = new Noise2(seed), r = rng(seed);
  const planes = Array.from({ length: 8 }, () => new T.Vector3(
    r.range(-1, 1), r.range(-1, 1), r.range(-1, 1),
  ).setLength(r.range(1.13, 1.42)));
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const rough = n.at(3 * x + y, 4 * z - y);
    let face = Math.max(.92, -.98 * y);
    for (const p of planes) face = Math.max(face, p.x * x + p.y * y + p.z * z);
    const size = (1 + rough * 0.21) / face;
    pos.setXYZ(i, x * size, y * size, (z + .14 * x) * size);
    const band = y + 0.46 * x + 0.29 * z + 0.07 * rough;
    const tint = 0.84 + n.at(x * 4, band * 10) * 0.46 + r.range(-0.13, 0.13);
    const vein = Math.abs(band - 0.24) < 0.09 ? 0.65 : 0;
    colors.push(tint + vein, tint + vein, tint + vein * 0.7);
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

export function addRockfalls(scene: T.Scene, course: Course, rocks: Rockfalls) {
  if (course.def.id === 'NEON') return () => {};
  const color = { COAST: 0xa69279, PINE: 0x939083, QUARRY: 0xb75d40 }[course.def.id];
  const material = new T.MeshLambertMaterial({ color, flatShading: true, vertexColors: true });
  const shapes = [0, 1, 2].map(i => fracturedStone(course.def.seed + 641 + i));
  const ring = new T.CircleGeometry(1, 20).rotateX(-Math.PI / 2);
  const alpha = new Float32Array(ring.attributes.position.count * 4);
  alpha[3] = 0.82;
  ring.setAttribute('color', new T.BufferAttribute(alpha, 4));
  const shade = new T.MeshBasicMaterial({
    transparent: true, depthWrite: false, vertexColors: true,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });
  const chip = new T.IcosahedronGeometry(1);
  const clay = new T.MeshLambertMaterial({ color, flatShading: true });
  const p = new T.Object3D();
  const views = rocks.zones.map(zone => zone.stones.map((_, i) => {
    const mass = new T.Mesh(shapes[i], material);
    const shadow = new T.Mesh(ring, shade);
    const chips = new T.InstancedMesh(chip, clay, 11);
    mass.name = 'Falling rock';
    mass.visible = shadow.visible = chips.visible = false;
    scene.add(mass, shadow, chips);
    return { mass, shadow, chips };
  }));

  return () => {
    for (let j = 0; j < views.length; j++) {
      const zone = rocks.zones[j], course = zone.course;
      for (let i = 0; i < views[j].length; i++) {
        const { mass, shadow, chips } = views[j][i], f = zone.stones[i];
        mass.visible = shadow.visible = f.age >= 0;
        const elapsed = f.age - f.dropTime;
        chips.visible = elapsed >= 0 && elapsed < 0.46;
        if (!mass.visible) continue;
        const yaw = course.yawAt(f.s);
        mass.position.set(f.x, f.y, f.z);
        mass.rotation.set(0.2 * f.spin, yaw, f.spin, 'YXZ');
        mass.scale.setScalar(f.radius);
        const floor = groundY(course, f.s, f.d);
        const pitch = Math.atan(groundY(course, f.s + 0.5, f.d) - groundY(course, f.s - 0.5, f.d));
        const bank = Math.atan(groundY(course, f.s, f.d + 0.5) - groundY(course, f.s, f.d - 0.5));
        shadow.position.set(f.x, floor + 0.035, f.z);
        shadow.rotation.set(pitch, yaw, bank, 'YXZ');
        shadow.scale.setScalar(f.radius * 1.68 / Math.max(1, f.y - floor));
        if (!chips.visible) continue;
        // On the first impact, spray fragments from the contact point.
        const u = elapsed / 0.46;
        const remaining = rockTravel(course, f.dropTime / f.stopTime);
        const s = f.endS + f.drift * remaining, d = f.endD + f.travel * remaining;
        course.pointAt(s, d, chips.position);
        chips.position.y = groundY(course, s, d);
        for (let k = 0; k < chips.count; k++) {
          const a = k * 2.4 + i, reach = f.radius + u * (0.7 + 0.34 * (k % 4));
          p.position.set(Math.cos(a) * reach, u * (1 - u) * (1 + 0.43 * (k % 5)), Math.sin(a) * reach);
          p.rotation.set(a, TAU * u, -a);
          p.scale.setScalar((0.065 + 0.024 * (k % 3)) * (1 - u * u));
          p.updateMatrix();
          chips.setMatrixAt(k, p.matrix);
        }
        chips.instanceMatrix.needsUpdate = true;
      }
    }
  };
}
