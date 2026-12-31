import { expect } from 'vitest';
import { type Session, STEP } from '../src/race/session';
import { FRONT_REACH } from '../src/sim/bike';
import { NEON_BRIDGE } from '../src/world/neon-bridge';

// Cross the sensor and the near hinge halfway through their simulation steps.
function cross(s: Session, at: number, time: number) {
  const m = at - FRONT_REACH;
  s.bike.environmentTime = time + STEP / 2;
  s.bike.place(s.course.startS + m + .1, 0, 20);
  s.distance = s.neon!.advance(m - .1);
}

export function triggerBridge(s: Session) {
  s.reset('full');
  s.neon!.checkpoint = 'A';
  cross(s, NEON_BRIDGE.trigger, 1);
  expect(s.neon!.bridge.mode).toBe('raising');
  return 1;
}

export function secureBridge(s: Session, start: number, elapsed: number) {
  cross(s, NEON_BRIDGE.entry, start + elapsed);
  expect(s.neon!.bridge.mode).toBe('secured');
}
