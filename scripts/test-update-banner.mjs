// The "Update available" banner, phone size: hidden with nothing new, impossible to dismiss, gone after updating.
import assert from 'node:assert/strict';
import { fakeDashboard, ORIGIN } from './fake-dashboard.mjs';

let version = 'one';
let behindBy = 0;
let installed = false;
let fail = false, tried = false;
const { browser, page, errors } = await fakeDashboard((p, req) => {
  if (p === '/api/client-version') return { id: version };
  if (p === '/api/ready') return { ok: true, phase: 'ready' };
  if (p === '/api/terminals') return [];
  if (p === '/api/app-updates' || p === '/api/app-updates/check') {
    if (p.endsWith('check')) behindBy = 2;
    return { behindBy, commit: 'abc1234', checkedAt: Date.now(), nextCheckAt: Date.now() + 3_600_000, hours: 1, choices: [1, 2], updates: [], cooldownMs: 3000 };
  }
  if (p === '/api/app-updates/install') {
    if (fail) { const state = req.method() === 'POST' || tried ? 'failed' : 'idle'; tried = true; return { state, error: 'No space left.' }; }
    if (req.method() === 'POST') { installed = true; behindBy = 0; }
    return { state: installed ? 'done' : 'idle', percent: 100 };
  }
});
try {
  await page.goto(`${ORIGIN}/dashboard`);
  await page.waitForTimeout(4000); // first version check
  const toast = (text) => page.getByText(text).first().waitFor({ timeout: 15000 });
  const banner = page.locator('#maximus-update-banner');
  const go = banner.getByRole('button');
  assert.equal(await banner.count(), 0, 'no banner with nothing new');
  assert.equal(await page.getByText('App update', { exact: true }).count(), 0, 'no update card on the page');

  await page.locator('#app-refresh-btn').tap();
  await toast('Refreshed. You have the latest version.');
  await page.waitForTimeout(4000);

  version = 'two';
  await page.locator('#app-refresh-btn').tap();
  await banner.getByText('Update available').waitFor();
  assert.deepEqual(await go.allTextContents(), ['Update now'], 'the only button updates');
  await page.keyboard.press('Escape');
  await page.mouse.click(200, 300);
  await page.waitForTimeout(12000);
  assert.equal(await go.isVisible(), true, 'still there: no timeout, Escape or tap closes it');
  const b = await banner.boundingBox();
  assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= page.viewportSize().width && b.y + b.height <= page.viewportSize().height, 'fully on screen');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  await page.route('**/dashboard', (route) => route.abort(), { times: 1 });
  await go.tap();
  await banner.getByText('Update not installed').waitFor();
  await go.tap();
  await toast('Update installed. You have the latest version.');
  await page.waitForTimeout(2000);
  assert.equal(await banner.count(), 0, 'gone once updated');

  behindBy = 2; // newer pull requests on GitHub
  await page.goto(`${ORIGIN}/files.html`);
  await banner.getByText('2 newer changes are ready').waitFor();
  await go.tap();
  await page.waitForEvent('load');
  await page.waitForTimeout(2000);
  assert.equal(installed, true);
  assert.equal(await banner.count(), 0);

  // The Updates page: one button at a time, no banner, and progress and failures at the top.
  installed = false;
  await page.goto(`${ORIGIN}/updates.html`);
  const buttons = page.locator('.up-do button:visible');
  await page.waitForTimeout(3000);
  assert.deepEqual(await buttons.allTextContents(), ['Check for updates']);
  await buttons.tap();
  await page.locator('.up-go').waitFor();
  await page.waitForTimeout(4500); // past the wait after a check
  assert.deepEqual(await buttons.allTextContents(), ['Update now'], 'takes the place of Check for updates');
  assert.equal(await banner.count(), 0, 'no banner on the Updates page');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-page.png') });
  fail = true; tried = true;
  await buttons.tap();
  await page.locator('.up-say').getByText('No space left.').waitFor();
  assert.deepEqual(await buttons.allTextContents(), ['Try again']);
  fail = false;
  let release;
  await page.route('**/api/app-updates/install', async (route) => { await new Promise((r) => { release = r; }); await route.fallback(); }, { times: 1 });
  await buttons.tap();
  await page.locator('.up-say progress').waitFor();
  assert.equal(await buttons.count(), 0, 'nothing to press while it updates');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-busy.png') });
  const again = page.waitForEvent('load');
  release();
  await again;
  await page.waitForTimeout(2000);
  assert.deepEqual(await buttons.allTextContents(), ['Check for updates']);
  assert.equal(await banner.count(), 0);
  assert.deepEqual(errors, []);
  console.log('update banner: ok');
} finally {
  await browser.close();
}
