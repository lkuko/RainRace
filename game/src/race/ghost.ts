import { lerp, wrapPi } from '../core/math';
import { getRoute } from '../data/routes';
import type { RunMode, TrackId } from '../data/tracks';
import { ridingPose } from '../sim/pose';
import { makeFork, roadClearance } from '../world/fork';
import { NEON, neonRoads, neonWidth } from '../world/neon';
import { cutMetres, QUARRY, quarryBuffer, quarryCut } from '../world/quarry-route';
import { FALL_DURATION, MIN_FALL_DURATION, MIN_RECOVERY_PENALTY, RECOVERY_PENALTY } from './fall';
import { centiseconds, keyFor, type Score } from './records';
import { courseFor, type Session } from './session';

// Ground samples retain the original five integers. When a wheel lifts,
// add height and pitch relative to the road between the two axles.
type GroundPoint = [cs: number, cm: number, sideCm: number, yawMrad: number, rollMrad: number];
// Timing metres alone cannot locate a rider on the interchange or quarry trail.
type WorldPoint = [...GroundPoint, xCm: number, yCm: number, zCm: number, pitchMrad: number];
type Point = GroundPoint | [...GroundPoint, liftCm: number, pitchOffsetMrad: number] | WorldPoint;
const SPACING = 5; // hundredths
// Manual resets and legacy recovery gaps also fit between these two extremes.
const MIN_GAP = Math.round(100 * (MIN_FALL_DURATION + MIN_RECOVERY_PENALTY)) - 1;
const MAX_GAP = Math.round(100 * (FALL_DURATION + RECOVERY_PENALTY)) + SPACING + 1;
const LIMIT = 12000; // bound memory on abandoned runs
export interface GhostPose {
  distance: number;
  lateral: number;
  yaw: number;
  roll: number;
  lift: number;
  pitchOffset: number;
  world?: { x: number; y: number; z: number; pitch: number };
}

export class GhostRecorder {
  private points: Point[] = [];
  private next = 0;
  private recoveries = 0;
  private complete = false;

  capture(s: Session) {
    if (s.fall.active || s.mode === 'practice' || s.mode === 'race' || this.complete || this.points.length >= LIMIT)
      return;
    const reset = this.recoveries !== s.recoveries;
    if (!reset && !s.finished && s.time + 1e-7 < this.next) return;
    const t = centiseconds(s.time);
    this.next = s.time + SPACING / 100;
    this.recoveries = s.recoveries;
    const b = s.bike;
    const base: GroundPoint = [
      t,
      Math.round(s.distance * 100),
      Math.round(b.proj.d * 100),
      Math.round(wrapPi(b.yaw) * 1000),
      Math.round(b.roll * 1000),
    ];
    let point: Point = base;
    const world = s.neon || s.quarry?.taking;
    if (world || !b.gF || !b.gR) {
      // A world sample keeps the deck pose at recording time, even across a penalty.
      const { ground, lift, pitch, groundPitch } = ridingPose(
        b.course, b.proj.s, b.proj.d, b.yaw, b.y, b.pitch, b.gF, b.gR, b.terrain.bridgeLift,
      );
      point = world
        ? [...base, Math.round(b.x * 100), Math.round((ground + lift) * 100), Math.round(b.z * 100), Math.round(wrapPi(pitch) * 1000)]
        : [...base, Math.round(lift * 100), Math.round(wrapPi(pitch - groundPitch) * 1000)];
    }
    if (this.points.at(-1)?.[0] === t) this.points.pop();
    this.points.push(point);
    this.complete = s.finished;
  }

  finish(): GhostTrack | null {
    return this.complete ? new GhostTrack(this.points) : null;
  }
}

function quarryRoad() {
  return courseFor(getRoute('QUARRY'));
}

// Only the violet launch apron exceeds the usual 9 m half-width. The
// recorded distance is a timing coordinate, so locate it in world space.
function onLaunchApron(point: WorldPoint) {
  const [, cm, lateral, , , x, , z] = point;
  if (cm < NEON.D * 100 || cm > NEON.C * 100) return false;
  const { jump } = neonRoads(courseFor(getRoute('NEON')));
  const p = jump.project(x / 100, z / 100, -1, { s: 0, d: 0, i: 0 });
  return Math.abs(p.d - lateral / 100) < .05 && Math.abs(p.d) <= neonWidth('jump', p.s - jump.startS) + .2;
}

