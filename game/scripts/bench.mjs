// Run from game/. Pass another game/ directory to measure an earlier source tree.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({
  root: resolve(process.argv[2] ?? '.'), configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
// Older source trees had the reference driver built into Session.
const Session = existsSync(resolve(server.config.root, 'tests/paced-session.ts'))
  ? (await server.ssrLoadModule('/tests/paced-session.ts')).PacedSession
  : (await server.ssrLoadModule('/src/race/session.ts')).Session;
const { Pack } = await server.ssrLoadModule('/src/race/pack.ts');
const { buildTerrain } = await server.ssrLoadModule('/src/world/terrain.ts');
await server.close();

const ids = ['COAST', 'PINE', 'QUARRY'];
const go = { gas: true, brake: false, left: false, right: false, rear: false };
const samples = new Map();
function time(label, fn) {
  const t = performance.now();
  const result = fn();
  const ms = performance.now() - t;
  if (!samples.has(label)) samples.set(label, []);
  samples.get(label).push(ms);
  return result;
}
function finish(session, pack) {
  let steps = 0;
  while (!session.finished && ++steps <= 30000) {
    session.step(go, pack?.leadS);
    pack?.step();
  }
  if (!session.finished) throw Error('Did not reach finish');
  pack?.settle();
  return [steps, session.penalty, session.recoveries, session.bike.speed, session.bike.proj.d];
}

let reference;
console.log(process.version, process.platform, 'ms, three routes per round');
for (let round = 0; round <= 5; round++) {
  const { runs, solo, race } = time('sessions + both modes', () => {
    const runs = time('create sessions', () => ids.map(id => new Session(id)));
    for (const s of runs) s.rockfalls.reset(42);
    const solo = time('solo 3 x 1800 m', () => runs.map(s => finish(s)));
    for (const s of runs) {
      s.reset('race');
      s.rockfalls.reset(42);
    }
    const packs = time('prepare 4 AI', () => runs.map(s => new Pack(s, 4)));
    const race = time('race 3 x 1800 m', () => runs.map((s, i) => finish(s, packs[i])));
    return { runs, solo, race };
  });
  if (!round) {
    reference = { solo, race };
    console.log('Finish states', JSON.stringify(reference));
  } else assert.deepEqual({ solo, race }, reference);
  // Independent diagnostic. Excluded from the total above.
  time('terrain + initial samples', () => {
    for (const { course: c } of runs) {
      const t = buildTerrain(c);
      for (let i = c.startS; i <= c.startS + 5; i++) {
        if (!Number.isFinite(t.height(c.x[i], c.z[i]))) throw Error('Invalid height');
      }
    }
  });
}
for (const [label, times] of samples) {
  const [first, ...warm] = times;
  console.log(label, 'first', first.toFixed(3), 'median', warm.sort((a,b) => a-b)[2].toFixed(3));
}
