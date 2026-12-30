// File Analytics: the page in a real headless browser with a fake server, the plain Node scan against `find`, and the two
// routes on a real dashboard with its own throwaway home. Run: node scripts/test-files-dashboard.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import bcrypt from 'bcrypt';
import { driveLetters, scanFolder, statfsUsage, walk } from '../server/file-scan.js';

// Playwright is not a dependency of the dashboard; borrow the copy already on this machine.
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const client = path.join(app, 'client');
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fdash-test-')));
const home = path.join(temp, 'home'), data = path.join(temp, 'data');

function makeTree() {
  for (const d of ['docs/deep/deeper/deepest', 'node_modules/pkg', '.git', 'empty', 'locked']) fs.mkdirSync(path.join(home, d), { recursive: true });
  for (const f of ['a.txt', 'tab\there.txt', 'docs/b.md', 'docs/deep/c.js', 'docs/deep/deeper/d.js', 'docs/deep/deeper/deepest/e.js', 'node_modules/pkg/x.js', '.git/HEAD', 'locked/secret']) fs.writeFileSync(path.join(home, f), `text of ${f}`);
  fs.symlinkSync(path.join(home, 'docs'), path.join(home, 'docs-link'));
  fs.symlinkSync(path.join(home, 'nowhere'), path.join(home, 'broken-link'));
  fs.chmodSync(path.join(home, 'locked'), 0);
}

async function scans() {
  const sorted = (r) => r.entries.filter((e) => e.path !== home).sort((a, b) => a.path.localeCompare(b.path));
  for (const depth of [1, 2, 4]) {
    const plain = sorted(await scanFolder(home, depth, 'darwin'));
    assert.ok(plain.length, 'the walk found files');
    if (process.platform === 'linux') assert.deepEqual(plain, sorted(await scanFolder(home, depth, 'linux')), `same list as find, depth ${depth}`);
  }
  const names = sorted(await walk(home, 4)).map((e) => `${e.type} ${path.relative(home, e.path)}`);
  assert.ok(names.includes('l docs-link') && !names.some((n) => n.includes('docs-link/')), 'links are listed, not followed');
  assert.ok(!names.some((n) => /node_modules|\.git|secret/.test(n)));
  assert.equal((await walk(home, 4, { maxItems: 0 })).cut, true);
  assert.equal((await walk(home, 4, { maxMs: -1 })).cut, true);
  for (const platform of ['linux', 'win32']) await assert.rejects(scanFolder(path.join(home, 'gone'), 2, platform), { code: 'ENOENT' });
  const use = await statfsUsage(home);
  assert.ok(use.total > 0 && use.used + use.avail <= use.total && use.percent >= 0 && use.percent <= 100);
  assert.equal(await statfsUsage(path.join(home, 'gone')), null);
  if (process.platform !== 'win32') assert.deepEqual(await driveLetters(), []);
}

async function routes() {
  const port = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => ok(p)); }); });
  fs.mkdirSync(data, { recursive: true });
  const db = new Database(path.join(data, 'users.db'));
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT NOT NULL, lastName TEXT, email TEXT UNIQUE NOT NULL COLLATE NOCASE, passwordHash TEXT NOT NULL, createdAt INTEGER NOT NULL DEFAULT (unixepoch()))');
  db.prepare('INSERT INTO users (firstName, email, passwordHash) VALUES (?,?,?)').run('Olive', 'owner@example.com', bcrypt.hashSync('owner-password', 4));
  db.close();
  const server = spawn(process.execPath, ['server/index.js'], { cwd: app, env: { ...process.env, HOME: home, USERPROFILE: home, ALLOWED_ROOTS: home, ASSISTANT_DATA_DIR: data, PORT: String(port), SESSION_COOKIE_SECURE: 'false' } });
  let log = '';
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => { log += d; });
  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; ; i++) { if (await fetch(`${base}/api/ready`).then((r) => r.ok, () => false)) break; assert.ok(i < 200, `it did not start: ${log}`); await new Promise((r) => setTimeout(r, 150)); }
    const login = await fetch(`${base}/auth/login`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@example.com', password: 'owner-password' }) });
    const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const get = async (url) => { const r = await fetch(base + url, { headers: { cookie } }); return { status: r.status, body: await r.json().catch(() => null) }; };
    const scan = (p) => get(`/api/files/scan?path=${encodeURIComponent(p)}`);
    const ok = await scan(home);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.cut, false);
    assert.ok(ok.body.items.some((i) => i.name === 'b.md' && i.size > 0 && i.mtime > 0 && !i.isDir));
    assert.equal((await scan(path.join(home, 'gone'))).status, 404, 'an unplugged drive');
    assert.equal((await scan(path.join(home, 'a.txt'))).status, 404, 'not a folder');
    assert.equal((await scan(temp)).status, 403, 'outside the allowed folders');
    if (process.getuid?.() > 0) assert.equal((await scan(path.join(home, 'locked'))).status, 403, 'unreadable');
    const { drives } = (await get('/api/drives')).body;
    assert.equal(drives[0].path, home);
    assert.ok(!drives[0].blocked && drives[0].usage.total > 0);
  } finally { server.kill(); }
}

