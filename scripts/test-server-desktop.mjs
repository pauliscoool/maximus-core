// Server Desktop: starts a dashboard with its own empty data folder and a stand-in for the streaming program, with two made-up
// screens. Checks the setup, who gets in, the settings, stopping and removal, and the page on a computer and a phone.
// Run: PLAYWRIGHT_FROM=<package.json next to playwright> node scripts/test-server-desktop.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import bcrypt from 'bcrypt';
import Database from 'better-sqlite3';
import WebSocket from 'ws';

if (process.platform !== 'linux') { console.log('Server Desktop is only for Linux: nothing to check here.'); process.exit(0); }
const { chromium, devices } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-test-')));
const data = path.join(dir, 'data'), tools = path.join(dir, 'tools'), tmp = path.join(dir, 'tmp'), own = path.join(data, 'server-desktop');
for (const d of [data, tools, tmp]) fs.mkdirSync(d);
const db = new Database(path.join(data, 'users.db'));
db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT NOT NULL, lastName TEXT, email TEXT UNIQUE NOT NULL COLLATE NOCASE, passwordHash TEXT NOT NULL, createdAt INTEGER NOT NULL DEFAULT (unixepoch()))");
db.prepare('INSERT INTO users (firstName, email, passwordHash) VALUES (?,?,?)').run('Olive', 'owner@example.com', bcrypt.hashSync('owner-password', 4));
db.close();
process.env.ASSISTANT_DATA_DIR = data;
const { parseScreens, pickSession, unpack } = await import('../server/server-desktop.js');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, check, ms = 8000) => { for (const end = Date.now() + ms; !await check(); await sleep(50)) assert.ok(Date.now() < end, `waited too long: ${what}`); };

