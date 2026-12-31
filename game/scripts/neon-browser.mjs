// From game/ after npm run build:
//   node scripts/neon-browser.mjs [--neon-only]
//   node scripts/neon-browser.mjs --handling [--channel=chrome|msedge]
//   node scripts/neon-browser.mjs --bridge [--channel=chrome|msedge]
//   node scripts/neon-browser.mjs --bench [--seconds=180] [--channel=chrome|msedge]
// Uses an existing playwright-core install (or set PLAYWRIGHT_CORE to its index.mjs).
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { cpus, homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { preview } from 'vite';
import { sprint } from './handling-input.mjs';

const { values: { bench, bridge, handling, channel, seconds, 'neon-only': neonOnly } } = parseArgs({ options: {
  bench: { type: 'boolean', default: false },
  bridge: { type: 'boolean', default: false },
  handling: { type: 'boolean', default: false },
  'neon-only': { type: 'boolean', default: false },
  channel: { type: 'string' },
  seconds: { type: 'string', default: '180' },
} });
assert(!channel || ['chrome', 'msedge'].includes(channel));
assert([bench, bridge, handling].filter(Boolean).length <= 1, 'Choose a single browser scenario');
assert(Number.isFinite(+seconds) && +seconds > 0);

async function playwright() {
  if (process.env.PLAYWRIGHT_CORE) return import(pathToFileURL(process.env.PLAYWRIGHT_CORE).href);
  try {
    return await import('playwright-core');
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    const cache = process.env.npm_config_cache ?? (process.platform === 'win32'
      ? join(process.env.LOCALAPPDATA, 'npm-cache') : join(homedir(), '.npm'));
    const npx = join(cache, '_npx');
    const files = (existsSync(npx) ? readdirSync(npx) : [])
      .map(dir => join(npx, dir, 'node_modules/playwright-core/index.mjs')).filter(existsSync);
    assert(files.length === 1, 'Set PLAYWRIGHT_CORE to a local playwright-core/index.mjs');
    return import(pathToFileURL(files[0]).href);
  }
}

function setup(realTime) {
  const prefs = { route: 'NEON', camera: 'chase', sound: 'off', quality: realTime ? 'high' : 'low',
    time: 'night', weather: 'storm', aiCount: 4, assist: 'on', ghost: 'off' };
  for (const [key, value] of Object.entries(prefs)) localStorage.setItem('rainrace.v1.' + key, value);
  window.gas = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
  if (realTime) return;
  // Keep just the text drawn on the clock and overhead road panels.
  window.roadPanels = new Set();
  const context = CanvasRenderingContext2D.prototype, fillText = context.fillText;
  context.fillText = function (text, ...args) {
    if (this.canvas.width === 512 && this.canvas.height === 108) window.homeClock = text;
    if (this.canvas.width === 1024 && this.canvas.height === 160)
      window.roadPanels.add(String(text).replace(/\s+/g, ' '));
    return fillText.call(this, text, ...args);
  };
  // Count outstanding WebGL objects, not allocated bytes. Keep this instrument
  // out of real-time benchmarks and avoid holding references to the objects.
  const gl = WebGL2RenderingContext.prototype;
  window.objects = 0;
  for (const kind of ['Buffer', 'Texture', 'Program', 'VertexArray', 'Framebuffer', 'Renderbuffer']) {
    const create = gl['create' + kind], remove = gl['delete' + kind];
    gl['create' + kind] = function (...args) {
      const object = create.apply(this, args);
      if (object) window.objects++;
      return object;
    };
    gl['delete' + kind] = function (obj) {
      if (obj) window.objects--;
      return remove.call(this, obj);
    };
  }
  // Exercise the shipped clock, input handlers and renderer with a deterministic
  // schedule. No assertion about actual GPU throughput comes from these runs.
  let now = 1000;
  const queue = [];
  window.requestAnimationFrame = fn => queue.push(fn);
  Object.defineProperty(performance, 'now', { value: () => now });
  window.tick = ms => {
    now += ms;
    if (!queue.length) throw Error('Game loop stopped');
    for (const fn of queue.splice(0)) fn(now);
  };
}

async function checkRestarts(page) {
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(() => {
    tick(0);
    document.querySelector('[data-run="race"]').click();
    document.querySelector('#start').click();
    tick(3100);
    if (document.querySelectorAll('#order li').length !== 5) throw Error('Missing AI riders');
    for (const event of ['blur', 'visibilitychange']) {
      gas();
      const clock = () => document.querySelector('#timer').textContent;
      const saved = clock();
      if (event === 'blur') window.dispatchEvent(new Event(event));
      else {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event(event));
      }
      tick(10000);
      if (event === 'visibilitychange') {
        delete document.hidden;
        document.dispatchEvent(new Event(event));
      }
      if (document.body.dataset.mode !== 'pause' || clock() !== saved) throw Error(event + ' did not pause');
      document.querySelector('#confirm').click();
      tick(0);
      if (clock() !== saved) throw Error(event + ' counted background time');
      tick(500);
      if (document.body.dataset.mode !== 'ride' || clock() === saved ||
          +document.querySelector('#speedValue').textContent > 1) throw Error(event + ' failed to release input');
    }
    document.querySelector('#pauseBtn').click();
  });
  const samples = [];
  for (let i = 0; i <= 10; i++) {
    await page.evaluate(() => {
      document.querySelector('#restart').click();
      gas();
      tick(4000);
      if (document.body.dataset.mode !== 'ride' || +document.querySelector('#speedValue').textContent < 2)
        throw Error('Restart failed');
      document.querySelector('#pauseBtn').click();
    });
    if (i % 5) continue;
    await cdp.send('HeapProfiler.collectGarbage');
    const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    const glObjects = await page.evaluate(() => window.objects);
    samples.push({ restarts: i, nodes, jsEventListeners, glObjects, heapMiB: +(usedSize / 1048576).toFixed(2) });
  }
  console.log({ blur: 'passed', visibilitychange: 'passed', samples });
  assert(samples[0].glObjects > 0);
  for (const key of ['nodes', 'jsEventListeners', 'glObjects'])
    assert(!(samples[0][key] < samples[1][key] && samples[1][key] < samples[2][key]), `${key} grew on restart`);
  await page.evaluate(() => document.querySelector('#back').click());
}

