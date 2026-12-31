import { DEFAULT_AI, MAX_AI } from './grid';
import { getRoute } from '../data/routes';
import type { RunMode, TrackId } from '../data/tracks';
import type { SectorResult } from './session';

// Times are integer hundredths, so the displayed splits add to the displayed total.
export interface Score {
  total: number;
  splits: number[];
}

// A sum of 120 Hz ticks can land a few ulps below an exact half hundredth.
export function centiseconds(seconds: number) {
  return Math.round(seconds * 100 + 1e-8);
}

export function scoreRun(results: readonly SectorResult[]): Score {
  let elapsed = 0,
    total = 0;
  const splits = results.map(({ time }) => {
    const last = total;
    elapsed += time;
    total = centiseconds(elapsed);
    return total - last;
  });
  return { total, splits };
}

export function compareRun(run: Score, previous: Score | null) {
  const deltas = run.splits.map((t, i) => (previous ? t - previous.splits[i] : null));
  let loss = 0,
    worst = -1;
  deltas.forEach((d, i) => {
    if (d !== null && d > loss) {
      loss = d;
      worst = i;
    }
  });
  return { deltas, worst, delta: previous ? run.total - previous.total : null };
}

const layout: Record<TrackId, string> = { COAST: 'v2', PINE: 'v2', QUARRY: 'v3', NEON: 'v12' };
function version(id: TrackId, sprint = false) {
  const sectors = getRoute(id).sectors;
  // The reroutes after the first sector leave the 400 m sprint unchanged.
  const revision = sprint && id === 'NEON' ? 'v4' : layout[id];
  return id.toLowerCase() + '-' + sectors[sprint ? 0 : sectors.length - 1].end + '-' + revision;
}
// Steering, rear braking and scenery contact affect every timed distance.
const PHYSICS = 'bike-v2';
function validCount(n: number) {
  return Number.isInteger(n) && n >= 0 && n <= MAX_AI;
}
export function keyFor(mode: RunMode, assist: boolean, id: TrackId = 'COAST', aiCount = DEFAULT_AI) {
  const suffix = assist ? '-assisted' : '-manual';
  // Leave v1 untouched: those races had no physical contact between riders.
  if (mode === 'race') {
    if (!validCount(aiCount)) throw new RangeError('Expected 0–4 opponents');
    // Score-powered boosts change race times, including solo grids.
    return version(id) + '-' + PHYSICS + '-race-v3-ai' + aiCount + suffix;
  }
  return version(id, mode === 'sprint') + '-' + PHYSICS + suffix;
}

function validTime(t: unknown): t is number {
  return typeof t === 'number' && Number.isSafeInteger(t) && t > 0;
}
function validScore(score: Score, n: number) {
  if (!validTime(score.total) || !Array.isArray(score.splits) || score.splits.length !== n) return false;
  let total = 0;
  for (const time of score.splits) {
    if (!validTime(time)) return false;
    total += time;
  }
  return total === score.total;
}

export class BestTimes {
  private memory = new Map<string, Score>();
  constructor(
    private read: (key: string) => string | null,
    private write: (key: string, value: string) => boolean,
    public route: TrackId = 'COAST',
    public aiCount = DEFAULT_AI,
  ) {}

  get(mode: RunMode, assist: boolean): Score | null {
    if (mode === 'practice' || (mode === 'race' && !validCount(this.aiCount))) return null;
    const key = keyFor(mode, assist, this.route, this.aiCount);
    const current = this.memory.get(key);
    if (current) return current;
    try {
      const raw = this.read(key);
      if (!raw) return null;
      const saved = JSON.parse(raw);
      if (mode === 'sprint') {
        if (typeof saved !== 'number') return null;
        const total = Math.round(saved * 100);
        return validTime(total) ? { total, splits: [total] } : null;
      }
      if (
        saved?.track !== version(this.route) ||
        saved.physics !== PHYSICS ||
        saved.assist !== assist ||
        saved.aiCount !== (mode === 'race' ? this.aiCount : undefined) ||
        !validScore(saved, getRoute(this.route).sectors.length)
      )
        return null;
      return { total: saved.total, splits: saved.splits };
    } catch {
      return null;
    }
  }

  submit(mode: RunMode, assist: boolean, run: Score, replaceTie = false) {
    if (mode === 'practice' || (mode === 'race' && !validCount(this.aiCount)))
      return { prior: null, best: null, temporary: false };
    const prior = this.get(mode, assist);
    const key = keyFor(mode, assist, this.route, this.aiCount);
    if (
      !validScore(run, mode === 'sprint' ? 1 : getRoute(this.route).sectors.length) ||
      (prior && (prior.total < run.total || (prior.total === run.total && !replaceTie)))
    )
      return { prior, best: prior, temporary: !!prior && this.memory.has(key) };
    const aiCount = mode === 'race' ? this.aiCount : undefined;
    const value =
      mode === 'sprint'
        ? String(run.total / 100)
        : JSON.stringify({ ...run, track: version(this.route), physics: PHYSICS, assist, aiCount });
    let saved = false;
    try {
      saved = this.write(key, value);
    } catch {
      /* Storage can be restricted on file origins. */
    }
    if (saved) this.memory.delete(key);
    else this.memory.set(key, run);
    return { prior, best: run, temporary: !saved };
  }
}