// ── The page ────────────────────────────────────────────────────────────────
const ROOT = '/srv/demo', TB = 1024 ** 4, now = Date.now();
const LONG = 'A_very_long_recording_name_without_any_spaces_that_goes_on_and_on_and_on_and_on_2025-11-03_final_FINAL_v2';
const HOSTILE = '"><img src=x onerror=window.pwned=1>.txt';
const file = (name, size = 1000, dir = ROOT, age = 3600) => ({ name, path: `${dir}/${name}`, isDir: false, size, mtime: now - age * 1000 });
const dir = (name) => ({ name, path: `${ROOT}/${name}`, isDir: true, size: 4096, mtime: now });
const EXTS = 'mp4 mkv jpg png mp3 flac pdf docx txt md json js ts py css zip 7z iso deb log bak db bin dat tmp srt nfo psd blend apk exe averyveryverylongextensionname'.split(' ');
const ITEMS = [
  dir('videos'), dir(LONG), file(HOSTILE, 20, ROOT, 10), file(`${LONG}.mp4`, 2.4 * TB, `${ROOT}/${LONG}`, 5), file('<b>bold</b>.mp4', 9e9, `${ROOT}/videos`),
  file('.bashrc', 12), file('disk.iso', 1.1 * TB), ...Array.from({ length: 130 }, (_, i) => file(`f${i}.${EXTS[i % EXTS.length]}`, (i + 1) * 3e6, i % 3 ? `${ROOT}/videos` : ROOT, 100 + i * 5000)),
];
const answer = (items = ITEMS, root = ROOT, cut = false) => ({ json: { root, items, cut } });
const DRIVES = [
  { label: 'System (Linux)', path: ROOT, system: true, usage: { total: 2 * TB, used: 1.2 * TB } },
  { label: 'Media', path: '/media/demo/Media', usage: { total: 8 * TB, used: 7 * TB } },
  { label: 'An external backup drive with a really long name that will not fit anywhere', path: '/media/demo/long', usage: null, readonly: true },
  { label: 'vault', path: '/mnt/vault', blocked: true, usage: null },
];
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

const browser = await chromium.launch();
async function open({ width = 1440, height = 900, drives = DRIVES, scan = () => answer(), saved, lang, motion = 'reduce' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: motion });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const t = { context, page, asked: [], errors: [], drives, scan };
  page.on('pageerror', (e) => t.errors.push(e.message));
  if (saved) await context.addInitScript((v) => { if (!sessionStorage.seeded) { sessionStorage.seeded = '1'; localStorage.setItem('maximus_fdash_drive', v); } }, saved);
  await context.route('**/*', async (r) => {
    const url = new URL(r.request().url()), p = url.pathname;
    if (p === '/api/drives') return r.fulfill(t.drives ? { json: { drives: t.drives } } : { status: 500, json: {} });
    if (p === '/api/files/scan') {
      t.asked.push(url.searchParams.get('path'));
      return r.fulfill(await t.scan(url.searchParams.get('path'))).catch(() => {}); // the page may have given up on it
    }
    if (p.startsWith('/api/')) return r.fulfill({ json: {} });
    if (p === '/files') return r.fulfill({ contentType: 'text/html', body: 'files' });
    const at = path.join(client, p === '/files-dashboard' ? '/files-dashboard.html' : p);
    if (!fs.existsSync(at) || !fs.statSync(at).isFile()) return r.fulfill({ status: 404, body: '' });
    let body = fs.readFileSync(at);
    if (lang && p === '/files-dashboard') {
      body = String(body).replace('<head>', `<head><script>window.MAXIMUS_WORDS=${fs.readFileSync(path.join(client, `lang/${lang}.json`), 'utf8')}</script><script src="/i18n.js" data-lang="${lang}"></script>`);
    }
    return r.fulfill({ body, contentType: TYPE[path.extname(at)] || 'application/octet-stream' });
  });
  await page.goto('http://dash.test/files-dashboard');
  t.text = (s) => page.locator(s).textContent();
  t.ready = () => page.waitForFunction(() => !document.getElementById('main-area').hasAttribute('aria-busy') && document.getElementById('last-updated').textContent !== '');
  t.settled = () => page.waitForFunction(() => !document.getElementById('main-area').hasAttribute('aria-busy') && !document.querySelector('.skel, .ghost'));
  t.close = async () => { assert.deepEqual(t.errors, []); await context.close(); };
  return t;
}

