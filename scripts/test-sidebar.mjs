// The left panel (client/shared-sidebar.js) in a real headless browser: search, favorites, category order. No server needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || `${os.homedir()}/schoolwork-agent/`)('playwright');
const at = (f) => new URL(`../client/${f}`, import.meta.url);
const read = (f) => (existsSync(at(f)) ? readFileSync(at(f), 'utf8') : '');
const html = `<!doctype html><style>${read('shared-sidebar.css')}#nav-sidebar{display:flex;flex-direction:column}</style><div style="position:relative;z-index:1"><nav id="nav-sidebar" style="z-index:300"><div class="brand">M</div></nav><main><header><h1>Logs</h1></header></main></div>
<script>${read('my-apps-data.js')}</script><script>${read('shared-sidebar.js')}</script>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  page.setDefaultTimeout(5000);
  await page.route('**/*', (r) => (new URL(r.request().url()).pathname === '/logs'
    ? r.fulfill({ contentType: 'text/html', body: html }) : r.fulfill({ status: 404, body: '' })));
  await page.goto('http://dash.test/logs');
  const names = (sel) => page.$$eval(sel, (els) => els.map((e) => e.querySelector('span').textContent));
  const favs = () => page.$$eval('.fav-row', (els) => els.map((e) => e.dataset.fav));
  const inCat = (c) => page.$$eval(`[data-category=${c}] a[data-shared-app]`, (els) => els.filter((e) => !e.hidden).map((e) => e.dataset.sharedApp));
  const cats = () => page.$$eval('.shared-navigation > .shared-nav-category', (els) => els.map((e) => e.dataset.category));
  const menu = async (sel, text) => { await page.click(sel, { button: 'right' }); await page.click(`.shared-ctx >> text=${text}`); await page.waitForTimeout(400); };

  // A new browser starts with three favorites, and none of them is in its category too.
  assert.deepEqual(await favs(), ['dashboard', 'terminal', 'files']);
  assert.ok(!(await inCat('workspace')).includes('terminal'));
  assert.ok(!(await inCat('files')).includes('files'));

  // The logo closes the panel. The button that opens it is only there while it is closed, and fades in within half a second.
  const burger = page.locator('.nav-burger'), seen = () => burger.evaluate((b) => [b.offsetWidth > 0, Number(Number(getComputedStyle(b).opacity).toFixed(2))]);
  assert.equal(await page.getAttribute('.shared-brand', 'title') || await page.getAttribute('.shared-brand', 'aria-label'), 'Close left side panel');
  assert.deepEqual(await seen(), [false, 0]);
  await page.click('.shared-brand');
  await page.waitForTimeout(700);
  assert.deepEqual(await seen(), [true, 1]);
  assert.equal(new URL(page.url()).pathname, '/logs');
  await burger.click();
  await page.waitForTimeout(500);
  assert.deepEqual(await seen(), [false, 0]);

  // Minus: it leaves with an animation and is back in its own menu.
  await page.hover('.fav-row[data-fav=terminal]');
  await page.click('.fav-row[data-fav=terminal] .fav-minus');
  await page.waitForFunction(() => document.querySelectorAll('.fav-row').length === 2 && !document.querySelector('.shared-drag-ghost'));
  assert.ok((await inCat('workspace')).includes('terminal'));

  // The last page of a category can't be pinned, not from the menu and not by editing the saved list.
  await page.evaluate(() => { localStorage.maximus_nav_pins_v1 = JSON.stringify([...document.querySelectorAll('[data-category=system] a[data-shared-app]')].map((a) => a.dataset.sharedApp)); });
  await page.reload();
  const left = await inCat('system');
  assert.equal(left.length, 1);
  if (!(await page.locator('[data-category=system].expanded').count())) await page.click('[data-category=system] > .shared-category-toggle');
  await page.waitForTimeout(350);
  await page.click(`[data-shared-app="${left[0]}"]`, { button: 'right' });
  assert.equal(await page.isDisabled('.shared-ctx button'), true);
  await page.keyboard.press('Escape');

  // Categories: pin under Favorites, move, drag, and it is still so after a reload.
  await menu('[data-category=files] > .shared-category-toggle', 'Pin under Favorites');
  assert.equal((await cats())[1], 'files');
  const place = (await cats()).indexOf('system');
  await menu('[data-category=system] > .shared-category-toggle', 'Move up');
  assert.equal((await cats()).indexOf('system'), place - 1);
  const from = await page.locator('[data-category=system] > .shared-category-toggle').boundingBox();
  const to = await page.locator('[data-category=workspace] > .shared-category-toggle').boundingBox();
  await page.mouse.move(from.x + 50, from.y + 12); await page.mouse.down();
  for (let i = 1; i <= 15; i += 1) await page.mouse.move(from.x + 50, from.y + 12 + ((to.y - 4 - from.y) * i) / 15);
  await page.mouse.up(); await page.waitForTimeout(300);
  assert.deepEqual((await cats()).slice(0, 4), ['favorites', 'files', 'system', 'workspace']);
  await page.reload();
  assert.deepEqual((await cats()).slice(0, 4), ['favorites', 'files', 'system', 'workspace']);

  // The picker adds and searches.
  await page.evaluate(() => { localStorage.maximus_nav_pins_v1 = '[]'; });
  await page.reload();
  assert.deepEqual(await favs(), [], 'the starting favorites are given only once');
  await page.click('[data-category=favorites] .shared-cat-add');
  await page.fill('.fp input', 'term');
  await page.click('.fp-list .fp-item[data-id=terminal]');
  assert.deepEqual(await favs(), ['terminal']);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.sc-modal', { state: 'detached' });

  // Search
  const box = page.locator('.shared-search input');
  await box.fill('term');
  assert.ok(await page.locator('.shared-skel').count() > 0, 'skeleton first');
  assert.equal(await page.locator('[data-category=favorites]').isVisible(), false);
  await page.waitForSelector('.shared-search-results a');
  assert.equal((await names('.shared-search-results a'))[0], 'Terminal');
  await box.fill('<b>zzz');
  await page.waitForSelector('.shared-search-none');
  assert.equal(await page.locator('.shared-search-none').textContent(), 'Nothing matches "<b>zzz"');
  await box.press('Escape');
  assert.equal(await box.inputValue(), '');
  assert.equal(await page.locator('[data-category=favorites]').isVisible(), true);

  // A phone has the same menus as a computer, and every page in them can be reached.
  const all = await cats();
  await page.setViewportSize({ width: 390, height: 700 });
  await page.reload();
  await page.click('.nav-burger');
  await page.waitForTimeout(400);
  assert.deepEqual(await page.$$eval('.shared-navigation > .shared-nav-category', (els) => els.filter((e) => e.offsetHeight).map((e) => e.dataset.category)), all);
  for (const c of all) if (!(await page.locator(`[data-category=${c}].expanded`).count())) await page.click(`[data-category=${c}] > .shared-category-toggle`);
  await page.waitForTimeout(400);
  for (const row of await page.locator('.shared-nav-category a[data-shared-app]:not([hidden])').all()) {
    await row.scrollIntoViewIfNeeded();
    assert.ok(await row.evaluate((a) => { const r = a.getBoundingClientRect(); return a.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), `out of reach: ${await row.textContent()}`);
  }
  // On a phone the dark cover is behind the panel, never over it.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.addStyleTag({ content: '#nav-overlay{position:fixed;inset:0;z-index:250;display:none}#nav-overlay.visible{display:block}#nav-sidebar{position:fixed;inset:0 auto 0 0;width:260px}' });
  if (await burger.getAttribute('aria-expanded') !== 'true') await burger.evaluate((b) => b.click());
  await page.waitForTimeout(500);
  assert.ok(await page.evaluate(() => document.getElementById('nav-sidebar').contains(document.elementFromPoint(100, 100))), 'the cover lies over the panel');

  console.log('sidebar: ok');
} finally {
  await browser.close();
}
