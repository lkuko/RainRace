import { lerp } from '../core/math';
import type { Bike } from '../sim/bike';
import { precisionGates, precisionLane, waveEnd, waveGates, type PrecisionGate } from '../world/neon';
import { STEP } from './fall';
import type { RoadCue } from './ride-feedback';

export interface GatePass {
  gate: PrecisionGate;
  clean: boolean;
  detail: string;
}

const laneError = (side: number, d: number) => side * precisionLane.centre - d;
const inLane = (error: number) => Math.abs(error) <= precisionLane.halfWidth;

// The coloured strip is a single timing line. Steer freely on either
// side of it, then pay for a miss in actual lost momentum, never clock time.
export class PrecisionRun {
  readonly passes = new Map<number, GatePass>();
  private previousD = 0;
  private feedback?: GatePass;
  private ticks = 0;
  private streak = 0;

  respawn() {
    this.ticks = 0;
    this.streak = 0;
    this.feedback = undefined;
  }

  beforeStep(b: Bike) {
    this.previousD = b.proj.d;
    if (!this.ticks) return;
    this.ticks--;
    if (this.feedback?.clean) return;
    // Magnetic drag leaves steering and brakes available. A stalled rider
    // can still pull away. Remove it gradually over the final quarter second.
    const speed = Math.hypot(b.vx, b.vz);
    if (speed <= 10) return;
    const gain = Math.min(1, this.ticks * STEP * 4);
    const ratio = Math.max(10 / speed, 1 - .92 * gain * STEP);
    b.vx *= ratio;
    b.vz *= ratio;
  }

  cross(b: Bike, previous: number, m: number): number | undefined {
    if (previous >= m || m - previous >= 1) return;
    for (const gate of precisionGates) {
      if (previous >= gate.m || m < gate.m) continue;
      const t = (gate.m - previous) / (m - previous);
      let clean: boolean, detail: string, excess = 0;
      if ('limit' in gate) {
        // Bike.step samples the dash before applying this tick's forces.
        // Include the portion of the braking tick spent before the line.
        const speed = Math.round(3.6 * lerp(b.speed, Math.hypot(b.vx, b.vy, b.vz), t));
        excess = Math.max(0, speed - gate.limit);
        clean = excess === 0;
        detail = clean ? speed + ' km/h' : '超速 ' + excess + ' km/h';
      } else {
        const error = laneError(gate.side, lerp(this.previousD, b.proj.d, t));
        clean = inLane(error);
        detail = clean ? (gate.side < 0 ? '左线' : '右线')
          : (error > 0 ? '偏左 ' : '偏右 ') + (Math.ceil((Math.abs(error) - precisionLane.halfWidth) * 10) / 10) + ' 米';
      }
      this.feedback = { gate, clean, detail };
      this.passes.set(gate.m, this.feedback);
      // The yellow ramp can still be powering a 138 km/h approach. Running
      // straight through the speed check must cost more than braking for it.
      this.ticks = Math.round((clean ? .72 : 1 + Math.min(1, excess / 50)) / STEP);
      // Only consecutive, forward passes in the current attempt qualify.
      // Old entries in the post-race report cannot carry a streak over a reset.
      this.streak = clean && gate === waveGates[this.streak] ? this.streak + 1 : 0;
      return this.streak === waveGates.length ? waveEnd : undefined;
    }
    return undefined;
  }

  cue(b: Bike, m: number): RoadCue | undefined {
    if (this.ticks && this.feedback) {
      const { clean, detail } = this.feedback;
      if (this.streak) {
        const next = waveGates[this.streak];
        const text = next && 'side' in next
          ? '连过 ' + this.streak + '/3 · 下一门向' + (next.side < 0 ? '左' : '右')
          : '三连成功 · 加速 ' + (waveEnd - this.feedback.gate.m) + ' m';
        return { id: 'precision-result', kind: 'surface', text };
      }
      return { id: 'precision-result', kind: clean ? 'surface' : 'hazard',
        text: detail + (clean ? ' · 精准通过' : ' · 触发减速') };
    }
    const gate = precisionGates.find(g => m < g.m && m >= g.m - 58);
    if (!gate) return;
    const distance = Math.ceil(gate.m - m) + ' m';
    if ('limit' in gate) {
      const speed = Math.round(b.speed * 3.6);
      const safe = speed <= gate.limit;
      const turn = gate.m === 132 ? '左回头弯' : '末段左弯';
      return { id: 'precision-brake', kind: safe ? 'surface' : 'hazard',
        text: turn + ' ' + distance + ' · ' + (safe ? '达标 ' : '减至 ') + gate.limit + ' km/h' };
    }
    const error = laneError(gate.side, b.proj.d);
    const safe = inLane(error);
    const steer = safe ? '保持至过线' : error < 0 ? '← 向左' : '向右 →';
    return { id: 'precision-line', kind: safe ? 'surface' : 'hazard',
      text: (gate.side < 0 ? '左' : '右') + '侧绿区 ' + distance + ' · ' + steer };
  }
}