// Use only the shipped keyboard controls and HUD for the player handling checks.
async function checkHandling(page) {
  const result = await page.evaluate(ride => {
    const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
    const read = id => document.getElementById(id).textContent;
    const back = () => {
      document.querySelector('#pauseBtn').click();
      document.querySelector('#back').click();
    };
    tick(0);
    document.querySelector('[data-run="race"]').click();
    document.querySelector('#start').click();
    tick(3100);
    key('KeyE', true);
    key('KeyE', false);
    tick(10);
    const initial = read('lockNumber'), charge = read('chargeValue');
    for (const code of ['KeyD', 'KeyA']) {
      key(code, true);
      tick(75);
      key(code, false);
    }
    const selected = read('lockNumber'), cleared = read('chargeValue');
    back();
    const exits = [];
    for (const rate of [30, 60, 120]) {
      document.querySelector('[data-run="sprint"]').click();
      document.querySelector('#start').click();
      gas();
      tick(3100);
      const card = document.getElementById('fallCard');
      for (let i = 0; i < 20 * rate && card.hidden; i++) tick(1000 / rate);
      if (card.hidden || read('fallReason') !== '冲出赛道')
        throw Error('Expected an unsteered exit at the first bend at ' + rate + ' Hz');
      exits.push(+read('metres'));
      back();
    }
    // Replay a 400 m sprint through the same bend. Each group holds the
    // listed keys for 400 ms, with '-' for coasting. Avoid rounding a tick
    // down at key changes by starting 1 ms beyond the countdown.
    document.querySelector('[data-run="sprint"]').click();
    document.querySelector('#start').click();
    tick(3001);
    let held = '';
    for (const next of ride) {
      for (const code of 'WASD') {
        if (next.includes(code) !== held.includes(code)) key('Key' + code, next.includes(code));
      }
      held = next;
      tick(400);
      if (!document.getElementById('fallCard').hidden) throw Error('Sprint fall at ' + read('metres'));
    }
    if (document.body.dataset.mode !== 'finish') throw Error('Steered sprint did not finish');
    return { initial, charge, selected, cleared, exits, total: read('total'), recovery: read('extra') };
  }, sprint);
  assert(result.initial && result.selected && result.initial !== result.selected);
  assert(parseInt(result.charge) > 0 && result.cleared === '0%');
  assert(result.exits.every(m => m > 132 && m < 300 && m === result.exits[0]));
  assert.match(result.recovery, /^0 次\s*·\s*\+0 秒$/);
  console.log({ handling: result });
}

