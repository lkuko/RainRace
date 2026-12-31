import { clamp, damp, smooth, wrapPi } from '../core/math';
import { COM_H, FRONT_REACH, G, SAG, WHEELBASE, type Bike, type Controls } from '../sim/bike';
import { NEON, neonRoads, neonWidth, returnHudOpacity, spiral, turnHudOpacity, waveBends, type NeonPath } from '../world/neon';
import { NEON_BRIDGE, NeonBridge, bridgeReach, type NeonBridgeState } from '../world/neon-bridge';
import { buildTerrain, type Terrain } from '../world/terrain';
import { STEP } from './fall';
import { junctions, onArm } from './neon-junctions';
import { PrecisionRun } from './neon-gates';
import { assistedSteer } from './steering';
import type { RoadCue } from './ride-feedback';

const { A, B, C, D, lip, landing, split, yellowMerge, signal, charge, loopExit, outerStart, outerGate, outerEnd } = NEON;
const { cutStart, cutEnd, cutLip, cutLanding } = NEON;
// Keep accepting taps just past the sign, while both turns are still reachable.
export const yellowChoiceEnd = split + 9;
// At C, purple meets the outbound lane 14 m before the end of its own
// deck, 10 m along the yellow lane. Blue starts at its first metre.
const purpleTurn = 14, purpleJoin = 10;
// Warn on each road's own approach, before the final 60 m of shared deck.
const mergeNotice = 112;
// Only save the level run-out once both wheels have cleared the hazard.
// These are recovery positions, never substitutes for the timed A/B/C gates.
const waveExit = { at: 900, back: 890 };
const homeEntry = { at: cutEnd + 15, back: cutEnd + 3 };
// At 120 Hz a drift tick earns 1/12 energy and a style point earns 2/5.
// Use a common denominator so neither source rounds away a partial charge.
const UNITS = 60;
const DRIFT_UNITS = 10 * STEP * UNITS;
const length = (b: Bike) => b.course.finishS - b.course.startS;
const metres = (b: Bike) => b.proj.s - b.course.startS;

const climbDrive = 5;
// Required forward speed at the hinge: climb under power, then make a
// ballistic jump between equal-height tips. On a shallow grade the motor
// alone can do the work. Use the same estimate on the approach display.
function runUpSpeed({ angle, lift }: NeonBridgeState, climbed = 0) {
  const gap = 2 * (NEON_BRIDGE.span - bridgeReach(lift));
  const launchSquared = angle > 0 ? G * gap / Math.sin(2 * angle) : 0;
  const work = (G * Math.sin(angle) - climbDrive) * (NEON_BRIDGE.span - climbed);
  return Math.sqrt(Math.max(0, 2 * work + launchSquared));
}

export function signalAt(clock: number) {
  const t = clock % 12;
  if (t < 6) return { color: 'green' as const, left: 6 - t };
  if (t < 8) return { color: 'yellow' as const, left: 8 - t };
  return { color: 'red' as const, left: 12 - t };
}

/** Latch the entry phase so a signal change halfway through cannot change the ruling. */
export class StreetLimit {
  private restricted?: boolean;
  get active() { return this.restricted === true; }
  reset() {
    this.restricted = undefined;
  }
  step(b: Bike, m: number, clock: number, dt: number) {
    if (m < signal || m >= signal + 40) return this.reset();
    const limit = 65 / 3.6;
    this.restricted ??= signalAt(clock).color === 'red' && b.speed > limit;
    if (!this.restricted) return;
    const speed = Math.hypot(b.vx, b.vz);
    if (speed <= limit) return;
    // A short drag zone with soft shoulders. A boost still carries momentum.
    const decel = 4 * smooth(0, 8, Math.min(m - signal, signal + 40 - m));
    const ratio = Math.max(limit, speed - decel * dt) / speed;
    b.vx *= ratio;
    b.vz *= ratio;
  }
}

/** The race uses main-road timing metres. Each branch owns a physical
 * spline and wheel contact surface, shared only at its directed junctions. */
export class NeonRun {
  readonly roads;
  readonly precision = new PrecisionRun();
  path: NeonPath = 'main';
  checkpoint: 'S' | 'A' | 'B' | 'C' = 'S';
  private recovery = 0;
  private furthest = 0;
  private units = 0;
  get energy() { return this.units / UNITS; }
  set energy(value: number) { this.units = Math.round(clamp(value, 0, 100) * UNITS); }
  private boostTicks = 0;
  get boostLeft() { return this.boostTicks * STEP; }
  // Lit gates increase traction and available drive until a fixed station.
  // The rider still has to open the throttle and can always brake.
  private gateEnd = 0;
  private gateTicks = 0;
  get gateActive() { return this.gateEnd > 0; }
  get gateLeft() { return this.gateActive ? Math.max(0, this.gateEnd - this.timingMetres()) : 0; }

  private startGate(end: number) {
    this.gateEnd = end;
    this.gateTicks = 0;
  }

