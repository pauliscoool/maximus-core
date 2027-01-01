// Opening or refreshing a page: the logo, the left panel and the profile card are in their final place and size from the
// first time they are seen. Real pages in a headless browser, with slow styles and scripts. No server needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || `${os.homedir()}/schoolwork-agent/`)('playwright');
const CLIENT = process.env.CLIENT_DIR || path.join(import.meta.dirname, '..', 'client');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const FILES = { '/chat': '/index.html' };
const hasCard = readFileSync(path.join(CLIENT, 'shared-sidebar.js'), 'utf8').includes('shared-account');
const ME = { id: 1, name: 'Alex Owner', owner: true, picture: null, color: '#2563eb', icon: null };

/** In the page: notes every place and size the parts have in a painted frame. */
function record({ me, open }) {
  localStorage.setItem('maximus_me', JSON.stringify(me));
  localStorage.setItem('maximus_nav_collapsed', open ? '0' : '1');
  localStorage.setItem('maximus_nav_state_v2', JSON.stringify({ open }));
  window.seen = {};
  const parts = { logo: '.sidebar-logo img, .shared-brand img', panel: '#nav-sidebar, #sidebar, #shared-workspace-sidebar', card: '.shared-account', face: '.shared-account .who', page: '#settings-app' };
  (function frame() {
    for (const [name, selector] of Object.entries(parts)) {
      const box = document.querySelector(selector)?.getBoundingClientRect();
      if (!box?.width) continue;
      const now = [box.x, box.y, box.width, name === 'page' ? 0 : box.height].map(Math.round).join(' ');
      if (!(window.seen[name] ??= []).includes(now)) window.seen[name].push(now);
    }
    requestAnimationFrame(frame);
  })();
}

const browser = await chromium.launch();
try {
  const check = async (page, open, width) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    await context.addInitScript(record, { me: ME, open });
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url()).pathname;
      if (url === '/api/me') return route.fulfill({ json: ME });
      const file = path.join(CLIENT, FILES[url] || (path.extname(url) ? url : `${url}.html`));
      if (url.startsWith('/api/') || !existsSync(file)) return route.fulfill({ status: 404, body: '' });
      if (/shared-sidebar|people/.test(url)) await new Promise((ok) => { setTimeout(ok, 250); });
      return route.fulfill({ contentType: TYPES[path.extname(file)], body: readFileSync(file) });
    });
    const tab = await context.newPage();
    await tab.goto(`http://dash.test${page}`);
    await tab.waitForSelector(hasCard ? '.shared-account .who' : '.shared-navigation', { state: 'attached' });
    await tab.waitForTimeout(900);
    const seen = await tab.evaluate(() => window.seen), where = `${page}, ${width}px, ${open ? 'open' : 'closed'}`;
    await context.close();
    assert.ok(seen.logo && seen.panel && (!hasCard || (seen.card && seen.face)), `${where}: not everything was there`);
    return Object.entries(seen).filter(([, places]) => places.length > 1).map(([name, places]) => `${where}: ${name} went ${places.slice(0, 4).join(' > ')}`);
  };
  const jobs = ['/dashboard', '/chat', '/files-dashboard', '/files', '/network', '/logs', '/settings', '/users', '/optimize', '/startup', '/projects', '/tailscale', '/server-desktop', '/updates', ...(process.env.MORE_PAGES?.split(',') || [])]
    .filter((page) => existsSync(path.join(CLIENT, FILES[page] || `${page}.html`)))
    .flatMap((page) => [[page, true, 1200], [page, false, 1200], [page, true, 390]]);
  const moved = [];
  await Promise.all([1, 2, 3].map(async () => { for (let job; (job = jobs.shift());) moved.push(...await check(...job)); }));
  assert.deepEqual(moved, []);
  console.log('panel steady: ok');
} finally {
  await browser.close();
}
