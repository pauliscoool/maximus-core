// Search from anywhere (Ctrl+K): the server's file and chat search with real files, then the popup in a headless
// browser with a fake server. Needs PLAYWRIGHT_FROM. Pictures: SHOTS=<folder>.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = mkdtempSync(path.join(os.tmpdir(), 'search-test-'));
process.env.ASSISTANT_DATA_DIR = path.join(home, 'data');
mkdirSync(process.env.ASSISTANT_DATA_DIR);
const put = (p) => { mkdirSync(path.dirname(path.join(home, p)), { recursive: true }); writeFileSync(path.join(home, p), ''); };
['Reports/2026/Summer Report.pdf', 'my report.txt', 'node_modules/report.js', '.secret/report.txt', 'shared/ok/report-b.txt'].forEach(put);
symlinkSync(home, path.join(home, 'shared/loop'));

const { findFiles } = await import('../server/search.js');
const names = async (words, options) => (await findFiles(home, words, options)).items.map((f) => f.name).sort();
assert.deepEqual(await names(['report']), ['Reports', 'Summer Report.pdf', 'my report.txt', 'report-b.txt'], 'no hidden folders, no packages, no loop');
assert.deepEqual(await names(['report', 'summer']), ['Summer Report.pdf'], 'every word counts');
assert.equal((await findFiles(home, ['report'])).items[0].name, 'Reports', 'names that start with it come first');
assert.deepEqual(await names(['report'], { shown: (p) => p.includes('/shared') }), ['report-b.txt'], 'only what this person may see');
assert.equal((await findFiles(home, ['report'], { limit: 1 })).all, false, 'says when there is more');
assert.deepEqual((await findFiles(home, ['report'], { stopped: () => true })).items, [], 'stops when nobody waits');

const db = await import('../server/chatdb.js');
const people = existsSync(path.join(import.meta.dirname, '../server/users.js')); // chats have an owner
const mine = db.createConversation('Garden plans', 1), other = people && db.createConversation('Garden of somebody else', 2);
db.appendMessage(mine, 'user', `${'x'.repeat(200)} plant 100% tulips in spring`);
if (people) db.appendMessage(other, 'user', 'tulips too');
assert.deepEqual(db.searchChats(['garden'], 1).map((c) => c.id), [mine], 'only your own chats');
assert.match(db.searchChats(['tulips'], 1)[0].text, /^….*tulips in spring$/);
assert.equal(db.searchChats(['100%'], 1).length, 1);
assert.equal(db.searchChats(['1%0'], 1).length, 0, 'signs are letters, not wildcards');
assert.deepEqual(db.searchChats([], 1), []);

// ── The popup ──
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || `${os.homedir()}/schoolwork-agent/`)('playwright');
const CLIENT = process.env.CLIENT_DIR || path.join(import.meta.dirname, '..', 'client'), SHOTS = process.env.SHOTS;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const OWNER = { id: 1, name: 'Alex Owner', owner: true, picture: null, color: '#2563eb', icon: null };
const EVIL = '<img src=x onerror=window.pwned=1> report.txt';
const DRIVE = '/srv/demo';
const { themeHtml } = await import('../server/theme-css.js').catch(() => ({}));
const browser = await chromium.launch(), errors = [];

