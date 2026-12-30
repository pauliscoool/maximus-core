// The Files page (client/files.html) in a real headless browser with a fake server. No dashboard needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

// Playwright is not a dependency of the dashboard; borrow the copy already on this machine.
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
const client = new URL('../client/', import.meta.url);
const DIR = '/srv/demo';
const file = (name, isDir = false) => ({ name, path: `${DIR}/${name}`, isDir, size: 10, mtime: 1_700_000_000_000 });
let items = [file('sub', true), file('a.txt'), file('b.txt'), file('"><img src=x onerror=window.pwned=1>.txt')];
let listings = 0, releaseUpload;

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install();
  const serve = async r => {
    const url = new URL(r.request().url()), p = url.pathname;
    if (p === '/api/files') { listings++; return r.fulfill({ json: { path: url.searchParams.get('path') || DIR, items, total: items.length, complete: true } }); }
    if (p === '/api/drives') return r.fulfill({ json: { drives: [] } });
    if (p === '/api/files/mkdir') { items = [file(r.request().postDataJSON().path.split('/').pop(), true), ...items]; return r.fulfill({ json: { ok: true } }); }
    if (p === '/api/files/upload') { await new Promise(done => { releaseUpload = done; }); items = [...items, file('up.txt')]; return r.fulfill({ json: { ok: true } }); }
    if (p.startsWith('/api/')) return r.fulfill({ json: {} });
    const name = p === '/files' ? 'files.html' : p.slice(1);
    try {
      return r.fulfill({ body: await readFile(new URL(name, client)), contentType: name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : name.endsWith('.html') ? 'text/html' : 'application/octet-stream' });
    } catch { return r.fulfill({ status: 404, body: '' }); }
  };
  await page.route('**/*', serve);
  await page.addInitScript(() => {
    window.fades = {};
    addEventListener('animationstart', e => { if (e.animationName === 'tileIn') { const k = e.target.dataset.path; window.fades[k] = (window.fades[k] || 0) + 1; } }, true);
  });
  const settle = () => page.waitForTimeout(700);
  const names = sel => page.$$eval(sel, els => els.map(e => e.textContent));
  const fades = () => page.evaluate(() => Object.values(window.fades));
  const tag = () => page.$$eval('.file-item', els => els.forEach(e => { e.kept = true; }));
  const kept = () => page.$$eval('.file-item', els => els.filter(e => e.kept).length);

  await page.goto(`http://dash.test/files#${encodeURIComponent(DIR)}`);
  await page.waitForSelector('.file-item'); await settle();
  await page.reload(); await page.waitForSelector('.file-item'); await settle(); // cache paint, then the server's answer
  assert.deepEqual(await fades(), [1, 1, 1, 1], `each tile fades exactly once: ${await page.evaluate(() => JSON.stringify(window.fades))}`);
  assert.equal(await page.evaluate(() => window.pwned), undefined, 'file names are text, not markup');

  // 30 minutes on an open tab: re-read once, keep the tiles, fade in only the new one.
  await tag();
  items = [...items, file('new.txt')];
  let before = listings;
  await page.clock.fastForward('29:00'); await settle();
  assert.equal(listings, before, 'not before 30 minutes');
  await page.clock.fastForward('02:00'); await settle();
  assert.equal(listings, before + 1);
  assert.equal(await kept(), 4);
  assert.deepEqual(await fades(), [1, 1, 1, 1, 1]);

  // New folder: a popup under its button, not the middle dialog.
  await tag();
  await page.click('#new-folder-btn'); await settle();
  const [btn, pop] = [await page.locator('#new-folder-btn').boundingBox(), await page.locator('#newfolder-pop').boundingBox()];
  assert.ok(pop.y > btn.y + btn.height && pop.y < 100 && pop.x + pop.width > 900 && pop.x + pop.width <= 1200, `popup at ${JSON.stringify(pop)}`);
  assert.equal(await page.locator('#modal-overlay').isVisible(), false);
  await page.keyboard.type('Reports'); await page.keyboard.press('Enter'); await settle();
  assert.equal(await page.locator('#newfolder-pop').isVisible(), false);
  assert.ok((await names('.file-name')).includes('Reports'));
  assert.equal(await kept(), 5, 'other tiles stay put');
  await page.click('#new-folder-btn'); await page.keyboard.press('Escape');
  assert.equal(await page.locator('#newfolder-pop').isVisible(), false);
  await page.click('#new-folder-btn'); await page.click('#upload-btn');
  assert.equal(await page.locator('#newfolder-pop').isVisible(), false, 'only one popup at a time');
  await page.click('#upload-btn');

  // No auto refresh while an upload runs.
  await page.evaluate(() => { uploadFiles([new File(['x'], 'up.txt')]); });
  before = listings;
  await page.clock.fastForward('45:00'); await settle();
  assert.equal(listings, before, 'waits for the upload');
  releaseUpload(); await settle();
  assert.ok((await names('.file-name')).includes('up.txt'));

  // Grid / list: the highlight slides, and list checkboxes select.
  const slid = () => page.evaluate(() => new DOMMatrix(getComputedStyle(document.getElementById('view-toggle'), '::before').transform).m41);
  assert.equal(await slid(), 0);
  await page.click('#list-view-btn'); await settle();
  assert.equal(await slid(), 31);
  assert.equal(await page.locator('.list-row').count(), items.length);
  await page.click('.list-row .sel-box >> nth=0');
  assert.equal(await page.locator('.list-row.selected').count(), 1, 'checkbox selects the row');
  await page.click('#grid-view-btn'); await settle();
  assert.equal(await slid(), 0);
  assert.equal(await page.locator('.file-item.selected').count(), 1, 'selection follows the view');
  const look = await page.locator('.file-item.selected').evaluate((e) => { const s = getComputedStyle(e); return [s.backgroundColor, s.borderTopColor, s.boxShadow]; });
  assert.ok(!/rgba|\/|transparent/.test(look[0]), `a picked file has a solid colour, not a see-through one: ${look[0]}`);
  assert.deepEqual(look.slice(1), ['rgb(59, 130, 246)', 'none']);

  // A folder: one click selects it, two open it, in both views and by touch.
  const shown = () => page.evaluate(() => decodeURIComponent(location.hash.slice(1)));
  for (const [view, item] of [['#grid-view-btn', '.file-item'], ['#list-view-btn', '.list-row']]) {
    await page.click(view); await settle();
    const folder = page.locator(`${item}[data-path="${DIR}/sub"]`), name = folder.locator('.file-name, .col-name').first();
    await name.click(); await settle();
    assert.equal(await shown(), DIR, `${item}: one click stays here`);
    assert.equal(await page.locator(`${item}.selected`).count(), 1);
    assert.ok(await folder.evaluate((e) => e.classList.contains('selected')));
    await name.dblclick(); await settle();
    assert.equal(await shown(), `${DIR}/sub`, `${item}: a double click opens it`);
    await page.evaluate((d) => navigate(d), DIR); await settle();
  }
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' })).newPage();
  await phone.route('**/*', serve);
  await phone.goto(`http://dash.test/files#${encodeURIComponent(DIR)}`);
  const spot = phone.locator(`[data-path="${DIR}/sub"]:is(.file-item, .list-row)`).first();
  await spot.waitFor(); await phone.waitForTimeout(700);
  await spot.tap(); await phone.waitForTimeout(700);
  assert.equal(await phone.evaluate(() => decodeURIComponent(location.hash.slice(1))), DIR, 'one tap stays here');
  const box = await spot.boundingBox(), at = [box.x + box.width / 2, box.y + box.height / 2];
  // Not spot.tap() twice: its own checks can take longer than a double tap may (about 0.35 s) on a busy computer.
  await Promise.all([phone.touchscreen.tap(...at), phone.touchscreen.tap(...at)]); await phone.waitForTimeout(700);
  assert.equal(await phone.evaluate(() => decodeURIComponent(location.hash.slice(1))), `${DIR}/sub`, 'a double tap opens it');

  assert.deepEqual(errors, []);
  console.log('files page: ok');
} finally {
  await browser.close();
}
