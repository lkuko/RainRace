import { lerp, Noise2, smooth } from '../core/math';
import type { SurfaceKind } from '../data/tracks';
import type { Course, Proj } from './course';
import { onGravel } from './gravel';
import { mainWidth, sideRoad, FORK_WIDTH } from './fork';
import { PINE } from './pine';
import { NEON_BRIDGE, bridgeReach } from './neon-bridge';

const TILE = 64, FINE = 0.5, S8 = 8;
const FN = 129, CN = 33; // Samples per tile edge at 0.5 and 2 m spacing.
interface Tile {
  x: number;
  z: number;
  near?: number[];
  fine?: Float32Array;
  coarse?: Float32Array;
}

/** Height `r` cut into benches of `step` metres: level ground, then a face, steepest at its top edge, over the last `face` of each step. */
const benches = (r: number, step: number, face: number) => {
  const q = r / step + 0.4, i = Math.floor(q), f = q - i;
  return (i + 0.06 * Math.min(1, f / (1 - face)) + 0.94 * Math.max(0, (f - 1 + face) / face) ** 1.35) * step;
};

/** Ground carved from biome relief plus the course. Physics and rendering read the same samples. */
export class Terrain {
  readonly x0: number;
  readonly z0: number;
  readonly nx: number;
  readonly nz: number;
  private readonly noise: Noise2;
  private readonly noise2: Noise2;
  private readonly grid: (Tile | undefined)[] = [];
  private lastTx = NaN;
  private lastTz = NaN;
  private lastTile: Tile | undefined;
  private readonly deckPoint = { s: 0, d: 0, i: 0 };
  // coarse influence lattice (8 m) for the height the course pulls the land to, filled in as it is needed
  private readonly gx: number;
  private readonly gz: number;
  private readonly gw: number;
  private readonly gh: number;
  private readonly gH: Float32Array;
  /** Distance to the course, -1 where not worked out yet. */
  private readonly gD: Float32Array;

  // The course is shared. Each terrain tracks its rider's bridge and deck.
  get bridgeLift() { return this.sampleLift?.(0) ?? 0; }

  sampleLift?: (ahead: number) => number;
  deckHint?: Readonly<Proj>;

  constructor(readonly course: Course, private readonly prepared = false) {
    const c = course, m = c.def.margin;
    this.noise = new Noise2(c.def.seed);
    this.noise2 = new Noise2(c.def.seed + 77);
    let ax = 1e9, az = 1e9, bx = -1e9, bz = -1e9;
    for (let i = 0; i < c.n; i++) {
      ax = Math.min(ax, c.x[i]);
      bx = Math.max(bx, c.x[i]);
      az = Math.min(az, c.z[i]);
      bz = Math.max(bz, c.z[i]);
    }
    this.x0 = Math.floor((ax - m) / TILE);
    this.z0 = Math.floor((az - m) / TILE);
    this.nx = Math.ceil((bx + m) / TILE) - this.x0;
    this.nz = Math.ceil((bz + m) / TILE) - this.z0;
    this.gx = this.x0 * TILE - S8 * 2;
    this.gz = this.z0 * TILE - S8 * 2;
    this.gw = (this.nx * TILE) / S8 + 5;
    this.gh = (this.nz * TILE) / S8 + 5;
    this.gH = new Float32Array(this.gw * this.gh);
    this.gD = new Float32Array(this.gw * this.gh).fill(-1);
    if (!prepared) return;
    // Keep the authored station order so equal-distance terrain picks the
    // earlier sample deterministically.
    for (let i = 0; i < c.n; i++) {
      const extra = Math.abs(sideRoad(c.fork, i));
      const reach = Math.max(c.hw + 24, extra + 12);
      const a = Math.floor((c.x[i] - reach) / TILE), b = Math.floor((c.x[i] + reach) / TILE);
      const e = Math.floor((c.z[i] - reach) / TILE), f = Math.floor((c.z[i] + reach) / TILE);
      for (let tx = a; tx <= b; tx++) for (let tz = e; tz <= f; tz++) {
        const tile = this.tile(tx, tz);
        if (tile) (tile.near ??= []).push(i);
      }
    }
  }