  private updateDrive() {
    // Ease in over 0.65 s and let the tyres settle over the final 60 m.
    const gain = this.gateActive ? Math.min(1, ++this.gateTicks * STEP / .65, this.gateLeft / 60) : 0;
    this.bike.drive = 1 + Math.max(.9 * gain, this.boostTicks ? .4 : 0);
    this.bike.gripMod = 1 + .8 * gain;
  }
  private readonly terrain = new Map<NeonPath, Terrain>();
  private readonly street = new StreetLimit();
  private selected: NeonPath = 'main';
  get selectedPath() { return this.selected; }
  private charged = false;
  private lane = 0;
  private held = 0;
  private choosing = 0;
  private tookOff = false;
  private shortJump = false;
  private readonly drawbridge = new NeonBridge();
  private approachSpeed = 0;
  private stallSpeed?: number;
  get rollingBack() { return this.stallSpeed !== undefined && this.stallSpeed < 0; }
  bridgeFall?: 'rollback' | 'short' | 'cut';
  private passedD = false;
  private entry = 0;
  private progressAtEntry = 0;
  private lastLocal = NaN;
  private readonly joins;
  private readonly probe = { s: 0, d: 0, i: 0 };

  constructor(private readonly bike: Bike) {
    this.roads = neonRoads(bike.course);
    this.joins = junctions(this.roads);
    bike.terrain.sampleLift = ahead => this.drawbridge.at(bike.environmentTime + ahead).lift;
    this.terrain.set('main', bike.terrain);
  }

  get canBoost() { return !this.boostTicks && !this.gateActive && this.energy >= 100 && this.selected !== 'jump' && this.path !== 'jump'; }
  get signal() { return signalAt(this.bike.environmentTime); }
  get bridge() { return this.drawbridge.at(this.bike.environmentTime); }
  get clearance() {
    const b = this.bike;
    // There is no upper rail over the gap. On either receiving deck the
    // lower tyre can strike a rail before the suspension touches asphalt.
    if (!b.grounded && (this.path === 'cut' || (this.tookOff && (this.path === 'jump' || this.path === 'catch')))) {
      const gap = b.course.def.deckGap;
      if (gap && metres(b) > gap.lip && metres(b) < gap.landing) return Infinity;
      const tyre = b.y - (COM_H + SAG) * Math.cos(b.pitch) - Math.abs(Math.sin(b.pitch)) * WHEELBASE / 2;
      if (tyre > b.course.surface(b.proj.s, b.proj.d, b.terrain.bridgeLift) + NEON.railHeight) return Infinity;
    }
    return this.roadMargin(false);
  }

  private roadMargin(follow: boolean) {
    const b = this.bike, m = metres(b);
    let margin = neonWidth(this.path, m) - Math.abs(b.proj.d);
    if (margin > (follow ? 0 : 1)) return margin;
    for (const arms of this.joins) {
      if (!arms.some(([p, at, span]) => p === this.path && onArm(m, at, span, 3))) continue;
      for (const [path, at, span] of arms) {
        if (path === this.path) continue;
        if (span > 0 && (path === 'high' || path === 'loop') && this.checkpoint !== 'A') continue;
        if (path === 'jump' && at === 0 && (!this.passedD || this.energy < 50)) continue;
        if (path === 'cut' && this.checkpoint !== 'C') continue;
        const c = this.roads[path];
        const pr = c.project(b.x, b.z, c.startS + at, this.probe, Math.abs(span) + 2);
        const local = pr.s - c.startS;
        if (!onArm(local, at, span, path === arms[0][0] ? 3 : 0)) continue;
        if (Math.abs(c.surface(pr.s, pr.d) - b.course.surface(b.proj.s, b.proj.d)) > .05) continue;
        const other = neonWidth(path, local) - Math.abs(pr.d);
        // At a split follow the actual tyre line, even after a late turn.
        // At a merge retain the incoming timing path until its own gate.
        // At C the incoming recovery lane faces the outbound yellow road.
        // Share the surface, but only follow a forward right turn into it.
        const outbound = path !== 'outer' || (this.canTurnAtC && b.proj.d > 0 && local < outerGate
          && b.vx * c.tx[pr.i] + b.vz * c.tz[pr.i] > Math.max(0, b.vx * b.course.tx[b.proj.i] + b.vz * b.course.tz[b.proj.i]));
        if (follow && span > 0 && other > 0 && outbound) {
          this.switchTo(path, local);
          return other;
        }
        margin = Math.max(margin, other);
      }
      break;
    }
    return margin;
  }

  private get canTurnAtC() {
    return this.passedD && this.checkpoint === 'B' && (this.path === 'main' || this.path === 'jump');
  }

  private atExit(m: number, assist: boolean) {
    if (!this.canTurnAtC) return false;
    // Stop offering the assisted turn once the remaining approach is too
    // short to slow down. A committed turn keeps its preview until entry.
    const speed = assist ? this.bike.speed : 0;
    if (this.path === 'main') return m >= outerStart - 40 && C - m > Math.max(10, speed * .9);
    const remaining = length(this.bike) - m;
    return remaining <= 65 && remaining > purpleTurn + 2 + Math.max(0, (speed ** 2 - 100) / 22);
  }

  get safe() {
    // Put the rider just upstream, so both decisions can be taken again.
    const portal = this.checkpoint === 'S' ? 0 : NEON[this.checkpoint] - (this.checkpoint === 'A' ? 52 : 4);
    return Math.max(portal, this.recovery);
  }

