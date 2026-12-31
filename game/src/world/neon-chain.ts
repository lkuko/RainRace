// Metres along the pitch circle. The same travel drives the chain links,
// the two sheaves and the sound of each link entering the windlass.
export const chainPitch = .4;
export const crownHeight = (length: number) => length + .8;

/** Local +Y is up and -Z runs from the trunnion to the free end.
 * Follow the taut run from the rotating shackle to the upper tangent,
 * then wrap around the wheel until the chain hangs vertically. */
export function chainRun(length: number, angle: number) {
  const sin = Math.sin(angle), cos = Math.cos(angle);
  const y = (length - .95) * sin + cos - crownHeight(length);
  const z = -(length - .95) * cos + sin;
  const d = Math.hypot(y, z), radius = 1.15;
  const tangent = Math.atan2(y, -z) + Math.acos(radius / d);
  const straight = Math.sqrt(d * d - radius * radius);
  return { y, z, radius, straight, tangent, travel: straight + radius * (Math.PI - tangent) };
}