async function controlled(page, hz, precision = false) {
  const result = await page.evaluate(({ rate, precision }) => {
    document.querySelector('[data-run="full"]').click();
    document.querySelector('#start').click();
    gas();
    // Keep the clock comparison on constant throttle. A separate 60 Hz ride
    // brakes and steers using only the whole metres shown to the player.
    const inputs = precision ? [
      [120, 131, 'KeyS'], [573, 607, 'KeyD'], [635, 669, 'KeyA'], [697, 731, 'KeyD'],
      [2484, 2523, 'KeyA'], [2576, 2615, 'KeyD'], [2718, 2729, 'KeyS'],
    ] : [];
    let held;
    const checkpoints = [];
    const progress = document.querySelector('.route');
    const finish = 2960;
    const countdown = [500, 300, 100];
    const warnings = ['右弯外倾', '连续 S 弯', '坡顶盲弯', '飞越近道', '回程窄桥', '阶梯下坡 1/2', '阶梯下坡 2/2'];
    const crossing = [[1645, '螺旋上坡'], [1867, '下坡左弯']];
    const climb = [];
    const turnBoards = [452, 755, 1598, 1884, 1918, 2234];
    const metres = document.querySelector('#metres');
    const cue = document.querySelector('#surface');
    let sawClock = false, sawBonus = false;
    let previous = 0;
    for (let i = 0; i < 360 * rate; i++) {
      tick(1000 / rate);
      if (i === 0 && window.homeClock !== 'NEON HUB') throw Error('Missing or stale stadium display');
      if (i === 0 && getComputedStyle(progress).opacity !== '1') throw Error('Progress did not reset');
      if (i === 0 && document.querySelector('#goal').textContent.trim() !== '/ ' + finish + ' m')
        throw Error('Unexpected lap length');
      const checkpoint = document.querySelector('#checkpoint').textContent;
      if (checkpoints.at(-1) !== checkpoint) checkpoints.push(checkpoint);
      if (document.body.dataset.mode === 'finish') break;
      // A rider passes the same crossing twice. The HUD must stay on
      // the current deck even where the two centre lines coincide.
      const m = +metres.textContent;
      if (previous >= 1542 && previous < 1970 && (m < previous || m - previous > 2))
        throw Error('Spiral progress jumped from ' + previous + ' to ' + m);
      if (crossing.length && m >= crossing[0][0]) {
        const [at, label] = crossing.shift();
        if (checkpoint !== 'B' || !cue.textContent.includes(label))
          throw Error('Expected ' + label + ' at ' + at + ' m, saw ' + cue.textContent);
        const color = at === 1645 ? '#45e6ff' : '#ffc658';
        const layer = document.querySelector('#map polyline[stroke="' + color + '"]');
        if (layer?.getAttribute('stroke-width') !== '10' || layer.parentNode.getAttribute('opacity') !== '1')
          throw Error('Wrong spiral deck highlighted at ' + at);
      }
      // Between the entry and exit warnings the sign counts whole metres
      // of ascent. Sample inside both boundaries so every rate sees 3–17.
      if (m >= 1665 && m < 1817) {
        const count = cue.textContent.match(/已爬升 (\d+) m/);
        if (!count) throw Error('Missing climb counter at ' + m + ' m, saw ' + cue.textContent);
        if (+count[1] !== climb.at(-1)) climb.push(+count[1]);
      }
      previous = m;
      if (inputs.length) {
        const [start, end, code] = inputs[0];
        if (!held && m >= start) {
          window.dispatchEvent(new KeyboardEvent('keydown', { code }));
          held = code;
        } else if (held && m >= end) {
          window.dispatchEvent(new KeyboardEvent('keyup', { code }));
          held = undefined;
          inputs.shift();
        }
      }
      sawBonus ||= cue.textContent.includes('三连成功');
      if (warnings.length && cue.textContent.includes(warnings[0])) warnings.shift();
      if (turnBoards.length && m >= turnBoards[0] - 5) {
        const board = turnBoards.shift();
        if (getComputedStyle(progress).opacity !== '0' || cue.textContent)
          throw Error('Overlaid turn board: ' + board);
      }
      // Exercise the delivered textures and HUD together in both builds.
      if (checkpoint === 'C' && countdown.length && m >= finish - countdown[0] - 15) {
        const label = countdown.shift() + ' m';
        if (!window.roadPanels.has(label)) throw Error('Missing distance panel: ' + label);
        if (getComputedStyle(progress).opacity !== '0' || cue.textContent)
          throw Error('Overlaid distance panel: ' + label);
      }
      if (!sawClock && checkpoint === 'C' && m >= finish - 20) {
        sawClock = /^\d+:\d\d\.\d$/.test(window.homeClock) && getComputedStyle(progress).opacity === '0';
      }
      if (!['count', 'ride'].includes(document.body.dataset.mode)) throw Error('Interrupted race');
    }
    if (document.body.dataset.mode !== 'finish') throw Error('Finish timeout');
    if (warnings.length) throw Error('Missing route warning: ' + warnings[0]);
    if (crossing.length) throw Error('Skipped spiral crossing');
    if (turnBoards.length) throw Error('Skipped turn boards');
    if (countdown.length) throw Error('Skipped distance panels');
    const total = document.querySelector('#total').textContent;
    if (!sawClock || window.homeClock !== total) throw Error('Stadium clock and result disagree: ' + window.homeClock + ' / ' + total);
    const extra = document.querySelector('#extra').textContent;
    const splits = [...document.querySelectorAll('#rows tr')].map(row =>
      [...row.cells].slice(0, 3).map(cell => cell.textContent));
    const toggle = document.querySelector('#gateToggle'), list = document.querySelector('#gateList');
    if (!toggle.offsetWidth || !list.hidden) throw Error('Missing or stale gate report');
    toggle.click();
    if (!list.offsetHeight || toggle.getAttribute('aria-expanded') !== 'true') throw Error('Gate report did not open');
    const gates = document.querySelector('#gateCount').textContent;
    const report = [...list.children].map(row => row.lastElementChild.textContent);
    document.querySelector('#back').click();
    return { total, extra, splits, checkpoints, climb, gates, sawBonus, report };
  }, { rate: hz, precision });
  console.log(JSON.stringify({ controlledHz: hz, ...result }));
  assert.equal(result.splits.length, 3);
  assert.deepEqual(result.checkpoints, ['S', 'A', 'B', 'C']);
  assert.deepEqual(result.climb, Array.from({ length: 15 }, (_, i) => i + 3));
  assert(result.splits.every(([, penalty]) => penalty === '—'), 'Unexpected penalty on assisted line');
  assert.equal(result.gates, precision ? '7/7' : '0/7');
  assert.equal(result.sawBonus, precision);
  assert.deepEqual(result.report.map(text => text.split(' ')[0]), precision ? Array(7).fill('通过')
    : ['超速', '偏左', '偏右', '偏左', '偏右', '偏左', '超速']);
  return result;
}