  recoveryLabel(m: number) {
    if (m === waveExit.back) return '波浪出口';
    if (m === homeEntry.back) return '回程桥头';
    return this.checkpoint === 'S' ? '分段起点' : this.checkpoint + ' 口';
  }

  reset() {
    this.energy = 0;
    this.precision.passes.clear();
    this.checkpoint = 'S';
    this.recovery = this.furthest = 0;
    this.charged = false;
    this.respawn();
  }

  respawn() {
    this.precision.respawn();
    this.switchTo('main', 0);
    this.lastLocal = NaN;
    this.street.reset();
    this.boostTicks = this.lane = this.held = this.choosing = 0;
    this.startGate(0);
    this.bike.drive = this.bike.gripMod = 1;
    this.tookOff = this.shortJump = this.passedD = false;
    this.bridgeFall = this.stallSpeed = undefined;
    this.drawbridge.reset();
    this.approachSpeed = 0;
  }

  private switchTo(path: NeonPath, at: number) {
    const fromLap = path === 'outer' || path === 'cut';
    const transfer = fromLap || (path !== 'main' && (this.path === 'yellow' || this.path === 'jump'));
    const progress = fromLap ? this.timingMetres() : transfer ? this.jumpProgress() : 0;
    this.path = path;
    this.selected = 'main';
    const b = this.bike, c = this.roads[path];
    if (!this.terrain.has(path)) this.terrain.set(path, buildTerrain(c));
    b.followCourse(c, this.terrain.get(path)!, c.startS + at);
    // A manual rider can change lanes anywhere on the shared shoulder.
    // Anchor the remaining distance at the actual tyre crossing.
    this.entry = transfer || (path === 'main' && at > 0) ? metres(b) : 0;
    this.progressAtEntry = path === 'main' ? at : progress;
  }

  private jumpProgress() {
    // Both yellow approaches have the same timing coordinate at the
    // merge. Leave enough progress for a late turn off the purple deck.
    const { jump, yellow, catch: recovery } = this.roads;
    const span = jump.finishS - jump.startS;
    const ramp = yellow.finishS - yellow.startS;
    const tail = recovery.finishS - recovery.startS - yellowMerge;
    const merge = split + (span - split) * ramp / (ramp + tail);
    const beforeMerge = this.path === 'catch' && this.shortJump && metres(this.bike) < yellowMerge;
    if (this.path === 'catch' && this.shortJump && !beforeMerge)
      return merge + (span - merge) * clamp((metres(this.bike) - yellowMerge) / tail, 0, 1);
    const end = this.path === 'yellow' || beforeMerge ? merge : span;
    const fraction = (metres(this.bike) - this.entry) / ((beforeMerge ? yellowMerge : length(this.bike)) - this.entry);
    return this.progressAtEntry + (end - this.progressAtEntry) * clamp(fraction, 0, 1);
  }

  release() { this.held = this.choosing = 0; }

