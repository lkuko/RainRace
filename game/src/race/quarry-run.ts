import { clamp } from '../core/math';
import type { Bike, Controls } from '../sim/bike';
import { cutMetres, QUARRY, quarryClearance, quarryCut, timingMetres } from '../world/quarry-route';
import { buildTerrain, type Terrain } from '../world/terrain';
import { stopAtEdge } from './fall';
import type { RoadCue } from './ride-feedback';

const { split, merge, brakes, water, dust } = QUARRY;
const junctionLength = 38;

/** Both paths report progress at the same timing gates. Only the tyres,
 * steering preview and local hazards follow the trail's shorter arc. */
export class QuarryRun {
  readonly main;
  readonly cut;
  private readonly mainTerrain;
  private cutTerrain?: Terrain;
  private selected = false;
  private missed = false;
  private readonly probe = { s: 0, d: 0, i: 0 };
  private readonly shoulder = { x: 0, z: 0 };
  private readonly look;

  constructor(private readonly b: Bike) {
    this.main = b.course;
    this.look = { c: this.main, s: 0 };
    this.mainTerrain = b.terrain;
    this.cut = quarryCut(this.main);
  }
  get taking() { return this.b.course === this.cut; }
  get leaving() { return this.selected || this.taking; }

  reset() {
    this.selected = this.missed = false;
    if (this.taking) this.b.followCourse(this.main, this.mainTerrain, this.main.startS);
  }

  restore(safe: number) {
    if (this.taking && safe > split && safe < merge) {
      this.b.place(this.cut.startS + cutMetres(this.cut, safe), 0);
      return true;
    }
    this.reset();
    return false;
  }

  select(m: number, assist: boolean, fresh: number, busy: boolean) {
    if (this.taking) return;
    if (!assist || busy || m < split - 60 || m > split) this.selected = false;
    else if (fresh) {
      // A late tap across the haul road must leave enough room to get
      // below 90 km/h by the fork. Preserve steering if the turn is missed.
      this.missed = fresh < 0 && !this.selected && !this.canTurn(m);
      this.selected = fresh < 0 && !this.missed;
    }
    if (!assist || m < split - 60 || m > split + 20) this.missed = false;
  }

  private canTurn(m: number) {
    const v = Math.max(0, this.b.vT);
    return v * v <= 25 ** 2 + 2 * 9 * (split - m);
  }

  /** Preview the actual centreline through each end of the trail. */
  private preview(ahead: number) {
    const s = this.b.proj.s + ahead;
    const out = this.look;
    if (this.selected && s >= this.main.startS + split) {
      out.c = this.cut;
      out.s = s - this.main.startS - split + this.cut.startS;
    } else if (this.taking && s >= this.cut.finishS) {
      out.c = this.main;
      out.s = this.main.startS + merge + s - this.cut.finishS;
    } else {
      out.c = this.b.course;
      out.s = s;
    }
    return out;
  }

  aim(ahead: number, d: number, out: { x: number; z: number }) {
    const { c, s } = this.preview(ahead);
    return c.pointAt(s, d, out);
  }

  limit(u: Controls) {
    const speed = this.b.vT;
    if (speed < 10) return;
    // Reserve some tyre grip for corrections on loose dirt. Project the
    // braking distance backwards from each corner, including the split.
    let limit = Infinity;
    for (let ahead = 0; ahead <= 66; ahead += 3) {
      const { c, s } = this.preview(ahead);
      const curvature = Math.abs(c.k[c.idx(Math.round(s))]);
      if (curvature < .008) continue;
      limit = Math.min(limit, 7.5 / curvature + 12 * Math.max(0, ahead - 5));
    }
    if (speed * speed <= limit) return;
    u.throttle = 0;
    const excess = speed - Math.sqrt(limit);
    if (!u.drift || excess > 1.6) u.brake = Math.max(u.brake, clamp(excess * .55, 0, .8));
  }

  private enter(local: number) {
    this.selected = this.missed = false;
    this.b.followCourse(this.cut, this.cutTerrain ??= buildTerrain(this.cut), this.cut.startS + local);
  }

  // The two roads turn away from each other. A late turn can leave the
  // tyres on the haul road even though steering was aimed at the trail.
  private returnToMainIfMissed() {
    const { b, main, cut, probe, shoulder } = this;
    const { s: at, d } = this.onMain();
    if (quarryClearance(main, at, d) <= 0) return false;
    main.pointAt(at, -main.hw, shoulder);
    cut.project(shoulder.x, shoulder.z, b.proj.i, probe, 12);
    if (quarryClearance(cut, probe.s, probe.d) > 0 || probe.d < 0) return false;
    b.followCourse(main, this.mainTerrain, at);
    return true;
  }

