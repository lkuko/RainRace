import { afterEach, expect, it, vi } from 'vitest';
import { Sfx } from '../src/sfx';
import { NEON_BRIDGE, NeonBridge } from '../src/world/neon-bridge';
import { chainPitch, chainRun } from '../src/world/neon-chain';

afterEach(() => { vi.unstubAllGlobals(); });

// Observe the Web Audio control signals without requiring sound hardware.
function rig() {
  const oscillators: ReturnType<typeof node>[] = [];
  const layers = new Map<number, ReturnType<typeof param>>();
  function param() {
    return {
      value: 0,
      setTargetAtTime: vi.fn(),
      setValueAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
    };
  }
  function node() {
    return {
      gain: param(), frequency: param(), Q: param(), playbackRate: param(),
      connect(to: unknown) { return to; },
      start() {}, setPeriodicWave() {},
    };
  }
  const ctx = {
    sampleRate: 8000, currentTime: 0, state: 'running',
    createBuffer: (_: number, n: number) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: node, createGain: node, createWaveShaper: node, createPeriodicWave() {},
    createOscillator() {
      const voice = node();
      oscillators.push(voice);
      return voice;
    },
    createBiquadFilter: () => ({
      ...node(),
      connect(out: ReturnType<typeof node>) {
        layers.set(this.frequency.value, out.gain);
        return out;
      },
    }),
    async close() {},
  };
  vi.stubGlobal('AudioContext', class { constructor() { return ctx; } });
  const fx = new Sfx(), bridge = new NeonBridge();
  const ride = (running: boolean) => fx.update(running, 66, .7, true, false, false);
  function at(time: number, distance = NEON_BRIDGE.entry - 20) {
    ctx.currentTime = time;
    fx.hoist(bridge.at(time), distance);
  }
  fx.setEnabled(true);
  ride(true);
  at(0);
  bridge.advance(NEON_BRIDGE.trigger - .1, NEON_BRIDGE.trigger, 0, .01);
  return { fx, layers, oscillators, ride, bridge, at };
}

it('winds one click per link, brakes once at the lock and reuses the voices', () => {
  const { fx, layers, oscillators, bridge, at } = rig();
  const { trigger, entry, span, rampUp } = NEON_BRIDGE;
  expect(layers.has(290)).toBe(false);
  at(0, trigger);
  const voices = oscillators.length;
  const motor = layers.get(290)!.setTargetAtTime.mock.calls;
  const knocks = () => layers.get(2160)!.setTargetAtTime.mock.calls.filter(([v]) => v > 0);
  expect(knocks()).toHaveLength(1);
  const arrival = rampUp / 2;
  const frames = Math.round(arrival * 60);
  for (let i = 1; i <= frames; i++) at(arrival * i / frames);
  expect(motor.at(-1)![0]).toBeGreaterThan(motor[0][0]);
  const travel = chainRun(span, 0).travel - chainRun(span, bridge.at(arrival).angle).travel;
  const links = Math.floor(travel / chainPitch);
  expect(links).toBeGreaterThan(2);
  expect(knocks()).toHaveLength(1 + links);
  bridge.advance(entry - .1, entry, arrival, .01);
  at(arrival + .01);
  at(rampUp);
  expect(motor.at(-1)![0]).toBe(0);
  expect(knocks()).toHaveLength(2 + links);
  bridge.reset();
  at(rampUp + 1);
  bridge.advance(trigger - .1, trigger, rampUp + 2, .01);
  at(rampUp + 2);
  expect(knocks()).toHaveLength(3 + links);
  expect(oscillators.length).toBe(voices);
  fx.dispose();
});

it.each(['closed', 'lowering'])('latches once on tyre contact while %s and stays quiet after the cycle', phase => {
  const { fx, layers, bridge, at, oscillators } = rig();
  const { entry, rampUp, hold, rampDown } = NEON_BRIDGE;
  const arrival = rampUp + (phase === 'closed' ? hold / 2 : hold + rampDown / 2);
  at(0);
  at(rampUp);
  at(arrival - .01);
  expect(bridge.at(arrival - .01).mode).toBe(phase);
  const motor = layers.get(290)!.setTargetAtTime.mock.calls;
  expect(motor.at(-1)![0] > 0).toBe(phase === 'lowering');
  const knocks = layers.get(2160)!.setTargetAtTime;
  knocks.mockClear();
  bridge.advance(entry - .1, entry, arrival, .01);
  at(arrival, entry);
  expect(bridge.at(arrival).mode).toBe('secured');
  expect(motor.at(-1)![0]).toBe(0);
  expect(layers.get(790)!.setTargetAtTime.mock.calls.at(-1)![0]).toBe(0);
  expect(oscillators.at(-3)!.frequency.setValueAtTime).toHaveBeenCalledWith(253, arrival);
  at(arrival + .01, entry);
  at(rampUp + hold + rampDown + 1, entry);
  expect(knocks.mock.calls.filter(([v]) => v > 0)).toHaveLength(1);
  expect(motor.at(-1)![0]).toBe(0);
  fx.dispose();
});

