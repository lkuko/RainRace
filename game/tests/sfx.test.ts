import { afterEach, expect, it, vi } from 'vitest';
import type { SurfaceKind } from '../src/data/tracks';
import { Pack } from '../src/race/pack';
import { Session } from '../src/race/session';
import { Sfx } from '../src/sfx';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Record the voice lifetimes and the automation timeline without audio hardware.
function audioClock() {
  vi.useFakeTimers();
  const targets: { level: number; at: number }[] = [];
  const param = {
    value: 0,
    setTargetAtTime(level: number, at: number) {
      this.value = level;
      targets.push({ level, at });
    },
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    cancelScheduledValues() {},
  };
  const node = {
    frequency: param,
    gain: param,
    Q: param,
    playbackRate: param,
    connect(other: unknown) {
      return other;
    },
    setPeriodicWave() {},
    start: vi.fn(),
    stop: vi.fn(),
    disconnect() {},
  };
  // Identify each filter by its initial frequency and track its downstream gain.
  const layers = new Map<number, { hz: typeof param; level: typeof param }>();
  const ctx = {
    currentTime: 0,
    sampleRate: 12000,
    state: 'suspended',
    createGain: () => ({ ...node, gain: { ...param } }),
    createBiquadFilter: () => ({
      ...node,
      frequency: { ...param },
      connect(output: typeof node) {
        layers.set(this.frequency.value, { hz: this.frequency, level: output.gain });
        return output;
      },
    }),
    createWaveShaper: () => node,
    createOscillator: () => node,
    createBufferSource: () => node,
    createPeriodicWave() {},
    createBuffer: (_: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
    async resume() {
      this.state = 'running';
    },
    async suspend() {
      this.state = 'suspended';
    },
    async close() {
      this.state = 'closed';
    },
  };
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        return ctx;
      }
    },
  );
  return { ctx, node, targets, layers };
}

it('permits racing when Web Audio is unavailable', () => {
  vi.stubGlobal('AudioContext', undefined);
  const fx = new Sfx();
  fx.setEnabled(true);
  fx.beep(true);
  fx.update(true, 40, 0.75, true, true, false);
  fx.dispose();
});

it('reuses the same sources, suspends idle audio and cancels pending sleep on quick resume', () => {
  const { ctx, node, targets } = audioClock();
  const fx = new Sfx();
  fx.setEnabled(false);
  fx.beep(false);
  expect(node.start).not.toHaveBeenCalled();
  fx.setEnabled(true);
  fx.beep(false);
  expect(node.stop).toHaveBeenCalledTimes(1);
  const voices = node.start.mock.calls.length;
  fx.update(true, 72, 0.82, true, true, false, 4);
  fx.setEnabled(false);
  expect(targets.at(-1)?.level).toBe(0);
  fx.beep(true);
  vi.advanceTimersByTime(250);
  expect(ctx.state).toBe('suspended');
  fx.setEnabled(true);
  fx.update(true, 60, 0.7, false, false, false, 3);
  fx.update(false, 0, 0, false, false, false);
  fx.update(true, 50, 0.7, true, false, false, 2);
  vi.advanceTimersByTime(6000);
  expect(ctx.state).toBe('running');
  expect(node.start).toHaveBeenCalledTimes(voices);
  fx.dispose();
  expect(ctx.state).toBe('closed');
  expect(vi.getTimerCount()).toBe(0);
});

it('schedules gear cuts on the audio clock and catches water entry between updates', () => {
  const { ctx, targets } = audioClock();
  const fx = new Sfx();
  fx.setEnabled(true);
  fx.update(true, 48, 0.91, true, false, false, 2);
  ctx.currentTime = 1;
  fx.update(true, 51, 0.78, true, false, false, 3);
  expect(targets).toContainEqual({ level: 1, at: 1.07 });
  targets.length = 0;
  ctx.currentTime = 1.005;
  fx.update(true, 51, 0.78, true, false, false, 3);
  expect(targets).toHaveLength(0);
  fx.update(true, 51, 0.78, true, true, false, 3);
  expect(targets.some((event) => event.at > ctx.currentTime && event.level === 0)).toBe(true);
  ctx.currentTime = 2;
  fx.update(true, 30, 0.69, false, true, true, 2, 0.81, true);
  expect(targets).toContainEqual({ level: 1, at: 2.03 });
  fx.dispose();
});

it('changes tyre texture immediately on scree and sand, with water taking priority', () => {
  const { ctx, node, layers } = audioClock();
  const fx = new Sfx();
  fx.setEnabled(true);
  const voices = node.start.mock.calls.length;
  const gravel = layers.get(1150)!;
  const spray = layers.get(2400)!;
  const ride = (surface: SurfaceKind, speed = 64, wet = false) => {
    ctx.currentTime += 0.005;
    fx.update(true, speed, 0.7, true, wet, false, 3, 0, false, 0, null, 1, surface);
  };
  ride('GRAVEL');
  const roadLevel = gravel.level.value;
  const roadHz = gravel.hz.value;
  expect(roadLevel).toBeGreaterThan(0);
  ride('SCREE');
  expect(gravel.level.value).toBeGreaterThan(roadLevel * 2);
  expect(gravel.hz.value).toBeGreaterThan(roadHz);
  ride('LOOSE');
  expect(gravel.level.value).toBeLessThanOrEqual(roadLevel);
  expect(spray.level.value).toBe(0);
  ride('SAND');
  expect(gravel.level.value).toBeLessThan(roadLevel / 2);
  expect(spray.level.value).toBeGreaterThan(0);
  const sandHz = spray.hz.value;
  ride('SAND', 64, true);
  expect(gravel.level.value).toBe(0);
  expect(spray.hz.value).toBeGreaterThan(sandHz * 2);
  ride('SAND', 0);
  expect(spray.level.value).toBe(0);
  ride('SCREE', 0);
  expect(gravel.level.value).toBe(0);
  expect(node.start).toHaveBeenCalledTimes(voices);
  fx.dispose();
});

it('allocates opponent engines on the first grid and reuses them across races', () => {
  const { ctx, node } = audioClock();
  const fx = new Sfx();
  const session = new Session('QUARRY');
  session.reset('race');
  fx.setEnabled(true);
  fx.update(true, 10, 0.6, true, false, false);
  const solo = node.start.mock.calls.length;
  const ride = () => fx.update(true, 10, 0.6, true, false, false, 1, 0, false, 0.25, new Pack(session));
  ctx.currentTime = 1;
  ride();
  expect(node.start).toHaveBeenCalledTimes(solo + 3);
  fx.update(false, 0, 0, false, false, false);
  ctx.currentTime = 2;
  fx.update(true, 10, 0.6, true, false, false);
  ctx.currentTime = 3;
  ride();
  expect(node.start).toHaveBeenCalledTimes(solo + 3);
  fx.dispose();
});

it('makes a stronger secondary impact on a fall and obeys mute', () => {
  const { ctx, targets } = audioClock();
  const fx = new Sfx();
  fx.setEnabled(true);
  fx.update(true, 60, 0.62, true, false, false);
  ctx.currentTime = 1;
  targets.length = 0;
  fx.hit(0.4, false);
  expect(targets.length).toBe(4);
  const scrape = targets[0].level;
  targets.length = 0;
  fx.hit(1, true);
  expect(targets[0].level).toBeGreaterThan(scrape);
  expect(targets.some((p) => p.at >= 1.2 && p.level > 0)).toBe(true);
  fx.setEnabled(false);
  targets.length = 0;
  fx.hit(1, true);
  expect(targets.length).toBe(0);
  fx.dispose();
});
