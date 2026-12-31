import { clamp, smooth, wrapPi } from '../core/math';
import type { RunMode, TrackId } from '../data/tracks';
import { getRoute } from '../data/routes';
import { Bike, G, STOCK, idle, type Controls } from '../sim/bike';
import { Course } from '../world/course';
import { forkOffset, FORK_WIDTH, roadCentre, roadClearance } from '../world/fork';
import { Rockfalls } from '../world/rockfall';
import { buildTerrain } from '../world/terrain';

import { FallState, type FallCause, lossCause, pastEdge, STEP, stopAtEdge } from './fall';
import { LineJudge, RideStyle, roadSections, sampleRoadCue, type RoadCue } from './ride-feedback';
import { StyleBoost } from './style-boost';
import { sampleRouteEffects } from './route-effects';
import { NeonRun } from './neon-run';
import { CoastRun } from './coast-run';
import { coastOffset, COAST_PATH } from '../world/coast';
import { PineRun } from './pine-run';
import { QuarryRun } from './quarry-run';
import { pineOffset } from '../world/pine';
import { assistedSteer } from './steering';
export { STEP };

// Only the immutable authored routes are shared. Terrain samples, obstacles in
// motion, controls, scoring and all other mutable race state are per session.
const courses = new WeakMap<ReturnType<typeof getRoute>, Course>();
export function courseFor(route: ReturnType<typeof getRoute>) {
  let course = courses.get(route);
  if (!course) {
    course = new Course(route.def, [100, 220, ...route.sectors.map(s => s.end)]);
    courses.set(route, course);
  }
  return course;
}

export interface RiderInput {
  gas: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  rear: boolean;
  drift?: boolean;
  boost?: boolean;
}

export interface SectorResult {
  index: number;
  /** Seconds, including this sector's penalties. */
  time: number;
  penalty: number;
  /** Kilometres per hour at the timing gate. */
  exitSpeed: number;
}

/** All modes use the same continuous road, bike and physics tick. */
export class Session {
  readonly course: Course;
  readonly terrain: ReturnType<typeof buildTerrain>;
  readonly bike: Bike;
  readonly rockfalls: Rockfalls;
  readonly route: ReturnType<typeof getRoute>;
  get sectors() {
    return this.route.sectors;
  }
  mode: RunMode = 'full';
  startM = 0;
  endM = 0;
  sector = 0;
  results: SectorResult[] = [];
  assist = true;
  progressive = true;
  distance = 0;
  time = 0;
  recoveries = 0;
  penalty = 0;
  finished = false;
  split: number | null = null;
  exitSpeed: number | null = null;
  readonly fall = new FallState();
  hasHelmet = true;
  readonly style = new RideStyle();
  readonly styleBoost: StyleBoost;
  private readonly lines: LineJudge;
  private bumpCooldown = 0;
  impact = 0;
  private ticks = 0;
  private sectorStart = 0;
  private penaltiesAtStart = 0;
  private entered: number | null = null;
  private safe = 0;
  private turnHeld = 0;
  protected branch = false;
  readonly neon?: NeonRun;
  readonly quarry?: QuarryRun;
  readonly coast?: CoastRun;
  protected readonly pine?: PineRun;
  private crossing = false;
  private jumped = false;
  private readonly target = { x: 0, z: 0 };
  private readonly control = idle();

  constructor(id: TrackId = 'COAST') {
    this.route = getRoute(id);
    if (id === 'COAST') this.coast = new CoastRun();
    if (id === 'PINE') this.pine = new PineRun();
    const c = (this.course = courseFor(this.route));
    this.terrain = buildTerrain(c);
    this.rockfalls = new Rockfalls(c);
    this.lines = new LineJudge(roadSections(c.def, c.startS));
    this.bike = new Bike({ ...STOCK }, c, this.terrain);
    if (id === 'QUARRY') this.quarry = new QuarryRun(this.bike);
    if (id === 'NEON') this.neon = new NeonRun(this.bike);
    this.styleBoost = new StyleBoost(this.bike, this.neon);
    this.reset();
  }

  get fullCourse() {
    return this.mode === 'full' || this.mode === 'race';
  }