// ── Finding the desktop ──
const there = (...files) => (f) => files.includes(f);
const x = '/tmp/.X11-unix/X0', way = '/run/user/1000/wayland-0';
assert.equal(pickSession([{}, { DISPLAY: ':0' }], there()), null, 'a screen that is gone');
assert.equal(pickSession([{ DISPLAY: 'localhost:10.0' }], () => true), null, 'the screen of another computer (ssh -X)');
const seen = pickSession([{ DISPLAY: ':1' }, { DISPLAY: ':0' }, { DISPLAY: ':0.0', XAUTHORITY: '/a' }], there(x, '/tmp/.X11-unix/X1'));
assert.deepEqual([seen.type, seen.env.DISPLAY, seen.env.XAUTHORITY], ['x11', ':0', '/a'], 'the desktop with the most programs');
const wayland = pickSession([{ DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0', XDG_RUNTIME_DIR: '/run/user/1000' }], there(x, way));
assert.deepEqual([wayland.type, wayland.env.WAYLAND_DISPLAY], ['wayland', way]);

const XRANDR = `Screen 0: minimum 320 x 200, current 3200 x 1080, maximum 16384 x 16384
HDMI-1 connected primary 1920x1080+0+0 (normal left inverted right x axis y axis) 527mm x 296mm
   1920x1080     60.00*+  50.00
   1920x1080i    60.00
   1280x720      60.00
   1024x768      60.00
DP-2 connected 1280x1024+1920+0 (normal left inverted right x axis y axis) 0mm x 0mm
   1280x1024     60.02*+
   800x600       60.32
VGA-1 disconnected (normal left inverted right x axis y axis)
DP-3 connected (normal left inverted right x axis y axis)
   640x480       60.00
`;
const both = parseScreens(XRANDR);
assert.deepEqual([both.width, both.height], [3200, 1080]);
assert.deepEqual(both.screens.map((s) => [s.name, s.primary, s.x, s.sizes.length]), [['HDMI-1', true, 0, 3], ['DP-2', false, 1920, 2]], 'only screens that are on');
assert.equal(parseScreens(''), null);

// ── Unpacking ──
function zip(files) {
  const parts = [], list = [];
  let at = 0;
  for (const [name, text, mode = 0o644, packed = true] of files) {
    const raw = Buffer.from(text), body = packed ? zlib.deflateRawSync(raw) : raw, n = Buffer.from(name);
    const head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(n.length, 26);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(packed ? 8 : 0, 10); entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE((mode << 16) >>> 0, 38); entry.writeUInt32LE(at, 42);
    parts.push(head, n, body); list.push(entry, n);
    at += 30 + n.length + body.length;
  }
  const middle = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(middle.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, middle, end]);
}
const out = path.join(dir, 'out/in');
await unpack(zip([['s-1.data/scripts/selkies', 'run'], ['s-1.data/data/lib/a.so', 'library', 0o755], ['s-1.data/data/web/i.html', 'page', 0o644, false], ['s-1.data/data/../../../evil', 'no'], ['s-1.dist-info/RECORD', 'no'], ['s-1.dist-info/licenses/LICENSE', 'MPL']]), out);
assert.deepEqual(fs.readdirSync(out, { recursive: true }).sort(), ['bin', 'bin/selkies', 'lib', 'lib/a.so', 'licenses', 'licenses/LICENSE', 'web', 'web/i.html']);
assert.equal(fs.readFileSync(path.join(out, 'bin/selkies'), 'utf8'), 'run');
assert.deepEqual(['bin/selkies', 'lib/a.so', 'web/i.html'].map((f) => fs.statSync(path.join(out, f)).mode & 0o111 && 1), [1, 1, 0], 'programs can run, pages can not');
assert.deepEqual(fs.readdirSync(path.join(dir, 'out')), ['in'], 'nothing outside its folder');
await assert.rejects(unpack(Buffer.from('not a package at all, really'), out));

// ── A dashboard with an owner, a made-up desktop and stand-ins for its tools ──
const tool = (file, code) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `#!${process.execPath}\n${code}`, { mode: 0o755 }); };
const screenFile = path.join(dir, 'xrandr.txt');
fs.writeFileSync(screenFile, XRANDR);
tool(path.join(tools, 'xrandr'), `const fs = require('fs'), f = ${JSON.stringify(screenFile)}, a = process.argv; let t = fs.readFileSync(f, 'utf8');
if (a[2] === '--query') process.stdout.write(t);
else { const [w] = a[5].split('x'), old = 1920; if (a[3] !== 'HDMI-1') process.exit(1);
  t = t.replace(/primary \\d+x\\d+/, 'primary ' + a[5]).replace(/(DP-2 connected \\S+?\\+)\\d+/, '$1' + w).replace(/current \\d+/, 'current ' + (+w + 1280)); fs.writeFileSync(f, t); }`);