  advance(assist: boolean) {
    const { b, main, cut } = this;
    const m = b.proj.s - b.course.startS;
    if (this.taking) {
      if (b.proj.s >= cut.finishS) {
        b.followCourse(main, this.mainTerrain, main.startS + merge);
        return b.proj.s - main.startS;
      }
      if (m <= junctionLength && b.proj.d > 0 && quarryClearance(cut, b.proj.s, b.proj.d) <= 0
          && this.returnToMainIfMissed()) return b.proj.s - main.startS;
      return timingMetres(cut, m);
    }
    if (m < split || m > split + junctionLength) return m;
    if (assist && this.selected) this.enter(m - split);
    else if (b.proj.d <= -main.hw) {
      // A rider holding a straight line on the left is still on the main road.
      // Switch before testing the edge when the tyres actually enter the trail.
      const p = this.atEntrance();
      if (quarryClearance(cut, p.s, p.d) > 0) this.enter(p.s - cut.startS);
    }
    return this.taking ? timingMetres(cut, b.proj.s - cut.startS) : m;
  }

  get clearance() {
    const { b, cut, main } = this;
    const { course: c, proj: { s, d } } = b;
    const own = quarryClearance(c, s, d);
    if (own > 1) return own;
    if (!this.taking) {
      // Suppress an edge warning while the left turn is still open.
      // advance() handles the actual crossing before collision checks.
      const m = s - main.startS;
      if (own <= 0 || d >= 0 || m < split || m > split + junctionLength) return own;
      const p = this.atEntrance();
      return Math.max(own, quarryClearance(cut, p.s, p.d));
    }
    if (s > c.startS + junctionLength && s < c.finishS - junctionLength) return own;
    const p = this.onMain();
    return Math.max(own, quarryClearance(this.main, p.s, p.d));
  }

  private atEntrance() {
    return this.cut.project(this.b.x, this.b.z, this.cut.startS + 20, this.probe, 24);
  }

  private onMain() {
    const at = this.main.startS + (this.b.proj.s <= this.cut.startS + junctionLength ? split : merge);
    return this.main.project(this.b.x, this.b.z, at, this.probe, junctionLength + 8);
  }

  stopAtEdge(clearance: number) {
    const { b, cut, main } = this;
    if (!this.taking || clearance <= quarryClearance(cut, b.proj.s, b.proj.d)) return stopAtEdge(b, clearance);
    // Correct along the main road's normal while keeping the trail's timing and terrain.
    const p = this.onMain(), side = Math.sign(p.d);
    b.x -= main.tz[p.i] * side * clearance;
    b.z += main.tx[p.i] * side * clearance;
    cut.project(b.x, b.z, b.proj.i, b.proj, 4);
    return -side;
  }

  cue(m: number, assist: boolean, end: number): RoadCue | null {
    const cue = (id: string, text: string, kind: RoadCue['kind'] = 'hazard') => ({ id, text, kind });
    if (this.taking) {
      const left = this.cut.finishS - this.b.proj.s;
      if (end < merge && cutMetres(this.cut, end) + this.cut.startS - this.b.proj.s < 42)
        return cue('cut-finish', '窄路冲刺 · 穿过前方拱门', 'surface');
      return left < 60 ? cue('cut-merge', '窄路汇合 · 留意右侧来车')
        : cue('cut', '窄捷径 · 沿紫色路桩行驶', 'surface');
    }
    if (assist && (this.missed || (!this.selected && m >= split - 60 && m < split && !this.canTurn(m))))
      return cue('cut-entry', '车速过高 · 直行跟白桩');
    if (m >= split - 60 && m < split) return cue('cut-entry', this.selected ? '捷径跟紫桩 · 减速防落石'
      : `${assist ? '点按左转' : '减速左转'}跟紫桩 · 直行跟白桩`);
    for (const mark of brakes) if (m >= mark - 36 && m < mark + 12)
      return cue('brake-' + mark, mark === brakes[0] ? '红线减速 · 前方长左弯' : '红线减速 · 前方尘雾弯');
    if (m >= water[0] - 30 && m <= water[1])
      return cue('wash', '积水带 · 沿干燥边缘通过', 'surface');
    if (m >= dust[0] - 10 && m <= dust[1]) return cue('dust-bend', '尘雾弯 · 跟随橙色箭头', 'dust');
    return null;
  }
}
