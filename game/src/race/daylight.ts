import { smooth } from '../core/math';

export type TimeMode = 'day' | 'dusk' | 'night' | 'cycle';

// The remaining fraction (1 - dusk - night) is full daylight.
export type Daylight = Readonly<{ dusk: number; night: number }>;
const presets: Record<Exclude<TimeMode, 'cycle'>, Daylight> = {
  day: { dusk: 0, night: 0 },
  dusk: { dusk: 1, night: 0 },
  night: { dusk: 0, night: 1 },
};

// Use the same absolute road metres as the weather bands. The first sprint
// catches the setting sun, the forest and canyon descents take place at
// night, and sunrise lights up the final 240 metres.
export function daylight(mode: TimeMode, metres: number): Daylight {
  if (mode !== 'cycle') return presets[mode];
  const night = smooth(340, 900, metres) * (1 - smooth(1120, 1560, metres));
  const dusk = (0.68 + 0.32 * smooth(0, 270, metres)) * (1 - night) * (1 - smooth(1560, 1800, metres));
  return { dusk, night };
}
