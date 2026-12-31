import { clamp, lerp } from '../core/math';
import type { Bike } from '../sim/bike';
import { PINE, pineOffset } from '../world/pine';
import type { RideStyle, RoadCue } from './ride-feedback';

/** Per-run state. The gate result depends on where the tyres actually
 * crossed, regardless of assisted route selection or manual steering. */
export class PineRun {
  taking = false;
  private lastGate = -1;
  private outcome = '';
  private until = 0;

  reset() {
    this.taking = false;
    this.lastGate = -1;
    this.until = 0;
  }

  select(m: number, assist: boolean, fresh: number, sliding: boolean) {
    if (!assist || m < PINE.entry - 30 || m >= PINE.exit) this.taking = false;
    else if (m <= PINE.entry + 8) {
      if (sliding) this.taking = false;
      else if (fresh) this.taking = fresh > 0;
    }
  }

  cue(m: number, d: number, assist: boolean, now: number, finish: number): RoadCue | null {
    const hazard = (id: string, text: string): RoadCue => ({ id, kind: 'hazard', text });
    if (m >= PINE.brake - 10 && m < PINE.hairpin + 15)
      return hazard('hairpin', '左发卡弯 · 提前刹车');
    if (finish > PINE.entry && m >= PINE.entry - 30 && m <= PINE.entry + 8 && !this.taking)
      return hazard('forest', (assist ? '轻点右转' : '向右切入') + '走林门 · 主路更稳');
    if (now < this.until) return hazard('gate-hit', this.outcome);
    if (this.taking || (d > 5 && Math.abs(d - pineOffset(m)) <= PINE.width + PINE.buffer)) {
      // Distances along the main road overstate the length of the cut.
      const next = PINE.gates.findIndex(gate => gate > m);
      if (next >= 0) return hazard('gate',
        `林门 ${next + 1}/${PINE.gates.length} · ${Math.ceil(PINE.gateSpeed * 3.6)} km/h 以上穿门`);
      if (m < PINE.exit - 50) return { id: 'forest-merge', kind: 'surface', text: '林门出口 · 向左汇入主路' };
    }
    if (m >= PINE.warning && m < PINE.crest)
      return hazard('crest', '坡顶盲弯 · 减速，先右后左');
    if (m >= PINE.crest && m < PINE.blindEnd - 35)
      return hazard('blind', m < 1520 ? '下坡左弯 · 留意出弯' : '向右回正');
    return null;
  }

  cross(b: Bike, from: number, to: number, priorD: number, now: number, style: RideStyle) {
    if (to <= from || to < PINE.gates[0] || from >= PINE.gates[1]) return 0;
    for (const gate of PINE.gates) {
      if (from >= gate || to < gate) continue;
      const d = lerp(priorD, b.proj.d, clamp((gate - from) / (to - from), 0, 1)) - pineOffset(gate);
      const miss = Math.abs(d);
      if (miss > PINE.width + PINE.buffer) return 0;
      const fresh = gate > this.lastGate;
      this.lastGate = Math.max(this.lastGate, gate);
      // Allow for the handlebars and the radius of the orange post.
      if (Math.abs(miss - PINE.gateHalf) < .57) {
        b.vx *= .55;
        b.vz *= .55;
        b.vL *= .55;
        b.vT *= .55;
        b.speed = Math.hypot(b.vx, b.vy, b.vz);
        b.wobble = Math.max(b.wobble, .36);
        style.breakCombo(now);
        this.outcome = '擦撞林门 · 失速';
        this.until = now + .85;
        return -Math.sign(d);
      }
      if (miss < PINE.gateHalf && b.vT >= PINE.gateSpeed && b.grounded) {
        if (fresh) style.award('line', '保速穿门', 150, now);
      } else {
        style.breakCombo(now);
        this.outcome = miss >= PINE.gateHalf ? '错过林门' : '未能保速穿门';
        this.until = now + .75;
      }
    }
    return 0;
  }
}
