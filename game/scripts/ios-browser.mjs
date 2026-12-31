// WebKit on desktop. Simulate the iOS API variants and notch insets explicitly.
import assert from 'node:assert/strict';
import { devices, webkit } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { createRainRaceServer } from '../server/index.mjs';

const app = createRainRaceServer({ port: 0, host: '127.0.0.1' });
const browser = await webkit.launch();
try {
  const address = await app.listen();
  for (const scenario of ['safari', 'prefixed', 'file']) {
    const page = await browser.newPage(devices['iPhone 14 landscape']);
    const errors = [];
    // WebKit's offline emulation also blocks file: navigations. Deny HTTP directly.
    if (scenario === 'file') await page.route(/^https?:/, route => {
      errors.push(route.request().url());
      return route.abort();
    });
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(scenario => {
      localStorage.setItem('rainrace.v1.quality', 'low');
      localStorage.setItem('rainrace.v1.sound', 'off');
      localStorage.setItem('rainrace.v1.motorcycle', 'v6');
      Object.defineProperties(document, {
        fullscreenEnabled: { value: false },
        webkitFullscreenEnabled: { value: scenario === 'prefixed' },
      });
      if (scenario === 'prefixed') {
        let active = null;
        Object.defineProperty(document, 'webkitFullscreenElement', { get: () => active });
        function set(element) {
          active = element;
          document.dispatchEvent(new Event('webkitfullscreenchange'));
        }
        Element.prototype.webkitRequestFullscreen = function () { set(this); };
        document.webkitExitFullscreen = () => set(null);
      }
    }, scenario);
    await page.goto(scenario === 'file' ? pathToFileURL('dist/RainRace.html').href : `http://127.0.0.1:${address.port}/`);
    await page.waitForFunction(() => document.body.dataset.mode === 'menu', null, { timeout: 60000 });
    assert.equal(await page.locator('#motorcycle').inputValue(), 'v6');
    assert.equal(await page.locator('link[rel="manifest"]').count(), scenario === 'file' ? 0 : 1);
    const full = page.locator('#fullscreen');
    assert(await full.isVisible());
    await full.tap();
    if (scenario === 'prefixed') {
      assert.equal(await full.getAttribute('title'), '退出全屏');
      await full.tap();
      assert.equal(await full.getAttribute('title'), '全屏');
    } else {
      const tip = page.locator('#fullscreenTip');
      assert(await tip.isVisible());
      assert.match(await tip.textContent(), scenario === 'file' ? /本地文件/ : /添加到主屏幕/);
      await full.tap();
      assert(!await tip.isVisible());
    }
    if (scenario === 'file') {
      await page.locator('#start').tap();
      await page.waitForFunction(() => document.body.dataset.mode === 'ride');
      await page.keyboard.down('w');
      await page.waitForFunction(() => Number(document.querySelector('#metres').textContent) > 3);
    } else if (scenario === 'safari') {
      const protection = await page.evaluate(() =>
        ['#courseName', '#touch .touchGas', '#fullscreen svg', '#onlineName', '#onlineRoomCode'].map(selector => {
          const node = document.querySelector(selector);
          return [getComputedStyle(node).webkitUserSelect, ...['selectstart', 'contextmenu', 'dragstart'].map(type =>
            node.dispatchEvent(new Event(type, { cancelable: true, bubbles: true })))];
        }));
      const blocked = ['none', false, false, false], editable = ['text', true, true, true];
      assert.deepEqual(protection, [blocked, blocked, blocked, editable, editable]);
      await page.addStyleTag({ content: ':root{--safe-left:55px;--safe-right:55px;--safe-bottom:29px}' });
      await page.locator('#start').tap();
      for (const height of [340, 255, 340]) {
        await page.setViewportSize({ width: 812, height });
        const outside = await page.evaluate(() => [...document.querySelectorAll('#touch [data-key], header [data-touch-control]')]
          .filter(node => {
            const r = node.getBoundingClientRect();
            return r.width && (r.left < 47 || r.right > innerWidth - 47 || r.bottom > innerHeight - 21 || r.top < 0 ||
              !node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)));
          }).map(n => n.dataset.key || n.id));
        assert.deepEqual(outside, [], 'Unsafe or obstructed controls at height ' + height);
      }
    }
    assert.deepEqual(errors, []);
    console.log('WebKit', browser.version(), scenario, 'passed');
    await page.close();
  }
} finally {
  await browser.close();
  await app.close();
}
