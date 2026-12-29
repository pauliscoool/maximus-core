// The client/ pages in a real headless browser with a fake server, for the tests. No dashboard needed.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { themeHtml } from '../server/theme-css.js';

// Playwright is not a dependency of the dashboard; borrow the copy already on this machine.
const { chromium, devices } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
const client = new URL('../client/', import.meta.url);
export const ORIGIN = 'http://localhost:59999';
const TYPES = { js: 'text/javascript', css: 'text/css', html: 'text/html', svg: 'image/svg+xml', json: 'application/json' };

/** `api(path, request)` returns the JSON for an /api/ call; anything it skips gets {}. */
export async function fakeDashboard(api) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.routeWebSocket(/.*/, () => {});
  await page.route('**/*', async (r) => {
    const p = new URL(r.request().url()).pathname;
    if (p.startsWith('/api/')) return r.fulfill({ json: api(p, r.request()) ?? {} });
    const name = p.slice(1).replace(/^(dashboard|terminal)$/, '$1.html');
    try {
      const file = await readFile(new URL(name, client));
      return r.fulfill({ body: name.endsWith('.html') ? themeHtml(String(file)) : file, contentType: TYPES[name.split('.').pop()] || 'application/octet-stream' });
    } catch { return r.fulfill({ status: 404, body: '' }); }
  });
  return { browser, page, errors };
}