// Enter L0 once, take the street on the second approach, and check that both
// signs get a clear window even while the timing distance is pinned at A.
async function checkLowerLoop(page) {
  const result = await page.evaluate(() => {
    document.querySelector('[data-run="practice"]').click();
    document.querySelectorAll('#sectors button')[2].click();
    document.querySelector('#start').click();
    gas();
    tick(3100);
    const progress = document.querySelector('.route');
    const read = id => document.getElementById(id).textContent;
    let tapped = false, hidden = false, entered = false, merge = false, returned = false;
    let boards = 0;
    for (let step = 0; step < 600; step++) {
      if (document.body.dataset.mode !== 'ride' || read('penalty')) throw Error('Interrupted L0 ride');
      const metres = +read('metres');
      if (!tapped && metres >= 278) {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD' }));
        tick(100);
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD' }));
        tapped = true;
        continue;
      }
      const cue = read('surface');
      entered ||= cue.includes('L0');
      if (entered && !returned) {
        merge ||= cue.includes('留意来车');
        const clear = getComputedStyle(progress).opacity === '0';
        if (clear && !hidden) boards++;
        if (clear && cue) throw Error('Overlaid L0 guidance: ' + cue);
        hidden = clear;
        returned = merge && metres < 319 && cue.includes('直行街道');
      }
      if (read('checkpoint') === 'B') break;
      tick(100);
    }
    const sample = { boards, returned, checkpoint: read('checkpoint'), opacity: getComputedStyle(progress).opacity };
    document.querySelector('#pauseBtn').click();
    document.querySelector('#back').click();
    return sample;
  });
  assert.deepEqual(result, { boards: 2, returned: true, checkpoint: 'B', opacity: '1' });
  console.log({ lowerLoop: 'passed' });
}