tool(path.join(tools, 'pactl'), "console.log('Server Name: test\\nDefault Sink: speakers.stereo')");
const PROGRAM = path.join(own, 'selkies-2.3.2/bin/selkies');
const started = path.join(dir, 'started.jsonl');
const standIn = () => tool(PROGRAM, `const http = require('http'), fs = require('fs'), { WebSocketServer } = require(${JSON.stringify(path.join(app, 'node_modules/ws'))});
const flags = process.argv.slice(2), socket = flags[0].split('=')[1], screens = ${JSON.stringify(screenFile)};
const note = (o) => fs.appendFileSync(${JSON.stringify(started)}, JSON.stringify(o) + '\\n');
process.on('SIGTERM', () => {}); // the real one hangs now and then: it has to be stopped anyway
note({ flags, env: process.env, pid: process.pid });
const page = \`<body style="margin:0;background:linear-gradient(90deg,#246,#642)"><div id=videoStream></div><input id=keyboard-input-assist><script>
const v = document.getElementById('videoStream'), ws = new WebSocket(location.href.replace('http', 'ws').replace(/[?].*/, '') + 'live');
ws.onopen = () => { window.selkiesTransport = ws; window.stream_client = { decoder: 'test' }; window.stream_info = { hardware: true, gpu: 'Test card' }; };
ws.onmessage = (e) => { [v.videoWidth, v.videoHeight] = e.data.split(' ').map(Number); };
onmousedown = (e) => ws.send(Math.round(e.clientX / innerWidth * v.videoWidth) + ' ' + Math.round(e.clientY / innerHeight * v.videoHeight));
</script>\`;
const server = http.createServer((q, r) => { note({ page: q.url, headers: q.headers }); r.setHeader('content-type', 'text/html'); r.end(page); }).listen(socket);
new WebSocketServer({ server }).on('connection', (ws, q) => {
  note({ live: q.url, headers: q.headers });
  const size = () => ws.send(fs.readFileSync(screens, 'utf8').match(/current (\\d+) x (\\d+)/).slice(1).join(' '));
  size(); const t = setInterval(size, 100);
  ws.on('message', (m) => note({ click: String(m) })).on('close', () => clearInterval(t));
});`);
const notes = () => (fs.existsSync(started) ? fs.readFileSync(started, 'utf8').trim().split('\n').map(JSON.parse) : []);
const last = (key) => notes().filter((n) => n[key]).at(-1);
const runs = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// The download is a damaged one, and a minute without anybody watching passes in half a second.
const early = path.join(dir, 'early.mjs');
fs.writeFileSync(early, `const { fetch: f, setTimeout: t } = globalThis;
globalThis.fetch = (u, o) => (String(u).startsWith('https://files.pythonhosted.org/') ? Promise.resolve(new Response('something else')) : f(u, o));
globalThis.setTimeout = (w, ms, ...a) => t(w, ms === 60_000 ? 500 : ms, ...a);`);
let number = 700;
while (fs.existsSync(`/tmp/.X11-unix/X${number}`)) number += 1;
fs.mkdirSync('/tmp/.X11-unix', { recursive: true });
const screen = net.createServer().listen(`/tmp/.X11-unix/X${number}`);
const port = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => ok(p)); }); });
const base = `http://localhost:${port}`;
const env = { ...process.env, HOME: dir, TMPDIR: tmp, ASSISTANT_DATA_DIR: data, ALLOWED_ROOTS: dir, PORT: String(port), SESSION_COOKIE_SECURE: 'false', DISPLAY: `:${number}`, PATH: `${tools}:${process.env.PATH}` };
delete env.WAYLAND_DISPLAY;
let log = '', server;
async function dashboard() {
  server = spawn(process.execPath, ['--import', pathToFileURL(early).href, 'server/index.js'], { cwd: app, env });
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => { log += d; });
  await until('the dashboard', () => fetch(`${base}/api/ready`).then((r) => r.ok, () => false), 20_000);
}
const signIn = async (email, password) => (await fetch(`${base}/auth/login`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })).headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
let cookie = '';
const call = (method, url, body, as = cookie) => fetch(base + url, { method, redirect: 'manual', headers: { cookie: as, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
const ask = async (method, url, body, status = 200) => {
  const res = await call(method, `/api/server-desktop${url}`, body), answer = await res.json();
  assert.equal(res.status, status, `${method} ${url}: ${JSON.stringify(answer)}`);
  return answer;
};
const VIEW = '/api/server-desktop/view/';
const connect = (as, headers = {}) => new Promise((ok) => {
  const ws = new WebSocket(`ws://localhost:${port}${VIEW}live`, { headers: { cookie: as, ...headers } });
  ws.on('open', () => ok(ws)).on('error', () => ok(null)).on('close', () => { ws.closed = true; });
});

let browser;
try {
  await dashboard();
  // ── Nobody but the owner ──
  cookie = await signIn('owner@example.com', 'owner-password');
  const { link } = await (await call('POST', '/api/users', { name: 'Ann', access: { chat: true, files: 'edit', terminal: true, server: true, manage: true } })).json();
  await fetch(`${base}/auth/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: link.split('code=')[1], email: 'ann@example.com', password: 'Ann-password' }) });
  const ann = await signIn('ann@example.com', 'Ann-password');
  assert.equal((await call('GET', '/api/me', null, ann)).status, 200, 'Ann is signed in');
  const closed = async (when) => {
    for (const [who, as, status] of [['nobody', '', 401], ['a member', ann, 403]]) {
      for (const [method, url] of [['GET', ''], ['POST', '/install'], ['POST', '/start'], ['POST', '/stop'], ['POST', '/done'], ['POST', '/size'], ['POST', '/remove'], ['PUT', '/settings'], ['GET', '/view/'], ['GET', '/VIEW/'], ['GET', '/view/x.js']]) {
        assert.equal((await call(method, `/api/server-desktop${url}`, method === 'GET' ? null : {}, as)).status, status, `${who}, ${when}: ${method} ${url}`);
      }
      assert.notEqual((await call('GET', '/server-desktop', null, as)).status, 200, `${who}, ${when}: the page`);
      assert.equal(await connect(as), null, `${who}, ${when}: the live connection`);
    }
  };
  await closed('before the setup');
  assert.ok(!fs.existsSync(own), 'nothing is on the computer before the owner asks for it');

  // ── Setup ──
  const first = await ask('GET', '');
  assert.deepEqual([first.step, first.installed, first.running, first.computer.session, first.computer.sound], ['install', false, false, 'x11', true]);
  await ask('POST', '/start', {}, 400);
  standIn();

  // ── Settings: only what the page offers ──
  await ask('PUT', '/settings', { quality: '--command-enabled=true', screen: '"; rm', lookOnly: 'yes', ready: true, normalSize: { screen: 'x' }, __proto__: { a: 1 }, evil: 1 });
  assert.deepEqual((await ask('GET', '')).settings, first.settings, 'nothing else can be saved');
  await ask('POST', '/size', { screen: 'HDMI-1', width: 1, height: 1 }, 400);
  await ask('POST', '/size', { screen: '--off', width: 1920, height: 1080 }, 400);

  // ── Running ──
  await Promise.all([ask('POST', '/start', {}), ask('POST', '/start', {})]);
  assert.equal(notes().filter((n) => n.flags).length, 1, 'two pages share one program');
  const { flags, env: given, pid } = last('flags');
  const socket = flags[0].split('=')[1];
  assert.equal(fs.statSync(path.dirname(socket)).mode & 0o777, 0o700, 'no other account can reach it');
  for (const f of ['--command-enabled=false', '--file-transfers=none', '--enable-resize=false', '--scaling-dpi=96', '--color-scheme=off', '--audio-enabled=false']) assert.ok(flags.includes(f), f);
  assert.ok(!flags.some((f) => /port|addr/.test(f)), 'no network port');
  assert.ok(given.HOME.startsWith(own) && !given.PATH.includes('bin') && !Object.keys(given).some((k) => /ASSISTANT|SESSION_COOKIE|KEY|TOKEN|SECRET/.test(k)), 'it gets only what it needs');
  await closed('while it runs');
  assert.equal((await call('GET', VIEW)).status, 200);
  assert.equal(last('page').headers.cookie, undefined, 'the sign-in is not passed on');
  assert.equal((await call('POST', VIEW, {})).status, 405);
  assert.equal(await connect(cookie, { origin: 'https://evil.example' }), null, 'another website');
  assert.equal(await connect(cookie, { origin: 'http://localhost:1' }), null, 'another program on this computer');
  const second = await signIn('owner@example.com', 'owner-password');
  const ws = await connect(second, { origin: base });
  assert.ok(ws, 'the owner gets in');
  assert.equal(last('live').headers.cookie, undefined);
  assert.equal((await ask('GET', '')).watchers, 1);
  await sleep(900);
  assert.ok(runs(pid), 'it keeps running while somebody watches');
  await call('POST', '/auth/logout', {}, second);
  await until('the end of the live connection after signing out', () => ws.closed);
  await until('stopping when nobody watches', () => !runs(pid));
  assert.deepEqual([(await ask('GET', '')).running, fs.readdirSync(tmp).filter((f) => f.startsWith('maximus-desktop')).length], [false, 0]);

  // ── The page ──
  await ask('PUT', '/settings', { stopIdle: false });
  browser = await chromium.launch({ args: ['--no-sandbox'] });
  const pictures = process.argv[2];
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(8000);
  await context.addCookies(cookie.split('; ').map((c) => ({ name: c.split('=')[0], value: c.slice(c.indexOf('=') + 1), url: base })));
  const page = await context.newPage(), wrong = [];
  page.on('pageerror', (e) => wrong.push(e.message));
  const shot = (p, name) => pictures && p.screenshot({ path: path.join(pictures, `${name}.png`) });
  const live = (p) => p.locator('#live[data-is=live]').waitFor({ state: 'attached' });
  await page.goto(`${base}/server-desktop`);
  await page.getByText('It works. The graphics card (Test card)').waitFor();
  await shot(page, 'guide');
  await page.getByRole('button', { name: 'This is my desktop' }).click();
  await live(page);

  // The word and the delay beside it: green, yellow or red.
  const meter = async (says, level, number) => { await page.waitForFunction(([s, l, n]) => { const w = document.getElementById('live'), d = document.getElementById('delay'); return w.textContent === s && w.dataset.level === l && new RegExp(n).test(d.hidden ? 'hidden' : d.textContent); }, [says, level, number], { timeout: 15_000 }); return page.locator('#live').evaluate((e) => getComputedStyle(e).color); };
  assert.equal(await meter('Live', 'good', '^\\d+ ms$'), 'rgb(34, 197, 94)');
  assert.ok(await page.evaluate(() => document.getElementById('delay').getBoundingClientRect().right <= document.getElementById('live').getBoundingClientRect().left), 'the delay is on the left');
  await shot(page, 'live');
  const poor = (connection) => page.evaluate((c) => { document.querySelector('#stage iframe').contentWindow.stream_client.connection = c; }, connection);
  await poor('poor');
  assert.equal(await meter('Slow', 'weak', 'ms$'), 'rgb(234, 179, 8)', 'the program says the connection is poor');
  await poor('ok');
  let late = 500;
  await page.route('**/api/ready', async (r) => { if (late === null) return r.abort(); await sleep(late); await r.continue(); });
  assert.equal(await meter('Very slow', 'bad', '^[5-9]\\d\\d ms$'), 'rgb(239, 68, 68)');
  await shot(page, 'very-slow');
  late = null;
  await meter('Very slow', 'bad', '^–$');
  await page.unroute('**/api/ready');
  await meter('Live', 'good', 'ms$');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#stage iframe').contentDocument.head.lastChild.sheet.cssRules[0] && document.querySelector('#stage iframe').contentDocument.getElementById('videoStream')).imageRendering), 'auto', 'no jagged text');
  const clicked = async (p, x, y) => { await p.locator('#stage .sd-say').waitFor({ state: 'hidden' }); const n = notes().length; await p.mouse.click(x, y); await until('a click', () => notes().length > n); return last('click').click.split(' ').map(Number); };
  const near = ([a, b], [c, d]) => assert.ok(Math.abs(a - c) <= 4 && Math.abs(b - d) <= 4, `the mouse is at ${a},${b} and not at ${c},${d}`);
  const middle = async () => { const b = await page.locator('#stage').boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  near(await clicked(page, ...await middle()), [1600, 540]);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await shot(page, 'settings');
  await page.getByLabel('Show').selectOption('DP-2');
  await until('the chosen screen', async () => (await ask('GET', '')).settings.screen === 'DP-2');
  await page.getByLabel('Size of DP-2').waitFor();
  near(await clicked(page, ...await middle()), [2560, 512]);
  await page.getByLabel('Show').selectOption('HDMI-1');
  await page.getByLabel('Size of HDMI-1').selectOption('1280x720');
  await page.waitForFunction(() => document.getElementById('live').dataset.is !== 'live');
  await live(page);
  assert.deepEqual((await ask('GET', '')).settings.normalSize, { screen: 'HDMI-1', width: 1920, height: 1080 }, 'the normal size is remembered');
  near(await clicked(page, ...await middle()), [640, 360]);
  await page.getByRole('switch', { name: 'Sound' }).click();
  await until('sound', () => last('flags').flags.includes('--audio-enabled=true'));
  assert.ok(last('flags').flags.includes('--audio-device-name=speakers.stereo.monitor'), 'it listens to the speaker in use and makes none of its own');
  await live(page);
  await page.getByRole('switch', { name: 'Look only' }).click();
  await until('look only', async () => (await ask('GET', '')).settings.lookOnly);
  const before = notes().filter((n) => n.click).length;
  await page.mouse.click(...await middle());
  await sleep(200);
  assert.equal(notes().filter((n) => n.click).length, before, 'look only: the mouse does nothing');
  await page.getByRole('switch', { name: 'Look only' }).click();
  await until('look only off', async () => !(await ask('GET', '')).settings.lookOnly);
  await page.locator('#gear').click();
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await until('the full window', () => page.locator('#stage').evaluate((e) => e.clientWidth === innerWidth && e.clientHeight === innerHeight));
  near(await clicked(page, 640, 400), [640, 360]);
  await shot(page, 'full');
  await page.getByRole('button', { name: 'Leave full screen' }).click();

  const phone = await browser.newContext({ ...devices['Pixel 7'], storageState: await context.storageState(), reducedMotion: 'reduce' });
  const p = await phone.newPage();
  p.on('pageerror', (e) => wrong.push(e.message));
  await p.goto(`${base}/server-desktop`);
  await live(p);
  await shot(p, 'phone');
  await p.getByRole('button', { name: 'Keyboard' }).first().tap();
  assert.equal(await p.evaluate(() => document.querySelector('#stage iframe').contentDocument.activeElement.id), 'keyboard-input-assist', 'the keyboard button');
  await p.locator('#gear').tap();
  const away = p.getByRole('button', { name: 'Remove Server Desktop' });
  await away.scrollIntoViewIfNeeded();
  assert.ok(await away.evaluate((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; }), 'the bar at the bottom does not cover the last button');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the phone page does not scroll sideways');
  await shot(p, 'phone-settings');
  await phone.close();

  // ── The dashboard stops, or is killed: the program does not stay behind ──
  const { pid: later } = last('flags');
  server.kill();
  await until('stopping with the dashboard', () => !runs(later));
  assert.equal(fs.readdirSync(tmp).filter((f) => f.startsWith('maximus-desktop')).length, 0);
  await dashboard();
  cookie = await signIn('owner@example.com', 'owner-password');
  await context.addCookies(cookie.split('; ').map((c) => ({ name: c.split('=')[0], value: c.slice(c.indexOf('=') + 1), url: base })));
  await page.goto(`${base}/server-desktop`);
  await live(page);

  // ── Removing ──
  const { pid: running } = last('flags');
  page.once('dialog', (d) => d.accept());
  await page.locator('#gear').click();
  await page.getByRole('button', { name: 'Remove Server Desktop' }).click();
  await page.getByRole('button', { name: 'Install' }).waitFor();
  assert.ok(!fs.existsSync(own) && !runs(running), 'nothing is left');
  assert.match(fs.readFileSync(screenFile, 'utf8'), /HDMI-1 connected primary 1920x1080/, 'the screen is back to its normal size');
  assert.deepEqual(wrong, []);

  // ── A download that is not what it should be ──
  await ask('POST', '/install', {});
  await until('the end of the install', async () => (await ask('GET', '')).step !== 'installing');
  const damaged = await ask('GET', '');
  assert.equal(damaged.step, 'installfailed');
  assert.match(damaged.message, /damaged/);
  assert.ok(!fs.existsSync(path.dirname(PROGRAM)) && !fs.existsSync(path.join(own, 'new')), 'a damaged download installs nothing');

  console.log('Server Desktop: everything works.');
} catch (err) {
  console.error(log.split('\n').slice(-25).join('\n'));
  if (process.argv[2]) for (const c of browser?.contexts() || []) for (const p of c.pages()) await p.screenshot({ path: path.join(process.argv[2], 'failed.png') }).catch(() => {});
  throw err;
} finally {
  await browser?.close();
  server?.kill();
  screen.close();
  await sleep(500);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
