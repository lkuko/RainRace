import { buildTerrain } from '../world/terrain';
import { clamp, lerp, smooth } from '../core/math';
import { Bike, STOCK } from '../sim/bike';
import { Driver } from '../sim/driver';
import { NEON, neonWidth, precisionGates, precisionLane } from '../world/neon';
import { poolsFor } from '../world/wet';
import { Combat } from './combat';
import { resolveContact } from './contact';
import { shareDeck } from './neon-junctions';
import { FallState, lossCause, pastEdge, RECOVERY_PENALTY, STEP, stopAtEdge, type FallCause } from './fall';
import { DEFAULT_AI, MAX_AI } from './grid';
import { NeonRun } from './neon-run';
import { LineJudge, RideStyle, roadSections } from './ride-feedback';
import { StyleBoost } from './style-boost';
import type { Session } from './session';

// Staggered start, preferred lane (metres) and reaction time (seconds).
// A larger dry weight favours the edge of each puddle over the inside apex.
const grid = [
  {
    name: '林澈',
    route: 'jump',
    number: 12,
    headStart: 4.5,
    offset: -2.45,
    line: -1.7,
    start: 0.07,
    pace: 0.99,
    corner: 0.92,
    dry: 0.38,
  },
  {
    name: '叶宁',
    route: 'outer',
    number: 27,
    headStart: 3.1,
    offset: 2.35,
    line: 2.3,
    start: 0.11,
    pace: 0.957,
    corner: 0.82,
    dry: 0.16,
  },
  { name: '陆岩', route: 'street', number: 46, headStart: 9.5, offset: 1.3, line: 0, start: 0.055, pace: 0.91, corner: 1, dry: 0.84 },
  {
    name: '苏禾',
    route: 'high',
    number: 88,
    headStart: 7.6,
    offset: -1.25,
    line: -1.35,
    start: 0.135,
    pace: 0.935,
    corner: 0.91,
    dry: 0.55,
  },
] as const;

export interface Standing {
  name: string;
  number: number;
  distance: number;
  finishTime: number | null;
}

// Only prepare for traffic on another deck if it is about to rejoin ours.
function merging(neon: NeonRun | undefined, distance: number) {
  const path = neon?.path;
  const join = path === 'outer' ? NEON.outerEnd : path === 'cut' ? NEON.cutEnd : path === 'high' ? NEON.B
    : path === 'jump' || path === 'catch' ? NEON.C : -Infinity;
  return distance <= join && join - distance < 50;
}

class Rider implements Standing {
  readonly fall = new FallState();
  readonly style = new RideStyle();
  readonly styleBoost: StyleBoost;
  private readonly lines: LineJudge;
  hasHelmet = true;
  recoveries = 0;
  readonly bike: Bike;
  readonly driver: Driver;
  readonly profile: Float32Array;
  readonly name: string;
  readonly number: number;
  distance: number;
  finishTime: number | null = null;
  private lane: number;
  readonly neon?: NeonRun;

  constructor(
    private readonly s: Session,
    readonly setup: (typeof grid)[number],
  ) {
    const { course, terrain } = s;
    const { name, number, headStart, offset, pace, corner, start } = setup;
    this.name = name;
    this.number = number;
    this.distance = headStart;
    this.lane = offset;
    const bike = (this.bike = new Bike({ ...STOCK }, course, s.neon ? buildTerrain(course) : terrain));
    bike.place(course.startS + headStart, offset);
    if (s.neon) this.neon = new NeonRun(bike);
    this.styleBoost = new StyleBoost(bike, this.neon);
    this.styleBoost.reset(s.mode === 'race');
    this.lines = new LineJudge(roadSections(course.def, course.startS));
    // The interchange has banked decks and tight compound bends. Leave
    // lateral grip available to change lanes while holding the apex.
    this.profile = course.speedProfile(pace, false, (s.neon ? 7.5 : 9) + corner);
    this.driver = new Driver(bike, { pace, corner, start, consistency: 1, aggression: 0, jump: 0 }, number);
  }

  get penalty() {
    return RECOVERY_PENALTY * this.recoveries;
  }

  knockDown(cause: FallCause, side: number) {
    this.interruptStyle();
    this.styleBoost.stop();
    this.fall.begin(cause, side, this.bike.speed, this.hasHelmet);
  }

