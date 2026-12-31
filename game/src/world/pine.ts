import { smooth } from '../core/math';

// Distances on the timing strip, measured from the start. The inside of
// the second switchback is a shorter ride between the same timing gates.
export const PINE = {
  brake: 148, hairpin: 185, hairpinEnd: 375,
  entry: 430, exit: 790, inset: 39, width: 2.5, buffer: .75,
  turnIn: 500, turnOut: 720,
  gates: [590, 634], gateHalf: 1.6, gateSpeed: 13,
  bankLimit: 51,
  warning: 1280, blindStart: 1340, crest: 1430, blindEnd: 1620,
} as const;

export function pineOffset(m: number) {
  const { entry, exit, inset } = PINE;
  if (m <= entry || m >= exit) return 0;
  return inset * smooth(0, (exit - entry) / 2, Math.min(m - entry, exit - m));
}
