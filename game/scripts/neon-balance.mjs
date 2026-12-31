// From game/ run node scripts/neon-balance.mjs. Compare seven-gate laps
// and deliberate mistakes without injected energy or timing credits.
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const { STEP } = await server.ssrLoadModule('/src/race/session.ts');
const { PacedSession } = await server.ssrLoadModule('/tests/paced-session.ts');
const { NEON, precisionGates } = await server.ssrLoadModule('/src/world/neon.ts');
await server.close();

const { A, C, D, signal, lip, landing, cutLip, cutLanding, cutBoost, total } = NEON;
const finalGate = precisionGates.at(-1).m;
const results = [];
function lap(high, exit, { delay = 0, driftUntil = A - 70, miss = 0, retry = false, surge = false } = {}) {
  const s = new PacedSession('NEON'), n = s.neon;
  const jump = !exit.startsWith('blue'), outer = exit.endsWith('outer');
  const yellow = exit.startsWith('yellow'), cut = exit.endsWith('-cut');
  const paths = new Set(), gates = [], checkpoints = new Set();
  let phase, initial, peak = 0;
  let airborne = false, landed = false;
  for (let tick = 0; tick < 200 / STEP && !s.finished; tick++) {
    if (s.fall.active) {
      assert(retry && !s.recoveries && n.bridgeFall === 'cut' && !n.gateActive, `${exit} fell at ${s.distance}`);
      s.step({ gas: false, brake: false, rear: false, left: false, right: false });
      if (!s.fall.active) {
        assert(n.checkpoint === 'C' && n.path === 'main' && s.distance < C);
        airborne = false;
      }
      continue;
    }
    const m = s.distance, local = s.bike.proj.s - s.bike.course.startS;
    if (m >= A) initial ??= n.energy;
    if (!high && m >= signal) phase ??= n.signal.color;
    peak = Math.max(peak, s.bike.speed);
    paths.add(n.path);
    checkpoints.add(n.checkpoint);
    if (n.path === 'cut') {
      airborne ||= local > cutLip && local < cutLanding && s.bike.air > .1;
      landed ||= airborne && local >= cutLanding && s.bike.grounded;
    }
    const active = n.gateActive, drive = s.bike.drive;
    const side = precisionGates.find(g => 'side' in g && m >= g.m - (g.m < A ? 33 : 38) && m < g.m + 1);
    // The two jump exits can still be carrying 110–138 km/h into the last bend.
    const brakeAt = finalGate - (yellow ? 41 : exit === 'purple-outer' ? 19 : 12);
    s.step({
      gas: tick >= delay / STEP, rear: false,
      boost: surge && m >= finalGate + 80,
      brake: (m >= 120 && m < 131) || (miss !== finalGate && m >= brakeAt && m < finalGate - 1)
        || (exit === 'catch' && n.path === 'jump' && local >= lip - 20 && local < lip - 9)
        || (retry && !s.recoveries && n.path === 'cut' && local >= cutLip - 12),
      drift: (m < 540 || m >= 760) && m < driftUntil && m % 105 < 39,
      left: side?.side === -1 || (high && m >= A - 40 && m < A - 36)
        || (cut && m >= C + 8 && m < C + 12),
      right: side?.side === 1 || (jump && m >= D - 40 && m < D - 36)
        || (outer && m >= C - 55 && m < C - 51)
        || (yellow && n.path === 'jump' && local >= landing + 6),
    });
    if (yellow && n.path === 'cut' && local < cutBoost && s.bike.proj.s >= s.bike.course.startS + cutBoost) {
      assert(Math.abs(n.gateLeft + s.distance - total) < 1e-6, 'Orange ring shortened the yellow boost');
      assert.equal(s.bike.drive, drive, 'Orange ring restarted or stacked the yellow boost');
    }
    if (!active && n.gateActive) gates.push(n.path);
  }
  assert(s.finished, `${exit} stopped on ${n.path} at ${s.distance}`);
  assert.deepEqual([s.recoveries, s.penalty], retry ? [1, 3] : [0, 0]);
  const expected = Math.min(100, initial + (high ? 40 : 0)) - (jump ? 50 : 0) - (surge ? 100 : 0);
  assert(Math.abs(n.energy - expected) < 1e-6, `${exit} finished with ${n.energy} energy, expected ${expected}`);
  assert.deepEqual([...checkpoints], ['S', 'A', 'B', 'C']);
  assert.deepEqual([...paths], ['main', ...(high ? ['high'] : []), ...(jump ? ['jump'] : []),
    ...(outer ? ['outer'] : []), ...(yellow ? ['yellow'] : []), ...(yellow || exit === 'catch' ? ['catch'] : []),
    ...(cut ? ['cut'] : [])]);
  if (cut) assert(landed && n.path === 'main', `${exit} did not clear the gap and rejoin`);
  // The yellow route already has power to the finish. The orange ring
  // must neither restart that boost nor shorten it on the return.
  assert.deepEqual(gates, [...paths].filter(p =>
    ['main', 'high', 'yellow', 'outer'].includes(p) || (p === 'cut' && !yellow)));
  assert(!n.gateActive && s.bike.drive === 1 && s.bike.gripMod === 1);
  const passes = [...n.precision.passes.values()];
  assert.equal(passes.length, precisionGates.length);
  assert.deepEqual(passes.filter(p => !p.clean).map(p => p.gate.m), miss ? [miss] : []);
  const row = { entry: high ? 'high' : 'street', exit: exit + (retry ? '-retry' : surge ? '-surge' : ''),
    startDelay: delay, energyAtA: +initial.toFixed(1),
    signal: phase ?? '—', clean: passes.filter(p => p.clean).length, peakKmh: +(peak * 3.6).toFixed(1), total: +s.time.toFixed(2) };
  results.push(row);
  return row;
}