// Ride the A–B street with no charge. The high road bypasses the bascule
// and lets us check both landings of the separate, paid L3 jump at D.
async function checkBridge(page) {
  const scenarios = {
    street: { events: ['raising', 'locked', 'air'], cost: 0, checkpoint: 'B' },
    fullLift: { events: ['raising', 'closed', 'locked', 'air'], cost: 0, checkpoint: 'B' },
    slow: { events: ['raising', 'closed', 'locked', 'stall', 'rollback', 'fall'], cost: 0, checkpoint: 'A' },
    wait: { events: ['raising', 'closed', 'lowering', 'reopened'], cost: 0, checkpoint: 'B' },
    jump: { events: ['jump'], cost: 50, checkpoint: 'C' },
    catch: { events: ['catch'], cost: 50, checkpoint: 'C' },
  };
  for (const [route, expected] of Object.entries(scenarios)) {
    const run = await page.evaluate(route => {
      const read = id => document.getElementById(id).textContent;
      const held = new Set();
      function key(code, down) {
        if (held.has(code) === down) return;
        if (down) held.add(code);
        else held.delete(code);
        window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
      }
      document.querySelector('[data-run="practice"]').click();
      document.querySelectorAll('#sectors button')[2].click();
      document.querySelector('#start').click();
      key('KeyW', true);
      tick(3100);
      const street = route !== 'jump' && route !== 'catch';
      const target = street ? 'B' : 'C';
      const ramp = 1970 - 1020; // D in practice metres, after the spiral.
      const events = new Set();
      // Times in seconds from the first lift cue, sampled at 30 Hz.
      const phases = [
        ['桥面已升满', 'closed', 7],
        ['吊桥下降', 'lowering', 8.5],
        ['桥面已放平', 'reopened', 15],
      ];
      let start, before, furthest = 0;
      for (let frame = 0; frame < 75 * 30 && read('checkpoint') !== target; frame++) {
        const m = +read('metres'), cue = read('surface');
        if (!document.getElementById('fallCard').hidden) {
          if (read('fallReason') !== '冲坡速度不足 · 回滑摔倒') throw Error(read('fallReason') + ' at ' + m);
          events.add('fall');
          break;
        }
        if (document.body.dataset.mode !== 'ride' || read('penalty')) throw Error('Interrupted ' + route + ' at ' + m);
        if (cue.includes('吊桥上升')) {
          start ??= frame;
          events.add('raising');
        }
        if (cue.includes('桥面已锁定')) events.add('locked');
        for (const [label, phase, seconds] of phases) {
          if (!cue.includes(label) || events.has(phase)) continue;
          if (start === undefined || Math.abs(frame - start - seconds * 30) > 1)
            throw Error('Unexpected ' + phase + ' at ' + (frame - start) + ' frames');
          if (route === 'wait' && !document.getElementById('streetLight').hidden)
            throw Error('Street countdown overlaps the bridge signal during ' + phase);
          events.add(phase);
        }
        if (street) {
          if (+read('energy') !== 0) throw Error('Unexpected street charge at ' + m);
          if (cue.includes('腾空')) events.add('air');
          // A failed ascent must slow almost to a stop, then visibly roll back.
          furthest = Math.max(furthest, m);
          if (events.has('locked') && +read('speedValue') <= 5) events.add('stall');
          if (cue.includes('回滑') && m < furthest) events.add('rollback');
          // Stop early for a long run-up, or close to the hinge for a slow climb.
          const elapsed = start === undefined ? Infinity : (frame - start) / 30;
          const waiting = route === 'wait' && m >= 395 && !events.has('reopened');
          const brake = waiting || (route === 'fullLift' && elapsed < 2.5)
            || (route === 'slow' && m >= 410 && elapsed < 6);
          if (waiting && events.has('closed') && +read('speedValue') !== 0)
            throw Error('Bike moved while waiting at ' + m);
          key('KeyW', !brake);
          key('KeyS', brake);
        } else {
          if (cue.startsWith('L3 跃迁')) before ??= +read('energy');
          if (cue.includes('缓冲道')) events.add('catch');
          if (cue.includes('紫线 · 前方汇合 C')) events.add('jump');
          key('ShiftLeft', m < 236 && (m + 1020) % 105 < 39);
          key('KeyA', m >= 277 && m < 283);
          key('KeyD', m >= ramp - 41 && m < ramp - 35);
          key('KeyS', route === 'catch' && m >= ramp + 87 && m < ramp + 101);
        }
        tick(m < (street ? 315 : ramp - 85) ? 100 : 1000 / 30);
      }
      const result = { events: [...events], cost: (street ? 0 : before) - Number(read('energy')), checkpoint: read('checkpoint') };
      document.querySelector('#pauseBtn').click();
      document.querySelector('#back').click();
      return result;
    }, route);
    assert.deepEqual(run, expected, route);
    console.log({ route, bridge: run });
  }
}

// Follow the whole field, including route changes that never appear on
// a single-rider HUD. Coarse ticks still run every fixed physics step.
async function checkGrid(page) {
  const result = await page.evaluate(() => {
    document.querySelector('[data-run="race"]').click();
    document.querySelector('#start').click();
    gas();
    tick(3100);
    const board = document.getElementById('order');
    const seen = new Set();
    let dimmed = false;
    for (let i = 0; i < 850 && document.body.dataset.mode !== 'finish'; i++) {
      tick(250);
      for (const label of board.querySelectorAll('li:not(.mine) span')) {
        const branch = label.textContent.split(' · ')[1];
        if (branch) seen.add(branch);
      }
      dimmed ||= !!document.querySelector('#map circle[opacity="0.55"]');
      if (board.textContent.includes('倒地') || document.getElementById('penalty').textContent)
        throw Error('Unexpected crash in the pack at ' + document.getElementById('metres').textContent);
    }
    const times = [...document.querySelectorAll('#finishOrder tr')].map(r => r.cells[2].textContent);
    if (document.body.dataset.mode !== 'finish') throw Error('The pack timed out');
    document.querySelector('#back').click();
    return { times, branches: [...seen], dimmed };
  });
  assert.equal(result.times.length, 5);
  assert(result.times.every(t => /^\d+:\d\d\.\d\d$/.test(t)));
  assert(result.dimmed && ['高架', '跃迁', '外环'].every(p => result.branches.includes(p)));
  console.log({ grid: result });
}

