import { sat, smooth, wrapPi } from '../core/math';
import { COM_H, type Bike } from '../sim/bike';
import { mainWidth, roadCentre, roadClearance, sideRoad, FORK_WIDTH, LANDING_HEIGHT } from '../world/fork';
import { quarryClearance } from '../world/quarry-route';
import { hitsBar, hitsRock } from './contact';

export const STEP = 1 / 120;
export const SLIDE_DURATION = 0.6;
export const DAZE_DURATION = 1.2;
const MOUNT_DURATION = 1.95;
export const FALL_DURATION = SLIDE_DURATION + MOUNT_DURATION;
export const RISE_TAPS = 3;
export const SEAT_CONTACT = 0.865;
const VAULT_RATE = 2.6;
export const MIN_FALL_DURATION = SLIDE_DURATION + MOUNT_DURATION / VAULT_RATE;
export const PROTECTION = 1.5;
export const RECOVERY_PENALTY = 3;
const TAP_DISCOUNT = 0.5;
// Smaller than one attainable increment of rise (1/11700). An exact
// threshold reached by accumulating 120 Hz ticks must close the window.
const RISE_EPS = 1e-10;
export const MIN_RECOVERY_PENALTY = RECOVERY_PENALTY - RISE_TAPS * TAP_DISCOUNT;
export type FallCause = 'contact' | 'edge' | 'rock' | 'bar' | 'loss' | 'bridge' | 'rockfall';

// Keep the race clock running while the rider and bike slide. Contact protection
// applies only to other riders.
export class FallState {
  active = false;
  elapsed = 0;
  // Tapping changes the playback rate, never the pose at the current tick.
  // Both moves share the initial push off the ground. Once the rider has
  // committed to a leg position we can still hurry, but can't change moves.
  private extra = 0;
  taps = 0;
  vault = false;
  // Snapshot the rider's protection at impact, independently of who hit them.
  dazed = false;
  private get riseStart() {
    return SLIDE_DURATION + (this.dazed ? DAZE_DURATION : 0);
  }
  get duration() {
    return this.riseStart + MOUNT_DURATION;
  }
  get dazeLeft() {
    return this.dazed ? Math.min(DAZE_DURATION, Math.max(0, this.riseStart - this.elapsed)) : 0;
  }
  get penalty() {
    return RECOVERY_PENALTY - this.taps * TAP_DISCOUNT;
  }
  get rise() {
    return sat((this.elapsed + this.extra - this.riseStart) / MOUNT_DURATION);
  }
  get canVault() {
    return this.active && !this.dazed && this.rise + RISE_EPS < 0.34;
  }
  get canTap() {
    return this.active && !this.dazed && this.taps < RISE_TAPS && this.rise + RISE_EPS < 0.8;
  }
  private get rate() {
    return this.vault ? VAULT_RATE : 1 + this.taps * 0.22;
  }
  // The fixed-step loop spends more real time on ticks in mid-air. Every
  // bike, projectile and the race clock use exactly the same simulation time.
  get timeScale() {
    if (!this.vault) return 1;
    // Hang at full extension, accelerate into the seat, then let the
    // compression read for a few frames before the riding camera returns.
    const p = this.rise;
    const air = smooth(0.34, 0.55, p) * smooth(0.86, 0.735, p);
    const seat = smooth(0.83, SEAT_CONTACT, p) * smooth(1, 0.905, p);
    return 1 - 0.7 * air - 0.61 * seat;
  }
  get remaining() {
    return this.active
      ? Math.max(0, this.riseStart - this.elapsed) + ((1 - this.rise) * MOUNT_DURATION) / this.rate
      : 0;
  }
  tapRise() {
    if (!this.canTap) return false;
    if (++this.taps === RISE_TAPS && this.canVault) this.vault = true;
    return true;
  }
  side: 1 | -1 = 1;
  speed = 0;
  cause: FallCause = 'loss';
  helmetOwner: number | null = null;
  protection = 0;
  get protected() {
    return this.active || this.protection > 0;
  }
  begin(cause: FallCause, side: number, speed: number, hasHelmet = true) {
    if (this.active || (cause === 'contact' && this.protected)) return;
    this.active = true;
    this.dazed = !hasHelmet;
    this.cause = cause;
    this.helmetOwner = null;
    this.elapsed = this.protection = this.extra = this.taps = 0;
    this.vault = false;
    this.side = side < 0 ? -1 : 1;
    this.speed = Math.max(0, speed);
  }
  tick() {
    if (!this.active) {
      this.protection = Math.max(0, this.protection - STEP);
      if (this.protection < 1e-8) this.protection = 0;
      return false;
    }
    if (this.elapsed + 1e-8 >= this.riseStart) this.extra += (this.rate - 1) * STEP;
    this.elapsed += STEP;
    return this.remaining <= 1e-8;
  }
  reset(protect = false) {
    this.active = false;
    this.dazed = false;
    this.helmetOwner = null;
    this.elapsed = this.speed = this.extra = this.taps = 0;
    this.vault = false;
    this.protection = protect ? PROTECTION : 0;
  }
}

// Opponents on the outdoor courses use the same runoff as manual riders.
// The player's clearance can also include a shared quarry junction.
function outdoorClearance(b: Bike) {
  const { course: c, proj: { s, d } } = b;
  return c.quarry ? quarryClearance(c, s, d) : roadClearance(c.fork, s, d, c.hw, true);
}

// Allow a tyre to brush a guardrail or shoulder. Keep the visible edge
// for warnings, route selection and the point where a hard impact stops.
const EDGE_GRACE = .18;
export const pastEdge = (clearance: number) => clearance <= -EDGE_GRACE;

/** Stop the bike at the struck edge, even if it crossed in a single tick. */
export function stopAtEdge(b: Bike, clearance = outdoorClearance(b)) {
  const { course: c, proj: { s, d } } = b;
  const side = Math.sign(d - roadCentre(c.fork, s, d, c.hw));
  b.proj.d += side * clearance;
  c.pointAt(s, b.proj.d, b);
  return -side;
}

export function lossCause(b: Bike, clearance?: number): FallCause | null {
  const c = b.course, f = c.fork, { s, d } = b.proj;
  const offset = sideRoad(f, s), local = Math.abs(d - offset);
  const branch = local < FORK_WIDTH + EDGE_GRACE;
  // Detect the actual height of the bike over the broken deck. A rider
  // who drops below the far lip cannot climb up its vertical face.
  if (branch && s > f.lip && s < f.landing && b.y - COM_H < c.sample(c.y, s) + LANDING_HEIGHT - .22) return 'bridge';
  const hw = mainWidth(f, s, c.hw);
  if (pastEdge(clearance ?? outdoorClearance(b))) {
    const across = d * Math.sign(offset);
    if (across >= hw && across <= Math.abs(offset) - FORK_WIDTH) return 'rock';
    return 'edge';
  }
  if (hitsRock(b)) return 'rock';
  if (hitsBar(b)) return 'bar';
  // Heading loss applies on-road.
  if (b.crashed || ((branch || Math.abs(d) < hw) && Math.abs(wrapPi(b.yaw - c.yawAt(s))) > 1.65)) return 'loss';
  return null;
}
