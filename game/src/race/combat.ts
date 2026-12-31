import { clamp, wrapPi } from '../core/math';
import { COM_H, G, KICK, type Bike } from '../sim/bike';
import { STEP } from './fall';
import { sideRoad, FORK_WIDTH } from '../world/fork';
import type { Pack } from './pack';

type Rider = Pack['riders'][number];
type Fighter = Rider | Pack['session'];

// A similar timing distance may be on a different deck or across a wooded
// bank. Measure combat reach in metres on the road shared by both bikes.
function separated(session: Pack['session'], rival: Rider) {
  const b = session.bike;
  if (b.course !== rival.bike.course) return true;
  if (session.neon) return false;
  const { fork, hw } = b.course;
  const { s, d } = b.proj;
  if (d < hw || (s >= fork.start && s <= fork.end)) return false;
  return sideRoad(fork, s) > hw + FORK_WIDTH;
}
function gapTo(session: Pack['session'], rival: Rider) {
  return session.neon ? rival.bike.proj.s - session.bike.proj.s : rival.distance - session.distance;
}
type CombatKind =
  | 'kick'
  | 'knockdown'
  | 'whiff'
  | 'throw'
  | 'hit'
  | 'miss'
  | 'lost'
  | 'incoming'
  | 'struck'
  | 'evade';
export interface CombatEvent {
  readonly kind: CombatKind;
  /** The other rider, whether attacking or defending. */
  readonly number: number;
}

const PLAYER = 1;
export const KICK_TAPS = 3;
const WARNING = 2.8;
// Lock lost per metre of deliberate lateral travel. The AI charges
// continuously, while the player must keep tapping to build a lock.
const PLAYER_LOCK_LOSS = 0.09;
const AI_LOCK_LOSS = 0.165;
const EVADE_DISTANCE = 2.2;
const FLICK_MIN = .04;
const FLICK_WINDOW = .32;

function active(r: Rider) {
  return r.finishTime === null && !r.fall.protected;
}

// Distance travelled across the road, not world-space motion around a bend.
// Filter tiny steering corrections while tracking a straight racing line.
function crossing(b: Bike) {
  const { course, proj } = b;
  const speed = b.vz * course.tx[proj.i] - b.vx * course.tz[proj.i];
  return Math.max(0, Math.abs(speed) - 0.6) * STEP;
}

class Helmet {
  age = 0;
  x: number;
  y: number;
  z: number;
  private readonly vx: number;
  private vy: number;
  private readonly vz: number;
  private readonly duration: number;
  private readonly course: Bike['course'];

  constructor(
    readonly owner: number,
    from: Bike,
    readonly target: Fighter,
    readonly rival: Rider,
  ) {
    const b = target.bike;
    this.course = b.course;
    const t = (this.duration = clamp(Math.hypot(b.x - from.x, b.z - from.z) / 34, 0.32, 0.9));
    // Lead the rider along the road once at release. No homing afterwards.
    const lead = b.vT * t + 3 * t * t * clamp(1 - b.vT / 24, 0, 1);
    const aim = b.course.pointAt(b.proj.s + lead, b.proj.d, { x: 0, z: 0 });
    const height = b.terrain.height(aim.x, aim.z) + COM_H + 0.68;
    this.x = from.x + 0.38 * Math.cos(from.yaw) - 0.55 * Math.sin(from.yaw);
    this.y = from.y + 0.94;
    this.z = from.z - 0.38 * Math.sin(from.yaw) - 0.55 * Math.cos(from.yaw);
    this.vx = (aim.x - this.x) / t;
    this.vz = (aim.z - this.z) / t;
    this.vy = (height - this.y) / t + 0.5 * G * t;
  }

  advance() {
    this.age += STEP;
    this.x += this.vx * STEP;
    this.z += this.vz * STEP;
    this.y += (this.vy - 0.5 * G * STEP) * STEP;
    this.vy -= G * STEP;
    const { bike, fall } = this.target;
    if (bike.course !== this.course || fall.protected || (this.owner === PLAYER && this.rival.finishTime !== null)) return 'miss';
    const dx = this.x - bike.x,
      dz = this.z - bike.z;
    if (dx * dx + dz * dz < 0.84 ** 2 && Math.abs(this.y - bike.y - 0.68) < 0.75) {
      this.target.knockDown('contact', dx * Math.cos(bike.yaw) - dz * Math.sin(bike.yaw) > 0 ? -1 : 1);
      fall.helmetOwner = this.owner;
      return 'hit';
    }
    if (this.age > this.duration + 0.18 || this.y < bike.terrain.height(this.x, this.z)) return 'miss';
    return null;
  }
}

