import { smooth } from '../core/math';
import type { Bike, Controls } from '../sim/bike';

export const FULL_STEER_TIME = .23;

/** Preserve the first 100 ms of a high-speed tap, then ease into full lock. */
export function progressiveSteer(direction: number, held: number, speed: number) {
  const weight = .78 * smooth(3, 19, speed);
  const tap = smooth(.025, .32, held);
  const hold = smooth(.1, FULL_STEER_TIME, held);
  return direction * (1 - weight * (1 - tap) * (1 - hold));
}

/** A small correction in the unused portion of the steering range.
 * A held turn, a rear-brake slide and airborne inputs stay rider-controlled. */
export function assistedSteer(b: Bike, u: Controls, input: number, guidance: number) {
  if (!b.grounded || u.rearBrake) return input;
  const authority = .14 * smooth(3, 12, b.vT) * (1 - Math.abs(input));
  return input + guidance * authority;
}