/** Everything that sticks out of its box or of the window. Ellipsis is meant; the "Show" row scrolls. */
const spills = (page) => page.evaluate(() => [...document.querySelectorAll('#content *, #drive-menu.open, #drive-menu.open *')].flatMap((e) => {
  const r = e.getBoundingClientRect(), s = getComputedStyle(e);
  if (!r.width || !e.checkVisibility({ visibilityProperty: true })) return [];
  const what = `${e.tagName}#${e.id}.${e.getAttribute('class')} "${e.textContent.trim().slice(0, 40)}"`;
  const scrolls = e.closest('#types');
  if (!scrolls && (r.right > innerWidth + 1 || r.left < -1)) return [`past the window: ${what}`];
  if (e.id === 'types' || e.closest('svg') || s.textOverflow === 'ellipsis' || s.display === 'inline' || !e.textContent.trim()) return [];
  return e.scrollWidth > e.clientWidth + 1 ? [`wider than its box (${e.scrollWidth}/${e.clientWidth}): ${what}`] : [];
}));

const pillOnPressed = (page) => page.waitForFunction(() => {
  const a = document.getElementById('pill').getBoundingClientRect(), b = document.querySelector('#types [aria-pressed=true]').getBoundingClientRect();
  return Math.abs(a.left - b.left) <= 1 && Math.abs(a.width - b.width) <= 1;
});

async function layout(width, lang) {
  const t = await open({ width, lang });
  await t.settled();
  assert.deepEqual(await spills(t.page), [], `${width}px ${lang || 'en'}`);
  for (const key of ['exts', 'folders', 'large', 'recent']) { const b = t.page.locator(`[data-more="${key}"]`); if (await b.isVisible()) await b.click(); }
  assert.deepEqual(await spills(t.page), [], `${width}px ${lang || 'en'}, everything shown`);
  await t.page.click('#drive-btn');
  await t.page.waitForSelector('#drive-menu.open');
  assert.deepEqual(await spills(t.page), [], `${width}px ${lang || 'en'}, the menu`);
  const box = await t.page.locator('#drive-menu').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 900, `the menu is inside the window: ${JSON.stringify(box)}`);
  if (lang) assert.doesNotMatch(await t.text('#types button >> nth=0'), /All Files/, 'translated');
  await t.close();
}

async function filtersAndRows() {
  const t = await open();
  const { page } = t;
  await t.settled();
  assert.equal(await t.text('#stat-files'), '135');
  assert.equal(await t.text('#stat-dirs'), '2');
  assert.equal(await t.text('#stat-largest'), '2.40 TB');
  assert.equal(await page.evaluate(() => window.pwned), undefined, 'file names are text, not markup');
  assert.equal(await page.locator('#content img[src=x], #content .r-name b').count(), 0);
  assert.equal(await t.text('#recent .r-name >> nth=0'), `${LONG}.mp4`);
  assert.equal(await page.locator('#recent .r-name >> nth=0').getAttribute('title'), `${ROOT}/${LONG}/${LONG}.mp4`, 'the full name on hover');
  assert.equal(await page.locator(`#recent .r-name:text-is('${HOSTILE}')`).count(), 1);
  const href = await page.locator('#recent a.row >> nth=0').getAttribute('href'), folder = encodeURIComponent(`${ROOT}/${LONG}`);
  assert.equal(href, `/files?path=${folder}`);
  assert.equal(await page.locator('#large a.row').count(), 8);
  await page.click('[data-more=large]');
  assert.equal(await page.locator('#large a.row').count(), 100);
  assert.equal(await page.locator('#exts .row').count(), 12);
  await page.click('[data-more=exts]');
  assert.equal(await page.locator('#exts .row').count(), EXTS.length, '.bashrc has no extension');

  for (const type of ['video', 'image', 'audio', 'doc', 'code', 'archive', 'all']) {
    await page.click(`#types [data-type=${type}]`);
    await pillOnPressed(page);
    assert.equal(await page.locator('#types [aria-pressed=true]').getAttribute('data-type'), type);
    assert.equal(await page.locator('#types button i.ph').count(), 7);
  }
  // A row that stays is the same element, so it morphs instead of being swapped.
  await page.evaluate(() => { document.querySelector('#legend [data-key=video]').kept = true; document.querySelector('#exts [data-key=mp4]').kept = true; });
  await page.click('#types [data-type=video]');
  assert.deepEqual(await page.evaluate(() => [document.querySelector('#legend [data-key=video]').kept, document.querySelector('#exts [data-key=mp4]').kept]), [true, true]);
  assert.equal(await t.text('#donut-lbl'), 'Video');
  await page.click('#types [data-type=all]');
  await page.click('#exts [data-key=iso]');
  assert.equal(await t.text('#only-name'), 'Only .iso');
  assert.deepEqual([...new Set((await page.locator('#large .r-name, #recent .r-name').allTextContents()).map((n) => n.split('.').pop()))], ['iso']);
  await page.click('#only');
  assert.equal(await page.locator('#only-bar').isVisible(), false);

  for (const width of [390, 768, 1024]) { await page.setViewportSize({ width, height: 900 }); await pillOnPressed(page); }
  await page.setViewportSize({ width: 390, height: 800 });
  await page.click('#types [data-type=archive]');
  await page.waitForFunction(() => { const s = document.getElementById('types'), b = s.querySelector('[aria-pressed=true]'); return b.offsetLeft + b.offsetWidth <= s.scrollLeft + s.clientWidth + 1; });
  await pillOnPressed(page);
  await t.close();
}