async function open(page, { me = OWNER, slow = 0, size = { width: 1280, height: 860 }, calls = [], api = {} } = {}) {
  const context = await browser.newContext({ viewport: size, serviceWorkers: 'block' });
  await context.addInitScript(() => { localStorage.maximus_nav_collapsed = '1'; });
  await context.routeWebSocket(/.*/, () => {});
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url()), p = url.pathname;
    calls.push(p + url.search);
    if (api[p]) return route.fulfill({ json: api[p] });
    if (p === '/api/me') return route.fulfill({ json: me });
    if (p === '/api/drives') return route.fulfill({ json: { drives: [{ label: 'System', path: DRIVE }, { label: 'Photos', path: '/media/photos' }] } });
    if (p === '/api/docker') return route.fulfill({ json: [{ id: 'c1', name: 'report-db', status: 'Up 2 days', image: 'postgres', running: true }] });
    if (p === '/api/terminals') return route.fulfill({ json: [{ id: 't1', label: 'Report builder' }] });
    if (p === '/api/conversations') return route.fulfill({ json: [] });
    if (p === '/api/search/chats') return route.fulfill({ json: { items: url.searchParams.get('q').includes('rep') ? [{ id: 'abc', title: 'Weekly numbers', text: '…write the report for June' }] : [] } });
    if (p === '/api/search/files') {
      if (slow) await new Promise((done) => setTimeout(done, slow));
      const q = url.searchParams.get('q'), main = url.searchParams.get('root') === DRIVE;
      return route.fulfill({ json: { items: q.includes('rep') ? (main ? [{ name: 'Reports', path: `${DRIVE}/Reports`, isDir: true }, { name: EVIL, path: `${DRIVE}/${EVIL}`, isDir: false }] : [{ name: 'report.mp4', path: '/media/photos/report.mp4', isDir: false }]) : [], all: true } }).catch(() => {});
    }
    const file = path.join(CLIENT, p === '/chat' || p === '/' ? 'index.html' : path.extname(p) ? p : `${p}.html`);
    if (p.startsWith('/api/') || !existsSync(file)) return route.fulfill({ status: 404, body: '' });
    const body = readFileSync(file);
    return route.fulfill({ contentType: TYPES[path.extname(file)], body: path.extname(file) === '.html' && themeHtml ? themeHtml(String(body)) : body });
  });
  const tab = await context.newPage();
  tab.setDefaultTimeout(6000);
  tab.on('pageerror', (e) => { if (/\/(search|shared-sidebar|dashboard-settings)\.js|\/dashboard:/.test(e.stack || '')) errors.push(`${page}: ${e.stack}`); }); // pages miss answers here, that is the fake server
  await tab.goto(`http://dash.test${page}`);
  await tab.waitForFunction(() => document.querySelector('.shared-navigation'), null, { polling: 50 });
  return tab;
}
const ready = (tab) => tab.waitForSelector('#cmd-overlay', { state: 'attached' });
const shown = (tab) => tab.evaluate(() => document.getElementById('cmd-overlay')?.classList.contains('open') || false);
const rows = (tab) => tab.$$eval('.cmd-item-name', (els) => els.map((e) => e.textContent));
const picked = (tab) => tab.locator('.cmd-item[aria-selected=true] .cmd-item-name').innerText();
const shot = (tab, name) => SHOTS && tab.waitForTimeout(700).then(() => tab.screenshot({ path: path.join(SHOTS, `${name}.png`) }));
const type = async (tab, text, wait) => { await tab.fill('#cmd-input', text); if (wait) await tab.locator('.cmd-item-name', { hasText: wait }).first().waitFor(); };

/** Opens on a page, sits in the middle, goes away again and gives the focus back. */
async function everywhere(page) {
  const tab = await open(page);
  await ready(tab);
  await tab.evaluate(() => { const b = document.body.appendChild(document.createElement('button')); b.id = 'mine'; b.focus(); });
  await tab.keyboard.press('Control+k');
  assert.equal(await tab.evaluate(() => document.activeElement.id), 'cmd-input', `${page}: ready to type`);
  await tab.waitForTimeout(500);
  const at = await tab.locator('#cmd-box').boundingBox();
  assert.ok(Math.abs(at.x + at.width / 2 - 640) < 2 && at.y > 80, `${page}: in the middle ${JSON.stringify(at)}`);
  assert.ok(await tab.evaluate(() => document.elementFromPoint(640, 170).closest('#cmd-box')), `${page}: on top of everything`);
  const look = await tab.evaluate(() => { const i = getComputedStyle(document.getElementById('cmd-input')), n = getComputedStyle(document.querySelector('.cmd-item')); return [i.fontSize, i.borderTopWidth, i.paddingLeft, i.width > '0', n.fontSize, n.display].join(); });
  await tab.keyboard.press('Control+k');
  assert.equal(await shown(tab), false, `${page}: the same keys close it`);
  assert.equal(await tab.evaluate(() => document.activeElement.id), 'mine', `${page}: back where you were`);
  await tab.context().close();
  return look;
}