// At either junction, convert just the neighbouring main-road sample.
// Its last fields describe lift and pitch offset, never world coordinates.
function worldFrame(point: Point) {
  if (point.length === 9) return { x: point[5] / 100, y: point[6] / 100, z: point[7] / 100, pitch: point[8] / 1000 };
  const c = quarryRoad(), s = c.startS + point[1] / 100, d = point[2] / 100;
  const { x, z } = c.pointAt(s, d, { x: 0, z: 0 });
  const { ground, groundPitch } = ridingPose(c, s, d, point[3] / 1000);
  return { x, z, y: ground + (point[5] ?? 0) / 100, pitch: groundPitch + (point[6] ?? 0) / 1000 };
}

function lowerBound(n: number, value: number, at: (i: number) => number) {
  let lo = 0,
    hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (at(mid) < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class GhostTrack {
  // The replay can move backwards at a reset. Compare times against the
  // earliest crossing of each distance, without reordering the actual replay.
  private readonly progress: number[] = [];
  constructor(private readonly points: readonly Point[]) {
    let farthest = -1;
    for (const p of points) this.progress.push((farthest = Math.max(farthest, p[1])));
  }

  at(seconds: number): GhostPose | null {
    // Keep an exact recovery boundary at e.g. 10.20 s on the new pose.
    const t = Math.round(seconds * 1e8) / 1e6;
    if (t < 0 || t > this.points.at(-1)![0]) return null;
    const i = lowerBound(this.points.length, t, (j) => this.points[j][0]);
    const b = this.points[i],
      a = t === b[0] ? b : this.points[Math.max(0, i - 1)];
    // A recovery skips the penalty on the race clock. Disappear during
    // the skipped interval and cut to the new position, never drive backwards.
    if (b[0] - a[0] > SPACING + 1 && t < b[0]) return null;
    const f = a === b ? 0 : (t - a[0]) / (b[0] - a[0]);
    const pose: GhostPose = {
      distance: lerp(a[1], b[1], f) / 100,
      lateral: lerp(a[2], b[2], f) / 100,
      yaw: a[3] / 1000 + wrapPi((b[3] - a[3]) / 1000) * f,
      roll: lerp(a[4], b[4], f) / 1000,
      lift: 0,
      pitchOffset: 0,
    };
    if (a.length === 9 || b.length === 9) {
      const start = worldFrame(a), end = worldFrame(b);
      pose.world = {
        x: lerp(start.x, end.x, f),
        y: lerp(start.y, end.y, f),
        z: lerp(start.z, end.z, f),
        pitch: start.pitch + wrapPi(end.pitch - start.pitch) * f,
      };
    } else {
      const pitch = (a[6] ?? 0) / 1000;
      pose.lift = lerp(a[5] ?? 0, b[5] ?? 0, f) / 100;
      pose.pitchOffset = pitch + wrapPi((b[6] ?? 0) / 1000 - pitch) * f;
    }
    return pose;
  }

  timeAt(metres: number): number {
    const d = metres * 100;
    const i = lowerBound(this.progress.length, d, (j) => this.progress[j]);
    if (i === 0) return 0;
    const a = this.points[i - 1],
      b = this.points[i];
    if (b[0] - a[0] > SPACING + 1 || b[1] <= a[1]) return b[0];
    return lerp(a[0], b[0], (d - a[1]) / (b[1] - a[1]));
  }

  encode(key: string, score: Score) {
    return JSON.stringify({ key, score, points: this.points });
  }

  static decode(raw: string, key: string, score: Score, endM: number, id: TrackId = 'COAST', assist = true) {
    if (raw.length > 600000) return null;
    try {
      const data = JSON.parse(raw);
      if (
        data?.key !== key ||
        data.score?.total !== score.total ||
        !Array.isArray(data.score.splits) ||
        data.score.splits.length !== score.splits.length ||
        !score.splits.every((t, i) => t === data.score.splits[i])
      )
        return null;
      const p: Point[] = data.points;
      if (
        !Array.isArray(p) ||
        p.length < 2 ||
        p.length > LIMIT ||
        p[0][0] !== 0 ||
        p[0][1] !== 0 ||
        p.at(-1)![0] !== score.total ||
        p.at(-1)![1] !== endM * 100
      )
        return null;
      const fork = id === 'NEON' ? null : makeFork(id, 0);
      const main = id === 'QUARRY' ? quarryRoad() : null;
      let last = -1;
      for (const point of p) {
        if (!Array.isArray(point) || !point.every(Number.isSafeInteger)) return null;
        const [t, d, x, yaw, roll] = point;
        if (point.length === 9) {
          if (Math.abs(point[8]) > 3142 || Math.abs(point[5]) > 300000 ||
              Math.abs(point[6]) > 10000 || Math.abs(point[7]) > 300000) return null;
          if (Math.abs(x) > 920 && (id !== 'NEON' || !onLaunchApron(point))) return null;
          if (main) {
            const m = d / 100;
            if (m < QUARRY.split - 1 || m > QUARRY.merge) return null;
            const cut = quarryCut(main);
            const at = cut.pointAt(cut.startS + cutMetres(cut, m), x / 100, { x: 0, z: 0 });
            // A sprint's final pose can overshoot its interpolated gate by one tick.
            if (Math.hypot(at.x - point[5] / 100, at.z - point[7] / 100) > 1) return null;
          } else if (id !== 'NEON') return null;
        } else {
          if (!fork || (point.length !== 5 && point.length !== 7)) return null;
          if (point.length === 7 && (point[5] < 0 || point[5] > 1000 || Math.abs(point[6]) > 3142)) return null;
          const buffer = main ? quarryBuffer(main, main.startS + d / 100, x / 100) : 0;
          if (roadClearance(fork, d / 100, x / 100, 5, !assist) + buffer < -0.201) return null;
        }
        if (
          t <= last ||
          d < 0 ||
          d > endM * 100 ||
          Math.abs(yaw) > 3142 ||
          Math.abs(roll) > 1600
        )
          return null;
        const gap = t - last;
        if (gap > SPACING + 1 && (gap < MIN_GAP || gap > MAX_GAP)) return null;
        last = t;
      }
      return new GhostTrack(p);
    } catch {
      return null;
    }
  }
}

// Keep the small score independent. A quota error on the larger replay must
// not invalidate the clock, and an older replay cannot match a faster score.
export class GhostBook {
  private readonly fallback = new Map<string, string>();
  constructor(
    private read: (key: string) => string | null,
    private write: (key: string, value: string) => boolean,
    public route: TrackId = 'COAST',
  ) {}

  private replayKey(mode: RunMode, assist: boolean) {
    // Both NEON distances use world-space poses under the new timing rules.
    return keyFor(mode, assist, this.route) + (this.route === 'NEON' ? '-ghost-v4' : '-ghost-v1');
  }

  load(mode: RunMode, assist: boolean, best: Score | null) {
    if (!best || mode === 'practice' || mode === 'race') return null;
    const key = this.replayKey(mode, assist);
    try {
      const raw = this.fallback.get(key) ?? this.read(key);
      const sectors = getRoute(this.route).sectors;
      const end = mode === 'sprint' ? sectors[0].end : sectors.at(-1)!.end;
      return raw ? GhostTrack.decode(raw, key, best, end, this.route, assist) : null;
    } catch {
      return null;
    }
  }

  save(mode: RunMode, assist: boolean, run: Score, best: Score | null, track: GhostTrack | null, temporary: boolean) {
    if (
      mode === 'practice' ||
      mode === 'race' ||
      !best ||
      run.total !== best.total ||
      !best.splits.every((t, i) => t === run.splits[i]) ||
      !track
    )
      return null;
    const key = this.replayKey(mode, assist);
    const raw = track.encode(key, best);
    try {
      if (!temporary && this.write(key, raw)) {
        this.fallback.delete(key);
        return 'saved';
      }
    } catch {
      /* Keep the matching replay for this session. */
    }
    this.fallback.set(key, raw);
    return 'temporary';
  }
}