  interruptStyle() {
    this.lines.interrupt();
    this.style.breakCombo(this.bike.environmentTime);
  }

  private recover() {
    this.recoveries++;
    // Stagger respawns even when a pair go down at exactly the same place.
    if (this.neon) {
      this.neon.respawn();
      const sector = this.s.sectors.find(({ end }) => this.distance < end);
      this.distance = Math.max(sector?.start ?? 0, this.neon.safe);
    } else this.distance = Math.max(0, this.distance - 5);
    this.lane = this.avoidObstacles(this.setup.offset, this.bike.course.startS + this.distance);
    this.bike.place(this.bike.course.startS + this.distance, this.lane);
    this.driver.clearStuck();
    this.fall.reset(true);
  }

  private avoidObstacles(target: number, look: number) {
    // Compress the available lanes together on approach. Clamping every
    // rider to the same inside line would cause a pile-up beside the rock.
    const avoid = (side: number, limit: number, weight: number) => {
      const clear = lerp(-3.4, limit, (side * target + 3.4) / 6.8);
      return lerp(target, side * clear, weight);
    };
    for (const rock of this.bike.course.rocks) {
      const gap = rock.s - look;
      if (gap > 32 || gap < -28) continue;
      const side = Math.sign(rock.d);
      const limit = Math.abs(rock.d) - rock.across - 0.95;
      return avoid(side, limit, smooth(32, 8, gap) * smooth(-28, -12, gap));
    }
    for (const bar of this.bike.course.bars) {
      const gap = bar.s - look;
      if (gap > 38 || gap < -28) continue;
      const limit = Math.abs(bar.tip) - 1;
      return avoid(bar.side, limit, smooth(38, 6, gap) * smooth(-28, -12, gap));
    }
    for (const zone of this.s.rockfalls.zones) {
      if (zone.course !== this.bike.course) continue;
      const gap = zone.s - look;
      if (gap > 46 || gap < -36) continue;
      return avoid(zone.side, 1.9, smooth(46, 15, gap) * smooth(-36, -19, gap));
    }
    return target;
  }

