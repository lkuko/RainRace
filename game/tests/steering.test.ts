import { describe, expect, it } from 'vitest';
import { FALL_DURATION, RECOVERY_PENALTY } from '../src/race/fall';
import { Session, STEP } from '../src/race/session';
import { NEON } from '../src/world/neon';

const go = { gas: true, brake: false, left: false, right: false, rear: false };
describe('steering response', () => {
  it('allows an unassisted rider to leave the forest road without an automatic reset', () => {
    const s = new Session('PINE');
    s.assist = false;
    s.reset('sprint');
    for (let i = 0; i < 120 * 12; i++) s.step(go);
    expect(s.recoveries).toBe(0);
    expect(Math.abs(s.bike.proj.d)).toBeGreaterThan(s.course.hw);
    expect(s.nearEdge).toBe(true);
  });

  it.each(['COAST', 'PINE', 'QUARRY', 'NEON'] as const)('requires rider input to get through the first %s bend', id => {
    const s = new Session(id);
    s.reset('sprint');
    expect(s.assist).toBe(true);
    let correction = 0, automaticBrake = 0;
    for (let i = 0; i < 25 / STEP && !s.fall.active && !s.finished; i++) {
      s.step(go);
      correction = Math.max(correction, Math.abs(s.bike.steer));
      automaticBrake = Math.max(automaticBrake, s.bike.brake);
    }
    expect(correction).toBeGreaterThan(0);
    expect(correction).toBeLessThanOrEqual(.14);
    expect(automaticBrake).toBe(0);
    expect(s.finished).toBe(false);
    expect(s.fall.active).toBe(true);
    // The first quarry rock can stop the rider before the outside rail.
    if (id !== 'QUARRY') expect(s.fall.cause).toBe('edge');
  });

  it('keeps steering and braking under rider control after a Neon route selection', () => {
    const s = new Session('NEON');
    s.reset('practice', 2);
    s.distance = NEON.A - 45;
    s.bike.place(s.course.startS + s.distance, 0, 22);
    for (let i = 0; i < .4 / STEP; i++) s.step({ ...go, left: true });
    expect(s.neon!.selectedPath).toBe('high');
    expect(s.bike.steer).toBeCloseTo(-1);
    expect(s.bike.brake).toBe(0);
    s.step({ ...go, brake: true });
    expect(s.bike.brake).toBe(1);
  });

  it.each([
    ['COAST', true], ['PINE', true], ['QUARRY', true], ['QUARRY', false],
  ] as const)('stops W+D and W+A at the edge on %s with assist=%s', (id, assist) => {
    const s = new Session(id);
    s.assist = assist;
    for (const progressive of [true, false]) {
      for (const right of [true, false]) {
        s.reset('sprint');
        s.progressive = progressive;
        const held = { ...go, right, left: !right };
        let warned = false;
        for (let i = 0; i < 6 / STEP && !s.fall.active; i++) {
          warned ||= s.nearEdge;
          s.step(held);
        }
        expect(warned).toBe(true);
        expect(s.fall).toMatchObject({ active: true, cause: 'edge', side: right ? -1 : 1 });
        const { bike, course } = s;
        expect(bike.proj.d).toBe(right ? course.hw : -course.hw);
        const edge = course.pointAt(bike.proj.s, bike.proj.d, { x: 0, z: 0 });
        expect(bike.x).toBeCloseTo(edge.x);
        expect(bike.z).toBeCloseTo(edge.z);
        for (let i = 0; i < Math.round(FALL_DURATION / STEP); i++) s.step(held);
        expect(s.fall.active).toBe(false);
        expect(s.recoveries).toBe(1);
        expect(s.penalty).toBe(RECOVERY_PENALTY);
        expect(bike.proj.d).toBeCloseTo(0);
      }
    }
  });

  it('nudges an offset rider inward without snapping back to the middle', () => {
    const s = new Session('PINE');
    s.bike.place(s.course.startS, s.course.hw - .5, 20);
    expect(s.nearEdge).toBe(true);
    for (let i = 0; i < .5 / STEP; i++) s.step(go);
    expect(s.bike.steer).toBeLessThan(0);
    expect(s.bike.proj.d).toBeLessThan(s.course.hw - .5);
    expect(s.bike.proj.d).toBeGreaterThan(s.course.hw - 1);
    expect(s.fall.active).toBe(false);
  });

  it.each(['COAST', 'PINE', 'QUARRY'] as const)('accepts countersteering during an assisted drift on %s', id => {
    const s = new Session(id);
    for (const right of [true, false]) {
      s.reset();
      s.bike.place(s.course.startS, 0, 19);
      const out = { ...go, drift: true, right, left: !right };
      const back = { ...out, right: !right, left: right };
      for (let i = 0; i < .4 / STEP; i++) s.step(out);
      expect(s.bike.drift).toBeGreaterThan(.9);
      expect(s.bike.steer * (right ? 1 : -1)).toBeGreaterThan(.9);
      for (let i = 0; i < .4 / STEP; i++) s.step(back);
      expect(s.bike.steer * (right ? 1 : -1)).toBeLessThan(-.9);
      expect(s.fall.active).toBe(false);
    }
  });

  it('distinguishes a 100 ms steering tap at 50 m on the forest sprint', () => {
    const s = new Session('PINE');
    const offset = (progressive: boolean) => {
      s.progressive = progressive;
      s.reset('sprint');
      for (let i = 0; i < 120 * 8 && s.distance < 50; i++) s.step(go);
      expect(s.bike.speed * 3.6).toBeCloseTo(74.56, 0);
      for (let i = 0; i < 120; i++) s.step({ ...go, right: i < 12 });
      expect(s.recoveries).toBe(0);
      return s.bike.proj.d;
    };
    const small = offset(true), direct = offset(false);
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(.8 * direct);
    expect(direct).toBeLessThan(1.5);
  });

  it.each([-1, 1])('keeps the tap light, reaches full lock promptly and reverses through neutral (side %i)', side => {
    const s = new Session('PINE');
    s.assist = false;
    s.bike.place(s.course.startS, 0, 22);
    const turn = { ...go, right: side > 0, left: side < 0 };
    for (let i = 0; i < 12; i++) s.step(turn);
    expect(s.bike.steer * side).toBeGreaterThan(.3);
    expect(s.bike.steer * side).toBeLessThan(.4);
    for (let i = 12; i < 30; i++) s.step(turn);
    expect(s.bike.steer * side).toBeCloseTo(1);
    const reverse = { ...go, left: turn.right, right: turn.left };
    for (let i = 0; i < 8; i++) s.step(reverse);
    expect(s.bike.steer * side).toBeLessThan(0);
    expect(s.bike.steer * side).toBeGreaterThan(-.2);
    expect(s.fall.active).toBe(false);
  });

  it.each([true, false])('allows small corrections without sacrificing a long turn (assist = %s)', (assist) => {
    const s = new Session();
    s.assist = assist;
    function turn(progressive: boolean, ticks: number) {
      s.reset('sprint');
      s.progressive = progressive;
      s.bike.place(s.course.startS, 0, 21);
      for (let i = 0; i < ticks; i++) s.step({ ...go, right: true });
      const angle = s.bike.steer;
      for (let i = 0; i < 60; i++) s.step(go);
      expect(s.recoveries).toBe(0);
      return { angle, offset: s.bike.proj.d };
    }
    const tap = turn(true, 10),
      direct = turn(false, 10);
    expect(tap.offset).toBeGreaterThan(0);
    expect(tap.offset).toBeLessThan(0.75 * direct.offset);
    const hold = turn(true, 56);
    expect(hold.angle).toBeCloseTo(1);
    expect(hold.offset).toBeGreaterThan(tap.offset);
  });

  it('leaves straight-line pace unchanged and clears steering pressure at a recovery', () => {
    const s = new Session();
    function roll(progressive: boolean) {
      s.reset('full');
      s.progressive = progressive;
      for (let i = 0; i < 120 * 4; i++) s.step(go);
      expect(s.fall.active).toBe(false);
      return [s.distance, s.bike.speed];
    }
    expect(roll(true)).toEqual(roll(false));
    s.reset('sprint');
    s.progressive = true;
    s.assist = false;
    for (let i = 0; i < 45; i++) s.step({ ...go, left: true });
    s.recover();
    s.bike.place(s.course.startS + s.distance, 0, 21);
    for (let i = 0; i < 10; i++) s.step({ ...go, left: true });
    expect(Math.abs(s.bike.steer)).toBeLessThan(0.4);
  });
});