  get wet() {
    return this.bike.wetRear > 0 || this.bike.wetFront > 0;
  }
  get roadCue(): RoadCue | null {
    if (this.neon) return this.neon.cue(this.assist);
    const f = this.course.fork, s = this.course.startS + this.distance, d = this.bike.proj.d;
    const forest = this.pine?.cue(this.distance, d, this.assist, this.time, this.endM);
    if (forest) return forest;
    const rockfall = this.rockfalls.cue(this.quarry?.taking ? this.bike.proj.s : s, this.bike.course,
      this.quarry?.taking ? this.bike.course.finishS : this.course.startS + this.endM);
    if (rockfall) return { id: 'rockfall', kind: 'hazard', text: rockfall };
    const canyon = this.quarry?.cue(this.distance, this.assist, this.endM);
    if (this.quarry?.taking) return canyon ?? null;
    if (s >= f.start - 36 && s <= f.start + 4 && !this.branch) {
      const side = f.side > 0 ? '右' : '左';
      return { id: 'fork', kind: 'hazard', text: `岔路 · 直行走主路，${this.assist ? '点按' : ''}${side}转上断桥` };
    }
    if (this.branch || (d * f.side > this.course.hw && Math.abs(d - forkOffset(f, s)) < FORK_WIDTH)) {
      if (s < f.lip) return { id: 'bridge', kind: 'hazard', text: `断桥 ${Math.ceil(f.lip - s)} m · 对正加速` };
      if (s <= f.landing) return { id: 'jump', kind: 'surface', text: '飞越断桥' };
      if (s < f.end - 22) return { id: 'merge', kind: 'surface', text: '支路汇入主路' };
    }
    const coast = this.coast?.cue(this.bike, this.distance, this.assist, this.endM);
    if (coast) return coast;
    const road = sampleRoadCue(
      this.route.def,
      this.course.startS,
      this.distance,
      this.bike.proj.d,
      this.bike.speed,
      this.bike.surface,
      sampleRouteEffects(this.route.def.id, this.distance, this.bike.environmentTime),
      this.lines.sections,
      this.endM,
      this.bike.environmentTime,
    );
    return road?.kind === 'hazard' ? road : canyon ?? road;
  }

  reset(mode: RunMode = this.mode, sector = this.sector) {
    this.mode = mode;
    this.sector = mode === 'practice' && this.sectors[sector] ? sector : 0;
    this.safe = this.startM = this.sectors[this.sector].start;
    this.endM = this.fullCourse ? this.course.finishS - this.course.startS : this.sectors[this.sector].end;
    this.results = [];
    this.rockfalls.reset();
    this.recoveries = this.penalty = this.ticks = this.time = this.sectorStart = this.penaltiesAtStart = 0;
    this.style.reset();
    this.styleBoost.reset(mode === 'race');
    this.neon?.reset();
    this.quarry?.reset();
    this.pine?.reset();
    this.jumped = false;
    this.lines.reset();
    this.entered = this.split = this.exitSpeed = null;
    this.finished = false;
    this.fall.reset();
    this.hasHelmet = true;
    this.bike.environmentTime = 0;
    this.place();
  }

  knockDown(cause: FallCause, side: number) {
    if (this.finished || this.fall.active || (cause === 'contact' && this.fall.protected)) return;
    this.fall.begin(cause, side, this.bike.speed, this.hasHelmet);
    this.styleBoost.stop();
    this.coast?.reset();
    this.lines.interrupt();
    this.style.breakCombo(this.time);
    this.releaseTurn();
    this.impact = 0;
  }

  bump(side: number, strength: number) {
    if (this.finished || this.fall.protected) return;
    this.style.breakCombo(this.time);
    this.lines.interrupt();
    if (this.bumpCooldown > 0) return;
    this.impact = (side < 0 ? -1 : 1) * clamp(strength, 0.1, 1);
    this.bumpCooldown = 0.42;
  }

  recover() {
    if (this.finished || this.fall.active) return;
    this.lines.interrupt();
    this.style.breakCombo(this.time);
    this.respawn();
  }

  private respawn() {
    // Charge the displayed amount before reset clears the accepted rise taps.
    this.penalty += this.fall.penalty;
    this.fall.reset(true);
    this.recoveries++;
    this.time = this.ticks * STEP + this.penalty;
    this.place();
  }

  private place() {
    this.styleBoost.stop();
    this.impact = this.bumpCooldown = 0;
    this.turnHeld = 0;
    this.branch = this.crossing = false;
    if (this.pine) this.pine.taking = false;
    this.coast?.reset();
    if (this.neon && this.recoveries) {
      this.neon.respawn();
      this.safe = Math.max(this.sectors[this.sector].start, this.neon.safe);
    }
    this.distance = this.safe;
    if (this.quarry?.restore(this.safe)) return;
    this.bike.place(this.course.startS + this.safe, 0);
  }

  private stick(direction: number, rear: boolean) {
    const v = Math.max(0, this.bike.vT);
    // Approximate a short thumbstick throw on a tapped key. A held key
    // still gets the full range, with no delay on release or reversal.
    if (!direction || direction * this.turnHeld < 0) this.turnHeld = 0;
    this.turnHeld = clamp(this.turnHeld + direction * STEP, -7, 7);
    if (this.progressive && direction && !rear) {
      // The input curve is shared. Assistance only adds a small line correction.
      const weight = smooth(3, 19, v) * 0.78;
      direction *= 1 - weight * (1 - smooth(0.025, 0.32, Math.abs(this.turnHeld)));
    }
    return direction;
  }

