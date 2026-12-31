import { describe, expect, it } from 'vitest';
import { hitsBar } from '../src/race/contact';
import { FALL_DURATION, RECOVERY_PENALTY } from '../src/race/fall';
import { Pack } from '../src/race/pack';
import { Session, STEP } from '../src/race/session';
import { idle } from '../src/sim/bike';
import { PacedSession } from './paced-session';

const go = { gas: true, brake: false, left: false, right: false, rear: false };
const slide = { ...go, drift: true };

describe('speed-sensitive rear brake', () => {
  function entry(speed: number, side: number, assist: boolean, { brake = false, ticks = 42 } = {}) {
    const s = new Session('PINE'), b = s.bike;
    s.assist = assist;
    b.place(s.course.startS, 0, speed);
    const input = { ...go, rear: true, brake, left: side < 0, right: side > 0 };
    for (let i = 0; i < ticks; i++) s.step(input);
    expect(s.fall.active).toBe(false);
    expect(b.drift).toBe(0);
    return { speed: b.speed, slip: -side * b.vL, angle: Math.abs(Math.atan2(b.vL, b.vT)), slide: b.slide };
  }

  it.each([true, false])('adds outward slip as turn-in speed rises on either side, assist=%s', assist => {
    for (const side of [-1, 1]) {
      const slow = entry(4, side, assist), medium = entry(15, side, assist), fast = entry(24, side, assist);
      expect(slow.speed).toBeLessThan(3);
      expect(slow.slide).toBe(0);
      expect(medium.slip).toBeGreaterThan(1);
      expect(fast.slip).toBeGreaterThan(medium.slip + 1);
      expect(fast.angle).toBeGreaterThan(medium.angle);
      expect(fast.speed).toBeGreaterThan(entry(24, side, assist, { brake: true }).speed);
    }
  });

  it('keeps a straight stop stable and leaves a lifted rear tyre free', () => {
    const straight = entry(24, 0, true);
    expect(straight.angle).toBeLessThan(.02);
    expect(straight.slide).toBe(0);
    expect(straight.speed).toBeLessThan(23);
    const s = new Session('PINE'), b = s.bike;
    b.place(s.course.startS, 0, 24);
    b.y += 2;
    for (let i = 0; i < 12; i++) s.step({ ...go, rear: true, right: true });
    expect(b.gR).toBe(false);
    expect(b.slide).toBe(0);
  });

  it('preserves more speed on a short flick than a straight rear-brake stop', () => {
    const tap = entry(24, -1, false, { ticks: 24 });
    expect(tap.speed).toBeGreaterThan(entry(24, 0, false, { ticks: 24 }).speed);
    expect(tap.slip).toBeGreaterThan(1);
  });

  it.each([-1, 1])('turns the actual path more tightly than full steering alone (side %i)', side => {
    // The flat Neon grid runs along +X. Measure travel, not chassis yaw:
    // pointing the nose into a bend while sliding straight on must fail.
    function turn(speed: number, rear: boolean) {
      const s = new Session('NEON'), b = s.bike;
      s.assist = s.progressive = false;
      b.place(s.course.startS, 0, speed);
      const input = { ...go, gas: false, rear, left: side < 0, right: side > 0 };
      for (let i = 0; i < .5 / STEP; i++) s.step(input);
      expect(s.fall.active).toBe(false);
      expect(b.steer).toBe(side);
      if (rear) {
        expect(-side * b.vL).toBeGreaterThan(.5);
        expect(b.speed).toBeGreaterThan(.6 * speed);
        expect(b.speed).toBeLessThan(speed);
      }
      return { angle: side * Math.atan2(b.vz, b.vx), offset: side * b.proj.d };
    }
    for (const speed of [15, 24]) {
      const normal = turn(speed, false), rear = turn(speed, true);
      expect(rear.angle).toBeGreaterThan(normal.angle + .2);
      expect(rear.offset).toBeGreaterThan(normal.offset + .5);
    }
  });

  it.each([-1, 1])('bounds the extra turn at full rear slide (side %i)', side => {
    const s = new Session('NEON'), b = s.bike;
    function turnRate(speed: number) {
      // Start aligned on the flat grid so lateral grip adds no turn on this step.
      b.place(s.course.startS, 0, speed);
      b.steer = side;
      b.slide = 1;
      const before = Math.atan2(b.vz, b.vx);
      b.step(STEP, { ...idle(), rearBrake: true, steer: side });
      return side * (Math.atan2(b.vz, b.vx) - before) / STEP;
    }
    expect(turnRate(15)).toBeCloseTo(.684, 2);
    expect(turnRate(24)).toBeCloseTo(.505, 2);
  });

  it('keeps the rear out beyond half a second in the forest hairpin until the rider releases', () => {
    const s = new Session('PINE'), b = s.bike;
    s.distance = 220;
    // Enter from the outside of the left bend and cut across the centre.
    b.place(s.course.startS + s.distance, 2, 24);
    const turn = { ...go, rear: true, left: true };
    for (let i = 0; i < 24; i++) s.step(turn);
    expect(b.slide).toBeGreaterThan(.7);
    expect(b.vL).toBeGreaterThan(0);
    const entrySpeed = b.speed;
    for (let i = 24; i < 90; i++) {
      s.step(turn);
      expect(b.slide).toBeGreaterThan(.7);
    }
    expect(b.speed).toBeLessThan(entrySpeed);
    expect(b.slide).toBeGreaterThan(.95);
    expect(b.vL).toBeGreaterThan(1);
    expect(b.drift).toBe(0);
    expect(b.proj.d).toBeLessThan(0);
    expect(Math.abs(b.proj.d)).toBeLessThan(s.course.hw);
    expect(s.fall.active).toBe(false);
    for (let i = 0; i < 24; i++) s.step(go);
    expect(b.slide).toBeLessThan(.1);
    expect(b.holdingRearSlide).toBe(false);
    expect(s.fall.active).toBe(false);
  });

  it('keeps braking light through neutral and a change of direction until release', () => {
    const rear = { ...go, rear: true };
    function coast(repress: boolean) {
      const s = new Session('PINE'), b = s.bike;
      b.place(s.course.startS, 0, 24);
      for (let i = 0; i < 24; i++) s.step({ ...rear, right: true });
      for (let i = 0; i < 48; i++) s.step(rear);
      expect(b.steer).toBe(0);
      expect(b.slide).toBeGreaterThan(.95);
      // Compare the same trajectory, changing only whether this is a fresh press.
      if (repress) s.releaseTurn();
      s.step(rear);
      s.step(rear);
      expect(b.holdingRearSlide).toBe(!repress);
      return s;
    }
    const held = coast(false), fresh = coast(true);
    expect(held.bike.speed).toBeGreaterThan(fresh.bike.speed);
    for (let i = 0; i < 18; i++) held.step({ ...rear, left: true });
    expect(held.bike.steer).toBeLessThan(0);
    expect(held.bike.slide).toBeGreaterThan(.95);
    expect(held.fall.active).toBe(false);
  });

  it('keeps an existing slide below the entry speed but cannot start another there', () => {
    const s = new Session('PINE'), b = s.bike;
    const turn = { ...go, rear: true, right: true };
    b.place(s.course.startS, 0, 16);
    for (let i = 0; i < 42; i++) s.step(turn);
    b.vx *= .4;
    b.vy *= .4;
    b.vz *= .4;
    for (let i = 0; i < 36; i++) s.step(turn);
    expect(b.vT).toBeLessThan(8);
    expect(b.slide).toBeGreaterThan(.95);
    s.step(go);
    for (let i = 0; i < 24; i++) s.step(turn);
    expect(b.holdingRearSlide).toBe(false);
    expect(b.slide).toBeLessThan(.1);
    expect(s.fall.active).toBe(false);
  });

  it.each([true, false])('recovers grip when releasing and countersteering, gas=%s', gas => {
    const s = new Session('PINE'), b = s.bike;
    b.place(s.course.startS, 0, 24);
    const turn = { ...go, rear: true, right: true };
    for (let i = 0; i < 24; i++) s.step(turn);
    expect(b.slide).toBeGreaterThan(.7);
    const back = { ...go, gas, left: true };
    for (let i = 0; i < 24; i++) s.step(back);
    expect(b.steer).toBeLessThan(0);
    expect(b.slide).toBeLessThan(.1);
    expect(b.drift).toBe(0);
    expect(s.fall.active).toBe(false);
  });

  it.each(['key up', 'focus loss'])('keeps a slide over a bump and clears the hold on %s', release => {
    const s = new Session('PINE'), b = s.bike;
    b.place(s.course.startS, 0, 16);
    const turn = { ...go, rear: true, right: true };
    for (let i = 0; i < 60; i++) s.step(turn);
    b.y += .25;
    s.step(turn);
    expect(b.gR).toBe(false);
    expect(b.holdingRearSlide).toBe(true);
    b.y -= .25;
    for (let i = 0; i < 24; i++) s.step(turn);
    expect(b.gR).toBe(true);
    expect(b.slide).toBeGreaterThan(.95);
    if (release === 'key up') s.step(go);
    else s.releaseTurn();
    expect(b.holdingRearSlide).toBe(false);
    expect(s.fall.active).toBe(false);
  });
});

