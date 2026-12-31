import { clamp } from './core/math';

// A busy renderer can delay pointer dispatch. Integrate the previous input
// only up to the event, without rewinding completed frames or using epoch time.
export function touchTime(last: number, now: number, stamp?: number) {
  return stamp !== undefined && stamp > 0 && stamp <= now ? Math.max(last, stamp) : now;
}

export const MOBILE_SCHEMES = ['two', 'three', 'stick', 'custom'] as const;
export type MobileScheme = (typeof MOBILE_SCHEMES)[number];
export const TOUCH_ACTIONS = ['left', 'right', 'drift', 'rear', 'brake', 'gas'] as const;
export type TouchAction = (typeof TOUCH_ACTIONS)[number];
export const RIDE_TOOLS = ['view', 'sound', 'fullscreen', 'pause'] as const;
export const TOUCH_CONTROLS = [...TOUCH_ACTIONS, 'stick', ...RIDE_TOOLS, 'kick', 'lock', 'rise'] as const;
export type TouchControl = (typeof TOUCH_CONTROLS)[number];
export const HUD_BLOCKS = ['chrono', 'race', 'route', 'map', 'surface', 'style', 'boost', 'speed', 'signal'] as const;
export type HudBlock = (typeof HUD_BLOCKS)[number];
export type MobileTarget = TouchControl | HudBlock;
export type Point = { x: number; y: number };
export type MobilePositions = Partial<Record<MobileTarget, Point>>;

export function readMobilePositions(value: string | null, stick: boolean): MobilePositions | null {
  if (!value) return null;
  const positions: MobilePositions = {};
  try {
    const saved = JSON.parse(value);
    for (const action of [...TOUCH_CONTROLS, ...HUD_BLOCKS]) {
      const point = saved?.[action];
      if (Number.isFinite(point?.x) && Number.isFinite(point?.y)) positions[action] = { x: point.x, y: point.y };
    }
  } catch {
    return null;
  }
  // A pre-HUD layout has only the six driving buttons. Missing targets use the live preset.
  const required = stick ? ['stick', 'drift', 'rear'] as const : TOUCH_ACTIONS;
  return required.every(action => positions[action]) ? positions : null;
}

export type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
export type ControlBox = Point & Pick<DOMRect, 'width' | 'height'>;
type Size = Pick<DOMRect, 'width' | 'height'>;
type Insets = Pick<CSSStyleDeclaration, 'paddingTop' | 'paddingRight' | 'paddingBottom' | 'paddingLeft'>;

/** Use the same dynamic viewport as the HUD. A saved centre stays relative to
 * the entire screen, while fitting and dragging use only the safe interior. */
export function controlViewport({ width, height }: Size, insets: Insets) {
  return {
    width, height,
    left: parseFloat(insets.paddingLeft), right: width - parseFloat(insets.paddingRight),
    top: parseFloat(insets.paddingTop), bottom: height - parseFloat(insets.paddingBottom),
  };
}

/** Fit a centre in the safe area. The closest non-overlapping position is
 * either on a neighbouring edge, or on an intersection of two such edges. */
export function fitControl(box: ControlBox, area: Bounds, occupied: ControlBox[] = [], gap = 8, fallback?: Point): Point {
  const { width, height } = box;
  const bound = (v: number, low: number, high: number) => low > high ? (low + high) / 2 : clamp(v, low, high);
  const limitX = (x: number) => bound(x, area.left + width / 2, area.right - width / 2);
  const limitY = (y: number) => bound(y, area.top + height / 2, area.bottom - height / 2);
  const desired = { x: limitX(box.x), y: limitY(box.y) };
  const edges = occupied.map(other => {
    const dx = (other.width + width) / 2 + gap, dy = (other.height + height) / 2 + gap;
    return { left: other.x - dx, right: other.x + dx, top: other.y - dy, bottom: other.y + dy };
  });
  const free = (x: number, y: number) => !edges.some(r => x > r.left && x < r.right && y > r.top && y < r.bottom);
  if (free(desired.x, desired.y)) return desired;
  const xs = [desired.x], ys = [desired.y];
  for (const rect of edges) {
    xs.push(limitX(rect.left), limitX(rect.right));
    ys.push(limitY(rect.top), limitY(rect.bottom));
  }
  let best = desired, distance = Infinity;
  for (const x of xs) for (const y of ys) {
    const d = (x - desired.x) ** 2 + (y - desired.y) ** 2;
    if (d < distance && free(x, y)) {
      distance = d;
      best = { x, y };
    }
  }
  // A compact viewport can fit all hit areas but have no room for the outlines.
  if (distance !== Infinity) return best;
  if (gap > 0) return fitControl(box, area, occupied, 0, fallback);
  return fallback ?? desired;
}

/** If the full layout cannot fit, cover a readout before covering a button. */
export function fitToolbar(bar: ControlBox, area: Bounds, buttons: ControlBox[], readouts: ControlBox[]) {
  return fitControl(bar, area, [...buttons, ...readouts], 8, fitControl(bar, area, buttons));
}

export function isMobileScheme(value: unknown): value is MobileScheme {
  return MOBILE_SCHEMES.includes(value as MobileScheme);
}

export interface StickInput {
  left: boolean;
  right: boolean;
  gas: boolean;
  brake: boolean;
}

/** Keep at least 7 CSS pixels of steering tolerance on a compact stick. */
export function stickFromPixels(dx: number, dy: number, radius: number) {
  return stickInput(Math.abs(dx) < 7 ? 0 : dx / radius, dy / radius);
}

/** A circular stick drives steering on X and throttle/brake on Y with a radial dead zone. */
export function stickInput(x: number, y: number, deadZone = 0.18): StickInput {
  const length = Math.hypot(x, y);
  if (length <= deadZone || !Number.isFinite(length)) return { left: false, right: false, gas: false, brake: false };
  const scale = Math.min(1, length) / length, nx = x * scale, ny = y * scale;
  return {
    left: nx < -deadZone,
    right: nx > deadZone,
    gas: ny < -deadZone,
    brake: ny > deadZone,
  };
}