async function finding() {
  const calls = [], tab = await open('/network', { calls });
  await ready(tab);
  await tab.keyboard.press('Control+k');
  assert.deepEqual((await rows(tab)).slice(0, 3), ['Dashboard', 'Terminal', 'Files'], 'favorites first');
  await shot(tab, 'search-empty');
  await type(tab, 'rep', EVIL);
  await tab.locator('.cmd-item-name', { hasText: 'report.mp4' }).waitFor();
  const all = await rows(tab);
  for (const name of ['Report builder', 'report-db', 'Reports', EVIL, 'report.mp4', 'Weekly numbers']) assert.ok(all.includes(name), `${name} in ${all}`);
  assert.equal(await tab.evaluate(() => window.pwned), undefined, 'names are text');
  assert.equal(all.at(-1), 'rep', 'asking the AI is last');
  await shot(tab, 'search-report');
  assert.equal(await tab.locator('.cmd-item', { hasText: 'report.mp4' }).getAttribute('href'), `/files?open=${encodeURIComponent('/media/photos/report.mp4')}`);
  // The highlight is exactly on the chosen row, by keys and by mouse.
  const onIt = () => tab.waitForFunction(() => { const a = document.getElementById('cmd-pick').getBoundingClientRect(), b = document.querySelector('.cmd-item[aria-selected=true]').getBoundingClientRect(); return Math.abs(a.top - b.top) < 1 && Math.abs(a.height - b.height) < 1; });
  await tab.keyboard.press('ArrowDown'); await onIt();
  await tab.keyboard.press('ArrowUp'); await tab.keyboard.press('ArrowUp'); await onIt();
  assert.equal(await picked(tab), 'rep', 'up from the first goes to the last');
  await tab.locator('.cmd-item', { hasText: 'report-db' }).hover(); await onIt();
  assert.equal(await picked(tab), 'report-db');
  await type(tab, 'chat text size', 'Chat text size');
  assert.equal(await picked(tab), 'Chat text size');
  await tab.keyboard.press('Enter');
  await tab.waitForURL('**/settings#fontSize');
  await tab.waitForFunction(() => { const r = document.getElementById('fontSize')?.getBoundingClientRect(); return r?.height && r.top > 0 && r.bottom < innerHeight; }); // the right tab, scrolled to it
  await ready(tab);
  await tab.keyboard.press('Control+k');
  assert.equal((await rows(tab))[0], 'Chat text size', 'remembers what you opened');
  await type(tab, 'qqqq'); await tab.locator('.cmd-none').waitFor();
  await shot(tab, 'search-nothing');
  await tab.keyboard.press('Escape');
  assert.equal(await shown(tab), false);
  await tab.context().close();
}

/** Typing on: late answers to an old question never show, one question at a time. */
async function late() {
  const calls = [], tab = await open('/logs', { slow: 500, calls });
  await ready(tab);
  await tab.keyboard.press('Control+k');
  await type(tab, 'rep'); await tab.waitForTimeout(300);
  await type(tab, 'net', 'Network'); await tab.waitForTimeout(1200);
  assert.ok(!(await rows(tab)).some((n) => /report/i.test(n)), `old answers: ${await rows(tab)}`);
  assert.equal(await tab.locator('.cmd-lens.busy').count(), 0, 'stops turning');
  await tab.context().close();
}

/** Somebody who may only chat: no other pages, settings, files or commands, and nothing is asked that is refused. */
async function member() {
  const calls = [], tab = await open('/chat', { calls, me: { ...OWNER, id: 2, owner: false, access: { chat: true } } });
  await ready(tab);
  await tab.waitForFunction(() => document.documentElement.dataset.lacks?.includes('owner'));
  calls.length = 0;
  await tab.keyboard.press('Control+k');
  await type(tab, 'rep', 'Weekly numbers');
  assert.deepEqual(await rows(tab), ['Weekly numbers', 'rep']);
  await type(tab, 'your name'); await tab.waitForTimeout(400);
  assert.ok(!(await rows(tab)).includes('Your name'));
  assert.deepEqual(calls.filter((c) => /docker|terminals|drives|search\/files/.test(c)), []);
  await tab.context().close();
}

