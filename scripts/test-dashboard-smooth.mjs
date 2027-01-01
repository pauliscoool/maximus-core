// Resting the mouse on the menu button opens the left panel on every page, the search popup fades in and out, one missed
// answer never says "Reconnecting", and "Recorded by server" is green without a dot. Headless browser, no server needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || `${os.homedir()}/schoolwork-agent/`)('playwright');
const CLIENT = process.env.CLIENT_DIR || path.join(import.meta.dirname, '..', 'client');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const FILES = { '/chat': '/index.html' };
const ME = { id: 1, name: 'Alex Owner', owner: true, picture: null, color: '#2563eb', icon: null };
const METRICS = { hostname: 'test', uptime: 60, platform: 'linux', arch: 'x64', cpu: { model: 'Test' }, processes: [] };

const browser = await chromium.launch();
const open = async (page, api = {}) => {
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, serviceWorkers: 'block' });
  await context.addInitScript(() => { if (!localStorage.seen) { localStorage.seen = 1; localStorage.maximus_nav_collapsed = location.pathname === '/files' ? '0' : '1'; } });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url()).pathname;
    if (api[url]) return api[url](route);
    if (url === '/api/me') return route.fulfill({ json: ME });
    const file = path.join(CLIENT, FILES[url] || (path.extname(url) ? url : `${url}.html`));
    if (url.startsWith('/api/') || !existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: TYPES[path.extname(file)], body: readFileSync(file) });
  });
  const tab = await context.newPage();
  await tab.goto(`http://dash.test${page}`);
  await tab.waitForSelector('.shared-navigation', { state: 'attached' });
  await tab.waitForTimeout(600);
  return tab;
};
const isOpen = (tab) => tab.evaluate(() => !document.querySelector('.shared-side').inert);
const memory = (tab) => tab.evaluate(() => `${localStorage.maximus_nav_collapsed} ${localStorage.maximus_nav_state_v2}`);

const hover = async (page) => {
  const tab = await open(page), button = tab.locator('.nav-burger'), say = (text) => `${page}: ${text}`;
  if (await isOpen(tab)) { // some pages always start open
    await tab.locator('.shared-brand').click({ position: { x: 20, y: 20 } });
    await tab.mouse.move(800, 500);
    await tab.waitForTimeout(1200);
  }
  const remembered = await memory(tab);
  await button.hover();
  await tab.waitForTimeout(1100);
  assert.equal(await isOpen(tab), false, say('opened too early'));
  await tab.waitForTimeout(900);
  assert.equal(await isOpen(tab), true, say('did not open after 1.5 seconds'));
  await tab.waitForTimeout(700);
  assert.equal(await isOpen(tab), true, say('closed under the mouse'));
  await tab.mouse.move(800, 500);
  await tab.waitForTimeout(400);
  assert.equal(await isOpen(tab), false, say('stayed open after the mouse left'));
  assert.equal(await memory(tab), remembered, say('a look changed what is remembered'));
  // Resting, then pressing the logo, which lies where the button was: it stays.
  await button.hover();
  await tab.waitForTimeout(1900);
  await tab.locator('.shared-brand').click({ position: { x: 20, y: 20 } });
  await tab.mouse.move(800, 500);
  await tab.waitForTimeout(400);
  assert.equal(await isOpen(tab), true, say('a press did not keep it open'));
  // Closed with the logo: it does not come back under a mouse that rests there.
  await tab.locator('.shared-brand').click({ position: { x: 20, y: 20 } });
  await tab.waitForTimeout(2300);
  assert.equal(await isOpen(tab), false, say('came back after closing it'));
  await tab.context().close();
};

const search = async () => {
  const tab = await open('/dashboard');
  const frames = (act) => tab.evaluate((what) => new Promise((done) => {
    const cover = document.getElementById('cmd-overlay'), seen = [], from = performance.now();
    if (what === 'open') document.getElementById('cmd-bar-btn').click(); else cover.click();
    (function frame() {
      const { opacity, visibility, display } = getComputedStyle(cover);
      if (display !== 'none' && visibility === 'visible' && opacity > 0 && opacity < 1) seen.push(+opacity);
      if (performance.now() - from < 400) requestAnimationFrame(frame); else done({ between: seen.length, shown: display !== 'none' && visibility === 'visible' });
    })();
  }), act);
  for (let i = 0; i < 6; i++) {
    const opening = await frames('open');
    assert.ok(opening.shown && opening.between >= 2, `search opens with a fade (${JSON.stringify(opening)})`);
    assert.equal(await tab.evaluate(() => document.activeElement.id), 'cmd-input', 'ready to type');
    const closing = await frames('close');
    assert.ok(!closing.shown && closing.between >= 2, `search closes with a fade (${JSON.stringify(closing)})`);
  }
  await tab.click('#cmd-bar-btn', { timeout: 2000 }); // nothing invisible lies over the page
  await tab.context().close();
};

const status = async () => {
  let fail = 0;
  const metrics = (route) => (fail-- > 0 ? route.abort() : route.fulfill({ json: METRICS }));
  const tab = await open('/dashboard', { '/api/metrics': metrics, '/api/ready': (route) => route.fulfill({ json: { ok: true, phase: 'ready', uptimeMs: 1 } }) });
  const badge = () => tab.locator('#status-badge').innerText();
  await tab.waitForFunction(() => document.getElementById('status-badge').innerText === 'Online');
  fail = 1;
  await tab.evaluate(() => loadMetrics());
  assert.equal(await badge(), 'Online', 'one missed answer is not shown');
  await tab.waitForFunction(() => metricsFailStreak === 0, null, { timeout: 3000 }); // it asked again by itself
  fail = 3;
  await tab.evaluate(async () => { await loadMetrics(); await loadMetrics(); });
  assert.equal(await badge(), 'Reconnecting');
  const from = Date.now();
  await tab.waitForFunction(() => document.getElementById('status-badge').innerText === 'Online', null, { timeout: 8000 });
  assert.ok(Date.now() - from < 7000, 'back online soon');
  const label = await tab.locator('#hist-live').evaluate((el) => { el.classList.remove('stale'); const probe = document.createElement('i'); probe.style.color = 'var(--green)'; el.after(probe); return { green: getComputedStyle(el).color === getComputedStyle(probe).color, inside: el.children.length }; });
  assert.deepEqual(label, { green: true, inside: 0 });
  await tab.context().close();
};

try {
  const pages = ['/dashboard', '/chat', '/files-dashboard', '/files', '/network', '/logs', '/settings', '/users', '/optimize', '/startup', '/projects', '/tailscale', '/server-desktop', '/updates', '/terminal', ...(process.env.MORE_PAGES?.split(',') || [])]
    .filter((page) => existsSync(path.join(CLIENT, FILES[page] || `${page}.html`)));
  const jobs = [status, ...pages.map((page) => () => hover(page))], failed = [];
  await search(); // alone: it counts frames
  await Promise.all([1, 2, 3, 4].map(async () => { for (let job; (job = jobs.shift());) await job().catch((e) => failed.push(e.message.split('\n')[0])); }));
  assert.deepEqual(failed, []);
  console.log('dashboard smooth: ok');
} finally {
  await browser.close();
}
