// Run node scripts/touch-handling.mjs from game/ after building dist/.
import assert from 'node:assert/strict';
import { chromium, devices, webkit } from 'playwright-core';
import { preview } from 'vite';
import { sprint } from './handling-input.mjs';

function setup() {
  const prefs = { route: 'NEON', camera: 'chase', quality: 'low', time: 'night', weather: 'storm',
    sound: 'off', ghost: 'off', steering: 'progressive', assist: 'on', touchScheme: 'two' };
  for (const [key, value] of Object.entries(prefs)) localStorage.setItem('rainrace.v1.' + key, value);
  let now = 1000;
  const queue = [];
  window.requestAnimationFrame = fn => queue.push(fn);
  Object.defineProperty(performance, 'now', { value: () => now });
  window.tick = (ms, draw = true) => {
    now += ms;
    if (!draw) return;
    if (!queue.length) throw Error('Game loop stopped');
    for (const fn of queue.splice(0)) fn(now);
  };
}

function drive(ride) {
  const el = id => document.getElementById(id);
  const keys = { W: 'gas', A: 'left', S: 'brake', D: 'right' };
  const buttons = Object.fromEntries(Object.entries(keys).map(([key, action]) => {
    const button = document.querySelector(`#touch [data-key="${action}"]`);
    // Synthetic pointers aren't registered with the native capture API.
    button.setPointerCapture = () => {};
    return [key, button];
  }));
  function run(inputs, delayed = false) {
    document.querySelector('[data-run="sprint"]').click();
    el('start').click();
    tick(3001);
    let held = '';
    for (const [i, next] of inputs.entries()) {
      const stamp = performance.now();
      // The browser queues the whole change before the next rendered frame.
      const delay = delayed ? (i % 2 ? 100 : 150) : 0;
      tick(delay, false);
      for (const [key, button] of Object.entries(buttons)) {
        const down = next.includes(key);
        if (down === held.includes(key)) continue;
        const rect = button.getBoundingClientRect();
        const clientX = rect.left + rect.width / 2, clientY = rect.top + rect.height / 2;
        if (down && !button.contains(document.elementFromPoint(clientX, clientY)))
          throw Error('Unreachable touch control ' + key);
        const event = new PointerEvent(down ? 'pointerdown' : 'pointerup', {
          pointerType: 'touch', pointerId: key.charCodeAt(0), button: 0, buttons: +down,
          clientX, clientY, bubbles: true, cancelable: true,
        });
        Object.defineProperty(event, 'timeStamp', { value: stamp });
        button.dispatchEvent(event);
      }
      held = next;
      tick(400 - delay);
      if (!el('fallCard').hidden || document.body.dataset.mode === 'finish') break;
    }
    const result = document.body.dataset.mode === 'finish'
      ? { total: el('total').textContent, recovery: el('extra').textContent }
      : { metres: +el('metres').textContent, cause: el('fallCard').hidden ? 'timeout' : el('fallReason').textContent };
    if (document.body.dataset.mode === 'ride') el('pauseBtn').click();
    el('back').click();
    return result;
  }
  tick(0);
  return { straight: run(Array(50).fill('W')), timely: run(ride), delayed: run(ride, true) };
}

const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
const results = [];
try {
  for (const [engine, name] of [[webkit, 'iPhone 14 landscape'], [chromium, 'Pixel 7 landscape']]) {
    const browser = await engine.launch(engine === chromium ? { channel: 'chrome', args: ['--enable-gpu'] } : {});
    try {
      const page = await browser.newPage(devices[name]);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(setup);
      await page.goto(server.resolvedUrls.local[0]);
      await page.waitForFunction(() => document.body.dataset.mode === 'menu' && document.title.includes('霓虹'),
        null, { polling: 100, timeout: 60000 });
      const result = await page.evaluate(drive, sprint);
      console.log(name, browser.version(), page.viewportSize(), await page.evaluate(() => devicePixelRatio), result);
      assert.deepEqual(errors, []);
      results.push(result);
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
assert.deepEqual(results[0], results[1]);
const { straight, timely, delayed } = results[0];
assert(straight.metres > 132 && straight.metres < 300 && straight.cause === '冲出赛道');
assert.match(timely.recovery, /^0 次\s*·\s*\+0 秒$/);
assert.deepEqual(delayed, timely);