async function commands() {
  const tab = await open('/dashboard', { api: { '/api/metrics': { hostname: 'test', cpu: {}, processes: [] } } });
  await ready(tab);
  await tab.click('#cmd-bar-btn');
  await type(tab, 'df', 'Disk usage');
  assert.equal(await picked(tab), 'Disk usage');
  await type(tab, 'zzz own command', 'zzz own command'); await tab.locator('.cmd-none').waitFor();
  assert.equal(await tab.locator('.cmd-item[aria-selected=true]').count(), 0, 'your own command is never chosen by itself');
  await tab.keyboard.press('Enter');
  assert.equal(await shown(tab), true);
  await tab.context().close();
}

async function phone() {
  const tab = await open('/dashboard', { size: { width: 390, height: 800 } });
  await ready(tab);
  await tab.click('#cmd-bar-btn');
  await type(tab, 'rep', 'report.mp4');
  const wide = await tab.evaluate(() => { const b = document.getElementById('cmd-box').getBoundingClientRect(); return { left: b.left, right: innerWidth - b.right, spill: [...document.querySelectorAll('.cmd-item')].some((n) => n.getBoundingClientRect().right > b.right) }; });
  assert.ok(wide.left >= 8 && wide.right >= 8 && !wide.spill, JSON.stringify(wide));
  await shot(tab, 'search-phone');
  await tab.click('.cmd-shut');
  assert.equal(await shown(tab), false);
  await tab.context().close();
}

/** Links other pages use: a file opens with its folder behind it, a question waits in the chat box. */
async function links() {
  const calls = [], tab = await open(`/files?open=${encodeURIComponent('/srv/demo/a b.png')}`, { calls, api: { '/api/files': { path: '/srv/demo', items: [], total: 0, complete: true } } });
  await tab.waitForFunction(() => getComputedStyle(document.getElementById('player-overlay')).display !== 'none');
  assert.ok(calls.some((c) => c.startsWith('/api/files?') && new URLSearchParams(c.split('?')[1]).get('path') === '/srv/demo'), 'its folder is open');
  assert.equal(new URL(tab.url()).search, '', 'a refresh does not open it again');
  await tab.context().close();
  const chat = await open('/chat?ask=how%20big%3F', { api: { '/api/conversations': [{ id: 'abc', title: 'One' }], '/api/conversations/abc': { id: 'abc', messages: [] } } });
  await chat.waitForFunction(() => document.getElementById('input').value === 'how big?');
  await chat.context().close();
}

try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const pages = ['/dashboard', '/chat', '/files-dashboard', '/files', '/network', '/logs', '/settings', '/users', '/optimize', '/startup', '/projects', '/tailscale', '/updates', ...(process.env.MORE_PAGES?.split(',') || [])].filter((p) => p === '/chat' || existsSync(path.join(CLIENT, `${p}.html`)));
  const looks = {}, failed = [];
  const special = async (page) => { const tab = await open(page); await tab.waitForTimeout(500); await tab.keyboard.press('Control+k'); assert.equal(await tab.locator('#cmd-overlay').count(), 0, `${page}: the keys belong to its screen`); await tab.context().close(); };
  const jobs = [finding, late, ...(people ? [member] : []), commands, phone, links, ...['/terminal', '/server-desktop'].filter((p) => existsSync(path.join(CLIENT, `${p}.html`))).map((p) => () => special(p)), ...pages.map((p) => async () => { looks[p] = await everywhere(p); })];
  await Promise.all([1, 2, 3, 4].map(async () => { for (let job; (job = jobs.shift());) await job().catch((e) => failed.push(`${job.name}: ${e.message.split('\n').slice(0, 6).join(' ')}`)); }));
  assert.deepEqual(failed, []);
  assert.equal(new Set(Object.values(looks)).size, 1, `the same look on every page: ${JSON.stringify(looks, null, 1)}`);
  assert.deepEqual([...new Set(errors)], []);
  console.log(`search: ok (${pages.length} pages)`);
} finally {
  await browser.close();
  rmSync(home, { recursive: true, force: true });
}
