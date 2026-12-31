// Exhaustive FallState exploration, a bound on Bike.updateDrift and finite
// checks over the actual routes and settings supported by the game.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

function proveFall({ FallState, STEP }) {
  assert.equal(STEP, 1 / 120);
  // Reference model in 1/50 ticks. After 72 slide ticks, mounting costs
  // 234 * 50 units. Normal rates earn 50 + 11*taps, vaults earn 130.
  const total = 234 * 50;
  // One uninterrupted fall. Cause, side, helmet owner and speed are
  // metadata only; neither tapRise nor tick reads them.
  const begin = () => {
    const f = new FallState();
    f.begin('loss', 1, 20);
    return f;
  };
  const recovered = begin();
  assert(!recovered.taps && !recovered.vault && recovered.penalty === 3);
  recovered.reset(true);
  assert(!recovered.active && recovered.protected && !recovered.tapRise() && recovered.penalty === 3);
  // Exact quotient. Per tick, elapsed is fixed. Only taps, vault and the
  // unrounded JS number extra distinguish futures. Check every merge.
  const layer = () => Array.from({ length: 5 }, () => new Map());
  function insert(q, f, units, wall) {
    const group = q[f.vault ? 4 : f.taps], prev = group.get(f.extra);
    if (prev) {
      assert.deepEqual(f, prev.f);
      assert.equal(units, prev.units);
      // Identical future tick costs, so the larger wall cost dominates.
      if (prev.wall >= wall) return;
    }
    group.set(f.extra, { f, units, wall });
  }
  let current = layer(), count = 0, first = Infinity, last = 0, longest = 0;
  insert(current, begin(), 0, 0);
  for (let t = 0; t < 306; ++t) {
    const next = layer();
    // Every accepted tap moves to a later group in this layer. Rejections
    // leave the state unchanged. This covers arbitrarily many Qs per tick.
    for (const group of current) for (const { f, units, wall } of group.values()) {
      count++;
      assert(f.active && f.protected);
      assert.equal(f.penalty, 3 - 0.5 * f.taps);
      assert(Math.abs(f.rise - units / total) < 1e-12);
      assert(f.timeScale >= 0.3 && f.timeScale <= 1);
      assert.equal(f.canVault, units * 100 < total * 34);
      assert.equal(f.canTap, f.taps < 3 && units * 100 < total * 80);
      const q = Object.assign(new FallState(), f);
      assert.equal(q.tapRise(), f.canTap);
      if (f.canTap) {
        assert.equal(q.taps, f.taps + 1);
        assert.equal(q.vault, q.taps === 3 && f.canVault);
        assert.equal(q.rise, f.rise);
        assert(q.remaining < f.remaining);
        insert(current, q, units, wall);
      } else assert.deepEqual(q, f);

      const { taps, vault } = f;
      const work = units + (t < 72 ? 0 : vault ? 130 : 50 + 11 * taps);
      const cost = wall + STEP / f.timeScale, remaining = f.remaining;
      const done = f.tick();
      assert.equal(done, work >= total);
      assert.equal(f.taps, taps);
      assert.equal(f.vault, vault);
      assert.equal(f.penalty, 3 - 0.5 * taps);
      assert(f.remaining < remaining);
      if (!done) insert(next, f, work, cost);
      else {
        first = Math.min(first, t + 1);
        last = Math.max(last, t + 1);
        longest = Math.max(longest, cost);
        f.reset(true); // Session respawns on this very step.
        assert.deepEqual(f, recovered);
      }
    }
    current = next;
  }
  assert(current.every(group => !group.size));
  assert.deepEqual([first, last], [162, 306]);
  assert(longest <= 2.55 + 1e-12);
  console.log('FallState:', count, 'states,', first, '..', last, 'ticks, max wall seconds', longest);

  // A bare rider has just one timeline. No input can change it.
  const bare = new FallState();
  bare.begin('edge', -1, 20, false);
  for (let t = 0; t < 450; t++) {
    assert(!bare.canVault && !bare.tapRise() && bare.penalty === 3 && bare.timeScale === 1);
    assert(Math.abs(bare.rise - Math.max(0, t - 216) / 234) < 1e-12);
    assert.equal(bare.tick(), t === 449);
  }
  console.log('Unhelmeted recovery: 450 ticks, 144 dazed, no tap discount');

  const f = recovered;
  for (let t = 0; t < 180; ++t) {
    f.begin('contact', 1, 20);
    assert(!f.active && f.protected);
    for (const cause of ['edge', 'rock', 'bar', 'loss', 'bridge', 'rockfall']) {
      const hazard = Object.assign(new FallState(), f);
      hazard.begin(cause, 1, 20);
      assert(hazard.active);
    }
    f.tick();
  }
  assert(!f.protected);
  f.begin('contact', 1, 20);
  assert(f.active);

  // Counterexample to strict wall-time savings. Use main.ts tick costs,
  // excluding pausing, frame scheduling, and floating-point accumulator lag.
  function duration(inputs) {
    const f = begin();
    let wall = 0;
    for (let t = 0; t < last; ++t) {
      if (inputs.includes(t)) assert(f.tapRise());
      wall += STEP / f.timeScale;
      if (f.tick()) return wall;
    }
    assert.fail('unreachable');
  }
  const two = duration([20, 40]), three = duration([20, 40, 60]);
  assert(two < three);
  console.log('Wall-time counterexample, Q before ticks [20,40] vs [20,40,60]:', two, '<', three);
}

