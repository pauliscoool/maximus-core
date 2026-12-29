// The widgets on Dashboard Settings in a real headless browser with a fake server: what they show and what they save.
// Run: PLAYWRIGHT_FROM=/path/to/package.json node scripts/test-settings-widgets.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import os from 'node:os';

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || `${os.homedir()}/schoolwork-agent/`)('playwright');
const client = new URL('../client/', import.meta.url);
const TYPES = { js: 'text/javascript', css: 'text/css', html: 'text/html', svg: 'image/svg+xml' };
const card = (value, live) => ({ value, live });
const cards = { cpu: card(40, true), mem: card(60, true), disk: card(70, true), load: card(1.5, false), netrx: card(2048, false), nettx: card(3145728, true) }; // no graphics card
const samples = Array.from({ length: 120 }, (_, i) => ({ t: Date.now() - (120 - i) * 30000, c: 10 + (i % 5), m: 60, l: 1, rx: 1000, tx: 1000 }));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(5000);
  let choices = { hide: ['disk'], liveFrom: 12, graph: 'cpu', range: 60 }, broken = false;
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${e.message} ${e.stack}`));
  await page.route('**/*', async (r) => {
    const { pathname } = new URL(r.request().url());
    if (pathname === '/api/metrics/now') return broken ? r.fulfill({ status: 500, body: '' }) : r.fulfill({ json: { cards, choices, coreCount: 8, everyMs: 2500 } });
    if (pathname === '/api/metrics/history') return r.fulfill({ json: { samples } });
    if (pathname === '/api/settings' && r.request().method() === 'POST') { choices = r.request().postDataJSON().dashboard; return r.fulfill({ json: {} }); }
    if (pathname.startsWith('/api/')) return r.fulfill({ json: {} });
    try { return r.fulfill({ body: await readFile(new URL(`.${pathname === '/settings' ? '/settings.html' : pathname}`, client)), contentType: TYPES[pathname === '/settings' ? 'html' : pathname.split('.').pop()] || 'application/octet-stream' }); } catch { return r.fulfill({ status: 404, body: '' }); }
  });
  const saved = async (press) => { await press(); await page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'POST'); return choices; };
  await page.goto('http://dash.test/settings');
  await page.waitForSelector('.ds-tile');

  // Only cards this computer has, with their real numbers; hidden ones look hidden.
  assert.deepEqual(await page.$$eval('.ds-tile', (n) => n.map((x) => [x.dataset.card, x.querySelector('b').textContent, x.getAttribute('aria-pressed')])),
    [['cpu', '40%', 'true'], ['mem', '60%', 'true'], ['disk', '70%', 'false'], ['load', '1.50', 'true'], ['netrx', '2 KB/s', 'true'], ['nettx', '3.0 MB/s', 'true']]);
  assert.deepEqual(await page.$$eval('.ds-facts b', (n) => n.map((x) => x.textContent)), ['40%', '12%', '40%']);
  assert.equal(await page.getAttribute('.ds-speed[value="15"]', 'aria-pressed'), 'true'); // 12, picked in an older version

  // Every press is saved, and nothing else changes with it.
  assert.deepEqual((await saved(() => page.click('[data-card=disk].ds-tile'))).hide, []);
  assert.deepEqual((await saved(() => page.click('[data-card=load].ds-tile'))).hide, ['load']);
  assert.equal((await saved(() => page.click('#ds-graph button[value=mem]'))).graph, 'mem');
  assert.equal((await saved(() => page.click('#ds-range button[value="10"]'))).range, 10);
  assert.deepEqual(await saved(() => page.click('.ds-speed[value="0"]')), { hide: ['load'], liveFrom: 0, graph: 'mem', range: 10 });

  // The terminal and the left panel show the real thing.
  await page.locator('#ds-term').fill('20');
  assert.equal(await page.$eval('.ds-term', (n) => n.style.fontSize), '20px');
  assert.equal(await page.evaluate(() => localStorage.term_font_size), '20');
  const open = () => page.$eval('.shared-side', (n) => n.classList.contains('open'));
  assert.equal(await open(), true);
  await page.click('.ds-mini-side button');
  assert.equal(await open(), false);
  await page.waitForTimeout(400);
  await page.click('.ds-mini-page > button');
  assert.equal(await open(), true);

  // The small chat follows the form, and a name is only ever text.
  await page.click('.ds-tabs [data-to=chat]');
  await page.fill('#assistantName', '<b>Max</b>');
  assert.equal(await page.textContent('.ds-chat-top span'), '<b>Max</b>');
  assert.equal(await page.isVisible('#cards'), false);
  assert.deepEqual(errors.filter((e) => e.includes('dashboard-settings')), []);

  // No numbers: it says so, and nothing can be saved over the choices.
  broken = true;
  await page.goto('http://dash.test/settings?again');
  await page.waitForSelector('text=Could not load your choices');
  assert.equal(await page.$('.ds-tile'), null);
  console.log('settings widgets: ok');
} finally {
  await browser.close();
}