  private selectRoute(direction: number, rear: boolean) {
    const b = this.bike;
    const f = this.course.fork, s = b.proj.s;
    const m = s - b.course.startS;
    const fresh = this.turnHeld * direction <= 0 ? direction : 0;
    this.pine?.select(m, this.assist, fresh, !!this.control.drift || rear);
    this.coast?.select(m, this.assist, fresh, !!this.control.drift || rear);
    this.quarry?.select(m, this.assist, fresh, !!this.control.drift || rear);
    // Only a fresh steering input selects a fork. Holding a key from the
    // previous corner must never silently switch roads.
    if (!this.assist || s >= f.end || s < f.start - 36) this.branch = false;
    else if (s <= f.start + 4 && (this.control.drift || rear)) this.branch = false;
    else if (s <= f.start + 4 && direction && this.turnHeld * direction <= 0) {
      this.branch = direction === f.side;
    }
  }

  // Pure pursuit as in Riding Dirty's Driver. The preview follows the
  // selected road, but only a fraction of the correction reaches the bars.
  protected lineSteer(lane: number, direction: number) {
    const b = this.bike, f = this.course.fork, s = b.proj.s;
    const v = Math.max(0, b.vT), m = s - b.course.startS;
    const technical = this.pine?.taking, shortcut = this.coast?.taking;
    const trail = this.quarry?.leaving;
    const look = trail ? 3.5 + v * .34 : 4.0 + v * 0.44;
    // Apply the same preview distance in metres on the shorter inside arc.
    const offset = shortcut ? coastOffset(m) : technical ? pineOffset(m) : 0;
    const ahead = look / Math.max(.3, 1 - this.course.k[b.proj.i] * offset);
    const centre = shortcut ? coastOffset(m + ahead) : technical ? pineOffset(m + ahead) : this.branch ? forkOffset(f, s + look) : 0;
    const p = trail ? this.quarry!.aim(ahead, lane, this.target)
      : this.course.pointAt(s + ahead, lane + centre, this.target);
    // Pursue the intended line in the direction of travel while the tail
    // swings out. Aiming with the chassis would fight the rider's drift.
    const heading = b.yaw - b.drift * Math.atan2(b.vL, Math.max(v, 4));
    const error = wrapPi(Math.atan2(b.x - p.x, b.z - p.z) - heading);
    const rate = Math.min(v / 3.6, (G * 0.82) / Math.max(v, 3.5), 3);
    const pursuitGain = direction || this.branch || technical || shortcut || trail ? 1 : 0.8;
    const turn = (-2 * pursuitGain * Math.sin(error) * Math.max(v, 3)) / look;
    return clamp(turn / Math.max(rate, 0.2), -1, 1);
  }

  protected drive(u: Controls, direction: number, boost: boolean) {
    if (this.neon) {
      this.neon.control(u, direction, this.assist ? 'assisted' : 'manual', boost);
    } else {
      u.steer = this.assist ? assistedSteer(this.bike, u, direction, this.lineSteer(0, direction)) : direction;
      this.styleBoost.control(boost);
    }
  }

  get onCauseway() {
    const { s, d } = this.bike.proj;
    return !!this.coast && d > this.course.hw && Math.abs(d - coastOffset(s - this.course.startS)) <= COAST_PATH.width;
  }

  get lateral() {
    if (this.neon) return this.bike.proj.d;
    const { course: c, proj: { s, d } } = this.bike;
    return d - roadCentre(c.fork, s, d, c.hw);
  }

  private get clearance() {
    const { course: c, proj: { s, d } } = this.bike;
    return this.neon?.clearance ?? this.quarry?.clearance ?? roadClearance(c.fork, s, d, c.hw, !this.assist);
  }

  get nearEdge() {
    return this.clearance < .92;
  }

  /** Signed seconds of uninterrupted player steering, before any assistance. */
  get turnDuration() {
    return this.turnHeld;
  }

  releaseTurn() {
    this.neon?.release();
    this.turnHeld = 0;
  }

