// The number cards and their window (client/system-cards.js) on the real dashboard page, in a real browser with made-up numbers.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || `${os.homedir()}/schoolwork-agent/`)('playwright');
const TYPES = { js: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json' };
const GB = 1024 ** 3;
let at = 1;
let choices = { hide: [], liveFrom: 15, graph: 'cpu', range: 60 };
const cards = { cpu: [40, true], mem: [50, true], disk: [60, true], load: [0.25, false], netrx: [2048, false], nettx: [0, false], vram: [5, false] };
const now = () => ({
  t: Date.now(), choices, platform: 'linux', coreCount: 4, everyMs: 300, cores: [10, 20, 30, 40], load: [0.25, 0.5, 1], mem: { total: 16 * GB, used: 8 * GB, cached: GB }, swap: { total: 0, used: 0 },
  net: { rx: 2048, tx: 0, link: 125e6 }, io: { read: 0, write: 5e6 }, drives: [{ mount: '/', size: 100 * GB, used: 60 * GB, avail: 40 * GB }],
  gpu: { name: 'Test Card', util: null, temp: 40, memUsed: GB / 8, memTotal: 2 * GB },
  cards: Object.fromEntries(Object.entries(cards).map(([k, [value, live]]) => [k, { value, live, at }])),
});
const app = (n, cpu, x = {}) => ({ n, h: '', u: 'me', c: 1, cpu, mem: 1e8, load: 0, r: 0, w: 0, rx: 0, tx: 0, g: 0, v: 0, p: [[1, cpu, 1e8, 0, 0, 0, 0, 0, 0, 0]], ...x });
let apps = [app('small', 1), app('big', 30, { w: 5e6 }), app('<b>evil</b>', 2, { h: 'work/<i>x</i>', c: 2, p: [[7, 1.5, 1, 0, 0, 0, 0, 0, 0, 0], [8, 0.5, 1, 0, 0, 0, 0, 0, 0, 0]] })];

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.routeWebSocket(/.*/, () => {});
  await page.route('**/*', async (r) => {
    const p = new URL(r.request().url()).pathname;
    if (p === '/api/metrics/now') return r.fulfill({ json: now() });
    if (p === '/api/metrics/apps') return r.fulfill({ json: { apps } });
    if (p.startsWith('/api/')) return r.fulfill({ json: {} });
    try { return r.fulfill({ body: await readFile(new URL(`../client${p === '/dashboard' ? '/dashboard.html' : p}`, import.meta.url)), contentType: TYPES[p.split('.').pop()] || (p === '/dashboard' ? 'text/html' : 'application/octet-stream') }); } catch { return r.fulfill({ status: 404, body: '' }); }
  });
  await page.goto('http://localhost:59999/dashboard');
  await page.waitForFunction(() => document.querySelector('#cpu-val').textContent === '40%');
  const text = (sel) => page.$eval(sel, (e) => e.textContent);
  const live = (id) => page.$eval(id, (e) => e.classList.contains('is-live'));

  // Live and quiet cards, and an unknown graphics usage is not a zero.
  assert.ok(await live('#cpu-card') && !(await live('#load-card')));
  assert.equal(await text('#load-val'), '0.25');
  assert.equal(await page.locator('#load-val small').count(), 0, 'a number without a unit is not cut in two');
  assert.equal(await text('#gpu-util'), '—');

  // A new number fades: both are there for a moment. The same number does nothing.
  await page.waitForTimeout(700);
  await page.evaluate(() => { window.seen = 0; new MutationObserver(() => { seen = Math.max(seen, document.querySelector('#cpu-val').children.length); }).observe(document.querySelector('#cpu-val'), { childList: true }); });
  at++;
  await page.waitForTimeout(700);
  assert.equal(await page.evaluate(() => seen), 0);
  cards.cpu[0] = 55; at++;
  await page.waitForFunction(() => document.querySelector('#cpu-val').textContent === '55%');
  assert.equal(await page.evaluate(() => seen), 2);

  // The window: tinted 35%, in the middle, busiest first, names as plain text.
  await page.click('#cpu-card');
  await page.waitForSelector('.sd-app');
  await page.waitForTimeout(900);
  const box = await page.locator('.sd').boundingBox();
  assert.ok(Math.abs(box.x + box.width / 2 - 640) < 1 && Math.abs(box.y + box.height / 2 - 450) < 1, 'centred');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.sd'), '::backdrop').backgroundColor), 'rgba(0, 0, 0, 0.35)');
  const names = () => page.$$eval('.sd-app-name b', (e) => e.map((x) => x.textContent));
  assert.deepEqual(await names(), ['big', 'Everything else', '<b>evil</b>', 'small']);
  assert.match(await text('.sd-list li:nth-child(2)'), /22\.0%/);
  assert.equal(await text('.sd-value'), '55%');
  assert.equal(await text('.sd-stats b'), '—', 'no history yet');

  // Another range: the button glides and the graph zooms, it does not jump.
  await page.click('.sd-ranges [data-min="10"]');
  const pill = () => page.$eval('.sd-pill', (e) => new DOMMatrix(getComputedStyle(e).transform).m41);
  const early = await pill();
  await page.waitForTimeout(600);
  assert.ok(early > await pill(), 'the marker moves there');
  assert.equal(await page.$eval('.sd-pill', (e) => { const b = document.querySelector('.sd-ranges [aria-pressed=true]'); return b.dataset.min === '10' && Math.abs(e.getBoundingClientRect().x - b.getBoundingClientRect().x) < 1; }), true);
  assert.doesNotMatch(await page.$eval('.sd-body', (e) => getComputedStyle(e).scrollbarColor), /auto|255/);

  await page.fill('.sd-find input', 'WORK evil');
  assert.deepEqual(await names(), ['<b>evil</b>']);
  await page.click('.sd-app');
  assert.deepEqual(await page.$$eval('.sd-pids li', (e) => e.map((x) => x.textContent)), ['Process 71.5%', 'Process 80.5%']);
  await page.fill('.sd-find input', 'nothing like it');
  assert.equal(await text('.sd-say'), 'No program matches your search.');
  await page.keyboard.press('Escape'); // clears the search first
  assert.equal((await names()).length, 4);
  apps = [app('small', 50), app('big', 1)];
  await page.waitForTimeout(1000); // rows hold still while the mouse is choosing
  assert.equal((await names())[0], 'big');
  await page.waitForFunction(() => document.querySelector('.sd-app-name b').textContent === 'small', null, { timeout: 9000 });

  await page.keyboard.press('Escape');
  await page.waitForSelector('.sd', { state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'cpu-card', 'back where it was opened');

  // With the keyboard; only programs that use the disk; closing by a click beside it.
  await page.focus('#disk-card');
  await page.keyboard.press('Enter');
  apps = [app('small', 1), app('big', 30, { w: 5e6 })];
  await page.waitForFunction(() => document.querySelectorAll('.sd-app').length === 1);
  await page.mouse.click(5, 5);
  await page.waitForSelector('.sd', { state: 'detached' });

  await page.click('#gpu-card');
  await page.waitForSelector('.sd-note');
  await page.waitForFunction(() => /does not say which programs/.test(document.querySelector('.sd-say').textContent));
  await page.click('.sd-x');
  await page.waitForSelector('.sd', { state: 'detached' });
  await page.click('#net-rx-card'); // Linux names programs: the rest is one row, not "cannot say"
  await page.waitForSelector('.sd-app');
  assert.deepEqual(await names(), ['Everything else']);
  await page.click('.sd-x');
  await page.waitForSelector('.sd', { state: 'detached' });
  for (const id of ['mem', 'load', 'net-rx', 'net-tx', 'vram']) {
    await page.click(`#${id}-card`); await page.waitForSelector('.sd:not(.loading)'); await page.click('.sd-x'); await page.waitForSelector('.sd', { state: 'detached' });
  }
  // The owner's choices: a hidden card, another first graph and range, also after a reload.
  choices = { hide: ['load', 'gpu'], liveFrom: 15, graph: 'mem', range: 10 };
  at++;
  await page.waitForFunction(() => !document.querySelector('#load-card').offsetParent);
  assert.equal(await page.locator('#gpu-card').isVisible(), false);
  assert.equal(await text('.hist-btn.active'), 'RAM');
  assert.equal(await text('#hist-range-label'), 'Last 10 minutes');
  await page.reload();
  assert.equal(await page.locator('#load-card').isVisible(), false);
  assert.deepEqual(errors, []);
  console.log('ok');
} finally { await browser.close(); }