const rows = [];
for (const high of [false, true]) {
  const [blue, outer, purple, turn, yellow] =
    ['blue', 'blue-outer', 'purple', 'purple-outer', 'yellow'].map(exit => lap(high, exit));
  const blueCut = lap(high, 'blue-cut'), purpleCut = lap(high, 'purple-cut');
  for (const [direct, detour] of [[blue, outer], [purple, turn], [purple, yellow], [blue, purple]]) {
    const gain = direct.total - detour.total;
    assert(gain > 0 && gain < 1.5, `${detour.exit} saved ${gain}s`);
  }
  // Reward a clean flight, but keep the safer outer ring competitive.
  for (const [direct, ring, cut] of [[blue, outer, blueCut], [purple, turn, purpleCut]]) {
    const gain = direct.total - cut.total, edge = ring.total - cut.total;
    assert(gain > .5 && gain < 1 && edge > 0 && edge < .5, `${cut.exit} saved ${gain}s vs main, ${edge}s vs ring`);
  }
  assert(lap(high, 'yellow-cut').total > yellow.total, 'Stacking both rings paid off');
  assert(lap(high, 'blue-cut', { surge: true }).total < blueCut.total, 'Saving energy for the finish did not help');
  assert(lap(high, 'catch').total > purple.total, 'A short jump beat the clean landing');
  assert(lap(high, 'purple-cut', { retry: true }).total > purple.total + 3, 'Missing the cut skipped part of the route');
  rows.push(purple);
  assert(lap(high, 'yellow', { miss: finalGate }).total > yellow.total, 'Running the final speed gate paid off');
}
const [green, high] = rows;
// The wave streak brings both riders to A earlier. Offset the start so
// that this pair still compares the red phase against the raised deck.
const red = lap(false, 'purple', { delay: 8 }), elevated = lap(true, 'purple', { delay: 8 });
assert.equal(green.signal, 'green');
assert.equal(red.signal, 'red');
assert(green.total < high.total, `Green street ${green.total}s should beat the high road ${high.total}s`);
assert(red.total > elevated.total, `Red street ${red.total}s should trail the high road ${elevated.total}s`);
const low = lap(false, 'blue', { driftUntil: 245 }), charged = lap(true, 'purple', { driftUntil: 245 });
assert(low.energyAtA === charged.energyAtA && low.energyAtA < 50 && low.energyAtA >= 10);
assert(charged.total < low.total);
console.table(results);
