// People and permissions: starts a dashboard with its own empty data folder and tries, as different people, everything
// they should and should not be able to do. Run: node scripts/test-users.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import WebSocket from 'ws';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'users-test-')));
const home = path.join(dir, 'home'), data = path.join(home, 'dashboard-data');
for (const d of ['shared/sub', 'other', '.ssh', 'dashboard-data']) fs.mkdirSync(path.join(home, d), { recursive: true });
for (const f of ['shared/a.txt', 'shared/.env', 'shared/sub/b.txt', 'other/c.txt', '.ssh/id']) fs.writeFileSync(path.join(home, f), `text of ${f}`);
fs.symlinkSync(path.join(home, '.ssh/id'), path.join(home, 'shared/link'));
fs.symlinkSync(path.join(home, 'other'), path.join(home, 'shared/other-link'));
fs.writeFileSync(path.join(home, 'shared/pic.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');

// An account from before there were more people: the update has to keep it working.
const old = new Database(path.join(data, 'users.db'));
old.exec("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT NOT NULL, lastName TEXT, email TEXT UNIQUE NOT NULL COLLATE NOCASE, passwordHash TEXT NOT NULL, createdAt INTEGER NOT NULL DEFAULT (unixepoch()))");
const { default: bcrypt } = await import('bcrypt');
old.prepare('INSERT INTO users (firstName, email, passwordHash) VALUES (?,?,?)').run('Olive', 'owner@example.com', bcrypt.hashSync('owner-password', 4));
old.close();
const oldChats = new Database(path.join(data, 'chats.db'));
oldChats.exec("CREATE TABLE conversations (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT 'New chat', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL); CREATE TABLE memories (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, created_at INTEGER NOT NULL)");
oldChats.prepare('INSERT INTO conversations VALUES (?,?,?,?)').run('old-chat', 'From before', Date.now(), Date.now());
oldChats.close();

const port = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => ok(p)); }); });
const base = `http://127.0.0.1:${port}`;
let log = '';
const server = spawn(process.execPath, ['server/index.js'], { cwd: app, env: { ...process.env, HOME: home, USERPROFILE: home, ALLOWED_ROOTS: home, ASSISTANT_DATA_DIR: data, PORT: String(port), SESSION_COOKIE_SECURE: 'false', PATH: process.env.PATH } });
for (const s of [server.stdout, server.stderr]) s.on('data', (d) => { log += d; });