// Safety respawns shorten the ride back without granting the next letter.
// Exercise R again immediately after a restart to catch stale respawn data.
async function checkRecovery(page, { start, after, target, checkpoint, label }) {
  const sample = await page.evaluate(({ start, after, label }) => {
    const read = id => document.getElementById(id).textContent;
    const metres = () => start + Number(read('metres'));
    const state = () => ({ m: metres(), checkpoint: read('checkpoint'), penalty: read('penalty') });
    const recover = label => {
      for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { code: 'KeyR' }));
      tick(0);
      if (!read('signal').includes(label)) throw Error('Missing recovery location: ' + label);
      if (document.getElementById('boost').dataset.state === 'active') throw Error('Boost survived recovery');
      return state();
    };
    for (let i = 0; i < 80 && metres() < after; i++) tick(1000);
    if (metres() < after || read('penalty')) throw Error('Interrupted before recovery at ' + after);
    const reset = recover(label);
    gas();
    for (let i = 0; i < 6 && metres() <= after; i++) tick(1000);
    if (metres() <= after || !document.getElementById('fallCard').hidden || read('penalty') !== '+3 s')
      throw Error('Could not ride on after recovery at ' + reset.m);
    document.querySelector('#pauseBtn').click();
    document.querySelector('#restart').click();
    tick(3001); // Clear the countdown but stay before the first physics tick.
    const restart = state(), fresh = recover('分段起点');
    document.querySelector('#pauseBtn').click();
    document.querySelector('#back').click();
    return { reset, restart, fresh };
  }, { start, after, label });
  assert.deepEqual(sample.reset, { m: target, checkpoint, penalty: '+3 s' });
  assert.deepEqual(sample.restart, { m: start, checkpoint: 'S', penalty: '' });
  assert.deepEqual(sample.fresh, { ...sample.restart, penalty: '+3 s' });
  console.log({ recovery: sample });
}

async function checkWaveRecovery(page) {
  await page.evaluate(() => {
    document.querySelector('[data-run="full"]').click();
    document.querySelector('#start').click();
    gas();
    tick(3100);
  });
  await checkRecovery(page, { start: 0, after: 905, target: 890, checkpoint: 'S', label: '波浪出口' });
}

// Use the same left tap out of C. Only braking on the approach should
// change the outcome of the jump. Practice distances start at 1020 m.
async function checkShortcut(page) {
  for (const slow of [false, true]) {
    const result = await page.evaluate(slow => {
      document.querySelector('[data-run="practice"]').click();
      document.querySelectorAll('#sectors button')[2].click();
      document.querySelector('#start').click();
      gas();
      tick(3100);
      const read = id => document.getElementById(id).textContent;
      const metres = () => +read('metres') + 1020;
      const card = document.getElementById('fallCard');
      const progress = document.querySelector('.route');
      const inputs = [[2225, 'keydown', 'KeyA'], [2229, 'keyup', 'KeyA']];
      if (slow) inputs.push([2314, 'keydown', 'KeyS']);
      // On the ramp the sign is at local 40 m, or 2300 timing metres.
      const signs = [2225, 2229, 2295];
      for (const label of ['↖ 飞越近道', '↑ 回程主路', '↑ 断口 16 m'])
        if (!window.roadPanels.has(label)) throw Error('Missing shortcut panel: ' + label);
      const warnings = ['飞越近道', '已选飞越近道', '对正加速', '腾空'];
      if (!slow) warnings.push('穿橙环加速', '汇入主路', '回程窄桥');
      let previous = metres();
      for (let frame = 0; frame < 1200; frame++) {
        const m = metres(), cue = read('surface');
        if (document.body.dataset.mode !== 'ride' || read('penalty')) throw Error('Interrupted shortcut at ' + m);
        if (previous >= 2217 && (read('checkpoint') !== 'C' || m < previous || m - previous > 2))
          throw Error('Shortcut progress jumped from ' + previous + ' to ' + m);
        previous = m;
        if (!card.hidden) break;
        if (m >= 2232 && m < 2400 &&
          !document.querySelector('#map polyline[stroke="#ff793b"][stroke-width="10"]'))
          throw Error('Lost shortcut highlight at ' + m);
        if (warnings.length && cue.includes(warnings[0])) warnings.shift();
        if (signs.length && m >= signs[0]) {
          const sign = signs.shift();
          if (getComputedStyle(progress).opacity !== '0' || cue) throw Error('Overlaid shortcut sign at ' + sign);
        }
        if (inputs.length && m >= inputs[0][0]) {
          const [, event, code] = inputs.shift();
          window.dispatchEvent(new KeyboardEvent(event, { code }));
        }
        if (m >= 2425 && cue.includes('回程窄桥')) break;
        tick(m < 2217 ? 100 : 1000 / 30);
      }
      if (signs.length || warnings.length) throw Error('Missed shortcut sign or cue: ' + [...signs, ...warnings]);
      const fall = !card.hidden && read('fallReason');
      if (fall) {
        for (let i = 0; i < 30 && !card.hidden; i++) tick(100);
        if (!card.hidden || Math.abs(metres() - 2213) > 1) throw Error('Failed to recover at C');
      }
      const sample = { fall, checkpoint: read('checkpoint'), penalty: read('penalty') };
      if (slow) {
        document.querySelector('#pauseBtn').click();
        document.querySelector('#back').click();
      }
      return sample;
    }, slow);
    assert.equal(result.checkpoint, 'C');
    assert.equal(result.fall, slow ? '近道速度不足 · 未过断口' : false);
    assert.equal(result.penalty, slow ? '+3 s' : '');
    console.log({ shortcut: result });
    if (!slow) await checkRecovery(page, { start: 1020, after: 2445, target: 2428, checkpoint: 'C', label: '回程桥头' });
  }
}

