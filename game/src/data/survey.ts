import { smooth } from '../core/math';

// Survey stations are [metres, heading in degrees, height]. Integrate heading
// rather than lateral displacement to keep gates and corner exits aligned.
type Station = [number, number, number];
export function survey(stations: Station[], switchbacks = false) {
  let x = 0,
    z = 0;
  const points: Station[] = [[0, stations[0][2], 0]];
  for (let i = 1; i < stations.length; i++) {
    const [s0, a0, h0] = stations[i - 1],
      [s1, a1, h1] = stations[i];
    for (let m = s0 + 1; m <= s1; m++) {
      const t = (m - .5 - s0) / (s1 - s0);
      // A constant-radius middle with short curvature ramps keeps the
      // inside of a switchback open for a second, narrower path.
      const u = Math.min(t, 1 - t);
      const turn = (u < .08 ? u * u / .16 : u - .04) / .92;
      const mix = switchbacks && Math.abs(a1 - a0) >= 120
        ? (t < .5 ? turn : 1 - turn) : smooth(s0, s1, m - .5);
      const angle = (a0 + (a1 - a0) * mix) * Math.PI / 180;
      x += Math.sin(angle);
      z -= Math.cos(angle);
      if (m % 10 === 0 || (switchbacks && m > 100 && m < 1700 && m % 5 === 0))
        points.push([x, h0 + (h1 - h0) * smooth(s0, s1, m), z]);
    }
  }
  return points;
}