  private chooseLine(pack: Pack, look: number, racingLine: number) {
    const c = this.bike.course;
    const bend = 0.24 * racingLine;
    const dryLine = c === this.s.course ? c.sample(pack.dryLine, look) : 0;
    let base = lerp(this.setup.line + bend, dryLine, this.setup.dry);
    let yieldSide = 0;
    if (this.neon?.path === 'main') {
      // Aim for the lit side, keeping some separation between racing lines.
      // Traffic and the normal steering slew can still cost the rider a gate.
      for (const gate of precisionGates) {
        if (!('side' in gate)) continue;
        const left = gate.m - this.distance;
        // Leave an overtaking line before the narrow bridge. Once the
        // turn is too close, abort a late sweep to a contested strip.
        if (this.distance >= NEON.cutEnd && left > 0 && left < 88 && this.lane * gate.side < .5
          && (pack.session.bike.vT > this.bike.vT + 3 || left < 30)) yieldSide = -gate.side;
        if (left > 66 || left < -5) continue;
        const target = gate.side * precisionLane.centre + .32 * this.setup.line;
        base = lerp(base, target, smooth(66, 45, left) * smooth(-5, 6, left));
      }
    }

    // Reserve a corridor on each side of the middle rider when overtaking.
    const side = Math.sign(this.setup.line);
    let risk = 0;
    for (const other of pack.riders) {
      if (other === this || other.finishTime !== null || other.fall.active) continue;
      if (other.bike.course !== c && !(this.neon?.path === 'main' && merging(other.neon, other.distance))
        && !(other.neon?.path === 'main' && merging(this.neon, this.distance))) continue;
      const gap = Math.abs(other.distance - this.distance);
      const closing = this.neon && this.distance >= NEON.A ? (other.bike.vT - this.bike.vT) * Math.sign(this.distance - other.distance) : 0;
      risk = Math.max(risk, smooth(11, 3, gap - Math.max(0, closing)));
    }
    // With five bikes abreast, split the two inner lanes on opposite
    // sides of the player. Release these lanes on stretches clear of traffic.
    const crowded = pack.riders.length === MAX_AI;
    const slot = Math.sign(this.setup.offset) * (Math.abs(this.setup.offset) > 2 ? 3.4 : 1.64);
    let target = crowded ? lerp(base, slot, risk) : lerp(base, 2.3 * side, 0.82 * risk);
    // Dodge through the ordinary steering controller. The clearance checks
    // below still apply, so a boxed-in rider has less room to break a lock.
    target += pack.combat.dodge(this.number);
    const s = pack.session;
    // Look ahead to the shared asphalt when a boosted rider is about to
    // rejoin the main road. Never dodge under an unrelated overpass.
    const joining = (this.neon?.path === 'main' && merging(s.neon, s.distance))
      || (s.neon?.path === 'main' && merging(this.neon, this.distance));
    if (!s.finished && !s.fall.active && (joining || s.bike.course === c)) {
      // Predict a lane change from the player's lateral motion along the
      // local road normal. A small dead zone filters ordinary cornering.
      const gap = !this.neon || joining ? this.distance - s.distance : this.bike.proj.s - s.bike.proj.s;
      const gaining = this.neon && this.distance > NEON.A ? Math.max(0, (s.bike.vT - this.bike.vT) * Math.sign(gap)) : 0;
      const proximity = smooth(9, 3, Math.abs(gap) - gaining * 1.3);
      // A boosted pass can finish during the lane change. Don't cut
      // across the player's bars to collect the same strip.
      if (yieldSide && gap > 0 && gap < 2 * gaining + 8) return yieldSide * 1.8;
      if (proximity > 0) {
        const i = s.bike.proj.i;
        const across = s.bike.vz * s.bike.course.tx[i] - s.bike.vx * s.bike.course.tz[i];
        const sweep = clamp(0.36 * across, -1.65, 1.65) * smooth(0.7, 2, Math.abs(across));
        const predicted = joining || gaining > 6 ? 0 : s.bike.proj.d + sweep;
        // Lateral speed can briefly point straight at us as a merging
        // rider straightens up. Hold the side we already occupy.
        const passingSide = this.neon && this.distance >= NEON.cutEnd && Math.abs(this.lane) > .5
          ? Math.sign(this.lane) : this.lane > predicted ? 1 : -1;
        const limit = predicted + passingSide * 1.7 * proximity;
        if (passingSide > 0) target = Math.max(target, limit);
        else target = Math.min(target, limit);
      }
    }
    if (crowded) return clamp(target, -3.4, 3.4);
    if (side === 0) {
      const limit = lerp(2.6, 1.45, risk);
      target = clamp(target, -limit, limit);
    } else {
      const center = pack.center;
      if (center && center.bike.course === c && center.finishTime === null && !center.fall.active) {
        const approach = smooth(12, 4, Math.abs(this.distance - center.distance));
        const inside = lerp(-3.4, Math.max(1.75, Math.min(3.4, 2.0 + center.lane * side)), approach);
        target = side * Math.max(inside, side * target);
      }
    }
    return clamp(target, -3.4, 3.4);
  }

  // Before committing to a single landing line, check the approach for
  // someone already using it. A rider on a parallel deck is no obstacle.
  private clearApproach(pack: Pack, side: number) {
    const blocked = (b: Bike) => {
      if (this.bike.course !== b.course) return false;
      const gap = b.proj.s - this.bike.proj.s;
      return gap > -2 && gap < 12 + Math.max(0, this.bike.vT - b.vT) && side * b.proj.d > -1;
    };
    const s = pack.session;
    if (!s.finished && !s.fall.active && blocked(s.bike)) return false;
    return !pack.riders.some(r => r !== this && r.finishTime === null && !r.fall.active && blocked(r.bike));
  }

  // The gold ring can carry a 140 km/h bike into 90 km/h traffic.
  // Allow a reaction interval plus the distance to shed the *relative*
  // speed. Ease off while waiting for a lane; don't brake the leading bike.
  private followRisk(other: Bike, width: number) {
    const b = this.bike;
    if (b.course !== other.course) return 0;
    const gap = other.proj.s - b.proj.s;
    if (gap <= 0 || gap > 50) return 0;
    const closing = Math.max(0, b.vT - other.vT);
    const room = gap - closing * (.55 + closing / 18);
    return smooth(width, width - .85, Math.abs(b.proj.d - other.proj.d)) * smooth(7, 2.5, room);
  }

