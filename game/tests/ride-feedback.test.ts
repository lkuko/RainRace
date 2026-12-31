import { describe, expect, it } from 'vitest';
import { getRoute } from '../src/data/routes';
import { RideStyle, sampleRoadCue } from '../src/race/ride-feedback';
import type { BikeEvent } from '../src/sim/bike';

const calm = { headwind: 0, crosswind: 0, dust: 0 };

describe('readable route cues', () => {
  it('warns for an upcoming quarry washout and indicates the closest rock bypass', () => {
    const route = getRoute('QUARRY');
    const dip = route.def.features.find((feature) => feature.type === 'dip');
    const rock = route.def.features.find((feature) => feature.type === 'rock');
    expect(dip?.type).toBe('dip');
    expect(rock?.type).toBe('rock');
    if (dip?.type === 'dip' && rock?.type === 'rock') {
      const sand = sampleRoadCue(route.def, 25, dip.s - 25 - 6, 0, 18, 'LOOSE', calm);
      const bypass = sampleRoadCue(route.def, 25, rock.s - 25 - 6, rock.d, 18, 'LOOSE', calm);
      expect(sand?.text).toContain('砂坑');
      expect(sand?.text).toContain('松油');
      expect(bypass?.text).toContain('右侧巨岩');
      expect(bypass?.text).toContain('左绕');
      expect(sampleRoadCue(route.def, 25, rock.s - 25 - 6, 0, 18, 'LOOSE', calm)?.text).toContain('保持路线');
    }
  });

  it('explains the direction of a strong seawall gust and the effect of quarry dust', () => {
    const coast = getRoute('COAST').def;
    const quarry = getRoute('QUARRY').def;
    expect(sampleRoadCue(coast, 25, 110, 0, 18, 'GRAVEL', { ...calm, crosswind: 0.55 })?.text).toContain('→');
    expect(sampleRoadCue(quarry, 25, 80, 0, 18, 'LOOSE', { ...calm, dust: 0.8 })?.text).toContain('扬尘');
  });
});

describe('ride style rewards', () => {
  it('scores clean technical events and builds a short combo', () => {
    const style = new RideStyle();
    const landing: BikeEvent = {
      type: 'land', quality: 0.9, grade: 'perfect', air: 0.8, impact: 4, dist: 7,
      flips: 0, spins: 0, trick: null, whip: 0, scrub: false,
    };
    style.update([landing], 1);
    expect(style.score).toBe(260);
    expect(style.combo).toBe(1);
    const next = style.award('line', '稳过砂坑', 80, 2);
    expect(next.combo).toBe(2);
    expect(next.points).toBe(96);
    expect(style.score).toBe(356);
    expect(style.visible(2.1)).toBe(true);
  });

  it('never rewards a crash and clears the active combo', () => {
    const style = new RideStyle();
    style.award('pump', '悬挂泵压', 75, 1);
    style.award('line', '绕过岩脊', 95, 2);
    style.update([{ type: 'crash', reason: 'Hit the scenery', speed: 15, kicked: false }], 2.1);
    expect(style.combo).toBe(0);
    expect(style.score).toBeGreaterThan(0);
    expect(style.flash).toContain('连段中断');
  });

  it('ends a chain on a glancing contact and suppresses a same-tick award', () => {
    const style = new RideStyle();
    style.award('pump', '悬挂泵压', 75, 1);
    style.award('line', '绕过岩脊', 95, 1.5);
    const score = style.score;
    style.breakCombo(1.5);
    expect(style.score).toBe(score - Math.round(95 * 1.2));
    expect(style.combo).toBe(0);
    expect(style.flash).toContain('连段中断');
  });

  it('treats a physical scrape as an interruption', () => {
    const style = new RideStyle();
    style.award('pump', '悬挂泵压', 75, 1);
    style.update([{ type: 'bump', speed: 2, soft: true, id: 4, side: -0.4 }], 1.1);
    expect(style.combo).toBe(0);
    expect(style.flash).toContain('连段中断');
  });

  it('does not report an expired chain as broken on a later fall', () => {
    const style = new RideStyle();
    style.award('pump', '悬挂泵压', 75, 1);
    style.breakCombo(4);
    expect(style.flash).toContain('悬挂泵压');
    expect(style.flash).not.toContain('连段中断');
  });

});
