import { clamp } from '../core/math';
import type { Bike } from '../sim/bike';
import { COAST_PATH, coastOffset, coastWind, tideClosed } from '../world/coast';
import type { RoadCue } from './ride-feedback';

const { entry, gate, exit, mergeEnd, width } = COAST_PATH;

const bends = [{ m: 135, arrow: '↰' }, { m: 395, arrow: '↱' }, { m: 760, arrow: '↰' }, { m: 980, arrow: '↱' }];

// Shared timing metres advance faster along the straight causeway. Use the
// remaining world distance, not the length of the arc, to forecast the tide.
export function tideForecast(b: Bike) {
  const c = b.course, s = c.startS + gate;
  const distance = Math.hypot(b.x - c.x[s], b.z - c.z[s]);
  return tideClosed(b.environmentTime + distance / clamp(b.speed, 18, 26));
}

export class CoastRun {
  taking = false;
  charge = 0;
  private lastSlide = -Infinity;

  reset() {
    this.taking = false;
    this.charge = 0;
  }

  select(m: number, assist: boolean, fresh: number, sliding: boolean) {
    if (!assist || m < entry - 55 || m >= exit) this.taking = false;
    else if (m <= entry + 10) {
      if (sliding) this.taking = false;
      else if (fresh) this.taking = fresh > 0;
    }
  }

  // Bank consecutive controlled slides on real turns. Braking, stopping,
  // crashing or waiting too long spends the charge without a boost.
  update(b: Bike, dt: number, gas: boolean, braking: boolean) {
    const k = Math.abs(b.course.k[b.proj.i]);
    if (braking || b.vT < 8 || b.wobble > 0 || b.events.some(e => e.type === 'bump')) {
      this.charge = 0;
      b.boost = 0;
    } else if (b.drift > .55 && !b.driftRecovering && b.gR && Math.abs(b.vL) > 1.2 && k > .006 && Math.abs(b.proj.d) < 5) {
      this.charge = Math.min(1, this.charge + dt / 2.4);
      this.lastSlide = b.environmentTime;
    } else if (b.environmentTime - this.lastSlide > 4) {
      this.charge = 0;
    } else if (!b.drift && b.grounded && k <= .006 && gas && this.charge > 0) {
      if (this.charge >= .15) b.boost = .45 + 1.65 * this.charge;
      this.charge = 0;
    }
  }

  status(b: Bike) {
    const t = b.environmentTime;
    const shift = b.speed > 5 && coastWind(t) * coastWind(t + 1.5) < 0;
    const power = this.charge ? '漂移蓄能 ' + Math.round(this.charge * 100) + '%' : b.boost > 0 ? '出弯加速' : '';
    const wind = shift ? '横风即将转向 ' + (coastWind(t + 1.5) > 0 ? '→' : '←') : '';
    return power && wind ? power + ' · ' + wind : power || wind;
  }

  cue(b: Bike, m: number, assist: boolean, finish: number): RoadCue | null {
    const hazard = (id: string, text: string): RoadCue => ({ id, text, kind: 'hazard' });
    for (const bend of bends) {
      if (bend.m >= finish - 5) break;
      if (m >= bend.m - 38 && m < bend.m + 10)
        return hazard('coast-bends', '连续弯 · 提前减速 ' + bend.arrow);
    }
    if (m < entry - 55 || m >= mergeEnd || finish <= entry) return null;
    if (m <= entry + 10 && !this.taking) {
      const turn = assist ? '轻点右转' : '靠右';
      return hazard('coast-fork', tideForecast(b)
        ? '预计涨潮 · 建议走蓝色稳线'
        : '预计低潮 · ' + turn + '走橙色近路');
    }
    if (m >= exit - 65 && m < mergeEnd - 30)
      return { id: 'coast-merge', kind: 'surface', text: '两路汇合 · 宽道可超车' };
    if (this.taking || (b.proj.d > 5 && Math.abs(b.proj.d - coastOffset(m)) < width)) {
      if (m < gate - 65) return hazard('causeway', tideForecast(b) ? '潮位将高 · 稳住车身' : '低潮窗口 · 直行冲刺');
      if (m < gate + 50) return hazard('tide', tideClosed(b.environmentTime) ? '潮位门 · 深水减速' : '潮位门 · 低潮可冲刺');
      return { id: 'coast-exit', kind: 'surface', text: '驶离潮滩 · 前方汇合' };
    }
    return null;
  }
}