  control(u: Controls, dir: number, mode: 'manual' | 'assisted' | 'driver', boost: boolean, passingLane?: number) {
    const assist = mode !== 'manual';
    const b = this.bike, c = b.course, m = metres(b);
    const first = this.path === 'main' && m >= A - 65 && m < A;
    const second = this.path === 'main' && m >= D - 65 && m < D;
    const exit = this.path === 'jump' && m > lip && m < yellowChoiceEnd && !this.shortJump;
    const atC = this.atExit(m, assist);
    const cut = this.path === 'main' && this.checkpoint === 'C' && m >= C && m < cutStart;
    const choosingRoute = first || second || exit || atC || cut;
    if (!assist || this.choosing * dir <= 0) this.choosing = 0;
    if (!assist) this.selected = 'main';
    if (assist && choosingRoute && !u.drift && !u.rearBrake && dir && this.held * dir <= 0) {
      this.selected = first ? (dir < 0 ? 'high' : 'loop')
        : exit ? (dir > 0 ? 'yellow' : 'main')
        : atC ? (dir > 0 ? 'outer' : 'main')
        : cut ? (dir < 0 ? 'cut' : 'main')
        : dir > 0 && this.energy >= 50 ? 'jump' : 'main';
      // The reference driver keeps a route command separate from a lane offset.
      this.choosing = dir;
    }
    this.held = dir;
    this.controlBoost(boost);
    if (this.path === 'main') this.street.step(b, m, b.environmentTime, STEP);
    // Guide underfunded riders onto blue while the decks still join,
    // before the physical launch ramp begins.
    const guide = !assist && this.path === 'main' && this.energy < 50 && m >= D - 35 && m < D + 25;
    if (!assist && !guide) {
      u.steer = dir;
      return;
    }

    // Preview the selected fork before the front tyre reaches it.
    const speed = Math.max(0, b.vT);
    const look = 3.8 + speed * .38;
    // The purple line crosses the outgoing lane nearly at right angles,
    // ten metres into it. Approach this as a slow turn across the apron.
    const toOuter = this.selected === 'outer', fromPurple = toOuter && this.path === 'jump';
    const toFork = (first ? A : exit ? split : fromPurple ? length(b) - purpleTurn : toOuter ? outerStart : cut ? cutStart : D) - m;
    const nextStart = fromPurple ? purpleJoin : 0;
    const next = this.roads[this.selected];
    const leaving = (choosingRoute || toOuter) && this.selected !== 'main';
    if (mode === 'driver') {
      // A rival's passing lane is independent of its turn signal. Keep
      // parallel lines through the apron without triggering another branch.
      const junction = choosingRoute || toOuter || this.choosing !== 0;
      const reach = this.path === 'jump' || this.path === 'cut' ? 2 : 3.5;
      this.lane = damp(this.lane, passingLane ?? (junction ? 0 : dir * reach), dir || passingLane !== undefined ? 7 : 2.5, STEP);
    }
    const aim = leaving && look > toFork
      ? next.pointAt(next.startS + nextStart + look - toFork, this.lane, this.target)
      : c.pointAt(b.proj.s + look, this.lane, this.target);
    const heading = b.yaw - b.drift * Math.atan2(b.vL, Math.max(speed, 4));
    const error = wrapPi(Math.atan2(b.x - aim.x, b.z - aim.z) - heading);
    const rate = Math.min(speed / 3.6, 12.3 * b.gripMod / Math.max(speed, 3.5), 3);
    const correction = clamp(-2 * Math.sin(error) * Math.max(speed, 3) / look / Math.max(rate, .2), -1, 1);
    if (mode === 'assisted') {
      // A route tap selects the deck. Holding the key still steers the
      // bike, and the rider must manage entry speed and finish the turn.
      u.steer = assistedSteer(b, u, dir, correction);
      return;
    }
    u.steer = correction;
    if (guide) u.steer = Math.min(dir, u.steer);
    // Keep enough grip for a late right turn without braking on the lip.
    let target = exit && m >= landing && b.grounded ? 22 : Infinity;
    // Brake early on a wide approach. Regain grip on the first bend's
    // runoff, then leave enough room to accelerate for the launch.
    if (second && this.selected === 'jump' && Math.abs(b.proj.d) > 4) target = 21;
    if (this.path === 'jump' && m < 80 && Math.abs(b.proj.d) >= c.hw) target = m < 40 ? 16 : 21;
    if (fromPurple) target = Math.sqrt(8 ** 2 + 13 * Math.max(0, toFork - 9));
    // Keep braking across the change of reference until the front wheel
    // points down the new lane. Accelerating mid-turn can run wide at C.
    if (this.path === 'outer' && m < 46 && Math.abs(error) > .32) target = 9;
    // The purple approach narrows in the reverse bend. Regain steering
    // grip before accelerating if the rider is already on its shoulder.
    if (this.path === 'jump' && m > yellowChoiceEnd && m < length(b) - 30 && Math.abs(b.proj.d) > 3)
      target = Math.min(target, 16);
    const route = leaving ? this.selected : this.path;
    // Budget for combined braking and steering on both approach bends.
    // The flatter landing can carry more speed into the purple exit.
    const cornerGrip = route === 'high' || route === 'cut' ? 11.8 : route === 'jump' && this.path === 'jump' && m > lip ? 10.5 : 9;
    for (let i = 0; i <= 65; i += 3) {
      const k = leaving && i >= toFork ? next.k[next.idx(next.startS + nextStart + Math.round(i - toFork))] : c.k[c.idx(b.proj.i + i)];
      target = Math.min(target, Math.sqrt(cornerGrip * b.gripMod / Math.max(.001, Math.abs(k)) + 13 * Math.max(0, i - 6)));
    }
    if (speed > target) {
      u.throttle = 0;
      // A tiny automatic brake correction would cancel an otherwise
      // valid slide. Coasting suffices until the speed margin runs out.
      if (!u.drift || speed > target + 1.8)
        u.brake = Math.max(u.brake, clamp((speed - target) * .55, 0, .85));
    }
  }
  private readonly target = { x: 0, z: 0 };

  // AI also uses this on the ordinary approach and home straight, where
  // its steering is controlled by Driver rather than interchange guidance.
  controlBoost(pressed: boolean) {
    this.precision.beforeStep(this.bike);
    if (this.boostTicks) this.boostTicks--;
    if (pressed && this.canBoost) {
      this.energy -= 100;
      this.boostTicks = 3 / STEP;
      this.bike.events.push({ type: 'boost', mode: 'SURGE' });
    }
    this.updateDrive();
  }

  /** Called after a physics step. Only forward traversal can unlock a gate. */
  advance(previous: number) {
    if (this.path === 'main') {
      const boostEnd = this.precision.cross(this.bike, previous, metres(this.bike));
      if (boostEnd) this.startGate(boostEnd);
    }
    // A nudge between ticks can already have carried the tyres over a
    // gate. On branches the race cursor is in different units, so keep
    // the last checked local station, including across deck transfers.
    const pushed = this.path !== 'main' && Math.abs(previous - this.lastLocal) < 1;
    this.updatePath(pushed ? this.lastLocal : previous);
    this.roadMargin(true);
    this.lastLocal = metres(this.bike);
    const distance = this.timingMetres();
    this.furthest = Math.max(this.furthest, distance);
    if (this.gateActive && distance >= this.gateEnd) {
      this.startGate(0);
      this.updateDrive();
    }
    return distance;
  }