  private drive(pack: Pack, racingLine: number) {
    const { neon, driver, distance: m, setup: { route } } = this;
    // Use the same preview, tap windows and launch qualification as the player.
    // A neutral approach keeps ordinary overtaking from selecting a fork.
    if (neon && (neon.path !== 'main' || neon.gateActive || (m >= NEON.A - 90 && m <= NEON.cutStart + 5))) {
      const input = driver.out;
      input.throttle = 1;
      input.brake = 0;
      input.drift = false;
      const high = route === 'jump' || route === 'high';
      let direction = 0;
      if (neon.path === 'main') {
        if (high && m >= NEON.A - 45 && m < NEON.A - 41) direction = -1;
        if (route === 'jump' && neon.energy >= 50 && m >= NEON.D - 45 && m < NEON.D - 41) direction = 1;
        if (route === 'outer' && m >= NEON.C - 55 && m < NEON.C - 51) direction = 1;
        if (route === 'high' && neon.checkpoint === 'C' && !neon.gateActive && m >= NEON.C + 8 && m < NEON.C + 12
          && this.bike.grounded && this.bike.vT >= 19 && this.clearApproach(pack, -1)) direction = -1;
      } else if (neon.path === 'jump') {
        // A full battery can power a burst on purple. The gold lane
        // supplies its own acceleration and locks out bursts to the finish.
        const local = this.bike.proj.s - this.bike.course.startS;
        if (neon.energy < 100 && local >= NEON.landing + 4 && local < NEON.split && this.bike.grounded
          && Math.abs(this.bike.proj.d) < 1.5 && this.clearApproach(pack, 1)) direction = 1;
      }
      const align = neon.path === 'jump' || neon.path === 'yellow'
        || ((neon.path === 'outer' || neon.path === 'cut') && !merging(neon, m));
      neon.control(input, direction, 'driver', false, align ? 0 : this.lane);
      return input;
    }
    driver.laneTarget = driver.lane = this.lane - racingLine;
    const input = driver.update(STEP, this.profile);
    // Save a burst for a steady exit. On NEON reserve the battery for the
    // takeoff and leave the entire interchange to its own gate controller.
    const b = this.bike;
    const burst = this.styleBoost.canBoost && m > this.s.sectors[0].end && input.throttle > .85 &&
      !input.brake && b.grounded && Math.abs(input.steer) < .2 && b.vT > 12 &&
      Math.abs(b.course.k[b.proj.i]) < .006 && Math.abs(b.course.k[b.course.idx(b.proj.i + 55)]) < .006;
    if (neon) neon.controlBoost(burst && neon.checkpoint === 'C');
    else this.styleBoost.control(burst);
    // Avoid drifting among the starters. Use medium bends after sector 1
    // to earn the missing charge before the +40 arch on the high road.
    if (neon) {
      const bend = Math.abs(this.bike.course.k[this.bike.proj.i]);
      input.drift = route === 'jump' && m >= this.s.sectors[1].start && m < NEON.A - 90 &&
        neon.energy < 12 && bend > .005 && bend < .02;
    }
    // Compensate for reduced grip on wet gravel while respecting the
    // same steering, tyre and braking limits as the player.
    input.steer = clamp(input.steer * 1.17, -1, 1);
    return input;
  }