  private tile(tx: number, tz: number) {
    if (tx === this.lastTx && tz === this.lastTz) return this.lastTile;
    const i = tx - this.x0, j = tz - this.z0;
    const tile = i < 0 || j < 0 || i >= this.nx || j >= this.nz
      ? undefined
      : this.grid[i * this.nz + j] ??= { x: tx * TILE, z: tz * TILE };
    this.lastTx = tx;
    this.lastTz = tz;
    this.lastTile = tile;
    return tile;
  }

  private influenceAt(x: number, z: number) {
    let sw = 0, sh = 0, d2 = 1e12;
    const c = this.course, cut = c.def.id === 'QUARRY';
    for (let i = 0; i < c.n; i += 6) {
      const dx = x - c.x[i], dz = z - c.z[i];
      const q = dx * dx + dz * dz;
      if (q < d2) d2 = q;
      // quarry roads stand on their own level, so the land between two of them breaks into a face
      const w = cut ? 1 / (q + 40) ** 4 : 1 / ((q + 60) * Math.sqrt(q + 60));
      sw += w;
      sh += w * c.y[i];
    }
    return { h: sh / sw, d: Math.sqrt(d2) };
  }

  private influence(k: number) {
    const r = this.influenceAt(this.gx + (k % this.gw) * S8, this.gz + Math.floor(k / this.gw) * S8);
    this.gH[k] = r.h;
    this.gD[k] = r.d;
  }

  /** Natural land without the course cut into it. Defined everywhere (used for the horizon too). */
  land(x: number, z: number): number {
    const u = (x - this.gx) / 8, v = (z - this.gz) / 8;
    let h: number, d: number;
    if (u >= 0 && v >= 0 && u < this.gw - 1 && v < this.gh - 1) {
      const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * this.gw + i, w = this.gw;
      if (this.gD[k] < 0) this.influence(k);
      if (this.gD[k + 1] < 0) this.influence(k + 1);
      if (this.gD[k + w] < 0) this.influence(k + w);
      if (this.gD[k + w + 1] < 0) this.influence(k + w + 1);
      const bl = (g: Float32Array) => lerp(lerp(g[k], g[k + 1], a), lerp(g[k + w], g[k + w + 1], a), b);
      h = bl(this.gH);
      d = bl(this.gD);
    } else {
      const r = this.influenceAt(x, z);
      h = r.h;
      d = r.d;
    }
    const n = this.noise, m = this.noise2;
    const far = smooth(16, 95, d), wide = smooth(60, 420, d);
    switch (this.course.def.id) {
      case 'QUARRY': {
        // worked faces above and below the haul road
        const r = (n.fbm(x / 170, z / 170, 4) * 30 + 9) * smooth(14, 70, d) + wide * (n.fbm(x / 420 + 9, z / 420, 3) * 60 + 6);
        const rough = n.fbm(x / 21, z / 21, 3);
        return h + lerp(r, benches(r + rough * 1.6, 11, 0.11), 0.94 * smooth(15, 34, d)) + rough * 0.7 * smooth(8, 40, d) + m.at(x / 6, z / 6) * 0.16;
      }
      case 'PINE': {
        const r = n.fbm(x / 210, z / 210, 4) * 34 * far + wide * (m.ridge(x / 520, z / 520, 4) * 150 - 42);
        return h + r + n.fbm(x / 26, z / 26, 3) * 1.7 * smooth(7, 34, d) + m.at(x / 5, z / 5) * 0.14;
      }
      default: {
        const dune = Math.pow(Math.abs(n.fbm(x / 120, z / 120, 3)), 0.8) * 9;
        const r = (dune - 1.5) * far + wide * (n.fbm(x / 380, z / 380, 3) * 26 + 5), rough = n.fbm(x / 18, z / 18, 3);
        // red rock ledges break out of the sand in places
        const ledge = smooth(-0.3, -0.05, m.fbm(x / 210, z / 210, 2)) * smooth(20, 44, d);
        return h + lerp(r, benches(r * 2.4 + rough, 4.6, 0.13), ledge) + rough * 0.75 * smooth(8, 40, d) + m.at(x / 5, z / 5) * 0.12;
      }
    }
  }

  // Only evaluate the four corners a tyre or camera needs. Float32
  // rounding at each stage keeps existing tracks and replays compatible.
  private coarse(t: Tile, a: number, b: number) {
    const grid = t.coarse ??= new Float32Array(CN * CN).fill(NaN);
    const k = b * CN + a;
    if (Number.isNaN(grid[k])) grid[k] = this.land(t.x + a * 2, t.z + b * 2);
    return grid[k];
  }

