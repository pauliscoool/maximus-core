// Tab strip arrows (client/tab-scroll.js) in a real headless browser. No dashboard needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Playwright is not a dependency of the dashboard; borrow the copy already on this machine.
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 300 } });
  await page.setContent(`<div style="display:flex"><div id="terminal-tabs" style="display:flex;flex:1;min-width:0;overflow-x:auto">${'<span style="flex:0 0 120px">tab</span>'.repeat(12)}</div></div>`);
  await page.addScriptTag({ path: fileURLToPath(new URL('../client/tab-scroll.js', import.meta.url)) });
  const left = page.locator('.tabscroll-btn.left'), right = page.locator('.tabscroll-btn.right');
  const x = () => page.$eval('#terminal-tabs', (e) => e.scrollLeft);
  await right.waitFor();
  assert.equal(await left.isVisible(), false, 'no left arrow at the start');

  await right.hover();
  await page.waitForTimeout(700);
  assert.equal(await x(), 0, 'does not move before a second');
  await page.waitForTimeout(1300);
  const glided = await x();
  assert.ok(glided > 30 && glided < 150, `glides slowly, moved ${glided}`);
  await page.mouse.move(300, 200);
  await page.waitForTimeout(400);
  const stopped = await x();
  await page.waitForTimeout(400);
  assert.equal(await x(), stopped, 'stops when the pointer leaves');
  assert.equal(await left.isVisible(), true);

  await right.click();
  await page.waitForTimeout(600);
  assert.ok((await x()) > stopped + 200, 'click jumps');
  await page.$eval('#terminal-tabs', (e) => { e.scrollLeft = 99999; });
  await right.waitFor({ state: 'hidden' });
  await page.$eval('#terminal-tabs', (e) => { e.replaceChildren(); });
  await left.waitFor({ state: 'hidden' });
  console.log('tab scroll: ok');
} finally {
  await browser.close();
}