describe('controlled drift', () => {
  it.each([-1, 1])('increases lateral acceleration in a full drift (side %i)', side => {
    const s = new Session('NEON'), b = s.bike;
    b.place(s.course.startS, 0, 24);
    b.steer = side;
    b.drift = b.slide = 1;
    // On the flat +X grid, full slide leaves 9.9 m/s² of lateral grip.
    const before = b.vz;
    b.step(STEP, { ...idle(), drift: true, steer: side });
    expect(side * (b.vz - before) / STEP).toBeCloseTo(10.89, 1);
  });

  it.each([true, false])('runs out of momentum even with continuous throttle and Shift (assist = %s)', (assist) => {
    const s = new PacedSession();
    s.assist = assist;
    const b = s.bike;
    // Start upwind in manual mode so the six-second hold stays on the road.
    b.place(s.course.startS, assist ? 0 : 4, 22);
    for (let i = 0; i < 1 / STEP; i++) s.step(slide);
    expect(b.drift).toBe(1);
    expect(b.speed).toBeLessThan(21);
    for (let i = 0; i < 1.5 / STEP; i++) s.step(slide);
    let renewed = false;
    for (let i = 0; i < 3.5 / STEP; i++) {
      s.step(slide);
      renewed ||= b.drift > 0;
    }
    expect(renewed).toBe(false);
    expect(b.slide).toBeLessThan(0.1);
    expect(s.fall.active).toBe(false);
    expect(s.recoveries).toBe(0);
    expect(b.speed).toBeGreaterThan(10);
    s.step(go);
    for (let i = 0; i < 0.5 / STEP; i++) s.step(slide);
    expect(b.drift).toBe(1);
  });

  it('carries a faster entry further but loses momentum sooner with more lateral slip', () => {
    const s = new PacedSession('PINE');
    function duration(speed: number, weave = false) {
      s.reset();
      s.bike.place(s.course.startS, 0, speed);
      for (let i = 0; i < 3 / STEP && !s.bike.driftRecovering; i++) {
        const right = i % 120 < 60;
        s.step({ ...slide, right: weave && right, left: weave && !right });
      }
      expect(s.fall.active).toBe(false);
      expect(s.bike.driftRecovering).toBe(true);
      return s.time;
    }
    const fast = duration(22);
    expect(fast).toBeLessThanOrEqual(2.1 + STEP);
    expect(duration(10)).toBeLessThan(fast - 0.2);
    expect(duration(22, true)).toBeLessThan(fast - 0.1);
  });

  it('requires grip to recover before another press can initiate a slide', () => {
    const s = new Session();
    s.bike.place(s.course.startS, 0, 22);
    for (let i = 0; i < 0.6 / STEP; i++) s.step(slide);
    expect(s.bike.drift).toBe(1);
    s.step(go);
    for (let i = 0; i < 1 / STEP; i++) s.step(slide);
    expect(s.bike.drift).toBe(0);
    expect(s.bike.slide).toBeLessThan(0.1);
    s.step(go);
    for (let i = 0; i < 0.5 / STEP; i++) s.step(slide);
    expect(s.bike.drift).toBe(1);
  });

  it('links opposite drifts through the two forest bends, then returns to grip', () => {
    const s = new PacedSession('PINE');
    // The second switchback is now in the creek sector, beyond the sprint.
    s.reset('full');
    let leftSlip = 0, rightSlip = 0, widest = 0;
    for (let tick = 0; tick < 40 / STEP && s.distance < 610 && !s.fall.active; tick++) {
      const d = s.distance;
      const left = d >= 212 && d < 232, right = d >= 530 && d < 550;
      s.step({ ...go, drift: left || right, left: left && d < 222, right: right && d < 540 });
      if (left) leftSlip = Math.max(leftSlip, s.bike.vL);
      if (right) rightSlip = Math.max(rightSlip, -s.bike.vL);
      widest = Math.max(widest, Math.abs(s.bike.proj.d));
    }
    expect(s.distance).toBeGreaterThanOrEqual(610);
    expect(Math.min(leftSlip, rightSlip)).toBeGreaterThan(5);
    expect(widest).toBeLessThan(3);
    expect(s.bike.slide).toBeLessThan(0.1);
  });

  it.each([-1, 1])('swings the tail out, turns and settles when released (direction %i)', (side) => {
    const s = new Session();
    const b = s.bike;
    s.assist = false;
    const turn = { ...go, left: side < 0, right: side > 0 };
    b.place(s.course.startS, 0, 21);
    for (let i = 0; i < 80; i++) s.step(turn);
    const gripSlip = Math.abs(b.vL);
    s.reset();
    b.place(s.course.startS, 0, 21);
    for (let i = 0; i < 80; i++) s.step({ ...turn, drift: true });
    expect(b.roll * side).toBeGreaterThan(1);
    expect(-b.vL * side).toBeGreaterThan(gripSlip + 3);
    expect(b.proj.d * side).toBeGreaterThan(0.5);
    expect(b.speed).toBeGreaterThan(17);
    for (let i = 0; i < 100; i++) s.step(go);
    expect(b.drift).toBe(0);
    expect(b.slide).toBeLessThan(0.25);
    expect(Math.abs(b.roll)).toBeLessThan(0.25);
    expect(Math.abs(b.vL)).toBeLessThan(0.5);
  });

  it('requires speed and rear tyre contact, yields to both brakes and clears on recovery', () => {
    const s = new Session();
    const b = s.bike;
    for (let i = 0; i < 30; i++) s.step(slide);
    expect(b.drift).toBe(0);
    for (const input of [{ ...slide, rear: true }, { ...slide, brake: true }]) {
      b.place(s.course.startS, 0, 20);
      for (let i = 0; i < 60; i++) s.step(slide);
      expect(b.drift).toBe(1);
      for (let i = 0; i < 40; i++) s.step(input);
      expect(b.drift).toBe(0);
      for (let i = 0; i < 60; i++) s.step(slide);
      expect(b.drift).toBe(0);
    }
    b.place(s.course.startS, 0, 20);
    b.y += 2;
    for (let i = 0; i < 20; i++) s.step(slide);
    expect(b.grounded).toBe(false);
    expect(b.drift).toBe(0);
    b.place(s.course.startS, 0, 20);
    for (let i = 0; i < 60; i++) s.step(slide);
    s.recover();
    expect(b).toMatchObject({ drift: 0, driftRecovering: false, slide: 0, roll: 0, vL: 0 });
  });

  it.each(['lift', 'speed'])('does not resume a cancelled slide after regaining contact or speed (%s)', (loss) => {
    const s = new Session('PINE');
    const b = s.bike;
    b.place(s.course.startS, 0, 18);
    for (let i = 0; i < 60; i++) s.step(slide);
    expect(b.drift).toBe(1);
    if (loss === 'lift') b.y += 1.1;
    else {
      b.vx *= 0.35;
      b.vz *= 0.35;
    }
    s.step(slide);
    expect(b.driftRecovering).toBe(true);
    for (let i = 0; i < 1 / STEP; i++) s.step(slide);
    expect(b.gR).toBe(true);
    expect(b.vT).toBeGreaterThan(8);
    expect(b.drift).toBe(0);
  });
});

