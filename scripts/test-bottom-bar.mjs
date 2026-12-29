// The phone's bottom bar (client/bottom-bar.js) in a real headless browser. No dashboard needed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';

// Playwright is not a dependency of the dashboard; borrow the copy already on this machine.
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
const file = (name) => fs.readFileSync(new URL(`../client/${name}`, import.meta.url), 'utf8');

// Every page with the left panel has the bar.
for (const name of fs.readdirSync(new URL('../client', import.meta.url)).filter((n) => n.endsWith('.html') && n !== 'cursor-agents.html')) {
  const html = file(name);
  assert.equal(html.includes('/bottom-bar.js'), html.includes('/shared-sidebar.js'), name);
  if (html.includes('/bottom-bar.js')) assert.ok(html.indexOf('/bottom-bar.js') < html.indexOf('<body'), `${name}: the bar has to be there before the first paint`);
}

const server = http.createServer((req, res) => {
  const name = req.url.slice(1);
  if (/^bottom-bar\.(js|css)$/.test(name)) return res.setHeader('content-type', name.endsWith('js') ? 'text/javascript' : 'text/css').end(file(name));
  res.setHeader('content-type', 'text/html').end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/bottom-bar.css"><script src="/bottom-bar.js"></script></head>
    <body><h1>${name}</h1><input><p style="height:3000px"></p></body></html>`);
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
const at = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  // What moved, and where the highlight is, seen from the page that was opened.
  await context.addInitScript(() => addEventListener('pagereveal', (e) => {
    window.moved = 'nothing';
    e.viewTransition?.ready.then(() => { window.moved = document.getAnimations().find((a) => a.effect.pseudoElement === '::view-transition-new(root)')?.animationName; }, () => {});
  }));
  const page = await context.newPage();
  const press = async (name, slides) => {
    await page.locator('#bottom-bar a', { hasText: name }).tap();
    await page.waitForURL(`${at}/${name.toLowerCase()}`);
    await page.waitForFunction((want) => window.moved === want, slides, { timeout: 5000 });
    await page.waitForTimeout(500);
    const [pill, link] = await Promise.all(['.bar-pill', '.bar-links .on'].map((s) => page.locator(s).boundingBox()));
    assert.ok(Math.abs(pill.x - link.x) < 2 && Math.abs(pill.width - link.width) < 2, `the highlight is on ${name}`);
    assert.equal(await page.locator('.bar-links .on').textContent(), name);
  };
  await page.goto(`${at}/dashboard`);
  await press('Files', 'page-in'); // to the right
  await press('Terminal', 'page-in-back'); // to the left
  await press('Network', 'page-in');
  await page.goBack();
  await page.waitForURL(`${at}/terminal`);
  await page.waitForTimeout(600);
  assert.equal(await page.locator('.bar-links .on').textContent(), 'Terminal', 'after going back');

  // Leaving in the middle of a swipe, with the page dragged to the right, still slides.
  await page.goto(`${at}/files`);
  await page.evaluate(() => { document.body.style.transform = 'translateX(180px)'; });
  await page.locator('#bottom-bar a', { hasText: 'Terminal' }).evaluate((a) => a.click());
  await page.waitForURL(`${at}/terminal`);
  await page.waitForFunction(() => window.moved === 'page-in-back', null, { timeout: 5000 });
  await page.waitForTimeout(500);

  // Pressing the page you are on goes to its top.
  await page.evaluate(() => scrollTo(0, 900));
  await page.locator('#bottom-bar a.on').tap();
  await page.waitForFunction(() => scrollY === 0);
  assert.equal(page.url(), `${at}/terminal`);

  // The keyboard gets the room, and gives it back.
  await page.setViewportSize({ width: 390, height: 460 });
  await page.waitForFunction(() => document.querySelector('#bottom-bar').getBoundingClientRect().top >= innerHeight);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.waitForFunction(() => document.querySelector('#bottom-bar').getBoundingClientRect().bottom < innerHeight);

  // Less motion: the same pages, nothing slides. On a computer there is no bar.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#bottom-bar a', { hasText: 'Files' }).tap();
  await page.waitForURL(`${at}/files`);
  await page.waitForTimeout(400);
  assert.notEqual(await page.evaluate(() => window.moved), 'page-in');
  await page.setViewportSize({ width: 1200, height: 800 });
  assert.equal(await page.locator('#bottom-bar').isVisible(), false);
  console.log('bottom bar: ok');
} finally {
  await browser.close();
  server.close();
}