// The city is the only offscreen pass in chase view. A skipped update here
// leaves a bright, stale reflection fixed to the screen as the bike moves.
async function checkReflections(page) {
  const samples = await page.evaluate(() => {
    const gl = document.querySelector('#viewport').getContext('webgl2');
    const quality = document.querySelector('#quality');
    const bind = gl.bindFramebuffer;
    let captures = 0;
    gl.bindFramebuffer = function (target, framebuffer) {
      if (framebuffer && target !== gl.READ_FRAMEBUFFER) captures++;
      bind.call(this, target, framebuffer);
    };
    const result = {};
    for (const mode of ['low', 'high']) {
      quality.value = mode;
      quality.dispatchEvent(new Event('change'));
      document.querySelector('[data-run="full"]').click();
      document.querySelector('#start').click();
      gas();
      tick(4500);
      if (document.body.dataset.mode !== 'ride') throw Error('Expected a moving bike');
      result[mode] = Array.from({ length: 9 }, () => {
        captures = 0;
        tick(1000 / 60);
        return captures;
      });
      document.querySelector('#pauseBtn').click();
      document.querySelector('#back').click();
    }
    delete gl.bindFramebuffer;
    return result;
  });
  console.log({ mirrorPassesPerFrame: samples });
  assert(samples.low.every(count => count === 0), 'Unexpected reflection pass in performance mode');
  assert(samples.high.every(count => count === 1), 'Stale or duplicate city reflection');
}

async function checkPortraitStart(page) {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    const gaps = await page.evaluate(async () => {
      document.querySelector('[data-run="race"]').click();
      document.querySelector('#start').click();
      tick(3200);
      await document.fonts.ready;
      const signal = document.querySelector('#signal.big');
      if (!signal?.textContent || document.body.dataset.mode !== 'ride') throw Error('Missing start signal');
      // Check the settled ink stroke, including the brush beyond the text.
      for (const animation of signal.getAnimations()) animation.finish();
      const bounds = selector => document.querySelector(selector).getBoundingClientRect();
      const brush = Math.abs(parseFloat(getComputedStyle(signal, '::after').right));
      const map = bounds('#map'), rank = bounds('.position');
      if (!rank.width || !map.width || Math.abs(map.width - map.height) > 1) throw Error('Missing rank or round map');
      return {
        timer: rank.left - bounds('#timer').right,
        dial: map.left - signal.getBoundingClientRect().right - brush,
      };
    });
    assert(gaps.timer > 0 && gaps.dial > 0, `Overlapping start HUD at ${width}px: ${JSON.stringify(gaps)}`);
    await page.evaluate(() => {
      document.querySelector('#pauseBtn').click();
      document.querySelector('#back').click();
    });
  }
  console.log({ portraitStart: 'passed' });
}

// Switch out of the interchange and earn a charge on the approach to the
// quarry fork. Exercise the live layout while the score and turn cue coincide.
async function checkQuarryHUD(page) {
  await page.evaluate(() => {
    document.querySelector('#prevRoute').click();
    tick(16);
    tick(16);
  });
  await page.waitForFunction(() => document.title.includes('矿谷') && document.querySelector('#switching').hidden,
    null, { polling: 100 });
  await page.evaluate(() => {
    document.querySelector('[data-run="race"]').click();
    document.querySelector('#start').click();
    gas();
    tick(4000);
    tick(4000);
    tick(1050);
  });
  for (const [width, height] of [[1440, 810], [844, 390], [568, 320], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    const result = await page.evaluate(() => {
      tick(0);
      const style = document.querySelector('#styleHud');
      for (const anim of style.getAnimations()) anim.finish();
      style.style.scale = '1.08';
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const gap = (a, b) => Math.max(a.top - b.bottom, b.top - a.bottom, a.left - b.right, b.left - a.right);
      const map = rect('#map'), points = rect('#styleHud'), cue = rect('#surface');
      style.style.removeProperty('scale');
      return {
        visible: [map, points, cue].every(r => r.width > 0 && r.height > 0),
        spacing: Math.min(gap(map, points), gap(map, cue), gap(points, cue), gap(points, rect('#pauseBtn'))),
        opacity: +getComputedStyle(document.querySelector('#map circle[r="98"]')).fillOpacity,
        charged: !document.querySelector('#boost').disabled,
      };
    });
    assert(result.visible && result.charged && result.spacing > 0 && result.opacity === .48,
      `Quarry HUD at ${width}px: ${JSON.stringify(result)}`);
  }
  await page.keyboard.press('KeyB');
  await page.evaluate(() => {
    tick(100);
    if (document.querySelector('#boost').dataset.state !== 'active' || document.querySelector('#energy').textContent !== '0')
      throw Error('Failed to spend quarry charge');
  });
  console.log({ quarryHUD: 'passed' });
}

// Real requestAnimationFrame intervals in an unmodified 1920x1080 viewport.
// Exclude the start countdown and results. Count only consecutive riding frames.
function benchmark(duration) {
  document.querySelector('[data-run="race"]').click();
  document.querySelector('#start').click();
  gas();
  if (document.querySelectorAll('#order li').length !== 5) throw Error('Missing AI riders');
  const intervals = [];
  let elapsed = 0, previous, sideBySide = 0, finishes = 0, closePasses = 0;
  const left = document.querySelector('#onLeft'), right = document.querySelector('#onRight');
  const place = document.querySelector('#place');
  let previousPlace, lastClose = -Infinity;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('Race stalled')), duration * 1500 + 30000);
    function frame(now) {
      const mode = document.body.dataset.mode;
      if (mode === 'ride') {
        if (previous !== undefined) {
          const dt = now - previous;
          intervals.push(dt);
          elapsed += dt;
          if (!left.hidden || !right.hidden) {
            sideBySide += dt;
            lastClose = now;
          }
          // Ranking refreshes every 80 ms. Count a place gained within one
          // refresh plus a frame of the game's proximity indicator.
          if (+place.textContent < previousPlace && now - lastClose < 120) closePasses++;
        }
        previousPlace = +place.textContent;
        previous = now;
      } else {
        previous = undefined;
        if (mode === 'finish') {
          finishes++;
          document.querySelector('#confirm').click();
          gas();
        } else if (mode !== 'count') return reject(Error('Interrupted race: ' + mode));
      }
      if (elapsed < duration * 1000) return requestAnimationFrame(frame);
      clearTimeout(timeout);
      intervals.sort((a, b) => a - b);
      resolve({ ridingSeconds: elapsed / 1000, frames: intervals.length, averageFPS: 1000 * intervals.length / elapsed,
        p95ms: intervals[Math.ceil(intervals.length * 0.95) - 1], alongsideSeconds: sideBySide / 1000,
        closePasses, finishes });
    }
    requestAnimationFrame(frame);
  });
}

