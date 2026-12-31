import { smooth } from '../core/math';
import type { Bike, Controls } from '../sim/bike';

/** A small correction in the unused portion of the steering range.
 * A held turn, a rear-brake slide and airborne inputs stay rider-controlled. */
export function assistedSteer(b: Bike, u: Controls, input: number, guidance: number) {
  if (!b.grounded || u.rearBrake) return input;
  const authority = .14 * smooth(3, 12, b.vT) * (1 - Math.abs(input));
  return input + guidance * authority;
}