async function location() {
  const t = await open();
  const { page } = t;
  await t.settled();
  assert.deepEqual(t.asked, [ROOT], 'starts at the first location, not at "/"');
  assert.equal(await t.text('#drive-name'), 'System (Linux)');
  const focused = () => page.evaluate(() => document.activeElement.dataset.path || document.activeElement.id);
  // Mouse
  await page.click('#drive-btn');
  assert.equal(await page.getAttribute('#drive-btn', 'aria-expanded'), 'true');
  assert.equal(await page.locator('#drive-menu [role=option]').count(), 4);
  assert.equal(await page.locator('#drive-menu [aria-selected=true]').getAttribute('data-path'), ROOT);
  await page.locator('[data-path="/mnt/vault"]').click({ force: true });
  assert.equal(t.asked.length, 1, 'a blocked one can not be chosen');
  await page.click('[data-path="/media/demo/Media"]');
  await t.settled();
  assert.equal(t.asked.at(-1), '/media/demo/Media');
  assert.equal(await t.text('#drive-name'), 'Media');
  assert.equal(await page.getAttribute('#drive-btn', 'aria-expanded'), 'false');
  await page.click('#drive-btn'); await page.mouse.click(1000, 600);
  assert.equal(await page.getAttribute('#drive-btn', 'aria-expanded'), 'false', 'a press outside closes it');
  // Keyboard
  await page.focus('#drive-btn'); await page.keyboard.press('ArrowDown');
  assert.equal(await focused(), '/media/demo/Media');
  await page.keyboard.press('ArrowDown'); assert.equal(await focused(), '/media/demo/long');
  await page.keyboard.press('ArrowDown'); assert.equal(await focused(), ROOT, 'wraps, skipping the blocked one');
  await page.keyboard.press('End'); assert.equal(await focused(), '/media/demo/long');
  await page.keyboard.press('m'); assert.equal(await focused(), '/media/demo/Media', 'type a letter');
  await page.keyboard.press('Escape');
  assert.equal(await focused(), 'drive-btn');
  assert.equal(await page.locator('#drive-menu.open').count(), 0);
  await page.keyboard.press('Enter'); await page.keyboard.press('Home'); await page.keyboard.press('Enter');
  await t.settled();
  assert.equal(t.asked.at(-1), ROOT);
  // The last choice is remembered.
  await page.click('#drive-btn'); await page.click('[data-path="/media/demo/long"]'); await t.settled();
  await page.reload(); await t.settled();
  assert.equal(t.asked.at(-1), '/media/demo/long');
  assert.equal(await page.locator('#note').isVisible(), false);
  await t.close();
}

async function slowAnswer() {
  let release;
  const held = new Promise((done) => { release = done; });
  const t = await open({ scan: async (p) => {
    if (p === ROOT) { await held; return answer([file('old.txt')]); }
    return answer([file('new.txt', 5, p)], p);
  } });
  await t.page.waitForSelector('#drive-name:not(:empty)');
  await t.page.click('#drive-btn'); await t.page.click('[data-path="/media/demo/Media"]');
  await t.settled();
  release();
  await t.page.waitForTimeout(300); // nothing to wait for: the old answer must do nothing
  assert.deepEqual(await t.page.locator('#recent .r-name').allTextContents(), ['new.txt']);
  assert.equal(await t.text('#stat-files'), '1');
  await t.close();
}