  private raw(t: Tile, a: number, b: number, soften: boolean): number {
    const x = t.x + a * FINE, z = t.z + b * FINE, c = this.course, list = t.near!;
    let best = 0, bd = Infinity;
    for (let k = 0; k < list.length; k++) {
      const i = list[k], dx = x - c.x[i], dz = z - c.z[i], q = dx * dx + dz * dz;
      if (q < bd) { bd = q; best = k; }
    }
    const i = list[best], dx = x - c.x[i], dz = z - c.z[i], ad = Math.sqrt(bd);
    const d = -dx * c.tz[i] + dz * c.tx[i];
    const scale = c.fork.coastStart !== undefined && d > 5 ? Math.max(.3, 1 - c.k[i] * d) : 1;
    const s = i + (dx * c.tx[i] + dz * c.tz[i]) / scale;
    // A deck owns the connected road corridor, not the whole hinted strip
    // across the map. Beyond the corridor it blends back into natural land.
    const deck = !!c.def.deck;
    const bank = deck ? c.hw + 24
      : Math.max(mainWidth(c.fork, s, c.hw) + 3.2, Math.sign(d) * sideRoad(c.fork, s) + FORK_WIDTH + 1);
    const outer = deck ? bank + 8 : Math.max(c.hw + 19, bank + 7);
    let h = ad < outer ? c.surface(s, deck ? d : d < 0 ? -ad : ad) : 0;
    if (ad > bank) {
      const u = a / 4, v = b / 4, m = Math.min(CN - 2, Math.floor(u)), n = Math.min(CN - 2, Math.floor(v));
      const base = lerp(
        lerp(this.coarse(t, m, n), this.coarse(t, m + 1, n), u - m),
        lerp(this.coarse(t, m, n + 1), this.coarse(t, m + 1, n + 1), u - m), v - n);
      h = lerp(h, base, smooth(bank, outer, ad));
    }
    if (deck && ad <= bank) return c.surface(s, d);
    h = Math.fround(h);
    if (deck) return h;
    // Smoothing always reads unfiltered neighbours, regardless of query order.
    const lateral = Math.abs(Math.fround(d));
    if (soften && ad <= 40 && lateral >= c.hw + 2.4 && a && b && a < FN - 1 && b < FN - 1) {
      const avg = (this.raw(t, a - 1, b, false) + this.raw(t, a + 1, b, false)
        + this.raw(t, a, b - 1, false) + this.raw(t, a, b + 1, false)) * .25;
      h = lerp(h, avg, smooth(c.hw + 2.4, c.hw + 6, lateral) * .7);
    }
    return h;
  }