const { chromium } = await playwright();
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
const urls = { static: server.resolvedUrls.local[0] };
if (!bench) urls.offline = new URL('../dist/RainRace.html', import.meta.url).href;
let reference, precisionReference;
try {
  for (const name of channel ? [channel] : bench ? ['chrome', 'msedge'] : ['chrome']) {
    const browser = await chromium.launch({ channel: name, headless: true,
      args: process.platform === 'win32' ? ['--enable-gpu', '--use-angle=d3d11'] : ['--enable-gpu'] });
    try {
      for (const [edition, url] of Object.entries(urls)) {
        const page = await browser.newPage({ viewport: bench ? { width: 1920, height: 1080 } : { width: 480, height: 270 } });
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.on('console', msg => {
          if (msg.type() === 'error' || msg.text().startsWith('Using procedural scenery')) errors.push(msg.text());
        });
        await page.addInitScript(setup, bench);
        await page.goto(url);
        await page.waitForFunction(() => document.title.includes('霓虹') && document.body.dataset.mode === 'menu',
          null, { polling: 100 });
        const device = await page.evaluate(() => {
          const canvas = document.querySelector('#viewport'), gl = canvas.getContext('webgl2');
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          if (document.querySelectorAll('#time-night[aria-selected=true],#weather-storm[aria-selected=true]').length !== 2)
            throw Error('Expected night and heavy rain');
          return { gpu: gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
            canvas: [canvas.width, canvas.height], quality: document.querySelector('#quality').value };
        });
        console.log({ edition, browser: name, version: browser.version(), cpu: cpus()[0].model, ...device });
        if (bench) {
          assert.deepEqual(device.canvas, [1920, 1080]);
          assert.equal(device.quality, 'high');
          assert(!/swiftshader|llvmpipe|software|basic render/i.test(device.gpu), 'Hardware WebGL required');
          const result = await page.evaluate(benchmark, +seconds);
          const meetsTarget = result.averageFPS >= 55 && result.p95ms <= 22 && result.closePasses > 0;
          console.log({ ...result, meetsTarget, fullDuration: +seconds >= 180 });
          if (+seconds >= 180 && !meetsTarget) process.exitCode = 1;
        } else if (handling) {
          await checkHandling(page);
        } else if (bridge) {
          await page.evaluate(() => tick(0));
          await checkBridge(page);
        } else {
          await checkRestarts(page);
          for (const hz of [30, 60, 120]) {
            const run = await controlled(page, hz);
            reference ??= run;
            assert.deepEqual(run, reference);
          }
          const precision = await controlled(page, 60, true);
          precisionReference ??= precision;
          assert.deepEqual(precision, precisionReference);
          assert(precision.total < reference.total, 'Precision ride should beat constant throttle');
          await checkLowerLoop(page);
          await checkBridge(page);
          await checkGrid(page);
          await checkWaveRecovery(page);
          await checkShortcut(page);
          await checkReflections(page);
          await checkPortraitStart(page);
          if (!neonOnly) await checkQuarryHUD(page);
        }
        assert.deepEqual(errors, []);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