/** One per starting grid. Input is edge-triggered; timers run on race ticks. */
export class Combat {
  private readonly flights: Helmet[] = [];
  private latest: CombatEvent | null = null;
  private side: Rider | null = null;
  private taps = 0;
  private lastTap = 0;
  private kicking: Rider | null = null;
  private aim: Rider | null = null;
  private readonly targets: Rider[] = [];
  private picked = false;
  private flick = 0;
  private flickUntil = 0;
  private charge = 0;
  private tracking = 0;
  private attacker: Rider | null = null;
  private warning = 0;
  private escape = 0;
  private retaliateAt = Infinity;
  private cooldown = 0;

  constructor(private readonly pack: Pack) {
    this.select();
  }

  get event() {
    return this.latest;
  }
  get projectiles(): readonly Readonly<Pick<Helmet, 'owner' | 'x' | 'y' | 'z' | 'age'>>[] {
    return this.flights;
  }
  get kickTarget() {
    return this.side?.number ?? null;
  }
  get kickProgress() {
    return this.taps / KICK_TAPS;
  }
  get kickSide() {
    if (!this.side) return 0;
    return this.side.bike.proj.d > this.pack.session.bike.proj.d ? 1 : -1;
  }
  get lockTarget() {
    return this.aim?.number ?? null;
  }
  get lockProgress() {
    return this.charge;
  }
  get targetSelected() {
    return this.picked || this.charge > 0;
  }
  get canSwitchTarget() {
    return this.targets.length > 1;
  }
  get threat() {
    return this.attacker?.number ?? null;
  }
  get danger() {
    return this.warning;
  }

  hasHelmet(number: number) {
    if (number === PLAYER) return this.pack.session.hasHelmet;
    return this.pack.riders.find(r => r.number === number)?.hasHelmet ?? true;
  }

  private notify(kind: CombatKind, r: Rider) {
    this.latest = { kind, number: r.number };
  }

  // Count each deliberate steering stroke once. A quick reversal picks one
  // neighbour in the final direction. A single fork tap or held turn does not.
  private switchInput() {
    if (!this.canSwitchTarget) {
      this.flick = 0;
      return 0;
    }
    const turn = this.pack.session.turnDuration;
    const held = Math.abs(turn);
    if (held < FLICK_MIN || held >= FLICK_MIN + STEP) return 0;
    const side = Math.sign(turn);
    if (this.flick === -side && this.pack.elapsed <= this.flickUntil) {
      this.flick = 0;
      return side;
    }
    this.flick = side;
    this.flickUntil = this.pack.elapsed + FLICK_WINDOW;
    return 0;
  }

  private select(shift = 0) {
    const s = this.pack.session;
    const b = s.bike;
    const targets = this.targets;
    targets.length = 0;
    let side: Rider | null = null,
      aim: Rider | null = null;
    let near = Infinity,
      ahead = Infinity;
    if (!s.finished && !s.fall.protected) {
      for (const r of this.pack.riders) {
        if (!active(r) || separated(s, r)) continue;
        const gap = gapTo(s, r);
        const across = Math.abs(r.bike.proj.d - b.proj.d);
        const distance = gap * gap + across * across;
        // Keep an in-progress combo on its current rider while in range,
        // even if another bike becomes marginally nearer during a pass.
        const kickScore = this.taps && r === this.side ? 0 : distance;
        if (b.canKick && Math.abs(gap) <= 1.9 && across >= 0.55 && across <= 2.75 && kickScore < near
          && (!s.neon || Math.abs(r.bike.y - b.y) <= 1)) {
          side = r;
          near = kickScore;
        }
        if (s.hasHelmet && gap >= 2 && gap <= 30) {
          targets.push(r);
          const score = this.targetSelected && r === this.aim ? 0 : distance;
          if (score < ahead) {
            aim = r;
            ahead = score;
          }
        }
      }
    }
    if (side !== this.side || this.pack.elapsed - this.lastTap > 0.52) this.taps = 0;
    let picked = false;
    if (shift && this.aim && targets.includes(this.aim)) {
      // Angular order keeps the visible left/right order through bends.
      const bearing = (r: Rider) => wrapPi(Math.atan2(r.bike.x - b.x, b.z - r.bike.z) + b.yaw);
      targets.sort((a, b) => bearing(a) - bearing(b));
      const next = targets[targets.indexOf(this.aim) + shift];
      if (next) {
        aim = next;
        picked = true;
      }
    }
    if (aim !== this.aim) {
      if (!picked && this.charge && this.aim && !s.fall.protected && !s.finished) this.notify('lost', this.aim);
      this.picked = picked;
      this.flick = this.tracking = this.charge = 0;
    }
    this.side = side;
    this.aim = aim;
  }

