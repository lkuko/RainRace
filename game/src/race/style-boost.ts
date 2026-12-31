import { smooth } from '../core/math';
import type { Bike } from '../sim/bike';
import { STEP } from './fall';
import type { NeonRun } from './neon-run';
import type { RideStyle } from './ride-feedback';

const POINTS_PER_BOOST = 250;

/** Each rider earns power from their own scored manoeuvres. */
export class StyleBoost {
  enabled = false;
  private points = 0;
  private ticks = 0;
  private scored = 0;
  private furthest = 0;

  constructor(private readonly bike: Bike, private readonly neon?: NeonRun) {}

  get energy() { return this.neon?.energy ?? this.points * 100 / POINTS_PER_BOOST; }
  get boostLeft() { return this.neon?.boostLeft ?? this.ticks * STEP; }
  get canBoost() {
    return this.enabled && (this.neon?.canBoost ?? (this.points >= POINTS_PER_BOOST && !this.ticks && !this.bike.boost));
  }

  reset(enabled: boolean) {
    this.enabled = enabled;
    this.points = this.scored = this.furthest = 0;
    this.stop();
  }

  stop() {
    this.ticks = 0;
    if (!this.neon) this.bike.drive = 1;
  }

  // Read the last tick's final score, after Pack has resolved contacts and
  // rolled back invalid awards. Re-riding a section after a reset earns no charge.
  collect(style: RideStyle, distance: number) {
    if (!this.enabled) return;
    const earned = style.score - this.scored;
    this.scored = style.score;
    if (distance <= this.furthest) return;
    this.furthest = distance;
    if (earned <= 0) return;
    if (this.neon) this.neon.energy += earned * 100 / POINTS_PER_BOOST;
    else this.points = Math.min(POINTS_PER_BOOST, this.points + earned);
  }

  // Outdoor bikes use the throttle-dependent drive multiplier, never the
  // autonomous exit kick from a coastal drift. Leave grip and brakes alone.
  control(pressed: boolean) {
    if (!this.enabled || this.neon) return;
    const b = this.bike;
    if (this.ticks) this.ticks--;
    if (pressed && this.canBoost) {
      this.points = 0;
      this.ticks = 3 / STEP;
      b.events.push({ type: 'boost', mode: 'SURGE' });
    }
    b.drive = this.ticks && !b.boost ? 1 + .4 * smooth(.022, .006, Math.abs(b.course.k[b.proj.i])) : 1;
  }
}
