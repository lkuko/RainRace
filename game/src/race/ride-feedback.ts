import { clamp } from '../core/math';
import type { TrackDef, SurfaceKind } from '../data/tracks';
import { WHEELBASE, type Bike, type BikeEvent } from '../sim/bike';
import { COAST_GRAVEL } from '../world/gravel';
import { lowBars, rockBounds } from '../world/course';
import { sampleRouteEffects, type RouteEffects } from './route-effects';

export interface RoadCue {
  id: string;
  kind: 'hazard' | 'wind' | 'dust' | 'surface';
  text: string;
  barSide?: number;
  slideCue?: 'prepare' | 'press';
}

interface RoadSection {
  type: 'rock' | 'dip' | 'gravel' | 'bar';
  start: number;
  end: number;
  d: number;
  radius: number;
}

// Use the same entry, exit and lateral limits for warnings and clean passes.
export function roadSections(def: TrackDef, startS: number) {
  const sections: RoadSection[] = [];
  for (const [at, tip] of lowBars[def.id]) {
    sections.push({ type: 'bar', start: at, end: at, d: tip, radius: 0 });
  }
  if (def.id === 'COAST') {
    for (const patch of COAST_GRAVEL) sections.push({ ...patch, type: 'gravel' });
  }
  for (const f of def.features) {
    const s = f.s - startS;
    if (f.type === 'rock') {
      const { along, across } = rockBounds(f);
      sections.push({ type: f.type, start: s - along, end: s + along, d: f.d, radius: across });
    } else if (f.type === 'dip') {
      sections.push({ type: f.type, start: s, end: s + f.len, d: 0, radius: def.hw });
    }
  }
  return sections.sort((a, b) => a.start - b.start);
}

export function sampleRoadCue(
  def: TrackDef,
  courseStartS: number,
  distance: number,
  lateral: number,
  speed: number,
  surface: SurfaceKind,
  effects: RouteEffects,
  sections = roadSections(def, courseStartS),
  finish = Infinity,
  elapsed = 0,
): RoadCue | null {
  const horizon = clamp(6 + speed * 1.65, 14, 44);
  for (const section of sections) {
    const { type, start, end, d, radius } = section;
    const ahead = start - distance;
    if (start >= finish) break;
    if (type === 'bar') {
      if (ahead < -WHEELBASE / 2 || ahead > clamp(8 + speed * 1.9, 18, 50)) continue;
      const range = ahead > 0 ? ` ${Math.ceil(ahead)} m` : '';
      return {
        id: type + start, kind: 'hazard', barSide: Math.sign(d),
        // Leave time for the lean to develop without starting so early it runs out.
        slideCue: ahead > speed * 1.05 ? 'prepare' : ahead >= speed * 0.4 ? 'press' : undefined,
        text: (d > 0 ? '右侧' : '左侧') + '限高杆' + range,
      };
    }
    if (ahead > horizon) break;
    if (distance > end) continue;
    const id = type + start;
    const range = ahead > 0 ? '  ' + Math.ceil(ahead) + ' m' : '';
    if (type === 'dip') return { id, kind: 'hazard', text: '砂坑' + range + '  ·  松油吸震' };
    if (type === 'rock') {
      // The narrow gap on the shoulder side cannot fit the bike safely.
      const blocked = Math.sign(d) * lateral > Math.abs(d) - radius - 1;
      const action = blocked ? (d > 0 ? '← 左绕' : '右绕 →') : '保持路线';
      return { id, kind: 'hazard', text: (d > 0 ? '右侧巨岩' : '左侧巨岩') + range + '  ·  ' + action };
    }
    if (Math.abs(lateral - d) > radius + 0.35) continue;
    const action = ahead <= 0 ? '减少转向' : lateral <= d ? '← 左绕' : '右绕 →';
    return { id, kind: 'hazard', text: '碎石带' + range + '  ·  ' + action };
  }
  if (surface === 'WATER') return { id: 'surface-water', kind: 'surface', text: '积水  ·  轻柔修正' };
  if (surface === 'SAND') return { id: 'surface-sand', kind: 'surface', text: '松砂  ·  收油更稳' };
  if (surface === 'SCREE') return { id: 'surface-scree', kind: 'surface', text: '碎石带  ·  抓地下降' };
  if (def.id === 'COAST' && speed > 5) {
    const wind = effects.crosswind;
    if (Math.abs(wind) >= 0.38) {
      return { id: 'crosswind' + Math.sign(wind), kind: 'wind', text: wind > 0 ? '侧风 →  ·  向左微调' : '侧风 ←  ·  向右微调' };
    }
    const preview = Math.min(finish - distance, speed * 1.05);
    if (preview > 5) {
      const gust = sampleRouteEffects('COAST', distance + preview, elapsed + preview / speed);
      if (Math.abs(gust.crosswind) >= 0.42) {
        return { id: 'gust', kind: 'wind', text: gust.crosswind > 0 ? '前方侧风 →' : '前方侧风 ←' };
      }
    }
    if (effects.headwind >= 0.72) return { id: 'headwind', kind: 'wind', text: '顶风  ·  车速受阻' };
  }
  if (effects.dust >= 0.58) return { id: 'quarry-dust', kind: 'dust', text: '扬尘  ·  能见度与抓地下降' };
  return null;
}

export interface StyleAward {
  kind: 'landing' | 'pump' | 'slide' | 'wheelie' | 'line';
  label: string;
  points: number;
  combo: number;
}

/** Small run-local style score. Technical control earns points, impacts end a chain. */
export class RideStyle {
  score = 0;
  combo = 0;
  sequence = 0;
  flash = '';
  bestCombo = 0;
  private comboUntil = 0;
  private flashUntil = 0;
  private lastAwardAt = -1;
  private priorScore = 0;
  private priorBest = 0;