  private timingMetres() {
    const b = this.bike, m = metres(b), len = length(b);
    if (this.path === 'main') {
      // At the outside edge the two curved splines can disagree by a
      // metre. Count the gate itself, then ease back to the main road's
      // station over the next few metres without moving the bike.
      if (this.entry && m >= this.entry && m < this.entry + 8)
        return m + (this.progressAtEntry - this.entry) * (1 - (m - this.entry) / 8);
      return this.passedD && this.checkpoint === 'C' ? Math.max(C, m) : m;
    }
    if (this.path === 'loop') return A;
    if (this.path === 'high') return A + (B - A) * clamp(m / len, 0, 1);
    if (this.path === 'cut')
      return this.progressAtEntry + (cutEnd - this.progressAtEntry) * clamp((m - this.entry) / (len - this.entry), 0, 1);
    if (this.path === 'outer') {
      if (m < outerGate) return this.progressAtEntry + (C - this.progressAtEntry) * clamp((m - this.entry) / (outerGate - this.entry), 0, 1);
      return C + (outerEnd - C) * clamp((m - outerGate) / (len - outerGate), 0, 1);
    }
    const jump = this.roads.jump, span = jump.finishS - jump.startS;
    return D + (C - D) * this.jumpProgress() / span;
  }

  private updateBridge(previous: number, m: number, crossed: (at: number) => boolean) {
    const b = this.bike, { entry, end } = NEON_BRIDGE;
    const bridge = this.drawbridge.advance(previous + FRONT_REACH, m + FRONT_REACH, b.environmentTime, STEP);
    if (bridge.mode !== 'secured') return;
    const reach = bridgeReach(bridge.lift);
    const edge = entry + reach, far = end - reach;
    const speed = b.vx * b.course.tx[b.proj.i] + b.vz * b.course.tz[b.proj.i];
    if (crossed(entry - FRONT_REACH)) {
      this.approachSpeed = speed;
      if (speed < runUpSpeed(bridge)) this.stallSpeed = speed;
    }
    // Braking after a fast entry can still cost the jump. Check while
    // both axles can turn back, before the front tyre clears the lip.
    if (this.stallSpeed === undefined && bridge.angle > .15 && m > entry + 1 && m < edge - WHEELBASE / 2) {
      const climbed = (m - entry) / Math.cos(bridge.angle);
      if (b.vT <= 0 || (b.brake && b.vT < runUpSpeed(bridge, climbed)))
        this.stallSpeed = Math.max(0, b.vT);
    }
    if (this.stallSpeed !== undefined) {
      this.slideOnLeaf(previous, this.stallSpeed, bridge.angle, reach);
      return;
    }
    const short = m > edge && m < far && m + FRONT_REACH >= far && b.y - COM_H < bridge.lift - .12;
    if (short) {
      this.bridgeFall = 'short';
      b.proj.s = b.course.startS + far - FRONT_REACH;
      b.proj.i = Math.round(b.proj.s);
      b.course.pointAt(b.proj.s, b.proj.d, b);
      return;
    }
    // Transfer momentum into the grade as the rear axle passes the hinge.
    // A sharp crease otherwise dissipates all forward speed in one fork stroke.
    if (bridge.angle > .5 && crossed(entry + 1) && !b.brake) {
      const v = Math.sqrt(Math.max(0, this.approachSpeed ** 2 - 2 * G * (b.y - COM_H)));
      this.redirectOnLeaf(bridge.angle, speed, v);
    }
    if (crossed(edge)) {
      // A clean run-up has paid for the launch. Recover the fork losses
      // at the lip so the rear tyre, too, clears the other leaf.
      if (bridge.angle > .25 && speed > 0 && !b.brake) {
        const clear = G * (far - edge + WHEELBASE * 2) / Math.sin(2 * bridge.angle);
        const drive = b.throttle * climbDrive;
        const carried = this.approachSpeed ** 2 + 2 * (drive * NEON_BRIDGE.span - G * bridge.lift);
        const target = Math.sqrt(Math.max(clear, carried));
        this.redirectOnLeaf(bridge.angle, speed, target);
      }
      b.wPitch = 0;
    }
    // Big launches can carry past the entire receiving slope. Cushion
    // just the final metres over level asphalt without trimming the arc.
    const landingSpeed = 8;
    if (m > far && !b.grounded && b.vy < -landingSpeed && b.y < COM_H + 3) {
      const travel = Math.max(0, b.y - COM_H - SAG - .45);
      b.vy = Math.max(b.vy, -Math.sqrt(landingSpeed ** 2 + 160 * travel));
    }
  }

  private redirectOnLeaf(angle: number, speed: number, target: number) {
    const b = this.bike;
    const dv = Math.max(0, target * Math.cos(angle) - speed);
    b.vx += dv * b.course.tx[b.proj.i];
    b.vz += dv * b.course.tz[b.proj.i];
    b.vy = Math.max(b.vy, target * Math.sin(angle));
    b.wPitch = 0;
  }