  // Only answer an attack initiated by the player. Further taps during a
  // warning or its cooldown don't queue a second wave.
  private provoke() {
    if (!this.attacker && this.pack.elapsed >= this.cooldown)
      this.retaliateAt = Math.min(this.retaliateAt, this.pack.elapsed + 4);
  }

  tapKick() {
    this.select();
    const r = this.side;
    if (!r) return false;
    this.provoke();
    this.lastTap = this.pack.elapsed;
    if (++this.taps === KICK_TAPS) {
      const b = this.pack.session.bike;
      if (b.startKick(this.kickSide > 0 ? 1 : -1)) {
        this.kicking = r;
        this.notify('kick', r);
      }
      this.taps = 0;
      this.side = null;
    }
    return true;
  }

  private contact(r: Rider) {
    const s = this.pack.session,
      b = s.bike;
    if (!b.kickLive || !b.kickT || s.fall.protected || !active(r) || b.kickT > KICK.LATE || separated(s, r)) {
      if (!s.fall.protected) this.notify('whiff', r);
      this.kicking = null;
      b.kickLive = false;
      return;
    }
    if (b.kickT < KICK.HIT) return;
    const side = b.kickSide;
    const across = side * (r.bike.proj.d - b.proj.d);
    if (across < 0.4 || across > 2.95 || Math.abs(gapTo(s, r)) > 2.15 || Math.abs(r.bike.y - b.y) > 1)
      return;
    b.kickLive = false;
    this.kicking = null;
    r.bike.takeKick(side * Math.cos(b.yaw), -side * Math.sin(b.yaw), 1, KICK.KNOCK, 'Side kick');
    r.knockDown('contact', side);
    this.notify('knockdown', r);
  }

  tapLock() {
    this.select();
    const r = this.aim;
    if (!r) return false;
    this.provoke();
    this.charge += 0.23;
    if (this.charge >= 1) {
      this.launch(r, 'throw');
      this.tracking = this.charge = 0;
      this.picked = false;
      this.targets.length = 0;
      this.aim = null;
    }
    return true;
  }

  private launch(r: Rider, kind: 'throw' | 'incoming') {
    const outgoing = kind === 'throw';
    const owner = outgoing ? PLAYER : r.number;
    const from = outgoing ? this.pack.session : r;
    const to = outgoing ? r : this.pack.session;
    from.hasHelmet = false;
    this.flights.push(new Helmet(owner, from.bike, to, r));
    this.notify(kind, r);
  }

  dodge(number: number) {
    if (this.aim?.number !== number || this.tracking < 0.18) return 0;
    const wave = Math.floor((this.tracking - 0.18) / 0.85);
    return (wave % 2 ? 1 : -1) * Math.sign(this.aim.setup.offset) * 2;
  }

  private counter() {
    const { session: s, elapsed } = this.pack;
    if (!this.attacker) {
      if (elapsed < this.retaliateAt || s.fall.protected || s.bike.speed < 8) return;
      const r = this.pack.riders.find((r) => {
        const lead = -gapTo(s, r);
        return active(r) && !separated(s, r) && r.hasHelmet && lead > 3 && lead < 23 && r.bike.speed > 7;
      });
      if (!r) return;
      this.attacker = r;
      this.retaliateAt = Infinity;
    }
    const r = this.attacker;
    const lead = -gapTo(s, r);
    const move = crossing(s.bike);
    this.escape += move;
    this.warning = clamp(this.warning + STEP / WARNING - move * AI_LOCK_LOSS, 0, 1);
    // Projecting onto Float32 road tangents can undershoot the threshold by a fraction of a micron.
    if (s.fall.protected || !active(r) || lead < 1.8 || lead > 31 || separated(s, r) || this.escape + 1e-6 >= EVADE_DISTANCE) {
      if (!s.fall.protected && active(r)) this.notify('evade', r);
    } else if (this.warning >= 1) {
      this.launch(r, 'incoming');
    } else return;
    this.attacker = null;
    this.cooldown = elapsed + 12;
    this.warning = this.escape = 0;
  }

  step() {
    if (this.pack.session.finished) {
      this.flights.length = 0;
      this.attacker = null;
      this.warning = 0;
      this.select();
      return;
    }
    if (this.kicking) this.contact(this.kicking);
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const h = this.flights[i];
      const result = h.advance();
      if (!result) continue;
      this.notify(h.owner === PLAYER ? result : result === 'hit' ? 'struck' : 'evade', h.rival);
      this.flights.splice(i, 1);
    }
    this.select(this.switchInput());
    if (this.aim && this.charge) {
      this.tracking += STEP;
      this.charge = Math.max(0, this.charge - STEP * 0.13 - crossing(this.aim.bike) * PLAYER_LOCK_LOSS);
      if (!this.charge) {
        this.tracking = 0;
        this.notify('lost', this.aim);
      }
    }
    this.counter();
  }
}
