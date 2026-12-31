// From game/ after npm run build. Uses an installed Edge or Chrome without downloading a browser.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createRainRaceServer } from '../server/index.mjs';

const deployed = process.argv.find(argument => argument.startsWith('--url='))?.slice(6);
const app = deployed ? null : createRainRaceServer({ port: 0, host: '127.0.0.1' });
const address = app ? await app.listen() : null;
const browserPath = [
  process.env.PLAYWRIGHT_EXECUTABLE,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find(path => path && existsSync(path));
const browser = await chromium.launch({
  executablePath: browserPath,
  channel: browserPath ? undefined : 'msedge',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors = [];
const context = await browser.newContext({ viewport: { width: 720, height: 480 } });
await context.addInitScript(() => {
  localStorage.setItem('rainrace.v1.quality', 'low');
  localStorage.setItem('rainrace.v1.sound', 'off');
});
const pages = [await context.newPage(), await context.newPage()];
for (const [index, page] of pages.entries()) {
  page.on('pageerror', error => errors.push(`A${index + 1}: ${error.message}`));
  if (index === 1) await page.addInitScript(() => localStorage.setItem('rainrace.v1.route', 'PINE'));
  await page.goto(deployed ?? `http://127.0.0.1:${address.port}/`);
  await page.waitForFunction(() => document.body.dataset.mode === 'menu', null, { timeout: 60000 });
}
try {
  const [a, b] = pages;
  const firstCode = ('a' + Math.random().toString(36).slice(2, 5)).slice(0, 4);
  const secondCode = ('Z' + Date.now().toString(36).slice(-3)).slice(0, 4);
  await a.locator('#onlineOpen').click();
  assert.deepEqual(await a.evaluate(() => ({
    online: document.querySelector('#onlineOpen')?.getAttribute('aria-pressed'),
    modes: [...document.querySelectorAll('[data-run]')].map(node => node.getAttribute('aria-pressed')),
  })), { online: 'true', modes: ['false', 'false', 'false', 'false'] });
  await a.locator('#onlineOpen').click();
  assert.deepEqual(await a.evaluate(() => ({
    online: document.querySelector('#onlineOpen')?.getAttribute('aria-pressed'),
    selected: [...document.querySelectorAll('[data-run]')].filter(node => node.getAttribute('aria-pressed') === 'true').map(node => node.dataset.run),
  })), { online: 'false', selected: ['full'] });
  await a.locator('#onlineOpen').click();
  await a.locator('#onlineName').fill('甲方');
  await a.locator('#onlineCode').pressSequentially(firstCode);
  await a.locator('#onlineCode').blur();
  assert.equal(await a.locator('#onlineCode').inputValue(), firstCode);
  await a.locator('#onlineCreate').click();
  await a.waitForFunction(() => /^[A-Za-z0-9]{4}$/.test(document.querySelector('#onlineRoomCode')?.textContent ?? ''), null, { timeout: 5000 });
  const oldCode = await a.locator('#onlineRoomCode').textContent();
  assert.equal(oldCode, firstCode, 'Creating a room replaced the entered code');
  assert.equal(await a.evaluate(() => !!document.fullscreenElement), false, 'Creating a room forced fullscreen');
  await a.locator('#onlineLeave').click();
  await a.waitForFunction(() => {
    const button = document.querySelector('#onlineCreate');
    return button && !button.hidden && !button.disabled;
  });
  assert.match(await a.locator('#onlineStatus').textContent(), /房间已关闭/);
  await a.locator('#onlineCode').fill(secondCode);
  await a.locator('#onlineCreate').click();
  await a.waitForFunction(old => {
    const code = document.querySelector('#onlineRoomCode')?.textContent ?? '';
    return /^[A-Za-z0-9]{4}$/.test(code) && code !== old;
  }, oldCode, { timeout: 5000 });
  const code = await a.locator('#onlineRoomCode').textContent();
  assert.equal(code, secondCode, 'Second room did not use the entered code');
  assert.equal(await a.evaluate(() => !!document.fullscreenElement), false, 'Second room creation forced fullscreen');

  await b.locator('#onlineOpen').click();
  await b.locator('#onlineName').fill('乙方');
  await b.locator('#onlineCode').pressSequentially('10aZ');
  assert.equal(await b.locator('#onlineCode').inputValue(), '10aZ');
  await b.locator('#onlineCode').blur();
  assert.equal(await b.locator('#onlineCode').inputValue(), '10aZ');
  await b.locator('#onlineCode').fill(oldCode);
  await b.locator('#onlineJoin').click();
  await b.waitForFunction(() => document.querySelector('#onlineStatus')?.textContent === '没有找到这个房间');
  assert.equal(await b.locator('#onlineJoin').isEnabled(), true);
  await b.locator('#onlineCode').fill('');
  await b.locator('#onlineCode').pressSequentially(code);
  await b.locator('#onlineCode').blur();
  assert.equal(await b.locator('#onlineCode').inputValue(), code);
  await b.locator('#onlineJoin').click();
  await Promise.all([a, b].map(page => page.waitForFunction(() =>
    document.querySelectorAll('#onlinePlayers li').length === 2, null, { timeout: 30000 })));
  await b.waitForFunction(() => document.querySelector('#courseName')?.textContent === '风岬海堤', null, { timeout: 15000 });
  assert.equal(await a.locator('#onlineStart').isVisible(), true);
  assert.equal(await b.locator('#onlineStart').isVisible(), false);
  await a.locator('#onlineStart').click();
  await Promise.all([a, b].map(page => page.waitForFunction(() =>
    document.body.dataset.mode === 'ride', null, { timeout: 12000 })));
  for (const page of pages) await page.evaluate(() =>
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' })));
  await Promise.all([a, b].map(page => page.waitForFunction(() =>
    Number(document.querySelector('#metres')?.textContent ?? 0) > 8, null, { timeout: 8000 })));
  const snapshots = await Promise.all(pages.map(page => page.evaluate(() => ({
    mode: document.body.dataset.mode,
    metres: Number(document.querySelector('#metres')?.textContent),
    order: [...document.querySelectorAll('#order li')].map(item => ({
      name: item.querySelector('span')?.textContent,
      gap: item.querySelector('small')?.textContent,
    })),
    place: document.querySelector('#place')?.textContent,
  }))));
  assert(snapshots.every(snapshot => snapshot.order.map(player => player.name).sort().join(',') === '乙方,甲方'));
  assert(snapshots.every(snapshot => snapshot.mode === 'ride' && snapshot.metres > 8));
  assert(snapshots.every(snapshot => snapshot.order.some(player => player.gap && player.gap !== '并排')));
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ recreatedFrom: oldCode, room: code, pages: snapshots }));
} finally {
  await browser.close();
  await app?.close();
}