class Browser {
  jar = '';
  async go(method, url, body) {
    const res = await fetch(base + url, { method, redirect: 'manual', headers: { cookie: this.jar, ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) }, body: body instanceof FormData ? body : body && JSON.stringify(body) });
    const set = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    if (set) this.jar = set;
    return res;
  }
  get(url) { return this.go('GET', url); }
  async json(method, url, body, status = 200) {
    const res = await this.go(method, url, body), text = await res.text();
    assert.equal(res.status, status, `${method} ${url} -> ${res.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }
  async signIn(email, password) { this.jar = ''; return (await this.go('POST', '/auth/login', { email, password })).headers.get('location'); }
}
const at = (p) => encodeURIComponent(path.join(home, p));

try {
  for (let i = 0; ; i++) { if (await fetch(`${base}/api/ready`).then((r) => r.ok, () => false)) break; assert.ok(i < 100, `it did not start: ${log}`); await new Promise((r) => setTimeout(r, 150)); }
  const olive = new Browser();
  assert.match(await olive.signIn('owner@example.com', 'owner-password'), /dashboard/, 'the owner from before still signs in');
  const me = await olive.json('GET', '/api/me');
  assert.equal(me.owner, true);
  assert.deepEqual((await olive.json('GET', '/api/conversations')).map((c) => c.id), ['old-chat'], 'and keeps their chats');

  // ── Inviting ──
  const invite = async (name, access, days = null) => {
    const { user, link } = await olive.json('POST', '/api/users', { name, access, days });
    return { id: user.id, code: link.split('code=')[1] };
  };
  const join = async (name, access, days) => {
    const { id, code } = await invite(name, access, days);
    const b = new Browser();
    b.id = id; b.email = `${name.toLowerCase()}@example.com`;
    await b.json('POST', '/auth/join', { code, email: b.email, password: `${name}-password` });
    return b;
  };
  const { id: annId, code } = await invite('Ann Lee', {});
  const ann = new Browser();
  assert.deepEqual(await ann.json('GET', `/api/join?code=${code}`), { name: 'Ann Lee', from: 'Olive', joined: false, access: {}, signedInAs: null });
  await ann.json('GET', '/api/join?code=wrong', null, 400);
  await ann.json('POST', '/auth/join', { code, email: 'owner@example.com', password: 'long-enough' }, 400);
  await ann.json('POST', '/auth/join', { code, email: 'ann@example.com', password: 'short' }, 400);
  await ann.json('POST', '/auth/join', { code, email: 'ann@example.com', password: 'Ann-password' });
  await new Browser().json('POST', '/auth/join', { code, email: 'x@example.com', password: 'long-enough' }, 400);
  assert.ok(!fs.readFileSync(path.join(data, 'users.db')).includes(code), 'the link itself is not stored');

  // ── Every route there is, as somebody with nothing switched on ──
  const routes = fs.readdirSync(path.join(app, 'server')).filter((f) => f.endsWith('.js')).flatMap((f) => [...fs.readFileSync(path.join(app, 'server', f), 'utf8')
    .matchAll(/app\.(get|post|put|patch|delete)\('(\/(?:api|auth)\/[^']+)'/g)].map((m) => [m[1].toUpperCase(), m[2]]));
  assert.ok(routes.length > 110, `found ${routes.length} routes`);
  const OPEN = new Set(['/api/me', '/api/ready', '/api/theme', '/api/settings', '/api/client-version', '/api/netspeed', '/api/metrics', '/api/metrics/now', '/api/metrics/apps', '/api/metrics/history',
    '/api/auth/status', '/api/auth/bootstrap', '/api/join', '/api/users/:id/picture', '/api/me/picture', '/api/me/password', '/api/me/sign-out', '/auth/login', '/auth/logout', '/auth/join',
    '/api/dash-push/vapid-key', '/api/dash-push/stream', '/api/dash-push/subscribe', '/api/dash-push/unsubscribe', '/api/dash-push/term-notify', '/api/dash-push/agent-notify']);
  const closed = routes.filter(([m, r]) => !OPEN.has(r) || (r === '/api/theme' && m !== 'GET') || (r === '/api/settings' && m !== 'GET'));
  for (const [method, route] of closed) {
    for (const url of [route, route.toUpperCase().replace(/:ID/g, ':id'), `${route}/`]) {
      const res = await ann.go(method, url.replace(/:\w+/g, 'x'), method === 'GET' ? undefined : {});
      assert.equal(res.status, 403, `${method} ${url} is open to somebody without access (${res.status})`);
      await res.body?.cancel();
    }
  }
  for (const page of ['/chat', '/files', '/terminal', '/cursor-agents', '/logs', '/network', '/optimize', '/startup', '/projects', '/settings', '/updates', '/tailscale', '/server-desktop', '/TERMINAL.html']) {
    assert.equal((await ann.get(page)).headers.get('location'), '/dashboard', `${page} page`);
  }
  for (const page of ['/dashboard', '/users']) assert.equal((await ann.get(page)).status, 200, page);
  const seen = await ann.json('GET', '/api/settings');
  assert.ok(!('systemPrompt' in seen) && seen.userName === 'Ann');
  await ann.json('GET', '/api/metrics');

  // Nobody signed in, and somebody who was removed while signed in
  assert.equal((await new Browser().get('/api/users')).status, 401);
  assert.equal((await new Browser().get(`/api/files?path=${at('shared')}`)).status, 401);

  // ── Files ──
  const names = async (b, p) => (await b.json('GET', `/api/files?path=${at(p)}`)).items.map((i) => i.name).sort();
  const status = async (b, method, url, body) => { const r = await b.go(method, url, body); await r.body?.cancel(); return r.status; };
  const looker = await join('Lou', { files: 'look', folders: [path.join(home, 'shared')] });
  assert.deepEqual(await names(looker, 'shared'), ['a.txt', 'pic.svg', 'sub'], 'no hidden files and no links that lead out');
  assert.equal((await looker.json('GET', '/api/files')).path, path.join(home, 'shared'), 'starts in the shared folder');
  assert.deepEqual((await looker.json('GET', '/api/drives')).drives.map((d) => d.path), [path.join(home, 'shared')]);
  for (const p of ['other/c.txt', 'shared/../other/c.txt', 'shared/.env', 'shared/link', 'shared/other-link/c.txt', '.ssh/id', 'dashboard-data/users.db', 'shared-not/x']) {
    for (const route of ['raw', 'download', 'thumb', 'probe']) assert.equal(await status(looker, 'GET', `/api/files/${route}?path=${at(p)}`), 403, `${route} ${p}`);
  }
  assert.equal(await (await looker.get(`/api/files/raw?path=${at('shared/a.txt')}`)).text(), 'text of shared/a.txt');
  assert.match((await looker.get(`/api/files/raw?path=${at('shared/pic.svg')}`)).headers.get('content-security-policy'), /^sandbox/, 'a drawing can not run scripts');
  for (const [route, body] of [['mkdir', { path: 'shared/new' }], ['delete', { path: 'shared/a.txt' }], ['write', { path: 'shared/a.txt', content: 'x' }], ['copy', { from: 'shared/a.txt', to: 'shared/z' }]]) {
    assert.equal(await status(looker, 'POST', `/api/files/${route}`, Object.fromEntries(Object.entries(body).map(([k, v]) => [k, k === 'content' ? v : path.join(home, v)]))), 403, `looking only: ${route}`);
  }
  const zip = Buffer.from(await (await looker.get(`/api/files/download?path=${at('shared')}`)).arrayBuffer()).toString('latin1');
  assert.ok(zip.includes('shared/a.txt') && !zip.includes('.env') && !zip.includes('shared/link'), 'a folder download leaves the same things out');
  const scan = (await looker.json('GET', `/api/files/scan?path=${at('shared')}`)).items.map((i) => i.name).sort();
  assert.deepEqual(scan, process.platform === 'linux' ? ['a.txt', 'b.txt', 'pic.svg', 'sub'] : scan);
  fs.mkdirSync(path.join(home, 'shared/$(touch pwned)'));
  await looker.json('GET', `/api/files/scan?path=${at('shared/$(touch pwned)')}`);
  assert.ok(!fs.existsSync(path.join(app, 'pwned')), 'a folder name is never run as a command');

  for (const p of ['other/c.txt', 'shared/link', '.ssh/id']) assert.equal(await status(looker, 'POST', '/api/video/session', { path: path.join(home, p) }), 403, `video of ${p}`);

  const helper = await join('Hal', { files: 'change' });

  // ── Video pieces: only your own session, and only while you may still see the file. Needs ffmpeg. ──
  if (spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0) {
    for (const f of ['shared/v.mp4', 'other/v.mp4']) assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10', '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-threads', '2', path.join(home, f)], { windowsHide: true }).status, 0);
    const open = async (b, f) => {
      const { id, levels } = await b.json('POST', '/api/video/session', { path: path.join(home, f) });
      return [id, `/api/video/${id}/master.m3u8`, `/api/video/${id}/${levels[0].h}/index.m3u8`, `/api/video/${id}/${levels[0].h}/0.ts`];
    };
    const [sid, ...own] = await open(looker, 'shared/v.mp4'), [, ...theirs] = await open(olive, 'other/v.mp4');
    for (const url of own) assert.equal(await status(looker, 'GET', url), 200, url);
    for (const url of [...own, ...theirs]) assert.equal(await status(helper, 'GET', url), 404, `somebody else's ${url}`);
    for (const url of theirs) assert.equal(await status(looker, 'GET', url), 404, `the owner's ${url}`);
    assert.equal(await status(helper, 'DELETE', `/api/video/${sid}`), 404);
    assert.equal(await status(new Browser(), 'GET', own.at(-1)), 401);
    await olive.json('PATCH', `/api/users/${looker.id}`, { access: { files: 'look', folders: [path.join(home, 'other')] } });
    for (const url of own) assert.equal(await status(looker, 'GET', url), 403, `after the folder was taken away: ${url}`);
  } else console.log('ffmpeg is not installed: video pieces were not tested');
  assert.deepEqual(await names(helper, ''), ['other', 'shared'], 'all files: still no dot folders and no dashboard data');
  const post = (route, body) => status(helper, 'POST', `/api/files/${route}`, Object.fromEntries(Object.entries(body).map(([k, v]) => [k, k === 'content' ? v : path.join(home, v)])));
  assert.equal(await post('write', { path: 'other/c.txt', content: 'changed' }), 200);
  assert.equal(await post('mkdir', { path: 'other/new' }), 200);
  for (const [route, body] of [['write', { path: '.ssh/id', content: 'x' }], ['write', { path: 'shared/link', content: 'x' }], ['mkdir', { path: '.config/autostart' }], ['rename', { from: 'other/c.txt', to: '.bashrc' }],
    ['rename', { from: 'dashboard-data', to: 'mine' }], ['copy', { from: '', to: 'other/all' }], ['copy', { from: 'dashboard-data', to: 'other/d' }], ['delete', { path: '' }], ['move', { from: 'shared/.env', to: 'shared/env' }]]) {
    assert.notEqual(await post(route, body), 200, `${route} ${JSON.stringify(body)}`);
  }
  assert.equal(fs.readFileSync(path.join(home, '.ssh/id'), 'utf8'), 'text of .ssh/id');
  const upload = (rel) => { const f = new FormData(); f.append('path', path.join(home, 'other')); f.append('relPaths', JSON.stringify([rel])); f.append('files', new Blob(['up']), 'x'); return status(helper, 'POST', '/api/files/upload', f); };
  assert.equal(await upload('in/up.txt'), 200);
  for (const rel of ['../.profile', '.hidden', '../dashboard-data/settings.json']) assert.notEqual(await upload(rel), 200, `upload to ${rel}`);

  // ── Chats and memories ──
  const cat = await join('Cat', { chat: true }), dan = await join('Dan', { chat: true });
  const { id: chat } = await cat.json('POST', '/api/conversations', { title: 'Private' });
  await cat.json('POST', '/api/ai/memory', { text: 'Cat likes tea' });
  for (const b of [dan, olive]) {
    assert.ok(!(await b.json('GET', '/api/conversations')).some((c) => c.id === chat));
    for (const [m, u] of [['GET', `/api/conversations/${chat}`], ['PATCH', `/api/conversations/${chat}`], ['DELETE', `/api/conversations/${chat}`], ['GET', `/api/project/${chat}`], ['POST', `/api/compact/${chat}`]]) assert.equal(await status(b, m, u, m === 'GET' ? undefined : { title: 'x' }), 404, `${m} ${u}`);
    assert.equal(await status(b, 'POST', '/api/chat/stream', { message: 'hi', conversationId: chat }), 404);
    assert.deepEqual(await b.json('GET', '/api/ai/memory'), []);
  }
  await dan.json('DELETE', '/api/ai/memory/all');
  assert.equal((await cat.json('GET', '/api/ai/memory')).length, 1, 'clearing your memories leaves others alone');
  assert.equal(await status(dan, 'GET', '/api/conversations/old-chat'), 404);
  assert.equal(await status(cat, 'POST', '/api/ai/connections', {}), 403);

  // ── Terminal connections ──
  const socket = (b, on = '') => new Promise((ok) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/terminal?id=users-test`, { headers: { cookie: b.jar }, ...(on && { origin: on }) }); ws.on('close', (c) => ok(c)); ws.on('error', () => ok('refused')); });
  assert.equal(await socket(cat), 1008);
  assert.equal(await socket(new Browser()), 1008);

  // ── Changes count at once ──
  const stream = await cat.get('/api/dash-push/stream'), reader = stream.body.getReader();
  await reader.read();
  const ended = (async () => { try { while (!(await reader.read()).done); } catch {} return true; })();
  await olive.json('PATCH', `/api/users/${cat.id}`, { paused: true });
  assert.equal(await Promise.race([ended, new Promise((r) => setTimeout(r, 3000))]), true, 'open connections end');
  assert.equal(await status(cat, 'GET', '/api/me'), 401);
  assert.match(await cat.signIn(cat.email, 'Cat-password'), /error=off/);
  await olive.json('PATCH', `/api/users/${cat.id}`, { paused: false });
  assert.match(await cat.signIn(cat.email, 'Cat-password'), /dashboard/);
  await olive.json('PATCH', `/api/users/${cat.id}`, { access: { server: true } });
  assert.equal(await status(cat, 'GET', '/api/conversations'), 403, 'a permission can be taken back');
  await olive.json('POST', `/api/users/${cat.id}/sign-out`);
  assert.equal(await status(cat, 'GET', '/api/me'), 401);
  const db = new Database(path.join(data, 'users.db'));
  await olive.json('PATCH', `/api/users/${dan.id}`, { days: 7 });
  assert.equal(await status(dan, 'GET', '/api/me'), 200);
  db.prepare('UPDATE users SET endsAt = ? WHERE id = ?').run(Date.now() - 1000, dan.id);
  assert.equal(await status(dan, 'GET', '/api/me'), 401, 'access that ran out');
  db.close();

  // A new password with a link, and by hand
  const { link } = await olive.json('POST', `/api/users/${annId}/link`);
  const phone = new Browser();
  await phone.json('POST', '/auth/join', { code: link.split('code=')[1], email: 'owner@example.com', password: 'Ann-password-2' });
  assert.equal((await phone.json('GET', '/api/me')).email, 'ann@example.com', 'a link never changes whose account it is');
  assert.equal(await status(ann, 'GET', '/api/me'), 401, 'a new password signs the other devices out');
  await phone.json('POST', '/api/me/password', { current: 'wrong', password: 'another-one' }, 400);
  await phone.json('POST', '/api/me/password', { current: 'Ann-password-2', password: 'another-one' });
  assert.equal(await status(phone, 'GET', '/api/me'), 200);

  // Profile
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(50)]).toString('base64');
  await phone.json('PUT', '/api/me/picture', { data: Buffer.from('<svg onload=1>').toString('base64') }, 400);
  const { user } = await phone.json('PUT', '/api/me/picture', { data: png });
  assert.equal((await phone.get(user.picture)).headers.get('content-type'), 'image/png');
  assert.equal(await status(helper, 'GET', user.picture), 404, 'pictures are for the person and the owner');
  assert.equal(await status(olive, 'GET', user.picture), 200);
  await phone.json('PATCH', '/api/me', { name: 'Ann B', color: '#336699', icon: 'cat', access: { terminal: true }, owner: true });
  const now = await phone.json('GET', '/api/me');
  assert.deepEqual([now.name, now.color, now.access, now.owner], ['Ann B', '#336699', {}, false], 'nobody gives themselves permissions');

  // The owner can not be changed or removed, and only the owner manages people
  assert.equal(await status(olive, 'DELETE', `/api/users/${me.id}`), 400);
  assert.equal(await status(olive, 'PATCH', `/api/users/${me.id}`, { paused: true }), 400);
  await olive.json('POST', '/api/users', { name: 'X', access: { files: 'look', folders: ['/etc'] } }, 400);
  await olive.json('POST', '/api/users', { name: 'X', access: { files: 'look', folders: [data] } }, 400);
  await olive.json('POST', '/api/users', { name: 'X', access: { files: 'look', folders: [] } }, 400);
  await olive.json('DELETE', `/api/users/${annId}`);
  assert.equal(await status(phone, 'GET', '/api/me'), 401, 'removed');
  assert.match(await phone.signIn('ann@example.com', 'another-one'), /error=1/);
  console.log(`users: OK (${closed.length} routes closed to people without access)`);
} catch (err) {
  console.error(log.slice(-3000));
  throw err;
} finally {
  server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
