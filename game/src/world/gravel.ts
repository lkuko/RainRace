/** Loose stone on the seawall. All dimensions in metres from the timing line, +d to the right. */
export const COAST_GRAVEL = [
  { start: 80, end: 95, d: 0.7, radius: 1.65 },
  { start: 277, end: 301, d: -1.6, radius: 1.25 },
  { start: 434, end: 449, d: 1.1, radius: 1.55 },
  { start: 763, end: 786, d: -0.55, radius: 1.8 },
  { start: 914, end: 926, d: 1.7, radius: 1.25 },
  { start: 1151, end: 1174, d: -1.1, radius: 1.7 },
  { start: 1340, end: 1352, d: 0.6, radius: 1.9 },
  { start: 1657, end: 1683, d: -1.75, radius: 1.2 },
] as const;

/** Bands are ordered, with no overlapping puddles. Both sides of each band are rideable. */
export function onGravel(distance: number, lateral: number): boolean {
  for (const band of COAST_GRAVEL) {
    if (distance < band.start) return false;
    if (distance <= band.end) return Math.abs(lateral - band.d) <= band.radius;
  }
  return false;
}