function proveDrift({ Bike, DRIFT_SPEED }, { lerp }, { STEP }) {
  // Scope: updateDrift only, finite inputs, fixed STEP, no reset/respawn.
  // smooth = t*t*(3-2*t), 0 <= t <= 1. Enclose each whole dyadic interval
  // using upper bounds of both nonnegative factors, including FP rounding.
  let upper = 0;
  for (let i = 0; i < 1024; ++i) {
    const lo = i / 1024, hi = (i + 1) / 1024;
    upper = Math.max(upper, hi * hi * (3 - 2 * lo));
  }
  // By inspection of updateDrift, the initial lerp is monotone. Once
  // initialized, remaining cannot increase. Zero scrub minimizes consumption.
  // Breaking hold exhausts it immediately. Run this dominating trajectory.
  const bike = Object.assign(Object.create(Bike.prototype), { drift: 0, gR: true, vL: 0 });
  for (const [speed, budget] of [[DRIFT_SPEED, 1.7], [24, 2.1]]) {
    Object.assign(bike, { driftRemaining: undefined, vT: speed });
    bike.updateDrift(STEP, { drift: true, steer: 1 });
    assert.equal(bike.driftRemaining, budget - STEP);
  }
  bike.driftRemaining = lerp(1.7, 2.1, upper);
  let ticks = 0;
  while (!bike.driftRecovering) {
    assert(++ticks <= 253);
    const before = bike.driftRemaining;
    bike.updateDrift(STEP, { drift: true, steer: 1 });
    assert(bike.driftRemaining <= Math.max(0, before - STEP));
  }
  // Recovery depends on exactly five predicates. Check both truth values
  // independently, including the two strict boundaries. Holding is inductive.
  for (let mask = 0; mask < 32; ++mask) {
    const held = !!(mask & 1), grounded = !!(mask & 2), upright = !!(mask & 4);
    const slowSlide = !!(mask & 8), lowLateral = !!(mask & 16);
    Object.assign(bike, { driftRemaining: 0, gR: grounded, drift: upright ? 0 : 1,
      slide: slowSlide ? 0 : 0.25, vL: lowLateral ? 0 : 1.2 });
    assert(!bike.updateDrift(STEP, { drift: held, steer: 1 }));
    const rearm = !held && grounded && upright && slowSlide && lowLateral;
    assert.equal(bike.driftRemaining, rearm ? undefined : 0);
  }
  console.log('Drift: budget exhausted within', ticks, 'updates, 32 recovery classes checked');
}

async function proveSettings(server) {
  const { keyFor, BestTimes } = await server.ssrLoadModule('/src/race/records.ts');
  const { ROUTES } = await server.ssrLoadModule('/src/data/routes.ts');
  const { MAX_AI, gridColors } = await server.ssrLoadModule('/src/race/grid.ts');
  const { PAINTS } = await server.ssrLoadModule('/src/data/paint.ts');
  const keys = new Set();
  for (const { def: { id } } of ROUTES) for (const assist of [true, false]) {
    const book = new BestTimes(assert.fail, assert.fail, id);
    assert.equal(book.get('practice', assist), null);
    assert.equal(book.submit('practice', assist, { total: 1, splits: [1] }).best, null);
    for (const mode of ['sprint', 'full', 'race']) {
      const last = mode === 'race' ? MAX_AI : 0;
      for (let n = 0; n <= last; ++n) {
        const key = keyFor(mode, assist, id, n);
        assert(!keys.has(key), key);
        if (id === 'QUARRY') assert(key.startsWith('quarry-' + (mode === 'sprint' ? 400 : 1800) + '-v3-'));
        keys.add(key);
      }
    }
  }
  for (const { color } of PAINTS) {
    const grid = gridColors(color);
    assert.equal(grid.get(1), color);
    assert.equal(new Set(grid.values()).size, MAX_AI + 1);
  }
  console.log('Settings:', keys.size, 'distinct record keys,', PAINTS.length, 'distinct-colour grids');
}

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
try {
  const fall = await server.ssrLoadModule('/src/race/fall.ts');
  proveFall(fall);
  proveDrift(await server.ssrLoadModule('/src/sim/bike.ts'), await server.ssrLoadModule('/src/core/math.ts'), fall);
  await proveSettings(server);
} finally {
  await server.close();
}
