import { lerp, smooth, TAU } from '../core/math';
import { survey } from '../data/survey';

// Timing metres along the long route. The causeway shares its start and
// end tangents and cuts straight across the bay between them.
export const COAST_PATH = { entry: 1150, gate: 1400, exit: 1650, mergeEnd: 1750, width: 3.25 };
const { entry, gate, exit, mergeEnd, width } = COAST_PATH;
const offsets = new Float64Array(exit - entry + 1);
const angle = (m: number) => .6 * Math.sin(TAU * (m - entry) / (exit - entry));
export const coastPoints = survey([
  [0, 90, 4], [135, 90, 4], [320, -62, 6], [395, -62, 6],
  [585, 114, 5], [760, 114, 5], [945, -45, 8], [980, -45, 9],
  [1130, 90, 8], [entry, 90, 8],
], true);
const [startX, , startZ] = coastPoints[coastPoints.length - 1];
let x = startX, z = startZ;
for (let m = entry + 1; m <= 1800; m++) {
  const a = m <= exit ? angle(m - .5) : 0;
  x += Math.cos(a);
  z -= Math.sin(a);
  if (m < exit) offsets[m - entry] = (startZ - z) / Math.cos(angle(m));
  if (m % 5 === 0) coastPoints.push([x, 8, z]);
}

export function coastOffset(m: number) {
  if (m <= entry || m >= exit) return 0;
  const i = Math.floor(m - entry);
  return lerp(offsets[i], offsets[i + 1], m - entry - i);
}

export function causewayDrop(m: number) {
  return 6.4 * smooth(42, 178, Math.min(m - entry, exit - m));
}

export function coastWidth(m: number) {
  return 5 + 3.25 * smooth(exit - 75, exit - 20, m) * smooth(mergeEnd, mergeEnd - 40, m);
}

// The gate is a warning beacon. A rider already committed to the causeway
// can still wade through a rising tide. No invisible barrier drops on them.
export const tideLevel = (seconds: number) => .5 - .5 * Math.cos(TAU * (seconds - 65) / 36);
export const tideClosed = (seconds: number) => tideLevel(seconds) >= .5;
export const tideReach = (level: number) => 18 + level * 102;
export const tideDepth = (level: number) => .18 + .82 * level;
export function coastWater(m: number, d: number, seconds: number) {
  const along = Math.abs(m - gate);
  if (along >= tideReach(1)) return 0;
  const cross = Math.abs(d - coastOffset(m));
  if (cross >= width + .3) return 0;
  const level = tideLevel(seconds), reach = tideReach(level);
  return tideDepth(level) * smooth(reach, reach - 16, along) * smooth(width + .3, width - .6, cross);
}

export const coastWind = (seconds: number) => Math.sin(TAU * seconds / 14);