  // A failed climb loses traction on the approach leaf. Integrate signed
  // speed along the deck until both wheels are back on level pavement.
  private slideOnLeaf(previous: number, v: number, angle: number, reach: number) {
    const b = this.bike, { entry } = NEON_BRIDGE;
    const gravity = G * Math.sin(angle);
    const onSlope = smooth(-FRONT_REACH, WHEELBASE / 2, previous - entry);
    const room = (entry + reach - WHEELBASE / 2 - previous) / Math.cos(angle);
    const resistance = Math.max(.65 * gravity, v ** 2 / (2 * Math.max(.1, room)));
    const decel = v > 0 ? onSlope * resistance - (1 - onSlope) * b.spec.accel * b.throttle
      + b.brake * b.spec.brake : gravity;
    this.stallSpeed = v - decel * STEP;
    const pitch = angle * onSlope;
    const run = Math.min(reach - WHEELBASE / 2, previous - entry + (v + this.stallSpeed) / 2 * Math.cos(pitch) * STEP);
    const slope = Math.tan(angle);
    const front = Math.max(0, run + WHEELBASE / 2) * slope, rear = Math.max(0, run - WHEELBASE / 2) * slope;
    b.proj.s = b.course.startS + entry + run;
    b.proj.i = Math.round(b.proj.s);
    b.course.pointAt(b.proj.s, b.proj.d, b);
    b.pitch = Math.atan2(front - rear, WHEELBASE);
    b.wPitch = 0;
    b.y = (front + rear) / 2 + COM_H / Math.cos(b.pitch);
    b.gF = b.gR = true;
    b.vT = this.stallSpeed;
    b.speed = Math.abs(b.vT);
    b.vx = b.vT * Math.cos(b.pitch) * b.course.tx[b.proj.i];
    b.vz = b.vT * Math.cos(b.pitch) * b.course.tz[b.proj.i];
    b.vy = b.vT * Math.sin(b.pitch);
    if (this.rollingBack && run <= -FRONT_REACH) this.bridgeFall = 'rollback';
  }

  private updatePath(previous: number) {
    const b = this.bike, m = metres(b), len = length(b);
    const crossed = (at: number) => previous < at && m >= at && m - previous < 1;
    // Equivalent progress covers alternate routes as well as retries. L0
    // holds at A, so circling or resetting cannot refill the same battery.
    if (b.drift > .5 && b.gR && !b.driftRecovering && b.vT >= 8 && Math.abs(b.course.k[b.proj.i]) > .005
      && this.timingMetres() > this.furthest) {
      this.units = Math.min(100 * UNITS, this.units + DRIFT_UNITS);
    }
    if (this.selected === 'outer' && this.canTurnAtC && (this.path === 'main' ? m >= outerStart : m >= len - purpleTurn)) {
      const c = this.roads.outer, pr = c.project(b.x, b.z, c.startS, this.probe, outerGate);
      const local = pr.s - c.startS;
      if (local >= 0 && local < outerGate && Math.abs(pr.d) < neonWidth('outer', local)
        && b.vx * c.tx[pr.i] + b.vz * c.tz[pr.i] > 0) {
        this.switchTo('outer', local);
        return;
      }
    }
    if (this.path === 'main') {
      const save = this.checkpoint === 'S' ? waveExit : this.checkpoint === 'C' ? homeEntry : undefined;
      if (save && crossed(save.at) && b.gF && b.gR && !b.crashed && Math.abs(b.proj.d) < neonWidth('main', m))
        this.recovery = save.back;
      if (this.checkpoint === 'A' && m >= NEON_BRIDGE.trigger - FRONT_REACH && m <= B) {
        this.updateBridge(previous, m, crossed);
        if (this.bridgeFall) return;
      }
      if (crossed(A) && (this.checkpoint === 'S' || this.checkpoint === 'A')) {
        this.checkpoint = 'A';
        if (this.selected === 'high' || this.selected === 'loop') this.switchTo(this.selected, 0);
      }
      if (crossed(B) && this.checkpoint === 'A') this.checkpoint = 'B';
      if (crossed(D) && this.checkpoint === 'B') {
        this.passedD = true;
        if (this.selected === 'jump' && this.energy >= 50) this.switchTo('jump', 0);
      }
      if (crossed(C) && this.passedD && this.checkpoint === 'B') {
        this.checkpoint = 'C';
        this.selected = 'main';
      }
      if (crossed(cutStart) && this.checkpoint === 'C' && this.selected === 'cut') this.switchTo('cut', 0);
      return;
    }
    if (this.path === 'cut') {
      if (crossed(cutLip)) {
        // The lip redirects the velocity along the ramp. No minimum
        // speed or forward impulse: a slow approach drops into the gap.
        const forward = b.vx * b.course.tx[b.proj.i] + b.vz * b.course.tz[b.proj.i];
        b.vy = Math.max(b.vy, forward * NEON.cutGrade);
        b.wPitch = 0;
      }
      if (m > cutLip && m < cutLanding) {
        const far = b.course.surface(b.course.startS + cutLanding, 0);
        // Check before the front suspension can snap up onto the far slab.
        const short = b.vy < 0 && b.y - COM_H < far - (m + FRONT_REACH >= cutLanding ? .05 : .8);
        if (short || b.crashed) this.bridgeFall = 'cut';
      }
      if (crossed(NEON.cutBoost) && this.gateEnd < NEON.cutBoostEnd) this.startGate(NEON.cutBoostEnd);
      if (crossed(len)) this.switchTo('main', cutEnd);
      return;
    }
    if (this.path === 'outer') {
      if (crossed(outerGate) && this.passedD && this.checkpoint === 'B') this.checkpoint = 'C';
      // The purple approach requires a much tighter turn. Carry its
      // acceleration farther around the return bend after a clean jump.
      if (crossed(NEON.outerBoost) && this.checkpoint === 'C') this.startGate(NEON.total - (this.tookOff ? 340 : 540));
      if (crossed(len)) this.switchTo('main', outerEnd);
      return;
    }
    if (this.path === 'loop') {
      if (crossed(len)) this.switchTo('main', loopExit);
      return;
    }
    if (this.path === 'high') {
      if (crossed(charge) && !this.charged) {
        this.energy = Math.min(100, this.energy + 40);
        this.charged = true;
        this.startGate(B + 123);
      }
      if (crossed(len) && this.checkpoint === 'A') {
        this.switchTo('main', B);
        this.checkpoint = 'B';
      }
      return;
    }
    if (this.path === 'yellow') {
      // Only a successful landing can enter the upper ramp. A short jump
      // joins below this arch and does not earn the home straight boost.
      if (crossed(NEON.yellowBoost) && this.tookOff && !this.shortJump) this.startGate(NEON.total);
      if (crossed(len)) this.switchTo('catch', yellowMerge);
      return;
    }
    if (this.path === 'jump') {
      if (!this.tookOff && crossed(lip)) {
        this.tookOff = true;
        this.energy -= 50;
        // Resolve the pad impulse at takeoff. Measure travel across the
        // opening, not along the pitched or sliding chassis. A marginal
        // arc must clear the far edge with both wheels or pass below it
        // with room for the rider's head. Never change decks at the wall.
        const c = b.course, i = b.proj.i;
        const across = b.vx * c.tx[i] + b.vz * c.tz[i];
        const t = (landing - m) / Math.max(across, 1);
        const pad = 7.2;
        const height = b.y - COM_H + pad * t - .5 * G * t * (t + STEP);
        this.shortJump = height < c.surface(c.startS + landing, 0) + .55;
        // Even a crawling launch needs enough travel to clear the lip
        // with the rear axle and trailing camera before dropping below it.
        const push = Math.max(0, 9 - across);
        b.vx += push * c.tx[i];
        b.vz += push * c.tz[i];
        b.vy = this.shortJump ? 2 : Math.max(b.vy, pad);
        b.wPitch = 0;
      }
      if (this.shortJump && !b.grounded) this.switchTo('catch', m - lip);
      else if (this.selected === 'yellow' && b.grounded && m >= split && previous < yellowChoiceEnd) {
        const c = this.roads.yellow;
        const pr = c.project(b.x, b.z, c.startS, this.probe, 20);
        if (Math.abs(pr.d) < neonWidth('yellow', pr.s - c.startS)) this.switchTo('yellow', pr.s - c.startS);
      }
    }
    if (this.selected === 'yellow' && m >= yellowChoiceEnd) this.selected = 'main';
    if (crossed(len) && this.passedD && this.checkpoint === 'B') {
      this.switchTo('main', C);
      this.checkpoint = 'C';
    }
  }