async function states() {
  let reply = { status: 404, json: {} };
  const t = await open({ saved: '/media/demo/unplugged', scan: () => reply });
  const { page } = t;
  const title = async (s) => { await page.waitForFunction((x) => !document.getElementById('state').hidden && document.getElementById('state-title').textContent === x, s); assert.equal(await page.locator('#sections').isVisible(), false); };
  await title('Not connected');
  assert.deepEqual(t.asked, [ROOT]);
  for (const [status, name] of [[403, 'No access'], [500, 'Could not read this location']]) { reply = { status, json: {} }; await page.click('#retry-btn'); await title(name); }
  reply = answer([]); await page.click('#retry-btn'); await title('Nothing here yet');
  await page.click('#other-btn'); await page.waitForSelector('#drive-menu.open');
  await page.keyboard.press('Escape');
  reply = answer([file('a.txt')], ROOT, true); await page.click('#retry-btn'); await t.settled();
  assert.match(await t.text('#note'), /only part of it/);
  reply = answer([file('a.txt'), file('b.txt')]);
  await page.evaluate(() => { document.querySelector('#recent .row').kept = true; });
  await page.click('#refresh-btn');
  await page.waitForFunction(() => document.getElementById('stat-files').textContent === '2');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#recent .row')].filter((r) => r.kept).length), 1, 'refresh keeps what is there');
  assert.equal(await page.locator('#note').isVisible(), false);
  await t.close();

  const gone = await open({ saved: '/media/demo/unplugged' });
  await gone.settled();
  assert.match(await gone.text('#note'), /not available/);
  await gone.close();

  const none = await open({ drives: [] });
  await none.page.waitForFunction(() => document.getElementById('state-title').textContent === 'Nothing is shared with you');
  assert.deepEqual(none.asked, []);
  await none.close();

  const one = await open({ drives: DRIVES.slice(0, 1) });
  await one.settled();
  await one.page.click('#drive-btn');
  assert.equal(await one.page.locator('#drive-menu [role=option]').count(), 1);
  await one.close();

  const broken = await open({ drives: null }); // the list fails: the server still picks a folder
  await broken.settled();
  assert.deepEqual(broken.asked, ['']);
  await broken.page.click('#drive-btn');
  assert.match(await broken.text('#drive-menu'), /could not be read/);
  await broken.close();
}

async function movingAndStill() {
  const t = await open({ motion: 'no-preference' });
  await t.page.waitForFunction(() => document.getElementById('stat-files').textContent === '135'); // counts up to it
  await t.page.click('#types [data-type=code]');
  await pillOnPressed(t.page);
  await t.page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  await t.close();
  const still = await open();
  await still.settled();
  await still.page.click('#types [data-type=code]');
  assert.equal(await still.page.evaluate(() => document.getAnimations().length), 0, 'reduced motion: nothing moves');
  await still.close();

  const pending = await open({ scan: () => new Promise(() => {}) }); // skeletons of the final layout
  await pending.page.waitForSelector('#large .ghost');
  assert.equal(await pending.page.locator('#large .ghost').count(), 8);
  assert.deepEqual(await spills(pending.page), []);
  await pending.context.close();
}

try {
  makeTree();
  await Promise.all([
    scans().then(() => console.log('scan without find: ok')),
    fs.existsSync(path.join(app, 'server/users.js')) && routes().then(() => console.log('routes: ok')), // starts a real copy: only where nothing else starts with it
    ...[1440, 1024, 768, 390].map((w) => layout(w)),
    ...(fs.existsSync(path.join(client, 'lang')) ? ['es', 'ru', 'tl', 'uk'] : []).map((l) => layout(390, l)),
    filtersAndRows().then(() => console.log('show and rows: ok')),
    location().then(() => console.log('location menu: ok')),
    slowAnswer().then(() => console.log('slow old answer: ok')),
    states().then(() => console.log('states: ok')),
    movingAndStill().then(() => console.log('motion: ok')),
  ]);
  console.log('files dashboard: ok');
} finally {
  await browser.close();
  try { fs.chmodSync(path.join(home, 'locked'), 0o700); } catch {}
  fs.rmSync(temp, { recursive: true, force: true });
}
