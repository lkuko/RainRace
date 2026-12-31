import { describe, expect, it } from 'vitest';
import { NEON_BRIDGE, NeonBridge, bridgeHeight, bridgeReach } from '../src/world/neon-bridge';

const { trigger, entry, end, span, rampUp, hold, rampDown, maxAngle } = NEON_BRIDGE;
const dt = 1 / 120;
const descent = rampUp + hold, reopen = descent + rampDown;

describe('A–B chain drawbridge', () => {
  it('raises both steel leaves continuously over seven seconds even after braking', () => {
    const bridge = new NeonBridge();
    bridge.advance(0, trigger - .01, 10, dt);
    bridge.advance(trigger + .01, trigger - .01, 20, dt);
    expect(bridge.at(100)).toMatchObject({ mode: 'flat', lift: 0, angle: 0 });
    bridge.advance(trigger - .1, trigger + .1, 100 + dt / 2, dt);
    expect(rampUp).toBe(7);
    let last = 0;
    for (let frame = 1; frame <= rampUp * 120; frame++) {
      const state = bridge.at(100 + frame * dt);
      expect(state.angle).toBeGreaterThan(last);
      expect(state.angle - last).toBeLessThan(.0025);
      if (frame < rampUp * 120) expect(state.left).toBeCloseTo(rampUp - frame * dt);
      const reach = bridgeReach(state.lift);
      expect(Math.hypot(reach, state.lift)).toBeCloseTo(span, 8);
      for (const at of [entry + reach * .9, end - reach * .9])
        expect(bridgeHeight(at, state.lift)).toBeCloseTo(state.lift * .9, 7);
      last = state.angle;
    }
    expect(last).toBeCloseTo(maxAngle);
    const lift = bridge.at(100 + rampUp).lift;
    expect(bridgeHeight(entry, lift)).toBe(0);
    expect(bridgeHeight(end, lift)).toBe(0);
    expect(bridgeHeight(entry + span, lift)).toBeLessThan(-5);
    expect(bridgeReach(lift)).toBeLessThan(.6 * span);
  });

  it.each([-.0001, 0, .0001])('locks within %f seconds of full lift on either side of the boundary', offset => {
    const bridge = new NeonBridge();
    bridge.advance(trigger - .15, trigger + .05, 30 + dt / 4, dt);
    const stop = 30 + rampUp + offset + 3 * dt / 4;
    bridge.advance(entry - .05, entry + .15, stop, dt);
    expect(bridge.at(stop).mode).toBe('secured');
    expect(bridge.at(stop).angle).toBeCloseTo(maxAngle, 7);
    expect(bridge.at(stop + reopen)).toEqual(bridge.at(stop));
  });

  it('holds at full height and lowers smoothly with a continuous countdown to level pavement', () => {
    const bridge = new NeonBridge();
    bridge.advance(trigger - .1, trigger, 0, dt);
    expect([hold, rampDown, reopen]).toEqual([1.5, 6.5, 15]);
    let last = maxAngle;
    for (let frame = 0; frame < (hold + rampDown) * 120; frame++) {
      const t = rampUp + frame * dt;
      const state = bridge.at(t);
      expect(state.left).toBeCloseTo(reopen - t, 8);
      expect(state.mode).toBe(t < descent ? 'closed' : 'lowering');
      if (t <= descent) expect(state.angle).toBe(maxAngle);
      else expect(state.angle).toBeLessThan(last);
      expect(last - state.angle).toBeLessThan(.0025);
      expect(state.lift).toBeCloseTo(span * Math.sin(state.angle), 8);
      last = state.angle;
    }
    expect(last).toBeLessThan(.00001);
    expect(bridge.at(reopen)).toEqual({ mode: 'reopened', angle: 0, lift: 0, left: 0 });
    expect(bridgeHeight(entry + span, bridge.at(reopen).lift)).toBe(0);
  });

  it.each([-.0001, 0, .0001])('checks contact %f seconds from reopening even if the step ends on level ground', offset => {
    const bridge = new NeonBridge();
    bridge.advance(trigger - .1, trigger, 0, dt);
    const now = reopen + offset + dt / 2;
    const arrival = bridge.advance(entry - .1, entry + .1, now, dt);
    expect(arrival.mode).toBe(offset < 0 ? 'secured' : 'reopened');
    expect(arrival.lift > 0).toBe(offset < 0);
    expect(bridge.at(now + 1)).toEqual(arrival);
  });

  it.each([rampUp / 2, descent + rampDown / 2])('locks at exact contact %f s into the cycle and holds in flight', elapsed => {
    const bridge = new NeonBridge();
    bridge.advance(trigger - .1, trigger, 2, dt);
    const height = bridge.at(2 + elapsed).lift;
    bridge.advance(entry - .1, entry + .1, 2 + elapsed + dt / 2, dt);
    expect(bridge.at(2 + reopen)).toMatchObject({ mode: 'secured', left: 0 });
    expect(bridge.at(2 + reopen).lift).toBeCloseTo(height, 9);
  });

  it('ignores repeated crossings of the sensor until a reset', () => {
    const bridge = new NeonBridge();
    bridge.advance(trigger - .1, trigger, 0, dt);
    bridge.advance(trigger, trigger - .1, 1, dt);
    bridge.advance(trigger - .1, trigger, 2, dt);
    expect(bridge.at(rampUp).mode).toBe('closed');
    bridge.advance(trigger - .1, trigger, reopen + 1, dt);
    expect(bridge.at(reopen + 2).mode).toBe('reopened');
    bridge.advance(entry - .1, entry, reopen + 6, dt);
    expect(bridge.at(100)).toMatchObject({ mode: 'reopened', angle: 0 });
    bridge.reset();
    expect(bridge.at(101)).toMatchObject({ mode: 'flat', lift: 0, angle: 0 });
    bridge.advance(trigger - .1, trigger, 102, dt);
    expect(bridge.at(103).mode).toBe('raising');
  });
});
