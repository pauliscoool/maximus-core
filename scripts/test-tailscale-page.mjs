// The Tailscale page in a real browser with a pretend server: from nothing installed to a phone that is connected, and
// connecting again. Run: PLAYWRIGHT_FROM=<package.json next to playwright> node scripts/test-tailscale-page.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
const client = path.resolve(import.meta.dirname, '../client');
const TYPE = { js: 'text/javascript', css: 'text/css', html: 'text/html', svg: 'image/svg+xml', woff2: 'font/woff2' };
const url = 'https://my-pc.tail1234.ts.net';
const self = { name: 'my-pc', os: 'windows', online: true, seen: 0, expires: Date.now() + 9 * 86400e3 };
let state, posts, presses = 0;

const browser = await chromium.launch();
async function open(size) {
  const page = await browser.newPage({ viewport: size });
  page.on('pageerror', (e) => { throw e; });
  await page.addInitScript(() => { window.MaximusLanguage = { current: 'en', mount() {} }; });
  await page.route('**/*', (route) => {
    const { pathname, search } = new URL(route.request().url());
    if (pathname === '/api/private-access/test') return route.fulfill({ json: { ok: true, step: 'ready', ms: 42 } });
    if (pathname.startsWith('/api/private-access')) {
      if (pathname.endsWith('enable')) { posts += 1; if (search) presses += 1; state = state.next || state; }
      const { next, ...json } = state;
      return route.fulfill({ json });
    }
    if (pathname.startsWith('/api/')) return route.fulfill({ json: {} });
    try {
      const file = pathname === '/tailscale' ? '/tailscale.html' : pathname;
      return route.fulfill({ body: fs.readFileSync(path.join(client, file)), contentType: TYPE[file.split('.').pop()] || 'application/octet-stream' });
    } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  return page;
}
const now = (page, text) => page.locator('.pa-step.now', { hasText: text }).waitFor({ timeout: 9000 });

// Windows with nothing installed: one press, and after signing in the rest happens without a press
const ready = { step: 'ready', url, self, devices: [] };
const win = { platform: 'win32' };
posts = 0;
state = { step: 'install', ...win, next: { step: 'installing', ...win, asking: false } };
const page = await open({ width: 1280, height: 900 });
await page.goto('http://dash.test/tailscale');
await now(page, 'choose Yes');
assert.equal(posts, 0, 'only looking installs nothing');
await page.getByRole('button', { name: 'Set it up for me' }).click();
await now(page, 'Downloading Tailscale');
state = { step: 'installing', ...win, asking: true };
await now(page, 'blinking shield');
state = { step: 'installfailed', ...win, message: 'Windows asked for permission' };
await now(page, 'Windows asked for permission');
await page.waitForTimeout(3500);
assert.equal(presses, 1, 'asks Windows once for one press, also after a No');
state.next = { step: 'installing', ...win, asking: true };
await page.getByRole('button', { name: 'Try again' }).click();
await now(page, 'blinking shield');
assert.equal(presses, 2);
state = { step: 'signin', ...win, url: 'https://login.tailscale.com/a/abc' };
await now(page, 'Sign in on the page that opens');
assert.equal(await page.getByRole('link', { name: 'Sign in to Tailscale' }).getAttribute('href'), 'https://login.tailscale.com/a/abc');
state = { step: 'enable', next: ready };
await page.locator('.pa-qr svg').nth(1).waitFor({ timeout: 9000 });
assert.equal(await page.locator('#state').textContent(), 'Connected');
assert.match(await page.locator('#devices').textContent(), /my-pcThis computerSign in again before/);

// The phone guide
const guide = page.locator('.pa-list');
assert.match(await guide.textContent(), /Open Google Play.*Add to Home screen/s);
await page.getByRole('button', { name: 'iPhone or iPad' }).click();
assert.match(await guide.textContent(), /Open the App Store.*Share, then Add to Home Screen/s);
await page.waitForFunction(() => document.querySelector('header h1').getBoundingClientRect().left >= document.querySelector('.shared-side').getBoundingClientRect().right); // nothing hides behind the left panel
if (process.argv[2]) await page.screenshot({ path: path.join(process.argv[2], 'tailscale-pc.png'), fullPage: true });
await page.getByRole('button', { name: 'Windows' }).click();
assert.equal(await page.locator('.pa-qr').count(), 0, 'a computer needs no code to scan');
await page.getByRole('button', { name: 'iPhone or iPad' }).click();
state = { ...ready, devices: [{ name: 'my-phone', os: 'iOS', online: true, seen: 0 }] };
await page.locator('.pa-phone.is-ok', { hasText: 'my-phone' }).waitFor({ timeout: 12000 });
assert.equal(await page.locator('.pa-tabs [aria-pressed=true]').textContent(), 'iPhone or iPad', 'the choice stays when a device appears');
await page.getByRole('button', { name: 'Check the connection' }).click();
await page.getByText('It works. Answered in 42 ms.').waitFor();
await page.close();

// A second visit: switched off, connected again with one press
posts = 0;
state = { step: 'off', platform: 'linux', next: ready };
const phone = await open({ width: 390, height: 844 });
await phone.goto('http://dash.test/tailscale');
await now(phone, 'switched off');
assert.equal(posts, 0);
await phone.getByRole('button', { name: 'Connect again' }).click();
await now(phone, 'Open it on your phone');
assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits on a phone');
if (process.argv[2]) await phone.screenshot({ path: path.join(process.argv[2], 'tailscale-phone.png'), fullPage: true });
await phone.close();

// Ready to turn on, but nobody asked for it here: wait for the press
posts = 0;
state = { step: 'enable', next: ready };
const again = await open({ width: 1280, height: 900 });
await again.goto('http://dash.test/tailscale');
await again.getByRole('button', { name: 'Turn on private access' }).waitFor();
await again.waitForTimeout(3500);
assert.equal(posts, 0, 'nothing is turned on without a press');
await browser.close();
console.log('Tailscale page: OK');