  cue(assist: boolean): RoadCue | null {
    const m = metres(this.bike), turn = assist ? '点按' : '靠';
    const cue = (text: string, kind: RoadCue['kind'] = 'surface'): RoadCue => ({ id: 'neon-' + this.path, kind, text });
    if (this.path === 'loop') {
      // Leave the two overhead boards clear on the descent and return.
      if (m < 52) return cue('L0 回环 · 返回 A，计时继续', 'hazard');
      if (m >= 155 && m < 228) return cue('前方汇入主路 · 留意来车', 'hazard');
      return null;
    }
    if (this.path === 'catch' && this.shortJump && m < yellowMerge) return cue('跃迁落空 · 沿缓冲道返回 C', 'hazard');
    if (this.path === 'yellow' && m < NEON.yellowBoost) return cue('黄色通道 · 穿过金环加速至终点');
    if (this.path === 'yellow' || this.path === 'catch') return cue('黄色通道 · 前方汇合 C');
    if (!returnHudOpacity(this.path, m)) return null;
    if (this.path === 'cut') {
      if (m < cutLip) return cue('飞越近道 · 对正加速，断口 16 m', 'hazard');
      return cue(m < cutLanding ? '飞越近道 · 稳住车身' : m < NEON.cutBoost ? '飞越近道 · 穿橙环加速' : '飞越近道 · 向左汇入主路');
    }
    if (this.path === 'outer') {
      if (m >= length(this.bike) - mergeNotice) return cue('黄道合流 · 留意左侧主路', 'hazard');
      return cue(m < outerGate ? 'C 口黄道 · 沿黄线左弯'
        : m < NEON.outerBoost ? '已过 C · 穿过金环加速' : '已过 C · 黄道汇入主路');
    }
    if (this.atExit(m, assist) || this.selected === 'outer') return cue(this.selected === 'outer' ? '已选黄道 · 右转过 C'
      : assist ? '出口 C · 点按右走黄道' : '出口 C · 右转走黄道', 'hazard');
    if (this.path === 'high') {
      if (m < charge) return cue(this.charged ? 'L2 高架 · 本圈已充能' : 'L2 高架 · 绿门充能并加速');
      if (this.energy < 50 && m < charge + 70) return cue('跃迁还差 ' + Math.ceil(50 - this.energy) + ' · 弯中漂移蓄能');
      return cue('前方汇合 B · 留意街道来车');
    }
    if (this.path === 'jump') {
      if (m <= lip) return cue('L3 跃迁 · 对正加速，消耗 50');
      if (m < yellowChoiceEnd) return cue(this.selected === 'yellow' ? '已选黄道 · 右转穿金环'
        : '直行紫线 · ' + (assist ? '再按右转走黄道' : '落地右转走黄道'), 'hazard');
      return cue('紫线 · 前方汇合 C');
    }
    if (m >= A - 65 && m < A) return cue(this.selected === 'high' ? (this.charged ? '已选高架 · 本圈已充能' : '已选高架 · 绿门充能 +40')
      : this.selected === 'loop' ? '已选底层回环 · 返回 A' : turn + '左上高架 · 直行街道 · 右回环', 'hazard');
    if (m >= NEON_BRIDGE.trigger - FRONT_REACH && m < NEON_BRIDGE.end) {
      const bridge = this.bridge;
      if (this.rollingBack) return cue('冲坡失速 · 正在回滑', 'hazard');
      if (bridge.mode === 'secured') return this.stallSpeed !== undefined ? cue('桥面已锁定 · 冲坡速度不足', 'hazard')
        : cue('桥面已锁定 · 对正飞跃');
      if (bridge.mode === 'reopened') return cue('桥面已放平 · 可以通行');
      const remaining = (Math.ceil(bridge.left * 10) / 10).toFixed(1) + ' s';
      if (bridge.mode === 'closed') return cue('桥面已升满 · ' + Math.ceil(3.6 * runUpSpeed(bridge)) + ' km/h 冲坡或等 ' + remaining, 'hazard');
      if (bridge.mode === 'lowering') return cue('吊桥下降 · 冲坡或等 ' + remaining, 'hazard');
      if (bridge.mode === 'raising') {
        const metres = Math.max(0, Math.ceil(NEON_BRIDGE.entry - FRONT_REACH - m));
        if (this.street.active) return cue('红灯缓减速 · 吊桥上升 ' + remaining, 'hazard');
        return cue('吊桥上升 · ' + metres + ' m · 剩 ' + remaining, 'hazard');
      }
    }
    if (m >= signal && m < signal + 40)
      return this.street.active ? cue('红灯缓减速 · ' + Math.ceil(signal + 40 - m) + ' m 后解除', 'hazard') : cue('已过信号灯 · 前方汇合');
    if (m >= signal - 80 && m < signal) {
      const color = this.signal.color;
      return cue(color === 'green' ? '街道绿灯 · 畅行' : color === 'yellow' ? '黄灯预警 · 注意减速' : '红灯入区缓减速', 'hazard');
    }
    if (!turnHudOpacity(m)) return null;
    if (m >= spiral.lower - 40 && m < spiral.crest) {
      if (m < spiral.lower + 16) return cue('螺旋上坡 · 穿桥后右转');
      if (m > spiral.crest - 24) return cue('螺旋上坡 · 出弯后向左');
      return cue('螺旋上坡 · 已爬升 ' + Math.round(this.bike.course.surface(this.bike.proj.s, 0)) + ' m');
    }
    if (m >= spiral.crest && m < D - 60) return cue('下坡左弯 · 提前向左压弯', 'hazard');
    if (m >= D - 65 && m < D) return cue(this.selected === 'jump' ? '已选跃迁 · 起跳消耗 50'
      : this.energy < 50 ? '跃迁需 50 能量 · 沿蓝线绕行' : turn + '右走跃迁 · 直行蓝线', 'hazard');
    const gate = this.precision.cue(this.bike, m);
    if (gate) return gate;
    if (this.checkpoint === 'C' && m >= C && m < cutStart)
      return cue(this.selected === 'cut' ? '已选飞越近道 · 加速起跳' : turn + '左走飞越近道 · 直行主路', 'hazard');
    if (m >= cutEnd && m < 2508) return cue('回程窄桥 · 上坡后右弯');
    if (m >= 2535 && m < 2583) return cue('阶梯下坡 1/2 · 向左压弯', 'hazard');
    if (m >= 2626 && m < 2678) return cue('阶梯下坡 2/2 · 收窄靠中', 'hazard');
    if (m >= waveBends.offCamber - 48 && m < 522) return cue('右弯外倾 · 减速防外滑', 'hazard');
    if (m >= 522 && m < waveBends.arch) return cue('连续 S 弯 · 先右再左再右');
    if (m >= waveBends.crest - 36 && m < waveBends.crest + 22) return cue('坡顶盲弯 · 提前向左压弯', 'hazard');
    if (m < A - 80 && Math.abs(this.bike.course.k[this.bike.proj.i]) > .013) return cue('弯中漂移 · 积攒能量');
    if (m >= C - 40 && m < C + 40) return cue('出口 C · 宽道汇合');
    if (m >= outerEnd - mergeNotice && m < outerEnd) return cue('前方合流 · 留意右侧黄道', 'hazard');
    return null;
  }
}
