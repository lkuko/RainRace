import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lerp, rng, TAU, type Rng } from '../core/math';
import { COAST_PATH, coastOffset, coastWidth } from '../world/coast';
import type { Course } from '../world/course';
import { COAST_GRAVEL } from '../world/gravel';
import { vergeOffset } from '../world/fork';
import type { Terrain } from '../world/terrain';
import { CANAL } from './coast-bank';
import { addCoastSigns } from './coast-signs';
import { addCoastCliffs, coastalRockMaterial } from './coast-cliffs';
import { addCoastReefs } from './coast-reefs';
import { addSurf } from './coast-surf';
import { paint } from './geometry';
import { batch, cell, indexedGeometry, SceneryGrid } from './scenery-grid';
import { addInfrastructure, windFarm } from './scenery-infrastructure';
import { foliage, undergrowth } from './vegetation';
import { addShoreTrees, marram } from './coast-flora';

function stone(detail: number, r: Rng) {
  const geo = new T.IcosahedronGeometry(1, detail);
  const a = geo.attributes.position,
    colours: number[] = [];
  for (let i = 0; i < a.count; i++) {
    const px = a.getX(i),
      py = a.getY(i),
      pz = a.getZ(i);
    const f = 1 + 0.12 * Math.cos(px * 17 + py * 11 - pz * 7);
    a.setXYZ(i, px * f, py * f + px * 0.2, pz * f);
  }
  geo.computeVertexNormals();
  for (let i = 0; i < a.count; i += 3) {
    const moss = geo.attributes.normal.getY(i) > 0.65 && r.next() > 0.4;
    const colour = new T.Color(moss ? 0x637050 : 0x787f7c).multiplyScalar(r.range(0.5, 1.25));
    for (let j = 0; j < 3; j++) {
      const value = 0.26 + Math.max(a.getY(i + j), 0) * 0.9;
      colours.push(colour.r * value, colour.g * value, colour.b * value);
    }
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
  return batch(geo, new T.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
}

function turbines(grid: SceneryGrid, at: (s: number, d: number) => T.Vector3) {
  const blades: T.BufferGeometry[] = [];
  const shell = new T.MeshLambertMaterial({ vertexColors: true });
  const alloy = 0xd5dddb,
    stripe = 0xe25e30;
  for (let i = 0; i < 3; i++) {
    const stations = [
      [0, 0.024, 0],
      [0.12, 0.025, 0],
      [0.28, 0.055, -0.022],
      [0.68, 0.031, -0.001],
      [0.87, 0.019, 0.014],
      [0.96, 0.011, 0.022],
      [1, 0.004, 0.03],
    ];
    for (let k = 1; k < stations.length; k++) {
      const [a, w0, x0] = stations[k - 1],
        [b, w1, x1] = stations[k];
      const blade = new T.CylinderGeometry(w1, w0, b - a, 6, 1, true);
      const p = blade.attributes.position;
      for (let j = 0; j < p.count; j++) {
        p.setX(j, p.getX(j) + (p.getY(j) > 0 ? x1 : x0));
      }
      blade
        .scale(1, 1, 0.36)
        .translate(0, (b + a) / 2, 0)
        .rotateZ((i * TAU) / 3);
      blades.push(paint(blade.toNonIndexed(), k === 5 ? stripe : alloy));
    }
  }
  blades.push(paint(new T.SphereGeometry(0.065, 12, 8).scale(1, 1, 1.25).toNonIndexed(), 0xdfe2dd));
  const rotor = mergeGeometries(blades);
  const spin: { fan: T.Mesh; phase: number; speed: number }[] = [];
  function tower(p: T.Vector3, h: number, yaw: number, phase: number, marked = false) {
    const towers: T.BufferGeometry[] = [];
    const r = h * 0.034;
    const put = (g: T.BufferGeometry, color: number) =>
      towers.push(paint(g.rotateY(yaw).translate(p.x, p.y, p.z).toNonIndexed(), color));
    put(new T.CylinderGeometry(r * 0.62, r, h + 1, 12).translate(0, h / 2 - 0.5, 0), alloy);
    put(new T.CylinderGeometry(r * 1.1, r * 1.14, 1.6, 12), 0x535d59);
    put(new T.CylinderGeometry(r * 1.01, r * 1.02, 0.41, 12).translate(0, 1, 0), marked ? 0xdd3826 : 0xefab2b);
    if (marked) {
      for (const fraction of [0.18, 0.29, 0.82]) {
        const band = r * (1.012 - 0.38 * fraction);
        put(new T.CylinderGeometry(band - r * 0.01, band + r * 0.01, 0.055 * h, 12, 1, true)
          .translate(0, h * fraction, 0), 0xd73120);
      }
      put(new T.BoxGeometry(0.95, 2.45, 0.3).translate(0, 1.92, r), 0x4b5c5b);
      put(new T.BoxGeometry(0.82, 2.12, 0.31).translate(0, 1.85, r), 0xb8c6ca);
    }
    put(new T.BoxGeometry(1.6 * r, 1.6 * r, r * 3.8).translate(0, h, -0.3 * r), 0xb9c0bb);
    put(new T.BoxGeometry(r, r * 0.55, r).translate(0, h, -2 * r), 0x62706f);
    put(new T.SphereGeometry(0.15, 6, 5).translate(0, h + 0.85 * r, -1.2 * r), stripe);
    const fan = new T.Mesh(rotor, shell);
    fan.scale.setScalar(h * 0.59);
    fan.position
      .set(0, h, 2.2 * r)
      .applyAxisAngle(new T.Vector3(0, 1, 0), yaw)
      .add(p);
    fan.rotation.order = 'YXZ';
    fan.rotation.y = yaw;
    spin.push({ fan, phase, speed: 14 / h });
    grid.add(cell(p), new T.Mesh(mergeGeometries(towers), shell));
    grid.add(cell(p), fan);
  }
  for (const [m, d, h, yaw] of windFarm) {
    const p = at(m, d);
    if (d < -16) p.y = -0.45;
    tower(p, h, yaw, 0.47 * m, m > 1050);
  }
  return (t: number) => {
    for (const { fan, phase, speed } of spin) fan.rotation.z = phase + t * speed;
  };
}

// Follow the rendered triangles on the steep banks. Sampling the continuous
// relief between coarse mesh columns can leave tufts hanging above the slope.
function bankSampler(course: Course, road: T.BufferGeometry) {
  const { uv, position } = road.attributes;
  const stride = uv.count / course.n;
  return (s: number, d: number) => {
    s = course.wrap(s);
    const row = Math.min(course.n - 2, Math.floor(s)), t = s - row;
    let a = row * stride, b = a + stride - 1;
    while (b - a > 1) {
      const i = (a + b) >> 1;
      if (lerp(uv.getX(i), uv.getX(i + stride), t) < d) a = i;
      else b = i;
    }
    // Each quad is split along the diagonal from the near left vertex to
    // the far right. On each side use that triangle's horizontal edge.
    const diagonal = lerp(uv.getX(a), uv.getX(b + stride), t);
    const i = d < diagonal ? a + stride : a;
    const slope = (position.getY(i + 1) - position.getY(i)) / (uv.getX(i + 1) - uv.getX(i));
    return lerp(position.getY(a), position.getY(b + stride), t) + (d - diagonal) * slope;
  };
}

export function addScenery(scene: T.Scene, course: Course, _terrain: Terrain,
  road: T.BufferGeometry, sea: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>) {
  const grid = new SceneryGrid(scene);
  const height = bankSampler(course, road);
  const r = rng(817),
    first = -course.startS + 2,
    last = 437,
    end = course.length - course.startS - 3;
  function surface(m: number, d: number) {
    const s = m + course.startS;
    const p = new T.Vector3();
    course.pointAt(s, d, p);
    p.y = height(s, d);
    return p;
  }
  function at(m: number, d: number) {
    return surface(m, vergeOffset(course.fork, m + course.startS, d));
  }
  const turn = turbines(grid, at);
  const flow = addInfrastructure(grid, course, at);
  const signals = addCoastSigns(scene, course);
  const rock = coastalRockMaterial();
  addCoastCliffs(grid, course, rock);
  addCoastReefs(grid, course, rock);
  addSurf(sea, course);
  const sedge = foliage(undergrowth(r, false), false),
    plumes = marram(r),
    shrub = foliage(undergrowth(r, true), false);
  const large = stone(1, r),
    small = stone(0, r);
  const windrowGravel = stone(0, r);
  const shadows = new Map<number, { axes: number[]; opacity: number[]; indices: number[] }>();

  // Contact darkening follows the cut of the bank, including on the sea side.
  function shadow(m: number, d: number, size: number, strength: number) {
    const index = cell(at(m, d));
    let data = shadows.get(index);
    if (!data) {
      data = { axes: [], opacity: [], indices: [] };
      shadows.set(index, data);
    }
    const { axes, opacity, indices } = data;
    const centre = axes.length / 3;
    const push = (s: number, x: number, alpha: number) => {
      const v = at(s, x);
      axes.push(v.x, v.y + 0.06, v.z);
      opacity.push(0.016, 0.024, 0.017, alpha);
    };
    push(m, d, strength);
    for (let i = 0; i < 8; i++) {
      const a = (TAU * i) / 8;
      push(m + Math.sin(a) * size, d + (Math.cos(a) + 0.12) * size * 0.88, 0);
      indices.push(centre, centre + 1 + i, centre + 1 + ((i + 1) % 8));
    }
  }
  for (const [m, d] of windFarm) if (d > -16) shadow(m, d, 4.3, 0.72);

  addShoreTrees(grid, course, at, shadow);

  function verge(from: number, to: number, side: number, canal: boolean, hill: boolean, minimum = 6.1) {
    const length = to - from;
    function nearFacility(m: number, d: number) {
      if (hill) {
        return (side > 0 && d < 11 && d > 7.4) ||
          (side > 0 && Math.abs(m - (COAST_PATH.entry - 14)) < 9) ||
          windFarm.some(([metres, offset]) => Math.hypot(m - metres, offset - d * side) < 3.1);
      }
      return canal && side > 0 && [481, 807].some(site => Math.abs(site - m) < 16);
    }
    for (let m = from; m < to; m += r.range(0.65, 2.3) * (hill ? 1.4 : 1)) {
      const d = side * r.range(minimum + 1, side < 0 ? 15 : (canal ? 17 : minimum + 5.2));
      if (nearFacility(m, Math.abs(d))) continue;
      const p = at(m, d);
      const w = r.range(0.34, Math.min(2.7, (Math.abs(d) - minimum) / 1.48));
      const y = w * r.range(0.32, 0.92);
      p.y -= y * 0.21;
      const tint = new T.Color(r.pick([0xebede9, 0xd3e4f7, 0xf0ead5])).multiplyScalar(r.range(0.5, 1.4));
      const rocks = w < 0.9 ? small : large;
      rocks.place(p, w, y, w * r.range(0.45, 1.3), r.next() * TAU, tint);
      shadow(m, d, w * 1.52, 0.81);
    }
    for (let i = 0; i < length * (canal ? 0.7 : 2.28); i++) {
      const d = side * r.range(minimum + 0.48, minimum + 2.8),
        m = r.range(from, to);
      const p = at(m, d),
        size = r.range(0.06, 0.46);
      small.place(
        p,
        size,
        size * 0.58,
        size * 0.8,
        r.next() * TAU,
        new T.Color(0xe7e5ca).multiplyScalar(r.range(0.64, 1.58)),
      );
    }

    // A clump shares its exposure, height and hue. Loose runners trail
    // downhill into bare gravel instead of outlining the entire shoulder.
    for (let origin = from; origin < to; origin += r.range(3, canal ? 11 : 7)) {
      const centre = minimum + r.range(.4, side > 0 ? 5.8 : 3.6);
      const scale = r.range(.45, 1.45), span = r.range(2.2, 8.5);
      const flowering = r.next() < (hill ? .6 : .34);
      const hue = r.pick([0xffdea0, 0xc2dcaf, 0xfff9d2, 0xabe2d1, 0xffc794]);
      const count = r.int(18, 52);
      for (let i = 0; i < count; i++) {
        const m = origin + r.range(-span, span), x = centre + r.range(-1.8, 1.8);
        if (m < from || m > to || x < minimum + .16 || nearFacility(m, x)) continue;
        const d = side * x, p = at(m, d);
        if (p.y < .12) continue;
        const bush = i < count * .18;
        const plant = bush ? shrub : flowering && r.next() < .55 ? plumes : sedge;
        const h = Math.min((x - minimum) * 1.2, scale * r.range(.45, 1) * (bush ? 1.8 : plant === plumes ? 1.1 : .76));
        p.y -= .11 + h * (bush ? .2 : .11);
        const tint = new T.Color(hue).multiplyScalar(r.range(.71, 1.31));
        plant.place(p, 1.55 * h, h, 1.55 * h, r.next() * TAU, tint);
        if (bush) shadow(m, d, h * .85, .54);
      }
    }
  }
  for (const side of [-1, 1]) {
    verge(first, last, side, false, false);
    verge(last, 1021, side, true, false, side > 0 ? 9.2 : 11.4);
  }
  verge(1021, end, -1, false, true);
  verge(1021, COAST_PATH.entry, 1, false, true);
  // Leave the steep, scoured lip of the tidal causeway bare.
  verge(COAST_PATH.entry, COAST_PATH.exit, 1, false, true, 9.4);
  verge(COAST_PATH.exit, end, 1, false, true);

  // The outer verge follows the causeway, so scatter the inner banks in
  // absolute road coordinates. Leave open stretches between windblown tufts.
  const flats = rng(1906);
  for (let m = COAST_PATH.entry + 48; m < COAST_PATH.exit - 48; m += flats.range(.65, 2.1)) {
    const across = coastOffset(m);
    if (across < 14) continue;
    const centre = flats.pick([flats.range(6.6, 9.3), flats.range(8, 15), flats.range(8, across - 6),
      across - flats.range(5, 12), across + flats.range(5, 7)]);
    const outer = centre > across;
    const tint = new T.Color(flats.pick([0xd4d7ba, 0xffefac, 0xd9e8e4])).multiplyScalar(flats.range(0.68, 1.2));
    const size = flats.range(.55, 1.55), span = flats.range(2.4, 6.7);
    const count = flats.int(17, 36);
    for (let j = 0; j < count; j++) {
      const s = m + flats.range(-span, span), d = centre + flats.range(-1.9, 1.9);
      const gap = d - coastOffset(s), edge = d - coastWidth(s);
      if (edge < 1.2 || (outer ? gap < 4.9 || gap > 7.35 : gap > -5)) continue;
      if (d < 8 && course.bars.some(bar => Math.abs(bar.s - course.startS - s) < 2)) continue;
      const p = surface(s, d);
      if (p.y < .1) continue;
      const w = Math.min(size * flats.range(.65, 1.15), (edge - .6) * .85, (Math.abs(gap) - 3.9) * .8);
      const group = j < 3 ? (w < .9 ? small : large) : j % 2 ? plumes : sedge;
      p.y -= w * .22;
      group.place(p, w, w * (group === plumes ? .98 : flats.range(.36, .8)), w, flats.next() * TAU, tint);
    }
  }

  // Crosswinds sweep loose scree against the raised inland lip of the seawall.
  // Keep each cluster beyond the prepared shoulder, and build a broad, low
  // silhouette from several shaded stones so it reads as a gravel heap at speed.
  if (course.def.id === 'COAST') {
    // Keep the rider's line legible well before contact. Pale chipped stone
    // catches the light against the darker gravel, with a denser low spine.
    // These are loose chips, not individual rigid colliders.
    const chips = batch(new T.IcosahedronGeometry(1, 0), new T.MeshLambertMaterial({ flatShading: true }));
    const scatter = rng(8412);
    const tones = [0xe8c78f, 0x7e7064, 0xcaa776, 0xf6e6c6, 0x615853];
    for (const { start, end, d, radius } of COAST_GRAVEL) {
      const count = Math.ceil((end - start) * radius * 13);
      for (let i = 0; i < count; i++) {
        const m = scatter.range(start, end);
        const offset = scatter.range(-1, 1);
        const lateral = d + offset * radius;
        const p = at(m, lateral);
        const spine = 1 - Math.abs(offset - 0.21 * Math.sin(m * 1.33));
        const size = scatter.range(0.055, 0.16) * (1 + 0.56 * spine);
        const tint = new T.Color(scatter.pick(tones)).multiplyScalar(scatter.range(0.6, 1.1));
        chips.place(p, size, size * scatter.range(0.25, 0.5), size * 0.73, scatter.next() * TAU, tint);
        if (i % 5 === 0) shadow(m, lateral, size * 2.4, 0.34);
      }
    }
    chips.add(grid);

    for (let m = first + 18; m < end - 8; m += r.range(25, 39)) {
      const side = r.next() < 0.72 ? 1 : -1;
      // Move the scree beyond the canal wall and the pipe supports.
      const setback = m > CANAL.start - 4 && m < CANAL.end + 4 ? (side < 0 ? 5.4 : 3.2) : 0;
      const d = side * (setback + r.range(7.65, 9.45));
      const count = r.int(4, 7);
      const hue = r.next() < 0.52 ? 0xc3b9a4 : 0xa99f8d;
      for (let i = 0; i < count; i++) {
        const along = r.range(-1.42, 1.42);
        const across = r.range(-0.82, 0.82);
        const width = r.range(0.38, 0.9);
        const height = r.range(0.22, 0.52) * (i === 0 ? 1.18 : 1);
        const p = at(m + along, d + across);
        p.y -= height * 0.13;
        const tint = new T.Color(hue).multiplyScalar(r.range(0.73, 1.19));
        windrowGravel.place(p, width, height, width * r.range(0.62, 1.18), r.next() * TAU, tint);
      }
      shadow(m, d, 1.9, 0.5);
    }
  }

  for (const group of [large, small, windrowGravel, shrub, sedge, plumes]) group.add(grid);
  const shade = new T.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
  });
  for (const [index, { axes, opacity, indices }] of shadows) {
    grid.add(index, new T.Mesh(indexedGeometry(axes, indices, { rgba: opacity }), shade));
  }
  return (t: number, elapsed = t) => {
    turn(t);
    flow(t);
    signals(elapsed);
  };
}