describe('low bar clearance', () => {
  it('previews a slide before prompting for the key and stops offering it too late', () => {
    const s = new Session('PINE');
    const at = s.course.bars[0].s - s.course.startS;
    s.bike.speed = 22;
    s.distance = at - 42;
    expect(s.roadCue?.slideCue).toBe('prepare');
    s.distance = at - 16;
    expect(s.roadCue?.slideCue).toBe('press');
    s.distance = at - 3;
    expect(s.roadCue?.slideCue).toBeUndefined();
  });

  it.each(['COAST', 'PINE', 'QUARRY'] as const)('supports both a clear centre and a deliberate slide in every %s sector', (id) => {
    const s = new PacedSession(id);
    expect(s.course.bars).toHaveLength(s.sectors.length);
    for (const [index, bar] of s.course.bars.entries()) {
      s.reset('practice', index);
      const at = bar.s - s.course.startS;
      expect(at).toBeGreaterThan(s.startM);
      expect(at).toBeLessThan(s.endM);
      s.bike.place(bar.s, 0, 22);
      expect(hitsBar(s.bike)).toBe(false);
      s.bike.place(bar.s, 3 * bar.side, 22);
      expect(hitsBar(s.bike)).toBe(true);
      s.reset('practice', index);
      let warned = false, awarded = false;
      for (let tick = 0; tick < 40 / STEP && s.distance < at + 45 && !s.fall.active; tick++) {
        const gap = at - s.distance;
        if (gap > 10 && gap < 40) warned ||= s.roadCue?.barSide === bar.side;
        const steer = gap < 36 && gap > 12;
        s.step({ ...go, right: steer && bar.side > 0, left: steer && bar.side < 0, drift: gap < 16 && gap > -3 });
        awarded ||= s.style.flash.includes('侧滑过杆');
      }
      expect(warned).toBe(true);
      expect(awarded).toBe(true);
      expect(s.distance).toBeGreaterThanOrEqual(at + 45);
      expect(s.recoveries).toBe(0);
    }
  });

  it('gives the closer washout priority over the bar and retires the warning on exit', () => {
    const s = new Session('QUARRY');
    s.bike.speed = 22;
    s.distance = 290;
    expect(s.roadCue?.text).toContain('砂坑');
    s.distance = 304;
    expect(s.roadCue?.text).toContain('右侧限高杆 16 m');
    s.distance = 321;
    expect(s.roadCue?.text).toContain('左侧巨岩');
  });

  it('knocks down upright and late entries, then restarts clear of the beam', () => {
    const s = new Session();
    const bar = s.course.bars[0];
    const at = bar.s - s.course.startS;
    for (const drift of [false, true]) {
      s.reset();
      s.distance = at - 3;
      s.bike.place(bar.s - 3, 3, 22);
      for (let i = 0; i < 40 && !s.fall.active; i++) s.step({ ...go, drift });
      expect(s.fall).toMatchObject({ active: true, cause: 'bar' });
      expect(s.style.score).toBe(0);
      for (let i = 0; i < Math.round(FALL_DURATION / STEP); i++) s.step(go);
      expect(s.bike.proj.d).toBeCloseTo(0);
      expect(s.penalty).toBe(RECOVERY_PENALTY);
      for (let i = 0; i < 4 / STEP && s.distance < at + 2; i++) s.step(go);
      expect(s.distance).toBeGreaterThanOrEqual(at + 2);
      expect(s.style.flash).not.toContain('侧滑过杆');
    }
  });

  it('uses actual height for airborne riders and keeps the post solid when leaning', () => {
    const s = new Session();
    const b = s.bike, bar = s.course.bars[0];
    b.place(bar.s, 3, 20);
    b.roll = 1.1;
    expect(hitsBar(b)).toBe(false);
    b.gF = b.gR = false;
    b.y += 0.7;
    expect(hitsBar(b)).toBe(true);
    b.y += 2;
    expect(hitsBar(b)).toBe(false);
    b.place(bar.s, s.course.hw - 0.1, 20);
    b.roll = 1.1;
    expect(hitsBar(b)).toBe(true);
    b.place(bar.s, bar.post, 20);
    b.roll = -1.1;
    expect(hitsBar(b)).toBe(true);
  });

  it('allows a brush with the end of a beam but still catches an upright rider farther in', () => {
    const { bike, course } = new Session();
    for (const bar of course.bars) {
      bike.place(bar.s, bar.tip - bar.side * .38, 15);
      expect(hitsBar(bike)).toBe(false);
      bike.place(bar.s, bar.tip - bar.side * .28, 15);
      expect(hitsBar(bike)).toBe(true);
    }
  });

  it('only rewards a full crossing once, even after a repeat approach', () => {
    const s = new Session();
    s.assist = false;
    const bar = s.course.bars[0];
    const cross = (offset: number) => {
      s.distance = bar.s - s.course.startS - 14;
      s.bike.place(bar.s - 14, offset, 22);
      for (let tick = 0; tick < 1 / STEP && s.bike.proj.s < bar.s + 1; tick++) s.step(slide);
      expect(s.fall.active).toBe(false);
      expect(s.bike.proj.s).toBeGreaterThanOrEqual(bar.s + 1);
    };
    cross(0);
    expect(s.style.score).toBe(0);
    cross(3);
    expect(s.style.score).toBe(120);
    cross(3);
    expect(s.style.score).toBe(120);
  });

  it('applies the same collision and recovery to an AI rider forced onto the blocked line', () => {
    const s = new Session();
    s.reset('race');
    const pack = new Pack(s, 1);
    const rider = pack.riders[0], bar = s.course.bars[0];
    rider.bike.place(bar.s - 3, 3, 22);
    for (let i = 0; i < 1 / STEP && !rider.fall.active; i++) pack.step();
    expect(rider.fall).toMatchObject({ active: true, cause: 'bar' });
    const after = bar.s - s.course.startS + 8;
    for (let i = 0; i < 6 / STEP && rider.distance < after; i++) pack.step();
    expect(rider.recoveries).toBe(1);
    expect(rider.distance).toBeGreaterThanOrEqual(after);
  });
});
