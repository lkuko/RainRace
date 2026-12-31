import { expect, it } from 'vitest';
import {
  controlViewport, fitControl, fitToolbar, isMobileScheme, readMobilePositions,
  stickFromPixels, stickInput, touchTime, TOUCH_ACTIONS,
} from '../src/mobile-controls';

it('ignores a small lateral wobble on both compact and full-size sticks without dropping throttle', () => {
  for (const width of [94, 108, 135, 138]) {
    const r = width * 0.3;
    for (const dx of [-6, 6]) expect(stickFromPixels(dx, -26, r))
      .toEqual({ left: false, right: false, gas: true, brake: false });
    expect(stickFromPixels(-9, -26, r).left).toBe(true);
    expect(stickFromPixels(9, -26, r).right).toBe(true);
  }
});

it('uses queued press and release times without rewinding or counting a delayed release twice', () => {
  const down = touchTime(1000, 1150, 1050);
  const up = touchTime(down, 1400, 1250);
  expect(up - down).toBe(200);
  expect(touchTime(up, 1400, 1200)).toBe(up);
  for (const stamp of [undefined, 0, NaN, 1800000000000, 1410])
    expect(touchTime(up, 1400, stamp)).toBe(1400);
});

it('maps a circular stick to throttle, brake and steering with diagonal input and a center dead zone', () => {
  expect(stickInput(0, 0)).toEqual({ left: false, right: false, gas: false, brake: false });
  expect(stickInput(0.1, -0.1)).toEqual({ left: false, right: false, gas: false, brake: false });
  expect(stickInput(0, -0.7)).toEqual({ left: false, right: false, gas: true, brake: false });
  expect(stickInput(0, 0.7)).toEqual({ left: false, right: false, gas: false, brake: true });
  expect(stickInput(-0.7, -0.7)).toEqual({ left: true, right: false, gas: true, brake: false });
  expect(stickInput(0.7, 0.7)).toEqual({ left: false, right: true, gas: false, brake: true });
});

it('accepts only known mobile schemes', () => {
  for (const value of ['two', 'three', 'stick', 'custom']) expect(isMobileScheme(value)).toBe(true);
  for (const value of ['', 'four', null, 2]) expect(isMobileScheme(value)).toBe(false);
});

it('restores six-button layouts without inventing coordinates for new controls', () => {
  const old = Object.fromEntries(TOUCH_ACTIONS.map((action, i) => [action, { x: 8 + i * 14, y: 80 }]));
  expect(readMobilePositions(JSON.stringify(old), false)).toEqual(old);
  expect(readMobilePositions(JSON.stringify({ ...old, gas: { x: '90', y: 70 } }), false)).toBeNull();
  expect(readMobilePositions('{', false)).toBeNull();
});

it('keeps stick, combat, recovery and toolbar placements without requiring hidden drive buttons', () => {
  const layout = {
    stick: { x: 15, y: 75 }, drift: { x: 75, y: 80 }, rear: { x: 88, y: 80 },
    kick: { x: 15, y: 44 }, lock: { x: 72, y: 46 }, rise: { x: 55, y: 68 }, pause: { x: 95, y: 10 },
  };
  const saved = JSON.stringify({ ...layout, map: { x: 30 }, unknown: { x: 1, y: 2 } });
  expect(readMobilePositions(saved, true)).toEqual(layout);
  expect(readMobilePositions(saved, false)).toBeNull();
  expect(readMobilePositions(JSON.stringify({ ...layout, stick: null }), true)).toBeNull();
});

const screen = { left: 40, right: 780, top: 8, bottom: 340 };
it('refits saved edge controls when the dynamic viewport or safe insets change', () => {
  const full = { width: 844, height: 390 };
  const insets = { paddingLeft: '55px', paddingRight: '55px', paddingTop: '7px', paddingBottom: '29px' };
  const saved = { x: 93, y: 87 };
  const gas = (area: ReturnType<typeof controlViewport>) => fitControl({
    x: saved.x * area.width / 100, y: saved.y * area.height / 100, width: 84, height: 84,
  }, area);
  const landscape = controlViewport(full, insets);
  expect(gas(landscape)).toEqual({ x: 747, y: 319 });
  expect(gas(controlViewport(full, { ...insets, paddingRight: '67px' }))).toEqual({ x: 735, y: 319 });
  expect(gas(controlViewport({ ...full, height: 255.5 }, insets))).toEqual({ x: 747, y: 184.5 });
  expect(gas(landscape)).toEqual({ x: 747, y: 319 });
});

it('keeps the layout toolbar off buttons when a short display cannot also fit all instruments', () => {
  const area = { left: 55, right: 725, top: 7, bottom: 120 };
  const bar = { x: 390, y: 120, width: 290, height: 56 };
  const button = { x: 390, y: 92, width: 100, height: 56 };
  const readout = { x: 390, y: 35, width: 100, height: 56 };
  expect(fitToolbar(bar, area, [button], [readout])).toEqual({ x: 390, y: 36 });
  expect(fitToolbar(bar, area, [], [button])).toEqual({ x: 390, y: 36 });
});

it('clamps the whole target to the safe area and leaves valid placements alone', () => {
  const stick = { x: -10, y: 356, width: 128, height: 128 };
  expect(fitControl(stick, screen)).toEqual({ x: 104, y: 276 });
  expect(fitControl({ ...stick, x: 300, y: 170 }, screen)).toEqual({ x: 300, y: 170 });
});

it('finds the nearest free corner between two controls and preserves it on reload', () => {
  const kick = { x: 175, y: 145, width: 100, height: 56 };
  const occupied = [
    { x: 100, y: 130, width: 100, height: 100 },
    { x: 220, y: 90, width: 100, height: 56 },
  ];
  const point = fitControl(kick, screen, occupied);
  expect(point).toEqual({ x: 208, y: 154 });
  expect(fitControl({ ...kick, ...point }, screen, occupied)).toEqual(point);
});

it('gives up the decorative gap before letting hit areas overlap on a narrow screen', () => {
  const button = { x: 22, y: 22, width: 44, height: 44 };
  const compact = { left: 0, top: 0, right: 88, bottom: 44 };
  expect(fitControl(button, compact, [button])).toEqual({ x: 66, y: 22 });
});

it('keeps a dragged button at its prior position if the instruments fill every available slot', () => {
  const area = { left: 0, top: 0, right: 100, bottom: 44 };
  const start = { x: 22, y: 22 };
  const button = { x: 78, y: 22, width: 44, height: 44 };
  const label = { x: 30, y: 22, width: 60, height: 20 };
  expect(fitControl(button, area, [label, button], 8, start)).toEqual(start);
  expect(fitControl(button, area, [label], 8, start)).toEqual(start);
  expect(fitControl(button, area, [], 8, start)).toEqual({ x: 78, y: 22 });
});
