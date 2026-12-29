// The first visit: the look pop-ups, the guided tour (highlight never cut off, card always on screen, at three window
// sizes) and the closing pop-up; and that a dashboard which has seen it stays quiet.
// Run: PLAYWRIGHT_FROM=/path/to/package.json node scripts/test-welcome.mjs
import assert from 'node:assert/strict';
import { fakeDashboard, ORIGIN } from './fake-dashboard.mjs';

await Promise.all([[1440, 900, 8], [1100, 640, 8], [390, 844, 5]].map(async ([width, height, least]) => {
  const where = `${width}x${height}`;
  let settings = { userName: 'Sam', welcome: true };
  const { browser, page, errors } = await fakeDashboard((path, request) => {
    if (path !== '/api/settings') return {};
    if (request.method() === 'POST') settings = { ...settings, ...request.postDataJSON() };
    return settings;
  });
  await page.setViewportSize({ width, height });
  await page.goto(`${ORIGIN}/dashboard?welcome`);

  await page.getByRole('heading', { name: 'Welcome, Sam' }).waitFor();
  assert(!await page.evaluate(() => document.documentElement.classList.contains('wl-wait')), `${where}: the page stayed hidden`);
  await page.click('[data-go=all]');
  await page.getByRole('heading', { name: 'Pick your colors' }).waitFor();
  await page.click('.wl-foot [data-go=next]');
  await page.getByRole('heading', { name: 'Fine-tune it' }).waitFor();
  await page.click('.wl-foot [data-go=next]');
  await page.getByRole('heading', { name: 'Pick your favorites' }).waitFor();
  assert.deepEqual(await page.$$eval('.wl-favs .fp-now .fp-item', (n) => n.map((x) => x.dataset.id)), ['dashboard', 'terminal', 'files']);
  await page.click('.wl-favs .fp-item[data-id=terminal]');
  await page.waitForTimeout(700);
  assert.equal(await page.$('.wl-favs .fp-now .fp-item[data-id=terminal]'), null, `${where}: minus did not remove it`);
  await page.click('.wl-foot [data-go=next]');
  await page.click('[data-go=tour]');
  await page.waitForSelector('.wl-card h2');

  const seen = [];
  for (;;) {
    await page.waitForFunction((last) => document.querySelector('.wl-pop') || (document.querySelector('.wl-card h2') && document.querySelector('.wl-card h2').textContent !== last), seen.at(-1));
    if (await page.$('.wl-pop')) break;
    await page.waitForTimeout(3200); // the pointer's demo opens menus and moves the highlight
    const now = await page.evaluate(() => {
      const box = (s) => { const { left, top, right, bottom } = document.querySelector(s).getBoundingClientRect(); return { left, top, right, bottom }; };
      return { title: document.querySelector('.wl-card h2').textContent, ring: box('.wl-ring'), card: box('.wl-card'), w: innerWidth, h: innerHeight };
    });
    seen.push(now.title);
    for (const [what, b, room] of [['highlight', now.ring, 4], ['card', now.card, 0]]) {
      assert(b.left >= room && b.top >= room && b.right <= now.w - room && b.bottom <= now.h - room, `${where}, "${now.title}": the ${what} is cut off ${JSON.stringify(b)}`);
      assert(b.right - b.left > 20 && b.bottom - b.top > 20, `${where}, "${now.title}": the ${what} has no size`);
    }
    await page.click('.wl-card [data-tour=next]');
  }
  assert(seen.length >= least, `${where}: only ${seen.length} steps: ${seen}`);

  await page.getByRole('heading', { name: 'You are all set' }).waitFor();
  await page.click('[data-go=done]');
  await page.waitForFunction(() => !document.querySelector('.wl'));
  await page.waitForTimeout(200);
  assert.equal(settings.welcome, false, `${where}: it would show again`);
  await page.goto(`${ORIGIN}/dashboard`);
  await page.waitForTimeout(800);
  assert.equal(await page.$('.wl'), null, `${where}: it showed a second time`);
  assert.deepEqual(errors.filter((e) => /welcome|theme/i.test(e)), []);
  await browser.close();
  console.log(`ok ${where}: ${seen.length} steps`);
}));