  step(input: RiderInput, rivalS = -Infinity) {
    if (this.finished) return;
    this.styleBoost.collect(this.style, this.distance);
    this.impact = 0;
    this.bumpCooldown = Math.max(0, this.bumpCooldown - STEP);
    this.time = ++this.ticks * STEP + this.penalty;
    this.bike.environmentTime = this.ticks * STEP;
    this.rockfalls.step(STEP, Math.max(this.bike.proj.s, rivalS));
    this.bike.events.length = 0;
    const restore = this.fall.tick();
    if (this.fall.active) {
      if (restore) this.respawn();
      return;
    }
    const b = this.bike,
      c = this.course,
      u = this.control;
    u.throttle = input.gas && !input.brake && !input.rear ? 1 : 0;
    u.brake = Number(input.brake);
    u.rearBrake = input.rear;
    const direction = Number(input.right) - Number(input.left);
    u.drift = input.drift;
    u.driftSide = direction;
    if (!this.neon) this.selectRoute(direction, input.rear);
    this.drive(u, this.stick(direction, input.rear), !!input.boost);
    b.spec.assist = this.assist ? STOCK.assist : 0;
    b.environmentTime = (this.ticks - 1) * STEP;
    const priorD = b.proj.d, local = b.proj.s - b.course.startS;
    b.step(STEP, u);
    b.course.project(b.x, b.z, b.proj.i, b.proj, 3);
    const prior = this.distance;
    // A rival can push the bike across a portal after the last step. The
    // projection already includes the push, the timing cursor does not.
    const before = this.neon?.path === 'main' && Math.abs(prior - local) < 1 ? prior : local;
    this.distance = this.neon?.advance(before) ?? this.quarry?.advance(this.assist) ?? b.proj.s - c.startS;
    const clearance = this.clearance;
    const skipped = this.neon && this.distance >= this.endM && this.endM === c.finishS - c.startS &&
      this.neon.checkpoint !== 'C';
    const loss = this.neon?.bridgeFall ? 'bridge' : skipped ? 'loss' : (this.assist || this.neon) && pastEdge(clearance) ? 'edge'
      : this.rockfalls.hits(b) ? 'rockfall' : lossCause(b, clearance);
    if (loss || this.distance < this.sectors[this.sector].start - 2) {
      this.distance = clamp(this.distance, this.sectors[this.sector].start, this.endM - 0.01);
      if (loss === 'edge') {
        this.knockDown('edge', this.quarry?.stopAtEdge(clearance) ?? stopAtEdge(b, clearance));
      } else {
        this.knockDown(loss ?? 'loss', loss === 'loss' ? b.steer || -b.proj.d : -b.proj.d);
      }
      return;
    }
    this.distance = Math.max(this.sectors[this.sector].start, this.distance);
    this.coast?.update(b, STEP, input.gas, input.brake || input.rear);
    const clean = this.style.update(b.events, this.time);
    const hit = this.pine?.cross(b, prior, this.distance, priorD, this.time, this.style);
    if (hit) {
      this.impact = hit * .78;
      this.lines.interrupt();
    } else if (this.quarry?.taking || !clean) {
      this.lines.interrupt();
    } else {
      this.lines.step(b, prior, this.distance, direction, this.time, this.style);
    }
    // Count only forward crossings and interpolate within the last physics tick.
    const passed = (at: number) => prior < at && this.distance >= at;
    const f = c.fork;
    if (passed(f.lip - c.startS)) this.crossing = Math.abs(b.proj.d - forkOffset(f, f.lip)) < FORK_WIDTH;
    if (this.crossing && b.proj.s > f.landing && b.grounded) {
      if (!this.jumped && Math.abs(b.proj.d - forkOffset(f, b.proj.s)) < FORK_WIDTH) {
        this.style.award('line', '飞越断桥', 250, this.time);
        this.jumped = true;
      }
      this.crossing = false;
    }
    const clock = (at: number) => this.time - (STEP * (this.distance - at)) / (this.distance - prior);
    const { bend } = this.sectors[this.sector];
    if (this.entered === null && passed(bend.start)) {
      this.entered = clock(bend.start);
      this.safe = bend.start;
    }
    if (this.entered !== null && this.split === null && passed(bend.end)) {
      this.split = clock(bend.end) - this.entered;
      this.exitSpeed = b.speed * 3.6;
      this.safe = bend.end;
    }
    const end = this.sectors[this.sector].end;
    if (passed(end)) {
      const crossed = clock(end);
      this.results.push({
        index: this.sector,
        time: crossed - this.sectorStart,
        penalty: this.penalty - this.penaltiesAtStart,
        exitSpeed: b.speed * 3.6,
      });
      if (end === this.endM) {
        this.time = this.results.reduce((sum, result) => sum + result.time, 0);
        this.distance = end;
        this.finished = true;
        return;
      }
      this.sector++;
      this.sectorStart = crossed;
      this.penaltiesAtStart = this.penalty;
      this.safe = end;
    }
    if (!this.neon && b.gF && b.gR && Math.abs(b.proj.d) < b.course.hw - 1 && this.distance > this.safe + 10)
      this.safe = Math.floor(this.distance);
  }
}
