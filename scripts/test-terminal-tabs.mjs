// Terminal box on the dashboard: pinned tabs, "open on the Terminal page" cover, and copying from full-screen apps.
import assert from 'node:assert/strict';
import { fakeDashboard, ORIGIN } from './fake-dashboard.mjs';

const ids = ['term_a', 'term_b', 'term_c', 'term_d'];
const states = {};
const { browser, page } = await fakeDashboard((p, req) => {
  if (p === '/api/ready') return { ok: true, phase: 'ready' };
  if (p === '/api/terminals') return ids.map((id) => ({ id, label: id, alive: true }));
  if (p === '/api/terminals/ui-state') return { updatedAt: 1 };
  if (p === '/api/terminals/state') return states;
});
const socks = {}, sent = [];
await page.routeWebSocket(/ws\/terminal/, (ws) => {
  const id = /[?]id=([^&]+)/.exec(ws.url())[1];
  socks[id] = ws;
  ws.onMessage((m) => sent.push([id, JSON.parse(m).type]));
  ws.send(JSON.stringify({ type: 'output', data: 'ready\r\n', replay: true }));
});
const osc = (text) => `\x1b]52;c;${Buffer.from(text).toString('base64')}\x07`;
try {
  await page.goto(`${ORIGIN}/dashboard`);
  await page.waitForFunction(() => window.__restoringTerminals === false && activeLocalId !== null);
  const lids = await page.evaluate((want) => want.map((id) => Number(Object.keys(terms).find((l) => terms[l].termId === id))), ids);

  // Pins: at the front, at most three, kept after a reload.
  const order = () => page.evaluate(() => [...document.querySelectorAll('#terminal-tabs .term-tab')].map((t) => terms[t.id.replace('norm-tab-', '')].termId));
  await page.evaluate((l) => { pinTab(l[3]); pinTab(l[1]); }, lids);
  assert.deepEqual((await order()).slice(0, 2), ['term_d', 'term_b']);
  assert.deepEqual(await page.evaluate((l) => [pinTab(l[0]), pinTab(l[2])], lids), [true, false], 'three pins at most');
  await page.evaluate((l) => unpinTab(l[3]), lids);
  assert.deepEqual((await order()).slice(0, 2), ['term_b', 'term_a']);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('dashboard_pinned_tabs'))), ['term_b', 'term_a']);

  // Switching slides, and leaves nothing behind.
  await page.evaluate((l) => { switchTerm(l[1]); switchTerm(l[2]); }, lids);
  assert.ok(await page.locator('#terminal-container [class*=slide-in]').count(), 'the new terminal slides in');
  await page.waitForTimeout(600);
  assert.equal(await page.locator('[class*=slide-]').count(), 0);

  // Copy from a full-screen app: only right after this person used the terminal, never from replayed history.
  await page.evaluate(() => { window.copied = []; navigator.clipboard.writeText = async (t) => { window.copied.push(t); }; });
  const copied = async () => { await page.waitForTimeout(250); return page.evaluate(() => window.copied.splice(0)); };
  const say = (data, replay) => socks.term_c.send(JSON.stringify({ type: 'output', data, replay }));
  say(osc('from somebody else'));
  assert.deepEqual(await copied(), []);
  await page.evaluate((l) => terms[l[2]].renderer.term.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'c' })), lids);
  say(osc('mine ünï'));
  assert.deepEqual(await copied(), ['mine ünï']);
  say(osc('old history'), true);
  assert.deepEqual(await copied(), []);

  // Open on the Terminal page: covered here, sends nothing, and comes back when that page closes it.
  states.term_c = { onPage: true };
  await page.evaluate(() => pollTerminalStates());
  assert.equal(await page.locator('.term-elsewhere:visible').count(), 1);
  assert.match(await page.locator('.term-elsewhere a').getAttribute('href'), /^\/terminal\?id=term_c&/);
  sent.length = 0;
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.waitForTimeout(700);
  assert.deepEqual(sent.filter(([id, type]) => id === 'term_c' && type === 'resize'), []);
  states.term_c = {};
  await page.evaluate(() => pollTerminalStates());
  assert.equal(await page.locator('.term-elsewhere').count(), 0);
  console.log('terminal tabs: ok');
} finally {
  await browser.close();
}
