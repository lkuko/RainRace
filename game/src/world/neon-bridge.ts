import { smooth } from '../core/math';

// A separate crossing on the A–B street. The original L3 gap at D has no
// moving parts. Stations on this bridge are main-road metres, not L3 metres.
const entry = 1460, span = 16, end = entry + 2 * span;
export const NEON_BRIDGE = {
  trigger: 1346, entry, span, end, halfWidth: 6.1,
  rampUp: 7, hold: 1.5, rampDown: 6.5, maxAngle: 56 * Math.PI / 180,
} as const;

export interface NeonBridgeState {
  mode: 'flat' | 'raising' | 'secured' | 'closed' | 'lowering' | 'reopened';
  // Time to full lift, then time until the road is level again.
  left: number;
  angle: number;
  lift: number;
}

const { rampUp, hold, rampDown, maxAngle, trigger } = NEON_BRIDGE;
const descent = rampUp + hold, reopen = descent + rampDown;
const flat: NeonBridgeState = { mode: 'flat', left: rampUp, angle: 0, lift: 0 };
const reopened: NeonBridgeState = { mode: 'reopened', left: 0, angle: 0, lift: 0 };

/** A rigid leaf shortens its horizontal projection as the chain pulls it up. */
export function bridgeReach(lift: number) {
  return Math.sqrt(Math.max(0, span * span - lift * lift));
}

export function bridgeHeight(m: number, lift: number) {
  const run = Math.min(m - entry, end - m);
  if (run <= 0 || !lift) return 0;
  const reach = bridgeReach(lift);
  return run > reach ? -12 : lift * run / reach;
}

/** One cycle per approach. Touching either moving or fully raised steel locks both winches.
 * Otherwise the chains pay out after a short hold and the deck stays level. */
export class NeonBridge {
  private start?: number;
  private secured?: NeonBridgeState;

  reset() {
    this.start = this.secured = undefined;
  }

  /** Resolve a crossing at tyre contact, even if the bridge changes phase later in this tick. */
  advance(before: number, after: number, now: number, dt: number): NeonBridgeState {
    if (this.secured || after < trigger || after <= before) return this.at(now);
    const at = (m: number) => now - dt * (after - m) / (after - before);
    if (before < trigger) this.start ??= at(trigger);
    if (before >= entry || after < entry) return this.at(now);
    const arrival = this.at(at(entry));
    if (arrival.mode !== 'flat' && arrival.mode !== 'reopened')
      this.secured = { ...arrival, mode: 'secured', left: 0 };
    return this.secured ?? arrival;
  }

  at(now: number): NeonBridgeState {
    if (this.secured) return this.secured;
    if (this.start === undefined || now < this.start) return flat;
    const t = now - this.start;
    if (t + 1e-9 >= reopen) return reopened;
    const mode = t + 1e-9 >= descent ? 'lowering' : t + 1e-9 >= rampUp ? 'closed' : 'raising';
    const left = (mode === 'raising' ? rampUp : reopen) - t;
    const progress = mode === 'raising' ? t / rampUp : mode === 'closed' ? 1 : left / rampDown;
    const angle = maxAngle * smooth(0, 1, progress ** 1.35);
    return { mode, left, angle, lift: span * Math.sin(angle) };
  }
}