  reset() {
    this.score = this.combo = this.bestCombo = this.comboUntil = this.flashUntil = 0;
    this.sequence = 0;
    this.lastAwardAt = -1;
    this.flash = '';
  }

  visible(now: number) {
    return now < this.flashUntil;
  }

  currentCombo(now: number) {
    return now <= this.comboUntil ? this.combo : 0;
  }

  update(events: readonly BikeEvent[], now: number) {
    if (!this.visible(now)) this.flash = '';
    this.combo = this.currentCombo(now);
    if (events.some(e => e.type === 'crash' || e.type === 'bump' || (e.type === 'land' && e.grade === 'rough'))) {
      this.breakCombo(now);
      return false;
    }
    for (const event of events) {
      if (event.type === 'land') {
        this.award('landing', event.grade === 'perfect' ? '完美落地' : '干净落地', event.grade === 'perfect' ? 260 : 160, now);
      } else if (event.type === 'tech' && event.kind === 'pump') {
        this.award('pump', '悬挂泵压', 75, now);
      } else if (event.type === 'slide' && event.time >= 0.55) {
        this.award('slide', '稳定滑行', 55, now);
      } else if (event.type === 'wheelie' && event.time >= 1.1) {
        this.award('wheelie', '稳定抬轮', 45, now);
      }
    }
    return true;
  }

  award(kind: StyleAward['kind'], label: string, base: number, now: number) {
    if (this.lastAwardAt !== now) {
      this.lastAwardAt = now;
      this.priorScore = this.score;
      this.priorBest = this.bestCombo;
    }
    this.combo = now <= this.comboUntil ? Math.min(9, this.combo + 1) : 1;
    const points = Math.round(base * (1 + Math.min(4, this.combo - 1) * 0.2));
    this.score += points;
    this.sequence++;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    this.comboUntil = now + 2.6;
    this.flashUntil = now + 1.5;
    this.flash = `${label}  +${points}`;
    return { kind, label, points, combo: this.combo } satisfies StyleAward;
  }

  breakCombo(now: number) {
    // Pack resolves contact after the bike tick, including on an award frame.
    if (this.lastAwardAt === now) {
      this.score = this.priorScore;
      this.bestCombo = this.priorBest;
    }
    this.combo = this.currentCombo(now);
    if (!this.combo) return;
    this.combo = 0;
    this.sequence++;
    this.flash = '失衡  ·  连段中断';
    this.flashUntil = now + 1.1;
    this.comboUntil = 0;
  }
}

/** Qualify over a whole section, including the front and rear wheel crossings. */
export class LineJudge {
  private active?: RoadSection;
  private cleared = -Infinity;
  private wetStart?: number;
  private lastWet = -Infinity;
  private windStart?: number;
  private lastWind = -Infinity;
  constructor(readonly sections: RoadSection[]) {}

  interrupt() {
    this.active = this.wetStart = this.windStart = undefined;
  }

  reset() {
    this.interrupt();
    this.cleared = this.lastWet = this.lastWind = -Infinity;
  }

  step(b: Bike, prior: number, next: number, steer: number, now: number, style: RideStyle) {
    if (next <= prior || b.speed < 8 || !b.grounded || b.wobble > 0) {
      this.interrupt();
      return;
    }
    const stable = Math.abs(b.proj.d) <= b.course.hw - 0.6 && b.slide <= 0.42 && Math.abs(b.vL) <= 2.1;
    for (const section of this.sections) {
      const { start, end, d, radius, type } = section;
      const entry = start - WHEELBASE / 2;
      if (entry > next) break;
      if (end <= this.cleared || prior > end + WHEELBASE / 2) continue;
      if (prior < entry) this.active = section;
      if (this.active !== section) continue;
      // Stay under the beam from entry to exit. Cutting in past its tip or
      // landing on the far side cannot earn the slide bonus.
      const qualified = type === 'bar'
        ? b.drift > 0 && (b.proj.d - d) * Math.sign(d) >= 0 && Math.abs(b.proj.d) < b.course.hw
        : stable && (type === 'dip' || (Math.abs(b.proj.d - d) > radius + 0.12 && b.surface !== 'SCREE'));
      if (!qualified) {
        this.active = undefined;
        continue;
      }
      if (next <= end + WHEELBASE / 2) continue;
      this.active = undefined;
      this.cleared = end;
      if (type === 'bar') style.award('slide', '侧滑过杆', 120, now);
      else if (type === 'rock') style.award('line', '绕过巨岩', 95, now);
      else if (type === 'gravel') style.award('line', '避开碎石', 70, now);
      else if (Math.abs(b.roll) < 0.34) style.award('line', '稳过砂坑', 80, now);
    }
    if (!stable) {
      this.wetStart = this.windStart = undefined;
      return;
    }
    if (b.surface === 'WATER') {
      this.wetStart ??= prior;
    } else if (this.wetStart !== undefined) {
      if (next - this.wetStart >= 4 && next > this.lastWet + 12) {
        style.award('line', '平稳涉水', 50, now);
        this.lastWet = next;
      }
      this.wetStart = undefined;
    }
    if (b.course.def.id !== 'COAST') return;
    const wind = sampleRouteEffects('COAST', next, b.environmentTime).crosswind;
    if (steer * wind <= -0.38 && next > this.lastWind + 45) {
      this.windStart ??= next;
      if (next - this.windStart >= 2 && Math.abs(b.vL) < 1.2) {
        style.award('line', '迎风修正', 65, now);
        this.lastWind = next;
        this.windStart = undefined;
      }
    } else this.windStart = undefined;
  }
}
