// From game/ after npm run build. Uses an installed Chromium-based browser.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createRainRaceServer } from '../server/index.mjs';

const app = createRainRaceServer({ port: 0, host: '127.0.0.1' });
const address = await app.listen();
const executablePath = [
  process.env.PLAYWRIGHT_EXECUTABLE,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find(path => path && existsSync(path));
const browser = await chromium.launch({
  executablePath,
  channel: executablePath ? undefined : 'msedge',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const overlap = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;

// A rejected fullscreen request is still an attempt. Check calls as well as the resulting state.
function watchFullscreen() {
  const request = Element.prototype.requestFullscreen;
  window.fullscreenCalls = 0;
  Element.prototype.requestFullscreen = function (...args) {
    window.fullscreenCalls++;
    if (window.denyFullscreen) return Promise.reject(new Error('Denied by browser'));
    return request.apply(this, args);
  };
}
async function checkWindowed(page, reason) {
  assert.deepEqual(await page.evaluate(() => [window.fullscreenCalls, !!document.fullscreenElement]), [0, false], reason);
}

async function checkLongPress(page, selector, allow = false) {
  const result = await page.locator(selector).evaluate(node => ({
    select: getComputedStyle(node).userSelect,
    allowed: ['selectstart', 'contextmenu', 'dragstart'].map(type =>
      node.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))),
  }));
  assert.deepEqual(result, { select: allow ? 'text' : 'none', allowed: [allow, allow, allow] }, selector);
}

async function checkSteeringSlide(page) {
  const cdp = await page.context().newCDPSession(page);
  const [gas, left, right] = await page.evaluate(() => ['gas', 'left', 'right'].map(key => {
    const r = document.querySelector(`[data-key="${key}"]`).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }));
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  // Dispatch can finish before Chromium delivers a coalesced move to the page.
  const held = keys => page.waitForFunction(expected =>
    [...document.querySelectorAll('#touch .held')].map(n => n.dataset.key).sort().join() === expected,
    keys.join(), { timeout: 3000 });
  try {
    await touch('touchStart', gas);
    await touch('touchStart', gas, left);
    await held(['gas', 'left']);
    await touch('touchMove', gas, { x: (left.x + right.x) / 2, y: left.y });
    await held(['gas']);
    await touch('touchMove', gas, right);
    await held(['gas', 'right']);
    await touch('touchCancel');
    await held([]);
  } finally {
    await cdp.detach();
  }
}

async function checkControls(page, scheme, editing) {
  // Force both combat prompts to coexist without having to stage a race with two nearby AI riders.
  const controls = await page.evaluate(editing => {
    const mode = document.body.dataset.mode;
    const hidden = [...document.querySelectorAll('#duel, #kickBtn, #lockBtn, #boost')].filter(node => node.hidden);
    if (!editing) {
      document.body.dataset.mode = 'ride';
      for (const node of hidden) node.hidden = false;
    }
    const rects = [...document.querySelectorAll('#touch [data-key], #touchStick, #kickBtn, #lockBtn, #boost')]
      .map(node => ({ id: node.dataset.key ?? node.id, ...node.getBoundingClientRect().toJSON() }))
      .filter(rect => rect.width && rect.height);
    document.body.dataset.mode = mode;
    for (const node of hidden) node.hidden = true;
    return rects;
  }, editing);
  const { width, height } = page.viewportSize();
  const label = `${width}×${height} ${scheme} ${editing ? 'editor' : 'riding'}`;
  const drive = scheme === 'stick' ? ['touchStick'] : ['left', 'right', 'gas', 'brake'];
  assert.deepEqual(controls.map(c => c.id).sort(), [...drive, 'rear', 'drift', 'kickBtn', 'lockBtn', 'boost'].sort(), label);
  for (const [index, a] of controls.entries()) {
    assert(a.width >= 44 && a.height >= 44 && a.left >= 0 && a.right <= width && a.top >= 0 && a.bottom <= height,
      `${label}: ${a.id} clipped or below 44px`);
    for (const b of controls.slice(index + 1))
      assert(!overlap(a, b), `${label}: ${a.id} overlaps ${b.id}`);
  }
}

async function dragLayout(page, selector, x, y) {
  const target = page.locator(selector);
  const hittable = () => target.evaluate(node => {
    const r = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  if (!await hittable()) await page.locator('#touchDock').tap();
  assert(await hittable(), `${selector} is obstructed in both toolbar positions`);
  const before = await target.boundingBox();
  const save = await page.locator('#touchSave').boundingBox();
  const session = await page.context().newCDPSession(page);
  const touch = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', { x: before.x + before.width / 2, y: before.y + before.height / 2 });
  await touch('touchMove', { x, y });
  await page.waitForFunction(save => {
    const bar = document.querySelector('.touchEditorBar');
    return !bar.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      !bar.contains(document.elementFromPoint(save.x + save.width / 2, save.y + save.height / 2));
  }, save, { timeout: 2000 });
  // Hold the control still before lifting. Releasing on the same frame as
  // the move can register a fling and suppress the following toolbar tap.
  await page.waitForTimeout(120);
  await touch('touchEnd');
  await session.detach();
  const after = await target.boundingBox();
  assert(Math.hypot(after.x - before.x, after.y - before.y) > 5, `${selector} did not move`);
  const { width, height } = page.viewportSize();
  return { x: (after.x + after.width / 2) * 100 / width, y: (after.y + after.height / 2) * 100 / height };
}

try {
  for (const [name, width, height] of [['landscape', 844, 390], ['compact-landscape', 667, 375]]) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
    await context.addInitScript(watchFullscreen);
    await context.addInitScript(() => {
      localStorage.setItem('rainrace.v1.quality', 'low');
      localStorage.setItem('rainrace.v1.sound', 'off');
      localStorage.setItem('rainrace.v1.route', 'NEON');
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.waitForFunction(() => document.body.dataset.mode === 'menu', null, { timeout: 60000 });
    await page.locator('#onlineOpen').tap();
    await page.waitForTimeout(100);
    const layout = await page.evaluate(() => {
      const bounds = document.querySelector('#onlinePanel').getBoundingClientRect();
      const fullscreen = document.querySelector('#fullscreen');
      const highlighted = [...document.querySelectorAll('.modes button[aria-pressed="true"]')].map(node => node.textContent);
      const targets = [...document.querySelectorAll('#onlinePanel input, #onlinePanel button:not([hidden])')].map(node => node.getBoundingClientRect().height);
      return {
        viewport: [innerWidth, innerHeight],
        scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
        panel: { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom },
        highlighted,
        fullscreen: getComputedStyle(fullscreen).display !== 'none',
        targetMinimum: Math.min(...targets),
        manifest: document.querySelector('link[rel="manifest"]')?.getAttribute('href'),
        standalone: document.querySelector('meta[name="mobile-web-app-capable"]')?.getAttribute('content'),
        orientationGate: getComputedStyle(document.querySelector('#orientationGate')).display,
      };
    });
    assert.deepEqual(layout.highlighted, ['联机竞速']);
    assert(layout.panel.left >= 0 && layout.panel.right <= layout.viewport[0]);
    assert(layout.panel.top >= 0 && layout.panel.bottom <= layout.viewport[1]);
    assert(layout.scroll[0] <= layout.viewport[0] && layout.scroll[1] <= layout.viewport[1]);
    assert(layout.fullscreen, `${name}: fullscreen control is hidden`);
    assert(layout.targetMinimum >= 44, `${name}: touch target below 44px`);
    assert.equal(layout.manifest, './manifest.webmanifest');
    assert.equal(layout.standalone, 'yes');
    assert.equal(layout.orientationGate, 'none');
    assert.deepEqual(errors, []);
    await checkLongPress(page, '#courseName');
    await page.locator('#onlineName').focus();
    await page.keyboard.press('Enter');
    assert(await page.locator('#onlineCode').evaluate(node => document.activeElement === node));
    // Safari can pan the visual viewport without changing the layout viewport.
    for (const top of [0, 95]) {
      await page.evaluate(top => {
        Object.defineProperties(visualViewport, {
          height: { configurable: true, value: 132 },
          offsetTop: { configurable: true, value: top },
        });
        visualViewport.dispatchEvent(new Event(top ? 'scroll' : 'resize'));
      }, top);
      await page.waitForFunction(top => {
        const rect = document.querySelector('#onlineCode').getBoundingClientRect();
        return document.querySelector('#menu').getBoundingClientRect().top === top &&
          rect.top >= top && rect.bottom <= top + 132;
      }, top, { timeout: 5000 });
    }
    await page.evaluate(() => {
      delete visualViewport.height;
      delete visualViewport.offsetTop;
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await page.setViewportSize({ width, height: 178 });
    await page.waitForFunction(() => {
      const r = document.querySelector('#onlineCode').getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight;
    });
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('body').getAttribute('data-mode'), 'menu');
    await page.setViewportSize({ width, height });
    if (name === 'landscape') {
      await checkLongPress(page, '#onlineCode', true);
      await page.locator('#onlineCode').fill('m7K2');
      await page.locator('#onlineCreate').tap();
      await page.waitForFunction(() => document.querySelector('#onlineRoomCode')?.textContent.length === 4, null, { timeout: 5000 });
      assert.equal(await page.locator('#onlineRoomCode').textContent(), 'm7K2');
      await checkLongPress(page, '#onlineRoomCode', true);
      await checkWindowed(page, 'Creating a room requested fullscreen');
      await page.locator('#settings').tap();
      await page.locator('#confirm').tap();
      assert(await page.locator('#onlineRoom').isVisible(), 'Closing settings left the room');
      const roomLayout = await page.evaluate(() => {
        const rect = node => node.getBoundingClientRect();
        const panel = rect(document.querySelector('#onlinePanel')), start = rect(document.querySelector('#onlineStart'));
        return { panelBottom: panel.bottom, startTop: start.top, startBottom: start.bottom, height: innerHeight };
      });
      assert(roomLayout.panelBottom <= roomLayout.height + 1 && roomLayout.startTop >= 0 && roomLayout.startBottom <= roomLayout.height + 1);
      await page.locator('#onlineStart').tap();
      await checkWindowed(page, 'Starting the match requested fullscreen');
      await page.waitForFunction(() => document.body.dataset.mode === 'ride', null, { timeout: 12000 });
      await page.locator('.touchGas').tap();
      await page.keyboard.press('w');
      await checkWindowed(page, 'Online driving requested fullscreen');
      await page.setViewportSize({ width: height, height: width });
      await page.locator('#orientationGate').waitFor({ state: 'visible' });
      assert.equal(await page.locator('body').getAttribute('data-mode'), 'ride');
      await page.setViewportSize({ width, height });
      const controls = await page.evaluate(() => {
        const nodes = [...document.querySelectorAll('#touch [data-key]')];
        const rect = node => {
          const r = node.getBoundingClientRect();
          return { key: node.dataset.key, left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        };
        return {
          viewport: [innerWidth, innerHeight],
          buttons: nodes.map(rect),
          boost: rect(document.querySelector('#boost')),
        };
      });
      assert(controls.buttons.every(button =>
        button.width >= 44 && button.height >= 44 && button.left >= 0 && button.right <= controls.viewport[0] &&
        button.top >= 0 && button.bottom <= controls.viewport[1]), 'Touch controls are clipped or below 44px');
      for (let i = 0; i < controls.buttons.length; i++) {
        for (let j = i + 1; j < controls.buttons.length; j++)
          assert.equal(overlap(controls.buttons[i], controls.buttons[j]), false, 'Touch controls overlap');
        assert.equal(overlap(controls.buttons[i], controls.boost), false, 'Boost overlaps a riding control');
      }
      const steering = controls.buttons.filter(button => ['left', 'right'].includes(button.key));
      const driving = controls.buttons.filter(button => ['gas', 'brake', 'drift', 'rear'].includes(button.key));
      assert(Math.max(...steering.map(button => button.right)) < controls.viewport[0] * 0.32);
      assert(Math.min(...driving.map(button => button.left)) > controls.viewport[0] * 0.68);
      const fall = await page.evaluate(() => {
        const card = document.querySelector('#fallCard'), drive = document.querySelector('.touchDrive');
        card.hidden = false;
        card.className = 'stunt';
        card.removeAttribute('aria-disabled');
        const rect = node => {
          const r = node.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        };
        return {
          card: rect(card),
          drive: rect(drive),
          zIndex: Number(getComputedStyle(card).zIndex),
          pointerEvents: getComputedStyle(card).pointerEvents,
          keyboardCue: getComputedStyle(card.querySelector('kbd')).display,
        };
      });
      assert(fall.zIndex >= 20 && fall.pointerEvents !== 'none', 'Fall recovery is not tappable above controls');
      assert(fall.card.left <= fall.drive.left + 8 && fall.card.right >= fall.drive.right - 8);
      assert(fall.card.top <= fall.drive.top + 8 && fall.card.bottom >= fall.drive.bottom - 8);
      assert.equal(fall.keyboardCue, 'none');
    } else {
      await page.locator('#onlineOpen').tap();
      await page.locator('#start').tap();
      await checkWindowed(page, 'Solo start requested fullscreen');
      await page.locator('#pauseBtn').tap();
      await page.locator('#restart').tap();
      await checkWindowed(page, 'Restart requested fullscreen');
      await checkSteeringSlide(page);
      const full = page.locator('#fullscreen');
      await page.evaluate(() => { window.denyFullscreen = true; });
      await full.tap();
      assert.equal(await page.evaluate(() => window.fullscreenCalls), 1);
      assert(await full.isVisible() && await full.isEnabled(), 'Denied request removed the manual toggle');
      await page.evaluate(() => { window.denyFullscreen = false; });
      await full.tap();
      await page.waitForFunction(() => !!document.fullscreenElement && document.querySelector('#fullscreen').title === '退出全屏');
      await full.tap();
      await page.waitForFunction(() => !document.fullscreenElement && document.querySelector('#fullscreen').title === '全屏');
      assert.equal(await page.evaluate(() => window.fullscreenCalls), 2);
    }
    assert.deepEqual(errors, []);
    console.log(name, JSON.stringify(layout));
    await context.close();
  }
  const settingsContext = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await settingsContext.addInitScript(() => {
    localStorage.setItem('rainrace.v1.quality', 'low');
    localStorage.setItem('rainrace.v1.route', 'NEON');
    if (!localStorage.getItem('rainrace.v1.paint')) localStorage.setItem('rainrace.v1.paint', 'mint');
  });
  const settingsPage = await settingsContext.newPage();
  await settingsPage.goto(`http://127.0.0.1:${address.port}/`);
  await settingsPage.waitForFunction(() => document.body.dataset.mode === 'menu', null, { timeout: 60000 });
  await settingsPage.locator('#settings').tap();
  assert.equal(await settingsPage.locator('#mobileSettings').evaluate(node => getComputedStyle(node).display), 'block');
  assert.equal(await settingsPage.locator('#keySettings').evaluate(node => getComputedStyle(node).display), 'none');
  const settingsLayout = await settingsPage.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    return { dialog: rect('#dialog'), controls: rect('#mobileSettings'), general: rect('#generalSettings') };
  });
  assert(settingsLayout.dialog.left >= 0 && settingsLayout.dialog.right <= 844);
  assert(settingsLayout.dialog.top >= 0 && settingsLayout.dialog.bottom <= 390);
  assert(settingsLayout.controls.right <= settingsLayout.general.left);
  const motorcycle = settingsPage.getByRole('combobox', { name: '车型' });
  assert.equal(await motorcycle.inputValue(), 'classic');
  await motorcycle.selectOption('v6');
  assert.equal(await settingsPage.evaluate(() => localStorage.getItem('rainrace.v1.motorcycle')), 'v6');
  assert.equal(await settingsPage.evaluate(() => localStorage.getItem('rainrace.v1.paint')), 'mint');
  assert.deepEqual(await settingsPage.locator('[data-mobile-scheme]').allTextContents(), [
    '二指双拇指标准布局', '三指右手食指漂移', '虚拟摇杆推杆转向与加减速',
  ]);
  for (const [width, height] of [[568, 280], [667, 300], [667, 375], [800, 360], [844, 390]]) {
    await settingsPage.setViewportSize({ width, height });
    for (const scheme of ['three', 'stick', 'two']) {
      await settingsPage.locator(`[data-mobile-scheme="${scheme}"]`).tap();
      assert.equal(await settingsPage.locator('body').getAttribute('data-touch-layout'), scheme);
      await checkControls(settingsPage, scheme, false);
      await settingsPage.locator('#mobileCustomize').tap();
      await checkControls(settingsPage, scheme, true);
      await settingsPage.locator('#touchCancel').tap();
      assert.equal(await settingsPage.locator('body').getAttribute('data-touch-layout'), scheme);
    }
  }
  // A previous ride may have ended while boost and rapid recovery were unavailable.
  await settingsPage.evaluate(() => {
    document.querySelector('#boost').disabled = true;
    document.querySelector('#fallCard').setAttribute('aria-disabled', 'true');
  });
  await settingsPage.locator('#mobileCustomize').tap();
  assert.equal(await settingsPage.locator('#touchEditor').isVisible(), true);
  for (const selector of ['#kickBtn strong', '#touchSave', '#pauseBtn svg']) await checkLongPress(settingsPage, selector);
  const toolbar = settingsPage.locator('.touchEditorBar');
  const dock = await toolbar.boundingBox();
  assert(await settingsPage.evaluate(() => {
    const bar = document.querySelector('.touchEditorBar').getBoundingClientRect();
    return [...document.querySelectorAll('[data-key], [data-hud-block], [data-touch-control]:not(#fallCard)')].every(node => {
      const r = node.getBoundingClientRect();
      return !r.width || r.right <= bar.left || r.left >= bar.right || r.bottom <= bar.top || r.top >= bar.bottom;
    });
  }), 'The editor opened with a control under its toolbar');
  await settingsPage.locator('#touchDock').tap();
  await settingsPage.waitForFunction(y => Math.abs(document.querySelector('.touchEditorBar').getBoundingClientRect().y - y) >
    innerHeight / 2, dock.y, { timeout: 2000 });
  const hudBlocks = await settingsPage.evaluate(() => [...document.querySelectorAll('[data-hud-block]')].map(node => {
    const rect = node.getBoundingClientRect();
    return { block: node.dataset.hudBlock, width: rect.width, height: rect.height };
  }));
  assert.equal(hudBlocks.length, 9);
  assert(hudBlocks.every(block => block.width > 2 && block.height > 2));
  const moved = {
    gas: await dragLayout(settingsPage, '.touchGas', 420, 180),
    map: await dragLayout(settingsPage, '#map', 260, 130),
    boost: await dragLayout(settingsPage, '#boost', 286, 315),
    kick: await dragLayout(settingsPage, '#kickBtn', 260, 235),
    lock: await dragLayout(settingsPage, '#lockBtn', 565, 190),
    pause: await dragLayout(settingsPage, '#pauseBtn', 568, 48),
  };
  await settingsPage.locator('#touchLayer').tap();
  assert.equal(await settingsPage.locator('body').getAttribute('data-touch-layer'), 'rise');
  moved.rise = await dragLayout(settingsPage, '#fallCard', 485, 235);
  await settingsPage.locator('#touchSave').tap();
  assert(await settingsPage.locator('#boost').isDisabled());
  assert.equal(await settingsPage.locator('#fallCard').getAttribute('aria-disabled'), 'true');
  assert.equal(await settingsPage.locator('body').getAttribute('data-touch-layout'), 'custom');
  assert.equal(await settingsPage.evaluate(() => localStorage.getItem('rainrace.v1.touchScheme')), 'custom');
  const savedLayout = () => settingsPage.evaluate(() => JSON.parse(localStorage.getItem('rainrace.v1.touchPositions')));
  const saved = await savedLayout();
  for (const [action, p] of Object.entries(moved))
    assert(Math.abs(saved[action].x - p.x) < 0.1 && Math.abs(saved[action].y - p.y) < 0.1, `Incorrect ${action} position saved`);
  await settingsPage.reload();
  await settingsPage.waitForFunction(() => document.body.dataset.mode === 'menu', null, { timeout: 60000 });
  assert.equal(await settingsPage.locator('body').getAttribute('data-touch-layout'), 'custom');
  const targets = { gas: '.touchGas', map: '#map', boost: '#boost', kick: '#kickBtn', lock: '#lockBtn', rise: '#fallCard',
    pause: '#pauseBtn', view: '#viewBtn', fullscreen: '#fullscreen', sound: '#sound' };
  for (const [action, selector] of Object.entries(targets)) {
    const prefix = action === 'map' || action === 'boost' ? '--hud' : '--touch';
    const [x, y] = await settingsPage.locator(selector).evaluate((node, prefix) =>
      ['x', 'y'].map(axis => parseFloat(node.style.getPropertyValue(`${prefix}-${axis}`))), prefix);
    assert(Math.abs(saved[action].x - x) < 0.01 && Math.abs(saved[action].y - y) < 0.01, `Lost ${action} position on reload`);
  }
  assert.equal(await settingsPage.evaluate(() => [...document.querySelectorAll('[data-hud-block]')].every(node =>
    node.style.getPropertyValue('--hud-x').endsWith('vw') && node.style.getPropertyValue('--hud-y').endsWith('dvh'))), true);
  await settingsPage.locator('#settings').tap();
  assert.equal(await motorcycle.inputValue(), 'v6');
  await motorcycle.selectOption('classic');
  assert.equal(await settingsPage.evaluate(() => localStorage.getItem('rainrace.v1.motorcycle')), 'classic');
  assert.equal(await settingsPage.locator('#paint').getAttribute('aria-valuetext'), '薄荷绿');
  await settingsPage.locator('#mobileCustomize').tap();
  await settingsPage.locator('#touchReset').tap();
  await checkControls(settingsPage, 'two', true);
  const resetGas = await settingsPage.locator('.touchGas').boundingBox();
  assert(resetGas.x > 600, 'Reset did not restore the throttle to the right side');
  await settingsPage.setViewportSize({ width: 568, height: 280 });
  // Measure after the resize listener has refitted the active draft.
  await settingsPage.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  await checkControls(settingsPage, 'two', true);
  await settingsPage.setViewportSize({ width: 844, height: 390 });
  await settingsPage.waitForFunction(y => Math.abs(document.querySelector('.touchGas').getBoundingClientRect().y - y) < 1, resetGas.y);
  await settingsPage.locator('#touchCancel').tap();
  assert.deepEqual(await savedLayout(), saved, 'Cancelled reset modified the saved layout');
  await settingsPage.locator('[data-mobile-scheme="two"]').tap();
  await settingsPage.locator('#mobileCustomApply').tap();
  assert.equal(await settingsPage.locator('body').getAttribute('data-touch-layout'), 'custom');
  await settingsPage.locator('#confirm').tap();
  const finishLayout = await settingsPage.evaluate(() => {
    document.body.dataset.mode = 'finish';
    document.querySelector('#overlay').hidden = false;
    document.querySelector('#options').hidden = true;
    document.querySelector('#stats').hidden = false;
    document.querySelector('#ranking').hidden = false;
    document.querySelector('#breakdown').hidden = false;
    document.querySelector('#bend').hidden = true;
    document.querySelector('#speed').hidden = true;
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const stats = rect('#stats'), buttons = rect('.buttons'), dialog = rect('#dialog');
    return { stats, buttons, dialog };
  });
  assert(finishLayout.dialog.left >= 0 && finishLayout.dialog.right <= 844);
  assert(finishLayout.dialog.top >= 0 && finishLayout.dialog.bottom <= 390);
  assert(finishLayout.buttons.right <= finishLayout.stats.left);
  assert(finishLayout.stats.top >= finishLayout.dialog.top && finishLayout.stats.bottom <= finishLayout.dialog.bottom);
  console.log('settings', JSON.stringify({ schemes: ['two', 'three', 'stick'], custom: 'controls and HUD dragged and persisted' }));
  await settingsContext.close();
  const stickContext = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
  await stickContext.addInitScript(watchFullscreen);
  await stickContext.addInitScript(() => {
    localStorage.setItem('rainrace.v1.quality', 'low');
    localStorage.setItem('rainrace.v1.route', 'NEON');
    localStorage.setItem('rainrace.v1.touchScheme', 'stick');
  });
  const stickPage = await stickContext.newPage();
  await stickPage.goto(`http://127.0.0.1:${address.port}/`);
  await stickPage.waitForFunction(() => document.body.dataset.mode === 'menu', null, { timeout: 60000 });
  await stickPage.locator('#settings').tap();
  await stickPage.locator('#mobileCustomize').tap();
  assert.equal(await stickPage.locator('body').getAttribute('data-touch-base'), 'stick');
  await checkLongPress(stickPage, '#touchStick');
  const editedStick = await dragLayout(stickPage, '#touchStick', 225, 290);
  await checkControls(stickPage, 'stick', true);
  await stickPage.locator('#touchSave').tap();
  assert.equal(await stickPage.locator('body').getAttribute('data-touch-layout'), 'custom');
  assert.equal(await stickPage.locator('body').getAttribute('data-touch-base'), 'stick');
  assert.equal(await stickPage.locator('#touchStick').evaluate(node => getComputedStyle(node).display), 'block');
  assert.equal(await stickPage.locator('.touchGas').evaluate(node => getComputedStyle(node).display), 'none');
  await stickPage.locator('#confirm').tap();
  await stickPage.locator('#start').tap();
  await stickPage.waitForFunction(() => document.body.dataset.mode === 'ride', null, { timeout: 12000 });
  assert.equal(await stickPage.locator('.touchGas').evaluate(node => getComputedStyle(node).display), 'none');
  assert.equal(await stickPage.locator('.touchBrake').evaluate(node => getComputedStyle(node).display), 'none');
  const stick = await stickPage.locator('#touchStick').boundingBox();
  assert(Math.abs((stick.x + stick.width / 2) * 100 / 844 - editedStick.x) < 0.1, 'Stick moved after saving');
  const restingOpacity = Number(await stickPage.locator('#touchStick').evaluate(node => getComputedStyle(node).opacity));
  assert(restingOpacity > 0.5 && restingOpacity < 0.9, 'Virtual stick is not translucent while resting');
  await stickPage.mouse.move(stick.x + stick.width / 2, stick.y + stick.height / 2);
  await stickPage.mouse.down();
  await stickPage.waitForFunction(value => Number(getComputedStyle(document.querySelector('#touchStick')).opacity) > value,
    restingOpacity, { timeout: 2000 });
  const heldOpacity = Number(await stickPage.locator('#touchStick').evaluate(node => getComputedStyle(node).opacity));
  assert(heldOpacity > restingOpacity && heldOpacity < 1, 'Held stick should become clearer but remain translucent');
  await stickPage.mouse.move(stick.x + stick.width / 2, stick.y + stick.height / 2 - stick.height * 0.34, { steps: 4 });
  await stickPage.waitForFunction(() => Number(document.querySelector('#metres')?.textContent ?? 0) > 2, null, { timeout: 5000 });
  assert.match(await stickPage.locator('.stickKnob').getAttribute('style'), /-\s*[1-9]\d*(\.\d+)?px/);
  await checkWindowed(stickPage, 'Stick input requested fullscreen');
  await stickPage.setViewportSize({ width: 390, height: 844 });
  await stickPage.waitForFunction(() => document.body.dataset.mode === 'pause' && !document.querySelector('.held'));
  await stickPage.mouse.up();
  await stickPage.setViewportSize({ width: 844, height: 390 });
  await stickPage.locator('#confirm').tap();
  assert.equal(await stickPage.locator('body').getAttribute('data-mode'), 'ride');
  assert.equal(await stickPage.locator('.stickKnob').evaluate(node => node.style.transform), 'translate(-50%, -50%)');
  await checkWindowed(stickPage, 'Returning to landscape requested fullscreen');
  console.log('stick', JSON.stringify({ controls: true, forward: 'moves bike without throttle button' }));
  await stickContext.close();
  const portrait = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await portrait.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/`);
  await page.waitForFunction(() => document.body.dataset.mode === 'menu', null, { timeout: 60000 });
  assert.equal(await page.locator('#orientationGate').evaluate(node => getComputedStyle(node).display), 'flex');
  const manifest = await (await fetch(`http://127.0.0.1:${address.port}/manifest.webmanifest`)).json();
  assert.equal(manifest.orientation, 'landscape');
  console.log('portrait-gate', JSON.stringify({ orientation: manifest.orientation, gate: 'flex' }));
  await portrait.close();
} finally {
  await browser.close();
  await app.close();
}