  height(x: number, z: number, ahead = 0): number {
    const c = this.course, gap = c.def.deckGap;
    const crossing = c.def.overpass;
    if (crossing && this.deckHint) {
      // A height tile cannot represent two roads at one XZ. Pick the arm
      // from the rider's progress, then project the wheel or camera onto it.
      const m = this.deckHint.i - c.startS;
      const at = m < (crossing.lower + crossing.upper) / 2 ? crossing.lower : crossing.upper;
      // Cover the crossing plus the camera and both wheels. Away from
      // this area the ordinary half-metre height cache is unambiguous.
      if (Math.abs(m - at) < 52) {
        const anchor = c.startS + at;
        const p = c.project(x, z, anchor, this.deckPoint, 36);
        if (Math.abs(p.s - anchor) < 32 && Math.abs(p.d) < c.hw + 8) return c.surface(p.s, p.d);
      }
    }
    if (c.def.bascule && this.sampleLift) {
      // The A–B canal is straight. Reject the rest of the map before
      // evaluating the moving surface, never bake it into a terrain tile.
      const i = c.startS + NEON_BRIDGE.entry;
      const dx = x - c.x[i], dz = z - c.z[i];
      const run = dx * c.tx[i] + dz * c.tz[i];
      if (run >= -1 && run <= 2 * NEON_BRIDGE.span + 1 && Math.abs(dx * c.tz[i] - dz * c.tx[i]) < 12)
        return c.surface(i + run, 0, this.sampleLift(ahead));
    }
    // Avoid an invisible ramp from the height filter at both jump lips.
    if (gap) {
      const start = c.startS + gap.lip, end = c.startS + gap.landing;
      const mid = Math.round((start + end) / 2);
      const p = c.project(x, z, mid, this.deckPoint, end - mid + 4);
      if (p.s > start - 2 && p.s < end + 2 && Math.abs(p.d) <= c.hw + 24) return c.surface(p.s, p.d);
    }
    const t = this.prepared && this.tile(Math.floor(x / TILE), Math.floor(z / TILE));
    if (!t) return this.land(x, z);
    const n = t.near ? FN : CN, inv = t.near ? 2 : .5;
    const u = (x - t.x) * inv, v = (z - t.z) * inv;
    const i = Math.min(n - 2, Math.floor(u)), j = Math.min(n - 2, Math.floor(v));
    const a = u - i, b = v - j, k = j * n + i;
    if (!t.near) {
      return (this.coarse(t, i, j) * (1 - a) + this.coarse(t, i + 1, j) * a) * (1 - b)
        + (this.coarse(t, i, j + 1) * (1 - a) + this.coarse(t, i + 1, j + 1) * a) * b;
    }
    const arr = t.fine ??= new Float32Array(FN * FN).fill(NaN);
    if (Number.isNaN(arr[k])) arr[k] = this.raw(t, i, j, true);
    if (Number.isNaN(arr[k + 1])) arr[k + 1] = this.raw(t, i + 1, j, true);
    if (Number.isNaN(arr[k + n])) arr[k + n] = this.raw(t, i, j + 1, true);
    if (Number.isNaN(arr[k + n + 1])) arr[k + n + 1] = this.raw(t, i + 1, j + 1, true);
    return (arr[k] * (1 - a) + arr[k + 1] * a) * (1 - b) + (arr[k + n] * (1 - a) + arr[k + n + 1] * a) * b;
  }

  normal(x: number, z: number, out: { x: number; y: number; z: number }, e = 0.45) {
    let dx = this.height(x + e, z) - this.height(x - e, z), dz = this.height(x, z + e) - this.height(x, z - e);
    // A probe across the discontinuity is measuring the drop to the
    // other deck, not the normal of the asphalt supporting this wheel.
    if (this.course.def.bascule && this.sampleLift) {
      // A real leaf can be steeper than 45 degrees. Only the central void
      // is a discontinuity. Use the exact plane on either side of it.
      const c = this.course, i = c.startS + NEON_BRIDGE.entry;
      const along = x - c.x[i], across = z - c.z[i];
      const run = along * c.tx[i] + across * c.tz[i];
      if (run > 0 && run < NEON_BRIDGE.span * 2 && Math.abs(along * c.tz[i] - across * c.tx[i]) < 12) {
        const lift = this.bridgeLift, reach = bridgeReach(lift);
        const grade = run <= reach ? lift / reach : run >= 2 * NEON_BRIDGE.span - reach ? -lift / reach : 0;
        dx = 2 * e * grade * c.tx[i];
        dz = 2 * e * grade * c.tz[i];
      }
    } else if (this.course.def.deckGap) {
      if (Math.abs(dx) > 2 * e) dx = 0;
      if (Math.abs(dz) > 2 * e) dz = 0;
    }
    const l = 1 / Math.hypot(dx, 2 * e, dz);
    out.x = -dx * l;
    out.y = 2 * e * l;
    out.z = -dz * l;
    return out;
  }

  surfaceAt(p: Proj, slope: number): SurfaceKind {
    if (this.course.def.deck) return 'PACKED';
    const ad = Math.abs(p.d), hw = mainWidth(this.course.fork, p.s, this.course.hw);
    if (this.course.def.id === 'COAST' && onGravel(p.s - this.course.startS, p.d)) return 'SCREE';
    if (ad < hw + 0.3) return this.course.kind[p.i];
    const gap = Math.abs(p.d - sideRoad(this.course.fork, p.s));
    if (gap < FORK_WIDTH + .3) {
      if (this.course.def.id === 'PINE' && p.d > 0) return gap < PINE.width ? 'LOAM' : 'LOOSE';
      return 'PACKED';
    }
    if (ad < hw + 2.6) return 'LOOSE';
    if (slope > 0.55) return 'ROCK';
    return this.course.def.id === 'PINE' ? 'GRASS' : 'LOOSE';
  }
}

export const buildTerrain = (c: Course) => new Terrain(c, true);