it('can latch during the top hold even if audio was muted for the entire ascent', () => {
  const { fx, layers, bridge, ride, at } = rig();
  const { entry, rampUp, hold } = NEON_BRIDGE;
  fx.setEnabled(false);
  at(rampUp);
  fx.setEnabled(true);
  ride(true);
  at(rampUp + hold / 3);
  const arrival = rampUp + hold / 2;
  bridge.advance(entry - .1, entry, arrival, .01);
  at(arrival, entry);
  const knocks = layers.get(2160)!.setTargetAtTime.mock.calls.filter(([v]) => v > 0);
  expect(knocks.map(([, time]) => time)).toEqual([arrival]);
  fx.dispose();
});

it('releases the brake, pays out each link and latches once when both leaves lie flat', () => {
  const { fx, layers, oscillators, at } = rig();
  const { rampUp, hold, rampDown, span, maxAngle } = NEON_BRIDGE;
  const start = rampUp + hold, end = start + rampDown;
  at(0);
  const voices = oscillators.length;
  at(rampUp);
  const motor = layers.get(290)!.setTargetAtTime.mock.calls;
  const knocks = () => layers.get(2160)!.setTargetAtTime.mock.calls.filter(([v]) => v > 0);
  at(rampUp + hold / 2);
  expect(motor.at(-1)![0]).toBe(0);
  expect(knocks()).toHaveLength(2);
  at(start);
  const idle = motor.at(-1)![0];
  expect(idle).toBeGreaterThan(0);
  expect(knocks()).toHaveLength(3);
  const frames = Math.round(rampDown * 60);
  for (let i = 1; i < frames; i++) {
    at(start + i / 60);
    if (i === frames / 2) expect(motor.at(-1)![0]).toBeGreaterThan(idle);
  }
  const links = Math.floor((chainRun(span, 0).travel - chainRun(span, maxAngle).travel) / chainPitch);
  expect(knocks()).toHaveLength(3 + links);
  at(end);
  at(end + 1);
  expect(motor.at(-1)![0]).toBe(0);
  expect(knocks()).toHaveLength(4 + links);
  expect(oscillators.length).toBe(voices);
  fx.dispose();
});

it('can first enable sound during descent and resume without replaying the release or skipped links', () => {
  const { fx, layers, ride, at } = rig();
  const { rampUp, hold, rampDown } = NEON_BRIDGE;
  const start = rampUp + hold;
  fx.setEnabled(false);
  at(rampUp);
  expect(layers.has(290)).toBe(false);
  fx.setEnabled(true);
  ride(true);
  at(start + .1 * rampDown);
  const motor = layers.get(290)!.setTargetAtTime.mock.calls;
  const knocks = layers.get(2160)!.setTargetAtTime;
  expect(motor.at(-1)![0]).toBeGreaterThan(0);
  expect(knocks).not.toHaveBeenCalled();
  ride(false);
  expect(motor.at(-1)![0]).toBe(0);
  knocks.mockClear();
  ride(true);
  at(start + .5 * rampDown);
  expect(knocks).not.toHaveBeenCalled();
  at(start + .8 * rampDown);
  expect(knocks.mock.calls.filter(([v]) => v > 0)).toHaveLength(1);
  fx.dispose();
});

it('silences the winch on pause or mute without replaying skipped links, then rings on steel impact', () => {
  const { fx, layers, ride, at } = rig();
  const { rampUp, hold } = NEON_BRIDGE;
  at(.01);
  const motor = layers.get(290)!.setTargetAtTime.mock.calls;
  const knocks = layers.get(2160)!.setTargetAtTime;
  for (const toggle of [ride, (enabled: boolean) => fx.setEnabled(enabled)]) {
    toggle(false);
    expect(motor.at(-1)![0]).toBe(0);
    knocks.mockClear();
    at(rampUp / 2);
    fx.hit(1, true, true);
    toggle(true);
    ride(true);
    at(.75 * rampUp);
    expect(knocks).not.toHaveBeenCalled();
    expect(motor.at(-1)![0]).toBeGreaterThan(0);
  }
  at(rampUp);
  expect(motor.at(-1)![0]).toBe(0);
  const latch = knocks.mock.calls[0][0];
  knocks.mockClear();
  at(rampUp + hold / 2);
  fx.hit(1, true);
  expect(knocks).not.toHaveBeenCalled();
  fx.hit(1, true, true);
  expect(knocks.mock.calls[0][0]).toBeGreaterThan(latch);
  fx.dispose();
});
