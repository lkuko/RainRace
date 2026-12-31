import { lerp, smooth } from '../core/math';

export type WeatherMode = 'dynamic' | 'light' | 'storm' | 'clearing';
export type Climate = Readonly<{ rain: number; clear: number }>;
export const LIGHT_RAIN = 0.4;

const presets: Record<Exclude<WeatherMode, 'dynamic'>, Climate> = {
  light: { rain: LIGHT_RAIN, clear: 0 },
  storm: { rain: 1, clear: 0 },
  clearing: { rain: 0, clear: 1 },
};

// The rider travels through bands of weather. Absolute road metres give a
// practice start the same light as the corresponding gate of a complete run.
const bands: readonly [metres: number, weather: Climate][] = [
  [0, presets.light],
  [145, presets.storm],
  [190, presets.storm],
  [380, presets.clearing],
  [495, presets.clearing],
  [770, presets.light],
  [1020, presets.storm],
  [1140, presets.storm],
  [1350, presets.light],
  [1710, presets.clearing],
];

export function climate(mode: WeatherMode, distance: number): Climate {
  if (mode !== 'dynamic') return presets[mode];
  for (let i = 1; i < bands.length; i++) {
    const [end, b] = bands[i];
    if (distance > end) continue;
    const [start, a] = bands[i - 1];
    if (a === b) return a;
    const f = smooth(start, end, distance);
    return { rain: lerp(a.rain, b.rain, f), clear: lerp(a.clear, b.clear, f) };
  }
  return bands[bands.length - 1][1];
}