  advance(pack: Pack) {
    if (this.finishTime !== null) return;
    this.styleBoost.collect(this.style, this.distance);
    if (this.fall.tick()) return this.recover();
    if (this.fall.active || pack.elapsed < this.setup.start) return;
    const b = this.bike,
      neon = this.neon,
      c = b.course,
      s = pack.session;
    // Driver aims at course.line + lane. Convert our preferred road offset
    // into that frame at the same preview distance and limit lateral slew.
    const look = b.proj.s + clamp(3.5 + Math.max(0, b.vT) * 0.42, 5, 17);
    const racingLine = c.sample(c.line, look);
    let target = this.avoidObstacles(this.chooseLine(pack, look, racingLine), look);
    const returning = neon?.path === 'main' && this.distance >= NEON.cutEnd;
    if (returning) {
      // Allow for the lateral slide of a boosted bike under hard steering.
      const limit = Math.min(neonWidth('main', look - c.startS) - 1.35, 3.4 - .8 * smooth(27, 35, b.vT));
      target = clamp(target, -limit, limit);
    }
    const slew = returning ? 3.8 : 3;
    this.lane += clamp(target - this.lane, -slew * STEP, slew * STEP);
    b.events.length = 0;
    b.environmentTime = pack.elapsed - STEP;
    const input = this.drive(pack, racingLine);
    let followingWidth = 1.8;
    if (neon?.path === 'main') {
      for (const gate of precisionGates) {
        const remaining = gate.m - this.distance;
        if ('side' in gate) {
          if (remaining > 0 && remaining < 65) followingWidth = 2.6;
          continue;
        }
        if (remaining <= 0 || remaining > 58) continue;
        const target = Math.sqrt(((gate.limit - 2) / 3.6) ** 2 + 16 * Math.max(0, remaining - 2));
        if (b.speed > target) {
          input.throttle = 0;
          input.brake = Math.max(input.brake, clamp((b.speed - target) * 2, 0, 1));
        }
      }
    }
    // Check closing speed when running out of room directly behind the player.
    const gap = neon ? s.bike.proj.s - b.proj.s : s.distance - this.distance;
    if (neon?.path === 'main' && this.distance > NEON.C) {
      let risk = s.finished || s.fall.active ? 0 : this.followRisk(s.bike, followingWidth);
      for (const other of pack.riders) {
        if (other === this || other.finishTime !== null || other.fall.active) continue;
        risk = Math.max(risk, this.followRisk(other.bike, followingWidth));
      }
      input.brake = Math.max(input.brake, risk);
      input.throttle *= 1 - risk;
    } else if (!s.finished && !s.fall.active && s.bike.course === c && gap >= 0 && gap < 8) {
      const lateral = Math.abs(b.proj.d - s.bike.proj.d);
      const risk = smooth(1.18, 0.6, lateral) * smooth(5, 1, gap - Math.max(0, b.speed - s.bike.speed) * 0.45);
      input.brake = Math.max(input.brake, 0.5 * risk);
      input.throttle *= 1 - risk;
    }
    const local = b.proj.s - c.startS;
    b.step(STEP, input);
    c.project(b.x, b.z, b.proj.i, b.proj, 3);
    const before = this.distance;
    const previous = neon?.path === 'main' && Math.abs(before - local) < 1 ? before : local;
    this.distance = neon?.advance(previous) ?? b.proj.s - c.startS;
    const margin = neon?.clearance;
    const skipped = neon && this.distance >= s.endM && neon.checkpoint !== 'C';
    const cause = neon?.bridgeFall ? 'bridge' : skipped ? 'loss' : margin !== undefined && pastEdge(margin) ? 'edge'
      : s.rockfalls.hits(b) ? 'rockfall' : lossCause(b, margin);
    if (cause === 'edge') return this.knockDown(cause, stopAtEdge(b, margin));
    if (cause) return this.knockDown(cause, cause === 'loss' ? Math.sign(b.roll) || 1 : -b.proj.d);
    const now = b.environmentTime;
    if (!this.style.update(b.events, now)) this.lines.interrupt();
    else this.lines.step(b, before, this.distance, input.steer, now, this.style);
    if (this.distance >= s.endM) {
      this.finishTime = pack.elapsed + this.penalty - (STEP * (this.distance - s.endM)) / (this.distance - before);
      this.distance = s.endM;
    }
  }
}

