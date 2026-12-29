// The "Update available" banner, phone size: hidden with nothing new, impossible to dismiss, gone after updating.
import assert from 'node:assert/strict';
import { fakeDashboard, ORIGIN } from './fake-dashboard.mjs';

let version = 'one';
let behindBy = 0;
let installed = false;
const { browser, page, errors } = await fakeDashboard((p, req) => {
  if (p === '/api/client-version') return { id: version };
  if (p === '/api/ready') return { ok: true, phase: 'ready' };
  if (p === '/api/terminals') return [];
  if (p === '/api/app-updates') return { behindBy };
  if (p === '/api/app-updates/install') {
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
  assert.deepEqual(errors, []);
  console.log('update banner: ok');
} finally {
  await browser.close();
}