export class Pack {
  readonly riders: Rider[];
  readonly combat: Combat;
  readonly center: Rider | undefined;
  readonly dryLine: Float32Array;
  private ticks = 0;
  private settled = false;
  constructor(
    readonly session: Session,
    count = DEFAULT_AI,
  ) {
    const c = session.course;
    this.dryLine = new Float32Array(c.n);
    // Precompute a soft detour where a puddle encroaches on the centre.
    // The extra 0.8 m gives the tyres space to turn before the wet patch.
    for (const p of poolsFor(c.def.id)) {
      const middle = p.s + c.startS;
      const shift = Math.sign(p.d) * Math.min(0, Math.abs(p.d) - p.rd - 0.8);
      const reach = Math.ceil(p.rs) + 16;
      for (let m = Math.max(0, Math.floor(middle - reach)); m <= Math.min(c.n - 1, middle + reach); m++) {
        this.dryLine[m] += shift * smooth(reach, p.rs - 3, Math.abs(m - middle));
      }
    }
    const n = Number.isInteger(count) ? clamp(count, 0, MAX_AI) : DEFAULT_AI;
    this.riders = grid.slice(0, n).map((setup) => new Rider(session, setup));
    this.center = this.riders.find((r) => r.setup.line === 0);
    this.combat = new Combat(this);
  }
  get elapsed() {
    return this.ticks * STEP;
  }
  get leadS() {
    let s = -Infinity;
    for (const rider of this.riders) s = Math.max(s, rider.bike.proj.s);
    return s;
  }
  // The rider in the blind spot is often invisible from the helmet. Show
  // only the closest bike on each side, in the player's local frame.
  alongside(side: 1 | -1) {
    if (this.session.finished || this.session.fall.protected) return null;
    const player = this.session.bike;
    const sin = Math.sin(player.yaw),
      cos = Math.cos(player.yaw);
    let closest: Rider | null = null;
    let nearest = Infinity;
    for (const r of this.riders) {
      if (r.finishTime !== null || r.fall.protected) continue;
      const x = r.bike.x - player.x,
        z = r.bike.z - player.z;
      const across = side * (x * cos - z * sin);
      const ahead = -x * sin - z * cos;
      if (across < 0.45 || across > 3.25 || ahead > 1.8 || ahead < -3.4) continue;
      if (!shareDeck(player, r.bike) || (this.session.neon && Math.abs(r.bike.y - player.y) > 1.15)) continue;
      const distance = x * x + z * z;
      if (distance < nearest) {
        nearest = distance;
        closest = r;
      }
    }
    return closest;
  }
  get position() {
    let position = 1;
    for (const r of this.riders) {
      if (
        this.session.finished
          ? r.finishTime !== null && r.finishTime < this.session.time
          : r.distance > this.session.distance
      )
        position++;
    }
    return position;
  }
  // Once per physics tick. A recovery adds to session.time but never
  // advances the other bikes by the duration of the penalty.
  step() {
    if (this.settled) return;
    this.ticks++;
    for (const r of this.riders) r.advance(this);
    for (let i = 0; i < this.riders.length; i++) {
      const rider = this.riders[i];
      if (rider.finishTime !== null || rider.fall.protected) continue;
      if (!this.session.finished && !this.session.fall.protected) this.touch(this.session, rider);
      for (let j = 0; j < i && !rider.fall.active; j++) {
        const other = this.riders[j];
        if (other.finishTime === null && !other.fall.protected) this.touch(other, rider);
      }
    }
    this.combat.step();
  }

  private touch(a: Session | Rider, b: Rider) {
    const hit = resolveContact(a.bike, b.bike);
    if (!hit) return;
    if (hit.severe) {
      a.knockDown('contact', hit.side);
      b.knockDown('contact', -hit.side);
    } else {
      b.interruptStyle();
      if (a instanceof Rider) a.interruptStyle();
      else a.bump(hit.side, hit.strength);
    }
  }
  // Simulate trailing riders only for the results board. Cap this work in
  // case a new course or future AI revision leaves a competitor stranded.
  settle() {
    if (!this.session.finished || this.settled) return;
    for (let i = 0; i < 15 / STEP && this.riders.some((r) => r.finishTime === null); i++) this.step();
    this.settled = true;
  }
  standings(): Standing[] {
    const s = this.session;
    const player = { name: '你', number: 1, distance: s.distance, finishTime: s.finished ? s.time : null };
    const field = this.riders.map(({ name, number, distance, finishTime }) => ({
      name,
      number,
      distance,
      finishTime,
    }));
    return [player, ...field].sort((a, b) => {
      if (a.finishTime !== null && b.finishTime !== null) return a.finishTime - b.finishTime;
      if (a.finishTime !== null) return -1;
      if (b.finishTime !== null) return 1;
      return b.distance - a.distance;
    });
  }
}
